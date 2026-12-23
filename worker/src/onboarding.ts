/**
 * Deterministic onboarding router — no LLM.
 *
 * Scoring model (three layers):
 *   1. Raw signal score from Step 2 (business context + product categories) and Step 3 (focus)
 *   2. Small role modifier — intentionally secondary, cannot flip a 1+ raw-point lead
 *   3. Tie-break rules — InnoPark always loses ties; Stockvolution vs Tripair resolved by signals
 *
 * Projects in scope: InnoPark · Tripair · Stockvolution
 * Section routing: onboarding_section_map from kb/policies.json + role defaults hardcoded here
 */

import { kb } from './kb-loader';
import type {
  OnboardingPayload, OnboardingResponse, OnboardingRecommendedProject,
  OnboardingSectionRec, KBProject,
} from './types';

// ─── Project IDs ──────────────────────────────────────────────────────────────

const PROJECT_IDS = ['innopark', 'tripair', 'stockvolution'] as const;
type ProjectId = typeof PROJECT_IDS[number];

// ─── Default section fallback ─────────────────────────────────────────────────

const DEFAULT_SECTION: Record<ProjectId, string> = {
  innopark:      'innopark.overview',
  tripair:       'tripair.overview',
  stockvolution: 'stockvolution.overview',
};

// ─── Scoring tables (hardcoded — not KB-driven) ───────────────────────────────

// Step 2, Business context → project scores
const BUSINESS_CONTEXT_SCORES: Record<string, Partial<Record<ProjectId, number>>> = {
  'B2B':              { innopark: 1 },
  'B2C':              { tripair: 1 },
  'Hybrid':           { tripair: 1, innopark: 1 },
  'Agency / services':{ tripair: 1, stockvolution: 1 },
};

// Step 2, Product category → project scores
const PRODUCT_CATEGORY_SCORES: Record<string, Partial<Record<ProjectId, number>>> = {
  'Mobile':      { tripair: 1 },
  'SaaS':        { innopark: 1 },
  'AI product':  { stockvolution: 2 },
  'Desktop':     { stockvolution: 2 },
  'Marketplace': { tripair: 1 },
};

// Step 3, Focus → project scores
const FOCUS_SCORES: Record<string, Partial<Record<ProjectId, number>>> = {
  'Research and problem solving':    { tripair: 1, stockvolution: 1 },
  'Product thinking and user flows': { tripair: 1, stockvolution: 1, innopark: 1 },
  'UI quality and visual craft':     { tripair: 1 },
  'Complex systems':                 { innopark: 1 },
  'Speed and execution':             { stockvolution: 1 },
  'Teamwork and delivery':           { innopark: 1, stockvolution: 1 },
  'AI-assisted workflow':            { stockvolution: 2 },
};

// Role modifiers — small secondary influence only
// These values (max 0.5) are mathematically incapable of reversing a 1+ integer raw-score lead.
// The sort also enforces this constraint explicitly.
const ROLE_MODIFIERS: Record<string, Partial<Record<ProjectId, number>>> = {
  'Recruiter':       { tripair: 0.25, stockvolution: 0.25 },
  'Design Manager':  { tripair: 0.25, stockvolution: 0.25, innopark: 0.25 },
  'Product Manager': { stockvolution: 0.25, innopark: 0.25 },
  'Founder':         { stockvolution: 0.5, tripair: 0.25 },
  'Other':           {},
};

// Role-based section preferences (used to fill slots not covered by focus-matched sections)
const ROLE_SECTION_DEFAULTS: Record<string, Record<ProjectId, string[]>> = {
  'Recruiter': {
    tripair:       ['tripair.overview',       'tripair.solution',       'tripair.takeaways'],
    stockvolution: ['stockvolution.overview', 'stockvolution.solution', 'stockvolution.takeaways'],
    innopark:      ['innopark.overview',      'innopark.solution',      'innopark.takeaways'],
  },
  'Design Manager': {
    tripair:       ['tripair.research',       'tripair.flows',          'tripair.solution'],
    stockvolution: ['stockvolution.flows',    'stockvolution.process',  'stockvolution.solution'],
    innopark:      ['innopark.research',      'innopark.flows',         'innopark.solution'],
  },
  'Product Manager': {
    tripair:       ['tripair.overview',       'tripair.research',       'tripair.flows'],
    stockvolution: ['stockvolution.overview', 'stockvolution.flows',    'stockvolution.process'],
    innopark:      ['innopark.overview',      'innopark.research',      'innopark.flows'],
  },
  'Founder': {
    tripair:       ['tripair.overview',       'tripair.solution',       'tripair.takeaways'],
    stockvolution: ['stockvolution.overview', 'stockvolution.process',  'stockvolution.aiworkflow'],
    innopark:      ['innopark.overview',      'innopark.solution',      'innopark.takeaways'],
  },
  'Other': {
    tripair:       ['tripair.overview',       'tripair.solution'],
    stockvolution: ['stockvolution.overview', 'stockvolution.solution'],
    innopark:      ['innopark.overview',      'innopark.solution'],
  },
};

