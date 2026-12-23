/**
 * What the Worker does with the model's citations and links before they leave.
 *
 * The model is asked to cite knowledge base paths and to use the section URLs it
 * was given. It usually does, in several spellings, and now and then it invents
 * one. Nothing downstream can tell the difference, so this layer does:
 *
 *   1. Builds an index of every real path in the knowledge base at cold start.
 *   2. Repairs a pointer to the nearest real path, or drops it. It never makes one up.
 *   3. Drops a pointer whose text shares nothing with the answer, because a real
 *      path that says something else is not evidence for that answer.
 *   4. Repairs portfolio links, and turns a bare URL into the markdown link the
 *      frontend can render.
 *   5. Reconciles the model's evidence_status with what survived.
 *   6. Turns evidence tokens into real document links, or removes them.
 *
 * The support check in step 3 is lexical, so it catches an unrelated citation
 * and nothing subtler. It does not prove a claim is true. The evaluation suite
 * is what tests that.
 *
 * Takes the knowledge base as an argument and imports nothing at runtime, so
 * scripts/check-kb.mjs can hold the FAQ's source pointers to the same rules.
 */

import type { EvidenceStatus, SourcePointer } from './types';

export interface GroundingKB {
  about: unknown;
  education: unknown;
  experience: unknown;
  projects: unknown;
  michaellm: unknown;
  faq: unknown;
  evidence: unknown;
  cv_text: string;
  linkedin_summary: string;
}

/** A document a visitor can open. See kb/evidence.json. */
export interface EvidenceDocument {
  id: string;
  topic: string;
  url: string;
  mention: string;
  link_label: string;
  /** Phrases the document does not cover. No link in a sentence that contains one. */
  not_for?: string[];
}

export interface SourceIndex {
  /** Canonical path to the text at and below that path. */
  nodes: Map<string, string>;
  /** Section id ("tripair.research") to its canonical path. */
  sections: Map<string, string>;
  /** Section URL to the title the page gives it. */
  sectionUrls: Map<string, string>;
  /** Case study page URLs. */
  pageUrls: Set<string>;
  /** Case study title to its page URL, for linking a bare mention. */
  pageNames: Map<string, string>;
  documents: Map<string, EvidenceDocument>;
  documentUrls: Map<string, EvidenceDocument>;
}

const SITE = 'https://michaelsheinberg.com';

// ─── Index ────────────────────────────────────────────────────────────────────

function collect(nodes: Map<string, string>, path: string, value: unknown): string {
  let text: string;
  if (typeof value === 'string') {
    text = value;
  } else if (Array.isArray(value)) {
    text = value
      .map((item) => {
        const key = item && typeof item === 'object' ? (item as any).sectionId ?? (item as any).id : undefined;
        return typeof key === 'string' ? collect(nodes, `${path}.${key}`, item) : collect(nodes, `${path}.#`, item);
      })
      .join(' ');
  } else if (value && typeof value === 'object') {
    text = Object.entries(value)
      .map(([key, child]) => collect(nodes, `${path}.${key}`, child))
      .join(' ');
  } else {
    text = value === undefined || value === null ? '' : String(value);
  }
  if (!path.includes('#')) nodes.set(path, text);
  return text;
}

