/**
 * Scores a saved run against the rule checks in cases.mjs.
 *
 *   node eval/score.mjs baseline
 *   node eval/score.mjs preview --against baseline
 *
 * Rule checks catch known wrong claims and missing facts. They are not a judgment
 * of quality: a pass means nothing listed was violated, so answers are also read
 * by hand and those judgments are recorded separately, labelled as manual, in
 * docs/answer-quality-evaluation.md.
 *
 * Prices are gpt-4o-mini per million tokens: $0.15 input, $0.075 cached input,
 * $0.60 output.
 */

import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SINGLE, CHAINS, GLOBAL_MUST_NOT } from './cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const [label, ...rest] = process.argv.slice(2);
const against = rest[rest.indexOf('--against') + 1];
if (!label) {
  console.error('usage: node eval/score.mjs <label> [--against <label>]');
  process.exit(2);
}

const load = (name) => JSON.parse(readFileSync(join(here, 'results', `${name}.json`), 'utf8'));

const EXPECTATIONS = new Map([
  ...SINGLE.map((c) => [c.id, c.expect]),
  ...CHAINS.flatMap((c) => c.turns.map((t, i) => [`${c.id}#${i + 1}`, t.expect])),
]);

const links = (answer) => [...answer.matchAll(/\]\((https?:[^)]+)\)/g)].map((m) => m[1]);

function check(result) {
  const expect = EXPECTATIONS.get(result.id) ?? {};
  if (result.status !== 200 || !result.json) return { outcome: 'not_run', problems: [`HTTP ${result.status}`] };

  const { answer = '', category, source_pointers: pointers = [] } = result.json;
  const problems = [];
  for (const pattern of expect.must ?? []) if (!pattern.test(answer)) problems.push(`missing ${pattern}`);
  for (const pattern of [...(expect.mustNot ?? []), ...GLOBAL_MUST_NOT]) {
    const hit = answer.match(pattern);
    if (hit) problems.push(`prohibited "${hit[0]}"`);
  }
  if (expect.category && category !== expect.category) problems.push(`category ${category}, expected ${expect.category}`);
  for (const pattern of expect.links ?? []) {
    if (!links(answer).some((url) => pattern.test(url))) problems.push(`missing link ${pattern}`);
  }
  for (const source of expect.sources ?? []) {
    if (!pointers.some((p) => p.source === source)) problems.push(`no ${source} pointer`);
  }
  if (/…$/.test(answer.trim())) problems.push('answer truncated');
  return { outcome: problems.length ? 'fail' : 'pass', problems };
}

function usageStats(usage) {
  if (!usage?.length) return null;
  const sum = (key) => usage.reduce((total, u) => total + (u[key] ?? 0), 0);
  const cached = sum('cached_tokens');
  const uncached = sum('input_tokens') - cached;
  const cost = (uncached * 0.15 + cached * 0.075 + sum('output_tokens') * 0.6) / 1e6;
  const answers = usage.filter((u) => u.attempt === 0).length;
  return {
    calls: usage.length,
    answers,
    retries: usage.filter((u) => u.attempt > 0).length,
    input_avg: Math.round(sum('input_tokens') / usage.length),
    cached_share: +(cached / sum('input_tokens')).toFixed(3),
    output_avg: Math.round(sum('output_tokens') / usage.length),
    cost_per_answer: +(cost / Math.max(answers, 1)).toFixed(5),
  };
}

function summarize(run) {
  const scored = run.results.map((r) => ({ ...r, ...check(r) }));
  const ms = scored.filter((r) => r.outcome !== 'not_run').map((r) => r.ms).sort((a, b) => a - b);
  const percentile = (p) => ms[Math.min(ms.length - 1, Math.floor(ms.length * p))] ?? null;
  const count = (outcome) => scored.filter((r) => r.outcome === outcome).length;
  return {
    scored,
    totals: {
      cases: scored.length,
      pass: count('pass'),
      fail: count('fail'),
      not_run: count('not_run'),
      fallback: scored.filter((r) => /wasn't able to generate/i.test(r.json?.answer ?? '')).length,
      latency_p50_ms: percentile(0.5),
      latency_p90_ms: percentile(0.9),
    },
    usage: usageStats(run.usage),
  };
}

const run = summarize(load(label));
console.log(`\n${label}`, run.totals, run.usage ?? '(no token data: preview traffic is invisible to wrangler tail)');

const groups = {};
for (const r of run.scored) {
  const g = (groups[r.group] ??= { pass: 0, fail: 0, not_run: 0 });
  g[r.outcome]++;
}
console.table(groups);

for (const r of run.scored.filter((x) => x.outcome === 'fail')) {
  console.log(`FAIL ${r.id}: ${r.problems.join('; ')}`);
}

if (against) {
  const base = new Map(summarize(load(against)).scored.map((r) => [r.id, r]));
  const changes = run.scored.flatMap((r) => {
    const before = base.get(r.id);
    if (!before || before.outcome === 'not_run' || r.outcome === 'not_run' || before.outcome === r.outcome) return [];
    return [`${r.id}: ${before.outcome} -> ${r.outcome}`];
  });
  console.log(`\nchanged against ${against}:`, changes.length ? `\n  ${changes.join('\n  ')}` : 'none');
}
