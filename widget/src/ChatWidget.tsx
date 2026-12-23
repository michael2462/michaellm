/**
 * ChatWidget — Figma Sites Code Component
 * ─────────────────────────────────────────
 * This file is self-contained: no relative imports.
 * Paste the entire contents into a Figma Sites Code Component.
 * The only external dependency is React, which Figma provides.
 *
 * Placement: add to every page. It renders as a fixed overlay,
 * top-left, 91 px below the navbar. No props needed.
 */

import React, {
  useState,
  useEffect,
  useRef,
  useCallback,
  type KeyboardEvent,
  type CSSProperties,
} from 'react';

// ─── Config ───────────────────────────────────────────────────────────────────
// TWO deployment paths — keep them in sync:
//   Figma Sites direct paste  → this const is the runtime source of truth.
//                               Figma does not support relative imports; ./config is never loaded.
//   Vite bundled build        → widget/src/config.ts is authoritative; `npm run build`
//                               inlines it here automatically.
// To change the endpoint: update BOTH this line AND widget/src/config.ts.
const API_URL = 'https://your-worker.workers.dev/api/chat';

// ─── Touch device detection ───────────────────────────────────────────────────
// Used to choose hover (desktop) vs tap (mobile) for the ? tooltip.
const IS_TOUCH_DEVICE =
  typeof window !== 'undefined' && window.matchMedia('(pointer: coarse)').matches;

// ─── Design tokens ────────────────────────────────────────────────────────────

const C = {
  // Surfaces
  surface:      '#FFFFFF',
  surfaceSoft:  '#F7F8FA',
  surfaceCool:  '#F4F7FD',
  surfaceBlue:  '#F3F7FF',
  // Typography
  text:         '#0C0C0C',
  textStrong:   '#262626',
  textSec:      '#5F5F5F',
  textMuted:    '#8A8A8A',
  // Borders
  border:       '#D9D9D9',
  borderSoft:   '#E7E7E7',
  borderCtrl:   '#E3E3E3',
  // Accent
  accent:       '#85A8F4',
  accentStr:    '#7DA3F3',
  accentPale:   '#C8D8FA',
  accentHaze:   '#EAF1FF',
  accentBorder: 'rgba(133,168,244,0.32)',
  // Glows
  glow30:       'rgba(133,168,244,0.30)',
  glow22:       'rgba(133,168,244,0.22)',
  glow14:       'rgba(133,168,244,0.14)',
  glow08:       'rgba(133,168,244,0.08)',
  // Shadows
  shadow04:     'rgba(0,0,0,0.04)',
  shadow06:     'rgba(0,0,0,0.06)',
  // Errors
  error:        '#ef4444',
  errorSoft:    '#fef2f2',
  errorBorder:  'rgba(239,68,68,0.22)',
} as const;

// ─── Project theme system ─────────────────────────────────────────────────────
// Resolves a restrained accent theme from the current page slug.
// Applied only to small accent surfaces — labels, borders, glows — NOT card fills.

interface ResolvedTheme {
  accent:       string;
  accentBorder: string;
  accentHaze:   string;
  glow22:       string;
  glow08:       string;
  isGradient:   boolean;
  gradientCss:  string; // only meaningful when isGradient === true
}

const DEFAULT_THEME: ResolvedTheme = {
  accent:       '#85A8F4',
  accentBorder: 'rgba(133,168,244,0.32)',
  accentHaze:   '#EAF1FF',
  glow22:       'rgba(133,168,244,0.22)',
  glow08:       'rgba(133,168,244,0.08)',
  isGradient:   false,
  gradientCss:  '',
};

// Stockvolution gradient — derived from actual brand gradient (#34D399 emerald → #3B82F6 blue).
// Solid accent is sampled at ~60% toward blue so it reads as "this gradient" without being generic green.
const STOCKVOLUTION_GRADIENT = 'linear-gradient(135deg, #34D399 0%, #3B82F6 100%)';
// #38A3D1 = 60% blend between #34D399 and #3B82F6 (R:56 G:163 B:209) — premium teal-blue.
const STOCKVOLUTION_ACCENT = '#38A3D1';

const PROJECT_THEMES: Record<string, ResolvedTheme> = {
  tripair: {
    accent:       '#F8CC89',
    accentBorder: 'rgba(248,204,137,0.40)',
    accentHaze:   '#FEF7E9',
    glow22:       'rgba(248,204,137,0.22)',
    glow08:       'rgba(248,204,137,0.08)',
    isGradient:   false,
    gradientCss:  '',
  },
  innopark: {
    accent:       '#B09AEC',
    accentBorder: 'rgba(176,154,236,0.40)',
    accentHaze:   '#F0ECFB',
    glow22:       'rgba(176,154,236,0.22)',
    glow08:       'rgba(176,154,236,0.08)',
    isGradient:   false,
    gradientCss:  '',
  },
  stockvolution: {
    accent:       STOCKVOLUTION_ACCENT,
    accentBorder: 'rgba(56,163,209,0.38)',
    accentHaze:   '#E8F5FC',
    glow22:       'rgba(56,163,209,0.22)',
    glow08:       'rgba(56,163,209,0.08)',
    isGradient:   true,
    gradientCss:  STOCKVOLUTION_GRADIENT,
  },
};

function resolveTheme(pageSlug: string): ResolvedTheme {
  return PROJECT_THEMES[pageSlug] ?? DEFAULT_THEME;
}

// Extract slug from a project URL (e.g. "https://michaelsheinberg.com/tripair" → "tripair").
function extractProjectSlug(url: string): string {
  try { return new URL(url).pathname.replace(/^\//, '').split('/')[0]; } catch { return ''; }
}

const FONT = "'Poppins', -apple-system, BlinkMacSystemFont, sans-serif";

// ─── Widget size constraints ──────────────────────────────────────────────────
const MIN_W        = 320;
const MIN_H        = 440;
const MAX_W        = 640;
const MAX_H        = 840;
const DEFAULT_SIZE = { w: 380, h: 560 };
// Mobile-only defaults (viewports ≤ 540px wide). Slightly more compact so the
// widget fits a phone screen without dominating it. Desktop/tablet unchanged.
const MOBILE_DEFAULT_SIZE = { w: 320, h: 480 };
// Chrome height consumed by header + tabs bar + body padding in the open panel.
// Subtracted from the viewport-safe max to cap the onboarding body scroll area.
const PANEL_CHROME_H = 140; // header ~44 + tabs ~54 + body padding 32 + margin

function clampSize(w: number, h: number): { w: number; h: number } {
  // On narrow phone viewports use a wider margin so the open panel doesn't
  // span edge-to-edge. Desktop/tablet keep the original 24px gap.
  const vw = window.innerWidth;
  const isMobileVp = vw <= 540;
  const edgeGapW = isMobileVp ? 48 : 24;
  const maxW = Math.min(MAX_W, vw - edgeGapW);
  const maxH = Math.min(MAX_H, window.innerHeight - 24);
  // On viewports smaller than the preferred minimums, let the widget compress
  // below MIN rather than overflow the screen.  Math.min ensures the floor
  // never exceeds the ceiling (which would make the clamp unsolvable).
  const minW = Math.min(isMobileVp ? 280 : MIN_W, maxW);
  const minH = Math.min(isMobileVp ? 380 : MIN_H, maxH);
  return {
    w: Math.max(minW, Math.min(maxW, w)),
    h: Math.max(minH, Math.min(maxH, h)),
  };
}

// ─── Mobile corner snap ───────────────────────────────────────────────────────
// On mobile (viewport ≤ 540 px) the closed widget snaps to the nearest screen
// corner instead of floating at an arbitrary position.

const MOBILE_CORNER_GAP = 16; // px from each screen edge when snapped

type MobileCorner = 'TL' | 'TR' | 'BL' | 'BR';

// Translate a corner name → pixel {x, y} for the widget element.
// Top corners sit below the navbar (y = 91); bottom corners hug the bottom edge.
function cornerToPos(corner: MobileCorner, elemW: number, elemH: number): { x: number; y: number } {
  const g  = MOBILE_CORNER_GAP;
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  return {
    x: (corner === 'TR' || corner === 'BR') ? vw - elemW - g : g,
    y: (corner === 'BL' || corner === 'BR') ? vh - elemH - g : 91,
  };
}

// Return the nearest corner label for an element at (x, y) with given dimensions.
function posToNearestCorner(x: number, y: number, elemW: number, elemH: number): MobileCorner {
  const cx = x + elemW / 2;
  const cy = y + elemH / 2;
  const tb = cy < window.innerHeight / 2 ? 'T' : 'B';
  const lr = cx < window.innerWidth  / 2 ? 'L' : 'R';
  return `${tb}${lr}` as MobileCorner;
}

// ─── Options (must match policies.json exactly) ───────────────────────────────

const ROLES = [
  'Recruiter',
  'Design Manager',
  'Product Manager',
  'Founder',
  'Other',
] as const;

// Step 2: Business context (Group 1 — single-select, exactly 1)
const BUSINESS_CONTEXT_OPTIONS = [
  'B2B',
  'B2C',
  'Hybrid',
  'Agency / services',
] as const;

// Step 2: Product category (Group 2 — multi-select, 1–2)
const PRODUCT_CATEGORY_OPTIONS = [
  'Mobile',
  'SaaS',
  'AI product',
  'Desktop',
  'Marketplace',
] as const;

const PRODUCT_CATEGORY_MAX = 2;

// Step 3: Focus
const FOCUS_OPTIONS = [
  'Research and problem solving',
  'Product thinking and user flows',
  'UI quality and visual craft',
  'Complex systems',
  'Speed and execution',
  'Teamwork and delivery',
  'AI-assisted workflow',
] as const;

const STEP3_MAX = 3;


// ─── Types ────────────────────────────────────────────────────────────────────

type AskCategory = 'relevant' | 'semi' | 'not_relevant';
type Tab = 'onboarding' | 'ask';
type OnboardingStep = 1 | 2 | 3 | 'results' | 'loading' | 'error';

interface OnboardingSectionRec {
  title: string;
  anchor_url: string;
  why: string;
}

interface OnboardingRecommendedProject {
  title: string;
  url: string;
  why_for_you: string[];
  sections_for_you: OnboardingSectionRec[];
}

interface OnboardingResponse {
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

interface AskCta {
  linkedin_url: string | null;
  email_url: string | null;
  phone: string | null;
}

interface AskResponse {
  mode: 'ask';
  category: AskCategory;
  answer: string;
  suggested_questions: string[];
  strike_count: number;
  locked: boolean;
  cta: AskCta;
  /** True when the backend is asking a clarifying question instead of answering. */
  is_clarification?: boolean;
}

interface AskMessage {
  id: string;
  role: 'user' | 'assistant';
  text: string;
  suggested_questions?: string[];
  cta?: AskCta;
  pageSlug?: string; // slug of the page active when this assistant message was generated
}

interface OnboardingSelections {
  role: string;
  businessContext: string;      // single value from business context options
  productCategories: string[];  // 1–2 values from product category options
  step3Selections: string[];    // max 3
}

// ─── Analytics ────────────────────────────────────────────────────────────────
// Replace the body of track() to plug in Mixpanel, PostHog, etc.

function track(event: string, props?: Record<string, unknown>): void {
  try { console.log('[analytics]', event, props ?? ''); } catch { /* never throw */ }
}

// ─── Clarification helpers ────────────────────────────────────────────────────
// Returns true when a user message is likely a short clarification reply (not a new question).
// Used to decide whether to send `pending_clarification_original_question` to the worker.
// Heuristic: short, no trailing ?, doesn't start with a question/imperative word.
function isLikelyClarificationReply(text: string): boolean {
  const t = text.trim();
  if (t.endsWith('?')) return false;
  if (t.length > 80) return false;
  const lower = t.toLowerCase();
  // Starts with a word that strongly signals a new question or imperative
  if (/^(what|who|where|when|why|how|tell\b|explain|describe|show|give|can you|could you|does|did|is\b|are\b|do\b|will\b|would\b|has\b|have\b|not\s)/.test(lower)) return false;
  return true;
}

// ─── Session-persistent state ─────────────────────────────────────────────────
// Wraps useState so the value is read from sessionStorage on mount and written
// back on every change. Keyed with a versioned namespace (cwv1_*) so future
// schema changes can bump to cwv2_ without stale-data collisions.

function useSessionState<T>(key: string, defaultValue: T): [T, React.Dispatch<React.SetStateAction<T>>] {
  const [state, setState] = useState<T>(() => {
    try {
      const stored = sessionStorage.getItem(key);
      return stored !== null ? (JSON.parse(stored) as T) : defaultValue;
    } catch {
      return defaultValue;
    }
  });
  const set = useCallback((value: T | ((prev: T) => T)) => {
    setState(prev => {
      const next = typeof value === 'function' ? (value as (prev: T) => T)(prev) : value;
      try { sessionStorage.setItem(key, JSON.stringify(next)); } catch { /* quota / SSR */ }
      return next;
    });
  }, [key]);
  return [state, set];
}

// Mobile pre-navigation cleanup — writes sessionStorage so the widget mounts
// closed at the bottom-right corner after a full-page internal portfolio navigation.
// Called before window.location.href assignments and internal <a> clicks on mobile.
function mobilePreNavWrite(): void {
  if (typeof window === 'undefined' || window.innerWidth > 540) return;
  try {
    sessionStorage.setItem('cwv1_open',          JSON.stringify(false));
    sessionStorage.setItem('cwv1_mobile_corner', JSON.stringify('BR'));
  } catch { /* quota */ }
}

// ─── Base styles ──────────────────────────────────────────────────────────────

const S: Record<string, CSSProperties> = {
  widget: {
    position: 'fixed',
    // top/left are controlled by draggable position state — not set here
    zIndex: 9999,
    fontFamily: FONT,
    fontSize: '14px',
    color: C.text,
    lineHeight: '1.5',
  },
  panel: {
    background: C.surface,
    borderRadius: '26px',
    boxShadow: '0 12px 32px rgba(0,0,0,0.06), 0 2px 8px rgba(0,0,0,0.04)',
    border: `1px solid ${C.borderCtrl}`,
    display: 'flex',
    flexDirection: 'column',
    overflow: 'hidden',
    position: 'relative' as const,
  },
  header: {
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'space-between',
    padding: '16px 16px 0',
    // cursor and userSelect are applied inline (depend on IS_TOUCH_DEVICE + drag state)
  },
  title: {
    fontSize: '11px',
    fontWeight: 500,
    color: C.textMuted,
    letterSpacing: '0.06em',
    textTransform: 'uppercase' as const,
  },
  headerRight: {
    display: 'flex',
    alignItems: 'center',
    gap: '6px',
    position: 'relative' as const,
  },
  iconBtn: {
    background: C.surface,
    border: `1px solid ${C.borderCtrl}`,
    cursor: 'pointer',
    color: C.textSec,
    width: '28px',
    height: '28px',
    borderRadius: '8px',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    fontFamily: FONT,
    flexShrink: 0,
    boxSizing: 'border-box' as const,
  },
  body: {
    flex: 1,
    overflowY: 'auto' as const,
    padding: '16px',
    display: 'flex',
    flexDirection: 'column',
    gap: '10px',
  },
  stepLabel: {
    fontSize: '10px',
    fontWeight: 600,
    color: C.textMuted,
    letterSpacing: '0.06em',
    textTransform: 'uppercase' as const,
  },
  question: {
    fontSize: '14px',
    fontWeight: 600,
    color: C.text,
    lineHeight: '1.4',
  },
  chipGrid: {
    display: 'flex',
    flexWrap: 'wrap' as const,
    gap: '6px',
  },
  btnPrimary: {
    padding: '10px 18px',
    background: C.textStrong,
    color: '#FFFFFF',
    borderRadius: '12px',
    border: '1.5px solid transparent',
    cursor: 'pointer',
    fontSize: '13px',
    fontWeight: 500,
    fontFamily: FONT,
    width: '100%',
  },
  btnSecondary: {
    padding: '10px 14px',
    background: C.surface,
    color: C.text,
    borderRadius: '10px',
    border: `1px solid ${C.borderCtrl}`,
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 500,
    fontFamily: FONT,
  },
  btnGhost: {
    padding: '7px 12px',
    background: C.surface,
    color: C.textSec,
    borderRadius: '10px',
    border: `1px solid ${C.accentBorder}`,
    cursor: 'pointer',
    fontSize: '12px',
    fontWeight: 500,
    fontFamily: FONT,
  },
  hint: {
    fontSize: '11px',
    color: C.textMuted,
  },
  card: {
    background: C.surface,
    borderRadius: '12px',
    border: `1px solid ${C.borderSoft}`,
    padding: '14px',
  },
  divider: {
    height: '1px',
    background: C.borderSoft,
    margin: '4px 0',
  },
  textarea: {
    width: '100%',
    background: C.surface,
    border: `1px solid ${C.border}`,
    borderRadius: '10px',
    color: C.text,
    fontFamily: FONT,
    fontSize: '13px',
    padding: '10px 12px',
    resize: 'none' as const,
    outline: 'none',
    boxSizing: 'border-box' as const,
    lineHeight: '1.5',
  },
};

// ─── Trigger texts ────────────────────────────────────────────────────────────

const TRIGGER_TEXTS = [
  'Find the right case study in 20s',
  "Ask everything about Michael's work",
] as const;

// ─── Small icons ──────────────────────────────────────────────────────────────

function BlueDot({ theme = DEFAULT_THEME }: { theme?: ResolvedTheme }) {
  return (
    <span
      aria-hidden="true"
      style={{
        position: 'relative',
        display: 'inline-grid',
        placeItems: 'center',
        width: '12px',
        height: '12px',
        flex: '0 0 12px',
        lineHeight: 0,
        top: '-1px',
      }}
    >
      <span style={{
        position: 'absolute',
        inset: '1px',
        borderRadius: '50%',
        border: `1px solid ${theme.accent}99`,
        animation: 'mscb-dot-halo 2.6s ease-in-out infinite',
        pointerEvents: 'none',
      }} />
      <span style={{
        width: '6px',
        height: '6px',
        borderRadius: '50%',
        background: theme.accent,
        boxShadow: `0 0 6px ${theme.accent}66`,
        animation: 'mscb-dot-breathe 2.6s ease-in-out infinite',
      }} />
    </span>
  );
}

function Spinner() {
  return (
    <span
      aria-label="Loading"
      style={{
        display: 'inline-block',
        width: '16px',
        height: '16px',
        border: `2px solid ${C.borderCtrl}`,
        borderTopColor: C.accent,
        borderRadius: '50%',
        animation: 'mscb-spin 0.7s linear infinite',
        flexShrink: 0,
      }}
    />
  );
}

function ThinkingDots() {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '5px', height: '16px' }}>
        <span className="mscb-think-dot mscb-think-dot-0" />
        <span className="mscb-think-dot mscb-think-dot-1" />
        <span className="mscb-think-dot mscb-think-dot-2" />
      </div>
      <span style={{ color: C.textMuted, fontSize: '12px' }}>Thinking…</span>
    </div>
  );
}

