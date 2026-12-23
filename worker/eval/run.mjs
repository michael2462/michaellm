/**
 * Runs the evaluation set against a Worker URL and writes the raw answers.
 *
 *   node eval/run.mjs --url https://your-worker.workers.dev/api/chat --label baseline --tail
 *   node eval/run.mjs --url https://<version>-your-worker.workers.dev/api/chat --label preview
 *   node eval/run.mjs --url ... --label smoke --only mm-v1-link,exp-why-ended
 *
 * Paced on purpose. The whole knowledge base goes out with every question and the
 * OpenAI org is limited to 200k tokens per minute, so the default of one question
 * every 13 s is what the org can sustain. A run of the full set costs roughly
 * $0.30. Each Ask counts against the Worker's own rate limit too.
 *
 * --tail attaches `wrangler tail` and records the `ask_usage` log lines, which is
 * the only source of token counts. It sees deployed traffic only, not preview URLs.
 *
 * Reads no secrets. It calls the public endpoint with the production Origin.
 */

import { spawn, execSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { SINGLE, CHAINS } from './cases.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1] : fallback;
};

const URL_ = flag('url');
const LABEL = flag('label', 'run');
const PACE_MS = Number(flag('pace', 13)) * 1000;
const ONLY = flag('only', '')?.split(',').filter(Boolean) ?? [];
const WANT_TAIL = argv.includes('--tail');
const TAIL_CWD = flag('tail-cwd', process.cwd());
if (!URL_) {
  console.error('usage: node eval/run.mjs --url <worker /api/chat url> [--label name] [--tail] [--only id,id] [--pace 13]');
  process.exit(2);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ask(body) {
  const started = performance.now();
  try {
    const res = await fetch(URL_, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Origin: 'https://michaelsheinberg.com' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(60_000),
    });
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* error body */ }
    return { status: res.status, ms: Math.round(performance.now() - started), json };
  } catch (error) {
    return { status: error.name, ms: Math.round(performance.now() - started), json: null };
  }
}

/** Splits wrangler's pretty-printed JSON event stream into objects. */
function eventSplitter(onEvent) {
  let buf = '';
  let depth = 0;
  let inString = false;
  let escaped = false;
  let start = -1;
  return (chunk) => {
    for (const ch of chunk.toString()) {
      buf += ch;
      if (inString) {
        if (escaped) escaped = false;
        else if (ch === '\\') escaped = true;
        else if (ch === '"') inString = false;
        continue;
      }
      if (ch === '"') inString = true;
      else if (ch === '{') {
        if (depth === 0) start = buf.length - 1;
        depth++;
      } else if (ch === '}' && depth > 0 && --depth === 0) {
        try { onEvent(JSON.parse(buf.slice(start))); } catch { /* not ours */ }
        buf = '';
      }
    }
    if (depth === 0) buf = '';
  };
}

function startTail() {
  const usage = [];
  const wrangler = join(here, '..', 'node_modules', 'wrangler', 'bin', 'wrangler.js');
  const child = spawn(process.execPath, [wrangler, 'tail', 'michael-portfolio-chat', '--format', 'json'], {
    cwd: TAIL_CWD,
    stdio: ['ignore', 'pipe', 'ignore'],
  });
  child.stdout.on('data', eventSplitter((event) => {
    for (const log of event.logs ?? []) {
      for (const message of log.message ?? []) {
        try {
          const line = typeof message === 'string' ? JSON.parse(message) : message;
          if (line?.event === 'ask_usage') usage.push(line);
        } catch { /* not ours */ }
      }
    }
  }));
  const stop = () => {
    if (process.platform === 'win32') {
      try { execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: 'ignore' }); } catch { /* gone */ }
    } else child.kill('SIGINT');
  };
  return { usage, stop };
}

const results = [];
const outDir = join(here, 'results');
mkdirSync(outDir, { recursive: true });
const outFile = join(outDir, `${LABEL}.json`);
const save = (usage = null) =>
  writeFileSync(outFile, JSON.stringify({ label: LABEL, url: URL_, at: new Date().toISOString(), results, usage }, null, 2));

const tail = WANT_TAIL ? startTail() : null;
if (tail) await sleep(12_000);

let sent = 0;
async function pacedAsk(body) {
  if (sent++ > 0) await sleep(PACE_MS);
  return ask(body);
}

for (const test of SINGLE) {
  if (ONLY.length && !ONLY.includes(test.id)) continue;
  const res = await pacedAsk({ mode: 'ask', question: test.question, strike_count: 0, ...test.context });
  results.push({ id: test.id, group: test.group, question: test.question, context: test.context, ...res });
  save(tail?.usage);
  console.log(`${test.id.padEnd(26)} ${String(res.status).padEnd(5)} ${(res.ms / 1000).toFixed(1).padStart(5)}s  ${res.json?.category ?? ''}`);
}

for (const chain of CHAINS) {
  if (ONLY.length && !ONLY.includes(chain.id)) continue;
  const history = [];
  let pending;
  for (const [index, turn] of chain.turns.entries()) {
    const body = {
      mode: 'ask',
      question: turn.question,
      strike_count: 0,
      ...(history.length ? { conversation_history: history.slice(-6) } : {}),
      ...(turn.pending && pending ? { pending_clarification_original_question: pending } : {}),
      // A chain can stand on a page, as a visitor reading a case study does.
      ...(chain.context ?? {}),
    };
    const res = await pacedAsk(body);
    const id = `${chain.id}#${index + 1}`;
    results.push({ id, group: chain.group, question: turn.question, context: chain.context ?? {}, ...res });
    save(tail?.usage);
    console.log(`${id.padEnd(26)} ${String(res.status).padEnd(5)} ${(res.ms / 1000).toFixed(1).padStart(5)}s  ${res.json?.category ?? ''}`);
    const answer = res.json?.answer ?? '';
    pending = res.json?.is_clarification ? turn.question : undefined;
    history.push({ role: 'user', content: turn.question }, { role: 'assistant', content: answer.slice(0, 400) });
  }
}

let usage = null;
if (tail) {
  await sleep(10_000); // the last log events trail the responses
  tail.stop();
  usage = tail.usage;
}

save(usage);
console.log(`\nwrote ${outFile}`);
process.exit(0);
