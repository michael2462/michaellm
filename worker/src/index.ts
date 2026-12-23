/**
 * Cloudflare Worker — /api/chat endpoint
 *
 * Security:
 * - CORS restricted to origins in env.ALLOWED_ORIGINS (comma-separated, no wildcard)
 * - Missing Origin: allowed in dev (ALLOWED_ORIGINS not set), rejected with 403 + log in production
 * - In-memory rate limiting: 30 requests per 60s per client (best-effort; per-isolate)
 * - The client is CF-Connecting-IP, or the IP the portfolio forwards when the
 *   request proves it came through the proxy (see clientKey)
 * - Payload size cap: 8 KB
 * - Field-level validation per mode
 *
 * Routing:
 * - POST /api/chat with mode "onboarding" → deterministic scoring, no LLM
 * - POST /api/chat with mode "ask"        → OpenAI Responses API
 * - Model defaults to gpt-4o-mini; override via env.OPENAI_MODEL
 */

import type { Env, RequestPayload, AskPayload } from './types';
import { handleOnboarding } from './onboarding';
import { handleAsk, QuotaExhaustedError, RateLimitedError } from './ask';
import { KNOWN_PAGES, KNOWN_SECTIONS } from './portfolio';

const MAX_BODY_BYTES      = 8 * 1024; // 8 KB
const LOCAL_DEV_ORIGIN   = 'http://localhost:5173';

// ─── In-memory rate limiter ───────────────────────────────────────────────────
// Best-effort: each Cloudflare isolate has its own map, so this does not
// globally coordinate across all edge nodes. Good enough for MVP abuse prevention.

const RATE_LIMIT_WINDOW_MS = 60_000; // 1 minute
const RATE_LIMIT_MAX       = 30;     // requests per window per IP

interface RateEntry { count: number; windowStart: number }
const rateMap = new Map<string, RateEntry>();

function rateLimitWaitSeconds(key: string): number {
  const now = Date.now();
  const entry = rateMap.get(key);

  if (!entry || now - entry.windowStart >= RATE_LIMIT_WINDOW_MS) {
    rateMap.set(key, { count: 1, windowStart: now });
    return 0;
  }

  entry.count += 1;
  if (entry.count <= RATE_LIMIT_MAX) return 0;
  return Math.max(1, Math.ceil((entry.windowStart + RATE_LIMIT_WINDOW_MS - now) / 1000));
}

// ─── Who the rate limit counts ────────────────────────────────────────────────
// The portfolio's server calls this Worker for every visitor, so without help
// CF-Connecting-IP is the portfolio's address and all of them share one bucket.
// The proxy therefore forwards the visitor's IP in X-AI-Guide-Client-IP, proved
// by X-AI-Guide-Proxy-Secret. Anyone can send those headers, so the forwarded IP
// counts only when the secret is configured here and matches. Everything else
// falls back to CF-Connecting-IP, which a client cannot set.

const IPV4_OCTET = '(?:25[0-5]|2[0-4]\\d|1?\\d?\\d)';
const IPV4 = new RegExp(`^${IPV4_OCTET}(?:\\.${IPV4_OCTET}){3}$`);
const IPV6 = /^[0-9a-f:.]{2,45}$/i;

function isIpAddress(value: string): boolean {
  return IPV4.test(value) || (value.includes(':') && IPV6.test(value));
}

