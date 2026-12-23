/**
 * Who the rate limit counts. The forwarded visitor IP must be believed only when
 * the request proves it came through the portfolio's proxy.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { GUIDE_BODY, ORIGIN, chatRequest, load } from './helpers.mjs';

const { default: worker } = await load('index.ts');

const SECRET = 'test-secret-value';
const withSecret = { ALLOWED_ORIGINS: ORIGIN, AI_GUIDE_PROXY_SECRET: SECRET };
const noSecret = { ALLOWED_ORIGINS: ORIGIN };

const send = (env, headers) => worker.fetch(chatRequest(GUIDE_BODY, headers), env);

async function burn(env, headers, count) {
  let last;
  for (let i = 0; i < count; i++) last = await send(env, headers);
  return last;
}

test('a client is limited on the 31st request', async () => {
  const headers = { 'CF-Connecting-IP': '198.51.100.1' };
  assert.equal((await burn(noSecret, headers, 30)).status, 200);
  assert.equal((await send(noSecret, headers)).status, 429);
});

test('no configured secret: forwarded IP is ignored even with a secret header', async () => {
  const direct = '198.51.100.2';
  await burn(noSecret, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Client-IP': '203.0.113.1', 'X-AI-Guide-Proxy-Secret': 'anything' }, 30);
  // A different forged IP does not buy a new bucket: the real address is the key.
  const res = await send(noSecret, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Client-IP': '203.0.113.2', 'X-AI-Guide-Proxy-Secret': 'anything' });
  assert.equal(res.status, 429);
});

test('spoofed forwarded IP with no secret header cannot evade the limit', async () => {
  const direct = '198.51.100.3';
  for (let i = 0; i < 30; i++) {
    await send(withSecret, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Client-IP': `203.0.113.${i + 10}` });
  }
  const res = await send(withSecret, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Client-IP': '203.0.113.200' });
  assert.equal(res.status, 429);
});

test('spoofed forwarded IP with the wrong secret cannot evade the limit', async () => {
  const direct = '198.51.100.4';
  for (let i = 0; i < 30; i++) {
    await send(withSecret, {
      'CF-Connecting-IP': direct,
      'X-AI-Guide-Client-IP': `203.0.114.${i + 10}`,
      'X-AI-Guide-Proxy-Secret': 'wrong-secret-value',
    });
  }
  const res = await send(withSecret, {
    'CF-Connecting-IP': direct,
    'X-AI-Guide-Client-IP': '203.0.114.200',
    'X-AI-Guide-Proxy-Secret': 'wrong-secret-value',
  });
  assert.equal(res.status, 429);
});

test('a secret that differs only in length is rejected', async () => {
  const direct = '198.51.100.5';
  await burn(withSecret, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': SECRET.slice(0, -1), 'X-AI-Guide-Client-IP': '203.0.115.1' }, 30);
  const res = await send(withSecret, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': SECRET.slice(0, -1), 'X-AI-Guide-Client-IP': '203.0.115.2' });
  assert.equal(res.status, 429);
});

test('genuine proxy requests isolate visitors behind one address', async () => {
  const proxy = '198.51.100.6';
  const proved = (visitor) => ({ 'CF-Connecting-IP': proxy, 'X-AI-Guide-Proxy-Secret': SECRET, 'X-AI-Guide-Client-IP': visitor });
  await burn(withSecret, proved('203.0.116.1'), 30);
  assert.equal((await send(withSecret, proved('203.0.116.1'))).status, 429, 'first visitor is limited');
  assert.equal((await send(withSecret, proved('203.0.116.2'))).status, 200, 'second visitor is not');
  assert.equal((await send(withSecret, { 'CF-Connecting-IP': proxy })).status, 200, 'the proxy address has its own bucket');
});

test('a proved request with a malformed IP falls back to the direct address', async () => {
  const direct = '198.51.100.7';
  const headers = { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': SECRET };
  await burn(withSecret, { ...headers, 'X-AI-Guide-Client-IP': 'not an ip <script>' }, 30);
  const res = await send(withSecret, { ...headers, 'X-AI-Guide-Client-IP': 'another bad value!' });
  assert.equal(res.status, 429);
});

test('IPv6 forwarded addresses are accepted', async () => {
  const proxy = '198.51.100.8';
  const proved = (visitor) => ({ 'CF-Connecting-IP': proxy, 'X-AI-Guide-Proxy-Secret': SECRET, 'X-AI-Guide-Client-IP': visitor });
  await burn(withSecret, proved('2001:db8::1'), 30);
  assert.equal((await send(withSecret, proved('2001:db8::1'))).status, 429);
  assert.equal((await send(withSecret, proved('2001:db8::2'))).status, 200);
});

test('an empty configured secret behaves as no secret', async () => {
  const direct = '198.51.100.9';
  const env = { ALLOWED_ORIGINS: ORIGIN, AI_GUIDE_PROXY_SECRET: '   ' };
  await burn(env, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': '   ', 'X-AI-Guide-Client-IP': '203.0.117.1' }, 30);
  const res = await send(env, { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': '   ', 'X-AI-Guide-Client-IP': '203.0.117.2' });
  assert.equal(res.status, 429);
});

test('a proved request with an impossible IPv4 falls back to the direct address', async () => {
  const direct = '198.51.100.10';
  const headers = { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': SECRET };
  await burn(withSecret, { ...headers, 'X-AI-Guide-Client-IP': '999.1.1.1' }, 30);
  assert.equal((await send(withSecret, { ...headers, 'X-AI-Guide-Client-IP': '999.1.1.2' })).status, 429);
});

test('a digits-only value is not an address', async () => {
  const direct = '198.51.100.11';
  const headers = { 'CF-Connecting-IP': direct, 'X-AI-Guide-Proxy-Secret': SECRET };
  await burn(withSecret, { ...headers, 'X-AI-Guide-Client-IP': '12345' }, 30);
  assert.equal((await send(withSecret, { ...headers, 'X-AI-Guide-Client-IP': '12346' })).status, 429);
});