// ─── Scoring ──────────────────────────────────────────────────────────────────

function scoreProjects(
  businessContext: string,
  productCategories: string[],
  step3: string[],
  role: string,
): { raw: Record<ProjectId, number>; final: Record<ProjectId, number> } {
  const raw: Record<ProjectId, number> = { innopark: 0, tripair: 0, stockvolution: 0 };

  // Business context (always exactly 1)
  for (const [id, pts] of Object.entries(BUSINESS_CONTEXT_SCORES[businessContext] ?? {}))
    raw[id as ProjectId] += pts as number;

  // Product categories (1–2, already deduped+capped)
  for (const cat of productCategories) {
    for (const [id, pts] of Object.entries(PRODUCT_CATEGORY_SCORES[cat] ?? {}))
      raw[id as ProjectId] += pts as number;
  }

  // Step 3 focus
  for (const sel of step3) {
    for (const [id, pts] of Object.entries(FOCUS_SCORES[sel] ?? {}))
      raw[id as ProjectId] += pts as number;
  }

  const final: Record<ProjectId, number> = { ...raw };
  for (const [id, mod] of Object.entries(ROLE_MODIFIERS[role] ?? {}))
    final[id as ProjectId] += mod as number;

  return { raw, final };
}

// ─── Tie-break ────────────────────────────────────────────────────────────────

function tieBreak(
  a: ProjectId,
  b: ProjectId,
  businessContext: string,
  productCategories: string[],
  step3: string[],
): number {
  // Rule 1: InnoPark always loses ties
  if (a === 'innopark') return 1;  // b wins
  if (b === 'innopark') return -1; // a wins

  // Rule 2: Tripair vs Stockvolution
  if (
    (a === 'tripair' && b === 'stockvolution') ||
    (a === 'stockvolution' && b === 'tripair')
  ) {
    const all = [businessContext, ...productCategories, ...step3];
    const stockSigs = ['AI product', 'Desktop', 'AI-assisted workflow', 'Speed and execution'];
    const tripSigs  = ['B2C', 'Mobile', 'Marketplace', 'UI quality and visual craft'];
    if (all.some(s => stockSigs.includes(s))) return a === 'stockvolution' ? -1 : 1;
    if (all.some(s => tripSigs.includes(s)))  return a === 'tripair' ? -1 : 1;
    // Default: tripair wins
    return a === 'tripair' ? -1 : 1;
  }

  // Rule 3: deterministic fallback — preserve PROJECT_IDS order
  return PROJECT_IDS.indexOf(a) < PROJECT_IDS.indexOf(b) ? -1 : 1;
}

// ─── Ranking ──────────────────────────────────────────────────────────────────

function rankProjects(
  raw: Record<ProjectId, number>,
  final: Record<ProjectId, number>,
  businessContext: string,
  productCategories: string[],
  step3: string[],
): ProjectId[] {
  return (Object.entries(final) as [ProjectId, number][])
    .sort(([aId, aScore], [bId, bScore]) => {
      // Enforce raw-score dominance: a 1+ point raw lead cannot be overturned by role modifier
      const rawGap = raw[aId] - raw[bId];
      if (rawGap >= 1) return -1;
      if (rawGap <= -1) return 1;
      // Near-equal: compare final scores
      if (bScore !== aScore) return bScore - aScore;
      // Tied: apply tie-break rules
      return tieBreak(aId, bId, businessContext, productCategories, step3);
    })
    .map(([id]) => id);
}

// ─── URL resolver ─────────────────────────────────────────────────────────────

function resolveUrl(projectId: ProjectId, sectionId: string, projects: KBProject[]): {
  projectUrl: string;
  anchorUrl: string;
} {
  const base = 'https://michaelsheinberg.com';
  const p = projects.find(pr => pr.id === projectId);
  if (!p) {
    return {
      projectUrl: `${base}/${projectId}`,
      anchorUrl:  `${base}/${projectId}?section=${sectionId}`,
    };
  }
  const section = p.sections.find((s: any) => s.sectionId === sectionId);
  return {
    projectUrl: p.url || `${base}/${p.pageSlug}`,
    anchorUrl:  section?.section_url ?? `${base}/${p.pageSlug}?section=${sectionId}`,
  };
}

// ─── Why-for-you builder (role-aware) ─────────────────────────────────────────