export function buildSourceIndex(kb: GroundingKB): SourceIndex {
  const nodes = new Map<string, string>();
  const sections = new Map<string, string>();
  const sectionUrls = new Map<string, string>();
  const pageUrls = new Set<string>();
  const pageNames = new Map<string, string>();

  collect(nodes, 'about', kb.about);
  collect(nodes, 'education', kb.education);
  for (const entry of (kb.education as { education: { id: string }[] }).education) collect(nodes, `education.${entry.id}`, entry);
  collect(nodes, 'michaellm', kb.michaellm);
  nodes.set('cv', kb.cv_text);
  nodes.set('linkedin_summary', kb.linkedin_summary);

  // These three are lists in the files, but a pointer names the entry, not the
  // list: `experience.yuvital`, `projects.tripair`, `faq.<id>`.
  const { experience, ...framing } = kb.experience as { experience: unknown[] };
  collect(nodes, 'experience', framing);
  for (const entry of experience as { id: string }[]) collect(nodes, `experience.${entry.id}`, entry);
  nodes.set('experience', [...nodes.keys()].filter((k) => k.startsWith('experience.')).map((k) => nodes.get(k)).join(' '));

  for (const entry of (kb.faq as { faq: { id: string }[] }).faq) collect(nodes, `faq.${entry.id}`, entry);

  const addSection = (path: string, section: any) => {
    sections.set(section.sectionId, path);
    sectionUrls.set(section.section_url, section.visible_titles?.[0] ?? section.sectionId);
  };

  for (const project of (kb.projects as { projects: any[] }).projects) {
    const root = `projects.${project.id}`;
    collect(nodes, root, project);
    pageUrls.add(project.url);
    pageNames.set(project.title, project.url);
    for (const section of project.sections) addSection(`${root}.sections.${section.sectionId}`, section);
  }

  const mm = (kb.michaellm as any).as_a_portfolio_project;
  pageUrls.add(mm.case_study_url);
  pageNames.set('MichaeLLM', mm.case_study_url);
  for (const section of mm.case_study_sections) {
    addSection(`michaellm.as_a_portfolio_project.case_study_sections.${section.sectionId}`, section);
  }

  const documents = new Map<string, EvidenceDocument>();
  const documentUrls = new Map<string, EvidenceDocument>();
  for (const doc of (kb.evidence as { documents: EvidenceDocument[] }).documents) {
    documents.set(doc.id, doc);
    documentUrls.set(doc.url, doc);
  }

  return { nodes, sections, sectionUrls, pageUrls, pageNames, documents, documentUrls };
}

// ─── Source pointers ──────────────────────────────────────────────────────────

const ROOT_FOR_SOURCE: Record<string, string> = {
  about: 'about',
  cv: 'cv',
  linkedin: 'linkedin_summary',
  project: 'projects',
  experience: 'experience',
  faq: 'faq',
  education: 'education',
  michaellm: 'michaellm',
};

const SOURCE_FOR_ROOT: Record<string, SourcePointer['source']> = {
  about: 'about',
  cv: 'cv',
  linkedin_summary: 'linkedin',
  projects: 'project',
  experience: 'experience',
  faq: 'faq',
  education: 'education',
  michaellm: 'michaellm',
};

/** The nearest real path for a reference, or null. Never leaves its own root. */
export function resolveRef(index: SourceIndex, source: string, ref: string): string | null {
  let path = ref.trim().replace(/[:/]/g, '.').replace(/\.+$/, '');
  if (!path) path = ROOT_FOR_SOURCE[source] ?? '';
  path = path.replace(/^project\./, 'projects.').replace(/^linkedin(?=$|\.)/, 'linkedin_summary');

  const root = path.split('.')[0];
  if (!(root in SOURCE_FOR_ROOT) || index.sections.has(path)) {
    const known = ROOT_FOR_SOURCE[source];
    if (!known) return null;
    if (!index.sections.has(path)) path = `${known}.${path}`;
  }

  // A section id written in any of its shorter forms.
  const bare = path.match(/([a-z0-9]+\.[a-z0-9]+)$/i)?.[1];
  if (bare && index.sections.has(bare)) return index.sections.get(bare)!;

  while (path) {
    if (index.nodes.has(path)) {
      // `about` alone cites a whole file, which supports anything. Only the two
      // single-text sources are valid at the root.
      if (path.includes('.') || path === 'cv' || path === 'linkedin_summary') return path;
      return null;
    }
    const cut = path.lastIndexOf('.');
    path = cut < 0 ? '' : path.slice(0, cut);
  }
  return null;
}

const STOPWORDS = new Set(
  ('about above after again also been before being between both could does doing during each from have having here ' +
    'into just like made make many more most much must only other over same should some such than that their them ' +
    'then there these they this those through under very were what when where which while will with would your ' +
    'michael michaels').split(' '),
);

function contentWords(text: string): Set<string> {
  const words = new Set<string>();
  for (const raw of text.toLowerCase().match(/[a-z0-9][a-z0-9-]{3,}/g) ?? []) {
    if (!STOPWORDS.has(raw)) words.add(raw.replace(/s$/, ''));
  }
  return words;
}

/** Whether the cited text shares enough vocabulary with the answer to be about it. */
export function supportsAnswer(nodeText: string, answer: string): boolean {
  const cited = contentWords(nodeText);
  const said = contentWords(answer.replace(/\]\([^)]*\)/g, ']'));
  let shared = 0;
  for (const word of said) if (cited.has(word)) shared++;
  return said.size > 0 && shared >= Math.min(2, said.size);
}