// ─── Shared processing indicator ─────────────────────────────────────────────
// Used in both Ask mode (while waiting for a reply) and Guide mode (while
// generating recommendations). Uses the same BlueDot as the closed trigger —
// one consistent live-signal visual across the whole widget.

function ProcessingIndicator({ label, theme = DEFAULT_THEME }: { label: string; theme?: ResolvedTheme }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
      <BlueDot theme={theme} />
      <span style={{ color: C.textMuted, fontSize: '12px' }}>{label}</span>
    </div>
  );
}

// ─── Closed trigger ───────────────────────────────────────────────────────────

// ─── Portfolio context detection ─────────────────────────────────────────────
// Called at Ask submit time (not at mount) so the URL is always current.

function getPortfolioContext(): { page: string; section: string | null } {
  if (typeof window === 'undefined') return { page: '', section: null };
  const slug = window.location.pathname.replace(/^\//, '').split('/')[0] || '';
  const section = new URLSearchParams(window.location.search).get('section');
  return { page: slug, section };
}

// ─── Closed trigger ───────────────────────────────────────────────────────────

function ClosedTrigger({ onOpen, onMouseDown, isHomepage, theme }: {
  onOpen: () => void;
  onMouseDown?: (e: React.MouseEvent<HTMLDivElement>) => void;
  isHomepage: boolean;
  theme: ResolvedTheme;
}) {
  const [textIdx, setTextIdx] = useState(0);
  const [textIn, setTextIn] = useState(true);

  // On mobile the label is a static short string — no cycling needed.
  const isMobileVpTrigger = typeof window !== 'undefined' && window.innerWidth <= 540;

  // Text cycling — fixed 8s interval, desktop only. Mobile shows a static label.
  useEffect(() => {
    if (isMobileVpTrigger) return;
    const id = setInterval(() => {
      setTextIn(false);
      setTimeout(() => {
        setTextIdx(i => (i + 1) % TRIGGER_TEXTS.length);
        setTextIn(true);
      }, 230);
    }, 8000);
    return () => clearInterval(id);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  return (
    <div
      onMouseDown={onMouseDown}
      className="mscb-trigger-shell"
      data-home-glow-active={isHomepage ? 'true' : 'false'}
      style={{
        position: 'relative',
        display: 'inline-flex',
        borderRadius: '15px',
        maxWidth: 'calc(100vw - 32px)',
        cursor: IS_TOUCH_DEVICE ? 'pointer' : 'grab',
      }}
    >
      {isHomepage && (
        <>
          {/* Layer B — perimeter ambient aura.
              background:transparent + box-shadow only → no fill plate, no blurry rectangle.
              box-shadow follows border-radius exactly, creating pure perimeter light. */}
          <div className="mscb-glow-ambient" style={{
            position: 'absolute',
            inset: '-2px',
            borderRadius: '17px',
            background: 'transparent',
            pointerEvents: 'none',
          }} />
          {/* Layer A — orbital perimeter sweep.
              mask-composite:exclude reveals only the padding ring,
              anchoring the gradient sweep to the border shape exactly. */}
          <div className="mscb-glow-ring" style={{
            position: 'absolute',
            inset: '-4px',
            borderRadius: '19px',
            padding: '3px',
            pointerEvents: 'none',
          }} />
        </>
      )}
      {/* Actual interactive button — position:relative ensures it stacks above effect divs */}
      {(() => {
        // Mobile-only compact sizing. Checked at render so it reacts to
        // orientation changes; desktop/tablet (> 540px) are untouched.
        const mobileBtn = isMobileVpTrigger;
        return (
          <button
            type="button"
            className="mscb-trigger-btn"
            onClick={onOpen}
            aria-label="Open portfolio assistant"
            aria-expanded={false}
            style={{
              position: 'relative',
              display: 'flex',
              alignItems: 'center',
              height: mobileBtn ? '52px' : '60px',
              padding: mobileBtn ? '0 16px' : '0 24px',
              background: '#FFFFFF',
              borderRadius: '15px',
              border: '1px solid rgba(217,217,217,0.88)',
              cursor: 'pointer',
              userSelect: 'none',
              fontFamily: FONT,
              whiteSpace: 'nowrap',
              boxShadow: `0 1px 2px rgba(15,23,42,0.016)`,
              zIndex: 1,
            }}
          >
            <span
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: mobileBtn ? '8px' : '10px',
                minHeight: '20px',
              }}
            >
              <BlueDot theme={theme} />
              {/* Mobile: static compact label. Desktop: cycling trigger text. */}
              {mobileBtn ? (
                <span
                  style={{
                    display: 'block',
                    fontSize: '13px',
                    fontWeight: 500,
                    color: '#0C0C0C',
                    letterSpacing: '-0.01em',
                    lineHeight: 1.2,
                  }}
                >
                  Portfolio Guide
                </span>
              ) : (
                <span
                  className={textIn ? 'mscb-trigger-text-visible' : 'mscb-trigger-text-hidden'}
                  style={{
                    display: 'block',
                    fontSize: '15px',
                    fontWeight: 500,
                    color: '#0C0C0C',
                    letterSpacing: '-0.01em',
                    lineHeight: 1.2,
                  }}
                >
                  {TRIGGER_TEXTS[textIdx]}
                </span>
              )}
            </span>
          </button>
        );
      })()}
    </div>
  );
}

// ─── Chip ─────────────────────────────────────────────────────────────────────

interface ChipProps {
  label: string;
  selected: boolean;
  onClick: () => void;
  disabled?: boolean;
  theme?: ResolvedTheme;
}

function Chip({ label, selected, onClick, disabled, theme = DEFAULT_THEME }: ChipProps) {
  return (
    <button
      type="button"
      onClick={disabled ? undefined : onClick}
      aria-pressed={selected}
      disabled={disabled && !selected}
      className="mscb-chip"
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        padding: '8px 16px',
        borderRadius: '10px',
        border: `1px solid ${selected ? theme.accentBorder : C.borderCtrl}`,
        cursor: (disabled && !selected) ? 'not-allowed' : 'pointer',
        fontSize: '13px',
        background: selected ? theme.accentHaze : C.surface,
        fontFamily: FONT,
        color: C.text,
        userSelect: 'none',
        textAlign: 'left' as const,
        opacity: (disabled && !selected) ? 0.35 : 1,
        pointerEvents: (disabled && !selected) ? 'none' : undefined,
        touchAction: 'manipulation' as const,
      }}
    >
      {label}
    </button>
  );
}

// ─── Tooltip popover ──────────────────────────────────────────────────────────

