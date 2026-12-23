// ─── Shared response types (mirror worker contract) ──────────────────────────

export type AskCategory = 'relevant' | 'semi' | 'not_relevant';

export interface SourcePointer {
  source: 'about' | 'cv' | 'linkedin' | 'project' | 'experience' | 'faq';
  ref: string;
}

export interface OnboardingSectionRec {
  title: string;
  anchor_url: string;
  why: string;
}

export interface OnboardingRecommendedProject {
  title: string;
  url: string;
  why_for_you: string[];
  sections_for_you: OnboardingSectionRec[];
}

export interface OnboardingResponse {
  mode: 'onboarding';
  summary: {
    headline: string;
    personalized_reasoning: string;
    input_echo: {
      role: string;
      business_context: string;
      product_categories: string[];
      step3_selections: string[];
    };
  };
  recommended: OnboardingRecommendedProject[];
}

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
  confidence: number;
}

export type ApiResponse = OnboardingResponse | AskResponse;

// ─── Widget UI state ──────────────────────────────────────────────────────────

export type Tab = 'onboarding' | 'ask';
export type OnboardingStep = 1 | 2 | 3 | 'results' | 'loading' | 'error';

export interface OnboardingSelections {
  role: string;
  businessContext: string;      // single value from business context options
  productCategories: string[];  // 1–2 values from product category options
  step3Selections: string[];    // max 3
}

export interface AskMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  category?: AskCategory;
  suggested_questions?: string[];
  cta?: AskCta;
}

// ─── Constants ────────────────────────────────────────────────────────────────

export const FONTS = {
  body: "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif",
} as const;

export const ROLES = [
  'Recruiter',
  'Design Manager',
  'Product Manager',
  'Founder',
  'Other',
] as const;

export const BUSINESS_CONTEXT_OPTIONS = [
  'B2B',
  'B2C',
  'Hybrid',
  'Agency / services',
] as const;

export const PRODUCT_CATEGORY_OPTIONS = [
  'Mobile',
  'SaaS',
  'AI product',
  'Desktop',
  'Marketplace',
] as const;

export const FOCUS_OPTIONS = [
  'Research and problem solving',
  'Product thinking and user flows',
  'UI quality and visual craft',
  'Complex systems',
  'Speed and execution',
  'Teamwork and delivery',
  'AI-assisted workflow',
] as const;
