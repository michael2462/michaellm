/**
 * What a failure means, and what each layer says about it. OpenAI is stubbed: these
 * never spend tokens, and they never exercise a real limit.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ORIGIN, captureLogs, chatRequest, load, openaiOk, stubFetch } from './helpers.mjs';

const { default: worker } = await load('index.ts');

const env = { ALLOWED_ORIGINS: ORIGIN, OPENAI_API_KEY: 'test-key' };
let visitor = 0;

function ask(question = 'What did Michael do at Yuvital?', extra = {}) {
  visitor += 1;
  return worker.fetch(
    chatRequest({ mode: 'ask', question, strike_count: 0, ...extra }, { 'CF-Connecting-IP': `198.51.102.${visitor}` }),
    env,
  );
}

function openaiError(status, error, headers = {}) {
  return new Response(JSON.stringify({ error: { message: 'Incorrect API key provided: sk-abc***xyz', ...error } }), {
    status,
    headers: { 'Content-Type': 'application/json', ...headers },
  });
}

const TPM = { type: 'tokens', code: 'rate_limit_exceeded' };
const NO_CREDITS = { type: 'insufficient_quota', code: 'credit_balance_exhausted' };

test('an empty balance is 503 openai_quota, with nothing to wait for', async () => {
  const stub = stubFetch(openaiError(429, NO_CREDITS));
  try {
    const res = await ask();
    assert.equal(res.status, 503);
    assert.equal((await res.json()).reason, 'openai_quota');
    assert.equal(res.headers.get('Retry-After'), null);
    assert.equal(stub.calls.length, 1, 'waiting cannot help, so it is not retried');
  } finally { stub.restore(); }
});

test('insufficient_quota as the code is the same outage', async () => {
  const stub = stubFetch(openaiError(429, { type: 'insufficient_quota', code: 'insufficient_quota' }));
  try {
    assert.equal((await ask()).status, 503);
  } finally { stub.restore(); }
});

test('a real TPM limit is 429 openai_rate_limit and carries the wait OpenAI asked for', async () => {
  const stub = stubFetch(openaiError(429, TPM, { 'retry-after': '12' }));
  try {
    const res = await ask();
    assert.equal(res.status, 429);
    assert.equal((await res.json()).reason, 'openai_rate_limit');
    assert.equal(res.headers.get('Retry-After'), '12');
    assert.equal(stub.calls.length, 1, 'a long wait is handed to the visitor');
  } finally { stub.restore(); }
});

test('an upstream 429 with no timing falls back to 20 seconds, capped at 60', async () => {
  let stub = stubFetch(openaiError(429, TPM));
  try {
    assert.equal((await ask()).headers.get('Retry-After'), '20');
  } finally { stub.restore(); }
  stub = stubFetch(openaiError(429, TPM, { 'retry-after': '600' }));
  try {
    assert.equal((await ask()).headers.get('Retry-After'), '60');
  } finally { stub.restore(); }
});

test('a short upstream wait is absorbed once and the visitor never sees it', async () => {
  const stub = stubFetch(openaiError(429, TPM, { 'retry-after-ms': '5' }), openaiOk());
  try {
    const res = await ask();
    assert.equal(res.status, 200);
    assert.equal(stub.calls.length, 2);
  } finally { stub.restore(); }
});

test('only one wait per request: a second short 429 is surfaced', async () => {
  const stub = stubFetch(
    openaiError(429, TPM, { 'retry-after-ms': '5' }),
    openaiError(429, TPM, { 'retry-after-ms': '5' }),
  );
  try {
    const res = await ask();
    assert.equal(res.status, 429);
    assert.equal(res.headers.get('Retry-After'), '1');
    assert.equal(stub.calls.length, 2);
  } finally { stub.restore(); }
});

test('an OpenAI 5xx gets one quiet retry', async () => {
  const stub = stubFetch(openaiError(503, { type: 'server_error', code: null }), openaiOk());
  try {
    assert.equal((await ask()).status, 200);
    assert.equal(stub.calls.length, 2);
  } finally { stub.restore(); }
});

test('a rejected key is a fault, not traffic, and its message never reaches a log', async () => {
  const stub = stubFetch(openaiError(401, { type: 'invalid_request_error', code: 'invalid_api_key' }));
  const originalError = console.error;
  const errors = [];
  console.error = (...args) => errors.push(args.map(String).join(' '));
  try {
    const { result: res, lines } = await captureLogs(() => ask());
    assert.equal(res.status, 500);
    assert.equal(res.headers.get('Retry-After'), null);
    assert.ok(![...lines, ...errors].some(line => line.includes('sk-abc')), 'the upstream message is dropped');
  } finally {
    console.error = originalError;
    stub.restore();
  }
});

test('the Worker limiter names itself and says how long', async () => {
  const headers = { 'CF-Connecting-IP': '198.51.103.1' };
  const body = { mode: 'ask', question: 'Hello?', strike_count: 0 };
  // Hebrew short-circuits before OpenAI, so this burns the bucket without a stub.
  const hebrew = { ...body, question: 'מה שלומך היום' };
  for (let i = 0; i < 30; i++) {
    assert.equal((await worker.fetch(chatRequest(hebrew, headers), env)).status, 200);
  }
  const res = await worker.fetch(chatRequest(hebrew, headers), env);
  assert.equal(res.status, 429);
  assert.equal((await res.json()).reason, 'worker_rate_limit');
  const wait = Number(res.headers.get('Retry-After'));
  assert.ok(wait >= 1 && wait <= 60, `Retry-After ${wait}`);
});

test('the three 429s stay distinguishable in the logs', async () => {
  const stub = stubFetch(openaiError(429, TPM, { 'retry-after': '9' }));
  try {
    const { lines } = await captureLogs(() => ask());
    const events = lines.flatMap(line => { try { return [JSON.parse(line)]; } catch { return []; } });
    const upstream = events.find(e => e.event === 'ask_upstream_error');
    assert.deepEqual([upstream.status, upstream.code, upstream.type], [429, 'rate_limit_exceeded', 'tokens']);
    assert.equal(events.find(e => e.event === 'rate_limited').limiter, 'openai');
  } finally { stub.restore(); }
});

test('a truncated answer retries with more room', async () => {
  const stub = stubFetch(openaiOk({}, { status: 'incomplete', text: '{"cat' }), openaiOk());
  try {
    assert.equal((await ask()).status, 200);
    assert.deepEqual(stub.calls.map(c => c.max_output_tokens), [300, 450]);
  } finally { stub.restore(); }
});

test('the canned apology is marked, so it is never mistaken for an answer', async () => {
  const stub = stubFetch(
    openaiOk({}, { status: 'incomplete', text: '{"cat' }),
    openaiOk({}, { status: 'incomplete', text: '{"cat' }),
  );
  try {
    const res = await ask();
    assert.equal(res.status, 200, 'the live Figma widget keeps rendering it');
    const body = await res.json();
    assert.equal(body.degraded, true);
    assert.deepEqual(body.suggested_questions, []);
  } finally { stub.restore(); }
});

test('a real answer carries no degraded flag', async () => {
  const stub = stubFetch(openaiOk({ suggested_questions: ['Which project best shows complex systems design?'] }));
  try {
    const body = await (await ask('What is Michael strongest at as a designer?')).json();
    assert.equal('degraded' in body, false);
    assert.equal(body.suggested_questions.length, 1);
  } finally { stub.restore(); }
});

test('logs never carry the question', async () => {
  const stub = stubFetch(openaiError(429, NO_CREDITS));
  try {
    const { lines } = await captureLogs(() => ask('What is the secret marker 83719?'));
    assert.ok(!lines.join('\n').includes('83719'));
  } finally { stub.restore(); }
});