function TooltipPopover({ visible }: { visible: boolean }) {
  if (!visible) return null;
  return (
    <div
      role="tooltip"
      style={{
        position: 'absolute',
        top: '36px',
        right: 0,
        width: '240px',
        background: C.surface,
        border: `1px solid ${C.borderCtrl}`,
        borderRadius: '12px',
        padding: '12px 14px',
        boxShadow: '0 8px 24px rgba(0,0,0,0.08)',
        zIndex: 10,
        fontSize: '12px',
        color: C.text,
        lineHeight: '1.55',
      }}
    >
      <div style={{ fontWeight: 700, marginBottom: '8px', fontSize: '13px', color: C.text }}>How this works</div>
      <div style={{ color: C.textSec, marginBottom: '6px' }}><span style={{ color: C.text, fontWeight: 600 }}>Guide</span> helps you quickly find the most relevant project or section.</div>
      <div style={{ color: C.textSec, marginBottom: '6px' }}><span style={{ color: C.text, fontWeight: 600 }}>Ask</span> lets you ask about Michael's projects, process, and experience.</div>
      <div style={{ color: C.textSec }}>Answers stay grounded in a curated portfolio knowledge base.</div>
    </div>
  );
}

// ─── Internal link classifier ─────────────────────────────────────────────────
// Returns true for any URL that lives inside the portfolio domain.
// Internal links open in the same tab; external links open in a new tab.

const PORTFOLIO_HOST = 'michaelsheinberg.com';

function isInternalPortfolioUrl(url: string): boolean {
  try {
    const u = new URL(url);
    return u.hostname === PORTFOLIO_HOST || u.hostname === `www.${PORTFOLIO_HOST}`;
  } catch { return false; }
}

// ─── Message text renderer ────────────────────────────────────────────────────
// Parses [text](url) markdown links in assistant answers and renders them as
// real <a> tags. Only https:// and mailto: protocols are permitted — no eval,
// no dangerouslySetInnerHTML.

function renderMessageText(
  text: string,
  theme: ResolvedTheme = DEFAULT_THEME,
  onBeforeInternalNavigate?: () => void,
): React.ReactNode {
  const LINK_RE = /\[([^\]]{1,80})\]\(((?:https?:\/\/|mailto:)[^)]{1,300})\)/g;

  // Portfolio term → URL mapping. Matched text (exact case) is used as the link label.
  // Applied to plain-text parts only — never to already-parsed markdown link parts.
  const TERM_URL_MAP: Record<string, string> = {
    'Yuvital':       'https://yuvital.com/',
    'Tripair':       'https://michaelsheinberg.com/tripair',
    'InnoPark':      'https://michaelsheinberg.com/innopark',
    'Stockvolution': 'https://michaelsheinberg.com/stockvolution',
  };
  const PORTFOLIO_TERMS_RE = /\b(Yuvital|Tripair|InnoPark|Stockvolution)\b/g;

  // Linkify portfolio term occurrences in a plain-text segment.
  const linkifyPortfolioTerms = (content: string, keyBase: string): React.ReactNode[] => {
    const nodes: React.ReactNode[] = [];
    let last = 0;
    let m: RegExpExecArray | null;
    PORTFOLIO_TERMS_RE.lastIndex = 0;
    while ((m = PORTFOLIO_TERMS_RE.exec(content)) !== null) {
      if (m.index > last) nodes.push(content.slice(last, m.index));
      const term = m[1];
      const termHref = TERM_URL_MAP[term];
      const termInternal = isInternalPortfolioUrl(termHref);
      nodes.push(
        <a
          key={`${keyBase}-t${m.index}`}
          href={termHref}
          target={termInternal ? '_self' : '_blank'}
          rel={termInternal ? undefined : 'noopener noreferrer'}
          onClick={termInternal ? () => onBeforeInternalNavigate?.() : undefined}
          style={{ color: theme.accent, textDecoration: 'underline', cursor: 'pointer' }}
        >
          {term}
        </a>
      );
      last = m.index + term.length;
    }
    if (last < content.length) nodes.push(content.slice(last));
    return nodes.length ? nodes : [content];
  };

  const parts: Array<{ type: 'text' | 'link'; content: string; href?: string }> = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = LINK_RE.exec(text)) !== null) {
    if (match.index > lastIndex) {
      parts.push({ type: 'text', content: text.slice(lastIndex, match.index) });
    }
    parts.push({ type: 'link', content: match[1], href: match[2] });
    lastIndex = match.index + match[0].length;
  }
  if (lastIndex < text.length) {
    parts.push({ type: 'text', content: text.slice(lastIndex) });
  }
  if (parts.length === 0) return text;
  return (
    <>
      {parts.map((part, i) => {
        const isInternal = isInternalPortfolioUrl(part.href ?? '');
        return part.type === 'link' ? (
          <a
            key={i}
            href={part.href}
            target={isInternal ? '_self' : '_blank'}
            rel={isInternal ? undefined : 'noopener noreferrer'}
            onClick={isInternal ? () => onBeforeInternalNavigate?.() : undefined}
            style={{ color: theme.accent, textDecoration: 'underline', cursor: 'pointer' }}
          >
            {part.content}
          </a>
        ) : (
          <React.Fragment key={i}>{linkifyPortfolioTerms(part.content, `p${i}`)}</React.Fragment>
        );
      })}
    </>
  );
}

// ─── Suggested questions ──────────────────────────────────────────────────────

function SuggestedQuestions({ questions, onSelect }: { questions: string[]; onSelect: (q: string) => void }) {
  if (!questions.length) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '4px' }}>
      <div style={{ fontSize: '11px', color: C.textMuted }}>Suggested questions</div>
      {questions.map(q => (
        <button
          key={q}
          type="button"
          onClick={() => onSelect(q)}
          className="mscb-sq-btn"
          style={{
            background: C.surface,
            border: `1px solid ${C.borderCtrl}`,
            borderRadius: '10px',
            color: C.text,
            fontFamily: FONT,
            fontSize: '12px',
            fontWeight: 400,
            textAlign: 'left',
            width: '100%',
            lineHeight: '1.4',
            padding: '8px 12px',
            cursor: 'pointer',
          }}
        >
          {q}
        </button>
      ))}
    </div>
  );
}

// ─── Contact CTA ──────────────────────────────────────────────────────────────
// Phone is only rendered when the cta.phone field is non-null (set by backend
// only when the visitor explicitly asks for a phone number).

function ContactLink({ href, label, target, rel, onClick }: {
  href: string; label: string; target?: string; rel?: string; onClick?: () => void;
}) {
  const [hov, setHov] = useState(false);
  return (
    <a
      href={href}
      target={target}
      rel={rel}
      onClick={onClick}
      onMouseEnter={() => setHov(true)}
      onMouseLeave={() => setHov(false)}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        padding: '4px 0',
        textDecoration: 'none',
        cursor: 'pointer',
        background: 'transparent',
        border: 'none',
      }}
    >
      {/* Text + underline column — underline scoped to label width only */}
      <span style={{ display: 'flex', flexDirection: 'column', alignItems: 'center' }}>
        <span style={{
          fontSize: '16px',
          fontFamily: FONT,
          fontWeight: hov ? 500 : 400,
          color: hov ? '#262626' : '#666666',
          letterSpacing: '0.16px',
          lineHeight: '1.7',
          whiteSpace: 'nowrap',
          transition: 'color 0.2s ease',
        }}>
          {label}
        </span>
        <span style={{
          display: 'block',
          height: '0.5px',
          width: '100%',
          background: hov ? '#262626' : 'transparent',
          transition: 'background 0.2s ease',
        }} />
      </span>
      {/* Arrow — fixed container, cross-fades between default (→) and hover (↗) SVGs */}
      <span style={{
        position: 'relative',
        display: 'inline-flex',
        alignItems: 'center',
        justifyContent: 'center',
        width: '20px',
        height: '20px',
        flexShrink: 0,
        color: hov ? '#262626' : '#666666',
        transition: 'color 0.2s ease',
      }}>
        {/* Default arrow — Arrow.svg verbatim, scaled to 15×14 */}
        <span style={{
          position: 'absolute',
          top: 0, left: 0, width: '100%', height: '100%',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          opacity: hov ? 0 : 1,
          transition: 'opacity 0.2s ease',
        }}>
          <svg width="15" height="14" viewBox="0 0 160 145" fill="none" aria-hidden="true">
            <path d="M87.2879 2.88212C90.8051 -0.961679 96.5085 -0.959732 100.027 2.88212L157.361 65.5392C160.88 69.3839 160.88 75.6161 157.361 79.4608L100.027 142.118C96.5085 145.96 90.8051 145.962 87.2879 142.118C83.7706 138.274 83.7724 132.041 87.2879 128.196L129.244 82.3451H9.00882C4.03339 82.3451 0 77.9373 0 72.5C0 67.0627 4.03339 62.6549 9.00882 62.6549H129.244L87.2879 16.8038C83.7724 12.9588 83.7706 6.72591 87.2879 2.88212Z" fill="currentColor"/>
          </svg>
        </span>
        {/* Hover arrow — Arrow hover.svg verbatim, scaled to 18×18 */}
        <span style={{
          position: 'absolute',
          top: 0, left: 0, width: '100%', height: '100%',
          display: 'inline-flex', alignItems: 'center', justifyContent: 'center',
          opacity: hov ? 1 : 0,
          transition: 'opacity 0.2s ease',
        }}>
          <svg width="18" height="18" viewBox="0 0 216 216" fill="none" aria-hidden="true">
            <path d="M63.7598 53.4532C63.5289 48.2482 67.5632 44.2166 72.7677 44.4453L157.614 48.209C162.821 48.4399 167.228 52.8467 167.459 58.0531L171.222 142.9C171.451 148.104 167.419 152.139 162.214 151.908C157.009 151.677 152.603 147.268 152.37 142.064L149.616 79.9746L64.597 164.994C61.0788 168.512 55.11 168.247 51.2652 164.402C47.4205 160.558 47.1557 154.589 50.6739 151.071L135.693 66.0514L73.6039 63.2973C68.3992 63.0643 63.9907 58.6583 63.7598 53.4532Z" fill="currentColor"/>
          </svg>
        </span>
      </span>
    </a>
  );
}

function ContactCta({ cta }: { cta: AskCta }) {
  return (
    <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap', paddingTop: '4px' }}>
      {cta.linkedin_url && (
        <ContactLink
          href={cta.linkedin_url}
          label="LinkedIn"
          target="_blank"
          rel="noopener noreferrer"
          onClick={() => track('contact_click_linkedin')}
        />
      )}
      {cta.email_url && (
        <ContactLink
          href={cta.email_url}
          label="Email"
          onClick={() => track('contact_click_email')}
        />
      )}
      {cta.phone && (
        <ContactLink
          href={`tel:${cta.phone}`}
          label={cta.phone}
          onClick={() => track('contact_click_phone')}
        />
      )}
    </div>
  );
}

const DEFAULT_CTA: AskCta = {
  linkedin_url: 'https://www.linkedin.com/in/michael-sheinberg/',
  email_url: 'mailto:hello@example.com',
  phone: null,
};

// ─── Recommendation card ──────────────────────────────────────────────────────

