/**
 * Ask mode handler — calls OpenAI Responses API with strict JSON output.
 *
 * Pre-classification approach:
 *   1. Classify the question with fast deterministic heuristics (no API call).
 *   2. Use that category to set max_output_tokens for the API call.
 *   3. Include the pre-category in the system prompt so the model complies.
 *   4. Override the model's category field with the deterministic result.
 * This keeps cost safe and enforces token caps without a second API call.
 */

import { buildSystemPrompt, kb } from './kb-loader';
import { buildSourceIndex, linkProjectMentions, reconcileEvidence, reviewEvidence, reviewLinks, reviewPointers } from './grounding';
import { normalizeGeneratedCopy } from './writing';
import { mentionedProjects, mentionsProjectTechnology, PAGE_META, sectionSummary, sharesProjectVocabulary } from './portfolio';
import type { AskPayload, AskResponse, AskCategory, EvidenceStatus, SourcePointer } from './types';

const OPENAI_URL = 'https://api.openai.com/v1/responses';

/**
 * Upstream said "too many tokens this minute", not "something broke".
 *
 * Distinguished from a generic failure so the request can answer 429 instead of
 * 500. See the throw site in handleAsk for why this happens at all.
 */
export class RateLimitedError extends Error {
  readonly isRateLimit = true;
  constructor(message: string, readonly retryAfterSeconds: number) {
    super(message);
  }
}

/**
 * The OpenAI account cannot pay for the call.
 *
 * OpenAI reports this as a 429 too, which is how an empty balance read as "the
 * site is busy" on 2026-10-31 while Ask was down for every visitor. It is the
 * opposite of a rate limit: waiting does not help, so it carries no Retry-After.
 */
export class QuotaExhaustedError extends Error {
  readonly isQuotaExhausted = true;
}

// What OpenAI sends when the account, not the request, is the problem.
const BILLING_ERROR = /insufficient_quota|credit_balance_exhausted|billing/i;

const DEFAULT_RETRY_AFTER_MS = 20_000;
const MAX_RETRY_AFTER_MS     = 60_000;

// A wait this short is cheaper to absorb here than to hand to the visitor. Only
// one per request, so a saturated minute cannot stack up sleeping requests behind
// the portfolio's 30 s timeout.
const MAX_INLINE_WAIT_MS   = 2_500;
const SERVER_ERROR_WAIT_MS = 400;

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

/** How long OpenAI asked us to wait, or a conservative default when it did not say. */
function upstreamRetryAfterMs(headers: Headers): number {
  const ms = Number(headers.get('retry-after-ms'));
  const seconds = Number(headers.get('retry-after'));
  const wait = ms > 0 ? ms : seconds > 0 ? seconds * 1000 : DEFAULT_RETRY_AFTER_MS;
  return Math.min(wait, MAX_RETRY_AFTER_MS);
}

/** The error's identity only. Its message is dropped: it can quote part of the key. */
function readUpstreamError(text: string): { code: string | null; type: string | null } {
  try {
    const error = JSON.parse(text)?.error;
    return { code: error?.code ?? null, type: error?.type ?? null };
  } catch {
    return { code: null, type: null };
  }
}

// Token caps per PRD §9.6
// These bound the whole JSON envelope, not just the answer. The word targets in
// the prompt are what govern answer length. A cap that sits inside the normal
// envelope size does not shorten answers: it truncates the JSON and pays for a
// second call. Measured on the live Worker 2026-10-31, 'semi' at 140 was hit by
// more than a third of calls. See docs/answer-quality-evaluation.md.
const MAX_TOKENS: Record<AskCategory, number> = {
  relevant:     300, // ~136 words ceiling; target 50 to 80 in answer
  semi:         220, // ~100 words; target 30 to 50
  not_relevant: 110, // ~50 words;  target 8 to 30
};

// A retry after truncation needs room, not luck: the same cap fails the same way.
const RETRY_CAP_MULTIPLIER = 1.5;

// One source for contact details. Every pattern that recognizes them is derived
// from these, so a changed profile URL cannot leave a stale check behind.
const CONTACT = (kb.about as any).contact as { email: string; phone: string; linkedin_url: string };
const CTA = {
  linkedin_url: CONTACT.linkedin_url,
  email_url: `mailto:${CONTACT.email}`,
};

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const INLINE_CONTACT_LINKS: [RegExp, string][] = [
  [new RegExp(`\\[[^\\]]*\\]\\(${escapeRegExp(CTA.linkedin_url)}\\)`, 'gi'), 'LinkedIn'],
  [new RegExp(`\\[[^\\]]*\\]\\(${escapeRegExp(CTA.email_url)}\\)`, 'gi'), 'email'],
];

const sourceIndex = buildSourceIndex(kb as any);

/** The shape the model must return. Enforced by OpenAI, then re-checked by parseLLMJson. */
const ANSWER_FORMAT = {
  type: 'json_schema',
  name: 'michaellm_answer',
  strict: true,
  schema: {
    type: 'object',
    additionalProperties: false,
    required: ['category', 'answer', 'is_clarification', 'suggested_questions', 'source_pointers', 'confidence', 'evidence_status'],
    properties: {
      category: { type: 'string', enum: ['relevant', 'semi', 'not_relevant'] },
      answer: { type: 'string' },
      is_clarification: { type: 'boolean' },
      suggested_questions: { type: 'array', items: { type: 'string' } },
      source_pointers: {
        type: 'array',
        items: {
          type: 'object',
          additionalProperties: false,
          required: ['source', 'ref'],
          properties: {
            source: { type: 'string', enum: ['about', 'cv', 'linkedin', 'project', 'experience', 'faq', 'education', 'michaellm'] },
            ref: { type: 'string' },
          },
        },
      },
      confidence: { type: 'number' },
      evidence_status: { type: 'string', enum: ['grounded', 'inferred', 'insufficient_evidence'] },
    },
  },
};

// ─── Phone CTA detection ──────────────────────────────────────────────────────
// Only show phone when visitor explicitly asks for a phone number or to call.
// "phone" alone must NOT match — it could appear in "phone screen" / "phone interview".
// "How can I contact you?" must NOT match (LinkedIn + email only by default).
const PHONE_PATTERNS =
  /\bphone\s+number\b|\byour\s+(?:phone|mobile|number)\b|\bmobile\s+number\b|\bcan\s+(?:i|we)\s+call\b|\bcall\s+(?:you|michael|him)\b|מספר\s*טלפון|הטלפון\s*שלך|אפשר\s*טלפון/i;