export interface PointerReview {
  pointers: SourcePointer[];
  dropped: number;
}

export function reviewPointers(raw: unknown, answer: string, index: SourceIndex): PointerReview {
  const seen = new Set<string>();
  const pointers: SourcePointer[] = [];
  let dropped = 0;

  for (const entry of Array.isArray(raw) ? raw : []) {
    const source = typeof entry?.source === 'string' ? entry.source : '';
    const ref = typeof entry?.ref === 'string' ? entry.ref : '';
    const path = ref || source ? resolveRef(index, source, ref) : null;
    if (!path || !supportsAnswer(index.nodes.get(path) ?? '', answer)) {
      dropped++;
      continue;
    }
    if (seen.has(path)) continue;
    seen.add(path);
    if (pointers.length < 4) pointers.push({ source: SOURCE_FOR_ROOT[path.split('.')[0]], ref: path });
  }
  return { pointers, dropped };
}

// ─── Links ────────────────────────────────────────────────────────────────────

const SITE_URL = /https:\/\/(?:www\.)?michaelsheinberg\.com[^\s)\]"'<>]*/g;

function repairUrl(url: string, index: SourceIndex): string {
  const clean = url.replace(/^https:\/\/www\./, 'https://');
  if (index.sectionUrls.has(clean) || index.pageUrls.has(clean) || index.documentUrls.has(clean)) return clean;
  const page = clean.split('?')[0].replace(/\/+$/, '');
  return index.pageUrls.has(page) ? page : SITE;
}

/**
 * Sends every portfolio link to a real destination and makes each one a markdown
 * link. A section the portfolio does not have falls back to its page, and the
 * frontend renders only markdown links, so a bare URL would reach a visitor as text.
 */
export function reviewLinks(answer: string, index: SourceIndex): { answer: string; repaired: number } {
  let repaired = 0;
  const reviewed = answer.replace(SITE_URL, (match, offset: number, whole: string) => {
    const trailing = match.match(/[.,;:!?]+$/)?.[0] ?? '';
    const url = match.slice(0, match.length - trailing.length);
    const fixed = repairUrl(url, index);
    if (fixed !== url) repaired++;
    if (whole.slice(Math.max(0, offset - 2), offset) === '](') return fixed + trailing;
    if (whole[offset - 1] === '[') return fixed + trailing; // [https://...](https://...)
    repaired++;
    const label = index.sectionUrls.get(fixed) ?? fixed.replace(/^https:\/\//, '');
    return `[${label}](${fixed})${trailing}`;
  });
  return { answer: reviewed, repaired };
}

/**
 * Links the first bare mention of each public case study to its page, when the
 * answer does not already link that page anywhere. The prompt asks the model to
 * do this; this makes it true whether or not the model complied, for every
 * client of the Worker. Text inside an existing markdown link is never touched,
 * and a possessive ("Tripair's") keeps its suffix outside the link.
 */
export function linkProjectMentions(answer: string, index: SourceIndex): { answer: string; linked: number } {
  let linked = 0;
  let out = answer;
  for (const [name, url] of index.pageNames) {
    if (out.includes(`(${url})`) || out.includes(`(${url}?`)) continue;
    const masked = out.replace(/\[[^\]]*\]\([^)]*\)/g, (m) => ' '.repeat(m.length));
    const hit = new RegExp(`(?<![\\w/]|\\w\\.)${name}(?![\\w/]|\\.\\w)`, 'i').exec(masked);
    if (!hit) continue;
    const end = hit.index + hit[0].length;
    out = `${out.slice(0, hit.index)}[${out.slice(hit.index, end)}](${url})${out.slice(end)}`;
    linked++;
  }
  return { answer: out, linked };
}

// ─── Evidence documents ───────────────────────────────────────────────────────
// The model is never given a document URL. It writes [label](evidence:<id>) and
// this step supplies the URL, so a certificate link cannot be invented. It runs
// before reviewLinks, which would send an unknown portfolio path to the homepage.