function RecommendationCard({
  rec, rank, theme, currentPageSlug, onSwitchToAsk,
}: {
  rec: OnboardingRecommendedProject;
  rank: 'primary' | 'secondary';
  theme: ResolvedTheme;
  currentPageSlug: string;
  onSwitchToAsk: () => void;
}) {
  function openSafe(url: string | undefined, event: string) {
    if (!url || !url.startsWith('https://')) return;
    track(event, { title: rec.title });
    if (isInternalPortfolioUrl(url)) mobilePreNavWrite();
    window.location.href = url;
  }

  const isPrimary = rank === 'primary';
  const sepColor = isPrimary ? theme.accentBorder : C.borderSoft;
  const visibleSections = isPrimary ? rec.sections_for_you.slice(0, 2) : rec.sections_for_you.slice(0, 1);

  // CTA context: if the user is already on this project's page, offer an in-widget Ask switch.
  const cardSlug = extractProjectSlug(rec.url);
  const isCurrentProject = currentPageSlug !== '' && currentPageSlug === cardSlug;

  // Rank label styling — gradient text for Stockvolution, solid accent for others.
  const rankLabelStyle: React.CSSProperties = isPrimary ? {
    fontSize: '10px',
    fontWeight: 600,
    letterSpacing: '0.05em',
    textTransform: 'uppercase',
    marginBottom: '4px',
    ...(theme.isGradient
      ? { backgroundImage: theme.gradientCss, WebkitBackgroundClip: 'text', backgroundClip: 'text', color: 'transparent' }
      : { color: theme.accent }),
  } : {
    fontSize: '10px',
    fontWeight: 600,
    letterSpacing: '0.05em',
    textTransform: 'uppercase',
    color: C.textMuted,
    marginBottom: '4px',
  };

  return (
    <div style={{
      ...S.card,
      border: isPrimary ? `1.5px solid ${theme.accentBorder}` : `1px solid ${C.borderSoft}`,
      background: C.surface,
      position: 'relative',
      overflow: 'hidden',
    }}>
      {/* Accent strip — primary cards only; gradient or solid depending on theme */}
      {isPrimary && (
        <div style={{
          position: 'absolute',
          top: 0,
          left: 0,
          right: 0,
          height: '2px',
          background: theme.isGradient ? theme.gradientCss : theme.accent,
          opacity: 0.55,
        }} />
      )}

      {/* Rank label */}
      <div style={rankLabelStyle}>
        {isPrimary ? 'Start here' : 'Also worth exploring'}
      </div>

      <div style={{ fontSize: '14px', fontWeight: 700, color: C.text, marginBottom: '6px' }}>
        {rec.title}
      </div>

      <div style={{ fontSize: '12px', color: C.textSec, lineHeight: '1.5', marginBottom: '10px' }}>
        {rec.why_for_you[0]}
      </div>

      {visibleSections.length > 0 && (
        <div style={{
          fontSize: '10px',
          fontWeight: 600,
          letterSpacing: '0.05em',
          textTransform: 'uppercase' as const,
          color: C.textMuted,
          marginTop: '8px',
          marginBottom: '2px',
        }}>
          A few relevant sections to explore first
        </div>
      )}

      {visibleSections.map((sec, i) => (
        <div key={i} style={{ borderTop: `1px solid ${sepColor}`, marginTop: '4px' }}>
          <button
            type="button"
            onClick={() => openSafe(sec.anchor_url, 'recommendation_click_anchor')}
            className="mscb-sec-row"
            style={{
              display: 'flex',
              flexDirection: 'column' as const,
              alignItems: 'flex-start',
              width: '100%',
              background: 'none',
              border: 'none',
              padding: '8px 0 0',
              cursor: 'pointer',
              fontFamily: FONT,
              textAlign: 'left' as const,
              boxSizing: 'border-box' as const,
              gap: '3px',
            }}
          >
            <span className="mscb-sec-title" style={{ fontSize: '12px', fontWeight: 500, color: C.text }}>{sec.title}</span>
            <span style={{ fontSize: '11px', color: C.textMuted, lineHeight: '1.4' }}>{sec.why}</span>
            <span className="mscb-sec-cta" style={{ fontSize: '11px', fontWeight: 500, color: C.textSec, marginTop: '2px' }}>Jump to section</span>
          </button>
        </div>
      ))}

      {/* Case study / Ask CTA — context-aware */}
      <div style={{ marginTop: '12px', paddingTop: '10px', borderTop: `1px solid ${sepColor}` }}>
        {isCurrentProject ? (
          <button
            type="button"
            onClick={() => {
              track('recommendation_click_ask_this_project', { title: rec.title });
              onSwitchToAsk();
            }}
            className="mscb-btn-sec"
            style={{
              ...S.btnSecondary,
              color: theme.accent,
              borderColor: theme.accentBorder,
            }}
          >
            Ask about this project
          </button>
        ) : (
          <button
            type="button"
            onClick={() => openSafe(rec.url, 'recommendation_click_project')}
            className="mscb-btn-sec"
            style={S.btnSecondary}
          >
            Open case study
          </button>
        )}
      </div>
    </div>
  );
}

// ─── Onboarding flow ──────────────────────────────────────────────────────────

const THINKING_MESSAGES = [
  'Reading your selections…',
  'Matching your context…',
  'Personalizing your path…',
  'Finding the right case studies…',
] as const;

function OnboardingFlow({ theme, currentPageSlug, onSwitchToAsk }: {
  theme: ResolvedTheme;
  currentPageSlug: string;
  onSwitchToAsk: () => void;
}) {
  const [step, setStep] = useSessionState<OnboardingStep>('cwv1_step', 1);
  const [sel, setSel] = useSessionState<OnboardingSelections>('cwv1_sel', {
    role: '', businessContext: '', productCategories: [], step3Selections: [],
  });
  const [result, setResult] = useSessionState<OnboardingResponse | null>('cwv1_result', null);
  // error is intentionally NOT persisted — restoring a stale error screen is
  // worse UX than letting the user retry fresh.
  const [error, setError] = useState<string | null>(null);
  const [thinkingMsgIdx, setThinkingMsgIdx] = useState(0);
  // Mobile-only: used to anchor CTA to the bottom of the full-screen panel.
  const isMobileVp = typeof window !== 'undefined' && window.innerWidth <= 540;

  useEffect(() => {
    if (step !== 'loading') return;
    setThinkingMsgIdx(0);
    const interval = setInterval(() => {
      setThinkingMsgIdx(i => (i + 1) % THINKING_MESSAGES.length);
    }, 700);
    return () => clearInterval(interval);
  }, [step]);

  const goNext = (updates?: Partial<OnboardingSelections>) => {
    if (updates) setSel(prev => ({ ...prev, ...updates }));
    setStep(prev => {
      track('onboarding_step_completed', { step: prev });
      return (typeof prev === 'number' ? prev + 1 : prev) as OnboardingStep;
    });
  };

  const goBack = () => {
    setStep(prev => (typeof prev === 'number' && prev > 1 ? (prev - 1) as OnboardingStep : prev));
  };

  const startOver = () => {
    // Clear Guide session keys so a future remount starts fresh.
    // Ask state (cwv1_messages, cwv1_strike_count, cwv1_locked) is intentionally
    // not cleared — "Start over" is a Guide-only action.
    ['cwv1_step', 'cwv1_sel', 'cwv1_result'].forEach(k => sessionStorage.removeItem(k));
    setSel({ role: '', businessContext: '', productCategories: [], step3Selections: [] });
    setResult(null);
    setError(null);
    setStep(1);
  };

  const submit = useCallback(async (currentSel: OnboardingSelections) => {
    setStep('loading');
    setError(null);
    const loadStart = Date.now();
    const minDelay = 1200 + Math.random() * 1600; // 1.2s – 2.8s randomized
    const ensureMinDelay = () => {
      const remaining = Math.max(0, minDelay - (Date.now() - loadStart));
      return remaining > 0 ? new Promise<void>(r => setTimeout(r, remaining)) : Promise.resolve();
    };
    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'onboarding',
          role:               currentSel.role,
          business_context:   currentSel.businessContext,
          product_categories: currentSel.productCategories,
          step3_selections:   currentSel.step3Selections,
        }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data: OnboardingResponse = await res.json();
      await ensureMinDelay();
      setResult(data);
      setStep('results');
      track('onboarding_complete', { role: currentSel.role });
    } catch (e) {
      console.error(e);
      track('api_error', { context: 'onboarding' });
      await ensureMinDelay();
      setError('Something went wrong. You can still explore projects directly below.');
      setStep('error');
    }
  }, []);

  // ── Step 1: Who are you? ──
  if (step === 1) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={S.stepLabel}>Step 1 of 3</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
          <div style={S.question}>Who are you?</div>
          <div style={{ ...S.chipGrid, flexDirection: 'column' }}>
            {ROLES.map(r => (
              <Chip
                key={r}
                label={r}
                selected={sel.role === r}
                theme={theme}
                onClick={() => {
                  setSel(prev => ({ ...prev, role: r }));
                  setTimeout(() => goNext({ role: r }), 150);
                }}
              />
            ))}
          </div>
        </div>
      </div>
    );
  }

  // ── Step 2: Context ──
  if (step === 2) {
    const catAtMax = sel.productCategories.length >= PRODUCT_CATEGORY_MAX;
    const canContinue = sel.businessContext !== '' && sel.productCategories.length > 0;

    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '16px', ...(isMobileVp ? { flex: 1 } : {}) }}>
        <div style={S.stepLabel}>Step 2 of 3</div>
        <div style={S.question}>Which context is most relevant to your review?</div>

        {/* Group 1: Business context — single-select */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 500, color: C.textSec }}>Business context</span>
            <span style={{ fontSize: '11px', color: C.textMuted }}>Choose 1</span>
          </div>
          <div style={S.chipGrid}>
            {BUSINESS_CONTEXT_OPTIONS.map(opt => (
              <Chip
                key={opt}
                label={opt}
                selected={sel.businessContext === opt}
                theme={theme}
                onClick={() => setSel(prev => ({ ...prev, businessContext: opt }))}
              />
            ))}
          </div>
        </div>

        {/* Subtle structural divider — primary context above, refinement layer below */}
        <div style={{ height: '1px', background: 'rgba(0,0,0,0.07)' }} />

        {/* Group 2: Product category — multi-select up to 2 */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: '6px' }}>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: '8px' }}>
            <span style={{ fontSize: '12px', fontWeight: 500, color: C.textSec }}>Product category</span>
            <span style={{ fontSize: '11px', color: C.textMuted }}>Choose up to 2</span>
          </div>
          <div style={S.chipGrid}>
            {PRODUCT_CATEGORY_OPTIONS.map(opt => {
              const selected = sel.productCategories.includes(opt);
              return (
                <Chip
                  key={opt}
                  label={opt}
                  selected={selected}
                  disabled={catAtMax && !selected}
                  theme={theme}
                  onClick={() => setSel(prev => {
                    const cur = prev.productCategories;
                    if (cur.includes(opt)) return { ...prev, productCategories: cur.filter((v: string) => v !== opt) };
                    if (cur.length >= PRODUCT_CATEGORY_MAX) return prev;
                    return { ...prev, productCategories: [...cur, opt] };
                  })}
                />
              );
            })}
          </div>
        </div>

        <div style={{
          display: 'flex',
          gap: '8px',
          ...(isMobileVp ? {
            marginTop: 'auto',
            paddingTop: '16px',
            borderTop: `1px solid ${C.borderSoft}`,
          } : {}),
        }}>
          <button type="button" className="mscb-btn-sec" style={S.btnSecondary} onClick={goBack}>Back</button>
          <button
            type="button"
            className="mscb-btn-primary"
            style={{ ...S.btnPrimary, flex: 1, opacity: canContinue ? 1 : 0.4, cursor: canContinue ? 'pointer' : 'not-allowed' }}
            disabled={!canContinue}
            onClick={() => goNext()}
          >
            Continue
          </button>
        </div>
      </div>
    );
  }

  // ── Step 3: Focus ──
  if (step === 3) {
    const atMax = sel.step3Selections.length >= STEP3_MAX;
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px', ...(isMobileVp ? { flex: 1 } : {}) }}>
        <div style={S.stepLabel}>Step 3 of 3</div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: '4px' }}>
          <div style={S.question}>What would you like to focus on first?</div>
          <div style={S.hint}>Pick up to 3</div>
        </div>
        <div style={S.chipGrid}>
          {FOCUS_OPTIONS.map(f => {
            const selected = sel.step3Selections.includes(f);
            return (
              <Chip
                key={f}
                label={f}
                selected={selected}
                disabled={atMax && !selected}
                theme={theme}
                onClick={() => setSel(prev => {
                  const cur = prev.step3Selections;
                  if (cur.includes(f)) return { ...prev, step3Selections: cur.filter(v => v !== f) };
                  if (cur.length >= STEP3_MAX) return prev;
                  return { ...prev, step3Selections: [...cur, f] };
                })}
              />
            );
          })}
        </div>
        <div style={{
          display: 'flex',
          gap: '8px',
          ...(isMobileVp ? {
            marginTop: 'auto',
            paddingTop: '16px',
            borderTop: `1px solid ${C.borderSoft}`,
          } : {}),
        }}>
          <button type="button" className="mscb-btn-sec" style={S.btnSecondary} onClick={goBack}>Back</button>
          <button
            type="button"
            className="mscb-btn-primary"
            style={{ ...S.btnPrimary, flex: 1, opacity: sel.step3Selections.length > 0 ? 1 : 0.4, cursor: sel.step3Selections.length > 0 ? 'pointer' : 'not-allowed' }}
            disabled={sel.step3Selections.length === 0}
            onClick={() => submit(sel)}
          >
            Find my path
          </button>
        </div>
      </div>
    );
  }

  // ── Loading ──
  if (step === 'loading') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: '12px', padding: '24px 0' }}>
        <ProcessingIndicator label={THINKING_MESSAGES[thinkingMsgIdx]} />
      </div>
    );
  }

  // ── Error ──
  if (step === 'error') {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        <div style={{ color: C.error, fontSize: '13px' }}>{error}</div>
        {[
          { title: 'InnoPark', url: 'https://michaelsheinberg.com/innopark' },
          { title: 'Tripair', url: 'https://michaelsheinberg.com/tripair' },
          { title: 'Stockvolution', url: 'https://michaelsheinberg.com/stockvolution' },
        ].map(p => (
          <a key={p.title} href={p.url}
            className="mscb-btn-sec"
            style={{ ...S.btnSecondary, textDecoration: 'none', display: 'block', textAlign: 'center' }}>
            {p.title}
          </a>
        ))}
        <ContactCta cta={DEFAULT_CTA} />
        <button type="button" className="mscb-btn-sec" style={S.btnSecondary} onClick={startOver}>Start over</button>
      </div>
    );
  }

  // ── Results ──
  if (step === 'results' && result) {
    return (
      <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
        {result.recommended.map((rec, idx) => (
          <RecommendationCard
            key={rec.title}
            rec={rec}
            rank={idx === 0 ? 'primary' : 'secondary'}
            theme={theme}
            currentPageSlug={currentPageSlug}
            onSwitchToAsk={onSwitchToAsk}
          />
        ))}

        <div style={S.divider} />

        <div style={{ fontSize: '12px', color: C.textMuted }}>Reach Michael directly:</div>
        <ContactCta cta={DEFAULT_CTA} />

        <button type="button" className="mscb-btn-sec" style={S.btnSecondary} onClick={startOver}>
          ↺ Start over
        </button>
      </div>
    );
  }

  return null;
}

