/**
 * KB validation — fails loudly at cold start if KB content is malformed.
 * Zero external dependencies. Called once from kb-loader.ts after kb is assembled.
 */

// The Guide's three destinations. MichaeLLM is a published case study too, but
// it lives in michaellm.json and is deliberately not a Guide destination.
const PROJECT_IDS = ['innopark', 'tripair', 'stockvolution'] as const;

function assert(condition: boolean, msg: string): asserts condition {
  if (!condition) throw new Error(`[KB validation] ${msg}`);
}

function assertObject(val: unknown, label: string): asserts val is Record<string, unknown> {
  assert(val !== null && typeof val === 'object' && !Array.isArray(val), `${label} must be an object`);
}

function assertArray(val: unknown, label: string): asserts val is unknown[] {
  assert(Array.isArray(val), `${label} must be an array`);
}

function assertString(val: unknown, label: string): asserts val is string {
  assert(typeof val === 'string' && val.length > 0, `${label} must be a non-empty string`);
}

// ─── projects.json ────────────────────────────────────────────────────────────

function validateProjects(raw: unknown): void {
  assertObject(raw, 'projects.json');
  const file = raw as Record<string, unknown>;
  assertArray(file.projects, 'projects.json → "projects"');

  const projects = file.projects as unknown[];
  assert(projects.length > 0, 'projects.json → "projects" array must not be empty');

  for (const p of projects) {
    assertObject(p, 'projects entry');
    const proj = p as Record<string, unknown>;
    assertString(proj.id, `project entry → "id"`);
    assertString(proj.title, `project "${proj.id}" → "title"`);
    assertString(proj.pageSlug, `project "${proj.id}" → "pageSlug"`);
    assertString(proj.url, `project "${proj.id}" → "url"`);
    assert(
      (proj.url as string).startsWith('https://'),
      `project "${proj.id}" → "url" must start with https://`
    );
    assertString(proj.status, `project "${proj.id}" → "status"`);
    assertArray(proj.sections, `project "${proj.id}" → "sections"`);

    for (const s of proj.sections as unknown[]) {
      assertObject(s, `project "${proj.id}" section entry`);
      const sec = s as Record<string, unknown>;
      assertString(sec.sectionId, `project "${proj.id}" section → "sectionId"`);
      assert(
        /^[a-z][a-z0-9]*\.[a-z][a-z0-9]*$/.test(sec.sectionId as string),
        `project "${proj.id}" section "${sec.sectionId}" — sectionId must match pattern "pageSlug.sectionKey" (e.g. "innopark.research")`
      );
      assertString(sec.section_url, `project "${proj.id}" section "${sec.sectionId}" → "section_url"`);
      assert(
        (sec.section_url as string).startsWith('https://'),
        `project "${proj.id}" section "${sec.sectionId}" → "section_url" must start with https://`
      );
    }
  }

  // Verify all expected project ids are present
  const ids = (file.projects as Record<string, unknown>[]).map(p => p.id);
  for (const expected of PROJECT_IDS) {
    assert(ids.includes(expected), `projects.json is missing required project id "${expected}"`);
  }
}

// ─── policies.json ────────────────────────────────────────────────────────────

function validatePolicies(raw: unknown): void {
  assertObject(raw, 'policies.json');
  const file = raw as Record<string, unknown>;
  assertObject(file.routing_rules_mvp, 'policies.json → "routing_rules_mvp"');
  // base_routing and base_weights are no longer used — scoring is hardcoded in onboarding.ts.
  // Cross-reference validation (onboarding_section_map vs projects.json) is handled by validateCrossReferences.
}

// ─── onboarding-copy.json ─────────────────────────────────────────────────────

function validateOnboardingCopy(raw: unknown): void {
  assertObject(raw, 'onboarding-copy.json');
  const file = raw as Record<string, unknown>;
  assertObject(file.one_liners, 'onboarding-copy.json → "one_liners"');
  assertObject(file.why_by_focus, 'onboarding-copy.json → "why_by_focus"');
  assertObject(file.follow_up_questions, 'onboarding-copy.json → "follow_up_questions"');

  const oneLiners = file.one_liners as Record<string, unknown>;
  for (const role of Object.keys(oneLiners)) {
    assertObject(oneLiners[role], `one_liners["${role}"]`);
    const byProject = oneLiners[role] as Record<string, unknown>;
    for (const id of PROJECT_IDS) {
      assertString(byProject[id], `one_liners["${role}"]["${id}"]`);
    }
  }

  const whyByFocus = file.why_by_focus as Record<string, unknown>;
  for (const id of PROJECT_IDS) {
    assertObject(whyByFocus[id], `why_by_focus["${id}"]`);
  }

  const followUpQs = file.follow_up_questions as Record<string, unknown>;
  for (const id of PROJECT_IDS) {
    assertArray(followUpQs[id], `follow_up_questions["${id}"]`);
    assert(
      (followUpQs[id] as unknown[]).length > 0,
      `follow_up_questions["${id}"] must not be empty`
    );
  }
}

// ─── Cross-references ─────────────────────────────────────────────────────────
// Every sectionId referenced in onboarding_section_map must exist in projects.json.