function secretsMatch(given: string, expected: string): boolean {
  const a = new TextEncoder().encode(given);
  const b = new TextEncoder().encode(expected);
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

interface ClientKey {
  key: string;
  /** `refused`: a forwarded IP was claimed without proof, so it was ignored. */
  source: 'forwarded' | 'direct' | 'refused';
}

function clientKey(request: Request, env: Env): ClientKey {
  const direct = request.headers.get('CF-Connecting-IP') ?? 'unknown';
  const forwarded = request.headers.get('X-AI-Guide-Client-IP')?.trim();
  if (!forwarded) return { key: direct, source: 'direct' };

  const secret = env.AI_GUIDE_PROXY_SECRET?.trim();
  const given = request.headers.get('X-AI-Guide-Proxy-Secret');
  const proved = Boolean(secret) && given !== null && secretsMatch(given, secret as string);

  return proved && isIpAddress(forwarded)
    ? { key: forwarded, source: 'forwarded' }
    : { key: direct, source: 'refused' };
}

// Periodically clean up stale entries to prevent unbounded memory growth.
// Runs after every 200th request (cheap, no setInterval in Workers).
let cleanupCounter = 0;
function maybeCleanRateMap(): void {
  if (++cleanupCounter < 200) return;
  cleanupCounter = 0;
  const cutoff = Date.now() - RATE_LIMIT_WINDOW_MS;
  for (const [key, entry] of rateMap) {
    if (entry.windowStart < cutoff) rateMap.delete(key);
  }
}

// ─── CORS helpers ─────────────────────────────────────────────────────────────

/**
 * Parses ALLOWED_ORIGINS env var into a Set.
 * Always includes localhost for local wrangler dev.
 */
function parseAllowedOrigins(raw: string | undefined): Set<string> {
  const origins = new Set<string>([LOCAL_DEV_ORIGIN]);
  if (!raw) return origins;
  raw.split(',').map(s => s.trim()).filter(Boolean).forEach(o => origins.add(o));
  return origins;
}

function corsHeaders(origin: string): HeadersInit {
  return {
    'Access-Control-Allow-Origin':  origin,
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Access-Control-Max-Age':       '86400',
    'Vary':                         'Origin',
  };
}

function jsonResponse(body: unknown, status: number, origin: string): Response {
  const headers: HeadersInit = { 'Content-Type': 'application/json' };
  // Only add CORS headers when we have an origin to echo back
  if (origin) Object.assign(headers, corsHeaders(origin));
  return new Response(JSON.stringify(body), { status, headers });
}

function forbiddenResponse(msg = 'Forbidden'): Response {
  return new Response(JSON.stringify({ error: msg }), {
    status: 403,
    headers: { 'Content-Type': 'application/json', 'Vary': 'Origin' },
  });
}

function errorResponse(message: string, status: number, origin: string): Response {
  return jsonResponse({ error: message }, status, origin);
}

/**
 * Three different things answer 429 on the way to a visitor. `reason` says which
 * one this was, so the portfolio can word it honestly and a log can tell them
 * apart. It names a cause, never a detail of one.
 */
function limitedResponse(reason: 'worker_rate_limit' | 'openai_rate_limit', retryAfter: number, origin: string): Response {
  const res = jsonResponse({ error: 'Too many requests', reason }, 429, origin);
  res.headers.set('Retry-After', String(retryAfter));
  return res;
}

// ─── Validation ───────────────────────────────────────────────────────────────

const VALID_ROLES = ['Recruiter', 'Design Manager', 'Product Manager', 'Founder', 'Other'];

const VALID_BUSINESS_CONTEXT = ['B2B', 'B2C', 'Hybrid', 'Agency / services'];

const VALID_PRODUCT_CATEGORIES = ['Mobile', 'SaaS', 'AI product', 'Desktop', 'Marketplace'];

const VALID_STEP3 = [
  'Research and problem solving',
  'Product thinking and user flows',
  'UI quality and visual craft',
  'Complex systems',
  'Speed and execution',
  'Teamwork and delivery',
  'AI-assisted workflow',
];

function validateOnboarding(body: any): string | null {
  if (!VALID_ROLES.includes(body.role))
    return 'Invalid role';

  if (typeof body.business_context !== 'string' || !VALID_BUSINESS_CONTEXT.includes(body.business_context))
    return 'Invalid business_context';

  if (!Array.isArray(body.product_categories))
    return 'product_categories must be array';
  const pc = [...new Set(body.product_categories as string[])];
  if (pc.length < 1 || pc.length > 2)
    return 'product_categories must have 1 to 2 unique items';
  if (pc.some((v: string) => !VALID_PRODUCT_CATEGORIES.includes(v)))
    return 'product_categories contains invalid value';

  if (!Array.isArray(body.step3_selections))
    return 'step3_selections must be array';
  const s3 = [...new Set(body.step3_selections as string[])];
  if (s3.length < 1 || s3.length > 3)
    return 'step3_selections must have 1 to 3 unique items';
  if (s3.some((v: string) => !VALID_STEP3.includes(v)))
    return 'step3_selections contains invalid value';

  return null;
}

function validateAsk(body: any): string | null {
  if (typeof body.question !== 'string' || body.question.trim().length === 0) {
    return 'question is required';
  }
  if (body.question.length > 1000)                  return 'question too long';
  if (typeof body.strike_count !== 'number')         return 'strike_count must be number';
  return null;
}

// ─── Portfolio context allowlists ─────────────────────────────────────────────
// Sanitize current_page / current_section before prompt injection.
// Rejects anything that doesn't match exactly — prevents prompt injection via
// crafted URLs. Cross-validates section prefix against page slug so impossible
// combinations like page=stockvolution + section=tripair.research are stripped.

// KNOWN_SECTIONS and KNOWN_PAGES are derived from the portfolio catalog
// (portfolio.ts): every case study's section ids as the portfolio's registry
// defines them, plus `about`, `cv` and `''` (home), which are allowlisted pages
// with NO section vocabulary. Sending a section with any of those drops BOTH
// fields, so the portfolio reports them page-only.
//
// Until 2026-12-21 this was a block printed by `npm run check:context -- --worker`
// in the portfolio repository and pasted here by hand, and a case study the
// block did not name had its context dropped entirely: Product Design Copilot's
// page reached the model as no page at all. The catalog export carries the same
// sections, so the paste step is gone; `npm run check:kb` verifies that the
// knowledge base describes every one of them.

function sanitizeAskContext(payload: AskPayload): void {
  // No page is not the same as the home page, which the portfolio reports as ''.
  // Defaulting to '' told the model that every context-less visitor was on the
  // homepage, and passed every "this" question as a contextual one.
  const rawPage    = typeof payload.current_page    === 'string' ? payload.current_page    : undefined;
  const rawSection = typeof payload.current_section === 'string' ? payload.current_section : '';
  const safePage     = rawPage !== undefined && KNOWN_PAGES.has(rawPage) ? rawPage : undefined;
  const safeSections = safePage !== undefined ? KNOWN_SECTIONS[safePage] : undefined;
  payload.current_page    = safePage;
  payload.current_section = safeSections?.has(rawSection) ? rawSection : undefined;

  // The section title is free text from the client, and it is injected into the
  // system prompt, so it is stripped to a label rather than trusted: letters,
  // digits and light punctuation only, capped, and dropped entirely unless a
  // valid section survived above.
  const rawTitle = typeof payload.current_section_title === 'string' ? payload.current_section_title : '';
  const safeTitle = rawTitle.replace(/[^A-Za-z0-9 ,.'&:-]/g, '').trim().slice(0, 60);
  payload.current_section_title = payload.current_section && safeTitle ? safeTitle : undefined;

  // The homepage category: one of two known values, and only on the homepage
  // itself. Anywhere else the page and section already say more.
  const rawCategory = (payload as { current_category?: unknown }).current_category;
  payload.current_category =
    payload.current_page === '' && (rawCategory === 'designed' || rawCategory === 'built')
      ? rawCategory
      : undefined;
}

// ─── Worker handler ───────────────────────────────────────────────────────────

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    maybeCleanRateMap();

    const origin         = request.headers.get('Origin') ?? '';
    const url            = new URL(request.url);
    const allowedOrigins = parseAllowedOrigins(env.ALLOWED_ORIGINS);

    // Production mode = ALLOWED_ORIGINS is explicitly configured.
    // Dev mode = ALLOWED_ORIGINS not set (wrangler dev with no secrets).
    const isProduction = Boolean(env.ALLOWED_ORIGINS?.trim());

    // ── Origin check ──
    if (!origin) {
      if (isProduction) {
        // Missing Origin in production: likely a scraper or mis-configured client.
        // Browser requests always include Origin; this is safe to reject.
        console.log('[worker] 403: missing Origin header in production');
        return forbiddenResponse('Missing Origin');
      }
      // Dev: allow missing Origin from Postman / curl / wrangler dev
    } else if (!allowedOrigins.has(origin)) {
      return forbiddenResponse();
    }

    // ── CORS preflight ──
    if (request.method === 'OPTIONS') {
      // If we reach here, Origin is either allowed or empty-in-dev.
      return new Response(null, {
        status: 204,
        headers: origin ? corsHeaders(origin) : {},
      });
    }

    // ── Route guard ──
    if (request.method !== 'POST' || url.pathname !== '/api/chat') {
      return errorResponse('Not found', 404, origin);
    }

    // ── Rate limiting ──
    const client = clientKey(request, env);
    console.log(JSON.stringify({ event: 'client_key', source: client.source }));
    const limitedFor = rateLimitWaitSeconds(client.key);
    if (limitedFor > 0) {
      console.log(JSON.stringify({ event: 'rate_limited', limiter: 'worker', source: client.source }));
      return limitedResponse('worker_rate_limit', limitedFor, origin);
    }

    // ── Payload size guard ──
    const contentLength = parseInt(request.headers.get('Content-Length') ?? '0', 10);
    if (contentLength > MAX_BODY_BYTES) {
      return errorResponse('Payload too large', 413, origin);
    }

    // ── Parse body ──
    let body: RequestPayload;
    try {
      const text = await request.text();
      if (text.length > MAX_BODY_BYTES) return errorResponse('Payload too large', 413, origin);
      body = JSON.parse(text);
    } catch {
      return errorResponse('Invalid JSON', 400, origin);
    }

    if (!body || typeof body !== 'object' || !body.mode) {
      return errorResponse('Missing mode', 400, origin);
    }

    // ── Dispatch ──
    try {
      if (body.mode === 'onboarding') {
        const err = validateOnboarding(body);
        if (err) return errorResponse(err, 400, origin);
        const result = handleOnboarding(body);
        return jsonResponse(result, 200, origin);
      }

      if (body.mode === 'ask') {
        const err = validateAsk(body);
        if (err) return errorResponse(err, 400, origin);

        // Sanitize optional context fields against known portfolio pages/sections
        // before they reach the prompt. Must run before handleAsk.
        sanitizeAskContext(body as AskPayload);

        if (!env.OPENAI_API_KEY) {
          return errorResponse('Service misconfigured', 500, origin);
        }

        const model  = env.OPENAI_MODEL?.trim() || 'gpt-4o-mini';
        const result = await handleAsk(body, env.OPENAI_API_KEY, model);
        return jsonResponse(result, 200, origin);
      }

      return errorResponse('Unknown mode', 400, origin);
    } catch (e) {
      // An empty balance is an outage, not a queue. Saying 429 here is what made
      // the site claim to be busy while it was down.
      if (e instanceof QuotaExhaustedError) {
        console.log(JSON.stringify({ event: 'ask_unavailable', reason: 'openai_quota' }));
        return jsonResponse({ error: 'Service unavailable', reason: 'openai_quota' }, 503, origin);
      }
      // An upstream tokens-per-minute limit is a "come back in a moment", not a
      // fault. Answering 500 told the visitor the site was broken and gave the
      // portfolio nothing to retry against. 429 + Retry-After is the truth, and
      // the portfolio already has a path for it.
      if (e instanceof RateLimitedError) {
        console.log(JSON.stringify({ event: 'rate_limited', limiter: 'openai', retry_after: e.retryAfterSeconds }));
        return limitedResponse('openai_rate_limit', e.retryAfterSeconds, origin);
      }
      console.error('Worker error:', e);
      return errorResponse('Internal error', 500, origin);
    }
  },
} satisfies ExportedHandler<Env>;