// ─── Project-specific Ask suggestions ────────────────────────────────────────
// Shown when the user opens Ask mode while on a project page.
// Case A (no prior messages): replaces the generic starter questions.
// Case B (existing conversation): appears below the conversation as context suggestions.

const PROJECT_ASK_QUESTIONS: Record<string, string[]> = {
  tripair: [
    'What was the core design problem Tripair was solving?',
    'Walk me through the Tripair research process',
    'What were the key UX decisions made in Tripair?',
  ],
  innopark: [
    'What made InnoPark a complex design challenge?',
    'How did you handle multiple user roles in InnoPark?',
    'What was your system design approach for InnoPark?',
  ],
  stockvolution: [
    'What was the core challenge in the Stockvolution redesign?',
    'How did you approach the no-code trading platform concept?',
    'What role did AI play in Stockvolution?',
  ],
};

const PROJECT_DISPLAY_NAMES: Record<string, string> = {
  tripair: 'Tripair',
  innopark: 'InnoPark',
  stockvolution: 'Stockvolution',
};

// Shown below existing messages when the user is on a project page.
// Subtle separator + project-relevant prompts — no disruption to prior conversation.
function ProjectContextSuggestions({ slug, onSelect }: {
  slug: string;
  onSelect: (q: string) => void;
}) {
  const questions = PROJECT_ASK_QUESTIONS[slug];
  const name = PROJECT_DISPLAY_NAMES[slug];
  if (!questions || !name) return null;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: '6px', marginTop: '8px' }}>
      {/* Slim context separator */}
      <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
        <div style={{ flex: 1, height: '1px', background: C.borderSoft }} />
        <span style={{
          fontSize: '10px',
          color: C.textMuted,
          letterSpacing: '0.05em',
          textTransform: 'uppercase' as const,
          flexShrink: 0,
        }}>
          {name}
        </span>
        <div style={{ flex: 1, height: '1px', background: C.borderSoft }} />
      </div>
      {questions.map(q => (
        <button
          key={q}
          type="button"
          onClick={() => onSelect(q)}
          className="mscb-sq-btn"
          style={{
            background: C.surface,
            border: `1px solid ${C.borderCtrl}`,
            borderRadius: '10px',
            color: C.text,
            fontFamily: FONT,
            fontSize: '12px',
            fontWeight: 400,
            textAlign: 'left' as const,
            width: '100%',
            lineHeight: '1.4',
            padding: '8px 12px',
            cursor: 'pointer',
          }}
        >
          {q}
        </button>
      ))}
    </div>
  );
}

// ─── Ask mode ─────────────────────────────────────────────────────────────────
// Strike count and lock state are passed from the parent ChatWidget so they
// survive tab switches and widget open/close within the same page session.
// Reloading the page resets them because they live in React state, not localStorage.

interface AskModeProps {
  prefill: string;
  onClearPrefill: () => void;
  strikeCount: number;
  locked: boolean;
  onStrikeUpdate: (newCount: number, newLocked: boolean) => void;
  theme: ResolvedTheme;
  currentPageSlug: string;
}

function AskMode({ prefill, onClearPrefill, strikeCount, locked, onStrikeUpdate, theme, currentPageSlug }: AskModeProps) {
  // Initialise from sessionStorage; saved back only when not mid-request
  // (see effect below) so we never restore into a hanging loading state.
  const [messages, setMessages] = useState<AskMessage[]>(() => {
    try {
      const stored = sessionStorage.getItem('cwv1_messages');
      return stored ? (JSON.parse(stored) as AskMessage[]) : [];
    } catch { return []; }
  });
  // Tracks the original question when the assistant asked a clarifying question.
  // Non-null means we are waiting for the user's clarification reply.
  // Persisted to sessionStorage so restoring the widget mid-clarification is coherent.
  const [pendingClarification, setPendingClarification] = useState<string | null>(() => {
    try {
      const stored = sessionStorage.getItem('cwv1_pending_clarif');
      return stored !== null ? JSON.parse(stored) : null;
    } catch { return null; }
  });
  // Keep sessionStorage in sync with state
  const setPendingClarificationAndStore = useCallback((val: string | null) => {
    setPendingClarification(val);
    try { sessionStorage.setItem('cwv1_pending_clarif', JSON.stringify(val)); } catch { /* quota */ }
  }, []);

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const bottomRef = useRef<HTMLDivElement>(null);
  const latestAssistantRef = useRef<HTMLDivElement>(null);
  // AbortController ref — lets us cancel an in-flight fetch on unmount (minimize).
  const abortRef = useRef<AbortController | null>(null);

  // Persist messages to sessionStorage only when the component is in a stable
  // (non-loading) state, so minimizing mid-request never saves a broken state.
  useEffect(() => {
    if (!loading) {
      try { sessionStorage.setItem('cwv1_messages', JSON.stringify(messages)); } catch { /* quota */ }
    }
  }, [messages, loading]);

  // Cancel any in-flight request when the component unmounts (e.g. widget minimized).
  useEffect(() => {
    return () => { abortRef.current?.abort(); };
  }, []);

  useEffect(() => {
    if (prefill) { setInput(prefill); onClearPrefill(); }
  }, [prefill, onClearPrefill]);

  useEffect(() => {
    if (loading) {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    } else if (messages.length > 0 && messages[messages.length - 1].role === 'assistant') {
      latestAssistantRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      bottomRef.current?.scrollIntoView({ behavior: 'smooth' });
    }
  }, [messages, loading]);

  const submit = useCallback(async (text?: string) => {
    const q = (text ?? input).trim();
    if (!q || loading || locked) return;
    setInput('');

    setMessages(prev => [...prev, { id: `u${Date.now()}`, role: 'user', text: q }]);
    setLoading(true);
    track('ask_submit', { length: q.length });

    // ── Clarification state resolution ───────────────────────────────────────
    // Determine whether this submission is a clarification reply or a new question.
    // - If pendingClarification is set AND the text looks like a reply (short, no ?,
    //   doesn't start with a question word), send original question as context.
    // - Otherwise treat as a new question and clear any stale pending state.
    const isClarificationReply =
      pendingClarification !== null && isLikelyClarificationReply(q);
    const originalQuestion = isClarificationReply ? pendingClarification : null;

    if (!isClarificationReply && pendingClarification !== null) {
      // User moved on to a new question — discard the pending clarification.
      setPendingClarificationAndStore(null);
    }

    // Abort any previous in-flight request, then create a fresh controller.
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;

    // Read current page/section at submit time so context is always up to date.
    const { page: ctxPage, section: ctxSection } = getPortfolioContext();

    try {
      const res = await fetch(API_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          mode: 'ask',
          question: q,
          strike_count: strikeCount,
          // Last 3 exchanges (6 messages) — gives LLM context without blowing the token budget.
          // For clarification replies this includes the original Q + clarification A, which is
          // exactly the context the LLM needs to combine them into the final answer.
          conversation_history: messages.slice(-6).map(m => ({ role: m.role, content: m.text })),
          ...(ctxPage         ? { current_page:    ctxPage    } : {}),
          ...(ctxSection      ? { current_section: ctxSection } : {}),
          // When resolving a clarification, send the original question so the worker
          // can pre-classify by it (not by the short reply) and inject context into the prompt.
          ...(originalQuestion ? { pending_clarification_original_question: originalQuestion } : {}),
        }),
        signal: controller.signal,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json() as AskResponse;
      // Guard: if the worker returns an unexpected shape (e.g. crash or proxy error),
      // surface a real error rather than silently rendering undefined as the answer.
      if (!data || typeof data.answer !== 'string' || data.mode !== 'ask') {
        throw new Error('Unexpected response shape');
      }

      track('ask_category_returned', { category: data.category });

      onStrikeUpdate(data.strike_count, data.locked);
      if (data.locked) track('ask_locked');

      // ── Update pending clarification state ────────────────────────────────
      if (data.is_clarification) {
        // Assistant asked a clarifying question.
        // Store the question that triggered it so the next reply can be resolved correctly.
        // If we're already resolving a clarification (originalQuestion is set), the guard in
        // the worker always clears is_clarification — this branch should not fire. Belt+braces.
        setPendingClarificationAndStore(originalQuestion ?? q);
      } else {
        // Normal answer — clear any pending clarification.
        setPendingClarificationAndStore(null);
      }

      setMessages(prev => [...prev, {
        id: `a${Date.now()}`,
        role: 'assistant',
        text: data.answer,
        suggested_questions: data.suggested_questions ?? [],
        cta: data.cta,
        pageSlug: ctxPage,
      }]);
    } catch (e) {
      // Component was unmounted (widget minimized) — discard silently.
      if ((e as Error).name === 'AbortError') return;
      console.error(e);
      track('api_error', { context: 'ask' });
      // On error, clear pending clarification so the user isn't stuck in a broken state.
      setPendingClarificationAndStore(null);
      setMessages(prev => [...prev, {
        id: `err${Date.now()}`,
        role: 'assistant',
        text: 'Something went wrong. Please try again or reach out to Michael directly.',
        cta: DEFAULT_CTA,
      }]);
    } finally {
      setLoading(false);
    }
  }, [input, loading, locked, strikeCount, onStrikeUpdate, pendingClarification, setPendingClarificationAndStore]);

  const handleKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); submit(); }
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
      {/* Message list */}
      <div className="mscb-scroll" style={{ flex: 1, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '8px', paddingBottom: '4px', paddingRight: '16px', marginRight: '-16px' }}>
        {/* Empty state: project-specific questions if on a project page, generic otherwise */}
        {messages.length === 0 && !locked && (
          <SuggestedQuestions
            questions={PROJECT_ASK_QUESTIONS[currentPageSlug] ?? [
              "Tell me about Michael's work experience",
              "What kinds of products has Michael worked on?",
              "What are Michael's strongest product design skills?",
            ]}
            onSelect={q => submit(q)}
          />
        )}

        {messages.map((msg, i) => (
          <div key={msg.id} ref={i === messages.length - 1 && msg.role === 'assistant' ? latestAssistantRef : undefined}>
            {msg.role === 'user' ? (
              <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
                <div style={{
                  maxWidth: '88%', padding: '10px 13px',
                  background: theme.accentHaze,
                  border: `1px solid ${theme.accentBorder}`,
                  borderRadius: '12px 12px 3px 12px',
                  fontSize: '13px', lineHeight: '1.5', wordBreak: 'break-word',
                  color: C.text,
                }}>
                  {msg.text}
                </div>
              </div>
            ) : (
              <div style={{ display: 'flex', flexDirection: 'column', gap: '8px' }}>
                <div style={{
                  padding: '10px 13px',
                  background: C.surface,
                  border: `1px solid ${C.borderSoft}`,
                  borderRadius: '12px 12px 12px 3px',
                  fontSize: '13px',
                  lineHeight: '1.5', wordBreak: 'break-word',
                  color: C.text,
                }}>
                  {renderMessageText(msg.text, theme, mobilePreNavWrite)}
                </div>
                {/* CTA appears before suggested questions so contact path is the primary action */}
                {msg.cta && (msg.cta.phone || msg.cta.linkedin_url || msg.cta.email_url) && (
                  <ContactCta cta={msg.cta} />
                )}
                {msg.suggested_questions && msg.suggested_questions.length > 0 && i === messages.length - 1
                  && msg.pageSlug === currentPageSlug
                  && !PROJECT_ASK_QUESTIONS[currentPageSlug] && (
                  <SuggestedQuestions questions={msg.suggested_questions} onSelect={q => submit(q)} />
                )}
              </div>
            )}
          </div>
        ))}

        {loading && <ProcessingIndicator label="Thinking…" theme={theme} />}

        {locked && (
          <div style={{
            background: C.errorSoft,
            border: `1px solid ${C.errorBorder}`,
            borderRadius: '10px', padding: '10px 13px',
            fontSize: '12px', color: '#b91c1c', lineHeight: '1.55',
          }}>
            This assistant only supports portfolio and hiring context related questions.
            Reload the page to restart.
            <div style={{ marginTop: '8px' }}>
              <ContactCta cta={DEFAULT_CTA} />
            </div>
          </div>
        )}

        {/* Case B: existing conversation + on a project page → context separator + project prompts */}
        {messages.length > 0 && !loading && !locked && PROJECT_ASK_QUESTIONS[currentPageSlug] && (
          <ProjectContextSuggestions
            slug={currentPageSlug}
            onSelect={q => submit(q)}
          />
        )}

        <div ref={bottomRef} />
      </div>

      {/* Input */}
      {!locked && (
        <div style={{ paddingTop: '10px', borderTop: `1px solid ${C.borderSoft}`, marginTop: '6px', flexShrink: 0 }}>
          <textarea
            value={input}
            onChange={e => setInput(e.target.value)}
            onKeyDown={handleKeyDown}
            placeholder="Ask about Michael's projects, process, or experience…"
            rows={2}
            className="mscb-textarea"
            style={S.textarea}
            aria-label="Ask a question about Michael"
            disabled={loading}
          />
          <button
            type="button"
            onClick={() => submit()}
            disabled={!input.trim() || loading}
            className="mscb-btn-primary"
            style={{
              ...S.btnPrimary,
              marginTop: '6px',
              opacity: !input.trim() || loading ? 0.4 : 1,
              cursor: !input.trim() || loading ? 'not-allowed' : 'pointer',
            }}
          >
            {loading ? 'Sending…' : 'Send'}
          </button>
        </div>
      )}
    </div>
  );
}

