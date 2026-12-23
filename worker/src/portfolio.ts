/**
 * The portfolio's projects as the Worker recognises them: their names, their
 * pages and their section vocabulary.
 *
 * EVERYTHING HERE IS DERIVED from kb/portfolio-catalog.json, which the
 * portfolio repository generates (`npm run export:catalog`) from the same
 * records its homepage, context registry and Guide read. Until 2026-12-21 the
 * Worker kept its own copy of that list in four places: the project-name
 * pattern in ask.ts, PAGE_META beside it, KNOWN_SECTIONS in index.ts, and the
 * prompt's hand-written lists. Product Design Copilot was then listed on the
 * homepage while every one of those still named four projects: a question
 * about it scored as off-topic, its page context was dropped as unknown, and
 * the prompt told the model to say it was not in the portfolio. A project now
 * reaches the first three by being in the catalog, and `npm run check:kb`
 * fails while one is missing from the knowledge base or the prompt.
 */

import { generatedKB } from './generated-kb';

export interface CatalogSection {
  sectionId: string;
  title: string;
  summary?: string;
  section_url: string;
}

export interface CatalogProject {
  id: string;
  title: string;
  aliases?: string[];
  category: 'designed' | 'built';
  live_product?: boolean;
  live_url?: string | null;
  homepage_description?: string;
  tags?: string[];
  summary?: string;
  skills?: string[];
  technologies?: string[];
  case_study_url: string;
  sections: CatalogSection[];
}

export const CATALOG_PROJECTS: readonly CatalogProject[] =
  ((generatedKB as { catalog?: { projects?: CatalogProject[] } }).catalog?.projects ?? []);

// ─── Pages and sections ───────────────────────────────────────────────────────

/**
 * Pages the portfolio reports with no section vocabulary: the home page (''),
 * About and CV. A section sent with one of them drops both fields.
 */
export const PAGES_WITHOUT_SECTIONS = ['', 'about', 'cv'] as const;

/** Each case study's section ids, from the portfolio's own registry. */
export const KNOWN_SECTIONS: Record<string, Set<string>> = Object.fromEntries(
  CATALOG_PROJECTS.map((project) => [project.id, new Set(project.sections.map((s) => s.sectionId))]),
);

export const KNOWN_PAGES = new Set<string>([...Object.keys(KNOWN_SECTIONS), ...PAGES_WITHOUT_SECTIONS]);

/**
 * What a section on screen is about, in the portfolio's own words (the
 * catalog's section summary). Given next to the question, it anchors a short
 * contextual question ("Why this interaction pattern?") to the section the
 * visitor is reading rather than to whichever project the prompt makes most
 * salient: found 2026-12-21, when that question on MichaeLLM's "The Product
 * Idea" was answered with Product Design Copilot's screenshot-first entry.
 */
export function sectionSummary(page: string | undefined, sectionId: string | undefined): string | undefined {
  if (!page || !sectionId) return undefined;
  return CATALOG_PROJECTS.find((p) => p.id === page)?.sections.find((s) => s.sectionId === sectionId)?.summary;
}

/** How the prompt names the page a visitor is on. */
export const PAGE_META: Record<string, { label: string; isProject: boolean }> = {
  ...Object.fromEntries(CATALOG_PROJECTS.map((p) => [p.id, { label: p.title, isProject: true }])),
  about: { label: 'the About page', isProject: false },
  cv: { label: "Michael's CV page", isProject: false },
  '': { label: 'the home page', isProject: false },
};

// ─── Names ────────────────────────────────────────────────────────────────────

/**
 * Other companies' products that share a word with a project's name.
 *
 * Inside this portfolio "Copilot" is Michael's Product Design Copilot, and the
 * catalog lists it as an alias. "GitHub Copilot" is not his work, so these are
 * removed from a question before its names are matched: "How is Design Copilot
 * different from GitHub Copilot?" still names his project, and "What is GitHub
 * Copilot?" names none. This list is about the world, not the portfolio, which
 * is why it is the one list here that is not derived.
 */
const OTHER_COMPANIES_COPILOTS =
  /\b(?:github|microsoft|ms|m365|microsoft\s+365|office(?:\s+365)?|windows|bing|edge|azure|dynamics(?:\s+365)?|security|power\s+(?:apps|automate|bi))\s+copilot\b|\bcopilot\s+(?:studio|pro|chat)\b|\bcopilot\+?\s*pcs?\b/gi;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A name as a phrase: any run of spaces or hyphens between its words. */
