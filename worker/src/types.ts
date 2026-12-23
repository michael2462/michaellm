// ─── Cloudflare Worker env bindings ──────────────────────────────────────────

export interface Env {
  /** OpenAI API key — set via: wrangler secret put OPENAI_API_KEY */
  OPENAI_API_KEY: string;
  /**
   * Comma-separated list of allowed CORS origins.
   * Must include https://michaelsheinberg.com.
   * Example: "https://michaelsheinberg.com,https://michael-sheinberg-portfolio-preview.michael2462.workers.dev"
   * Set via: wrangler secret put ALLOWED_ORIGINS
   */
  ALLOWED_ORIGINS: string;
  /**
   * Optional OpenAI model override.
   * Defaults to gpt-4o-mini if not set.
   * Set via wrangler.toml [vars] or: wrangler secret put OPENAI_MODEL
   */
  OPENAI_MODEL?: string;
  /**
   * Shared secret proving a request came through the portfolio's own proxy.
   * Optional. While it is unset the Worker ignores the forwarded client IP and
   * keys its rate limit on CF-Connecting-IP. Must match AI_GUIDE_PROXY_SECRET in
   * the portfolio. Set via: wrangler secret put AI_GUIDE_PROXY_SECRET
   */
  AI_GUIDE_PROXY_SECRET?: string;
}

// ─── Inbound request body ────────────────────────────────────────────────────

export interface OnboardingPayload {
  mode: 'onboarding';
  role: string;
  business_context: string;      // single value from business context options
  product_categories: string[];  // 1–2 values from product category options
  step3_selections: string[];    // max 3, from focus options
}

export interface AskPayload {
  mode: 'ask';
  question: string;
  strike_count: number; // client-reported; worker also validates
  /** Last N prior turns for conversation-aware answers. Excludes the current question. */
  conversation_history?: { role: 'user' | 'assistant'; content: string }[];
  /**
   * Current portfolio page slug (e.g. "tripair", "stockvolution", "innopark", "about").
   * Validated against the known page allowlist in index.ts before use.
   */
  current_page?: string;
  /**
   * Current section ID (e.g. "tripair.research").
   * Validated to belong to current_page's section set before use.
   */
  current_section?: string;
  /**
   * The section's human title, as the page names it. Additive metadata only:
   * `current_section` remains the validated identity. Sanitized in index.ts
   * before it reaches the prompt.
   */
  current_section_title?: string;
  /**
   * The homepage category the visitor has on screen ("designed" | "built").
   * Sent by the portfolio only on the homepage with no project in view, so it
   * is the weakest context there is. Sanitized in index.ts.
   */
  current_category?: 'designed' | 'built';
  /**
   * When set, the current `question` is a clarification reply to this original question.
   * The worker uses this for pre-classification (so the reply isn't misclassified)
   * and injects it into the system prompt so the LLM answers the original intent.
   */
  pending_clarification_original_question?: string;
}

export type RequestPayload = OnboardingPayload | AskPayload;

// ─── Outbound response shapes ────────────────────────────────────────────────

export interface OnboardingSectionRec {
  title: string;       // visible_titles[0] from projects.json
  anchor_url: string;  // section_url from projects.json
  why: string;         // section.summary — what this section shows
}

export interface OnboardingRecommendedProject {
  title: string;
  url: string;
  why_for_you: string[];           // 1–2 bullets grounded in inputs + KB
  sections_for_you: OnboardingSectionRec[];  // 1–2 section recommendations
}

export interface OnboardingSummary {
  headline: string;               // short, e.g. "Start with InnoPark"
  personalized_reasoning: string; // 1 sentence, role-aware
  input_echo: {
    role: string;
    business_context: string;
    product_categories: string[];
    step3_selections: string[];
  };
}

export interface OnboardingResponse {
  mode: 'onboarding';
  summary: OnboardingSummary;
  recommended: OnboardingRecommendedProject[];
}

export type AskCategory = 'relevant' | 'semi' | 'not_relevant';

/**
 * Where an answer's evidence came from.
 *
 * `education` and `michaellm` joined the list in the 2026-09 knowledge pass,
 * when those became knowledge sections of their own. The model was already
 * emitting them, so this makes the type tell the truth rather than quietly
 * disagreeing with the responses it describes. grounding.ts validates them
 * against the knowledge base. Nothing renders them today; they are diagnostic.
 */
export interface SourcePointer {
  source:
    | 'about'
    | 'cv'
    | 'linkedin'
    | 'project'
    | 'experience'
    | 'faq'
    | 'education'
    | 'michaellm';
  ref: string;
}

/**
 * What kind of evidence an answer rests on. Additive: the portfolio ignores it.
 * See reconcileEvidence in grounding.ts.
 */
export type EvidenceStatus = 'grounded' | 'inferred' | 'insufficient_evidence';

export interface AskCta {
  linkedin_url: string | null;
  email_url: string | null;
  phone: string | null;
}

export interface AskResponse {
  mode: 'ask';
  category: AskCategory;
  answer: string;
  suggested_questions: string[];
  strike_count: number;
  locked: boolean;
  cta: AskCta;
  source_pointers: SourcePointer[];
  /** The model's own rough estimate. Not a calibrated probability. */
  confidence: number;
  evidence_status?: EvidenceStatus;
  /**
   * True when the assistant is asking a clarifying question instead of answering.
   * The frontend tracks this to combine the original question + reply on the next turn.
   */
  is_clarification?: boolean;
  /** True when no real answer exists: the canned fallback fired. Additive; older clients ignore it. */
  degraded?: boolean;
}

export type ApiResponse = OnboardingResponse | AskResponse;

// ─── Project KB shape (subset used by routing) ───────────────────────────────

export interface ProjectSection {
  sectionId: string;
  section_url: string;
  visible_titles: string[];
  summary: string;
}

export interface KBProject {
  id: string;
  title: string;
  pageSlug: string;
  url: string;
  one_line_summary: string;
  routing_signals: {
    strong_for: string[];
    secondary_for: string[];
  };
  sections: ProjectSection[];
}