// ─── Resize edges ─────────────────────────────────────────────────────────────
// Renders 8 invisible hit-zones (4 edges + 4 corners) around the panel.
// The SE corner also shows the dot-grid visual indicator for discoverability.

type ResizeEdgeDir = { n: boolean; s: boolean; e: boolean; w: boolean };

function ResizeEdges({ onMouseDown }: {
  onMouseDown: (e: React.MouseEvent<HTMLDivElement>, edges: ResizeEdgeDir) => void;
}) {
  if (IS_TOUCH_DEVICE) return null;

  const EZ = 6;   // edge strip thickness (px)
  const CZ = 16;  // corner zone size (px)

  const defs: Array<{ key: string; dir: ResizeEdgeDir; cursor: string; style: CSSProperties }> = [
    // Mid-edge strips (corners excluded so they don't compete)
    { key: 'n',  dir: {n:true,  s:false, e:false, w:false}, cursor: 'ns-resize',   style: { top:0,    left:CZ,  right:CZ,  height:EZ } },
    { key: 's',  dir: {n:false, s:true,  e:false, w:false}, cursor: 'ns-resize',   style: { bottom:0, left:CZ,  right:CZ,  height:EZ } },
    { key: 'e',  dir: {n:false, s:false, e:true,  w:false}, cursor: 'ew-resize',   style: { right:0,  top:CZ,   bottom:CZ, width:EZ  } },
    { key: 'w',  dir: {n:false, s:false, e:false, w:true},  cursor: 'ew-resize',   style: { left:0,   top:CZ,   bottom:CZ, width:EZ  } },
    // Corners
    { key: 'nw', dir: {n:true,  s:false, e:false, w:true},  cursor: 'nwse-resize', style: { top:0,    left:0,   width:CZ,  height:CZ } },
    { key: 'ne', dir: {n:true,  s:false, e:true,  w:false}, cursor: 'nesw-resize', style: { top:0,    right:0,  width:CZ,  height:CZ } },
    { key: 'sw', dir: {n:false, s:true,  e:false, w:true},  cursor: 'nesw-resize', style: { bottom:0, left:0,   width:CZ,  height:CZ } },
    { key: 'se', dir: {n:false, s:true,  e:true,  w:false}, cursor: 'nwse-resize', style: { bottom:0, right:0,  width:CZ,  height:CZ } },
  ];

  return (
    <>
      {defs.map(({ key, dir, cursor, style }) => (
        <div
          key={key}
          aria-hidden="true"
          onMouseDown={e => onMouseDown(e, dir)}
          style={{
            position: 'absolute',
            cursor,
            zIndex: 10,
            ...(key === 'se' ? {
              display: 'flex', alignItems: 'flex-end', justifyContent: 'flex-end', padding: '3px',
            } : {}),
            ...style,
          }}
        >
          {key === 'se' && (
            <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true"
              style={{ opacity: 0.25, color: '#8A8A8A', pointerEvents: 'none' }}>
              <circle cx="8.5" cy="8.5" r="1.2" fill="currentColor" />
              <circle cx="5"   cy="8.5" r="1.2" fill="currentColor" />
              <circle cx="8.5" cy="5"   r="1.2" fill="currentColor" />
              <circle cx="1.5" cy="8.5" r="1.2" fill="currentColor" />
              <circle cx="5"   cy="5"   r="1.2" fill="currentColor" />
              <circle cx="8.5" cy="1.5" r="1.2" fill="currentColor" />
            </svg>
          )}
        </div>
      ))}
    </>
  );
}

// ─── Root widget ──────────────────────────────────────────────────────────────