function namePattern(name: string): RegExp {
  const words = name.trim().split(/\s+/).map(escapeRegExp);
  return new RegExp(`\\b${words.join('[\\s-]+')}\\b`, 'i');
}

const PROJECT_NAMES: readonly { id: string; pattern: RegExp }[] = CATALOG_PROJECTS.flatMap((project) =>
  [project.title, ...(project.aliases ?? [])].map((name) => ({ id: project.id, pattern: namePattern(name) })),
);

/** Strips other companies' Copilots, so what remains can only name a portfolio project. */
export function withoutOtherCopilots(question: string): string {
  return question.replace(OTHER_COMPANIES_COPILOTS, ' ');
}

/** True when the question names another company's Copilot (GitHub, Microsoft...). */
export function namesOtherCopilot(question: string): boolean {
  return withoutOtherCopilots(question) !== question;
}

/** The ids of the portfolio projects a question names, by title or alias. */
export function mentionedProjects(question: string): string[] {
  const q = withoutOtherCopilots(question);
  const ids = new Set<string>();
  for (const { id, pattern } of PROJECT_NAMES) if (pattern.test(q)) ids.add(id);
  return [...ids];
}

// ─── Vocabulary ───────────────────────────────────────────────────────────────

/** A technology a portfolio project lists, as a visitor would name it. */
const TECHNOLOGY_TERMS: readonly RegExp[] = [
  ...new Set(
    CATALOG_PROJECTS.flatMap((p) => p.technologies ?? [])
      .flatMap((t) => t.split(/\s+and\s+|,|\(|\)/))
      .map((t) => t.trim())
      // A short name, not a description ("A curated knowledge base with...").
      .filter((t) => t && t.split(/\s+/).length <= 3),
  ),
].map(namePattern);

/**
 * True when the question names a technology one of the projects lists: "Why did
 * Michael use Qdrant?", "Is MichaeLLM on a Cloudflare Worker?". Derived from the
 * catalog's technologies, so a new project's stack is recognised with it.
 */
export function mentionsProjectTechnology(question: string): boolean {
  return TECHNOLOGY_TERMS.some((pattern) => pattern.test(question));
}

const STOPWORDS = new Set(
  ('about above after again also because been before being between both does doing during each from further have having here ' +
    'into itself just more most once only other over same should some such than that their them then there these they this ' +
    'those through under until very what when where which while whom with would your yours could might shall will them what ' +
    'like make made much many tell explain show give want need know find look help work works ' +
    // three letters count too ("RAG", "API"), except these
    'the and how why who are was can did his him its for you not but has had any all one out use get see way now new our her ' +
    'she too yet own off per via did does got let may say saw set try ask').split(' '),
);
const stem = (word: string) => word.toLowerCase().replace(/'s$/, '').replace(/s$/, '');
const contentWords = (text: string) =>
  (text.match(/[A-Za-z][A-Za-z0-9-]{2,}/g) ?? []).map(stem).filter((w) => w.length >= 3 && !STOPWORDS.has(w));

/** Each case study's words, from what the catalog says about it. */
const PROJECT_VOCABULARY: Record<string, Set<string>> = Object.fromEntries(
  CATALOG_PROJECTS.map((p) => [
    p.id,
    new Set(
      contentWords(
        [
          p.title,
          ...(p.aliases ?? []),
          p.homepage_description ?? '',
          ...(p.tags ?? []),
          p.summary ?? '',
          ...(p.skills ?? []),
          ...(p.technologies ?? []),
          ...p.sections.flatMap((s) => [s.title, s.summary ?? '']),
        ].join(' '),
      ),
    ),
  ]),
);

/**
 * True when a question asked on a case study's page is about that case study:
 * it shares a content word with what the catalog says about it. "How does the
 * UX score work?" on /copilot names no project and no "this", but "score" is
 * the product's own word. Used only to give such a question the full answer
 * budget; an off-topic question keeps its category.
 */
export function sharesProjectVocabulary(question: string, page: string | undefined): boolean {
  const vocabulary = page !== undefined ? PROJECT_VOCABULARY[page] : undefined;
  if (!vocabulary) return false;
  return contentWords(question).some((w) => vocabulary.has(w));
}