// ─── Contact intent detection ─────────────────────────────────────────────────
// Show LinkedIn+email CTA when the user is clearly seeking to make contact or
// asking about Michael's availability. Distinct from PHONE_PATTERNS.
const CONTACT_INTENT_PATTERNS =
  /\b(how\s+(?:can|do|would)\s+(?:i|we)\s+(?:contact|reach|hire|get\s+in\s+touch|connect)|how\s+to\s+(?:contact|reach|hire)|get\s+in\s+touch|reach\s+out|i(?:'d|\s+would)\s+(?:like\s+to|love\s+to)\s+(?:connect|reach|contact|talk|speak)|want\s+to\s+(?:connect|reach|contact|talk|speak|hire)|interested\s+in\s+(?:hiring|contacting|reaching)|are\s+you\s+available|is\s+michael\s+available|open\s+to\s+(?:work|opportunities|freelance|new\s+roles|positions))\b/i;

// ─── NDA-sensitive specific-detail detection ──────────────────────────────────
// Questions asking for specific Yuvital details (which app, which client, screens)
// that cannot be answered due to NDA should surface contact CTA buttons so the
// visitor has a clear path to learn more directly from Michael.
const NDA_SPECIFIC_PATTERNS =
  /\b(?:which|show\s+me|can\s+(?:i|we)\s+see|what\s+(?:app|client|brand|screen))\b.{0,60}\byuvital\b|\byuvital\b.{0,60}\b(?:which\s+(?:wellness\s+)?app|what\s+(?:app|client|brand|screen))\b/i;

// The same request made as a follow-up: "Can you show me that work?" names
// nothing, so the conversation has to supply the Yuvital.
const SHOW_ME_PATTERNS =
  /\b(?:show|see|share)\b.{0,30}\b(?:work|screens?|designs?|examples?|it|that|them|those)\b/i;

function isNdaSpecificQuestion(payload: AskPayload): boolean {
  if (NDA_SPECIFIC_PATTERNS.test(payload.question)) return true;
  if (!SHOW_ME_PATTERNS.test(payload.question)) return false;
  const recent = (payload.conversation_history ?? []).slice(-4).map(h => h.content).join(' ');
  return /\byuvital\b/i.test(recent);
}

// ─── Recommendation letter post-processing ────────────────────────────────────
// Deterministically appends the Yuvital recommendation letter link when the
// question is about proof, references, or real work experience.
// Intentionally does NOT include `yuvital` — company-context questions like
// "What does Yuvital do?" must NOT trigger the letter; only genuine
// proof/credential questions should.
//
// A PRODUCT'S recommendations or references are not a request for proof
// (found 2026-12-21): "How are its recommendations grounded in real sources?",
// a suggested question on Product Design Copilot's page, got the Yuvital letter
// appended. The words count unless a thing owns them ("its", "the", "Copilot's",
// "the review's", "the Guide"), and "validate"/"validation" count only when aimed at Michael,
// so "Has Copilot had any validation?" stays a question about the product.
const OWNED_BY_A_THING = String.raw`(?<!\b(?:its|the|their|these|those|copilot'?s|review'?s|guide'?s?)\s)`;
const PROOF_PATTERNS = new RegExp(
  String.raw`\b(proof|recommendations?\s+(?:letters?|from)|letters?\s+of\s+recommendation|` +
  `${OWNED_BY_A_THING}recommendations?|${OWNED_BY_A_THING}references?(?:\\s+letter)?|` +
  String.raw`validate\s+(?:his|michael'?s|that|this|it)|validation\s+of\s+(?:his|michael)|` +
  String.raw`real\s+work|work\s+exp\w*|professional\s+exp\w*|industry\s+exp\w*|prior\s+(?:work\s+)?exp\w*)\b`,
  'i',
);

const LETTER_URL: string = (kb.evidence as any).documents
  .find((d: any) => d.id === 'yuvital-recommendation').url;
const LETTER_SUFFIX =
  ` There's also a [recommendation letter](${LETTER_URL}) from Yuvital's CEO if you'd like more context.`;

// ─── Which documents a question can carry ─────────────────────────────────────
// A certificate shows that a course was completed, not that a skill was learned, so
// "Does Michael know SQL?" gets no certificate however close the subject is.
const EDUCATION_PATTERNS =
  /\b(stud(?:y|ied|ies|ying)|education|degrees?|diplomas?|certificat\w*|certified|credentials?|qualifications?|courses?|college|graduat\w*|training|analiza|hackeru)\b/i;
const PROOF_REQUEST_PATTERNS =
  /\b(prove|proof|verify|vouch|testimonials?|credib\w*|back\s+(?:that|this|it)\s+up)\b/i;
const DOCUMENT_REQUEST_PATTERNS =
  /\b(prove|proof|verify|back\s+(?:that|this|it)\s+up|show|see|share|send|link|document)\b/i;

function topicsOf(text: string): Set<string> {
  const topics = new Set<string>();
  if (EDUCATION_PATTERNS.test(text)) topics.add('education');
  if (PROOF_PATTERNS.test(text) || PROOF_REQUEST_PATTERNS.test(text)) topics.add('recommendation');
  return topics;
}

function evidenceTopics(payload: AskPayload): Set<string> {
  const topics = topicsOf(`${payload.question} ${payload.pending_clarification_original_question ?? ''}`);
  // "Can you prove that?" names nothing, so the question before it supplies the topic.
  if (DOCUMENT_REQUEST_PATTERNS.test(payload.question)) {
    const previous = (payload.conversation_history ?? []).filter(h => h.role === 'user').slice(-1)[0];
    if (previous) for (const topic of topicsOf(previous.content)) topics.add(topic);
  }
  return topics;
}

// ─── Deterministic pre-classification ────────────────────────────────────────
/**
 * Fast heuristic classification before the OpenAI call.
 * Determines max_output_tokens and is used as the authoritative category.
 *
 * Approach: intent-based scoring rather than topic-noun matching.
 * Domain words (basketball, crypto, fitness…) are NOT off-topic by themselves —
 * what matters is whether the question is asking about Michael's work or asking
 * for an off-topic utility (score of a game, a recipe, the weather, etc.).
 *
 * Hard guards (checked first, no scoring):
 *  A. Proof/reference/experience questions → relevant
 *  G. Portfolio routing / navigation / recommendation intent → relevant
 *
 * Scoring:
 *  +4  Project name: any portfolio project by title or alias (portfolio.ts), plus Yuvital
 *  +3  "your [design/portfolio/…]" — question directed at Michael
 *  +3  "do/can/have/would you [design/approach/…]" — capability question
 *  +3  "how would you/michael [design/approach/…]" — professional design intent
 *  +2  "michael" or "sheinberg" name (strong but not sufficient alone)
 *  +2  Specific UX/process vocabulary (user research, case study, design process…)
 *  +2  Direct hiring/portfolio context (portfolio, hire, recrui, his background…)
 *  +1  General design/product/domain adjacent terms (design/designed, product, ux,
 *       figma, saas, wellness, fitness, health, sports…)
 *  -5  Explicit off-topic utility requests (give me a recipe, what's the weather…)
 *  -3  Off-topic factual queries (who will win, capital of, election result…)
 *
 * Thresholds: score >= 3 → relevant | score >= 0 → semi | score < 0 → not_relevant
 *
 * Classification examples (update if patterns or thresholds change):
 *
 *  relevant (hard guards — checked before scoring):
 *    "Why should we hire you?"                       → Hard guard C: hiring-fit ✓
 *    "What makes Michael a strong fit?"              → Hard guard C: hiring-fit ✓
 *    "What value would Michael bring?"               → Hard guard C: hiring-fit ✓
 *    "Why is Michael a good candidate?"              → Hard guard C: hiring-fit ✓
 *    "What are Michael's strengths?"                 → Hard guard C: hiring-fit ✓
 *    "What makes Michael different from designers?"  → Hard guard C: hiring-fit ✓
 *    "How did you make the portfolio?"               → Hard guard D: portfolio-build ✓
 *    "How did he make this portfolio?"               → Hard guard D: portfolio-build ✓ (he/him/michael accepted)
 *    "How did you build this chatbot?"               → Hard guard D: portfolio-build ✓
 *    "What tools did you use?"                       → Hard guard D: portfolio-build ✓
 *    "What was the workflow?"                        → Hard guard D: portfolio-build ✓
 *
 *  relevant (score >= 3):
 *    "How would Michael design a basketball training app?"
 *      → "michael" +2, "how would [you/michael] design" +3 = 5 ✓
 *    "Do you have experience designing fitness products?"
 *      → "do you + [experience]" +3, "design" +1 = 4 ✓
 *    "What would your UX process be for a crypto dashboard?"
 *      → "your process" +3, "ux process" +2 = 5 ✓
 *    "How do you approach designing for complex systems?"
 *      → "do you + approach" +3, "design" +1 = 4 ✓
 *    "What's the best way to conduct user research?"
 *      → "user research" +2, "research" +1 = 3 ✓
 *    "Is Michael the right hire?"
 *      → "michael" +2, "hire" (hiring context) +2 = 4 ✓
 *    "Tell me about InnoPark"
 *      → "innopark" +4 = 4 ✓
 *    "Has Michael designed a wellness app?"
 *      → "michael" +2, "wellness" +1 = 3 ✓ (ensures relevant budget for Yuvital answers)
 *    "Would Michael fit a fitness product team?"
 *      → "michael" +2, "hire" → no, "fitness" +1, "product" +1 = 4 ✓
 *
 *  semi (0 <= score < 3):
 *    "What makes a good design system?"  → "design" +1 = 1 ✓
 *    "What tools do designers use?"       → "design" +1 = 1 ✓
 *    "Has Michael seen this?"             → "michael" +2 = 2 ✓
 *
 *  not_relevant (score < 0):
 *    "Who will win the basketball game tonight?"  → -3 factual ✓
 *    "Give me a workout plan"                     → -5 utility ✓
 *    "What's the weather today?"                  → -5 utility ✓
 *    "Recommend me a crypto coin"                 → -5 utility ✓
 */
export function preclassifyQuestion(question: string): AskCategory {
  const q = question.toLowerCase();

  // Hard guard A: Proof / recommendation / reference / experience → relevant
  // These are always hiring-context questions that need full answer quality.
  if (
    /\b(proof|recommendations?|references?|validate|validation)\b/i.test(q) ||
    /\b(work(?:ing)?\s+exp\w*|professional\s+exp\w*|work\s+(?:history|background))\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard B: Broad portfolio / product overview questions → relevant
  // These ask about the breadth of Michael's work (domains, product types, experience categories).
  // They are clearly hiring-context but pre-classifier under-scores them because they lack
  // project-specific vocabulary and the "michael" name sits after intervening words.
  // Examples: "What kinds of products has Michael worked on?"
  //           "What product domains has Michael worked in?"
  //           "What kinds of experiences has Michael designed?"
  //           "Which projects are in his portfolio?" / "Which projects are actually live?"
  //           "Which project best demonstrates his AI capability?"
  //
  // The inventory questions were missing until 2026-10-31. "Which projects are in his
  // portfolio?" scored +2 ("his") +1 ("projects") and answered from the semi budget,
  // which is where "three published case studies" came from: a short answer with the
  // oldest fact in it. Any question that asks for the set of projects, or for the one
  // project that best shows something, needs the full budget and the inventory rules.
  if (
    /\bwhat\s+(?:kinds?\s+of|types?\s+of)\s+(?:products?|work|experiences?|projects?|domains?)\s+(?:has|did|have)\s+(?:he|michael|you)\b/i.test(q) ||
    /\bwhat\s+(?:product\s+)?domains?\s+(?:has|did|would)\s+(?:he|michael|you)\b/i.test(q) ||
    /\bwhat\s+(?:has|did)\s+(?:michael|he)\s+(?:built?|made|created|designed|worked?\s+on)\b/i.test(q) ||
    /\b(?:overview|summary)\s+of\s+(?:michael'?s?|his)\s+(?:work|experience|projects?|background)\b/i.test(q) ||
    // "which/what projects are in his/the portfolio" / "what projects does he have" / "list his projects"
    /\b(?:which|what)\s+(?:projects?|case\s+stud\w*|work)\s+(?:are|is)\s+(?:in|on|part\s+of)\s+(?:his|the|michael'?s?|your|this)\s+portfolio\b/i.test(q) ||
    /\b(?:which|what)\s+(?:projects?|case\s+stud\w*)\s+(?:does|has|did)\s+(?:he|michael)\s+(?:have|include|show|present)\b/i.test(q) ||
    /\b(?:list|name|show\s+me)\s+(?:all\s+(?:of\s+)?)?(?:his|the|michael'?s?)\s+(?:projects?|case\s+stud\w*)\b/i.test(q) ||
    /\bhow\s+many\s+(?:projects?|case\s+stud\w*)\b/i.test(q) ||
    // "which projects are (actually) live / published / real / shipped"
    /\b(?:which|what)\s+(?:projects?|case\s+stud\w*|products?)\s+(?:are|is|were|was)\s+(?:actually\s+|really\s+|currently\s+)?(?:live|published|real|shipped|deployed|launched|running)\b/i.test(q) ||
    // "which project (best) demonstrates / shows / proves / highlights X"
    /\b(?:which|what)\s+(?:project|case\s+stud\w*|work)\s+(?:best\s+|most\s+)?(?:demonstrates?|shows?|proves?|highlights?|showcases?|illustrates?|represents?|is\s+(?:the\s+)?(?:best|strongest)\s+(?:for|at|example|evidence))\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard C: Hiring-fit / candidate-value questions → relevant
  // These are unambiguously portfolio/hiring-context questions. Without this guard
  // many only score +2 ("hire" token), which gives a 140-token cap insufficient for
  // valid JSON, causing the backend fallback to fire instead of a real answer.
  if (
    // "why should we/i hire you/him/michael"
    /\bwhy\s+(?:should|would)\s+(?:we|i|you)\s+(?:hire|consider|want)\b/i.test(q) ||
    // "why hire michael/him/you"
    /\bwhy\s+hire\s+(?:michael|him|you)\b/i.test(q) ||
    // "what makes michael/him/you a strong/good/great fit/candidate/hire"
    /\bwhat\s+(?:makes?|would\s+make)\b.{0,50}\b(?:good|great|strong|right|ideal|best)\s+(?:fit|hire|candidate|choice)\b/i.test(q) ||
    // "what makes/sets michael/him different/apart/unique/stand out"
    /\bwhat\s+(?:makes?|sets?)\b.{0,30}\b(?:michael|him|you)\b.{0,30}\b(?:different|apart|unique|stand\s+out|special)\b/i.test(q) ||
    // "what value would/does michael bring/add/offer"
    /\bwhat\s+value\b.{0,50}\b(?:michael|he|him|you)\b/i.test(q) ||
    // "what are michael's / his / your strengths / differentiators / qualifications"
    /\bwhat\s+are\b.{0,40}\b(?:michael'?s?|his|your)\s+(?:key\s+|main\s+|top\s+|strongest?\s+)?(?:strengths?|differentiators?|qualifications?|advantages?|qualities)\b/i.test(q) ||
    // "what would/does/could michael/he bring/offer/contribute/add"
    /\bwhat\s+(?:would|does|could)\b.{0,40}\b(?:michael|he|him)\s+(?:bring|offer|contribute|add)\b/i.test(q) ||
    // "why is/would michael/he a good/great/strong/right candidate/fit/hire"
    /\bwhy\s+(?:is|would)\b.{0,40}\b(?:michael|he)\b.{0,40}\b(?:good|great|strong|right|ideal)\s+(?:fit|hire|candidate|choice)\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard D: Portfolio-build / implementation / workflow questions → relevant
  // "How did you make the portfolio?", "How did you build this chatbot?",
  // "What tools did you use?", "What was the workflow?", etc.
  // These are valid portfolio-context questions about Michael's technical approach.
  // The scorer gives at most +2 (for "portfolio" keyword), leaving them in "semi"
  // with a 140-token cap — too tight for a proper JSON response.
  if (
    // "how did you/he/him/michael make/build/create/develop/implement the portfolio/site/chatbot"
    // "how was the portfolio/site/chatbot built/made/implemented"
    // NOTE: "he" and "him" are intentionally included — "how did HE make this portfolio?"
    // is the same portfolio-build question as "how did YOU make this portfolio?".
    // Without this, questions using third-person pronouns score only +2 (portfolio keyword)
    // and land in "semi" (140-token cap), which is too tight for valid JSON — causing
    // parseLLMJson to fail and the generic fallback to fire on the first attempt.
    /\bhow\s+(?:did\s+(?:you|he|him|michael)\s+(?:make|made|build|built|create|created|develop|developed|implement|implemented|put\s+together)|(?:was|is)\s+(?:the|this|it)\s+(?:made|built|created|implemented|deployed))\b.{0,60}\b(?:portfolio|site|website|chatbot|widget|component)\b/i.test(q) ||
    // "how did you/he/michael make/build/create this" (portfolio/chatbot implied by context)
    // Past-tense forms (made, built, created…) are included because users often use incorrect
    // but intelligible grammar: "how did he made this?" matches just as well as "how did he make this?"
    /\bhow\s+did\s+(?:you|he|him|michael)\s+(?:make|made|build|built|create|created|develop|developed|implement|implemented)\s+this\b/i.test(q) ||
    // "what tools did you use [to/for the portfolio/chatbot]" — or bare "what tools did you use?"
    /\bwhat\s+tools?\s+did\s+you\s+(?:use|build|work)\b/i.test(q) ||
    // "what was the workflow" / "what was your workflow"
    /\bwhat\s+was\s+(?:the|your)\s+workflow\b/i.test(q) ||
    // "how was the site/portfolio implemented/built/deployed/hosted"
    /\bhow\s+(?:was|is)\s+(?:the\s+)?(?:portfolio|site|website|chatbot)\s+(?:implemented|built|hosted|deployed|made|running)\b/i.test(q) ||
    // "how did you make this interactive" / "how did you build this interactive experience"
    /\bhow\s+did\s+(?:you|he|him|michael)\s+(?:make|made|build|built|create|created)\s+(?:this\s+)?(?:interactive|ai[-\s]?powered?|chatbot)\b/i.test(q) ||
    // "what tech stack" / "what was the tech stack"
    /\btech\s+stack\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard E: Chatbot / portfolio-experience / assistant questions → relevant
  // These are meta questions about the portfolio site or the chatbot itself.
  // They score 0–2 under the normal scorer (only "portfolio" earns +2), which
  // puts them in "semi" (140-token cap) — too tight for valid JSON responses.
  // Explicit question families covered:
  //   "what can you tell me about this chatbot/assistant/portfolio guide?"
  //   "how does the chatbot/portfolio enhance/work/help?"
  //   "what is the guide mode/flow / ask mode / ask flow?"
  //   "are you connected to the whole portfolio?"
  //   "do you cover the full portfolio?"
  //   "what does this chatbot/assistant do?"
  //   "how is this portfolio interactive / how does the portfolio experience work?"
  if (
    // "tell me about / what can you tell me about this chatbot|assistant|widget|portfolio guide|guide mode|ask mode"
    /\b(?:tell\s+me\s+about|what\s+(?:can|could)\s+you\s+tell\s+(?:me\s+)?about|what\s+is)\s+(?:this\s+)?(?:chatbot|assistant|widget|portfolio\s+(?:guide|assistant|chatbot)|guide\s+(?:mode|flow)|ask\s+(?:mode|flow))\b/i.test(q) ||
    // "how does this chatbot/assistant/portfolio/guide work/help/enhance/function"
    /\bhow\s+does\s+(?:the|this|your)?\s*(?:chatbot|assistant|portfolio(?:\s+(?:experience|guide|chatbot|assistant))?|widget|guide)\s+(?:work|help|enhance|function|operate|support|assist|improve|differ)\b/i.test(q) ||
    // "what does this chatbot/assistant/guide/widget do"
    /\bwhat\s+does\s+(?:the|this|your)?\s*(?:chatbot|assistant|guide|widget)\s+do\b/i.test(q) ||
    // "are you connected to the whole/full/entire portfolio"
    /\bare\s+you\s+connected\s+to\b/i.test(q) ||
    // "do you cover / do you have access to / do you know about the whole portfolio"
    /\bdo\s+you\s+(?:cover|have\s+access\s+to|know\s+about)\s+(?:the\s+)?(?:whole|entire|full|all(?:\s+of\s+(?:the|your)?)?)\s+portfolio\b/i.test(q) ||
    // "what is the guide / ask mode / ask flow / portfolio guide / guide mode"
    /\bwhat\s+is\s+(?:the|this)\s+(?:portfolio\s+)?(?:guide|ask\s+mode|guide\s+mode|guide\s+flow|ask\s+flow)\b/i.test(q) ||
    // "how is this portfolio interactive" / "how does the portfolio experience work"
    /\bhow\s+(?:is|does)\s+(?:the|this)\s+portfolio\s+(?:interactive|experience|chatbot|guide|assistant|different)\b/i.test(q) ||
    // "what is the point of the chatbot/guide/assistant"
    /\bwhat\s+is\s+the\s+point\s+of\s+(?:the|this)?\s*(?:chatbot|guide|assistant|widget)\b/i.test(q) ||
    // MichaeLLM's own capabilities: "What does Walkthrough do?", "How does Listen work?", "What is Guide?"
    /\b(?:what\s+(?:does|is)|how\s+does|does|can)\s+(?:the\s+)?(?:walkthrough|listen|guide|ask)(?:\s+(?:mode|feature|flow))?\s+(?:do|work|mean|play|read|narrate|recommend|use|rely|call)\b/i.test(q) ||
    /\bwhat\s+(?:is|does)\s+(?:the\s+)?(?:walkthrough|listen)(?:\s+(?:mode|feature|flow))?\b/i.test(q) ||
    // "How does the assistant know which section I'm reading?" / "Do you know where I am on the page?"
    /\b(?:how\s+(?:does|do|did)|does|do)\s+(?:the\s+)?(?:assistant|chatbot|michaellm|you|it)\s+(?:know|track|see|detect|tell)\b.{0,40}\b(?:section|page|reading|where\s+i\s+am|looking\s+at)\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard F: AI product experience / coding ability / solo build / informal portfolio value → relevant
  // These questions score only +2 (for "michael") under the normal scorer, which
  // puts them in "semi" (140-token cap) — not enough for a useful JSON response.
  // Also covers questions about whether Michael uses AI tools or works with code.
  // Explicit question families covered:
  //   "Does Michael have experience with AI products?"
  //   "Can Michael code?"  /  "Can he code?"
  //   "Did Michael build this alone?" / "Did he do this by himself?"
  //   "why should I care about this guy's portfolio"
  //   "does Michael use AI tools?" / "is he comfortable with AI?"
  if (
    // "Does/Did/Has Michael/he have/had experience with AI [products/tools/…]"
    /\b(?:does|did|has|have)\s+(?:michael|he)\s+(?:have|had|got)\s+(?:any\s+)?experience\s+with\s+(?:ai|artificial\s+intelligence)\b/i.test(q) ||
    // "Michael's AI experience" / "his AI background / work / products / capability / skills"
    /\b(?:michael'?s?|his)\s+(?:ai|artificial\s+intelligence)\s+(?:experience|background|work|products?|tools?|capabilit(?:y|ies)|skills?|knowledge|strengths?)\b/i.test(q) ||
    // "commercial / professional AI (engineering) experience" in any word order
    /\b(?:commercial|professional|paid|production)\s+(?:ai|artificial\s+intelligence)\b.{0,20}\bexperience\b/i.test(q) ||
    // "Did he write the whole codebase himself / without assistance / without AI"
    /\b(?:did|does|has)\s+(?:michael|he)\s+(?:write|code|build|develop|implement|hand-?write)\b.{0,40}\b(?:himself|alone|by\s+hand|without\s+(?:any\s+)?(?:ai|assistance|help|claude|tools?))\b/i.test(q) ||
    /\b(?:entire|whole|all\s+(?:of\s+)?the|full)\s+(?:code|codebase|implementation|source)\b/i.test(q) ||
    // "Which tools did he use to build this site / the portfolio / MichaeLLM?"
    /\b(?:which|what)\s+(?:ai\s+)?(?:tools?|technolog(?:y|ies)|stack|frameworks?)\b.{0,30}\b(?:build|built|make|made|create|created|power|powers|behind)\b.{0,20}\b(?:this|the|his|michael's)\s+(?:site|website|portfolio|assistant|chatbot|michaellm)\b/i.test(q) ||
    /\b(?:what|which)\s+(?:technolog(?:y|ies)|stack)\s+(?:powers?|is\s+behind|runs|drives)\s+(?:this|michaellm|the\s+(?:assistant|chatbot|site))\b/i.test(q) ||
    // "Which AI tools does he use day to day?"
    /\b(?:which|what)\s+(?:ai\s+)?tools?\s+(?:does|did|do)\s+(?:he|michael)\s+(?:use|work\s+with|rely\s+on)\b/i.test(q) ||
    // "What is the difference between Guide and Ask?"
    /\bdifference\s+between\b.{0,30}\b(?:guide|ask|listen|walkthrough)\b/i.test(q) ||
    // "Does Michael have AI product experience" (adjective form)
    /\b(?:does|did|has)\s+(?:michael|he)\s+(?:have|had)\s+(?:any\s+)?(?:ai|artificial\s+intelligence)[-\s](?:product\s+|related\s+|native\s+|assisted\s+)?experience\b/i.test(q) ||
    // "Can Michael code?" / "Can he code?" / "Can Michael program/develop/implement?"
    /\b(?:can|could|does|did)\s+(?:michael|he)\s+(?:code|program|write\s+code|develop|implement)\b/i.test(q) ||
    // "Did Michael build/make/create this/it alone / by himself / solo"
    /\b(?:did|does|has)\s+(?:michael|he)\s+(?:build|built|make|made|create|created|develop|developed)\s+(?:this|it|the\s+(?:portfolio|chatbot|site|widget|whole\s+thing))\s+(?:alone|by\s+himself|himself|solo|on\s+his\s+own|independently)\b/i.test(q) ||
    // "did he build this solo/alone/by himself" (alternate word order)
    /\b(?:did|does|has)\s+(?:he|michael)\s+(?:do|done|handle|make|build)\s+(?:this|it|all\s+(?:of\s+)?this)\s+(?:alone|by\s+himself|himself|solo|on\s+his\s+own|independently)\b/i.test(q) ||
    // "why should i care about this [guy's] portfolio" / "why care about michael's portfolio"
    /\bwhy\s+(?:should\s+(?:i|we)\s+)?care\s+about\s+(?:this\s+(?:guy'?s?\s+)?|michael'?s?\s+)?portfolio\b/i.test(q) ||
    // "is this portfolio worth my time" / "what makes this portfolio worth looking at"
    /\b(?:is\s+this\s+portfolio\s+worth|what\s+makes\s+(?:this\s+)?portfolio\s+worth)\b/i.test(q) ||
    // "does Michael use AI tools" / "is he comfortable with AI" / "does he work with AI"
    /\b(?:does|is|can)\s+(?:michael|he)\s+(?:use|work\s+with|comfortable\s+with|familiar\s+with)\s+(?:ai|artificial\s+intelligence|ai\s+tools)\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard G: Portfolio routing / navigation / recommendation intent → relevant
  // "What should I look at first?", "What project is most relevant for me?",
  // "Which case study should I start with?", "Where do I start?", etc.
  //
  // These are core portfolio-assistant questions — asking for routing, prioritization,
  // or project recommendations. Without this guard they score 0 → semi (140-token cap),
  // which is either:
  //   • too tight for a proper recommendation answer (JSON truncates → fallback fires), OR
  //   • the LLM has no instruction for this intent and writes an out-of-scope non-answer.
  // Classifying as relevant gives 300 tokens and instructs the LLM via the system prompt
  // to either answer directly (if context exists) or ask one clarifying question.
  if (
    // "what should i/we/a [role] look at / start with / focus on / review / explore first?"
    /\bwhat\s+should\s+(?:i|we|a\s+\w+)\s+(?:look\s+at|start\s+with|focus\s+on|review|open|check\s+out|explore|read|see)\b/i.test(q) ||
    // "where should i start?" / "where do i start?" / "where would i start?"
    /\bwhere\s+(?:should|do|would|can)\s+i\s+start\b/i.test(q) ||
    // "which project / case study should i [start with / look at / review / focus on]?"
    /\bwhich\s+(?:project|case\s+stud\w*|work)\s+should\s+(?:i|we)\b/i.test(q) ||
    // "what project is most relevant for me?" / "what's the most relevant project for me?"
    /\b(?:what\s+(?:project|case\s+stud\w*)|what'?s?\s+(?:the\s+)?(?:most\s+)?(?:relevant|best|right)\s+(?:project|case\s+stud\w*))\b.{0,40}\bfor\s+(?:me|my|us)\b/i.test(q) ||
    // "most relevant for me/my [role]" in any context
    /\bmost\s+relevant\s+for\s+(?:me\b|my\b)/i.test(q) ||
    // "best project / case study for me" / "right project for me"
    /\b(?:best|right|most\s+relevant)\s+(?:project|case\s+stud\w*)\s+for\s+(?:me|my|us)\b/i.test(q) ||
    // "recommend a project" / "recommend a case study" / "can you recommend"
    /\brecommend\s+(?:a\s+)?(?:project|case\s+stud\w*|starting\s+point|place\s+to\s+start)\b/i.test(q) ||
    // "what's the best place to start?" / "what's a good starting point?"
    /\b(?:what'?s?\s+(?:the\s+)?(?:best|good)\s+(?:place|way|starting\s+point)\s+to\s+start|where\s+do\s+i\s+begin)\b/i.test(q) ||
    // "what case study / project is right for me / my [role/needs]?"
    /\b(?:which|what)\s+(?:case\s+stud\w*|project)\s+(?:is|would\s+be)\s+(?:right|best|most\s+relevant|most\s+useful)\b/i.test(q) ||
    // "take me to the relevant part" / "link me to it" / "where can I read about that?"
    // / "can I read the case study?" — a request for a destination, answered with a link.
    /\b(?:take|bring|send|point|link)\s+me\s+to\b/i.test(q) ||
    /\bwhere\s+(?:can|do|could|would)\s+i\s+(?:read|find|see|look)\b/i.test(q) ||
    /\bcan\s+i\s+(?:read|see|view|open)\s+(?:the|his|michael'?s?)\s+(?:\w+\s+){0,3}(?:case\s+stud\w*|page|section|project)\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard H: Critical / negative hiring evaluation questions → relevant
  // "Why should I NOT hire Michael?", "Tell me something bad about Michael",
  // "What are his weak areas?", "What concerns might a hiring manager have?"
  // These are legitimate hiring-context questions — must get the full relevant budget.
  // Without this guard they score only +2 ("michael") → semi (140-token cap), which
  // is insufficient for a grounded, honest evaluative answer.
  if (
    // "why should/would i/we NOT hire michael/him/you" — negated hiring question
    /\bwhy\s+(?:should|would)\s+(?:we|i|you)\s+not\s+(?:hire|consider|want)\b/i.test(q) ||
    // "why not hire michael/him"
    /\bwhy\s+not\s+hire\b/i.test(q) ||
    // "tell me something bad/negative/concerning about michael/him"
    /\btell\s+me\s+something\s+(?:bad|negative|wrong|concerning)\s+about\s+(?:michael|him)\b/i.test(q) ||
    // "what's bad/wrong/concerning about michael/him"
    /\bwhat'?s?\s+(?:bad|wrong|concerning|the\s+(?:problem|issue|downside|concern))\s+about\s+(?:michael|him)\b/i.test(q) ||
    // "what are michael's/his weaknesses/weak areas/limitations/drawbacks"
    /\b(?:michael'?s?|his|your)\s+(?:weakness(?:es)?|weak(?:er)?\s+(?:areas?|sides?|points?)|limitations?|drawbacks?|downsides?)\b/i.test(q) ||
    // "what is michael's/his weakness/weakest area/biggest limitation"
    /\bwhat\s+is\b.{0,30}\b(?:michael'?s?|his|your)\s+(?:weakness|weakest|biggest\s+limitation|main\s+limitation)\b/i.test(q) ||
    // "what concerns/red flags might a hiring manager/recruiter have"
    /\b(?:concerns?|red\s+flags?)\b.{0,50}\b(?:hiring\s+manager|recruiter|employer)\b/i.test(q) ||
    // "where would michael be a less ideal/poor/bad fit"
    /\b(?:less\s+(?:ideal|good|strong|suitable)|poor\s+fit|bad\s+fit|worse\s+fit)\b.{0,50}\b(?:michael|him)\b/i.test(q) ||
    /\b(?:michael|he)\b.{0,50}\b(?:less\s+(?:ideal|good|strong|suitable)|poor\s+fit|bad\s+fit|worse\s+fit)\b/i.test(q) ||
    // "where might michael NOT be a good fit"
    /\b(?:michael|he)\b.{0,50}\bnot\s+(?:be\s+)?(?:a\s+)?(?:good|great|ideal|right|strong)\s+fit\b/i.test(q) ||
    // "give me a reason/reasons not to hire michael/him"
    /\b(?:a\s+)?reasons?\s+not\s+to\s+hire\b/i.test(q) ||
    // "what might/would/could make michael a bad/poor/wrong fit/hire/candidate"
    /\bwhat\s+(?:might|would|could|may)\s+make\b.{0,50}\b(?:michael|him)\b.{0,30}\b(?:bad|poor|wrong)\s+(?:fit|hire|candidate)\b/i.test(q) ||
    // "what are michael's/his cons / downsides / negatives"
    /\b(?:michael'?s?|his)\s+(?:cons?\b|negatives?\b)/i.test(q) ||
    // "what is michael's/his bad/dark/negative side"
    /\b(?:michael'?s?|his)\s+(?:bad|dark|negative|weaker?)\s+side\b/i.test(q) ||
    // "what is the risk / hiring risk / risk in hiring michael/him"
    /\bhiring\s+(?:risk|risks|concern|concerns|downside|downsides)\b/i.test(q) ||
    /\b(?:risk|risks)\s+(?:in|of|with|to)\s+hiring\b/i.test(q) ||
    /\bwhat(?:'s|\s+is)\s+(?:the\s+)?(?:risk|risks)\b.{0,50}\b(?:michael|him|hiring)\b/i.test(q) ||
    // "why might someone hesitate / be reluctant to hire michael/him"
    /\b(?:hesitate|reluctant|uncertain|worry|worried)\s+to\s+hire\b/i.test(q) ||
    /\bwhy\s+(?:might|would|could)\s+(?:someone|a\s+(?:hiring\s+manager|recruiter|employer))\s+(?:hesitate|be\s+reluctant|pause|worry)\b/i.test(q) ||
    // "what is the downside of hiring michael"
    /\bdownside\s+of\s+hiring\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard J: Current-focus / present-tense priority questions → relevant
  // "What is Michael focused on right now?", "What is he currently working on?",
  // "What are his main priorities?", "What are the main things Michael is working on?"
  // Without this guard these score ~+2 ("michael") → semi (140-token cap) — not enough
  // for a grounded current-focus answer. Classifying as relevant gives 300 tokens and
  // ensures the system prompt current-focus instruction fires with adequate budget.
  if (
    // "what is michael/he focused on right now / at the moment / currently / these days"
    /\bwhat\s+is\s+(?:michael|he)\s+(?:focused|working|doing|concentrating|prioritizing)\b/i.test(q) ||
    // "what are michael's / his current / main / top priorities / focus areas / goals"
    /\bwhat\s+are\s+(?:michael'?s?|his)\s+(?:current\s+|main\s+|top\s+|key\s+)?(?:priorities|focus\s+areas?|goals|main\s+things|projects?\s+right\s+now)\b/i.test(q) ||
    // "what are the main things michael is working on"
    /\bwhat\s+are\s+the\s+(?:main|key|top|primary)\s+things\s+(?:michael|he)\s+(?:is\s+)?(?:working\s+on|doing|focused\s+on)\b/i.test(q) ||
    // "what is he / michael currently working on / doing / focused on"
    /\bwhat\s+is\s+(?:he|michael)\s+currently\b/i.test(q) ||
    // "what's michael / he working on / focused on / doing right now / these days / currently"
    /\bwhat'?s?\s+(?:michael|he)\s+(?:working\s+on|focused\s+on|doing|up\s+to)\b/i.test(q) ||
    // "what is michael's current focus / main focus / priority right now"
    /\bwhat\s+is\s+(?:michael'?s?|his)\s+(?:current|main|top|key|primary)\s+(?:focus|priority|direction|goal)\b/i.test(q) ||
    // "what is michael doing these days / right now / at the moment"
    /\bwhat\s+is\s+michael\s+doing\s+(?:these\s+days|right\s+now|at\s+the\s+moment|now)\b/i.test(q) ||
    // "is michael actively looking / searching for work / a role / a job"
    /\bis\s+michael\s+(?:actively\s+)?(?:looking|searching|seeking|hunting)\s+(?:for\s+)?(?:work|a\s+role|a\s+job|new\s+(?:role|opportunities?|position)|opportunities?)\b/i.test(q) ||
    // "what are michael's / his current projects / active projects"
    /\bwhat\s+are\s+(?:michael'?s?|his)\s+current\s+(?:projects?|activities|work)\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard I: Comparison-with-another-candidate questions → relevant
  // "I have another candidate named Bryan who seems stronger than Michael"
  // "Why choose Michael over someone more experienced?"
  // Without this guard these score only +2 ("michael") → semi (140-token cap),
  // which forces the LLM to give a generic answer ignoring the comparison context.
  if (
    // "another candidate [named/who/that]" — explicit comparison context
    /\banother\s+candidate\b/i.test(q) ||
    // "why choose/pick/hire/go with michael over [someone else]"
    /\bwhy\s+(?:choose|pick|hire|go\s+with)\s+(?:michael|him)\s+over\b/i.test(q) ||
    // "better fit/candidate/hire/choice than michael/him"
    /\bbetter\s+(?:fit|candidate|hire|choice)\s+than\s+(?:michael|him)\b/i.test(q) ||
    // "stronger/more experienced/more qualified than michael/him"
    /\b(?:stronger|more\s+experienced|more\s+qualified)\s+than\s+(?:michael|him)\b/i.test(q) ||
    // "michael vs [other person/candidate]" — direct comparison framing
    /\bmichael\s+vs\.?\s+\w/i.test(q) ||
    // "compare michael to [someone]"
    /\bcompare\s+(?:michael|him)\s+to\b/i.test(q)
  ) {
    return 'relevant';
  }

  // Hard guard K: Identity, positioning, education, technical skill level, AI tooling,
  // career direction, and MichaeLLM product questions → relevant
  //
  // Added 2026-09 with the knowledge-base update. Every family below is a question the
  // KB can now answer well, and every one of them scored 0 to +2 under the normal scorer
  // ("Who is Michael?" scores +2 for the name), landing in semi with a 140-token cap.
  // That cap is too tight for the JSON envelope, so parseLLMJson truncates and the
  // generic fallback fires, which is exactly what "Who is Michael?" did before this.
  //
  // TWO SAFETY RAILS, because this guard leans on topic keywords rather than sentence
  // shape, and a bare keyword must never buy an out-of-scope question a relevant budget:
  //
  //   1. `subjectIsMichael` — the keyword families below (python, courses, AI tools,
  //      complex systems) only fire when the question is actually ABOUT him. Without it
  //      "what is RAG?" as a general tutorial question would score as portfolio context.
  //   2. `isTaskRequest` — asking the assistant to DO something technical is general
  //      coding help, which the prompt lists as out of scope. "Can you write me a Python
  //      script?" contains "you", so rail 1 alone would let it through. This bails out
  //      first and lets it fall to the scorer, where it belongs.
  const subjectIsMichael = /\b(michael|michael'?s|he|his|him|your|you)\b/i.test(q);
  const isTaskRequest =
    /\b(?:write|generate|create|build|make|fix|debug|explain\s+how\s+to|show\s+me\s+how\s+to|help\s+me)\b.{0,30}\b(?:code|script|function|program|app|component|snippet|query|regex|for\s+me)\b/i.test(q) ||
    /\bhow\s+do\s+i\b/i.test(q);

  if (
    !isTaskRequest &&
    (
    // ── Identity and positioning ──
    // "who is michael?" / "tell me about michael" / "what does michael do?"
    /\bwho\s+is\s+(?:michael|he)\b/i.test(q) ||
    /\btell\s+me\s+about\s+michael\b/i.test(q) ||
    /\bwhat\s+does\s+(?:michael|he)\s+do\b/i.test(q) ||
    // "what kind of designer is michael" / "how would you describe michael"
    /\bwhat\s+(?:kind|type|sort)\s+of\s+designer\b/i.test(q) ||
    /\bhow\s+would\s+you\s+describe\s+(?:michael|him)\b/i.test(q) ||
    // "what is an AI-native builder" / "why does he call himself an AI builder"
    /\bai[-\s]?native\b/i.test(q) ||
    /\bai\s+builder\b/i.test(q) ||

    // ── Education, courses, learning ──
    // "what did michael study" / "what has he studied" / "where did he study"
    /\b(?:what|where)\s+(?:did|has|have)\s+(?:michael|he)\s+(?:study|studied|learn|learned|learnt)\b/i.test(q) ||
    // "what courses / what has he recently studied / what is his education"
    (subjectIsMichael &&
      /\b(?:courses?|education|degree|diploma|specialization|specialisation|studies|bootcamp|certification|certificate)\b/i.test(q)) ||
    // "did michael study X" / "has michael studied X"
    /\b(?:did|has|have)\s+(?:michael|he)\s+(?:study|studied)\b/i.test(q) ||

    // ── Technical skill level ──
    // "does michael know python/html/css" / "how well does he know python"
    (subjectIsMichael &&
      /\b(?:python|html|css|javascript|typescript|flask|frontend|front[-\s]end)\b/i.test(q)) ||
    // "how technical is michael" / "is michael technical"
    /\bhow\s+technical\b/i.test(q) ||
    /\b(?:is|how)\s+(?:michael|he)\s+technical\b/i.test(q) ||
    // "is michael a developer/engineer/programmer"
    /\b(?:is|was)\s+(?:michael|he)\s+an?\s+(?:developer|engineer|programmer|coder|software\s+engineer)\b/i.test(q) ||
    // "can michael build something beyond figma" / "build beyond figma"
    /\bbeyond\s+figma\b/i.test(q) ||
    // "how does michael work with developers" / "does knowing code make him a better designer"
    /\bwork(?:s|ing)?\s+with\s+(?:developers?|engineers?)\b/i.test(q) ||
    /\bknowing\s+(?:how\s+to\s+)?code\b/i.test(q) ||

    // ── AI implementation, automation, specific AI tooling ──
    // "does michael use make / n8n" / "automation experience"
    (subjectIsMichael &&
      /\b(?:n8n|make\.com|zapier|automations?|automation\s+workflows?)\b/i.test(q)) ||
    // Bare "Make" is the automation platform ONLY in a tool-usage frame. Matching
    // \bmake\b on its own would swallow "did he make this?", which is a different
    // question with a different answer.
    (subjectIsMichael &&
      /\b(?:use|uses|used|using|know|knows|familiar\s+with|work(?:s|ed|ing)?\s+with)\s+make\b/i.test(q)) ||
    // "does michael understand RAG" / "has he worked with LLM APIs" / "agents", "embeddings"
    (subjectIsMichael &&
      /\b(?:rag\b|retrieval[-\s]augmented|llm\s+api|llm\s+apis|large\s+language\s+model|embeddings?|vector\s+database|ai\s+agents?)\b/i.test(q)) ||
    // "what AI implementation experience" / "AI engineering"
    (subjectIsMichael && /\bai\s+(?:implementation|engineering|development|automation|workflows?)\b/i.test(q)) ||
    // "how does michael use AI" / "how does AI affect his design workflow"
    /\bhow\s+does\s+(?:michael|he)\s+use\s+ai\b/i.test(q) ||
    /\bhow\s+does\s+ai\b.{0,40}\b(?:workflow|process|design|work)\b/i.test(q) ||
    // "what AI tools does michael use"
    /\bwhat\s+ai\s+tools?\b/i.test(q) ||
    // named AI tools
    (subjectIsMichael &&
      /\b(?:claude\s+code|claude|codex|cursor|loveable|lovable|midjourney|openai)\b/i.test(q)) ||

    // ── Career direction ──
    // "what kind of role is michael looking for" / "what is he looking for next"
    /\b(?:what|which)\s+(?:kind|type|sort)\s+of\s+(?:role|job|position|team|company)\b/i.test(q) ||
    /\b(?:looking\s+for|open\s+to)\b.{0,30}\b(?:next|role|job|position|opportunit)/i.test(q) ||
    // "where is michael heading professionally" / "what does he want to grow in"
    /\bwhere\s+is\s+(?:michael|he)\s+(?:heading|going)\b/i.test(q) ||
    /\b(?:grow|develop)\s+in\b.{0,30}\b(?:next|future|career)\b/i.test(q) ||
    // "what roles could fit him"
    /\b(?:what|which)\s+roles?\b.{0,30}\b(?:fit|suit|work\s+for)\b/i.test(q) ||

    // ── MichaeLLM the product ──
    // "what is michaellm" / "why did he build michaellm" / "how does michaellm work"
    /\bmichae?[-\s]?llm\b/i.test(q) ||
    // "what is walkthrough / listen / ask mode" / "difference between ask and guide"
    /\bwhat\s+is\s+(?:the\s+)?(?:walkthrough|listen|ask|guide)\b/i.test(q) ||
    /\bdifference\s+between\s+ask\s+and\s+guide\b/i.test(q) ||
    // "how do you know which section i'm viewing" / "how do you know where i am"
    /\bhow\s+do\s+you\s+know\b.{0,40}\b(?:section|page|viewing|looking|reading|where\s+i)\b/i.test(q) ||
    // "what am i looking at" — contextual, needs the full budget to use page context well
    /\bwhat\s+am\s+i\s+(?:looking\s+at|reading|seeing)\b/i.test(q) ||

    // ── Complex systems calibration ──
    (subjectIsMichael && /\bcomplex\s+systems?\b/i.test(q))
    )
  ) {
    return 'relevant';
  }

  let score = 0;

  // +4: Project name — highly specific to portfolio, almost always portfolio-context
  //
  // MICHAELLM WAS MISSING HERE, and that omission was most of a reported bug:
  // "What can you tell me about MichaeLLM?" scored 0, fell into `semi` with its
  // 140-token cap, and came back as "I don't have information on MichaeLLM"
  // while the visitor was standing inside its case study.
  //
  // Its name is also the one a visitor is least likely to type exactly, so the
  // spellings are normalized rather than matched literally. `michael` alone is
  // deliberately NOT in the pattern: it already scores +2 as the name, and
  // treating it as a project reference would score every question about
  // Michael as a question about a project.
  //
  // The projects are the portfolio catalog's, by title and alias (portfolio.ts):
  // Product Design Copilot scored +1 here for a day after it was listed, because
  // this was a hand-typed list of four. EXTRA_NAME_PATTERN adds what the catalog
  // cannot: Yuvital, which is experience rather than a project, and MichaeLLM's
  // misspellings.
  if (mentionedProjects(q).length > 0 || EXTRA_NAME_PATTERN.test(q)) score += 4;

  // +3: "your [design/portfolio/…]" — question directed at Michael
  if (/\byour\b.{0,40}\b(approach|process|work|project|experience|research|design|method|tool|skill|background|portfolio|case|role|team|collaboration|decision|choice)\b/i.test(q)) score += 3;

  // +3: "do/can/have/would you [professional action]" — capability question to Michael
  if (/\b(?:do|can|have|did|could|would)\s+you\b.{0,50}\b(design|experience|work|approach|build|create|handle|know|understand|think|solve|tackle|research|test|collaborate)\b/i.test(q)) score += 3;

  // +3: "how would you/michael [design/approach/…]" — professional design intent
  if (/\bhow\s+(?:would|do|did|might)\s+(?:you|michael)\b.{0,60}\b(design|approach|handle|think\s+about|build|tackle|solve|structure|plan|prioritize|research|test)\b/i.test(q)) score += 3;

  // +2: "michael" or "sheinberg" name — strong signal but not standalone sufficient.
  // Third-person pronouns count the same: in this assistant "he" is Michael, and
  // "What kind of Product Designer is he?" must not score below the same question
  // with his name in it.
  if (/\b(michael|sheinberg|he|his|him)\b/i.test(q)) score += 2;

  // +2: A technology one of the portfolio projects lists ("Why did Michael use
  //     Qdrant?"), from the catalog. With "Michael" or "he" that is relevant.
  if (mentionsProjectTechnology(q)) score += 2;

  // +2: Specific UX/process vocabulary
  if (/\b(ux\s+process|design\s+process|user\s+research|case\s+stud|information\s+arch|design\s+decision|usability\s+test|user\s+flow|design\s+sprint|product\s+thinking)\b/i.test(q)) score += 2;

  // +2: Direct hiring/portfolio context
  if (/\b(portfolio|hire|hiring|recrui|his\s+(?:work|background|experience|projects?)|what\s+(?:can|has|did|does)\s+(?:he|michael)|tell\s+me\s+about\s+his)\b/i.test(q)) score += 2;

  // +1: General design/product adjacent signals (includes wellness/fitness/health domains
  //     because Michael has real professional wellness experience at Yuvital — these are
  //     never off-topic, and the larger token budget prevents JSON truncation for these answers).
  //     Also includes chatbot/guide/assistant/widget as portfolio-adjacent meta signals — a
  //     safety net for edge-case phrasings not caught by hard guards E/F.
  //     Career and evaluation words sit here too, so that a hiring question about him
  //     ("Would he be a good fit for a small AI startup?") reaches the relevant budget.
  if (/\b(design(?:er|ing|ed)?|products?|ux\b|ui\b|user\b|prototype|wireframe|figma|saas|dashboard|mobile\s+app|interface|iterate|sprint|agile|handoff|accessibility|usability|wellness|fitness|health\b|sports\b|chatbot|widget|guide\b|assistant|roles?|jobs?|positions?|startup|team|career|skills?|fit|experience|projects?|salary|mentor\w*|teach\w*)\b/i.test(q)) score += 1;

  // -5: Explicit off-topic utility requests
  if (/\b(give\s+me\s+(?:a\s+)?(?:recipe|workout|meal|training)\s*plan|recommend\s+(?:me\s+)?(?:a\s+)?(?:coin|stock|restaurant|movie|song|show)|what(?:'s|\s+is)\s+(?:the\s+)?(?:weather|temperature)\b|how\s+many\s+calories|convert\s+\d|translate\s+(?:this|that|\w+)\s+to)\b/i.test(q)) score -= 5;

  // -3: Off-topic factual queries
  if (/\b(capital\s+of|population\s+of|president\s+of|prime\s+minister\s+of|election\s+result|who\s+(?:will\s+win|won\b)|tonight'?s?\s+(?:game|match|score)|(?:game|match)\s+(?:score|result)\s+(?:tonight|today|last\s+night))\b/i.test(q)) score -= 3;

  if (score >= 3) return 'relevant';
  if (score >= 0) return 'semi';
  return 'not_relevant';
}

// ─── JSON parsing ─────────────────────────────────────────────────────────────

interface LLMPayload {
  category: AskCategory;
  answer: string;
  is_clarification: boolean;
  suggested_questions: string[];
  source_pointers: SourcePointer[];
  confidence: number;
  evidence_status?: EvidenceStatus;
}

function isValidCategory(c: unknown): c is AskCategory {
  return c === 'relevant' || c === 'semi' || c === 'not_relevant';
}

function parseLLMJson(raw: string): LLMPayload | null {
  try {
    // Strip markdown code fences if present
    const clean = raw.replace(/^```json?\s*/i, '').replace(/```\s*$/, '').trim();
    const obj = JSON.parse(clean);
    if (!isValidCategory(obj.category)) return null;
    if (typeof obj.answer !== 'string') return null;
    return {
      category: obj.category,
      answer: String(obj.answer),
      is_clarification: obj.is_clarification === true,
      suggested_questions: Array.isArray(obj.suggested_questions)
        ? obj.suggested_questions.slice(0, 3).map(String)
        : [],
      source_pointers: Array.isArray(obj.source_pointers) ? obj.source_pointers : [],
      confidence: typeof obj.confidence === 'number' ? obj.confidence : 0.7,
      evidence_status: obj.evidence_status,
    };
  } catch {
    return null;
  }
}

/**
 * Reads the Responses API result. Truncation is reported by the API itself, so
 * it is recognized here instead of being inferred from a JSON parse failure.
 */
function readOutput(data: any): { text: string; incomplete: boolean } {
  const message = data?.output?.find?.((item: any) => item?.type === 'message') ?? data?.output?.[0];
  const part = message?.content?.find?.((item: any) => item?.type === 'output_text') ?? message?.content?.[0];
  return {
    text: part?.text ?? data?.choices?.[0]?.message?.content ?? '', // fallback for chat completions format
    incomplete: data?.status === 'incomplete',
  };
}

/** Cuts at the last whole sentence within the limit, and never inside a link. */
export function trimToWordLimit(answer: string, limit: number): string {
  const words = answer.split(/\s+/);
  if (words.length <= limit) return answer;

  let head = words.slice(0, Math.ceil(limit)).join(' ');
  const openLink = head.lastIndexOf('[');
  if (openLink > head.lastIndexOf(')')) head = head.slice(0, openLink).trimEnd();

  const sentenceEnd = Math.max(head.lastIndexOf('. '), head.lastIndexOf('? '), head.lastIndexOf('! '));
  if (/[.?!]$/.test(head)) return head;
  if (sentenceEnd > head.length * 0.6) return head.slice(0, sentenceEnd + 1);
  return head.replace(/[\s,;:]+$/, '') + '…';
}

// ─── Contextual "this section" questions ──────────────────────────────────────
/**
 * A question that only makes sense because of where the visitor is standing.
 *
 * "Why is this relevant?", "What am I looking at?", "What problem does this
 * solve?", "How does this connect to the previous section?" carry no project
 * name and no "Michael", so `preclassifyQuestion` scores them near zero and
 * drops them into `semi` with its 140-token cap. That cap is too tight for the
 * JSON envelope, so they truncate and fall back to the generic apology. Observed
 * on stockvolution.aiworkflow with "Why is this section relevant?".
 *
 * The pre-classifier cannot see this, because it is given the question string
 * and nothing else. The page and section context lives on the payload, so the
 * upgrade has to happen here, where both are in scope.
 *
 * Deliberately narrow: it requires BOTH a deictic reference and an allowlisted
 * page from `sanitizeAskContext`. A question with no page context, or one that
 * names its subject outright, is left exactly as the scorer classified it.
 *
 * A conversation supplies context the same way a page does. "What about the
 * technical side?" scores zero alone and means something specific as a follow-up.
 */
// "its" counts: "How did Michael improve its performance?" on a case study points
// at that case study exactly as "it" does.
const DEICTIC_PATTERNS =
  /\b(this|these|that|those|here|it|its)\b|\b(section|page|screen|above|below|previous|next)\b|\bwhat am i\b/i;

/** The out-of-scope line the prompt reserves for not_relevant answers. */
export const BOUNDARY_SENTENCE = /\s*This assistant only supports Michael's portfolio and hiring context\.?/gi;

function isContextualPointerQuestion(payload: AskPayload): boolean {
  if (payload.current_page === undefined) return false;
  return DEICTIC_PATTERNS.test(payload.question);
}

/**
 * On a case study's page, a question in that case study's own words is about it:
 * "How does the UX score work?" on /copilot, "How does visual research work?".
 * The scorer cannot see the page; the vocabulary is the catalog's (portfolio.ts).
 */
function isAboutCurrentProject(payload: AskPayload): boolean {
  return sharesProjectVocabulary(payload.question, payload.current_page);
}

function isConversationFollowUp(payload: AskPayload): boolean {
  if (!payload.conversation_history?.length) return false;
  return DEICTIC_PATTERNS.test(payload.question) || payload.question.trim().split(/\s+/).length <= 8;
}

/**
 * Names the catalog cannot supply. Every portfolio project is matched by its
 * catalog title and aliases (portfolio.ts `mentionedProjects`); this adds only:
 *
 *   - Yuvital, his professional experience, which has no case study by design;
 *   - the spellings visitors actually type for MichaeLLM. It is one word with a
 *     doubled L, and "Michaellm", "Michael LM" and "michae llm" are the same
 *     project: a visitor who mistypes it is not asking a different question.
 */
const EXTRA_NAME_PATTERN = /\b(yuvital|michae?l?\s*l+m)\b/i;

// ─── Hebrew language guard ────────────────────────────────────────────────────
function isHebrew(text: string): boolean {
  if (text.length === 0) return false;
  const hebrewChars = (text.match(/[\u0590-\u05FF]/g) ?? []).length;
  return hebrewChars / text.length > 0.25;
}

// ─── Main handler ─────────────────────────────────────────────────────────────

export async function handleAsk(
  payload: AskPayload,
  openaiKey: string,
  model = 'gpt-4o-mini',
): Promise<AskResponse> {
  const { question, strike_count } = payload;

  const showPhone = PHONE_PATTERNS.test(question);

  // Language guard — return early without consuming API quota or counting a strike
  if (isHebrew(question)) {
    return {
      mode: 'ask',
      category: 'not_relevant',
      answer: 'This chatbot only supports questions in English.',
      suggested_questions: [],
      strike_count,
      locked: strike_count >= 2,
      source_pointers: [],
      confidence: 1.0,
      cta: { linkedin_url: null, email_url: null, phone: null },
    };
  }

  // Pre-classify to set the token cap before calling OpenAI.
  // When resolving a clarification, classify by the ORIGINAL question (not the short reply)
  // so the pre-classifier sees "How did he build this?" instead of "The portfolio itself."
  const questionForClassification =
    payload.pending_clarification_original_question?.trim() || question;
  const scored = preclassifyQuestion(questionForClassification);

  // A contextual question asked from inside a case study, or a follow-up inside a
  // conversation, is a real portfolio question, however generic its wording. Give
  // it the full answer budget rather than letting the scorer starve it into the
  // truncation fallback. Only upgrades `semi`: an off-topic question stays
  // off-topic and still earns its strike.
  const preCategory: AskCategory =
    scored === 'semi' &&
    (isContextualPointerQuestion(payload) || isConversationFollowUp(payload) || isAboutCurrentProject(payload))
      ? 'relevant'
      : scored;

  const tokenCap    = MAX_TOKENS[preCategory];

  const systemPrompt = buildSystemPrompt();

  // Page/section context, already sanitized against the portfolio allowlist in
  // index.ts. PAGE_META is derived from the catalog (portfolio.ts): every case
  // study, plus About, CV and the home page.
  let pageContext = '';
  const pageMeta = payload.current_page !== undefined ? PAGE_META[payload.current_page] : undefined;
  if (pageMeta) {
    pageContext = pageMeta.isProject
      ? `\n\n---\nUser context: The user is currently viewing the "${pageMeta.label}" project case study`
      : `\n\n---\nUser context: The user is currently on ${pageMeta.label}`;
    if (payload.current_section) {
      // The page's own title for the section when the portfolio sent one. The
      // id split is the fallback, and it is a poor label: `michaellm.continuity`
      // reads as "continuity" where the page calls it "It Comes With You".
      const sectionLabel =
        payload.current_section_title ??
        payload.current_section.split('.').pop() ??
        payload.current_section;
      pageContext += `, specifically the "${sectionLabel}" section`;
      const summary = sectionSummary(payload.current_page, payload.current_section);
      if (summary) pageContext += ` (what it covers: ${summary})`;
    }
    pageContext += '. Prioritize content about this context when answering, while drawing on the full knowledge base if the question is broader.';
    if (pageMeta.isProject) {
      pageContext += ` "This" and "here" mean ${pageMeta.label}. Never attribute another project's features to it.`;
    }
  }
  // Priority 3 of 4, under the question itself and the page and section: the
  // homepage category on screen. Background only, never a limit on the answer.
  if (payload.current_category) {
    const label = payload.current_category === 'built' ? 'Built' : 'Designed';
    pageContext +=
      `\nThe homepage is showing the "${label}" category of Michael's work (see the PORTFOLIO CATALOG). ` +
      'Use it only to resolve what "these projects" or "this side of his work" refers to. It never restricts what the visitor can ask, and it never outranks the question.';
  }

  // When the user replied to a clarification, add an explicit resolution instruction so the
  // LLM knows to combine the original intent with the clarification reply, not treat the
  // reply as a standalone question.
  const clarificationContext = payload.pending_clarification_original_question
    ? `\n\n---\nCLARIFICATION RESOLUTION: The user's previous message was "${payload.pending_clarification_original_question}" — you asked a clarifying question, and the current message is the user's reply. Use the full conversation history plus this reply to answer the original question with the clarified intent. Do NOT treat the reply as a standalone question. Do NOT set is_clarification: true in this response — answer fully.`
    : '';

  // Append category instruction so the model's answer length matches the budget
  const systemPromptWithCategory =
    systemPrompt +
    pageContext +
    clarificationContext +
    `\n\n---\nThis question has been pre-classified as category="${preCategory}". ` +
    `You MUST use this exact value in the "category" field of your JSON response. ` +
    `Keep your answer within the word target for that category.`;

  // Include prior conversation turns so the LLM has context to avoid repetition.
  // Capped at last 6 messages (3 exchanges) to keep token usage bounded.
  const historyMessages = (payload.conversation_history ?? [])
    .slice(-6)
    .map(h => ({ role: h.role as 'user' | 'assistant', content: h.content }));

  const requestBody = {
    model,
    input: [
      { role: 'system', content: systemPromptWithCategory },
      ...historyMessages,
      { role: 'user', content: question },
    ],
    text: {
      format: ANSWER_FORMAT,
    },
    temperature: 0.15,
    // Routes every Ask to the same OpenAI prompt cache. The ~34k-token system
    // prompt is identical on every call, but without a key requests spread
    // across machines and almost always miss (2 hits in 13 calls, measured
    // 2026-10-22); a hit roughly halves latency and bills the prefix at half
    // price. Only the public knowledge base is in the shared prefix: the
    // visitor's question and history come after it. No prompt_cache_retention:
    // the "24h" option is not supported for gpt-4o-mini, which keeps the
    // default in-memory cache (minutes of inactivity, up to an hour).
    prompt_cache_key: 'michaellm-ask',
  };

  let llmResult: LLMPayload | null = null;

  // Attempt up to 2 times. An answer that outruns its cap comes back truncated, and
  // retrying the same request would fail the same way, so the retry gets more room.
  // Anything else unusable gets one identical retry.
  let retryReason: 'incomplete' | 'unparsable' | null = null;
  let attempts = 0;
  let waited = false;

  for (let attempt = 0; attempt < 2 && !llmResult; attempt++) {
    attempts = attempt + 1;
    const startedAt = Date.now();
    const maxOutputTokens = retryReason === 'incomplete'
      ? Math.ceil(tokenCap * RETRY_CAP_MULTIPLIER)
      : tokenCap;
    const res = await fetch(OPENAI_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${openaiKey}`,
      },
      body: JSON.stringify({ ...requestBody, max_output_tokens: maxOutputTokens }),
    });

    if (!res.ok) {
      const { code, type } = readUpstreamError(await res.text().catch(() => ''));
      const retryAfterMs = upstreamRetryAfterMs(res.headers);

      // The code separates the 429s that pass from the one that does not: an empty
      // credit balance also arrives as 429 (`insufficient_quota`), and until this
      // line it looked exactly like a busy minute from outside.
      console.log(JSON.stringify({
        event: 'ask_upstream_error',
        status: res.status,
        code,
        type,
        retry_after_ms: res.status === 429 ? retryAfterMs : null,
      }));

      if (BILLING_ERROR.test(`${code} ${type}`)) {
        throw new QuotaExhaustedError(`OpenAI ${res.status} ${code ?? type}`);
      }

      // A blip gets one short, invisible retry. Anything longer belongs to the
      // visitor, who is told how long it is instead of watching a spinner.
      const transient = res.status === 429 || res.status >= 500;
      const waitMs = res.status === 429 ? retryAfterMs : SERVER_ERROR_WAIT_MS;
      if (transient && !waited && waitMs <= MAX_INLINE_WAIT_MS) {
        waited = true;
        await sleep(waitMs);
        attempt -= 1;
        continue;
      }

      // OpenAI 429 is a tokens-per-minute ceiling, not a bug. The whole knowledge
      // base is injected on every call, so a handful of simultaneous visitors can
      // reach the org's TPM limit. Throwing here surfaced as a 500 "Internal
      // error", which is both wrong (nothing is broken) and useless to the caller.
      // Rethrow it as a rate limit so index.ts can answer 429 and the portfolio's
      // existing rate_limited path shows a "try again in a moment" message.
      if (res.status === 429) {
        throw new RateLimitedError(`OpenAI rate limit ${code ?? type}`, Math.ceil(retryAfterMs / 1000));
      }

      throw new Error(`OpenAI error ${res.status} ${code ?? type ?? ''}`);
    }

    const data = await res.json() as any;

    // One line per OpenAI call: the only place cache hits and token spend are
    // visible from a deployed environment (`wrangler tail`, Workers Logs).
    // Token counts and timing only; never the question or the answer.
    const output = readOutput(data);
    llmResult = output.incomplete ? null : parseLLMJson(output.text);
    if (!llmResult) retryReason = output.incomplete ? 'incomplete' : 'unparsable';

    console.log(JSON.stringify({
      event: 'ask_usage',
      attempt,
      category: preCategory,
      cap: maxOutputTokens,
      status: data?.status ?? null,
      usable: llmResult !== null,
      openai_ms: Date.now() - startedAt,
      input_tokens: data?.usage?.input_tokens ?? null,
      cached_tokens: data?.usage?.input_tokens_details?.cached_tokens ?? null,
      output_tokens: data?.usage?.output_tokens ?? null,
      // The org's real tokens-per-minute ceiling and what is left of it. The
      // prompt grows with the portfolio (about 49k tokens with five case
      // studies), so this is what says how many calls a minute it can take,
      // rather than a limit remembered from an older account tier.
      tpm_limit: Number(res.headers.get('x-ratelimit-limit-tokens')) || null,
      tpm_remaining: Number(res.headers.get('x-ratelimit-remaining-tokens')) || null,
    }));
  }

  const usedFallback = !llmResult;

  // Hard fallback if both attempts fail (network partition, repeated truncation, etc.)
  if (!llmResult) {
    llmResult = {
      category: preCategory,
      answer: "I wasn't able to generate a response right now. Please try again or contact Michael directly.",
      is_clarification: false,
      suggested_questions: [],
      source_pointers: [],
      confidence: 0.3,
    };
  }

  // Override category with deterministic pre-classification — model must not change it.
  llmResult.category = preCategory;

  // The boundary phrase belongs to not_relevant answers only (the prompt's
  // classification rules). The model still appends it to an answer that has
  // already handled a fair question ("There are no usage figures for it. This
  // assistant only supports..."), which reads as refusing the visitor. Kept
  // only when nothing else was said.
  if (preCategory !== 'not_relevant') {
    const kept = llmResult.answer.replace(BOUNDARY_SENTENCE, '').replace(/[ \t]{2,}/g, ' ').trim();
    if (kept.length > 0) llmResult.answer = kept;
  }

  // Documents first: reviewLinks would send an unknown portfolio path to the homepage.
  // An off-topic question has no document to carry.
  const evidence = reviewEvidence(
    llmResult.answer,
    preCategory === 'not_relevant' ? new Set<string>() : evidenceTopics(payload),
    sourceIndex,
    payload.question,
  );

  // Every portfolio link goes to a real destination, as a link the frontend can render.
  const links = reviewLinks(evidence.answer, sourceIndex);
  // A public case study named in a portfolio answer is a link to its page, once.
  const mentions = preCategory === 'not_relevant' ? { answer: links.answer, linked: 0 } : linkProjectMentions(links.answer, sourceIndex);
  llmResult.answer = mentions.answer;

  // The writing rule, enforced: no long dash leaves the Worker.
  llmResult.answer = normalizeGeneratedCopy(llmResult.answer);
  llmResult.suggested_questions = normalizeGeneratedCopy(llmResult.suggested_questions);

  // Safety net: clarification is only valid for portfolio-context questions.
  // If the pre-classifier marked this not_relevant, the LLM should not be clarifying.
  // Also block clarification when we're already resolving one (to prevent loops).
  if (preCategory === 'not_relevant' || payload.pending_clarification_original_question) {
    llmResult.is_clarification = false;
  }

  // Clarification responses are short questions — skip all post-processing that only
  // makes sense for real answers (word-limit truncation, letter suffix, follow-up injection).
  if (llmResult.is_clarification) {
    const isStrikeC      = false; // clarifications never count as strikes
    const newStrikeCountC = strike_count;
    const lockedC         = newStrikeCountC >= 2;
    return {
      mode: 'ask',
      category: 'semi',
      answer: llmResult.answer,
      suggested_questions: [],
      strike_count: newStrikeCountC,
      locked: lockedC,
      cta: { linkedin_url: null, email_url: null, phone: null },
      source_pointers: [],
      confidence: llmResult.confidence,
      is_clarification: true,
    };
  }

  // Enforce length: truncate answer if over word limit for the category.
  // Reserve room for the letter suffix when it will be appended (~20 words).
  // Only consider the letter "already present" if the actual URL is in the answer
  // (making it clickable). Plain-text mentions no longer suppress the suffix.
  const answerMentionsLetter =
    llmResult.answer.includes(LETTER_URL) ||
    /\b(Alon\s+manager|Yuvital'?s?\s+CEO)\b/i.test(llmResult.answer);

  const needsLetter =
    PROOF_PATTERNS.test(question) &&
    preCategory !== 'not_relevant' &&
    !answerMentionsLetter;
  const wordLimit = (MAX_TOKENS[preCategory] / 2.2) - (needsLetter ? 20 : 0);
  llmResult.answer = trimToWordLimit(llmResult.answer, wordLimit);

  // Deterministically append recommendation letter for proof/experience/Yuvital questions.
  if (needsLetter) {
    llmResult.answer = llmResult.answer.trimEnd().replace(/\.?$/, '.') + LETTER_SUFFIX;
  }

  // ─── Guiding follow-ups for broad experience questions ────────────────────────
  // When the user asks a broad experience/background question and the LLM returned
  // no suggested_questions, inject 1–2 high-value guiding questions.
  // Phrasing is intentionally soft and recruiter-friendly — not salesy.
  const EXPERIENCE_BROAD_PATTERNS =
    /\b(work(?:ing)?\s+exp\w*|professional\s+exp\w*|work\s+(?:history|background)|what\s+(?:did|has)\s+(?:he|michael)\s+(?:done|worked?|do))\b/i;

  if (
    EXPERIENCE_BROAD_PATTERNS.test(question) &&
    preCategory !== 'not_relevant' &&
    llmResult.suggested_questions.length === 0
  ) {
    llmResult.suggested_questions = [
      "What did Michael do at Yuvital specifically?",
      "Does Michael have any recommendations from Yuvital?",
    ];
  }

  // ─── Yuvital context follow-up injection ──────────────────────────────────────
  // For Yuvital role/work/context questions that got fewer than 2 follow-ups,
  // inject a soft recommendation follow-up — so recruiters can verify the work
  // without it being pushed aggressively as the first suggestion.
  // Only fires when: question is Yuvital-relevant, not itself a proof question,
  // fewer than 2 suggestions exist, and none already reference recommendations.
  // A question about the company rather than his work is left alone.
  const YUVITAL_WORK_PATTERNS =
    /\b(yuvital|what\s+(?:did|has)\s+(?:he|michael)\s+(?:do|done|work\w*)|his\s+(?:role|work|experience)\s+at|wellness\s+(?:product|startup|company|app)|mobile\s+app\s+(?:design|experience|work))\b/i;
  const YUVITAL_COMPANY_PATTERNS =
    /\bwhat\s+(?:does\s+yuvital\s+do|(?:kind|type|sort)\s+of\s+company)\b/i;

  if (
    YUVITAL_WORK_PATTERNS.test(question) &&
    !YUVITAL_COMPANY_PATTERNS.test(question) &&
    preCategory !== 'not_relevant' &&
    !PROOF_PATTERNS.test(question) &&
    llmResult.suggested_questions.length < 2 &&
    !llmResult.suggested_questions.some(q => /recommendation|reference/i.test(q))
  ) {
    llmResult.suggested_questions.push("Does Michael have any recommendations from Yuvital?");
  }

  const isStrike      = preCategory === 'not_relevant';
  const newStrikeCount = isStrike ? strike_count + 1 : strike_count;
  const locked         = newStrikeCount >= 2;

  // Show LinkedIn/email CTA on strikes/lock, or when the user is explicitly
  // seeking to make contact (availability, hiring, reach out, etc.).
  const showCta = isStrike || locked || CONTACT_INTENT_PATTERNS.test(question) || isNdaSpecificQuestion(payload);

  // When CTA buttons will be rendered, strip inline [LinkedIn] and [email] markdown links
  // from the answer to prevent duplication — the buttons serve as the contact CTA.
  if (showCta) {
    for (const [link, label] of INLINE_CONTACT_LINKS) {
      llmResult.answer = llmResult.answer.replace(link, label);
    }
  }

  // Off-topic answers have no evidence to weigh, and a canned failure has none to claim.
  const review = reviewPointers(llmResult.source_pointers, llmResult.answer, sourceIndex);
  const evidenceStatus = preCategory === 'not_relevant' || usedFallback
    ? undefined
    : reconcileEvidence(llmResult.evidence_status, review.pointers);

  // Reliability counters for the whole request. No question or answer text.
  console.log(JSON.stringify({
    event: 'ask_result',
    category: preCategory,
    attempts,
    retry_reason: retryReason,
    fallback: usedFallback,
    pointers_kept: review.pointers.length,
    pointers_dropped: review.dropped,
    links_repaired: links.repaired,
    documents_linked: evidence.linked,
    documents_unlinked: evidence.unlinked,
    evidence_status: evidenceStatus ?? null,
  }));

  return {
    mode: 'ask',
    category: preCategory,
    answer: llmResult.answer,
    suggested_questions: usedFallback ? [] : llmResult.suggested_questions,
    strike_count: newStrikeCount,
    locked,
    cta: {
      linkedin_url: showCta ? CTA.linkedin_url : null,
      email_url:    showCta ? CTA.email_url    : null,
      phone:        showPhone ? CONTACT.phone : null,
    },
    source_pointers: review.pointers,
    confidence: llmResult.confidence,
    ...(usedFallback ? { degraded: true } : {}),
    ...(evidenceStatus ? { evidence_status: evidenceStatus } : {}),
    is_clarification: false,
  };
}