export default function ChatWidget() {
  const [open, setOpen] = useSessionState<boolean>('cwv1_open', false);
  const openRef = useRef(open);
  useEffect(() => { openRef.current = open; }, [open]);
  const [tab, setTab] = useSessionState<Tab>('cwv1_tab', 'onboarding');
  const tabRef = useRef<Tab>('onboarding');
  useEffect(() => { tabRef.current = tab; }, [tab]);
  const [tooltipVisible, setTooltipVisible] = useState(false);
  const [askPrefill, setAskPrefill] = useState('');
  const tooltipRef = useRef<HTMLDivElement>(null);

  // ── Mobile viewport flag (constant for this session) ───────────────────────
  // All mobile-specific behavior (corner snap, full-screen open, static label)
  // is gated behind this. Desktop/tablet (> 540 px) are completely untouched.
  const isMobileVp = typeof window !== 'undefined' && window.innerWidth <= 540;

  // ── Mobile corner persistence ────────────────────────────────────────────────
  // Stores which of the four corners the closed widget last snapped to.
  // Desktop ignores this; mobile initialises to 'BR' on first load.
  const [mobileCorner, setMobileCorner] = useSessionState<MobileCorner>('cwv1_mobile_corner', 'BR');

  // ── Draggable position ──────────────────────────────────────────────────────
  // Default matches the previous fixed CSS values (left: 16px, top: 91px).
  const DEFAULT_POS = { x: 16, y: 91 };
  const [pos, setPos] = useSessionState<{ x: number; y: number }>('cwv1_pos', DEFAULT_POS);
  const widgetRef = useRef<HTMLDivElement>(null);
  const panelRef  = useRef<HTMLDivElement>(null);
  const onboardingBodyRef = useRef<HTMLDivElement>(null);
  // Tracks whether the onboarding body div currently has vertical overflow.
  // When true, the panel switches to fixed height and vertical resize is enabled.
  const [onboardingScrollable, setOnboardingScrollable] = useState(false);

  // Watch the onboarding body for overflow changes via ResizeObserver.
  useEffect(() => {
    if (tab !== 'onboarding') { setOnboardingScrollable(false); return; }
    const el = onboardingBodyRef.current;
    if (!el) return;
    const check = () => setOnboardingScrollable(el.scrollHeight > el.clientHeight);
    check();
    const ro = new ResizeObserver(check);
    ro.observe(el);
    return () => ro.disconnect();
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tab, open]); // re-run when tab switches or panel opens (body ref may re-mount)

  // When onboarding body first becomes scrollable, anchor widgetSize.h to the
  // actual rendered panel height so the switch from height:auto to height:fixed
  // is seamless (no visual jump).
  useEffect(() => {
    if (!onboardingScrollable) return;
    const panelH = panelRef.current?.getBoundingClientRect().height;
    if (panelH && panelH > 0) {
      setWidgetSize(prev => ({ ...prev, h: Math.round(panelH) }));
    }
  }, [onboardingScrollable]);

  // These refs are used in the global mousemove/mouseup effect so they never
  // go stale inside the closure.
  const draggingRef   = useRef(false);
  const dragOriginRef = useRef<{ mouseX: number; mouseY: number; elemX: number; elemY: number } | null>(null);
  // Tracks whether the current mousedown turned into a drag (> 4 px moved).
  // Used by the ClosedTrigger's onOpen handler to ignore drag-releases.
  const hasDraggedRef = useRef(false);
  // Mobile equivalent — distinguishes a tap from a touch-drag on the closed trigger.
  const hasTouchDraggedRef = useRef(false);

  // ── Mobile: snap to stored corner on first mount ─────────────────────────────
  // After the first paint the widgetRef has real dimensions; we translate the
  // stored corner (defaulting to 'BR') into pixel coordinates and update pos so
  // the widget starts at a clean corner instead of the desktop default {16, 91}.
  // Desktop/tablet: isMobileVp is false, so this effect is a no-op.
  // Guard: skip when open=true — the widget is full-screen on mobile and its
  // offsetWidth/offsetHeight equal the viewport, producing a wrong (near-TL) pos.
  useEffect(() => {
    if (!isMobileVp || !widgetRef.current || open) return;
    const { offsetWidth: w, offsetHeight: h } = widgetRef.current;
    setPos(cornerToPos(mobileCorner, w, h));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []); // intentionally only on mount

  // ── Mobile: touch-drag closed trigger with corner snap on release ─────────────
  // Attaches native touch listeners (passive:false for touchmove so we can call
  // preventDefault() to block page scroll while dragging).
  // Re-runs when open changes so the listeners are removed while the panel is open
  // and re-attached when it closes.
  // Desktop/tablet: isMobileVp is false, so this effect is a no-op.
  useEffect(() => {
    if (!isMobileVp || open) return;
    const el = widgetRef.current;
    if (!el) return;

    let startTouch = { touchX: 0, touchY: 0, elemX: 0, elemY: 0 };
    let dragging = false;

    const onTouchStart = (e: TouchEvent) => {
      const touch = e.touches[0];
      const rect = el.getBoundingClientRect();
      startTouch = { touchX: touch.clientX, touchY: touch.clientY, elemX: rect.left, elemY: rect.top };
      dragging = false;
      hasTouchDraggedRef.current = false;
    };

    const onTouchMove = (e: TouchEvent) => {
      const touch = e.touches[0];
      const dx = touch.clientX - startTouch.touchX;
      const dy = touch.clientY - startTouch.touchY;
      if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
        dragging = true;
        hasTouchDraggedRef.current = true;
      }
      if (!dragging) return;
      e.preventDefault(); // block page scroll during drag
      const { offsetWidth: w, offsetHeight: h } = el;
      const newX = Math.max(0, Math.min(window.innerWidth  - w, startTouch.elemX + dx));
      const newY = Math.max(0, Math.min(window.innerHeight - h, startTouch.elemY + dy));
      setPos({ x: newX, y: newY });
    };

    const onTouchEnd = () => {
      if (dragging) {
        const { offsetWidth: w, offsetHeight: h } = el;
        const corner = posToNearestCorner(posRef.current.x, posRef.current.y, w, h);
        setMobileCorner(corner);
        setPos(cornerToPos(corner, w, h));
        dragging = false;
      }
      // Reset after the tap/click event that follows touchend has been processed.
      setTimeout(() => { hasTouchDraggedRef.current = false; }, 0);
    };

    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove',  onTouchMove,  { passive: false });
    el.addEventListener('touchend',   onTouchEnd,   { passive: true });
    return () => {
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove',  onTouchMove);
      el.removeEventListener('touchend',   onTouchEnd);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isMobileVp, open]); // re-attach when panel opens/closes

  const handleHeaderMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (IS_TOUCH_DEVICE) return;
    if ((e.target as Element).closest('button')) return; // let buttons handle their own clicks
    e.preventDefault();
    const rect = widgetRef.current!.getBoundingClientRect();
    dragOriginRef.current = { mouseX: e.clientX, mouseY: e.clientY, elemX: rect.left, elemY: rect.top };
    draggingRef.current = true;
    hasDraggedRef.current = false;
  }, []);

  // Drag handler for the closed trigger — no button guard so the whole trigger
  // surface is draggable, while hasDraggedRef still distinguishes drag from click.
  const handleClosedTriggerMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>) => {
    if (IS_TOUCH_DEVICE) return;
    e.preventDefault();
    const rect = widgetRef.current!.getBoundingClientRect();
    dragOriginRef.current = { mouseX: e.clientX, mouseY: e.clientY, elemX: rect.left, elemY: rect.top };
    draggingRef.current = true;
    hasDraggedRef.current = false;
  }, []);

  // Global mouse tracking — handles both drag and resize.
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      // Resize takes priority over drag
      if (resizingRef.current && resizeOriginRef.current) {
        const { mouseX, mouseY, startW, startH, startX, startY, edges } = resizeOriginRef.current;
        const dx = e.clientX - mouseX;
        const dy = e.clientY - mouseY;
        const rawW = startW + (edges.e ? dx : edges.w ? -dx : 0);
        const rawH = startH + (edges.s ? dy : edges.n ? -dy : 0);
        const { w: newW, h: newH } = clampSize(rawW, rawH);
        // For left/top edges: origin shifts by the clamped size difference
        let newX = startX + (edges.w ? startW - newW : 0);
        let newY = startY + (edges.n ? startH - newH : 0);
        newX = Math.max(0, Math.min(window.innerWidth  - newW, newX));
        newY = Math.max(0, Math.min(window.innerHeight - newH, newY));
        setWidgetSize({ w: newW, h: newH });
        setPos({ x: newX, y: newY });
        return;
      }
      if (!draggingRef.current || !dragOriginRef.current || !widgetRef.current) return;
      const dx = e.clientX - dragOriginRef.current.mouseX;
      const dy = e.clientY - dragOriginRef.current.mouseY;
      if (Math.abs(dx) > 4 || Math.abs(dy) > 4) hasDraggedRef.current = true;
      const { offsetWidth: w, offsetHeight: h } = widgetRef.current;
      setPos({
        x: Math.max(0, Math.min(window.innerWidth  - w, dragOriginRef.current.elemX + dx)),
        y: Math.max(0, Math.min(window.innerHeight - h, dragOriginRef.current.elemY + dy)),
      });
    };
    const onUp = () => {
      draggingRef.current  = false;
      resizingRef.current  = false;
      // Reset hasDraggedRef after the click event that fires immediately after
      // mouseup has been processed — so the click is blocked (drag-release), but
      // the NEXT click attempt works normally.
      setTimeout(() => { hasDraggedRef.current = false; }, 0);
    };
    window.addEventListener('mousemove', onMove);
    window.addEventListener('mouseup',   onUp);
    return () => {
      window.removeEventListener('mousemove', onMove);
      window.removeEventListener('mouseup',   onUp);
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Ask mode strike/lock state persisted to sessionStorage so it survives
  // minimize/reopen within the same browsing session.
  // ── Current page context + project theme ───────────────────────────────────
  // Reactive slug: initialised from the current URL, then updated on any
  // navigation event so the theme updates immediately without requiring a click.
  const [currentPageSlug, setCurrentPageSlug] = useState<string>(
    () => getPortfolioContext().page,
  );
  const theme = resolveTheme(currentPageSlug);

  // Listen for all navigation types:
  //   • popstate      — browser back / forward
  //   • mscb-navigate — custom event we dispatch after pushState / replaceState
  useEffect(() => {
    const sync = () => {
      setCurrentPageSlug(getPortfolioContext().page);
      // Mobile only: if the widget is open during a SPA route change (pushState /
      // popstate), auto-minimize so the user can see the destination page/section.
      // Uses openRef to avoid a stale closure — this effect runs only once.
      if (isMobileVp && openRef.current) {
        setOpen(false);
        setMobileCorner('BR');
      }
    };

    // Patch pushState / replaceState so SPA navigations (Figma Sites internal
    // links) also fire a detectable event.  We only patch once — guard against
    // re-entry in strict-mode double-effects or multiple widget mounts.
    if (!(history.pushState as typeof history.pushState & { __mscbPatched?: boolean }).__mscbPatched) {
      const origPush    = history.pushState.bind(history);
      const origReplace = history.replaceState.bind(history);
      history.pushState = function (...args) {
        origPush(...args);
        window.dispatchEvent(new Event('mscb-navigate'));
      };
      history.replaceState = function (...args) {
        origReplace(...args);
        window.dispatchEvent(new Event('mscb-navigate'));
      };
      (history.pushState as typeof history.pushState & { __mscbPatched?: boolean }).__mscbPatched = true;
    }

    window.addEventListener('popstate',      sync);
    window.addEventListener('mscb-navigate', sync);
    return () => {
      window.removeEventListener('popstate',      sync);
      window.removeEventListener('mscb-navigate', sync);
    };
  }, []);

  // Switch to Ask mode from a Guide result card (in-widget action, no navigation).
  const switchToAsk = useCallback(() => {
    setTab('ask');
    track('guide_cta_switch_to_ask', { page: currentPageSlug });
  }, [currentPageSlug]);

  const [askStrikeCount, setAskStrikeCount] = useSessionState<number>('cwv1_strike_count', 0);
  const [askLocked, setAskLocked] = useSessionState<boolean>('cwv1_locked', false);
  const handleStrikeUpdate = useCallback((count: number, locked: boolean) => {
    setAskStrikeCount(count);
    setAskLocked(locked);
  }, []);

  // ── Widget size (user-resizable, desktop only) ──────────────────────────────
  // Initialised with an eager clamp so a stored size from a larger screen is
  // safe before the first paint — no clamp-effect delay, no broken first frame.
  const [widgetSize, setWidgetSize] = useState<{ w: number; h: number }>(() => {
    try {
      const stored = sessionStorage.getItem('cwv1_size');
      if (stored) {
        const { w, h } = JSON.parse(stored) as { w: number; h: number };
        return clampSize(w, h);
      }
    } catch { /* ignore */ }
    // On first load with no stored size, use a more compact default on phones.
    const def = window.innerWidth <= 540 ? MOBILE_DEFAULT_SIZE : DEFAULT_SIZE;
    return clampSize(def.w, def.h);
  });
  // Persist size changes back to sessionStorage.
  useEffect(() => {
    try { sessionStorage.setItem('cwv1_size', JSON.stringify(widgetSize)); } catch { /* quota */ }
  }, [widgetSize]);
  const widgetSizeRef = useRef(widgetSize);
  useEffect(() => { widgetSizeRef.current = widgetSize; }, [widgetSize]);

  const resizingRef     = useRef(false);
  const resizeOriginRef = useRef<{
    mouseX: number; mouseY: number;
    startW: number; startH: number;
    startX: number; startY: number;
    edges: ResizeEdgeDir;
  } | null>(null);
  const posRef = useRef(pos);
  useEffect(() => { posRef.current = pos; }, [pos]);

  const handleResizeMouseDown = useCallback((e: React.MouseEvent<HTMLDivElement>, edges: ResizeEdgeDir) => {
    if (IS_TOUCH_DEVICE) return;
    // Block vertical resize only when the onboarding body has no overflow.
    // If content overflows (results state with many cards) the user can resize freely.
    if (tabRef.current === 'onboarding' && (edges.n || edges.s)) {
      const body = onboardingBodyRef.current;
      const hasOverflow = body ? body.scrollHeight > body.clientHeight : false;
      if (!hasOverflow) return;
    }
    e.preventDefault();
    e.stopPropagation(); // prevent header drag from starting
    resizeOriginRef.current = {
      mouseX: e.clientX,
      mouseY: e.clientY,
      startW: widgetSizeRef.current.w,
      startH: widgetSizeRef.current.h,
      startX: posRef.current.x,
      startY: posRef.current.y,
      edges,
    };
    resizingRef.current = true;
  }, []);

  // Clamp widget size on mount and viewport resize.
  useEffect(() => {
    const clampSz = () => setWidgetSize(prev => clampSize(prev.w, prev.h));
    clampSz();
    window.addEventListener('resize', clampSz);
    return () => window.removeEventListener('resize', clampSz);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Re-clamp position on mount, viewport resize, and whenever size changes.
  // Using widgetRef DOM dims covers both the closed trigger and the open panel.
  useEffect(() => {
    const clampPos = () => {
      if (!widgetRef.current) return;
      const w = widgetRef.current.offsetWidth;
      const h = widgetRef.current.offsetHeight;
      setPos(prev => ({
        x: Math.max(0, Math.min(window.innerWidth  - w, prev.x)),
        y: Math.max(0, Math.min(window.innerHeight - h, prev.y)),
      }));
    };
    clampPos();
    window.addEventListener('resize', clampPos);
    return () => window.removeEventListener('resize', clampPos);
  }, [widgetSize]); // re-clamp position when size changes

  // Inject keyframe + Poppins font once
  useEffect(() => {
    const id = 'mscb-styles';
    if (document.getElementById(id)) return;
    const style = document.createElement('style');
    style.id = id;
    style.textContent = [
      "@import url('https://fonts.googleapis.com/css2?family=Poppins:wght@400;500;600;700&display=swap');",
      // Core keyframes
      '@keyframes mscb-spin { to { transform: rotate(360deg); } }',
      '@keyframes mscb-panel-in { from { opacity:0; transform:translateY(7px) scale(0.985); } to { opacity:1; transform:translateY(0) scale(1); } }',
      // ─── Homepage closed-state orbital glow ───────────────────────────────
      // Animate the conic highlight angle instead of rotating the effect layer.
      // That keeps the sweep welded to the widget perimeter with no helper shape
      // showing up as a detached rounded rectangle.
      '@property --mscb-angle { syntax: \'<angle>\'; initial-value: 0deg; inherits: false; }',
      '@keyframes mscb-orbit { to { --mscb-angle: 360deg; } }',
      '.mscb-trigger-shell { isolation:isolate; --mscb-angle: 0deg; }',
      // Ring: tighter 77° arc for a precise point-of-light instead of a diffuse cloud.
      // filter:brightness allows hover amplification without restart.
      '.mscb-trigger-shell[data-home-glow-active="true"] .mscb-glow-ring { z-index:0; background:conic-gradient(from var(--mscb-angle), transparent 0deg, transparent 258deg, rgba(133,168,244,0.01) 266deg, rgba(133,168,244,0.12) 276deg, rgba(133,168,244,0.38) 285deg, rgba(196,220,255,0.97) 292deg, rgba(133,168,244,1) 298deg, rgba(196,220,255,0.97) 304deg, rgba(133,168,244,0.38) 311deg, rgba(133,168,244,0.12) 320deg, rgba(133,168,244,0.01) 329deg, transparent 360deg); -webkit-mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0); -webkit-mask-composite:xor; mask:linear-gradient(#fff 0 0) content-box,linear-gradient(#fff 0 0); mask-composite:exclude; filter:brightness(1); transition:filter 450ms cubic-bezier(0.2,0.8,0.2,1); animation:mscb-orbit 15.5s linear infinite; }',
      // Ambient: transparent + box-shadow only. box-shadow follows border-radius exactly →
      // no fill plate, no blurry rectangle, pure perimeter-hugging luminosity.
      '.mscb-trigger-shell[data-home-glow-active="true"] .mscb-glow-ambient { z-index:0; box-shadow:0 0 0 1.5px rgba(133,168,244,0.11), 0 0 12px 2px rgba(133,168,244,0.22), 0 0 28px 8px rgba(133,168,244,0.09); transition:box-shadow 500ms cubic-bezier(0.2,0.8,0.2,1); }',
      // Hover: ring brightens (leading arc more vivid), ambient deepens (richer perimeter aura).
      '.mscb-trigger-shell[data-home-glow-active="true"]:hover .mscb-glow-ring { filter:brightness(1.45); }',
      '.mscb-trigger-shell[data-home-glow-active="true"]:hover .mscb-glow-ambient { box-shadow:0 0 0 1.5px rgba(133,168,244,0.22), 0 0 18px 4px rgba(133,168,244,0.34), 0 0 38px 12px rgba(133,168,244,0.14); }',
      '@media (prefers-reduced-motion:reduce) { .mscb-trigger-shell[data-home-glow-active="true"] .mscb-glow-ring { animation:none !important; background:conic-gradient(from 298deg, transparent 0deg, transparent 258deg, rgba(133,168,244,0.01) 266deg, rgba(133,168,244,0.12) 276deg, rgba(133,168,244,0.38) 285deg, rgba(196,220,255,0.97) 292deg, rgba(133,168,244,1) 298deg, rgba(196,220,255,0.97) 304deg, rgba(133,168,244,0.38) 311deg, rgba(133,168,244,0.12) 320deg, rgba(133,168,244,0.01) 329deg, transparent 360deg); } .mscb-trigger-shell[data-home-glow-active="true"] .mscb-glow-ring,.mscb-trigger-shell[data-home-glow-active="true"] .mscb-glow-ambient { transition:none !important; } }',
      // Blue dot micro-animations
      '@keyframes mscb-dot-breathe { 0%,100% { transform:scale(1); } 50% { transform:scale(1.1); } }',
      '@keyframes mscb-dot-halo { 0%,100% { transform:scale(1); opacity:0.7; } 50% { transform:scale(1.8); opacity:0; } }',
      // Thinking dots
      '@keyframes mscb-think-wave { 0%,100% { transform:translateY(0) scale(0.8); opacity:0.25; } 45% { transform:translateY(-6px) scale(1.15); opacity:1; } }',
      '.mscb-think-dot { width:6px; height:6px; border-radius:50%; background:#85A8F4; display:inline-block; box-shadow:0 0 6px rgba(133,168,244,0.55); animation:mscb-think-wave 1.1s cubic-bezier(0.45,0.05,0.55,0.95) infinite; }',
      '.mscb-think-dot-1 { animation-delay:0.16s; }',
      '.mscb-think-dot-2 { animation-delay:0.32s; }',
      // Trigger text transitions
      '.mscb-trigger-text-visible { opacity:1; transform:translateY(0); transition:opacity 270ms cubic-bezier(0.2,0.8,0.2,1), transform 270ms cubic-bezier(0.2,0.8,0.2,1); }',
      '.mscb-trigger-text-hidden  { opacity:0; transform:translateY(-3px); transition:opacity 200ms cubic-bezier(0.2,0.8,0.2,1), transform 200ms cubic-bezier(0.2,0.8,0.2,1); }',
      // Chip
      '.mscb-chip { transition: background 160ms, border-color 160ms; touch-action: manipulation; }',
      '.mscb-chip:hover { background:#F4F7FD !important; border-color:rgba(133,168,244,0.30) !important; }',
      '.mscb-chip:active { transform:translateY(1px); }',
      // Secondary button
      '.mscb-btn-sec { transition: background 160ms; touch-action: manipulation; }',
      '.mscb-btn-sec:hover { background:#F7F8FA !important; }',
      // Primary button
      '.mscb-btn-primary { transition: background 400ms ease-out, border-color 400ms ease-out, color 400ms ease-out, box-shadow 400ms ease-out; touch-action: manipulation; }',
      '.mscb-btn-primary:hover:not(:disabled) { background:#FFFFFF !important; border:1px solid #262626 !important; color:#262626 !important; box-shadow:none !important; }',
      '.mscb-btn-primary:disabled { background:#EBEBEB !important; color:#848489 !important; border:1.5px solid transparent !important; opacity:1 !important; cursor:not-allowed !important; }',
      // Ghost button
      '.mscb-btn-ghost { transition: background 160ms, border-color 160ms; }',
      '.mscb-btn-ghost:hover { background:#F3F7FF !important; border-color:rgba(133,168,244,0.50) !important; }',
      // Section row (Guide result — clickable section link)
      '.mscb-sec-row:hover .mscb-sec-title { color:#85A8F4 !important; }',
      '.mscb-sec-row:hover .mscb-sec-cta { color:#85A8F4 !important; }',
      // Icon button
      '.mscb-icon-btn { transition: background 160ms, border-color 160ms; }',
      '.mscb-icon-btn:hover { background:#F3F7FF !important; border-color:rgba(133,168,244,0.35) !important; }',
      // Suggested question
      '.mscb-sq-btn { transition: background 160ms, border-color 160ms; }',
      '.mscb-sq-btn:hover { background:#F4F7FD !important; border-color:rgba(133,168,244,0.28) !important; }',
      // Tab
      '.mscb-tab-btn { transition: background 160ms, color 160ms, box-shadow 160ms; border-radius:7px; }',
      '.mscb-tab-btn:hover:not([aria-selected="true"]) { background:rgba(0,0,0,0.03) !important; }',
      // Textarea focus
      '.mscb-textarea:focus { border-color:rgba(133,168,244,0.42) !important; box-shadow:0 0 0 3px rgba(133,168,244,0.10) !important; outline:none !important; }',
      // Mobile Ask input: iOS Safari zooms in when font-size < 16px — prevent that.
      // Only overrides font-size on viewports ≤ 540px; desktop is untouched.
      '@media (max-width:540px) { .mscb-textarea { font-size:16px !important; } }',
      // Trigger button
      '.mscb-trigger-btn { transition: box-shadow 300ms cubic-bezier(0.2,0.8,0.2,1), border-color 300ms cubic-bezier(0.2,0.8,0.2,1); }',
      '.mscb-trigger-btn:hover { box-shadow:0 1px 2px rgba(15,23,42,0.018) !important; border-color:rgba(38,38,38,0.08) !important; }',
      '.mscb-trigger-shell[data-home-glow-active="true"] .mscb-trigger-btn:hover { box-shadow:0 1px 2px rgba(15,23,42,0.014) !important; border-color:rgba(133,168,244,0.18) !important; }',
      // Panel entrance
      '.mscb-panel-enter { animation: mscb-panel-in 240ms cubic-bezier(0.2,0.8,0.2,1) both; }',
      // ─── Slim premium scrollbar ───────────────────────────────────────────
      // 4px thumb, soft radius, neutral gray — unobtrusive on every page.
      // Firefox uses scrollbar-width + scrollbar-color; Webkit uses ::-webkit-*.
      '.mscb-scroll { scrollbar-width: thin; scrollbar-color: rgba(0,0,0,0.18) transparent; }',
      '.mscb-scroll::-webkit-scrollbar { width: 4px; background: transparent; }',
      '.mscb-scroll::-webkit-scrollbar-track { background: transparent; margin: 8px 0; }',
      '.mscb-scroll::-webkit-scrollbar-thumb { background: rgba(0,0,0,0.18); border-radius: 10px; min-height: 32px; transition: background 180ms; }',
      '.mscb-scroll::-webkit-scrollbar-thumb:hover { background: rgba(0,0,0,0.30); }',
      '.mscb-scroll::-webkit-scrollbar-thumb:active { background: rgba(0,0,0,0.42); }',
      '.mscb-scroll::-webkit-scrollbar-corner { background: transparent; }',
    ].join('\n');
    document.head.appendChild(style);
  }, []);

  // Inject theme-dependent CSS overrides (hover/focus pseudo-states).
  // Re-runs whenever currentPageSlug changes (i.e. on every navigation).
  useEffect(() => {
    let el = document.getElementById('mscb-theme-styles') as HTMLStyleElement | null;
    if (!el) {
      el = document.createElement('style');
      el.id = 'mscb-theme-styles';
      document.head.appendChild(el);
    }
    el.textContent = [
      `.mscb-sec-row:hover .mscb-sec-title { color:${theme.accent} !important; }`,
      `.mscb-sec-row:hover .mscb-sec-cta   { color:${theme.accent} !important; }`,
      `.mscb-textarea:focus { border-color:${theme.accentBorder} !important; box-shadow:0 0 0 3px ${theme.glow08} !important; outline:none !important; }`,
      `.mscb-chip:hover { background:${theme.accentHaze} !important; border-color:${theme.accentBorder} !important; }`,
      `.mscb-icon-btn:hover { background:${theme.accentHaze} !important; border-color:${theme.accentBorder} !important; }`,
      `.mscb-sq-btn:hover { background:${theme.accentHaze} !important; border-color:${theme.accentBorder} !important; }`,
      `.mscb-btn-ghost:hover { background:${theme.accentHaze} !important; border-color:${theme.accentBorder} !important; }`,
      `.mscb-think-dot { background:${theme.accent} !important; box-shadow:0 0 6px ${theme.glow22} !important; }`,
    ].join('\n');
  }, [currentPageSlug]); // eslint-disable-line react-hooks/exhaustive-deps

  // Esc closes widget or tooltip
  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (tooltipVisible) { setTooltipVisible(false); return; }
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tooltipVisible]);

  // Click-outside closes tooltip (used on touch / keyboard click interactions)
  useEffect(() => {
    if (!tooltipVisible) return;
    const onDown = (e: MouseEvent) => {
      if (tooltipRef.current && !tooltipRef.current.contains(e.target as Node)) {
        setTooltipVisible(false);
      }
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [tooltipVisible]);

  const switchTab = (t: Tab) => {
    if (t === tab) return;
    setTab(t);
    track('tab_switch', { to: t });
  };

  return (
    // On mobile when open: stretch to fill the full viewport (full-screen chatbot UX).
    // On mobile when closed: normal corner-snapped position.
    // On desktop/tablet: always use the draggable pos coords — unchanged.
    <div
      ref={widgetRef}
      style={{
        ...S.widget,
        ...(isMobileVp && open
          ? { left: 0, top: 0, width: '100vw', height: '100dvh' }
          : { left: pos.x, top: pos.y }
        ),
      }}
    >
      {!open ? (
        <ClosedTrigger
          onOpen={() => {
            // Block open if the interaction was a drag (mouse or touch).
            if (hasDraggedRef.current || hasTouchDraggedRef.current) return;
            setOpen(true);
            track('widget_open');
          }}
          onMouseDown={handleClosedTriggerMouseDown}
          isHomepage={currentPageSlug === ''}
          theme={theme}
        />
      ) : (
        <div
          ref={panelRef}
          role="dialog"
          aria-label="Michael's portfolio assistant"
          aria-modal="false"
          className="mscb-panel-enter"
          style={{
            ...S.panel,
            // Mobile open: fill the entire viewport wrapper — native full-screen feel.
            // Desktop/tablet: use the user-controlled widgetSize with its normal sizing logic.
            ...(isMobileVp ? {
              width: '100%',
              height: '100%',
              borderRadius: 0,
              boxShadow: 'none',
            } : {
              width: widgetSize.w,
              // Onboarding steps 1–3 / loading / error: shrink-wrap (height:auto).
              // Onboarding results with overflow + Ask tab: fixed height.
              ...(tab === 'onboarding' && !onboardingScrollable
                ? { height: 'auto', maxHeight: Math.min(MAX_H, window.innerHeight - 24) }
                : { height: widgetSize.h }),
              boxShadow: `0 12px 32px rgba(0,0,0,0.06), 0 2px 8px rgba(0,0,0,0.04), 0 0 24px ${theme.glow08}`,
            }),
          }}
        >
          {/* Header — drag handle on desktop (buttons handle their own mousedown via the guard in handleHeaderMouseDown) */}
          <div
            onMouseDown={handleHeaderMouseDown}
            style={{
              ...S.header,
              cursor: IS_TOUCH_DEVICE ? 'default' : 'grab',
              userSelect: 'none',
            }}
          >
            <span style={S.title}>Portfolio Guide</span>
            <div style={S.headerRight}>
              {/* ? info button — hover on desktop, tap on mobile */}
              <div ref={tooltipRef} style={{ position: 'relative' }}>
                <button
                  type="button"
                  onClick={() => setTooltipVisible(v => !v)}
                  onMouseEnter={!IS_TOUCH_DEVICE ? () => setTooltipVisible(true) : undefined}
                  onMouseLeave={!IS_TOUCH_DEVICE ? () => setTooltipVisible(false) : undefined}
                  aria-label="What is this assistant?"
                  aria-expanded={tooltipVisible}
                  className="mscb-icon-btn"
                  style={S.iconBtn}
                >
                  <span style={{ fontSize: '13px', fontWeight: 500, lineHeight: 1 }}>?</span>
                </button>
                <TooltipPopover visible={tooltipVisible} />
              </div>
              {/* Minimise — hides the panel without resetting any state */}
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Minimise"
                className="mscb-icon-btn"
                style={S.iconBtn}
              >
                <span style={{ fontSize: '18px', fontWeight: 400, lineHeight: 1 }}>−</span>
              </button>
            </div>
          </div>

          {/* Tabs */}
          <div
            style={{
              margin: '14px 16px 0',
              padding: '3px',
              background: C.surfaceSoft,
              border: `1px solid ${C.borderCtrl}`,
              borderRadius: '10px',
              display: 'flex',
              gap: '2px',
            }}
            role="tablist"
            aria-label="Assistant modes"
          >
            {(['onboarding', 'ask'] as Tab[]).map(t => (
              <button
                key={t}
                role="tab"
                type="button"
                aria-selected={tab === t}
                onClick={() => switchTab(t)}
                className="mscb-tab-btn"
                style={{
                  flex: 1,
                  padding: '7px 14px',
                  border: 'none',
                  cursor: 'pointer',
                  fontFamily: FONT,
                  fontSize: '13px',
                  fontWeight: tab === t ? 600 : 400,
                  color: tab === t ? C.text : C.textSec,
                  background: tab === t ? C.surface : 'transparent',
                  boxShadow: tab === t ? '0 1px 3px rgba(0,0,0,0.06)' : 'none',
                }}
              >
                {t === 'onboarding' ? 'Guide' : 'Ask'}
              </button>
            ))}
          </div>

          {/* Tab body
              Guide: display:block so children stack in normal flow and overflowY:auto scrolls
                     correctly (flex containers cannot scroll their flex children without flex-shrink:0).
              Ask:   display:flex so AskMode's flex:1 message list + fixed input layout works. */}
          <div
            ref={onboardingBodyRef}
            role="tabpanel"
            className="mscb-scroll"
            style={{
              ...S.body,
              // Ask tab: flex:1 + minHeight:0 lets AskMode fill the remaining fixed height.
              // Onboarding scrollable (results with overflow): flex:1 so the body fills the
              //   now-fixed panel height and the scroll area expands/contracts with resize.
              // Onboarding non-scrollable (steps 1–3): auto height capped by maxHeight.
              ...(tab === 'ask'
                ? { flex: 1, minHeight: 0, display: 'flex' as const, flexDirection: 'column' as const, overflowY: 'hidden' as const }
                : onboardingScrollable
                  ? { flex: 1, minHeight: 0, display: 'block' as const, overflowY: 'auto' as const }
                  // Mobile full-screen Guide (non-scrollable steps 1-3):
                  // flex:1 fills the remaining panel height so the CTA can anchor to the bottom.
                  : isMobileVp
                    ? { flex: 1, minHeight: 0, display: 'flex' as const, flexDirection: 'column' as const, overflowY: 'auto' as const }
                    : { flex: 'none', height: 'auto', maxHeight: Math.min(MAX_H, window.innerHeight - 24) - PANEL_CHROME_H, display: 'block' as const, overflowY: 'auto' as const }
              ),
            }}
          >
            {tab === 'onboarding' && (
              <OnboardingFlow
                theme={theme}
                currentPageSlug={currentPageSlug}
                onSwitchToAsk={switchToAsk}
              />
            )}
            {tab === 'ask' && (
              <AskMode
                prefill={askPrefill}
                onClearPrefill={() => setAskPrefill('')}
                strikeCount={askStrikeCount}
                locked={askLocked}
                onStrikeUpdate={handleStrikeUpdate}
                theme={theme}
                currentPageSlug={currentPageSlug}
              />
            )}
          </div>
          {/* Resize handles — desktop only. Mobile uses full-screen open, no resize needed. */}
          {!isMobileVp && <ResizeEdges onMouseDown={handleResizeMouseDown} />}
        </div>
      )}
    </div>
  );
}
