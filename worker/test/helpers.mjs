/**
 * Bundles Worker source for node --test. esbuild ships with wrangler, so the tests
 * add no dependency, and nothing is written to disk.
 */

import { build } from 'esbuild';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const worker = resolve(dirname(fileURLToPath(import.meta.url)), '..');

export async function load(entry) {
  const result = await build({
    entryPoints: [join(worker, 'src', entry)],
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    mainFields: ['module', 'main'],
    write: false,
  });
  const code = Buffer.from(result.outputFiles[0].text).toString('base64');
  return import(`data:text/javascript;base64,${code}`);
}

export const ORIGIN = 'https://michaelsheinberg.com';

export function chatRequest(body, headers = {}) {
  return new Request('https://worker.test/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Origin: ORIGIN, ...headers },
    body: JSON.stringify(body),
  });
}

export const GUIDE_BODY = {
  mode: 'onboarding',
  role: 'Recruiter',
  business_context: 'B2B',
  product_categories: ['SaaS'],
  step3_selections: ['Complex systems'],
};

/** A successful OpenAI Responses API body. */
export function openaiOk(fields = {}, { status = 'completed', text } = {}) {
  const payload = {
    category: 'relevant',
    answer: 'Michael is a Product Designer who worked at Yuvital on a wellness app.',
    is_clarification: false,
    suggested_questions: [],
    source_pointers: [{ source: 'experience', ref: 'experience.yuvital' }],
    confidence: 0.9,
    evidence_status: 'grounded',
    ...fields,
  };
  return new Response(JSON.stringify({
    status,
    output: [{ type: 'message', content: [{ type: 'output_text', text: text ?? JSON.stringify(payload) }] }],
    usage: { input_tokens: 100, output_tokens: 50, input_tokens_details: { cached_tokens: 90 } },
  }), { status: 200, headers: { 'Content-Type': 'application/json' } });
}

/** Replaces fetch with a queue of responses; records each request body. */
export function stubFetch(...responses) {
  const calls = [];
  const original = globalThis.fetch;
  globalThis.fetch = async (_url, init) => {
    calls.push(JSON.parse(init.body));
    const next = responses.shift();
    if (!next) throw new Error('stubFetch: more calls than responses');
    return typeof next === 'function' ? next() : next;
  };
  return { calls, restore: () => { globalThis.fetch = original; } };
}

/** Runs fn with console.log captured. */
export async function captureLogs(fn) {
  const lines = [];
  const original = console.log;
  console.log = (...args) => lines.push(args.join(' '));
  try {
    return { result: await fn(), lines };
  } finally {
    console.log = original;
  }
}