function validateCrossReferences(projects: unknown, policies: unknown): void {
  const projectList = (projects as any).projects as any[];

  // Build set of all known sectionIds
  const knownSectionIds = new Set<string>();
  for (const p of projectList) {
    for (const s of p.sections ?? []) {
      knownSectionIds.add(s.sectionId);
    }
  }

  const sectionMap = (policies as any).routing_rules_mvp?.onboarding_section_map ?? {};
  for (const [focus, byProject] of Object.entries(sectionMap)) {
    for (const [projectId, sectionId] of Object.entries(byProject as Record<string, string>)) {
      assert(
        knownSectionIds.has(sectionId),
        `onboarding_section_map["${focus}"]["${projectId}"] = "${sectionId}" — sectionId not found in projects.json sections`
      );
    }
  }
}

// ─── about.json ───────────────────────────────────────────────────────────────

function validateAbout(raw: unknown): void {
  assertObject(raw, 'about.json');
  const file = raw as Record<string, unknown>;
  assertObject(file.profile, 'about.json → "profile"');
  assertString((file.profile as Record<string, unknown>).full_name, 'about.json → profile.full_name');
}

// ─── Public entry point ───────────────────────────────────────────────────────

// ─── education.json ───────────────────────────────────────────────────────────
// Every entry MUST carry a `kind`. It is what stops the assistant describing a
// course as professional experience, so a missing one is a content bug, not a
// cosmetic omission.

const EDUCATION_KINDS = [
  'formal_education',
  'professional_specialization',
  'ai_and_technical_studies',
  'self_directed_learning',
];

function validateEducation(raw: unknown): void {
  assertObject(raw, 'education.json');
  const file = raw as Record<string, unknown>;
  assertArray(file.education, 'education.json → "education"');
  assert(
    (file.education as unknown[]).length > 0,
    'education.json → "education" must not be empty'
  );

  for (const e of file.education as unknown[]) {
    assertObject(e, 'education entry');
    const entry = e as Record<string, unknown>;
    assertString(entry.id, 'education entry → "id"');
    assertString(entry.title, `education "${entry.id}" → "title"`);
    assertString(entry.institution, `education "${entry.id}" → "institution"`);
    assertString(entry.dates, `education "${entry.id}" → "dates"`);
    assert(
      typeof entry.kind === 'string' && EDUCATION_KINDS.includes(entry.kind as string),
      `education "${entry.id}" → "kind" must be one of ${EDUCATION_KINDS.join(', ')}`
    );
  }

  assertObject(file.technical_capability_levels, 'education.json → "technical_capability_levels"');
  assertObject(file.programming_knowledge, 'education.json → "programming_knowledge"');
}

// ─── michaellm.json ───────────────────────────────────────────────────────────
// `has_published_case_study_page` records that the page exists. The page and its
// section links are checked against the portfolio by scripts/check-kb.mjs.

function validateMichaellm(raw: unknown): void {
  assertObject(raw, 'michaellm.json');
  const file = raw as Record<string, unknown>;
  assertObject(file.identity, 'michaellm.json → "identity"');
  assertObject(file.the_four_verbs, 'michaellm.json → "the_four_verbs"');

  const verbs = file.the_four_verbs as Record<string, unknown>;
  for (const verb of ['ask', 'guide', 'listen', 'walkthrough']) {
    assertObject(verbs[verb], `michaellm.json → the_four_verbs["${verb}"]`);
  }

  assertObject(file.as_a_portfolio_project, 'michaellm.json → "as_a_portfolio_project"');
  const project = file.as_a_portfolio_project as Record<string, unknown>;
  assert(
    typeof project.has_published_case_study_page === 'boolean',
    'michaellm.json → as_a_portfolio_project.has_published_case_study_page must be a boolean'
  );
}

// ─── evidence.json ────────────────────────────────────────────────────────────
// Every field is read at runtime: grounding.ts builds links from them, so a
// missing url or mention would fail one visitor at a time instead of at cold start.

function validateEvidence(raw: unknown): void {
  assertObject(raw, 'evidence.json');
  const file = raw as Record<string, unknown>;
  assertArray(file.documents, 'evidence.json → "documents"');

  const ids = new Set<string>();
  for (const d of file.documents as unknown[]) {
    assertObject(d, 'evidence entry');
    const doc = d as Record<string, unknown>;
    assertString(doc.id, 'evidence entry → "id"');
    assert(!ids.has(doc.id as string), `evidence "${doc.id}" is listed twice`);
    ids.add(doc.id as string);
    for (const key of ['kind', 'topic', 'url', 'supports', 'mention', 'link_label', 'proves']) {
      assertString(doc[key], `evidence "${doc.id}" → "${key}"`);
    }
    assert((doc.url as string).startsWith('https://'), `evidence "${doc.id}" → "url" must start with https://`);
  }
}

// ─── Public entry point ───────────────────────────────────────────────────────

export function validateKB(kb: {
  projects: unknown;
  policies: unknown;
  onboarding_copy: unknown;
  about: unknown;
  education: unknown;
  michaellm: unknown;
  evidence: unknown;
}): void {
  validateEvidence(kb.evidence);
  validateProjects(kb.projects);
  validatePolicies(kb.policies);
  validateOnboardingCopy(kb.onboarding_copy);
  validateCrossReferences(kb.projects, kb.policies);
  validateAbout(kb.about);
  validateEducation(kb.education);
  validateMichaellm(kb.michaellm);
}