const MARKDOWN_LINK = /\[([^\]]*)\]\(\s*([^()\s]+)\s*\)/g;
const BARE_TARGET = /(?<!\]\()(?:evidence:[a-z0-9-]+|https?:\/\/[^\s)\]"'<>]+)/gi;
const TOKEN = /^evidence:(.+)$/i;
const DOCUMENT_URL = /\.pdf(?:[?#]|$)|\/documents\/|(?:drive|docs)\.google\.com/i;

function sentenceAt(text: string, offset: number): string {
  const start = Math.max(text.lastIndexOf('. ', offset), text.lastIndexOf('\n', offset)) + 1;
  const stops = [text.indexOf('. ', offset), text.indexOf('\n', offset)].filter((i) => i >= 0);
  return text.slice(start, stops.length ? Math.min(...stops) : text.length).toLowerCase();
}

export function reviewEvidence(
  answer: string,
  topics: ReadonlySet<string>,
  index: SourceIndex,
  question = '',
): { answer: string; linked: number; unlinked: number } {
  const linked = new Set<string>();
  let unlinked = 0;
  const asked = question.toLowerCase();

  const documentFor = (target: string) => {
    const id = target.match(TOKEN)?.[1];
    return id ? index.documents.get(id) : index.documentUrls.get(target);
  };
  // A document is withheld when the sentence that would carry it, or the question
  // itself, is about something the document does not cover ("Complex Systems" for
  // the UX/UI diploma): the HackerU name alone must not attract its certificate.
  const covers = (doc: EvidenceDocument, text: string, offset: number) =>
    !doc.not_for?.some((phrase) => {
      const p = phrase.toLowerCase();
      return sentenceAt(text, offset).includes(p) || asked.includes(p);
    });
  const admits = (doc: EvidenceDocument, text: string, offset: number) =>
    topics.has(doc.topic) && !linked.has(doc.id) && covers(doc, text, offset);

  // A token or a document link: resolved once, or reduced to its label. Any other link is not ours.
  let reviewed = answer.replace(MARKDOWN_LINK, (match, label: string, target: string, offset: number, whole: string) => {
    if (!TOKEN.test(target) && !DOCUMENT_URL.test(target)) return match;
    const doc = documentFor(target);
    const text = /^(?:evidence:|https?:)/i.test(label.trim()) ? doc?.link_label ?? '' : label;
    if (!doc || !admits(doc, whole, offset)) {
      unlinked++;
      return text;
    }
    linked.add(doc.id);
    return `[${text}](${doc.url})`;
  });

  reviewed = reviewed.replace(BARE_TARGET, (match, offset: number, whole: string) => {
    const trailing = match.match(/[.,;:!?]+$/)?.[0] ?? '';
    const target = match.slice(0, match.length - trailing.length);
    if (!TOKEN.test(target) && !DOCUMENT_URL.test(target)) return match;
    const doc = documentFor(target);
    if (!doc || !admits(doc, whole, offset)) {
      unlinked++;
      return doc ? doc.link_label + trailing : trailing;
    }
    linked.add(doc.id);
    return `[${doc.link_label}](${doc.url})${trailing}`;
  });

  // The model named the document without linking it: link its first fitting mention.
  for (const doc of index.documents.values()) {
    if (!topics.has(doc.topic) || linked.has(doc.id)) continue;
    const masked = reviewed.replace(MARKDOWN_LINK, (match) => ' '.repeat(match.length));
    const mention = new RegExp(`\\b${doc.mention.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'gi');
    for (const hit of masked.matchAll(mention)) {
      if (!covers(doc, masked, hit.index)) continue;
      const end = hit.index + hit[0].length;
      reviewed = `${reviewed.slice(0, hit.index)}[${hit[0]}](${doc.url})${reviewed.slice(end)}`;
      linked.add(doc.id);
      break;
    }
  }

  return { answer: reviewed, linked: linked.size, unlinked };
}

// ─── Evidence status ──────────────────────────────────────────────────────────

/**
 * The model's own read, with one correction: an answer cannot claim to be
 * grounded with nothing left to point at. `insufficient_evidence` stands
 * regardless, because an honest "I don't have that" cites nothing.
 */
export function reconcileEvidence(claimed: unknown, pointers: SourcePointer[]): EvidenceStatus {
  if (claimed === 'insufficient_evidence') return 'insufficient_evidence';
  if (claimed === 'grounded' && pointers.length > 0) return 'grounded';
  return 'inferred';
}