function buildWhyForYou(
  projectId: ProjectId,
  role: string,
  step3Selections: string[],
  copy: any,
): string[] {
  const oneLiner: string | undefined = copy.one_liners?.[role]?.[projectId];
  const bullets: string[] = oneLiner ? [oneLiner] : [];

  // Add one focus-specific bullet if available (different from the one-liner)
  for (const focus of step3Selections.slice(0, 1)) {
    const why: string | undefined = copy.why_by_focus?.[projectId]?.[focus];
    if (why && why !== oneLiner) {
      bullets.push(why);
      break;
    }
  }

  return bullets.slice(0, 2);
}

// ─── Sections-for-you builder (focus + role aware) ────────────────────────────

function buildSectionsForYou(
  projectId: ProjectId,
  role: string,
  step3Selections: string[],
  projects: KBProject[],
  rules: any,
  maxSections: number,
): OnboardingSectionRec[] {
  const sectionMap: Record<string, Record<string, string>> = rules.onboarding_section_map ?? {};
  const project = projects.find(p => p.id === projectId);
  if (!project) return [];

  const addedIds = new Set<string>();
  const result: OnboardingSectionRec[] = [];

  // Helper: resolve a sectionId to a rec entry
  const tryAdd = (sectionId: string): boolean => {
    if (addedIds.has(sectionId)) return false;
    const sec = (project.sections as any[]).find(s => s.sectionId === sectionId);
    if (!sec) return false;
    addedIds.add(sectionId);
    result.push({
      title:      sec.visible_titles?.[0] ?? sectionId,
      anchor_url: sec.section_url,
      why:        sec.summary,
    });
    return true;
  };

  // Phase 1: focus-matched sections
  for (const focus of step3Selections) {
    if (result.length >= maxSections) break;
    const sectionId = sectionMap[focus]?.[projectId];
    if (sectionId) tryAdd(sectionId);
  }

  // Phase 2: role-based fallback sections to fill remaining slots
  const roleDefaults: string[] = ROLE_SECTION_DEFAULTS[role]?.[projectId]
    ?? ROLE_SECTION_DEFAULTS['Other'][projectId];
  for (const sectionId of roleDefaults) {
    if (result.length >= maxSections) break;
    tryAdd(sectionId);
  }

  // Phase 3: absolute fallback to overview
  if (result.length === 0) {
    const overview = (project.sections as any[]).find(s => s.sectionId.endsWith('.overview'));
    if (overview) {
      result.push({
        title:      overview.visible_titles?.[0] ?? 'Overview',
        anchor_url: overview.section_url,
        why:        overview.summary,
      });
    }
  }

  return result;
}

// ─── Main export ──────────────────────────────────────────────────────────────

export function handleOnboarding(payload: OnboardingPayload): OnboardingResponse {
  const { role, business_context, product_categories, step3_selections } = payload;

  // Dedupe + cap — source of truth for all downstream logic
  // business_context is a single string (no cap needed)
  const cappedCategories = [...new Set(product_categories)].slice(0, 2);
  const cappedStep3      = [...new Set(step3_selections)].slice(0, 3);

  const allProjects: KBProject[] = (kb.projects as any).projects ?? [];
  const projects = allProjects.filter(p => PROJECT_IDS.includes(p.id as ProjectId));
  const rules  = kb.policies.routing_rules_mvp as any;
  const copy   = kb.onboarding_copy as any;

  const { raw, final } = scoreProjects(business_context, cappedCategories, cappedStep3, role);
  const ranked = rankProjects(raw, final, business_context, cappedCategories, cappedStep3);

  // Always return exactly 2 recommendations
  const topIds = ranked.slice(0, 2);
  const primaryId = topIds[0] as ProjectId;
  const primaryProject = projects.find(p => p.id === primaryId);

  // ── Build summary ──
  const headline = `Start with ${primaryProject?.title ?? primaryId}`;
  const personalized_reasoning =
    copy.one_liners?.[role]?.[primaryId]
    ?? (rules.project_positioning as any)?.[primaryId]
    ?? `Recommended based on your selections.`;

  // ── Build recommendation cards ──
  const recommended: OnboardingRecommendedProject[] = topIds
    .map((id, idx) => {
      const pid = id as ProjectId;
      const project = projects.find(p => p.id === pid);
      if (!project) return null;
      const { projectUrl } = resolveUrl(pid, DEFAULT_SECTION[pid], projects);
      const maxSections = idx === 0 ? 3 : 2;
      return {
        title:            project.title,
        url:              projectUrl,
        why_for_you:      buildWhyForYou(pid, role, cappedStep3, copy),
        sections_for_you: buildSectionsForYou(pid, role, cappedStep3, projects, rules, maxSections),
      };
    })
    .filter((r): r is OnboardingRecommendedProject => r !== null);

  return {
    mode: 'onboarding',
    summary: {
      headline,
      personalized_reasoning,
      input_echo: {
        role,
        business_context,
        product_categories: cappedCategories,
        step3_selections:   cappedStep3,
      },
    },
    recommended,
  };
}
