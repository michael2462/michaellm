/**
 * Knowledge base integrity check. No model calls, no network, no dependencies
 * beyond the esbuild that ships with wrangler.
 *
 *   npm run check:kb
 *   npm run check:kb -- --portfolio "C:/path/to/New Portfolio"
 *
 * Catches the kinds of drift that have actually happened: a fact corrected in one
 * file and not in another, a renamed section, a stale status, a hardcoded URL, and
 * a project the portfolio lists that MichaeLLM does not know (Product Design
 * Copilot, listed 2026-12-20, was answered as "not in the portfolio" until
 * 2026-12-21). It cannot tell whether a fact is true. docs/knowledge-source-map.md lists what
 * still needs a human.
 */

import { build } from 'esbuild';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const worker = resolve(here, '..');
const root = resolve(worker, '..');
const argAt = process.argv.indexOf('--portfolio');
const portfolio = argAt > 0 ? process.argv[argAt + 1] : resolve(root, '..', '..', '..', 'New Portfolio');

const text = (...p) => readFileSync(join(...p), 'utf8').replace(/\r\n/g, '\n');
const json = (f) => JSON.parse(text(root, 'kb', f));

const kb = {
  about: json('about.json'),
  education: json('education.json'),
  experience: json('experience.json'),
  evidence: json('evidence.json'),
  projects: json('projects.json'),
  michaellm: json('michaellm.json'),
  faq: json('faq.json'),
  policies: json('policies.json'),
  onboarding_copy: json('onboarding-copy.json'),
  cv_text: text(root, 'kb', 'cv_text.md'),
  linkedin_summary: text(root, 'kb', 'linkedin_summary.md'),
};
// The portfolio's own statement of what it is made of, exported by the portfolio
// repository (npm run export:catalog). Kept out of `kb`: it is the reference the
// knowledge base is checked against, not more knowledge to scan.
const catalog = json('portfolio-catalog.json');
const src = {
  portfolio: text(worker, 'src', 'portfolio.ts'),
  loader: text(worker, 'src', 'kb-loader.ts'),
  ask: text(worker, 'src', 'ask.ts'),
  index: text(worker, 'src', 'index.ts'),
  onboarding: text(worker, 'src', 'onboarding.ts'),
  schema: text(worker, 'src', 'kb-schema.ts'),
};

// grounding.ts holds the pointer rules the Worker applies, so the FAQ is held to the same ones.
const bundle = await build({
  entryPoints: [join(worker, 'src', 'grounding.ts')],
  bundle: true, format: 'esm', platform: 'neutral', write: false,
});
const grounding = await import(`data:text/javascript;base64,${Buffer.from(bundle.outputFiles[0].text).toString('base64')}`);
const index = grounding.buildSourceIndex(kb);

const failures = [];
const report = (name, problems) => {
  console.log(`${problems.length ? 'FAIL' : ' ok '}  ${name}`);
  for (const p of problems) { console.log(`        ${p}`); failures.push(p); }
};
const same = (a, b) => JSON.stringify([...a].sort()) === JSON.stringify([...b].sort());

/** Every string in a value, with its path. */
function strings(value, path, out = []) {
  if (typeof value === 'string') out.push([path, value]);
  else if (Array.isArray(value)) value.forEach((v, i) => strings(v, `${path}[${i}]`, out));
  else if (value && typeof value === 'object') for (const [k, v] of Object.entries(value)) strings(v, `${path}.${k}`, out);
  return out;
}
const KB_FILES = Object.entries(kb).flatMap(([name, value]) => strings(value, name));

// The prompt without its writing rule, whose examples must contain the forbidden dash.
const prompt = src.loader.slice(src.loader.indexOf('export function buildSystemPrompt'));
const promptWithoutRule = prompt.replace(/WRITING RULE · HARD CONSTRAINT[\s\S]*?YOUR ROLE AND HARD LIMITS/, '');

// The Worker's legacy Guide (onboarding.ts) still scores these three. The portfolio
// runs its own Guide since 2026-12, which reads the portfolio's project profiles.
const GUIDE_IDS = ['innopark', 'tripair', 'stockvolution'];
// Every project the portfolio lists, from the catalog it exports. Never a hand-typed list.
const PUBLISHED = catalog.projects.map((x) => x.id);
const TITLE = Object.fromEntries(catalog.projects.map((x) => [x.id, x.title]));
const NAMES = Object.fromEntries(catalog.projects.map((x) => [x.id, [x.title, ...(x.aliases ?? [])]]));
const namesProject = (s, id) => NAMES[id].some((n) => new RegExp(`\\b${n.replace(/\s+/g, '[\\s-]+')}\\b`, 'i').test(s));

// ─── Published status ─────────────────────────────────────────────────────────
{
  const p = [];
  const listed = kb.about.portfolio.projects.map((x) => x.pageSlug);
  if (!same(listed, PUBLISHED)) p.push(`about.portfolio.projects lists ${listed}`);
  const mm = kb.michaellm.as_a_portfolio_project;
  if (mm.has_published_case_study_page !== true) p.push('michaellm: has_published_case_study_page is not true');
  if (mm.case_study_url !== 'https://michaelsheinberg.com/michaellm') p.push(`michaellm: case_study_url is ${mm.case_study_url}`);
  if (existsSync(portfolio)) {
    for (const slug of PUBLISHED) {
      if (!existsSync(join(portfolio, 'src', 'app', slug, 'page.tsx'))) p.push(`portfolio has no route for ${slug}`);
    }
  }
  report(`published status: the catalog's ${PUBLISHED.length} case studies, each with a route`, p);
}

// ─── Project ids ──────────────────────────────────────────────────────────────
{
  const p = [];
  const ids = kb.projects.projects.map((x) => x.id);
  for (const id of GUIDE_IDS) if (!ids.includes(id)) p.push(`projects.json lacks ${id}`);
  for (const id of ids) if (!PUBLISHED.includes(id)) p.push(`projects.json has ${id}, which the portfolio does not list`);
  for (const [file, body] of [['onboarding.ts', src.onboarding], ['kb-schema.ts', src.schema]]) {
    const list = body.match(/const PROJECT_IDS = \[([^\]]*)\]/)?.[1].match(/'[a-z]+'/g)?.map((s) => s.slice(1, -1)) ?? [];
    if (!same(list, GUIDE_IDS)) p.push(`${file} PROJECT_IDS is ${list}: Guide must stay on three projects`);
  }
  for (const project of kb.projects.projects) if (!project.status) p.push(`${project.id} has no status`);
  for (const [focus, byProject] of Object.entries(kb.policies.routing_rules_mvp.onboarding_section_map)) {
    for (const id of Object.keys(byProject)) if (!GUIDE_IDS.includes(id)) p.push(`section map "${focus}" names ${id}`);
  }
  report('project ids: projects.json describes listed projects; the legacy Guide keeps its three', p);
}

// ─── Section ids ──────────────────────────────────────────────────────────────
const SECTION_ID = /^[a-z]+\.[a-z0-9]+$/;
const kbSections = new Set([
  ...kb.projects.projects.flatMap((x) => x.sections.map((s) => s.sectionId)),
  ...kb.michaellm.as_a_portfolio_project.case_study_sections.map((s) => s.sectionId),
]);
{
  const p = [];
  // The Worker's allowlist is derived from the catalog (portfolio.ts), so the
  // catalog's sections ARE the allowlist. A hand-written copy must not come back.
  if (/const KNOWN_SECTIONS\b/.test(src.index) || !/from '\.\/portfolio'/.test(src.index)) p.push('index.ts defines its own KNOWN_SECTIONS: import it from portfolio.ts');
  const allowlisted = new Set(catalog.projects.flatMap((x) => x.sections.map((s) => s.sectionId)));
  if (!same(allowlisted, kbSections)) {
    const diff = [...allowlisted].filter((s) => !kbSections.has(s)).concat([...kbSections].filter((s) => !allowlisted.has(s)));
    p.push(`the catalog (the Worker's allowlist) and the knowledge base disagree on: ${diff}`);
  }
  const registryFile = join(portfolio, 'src', 'features', 'portfolio-context', 'registry.ts');
  if (existsSync(registryFile)) {
    const quoted = text(registryFile).match(new RegExp(`"(?:${PUBLISHED.join('|')})\\.[a-z0-9]+"`, 'g')) ?? [];
    const registry = new Set(quoted.map((s) => s.slice(1, -1)));
    const diff = [...registry].filter((s) => !kbSections.has(s)).concat([...kbSections].filter((s) => !registry.has(s)));
    if (diff.length) p.push(`portfolio registry and the knowledge base disagree on: ${diff}`);
  } else {
    console.log('      (portfolio registry not found, skipped: pass --portfolio)');
  }
  for (const id of kbSections) if (!SECTION_ID.test(id)) p.push(`bad section id ${id}`);
  report('section ids: knowledge base, Worker allowlist and portfolio registry agree', p);
}

// ─── Deep links ───────────────────────────────────────────────────────────────
{
  const p = [];
  const sections = [
    ...kb.projects.projects.flatMap((x) => x.sections.map((s) => [x.pageSlug, s])),
    ...kb.michaellm.as_a_portfolio_project.case_study_sections.map((s) => ['michaellm', s]),
  ];
  for (const [slug, s] of sections) {
    const expected = `https://michaelsheinberg.com/${slug}?section=${s.sectionId}`;
    if (s.section_url !== expected) p.push(`${s.sectionId} section_url is ${s.section_url}`);
    if (!s.sectionId.startsWith(`${slug}.`)) p.push(`${s.sectionId} is not prefixed with ${slug}`);
  }
  for (const [path, value] of [...KB_FILES, ['prompt', prompt]]) {
    for (const url of value.match(/https:\/\/(?:www\.)?michaelsheinberg\.com[^\s)\]"'`\\]*/g) ?? []) {
      const clean = url.replace(/[.,;:]+$/, '');
      const known = clean === 'https://michaelsheinberg.com' || index.sectionUrls.has(clean) || index.pageUrls.has(clean) || index.documentUrls.has(clean);
      if (!known) p.push(`${path}: unknown portfolio link ${clean}`);
    }
  }
  report('deep links: legacy format, and every portfolio URL resolves', p);
}

// ─── Internal references ──────────────────────────────────────────────────────
{
  const p = [];
  for (const entry of kb.faq.faq) {
    for (const ref of entry.source_pointers ?? []) {
      const resolved = grounding.resolveRef(index, ref.split('.')[0], ref);
      const exact = resolved === ref || (resolved === 'cv' && ref.startsWith('cv.'));
      if (!exact) p.push(`faq ${entry.id}: pointer ${ref} resolves to ${resolved}`);
    }
  }
  const ids = kb.faq.faq.map((e) => e.id);
  for (const id of ids.filter((x, i) => ids.indexOf(x) !== i)) p.push(`duplicate faq id ${id}`);
  for (const [focus, byProject] of Object.entries(kb.policies.routing_rules_mvp.onboarding_section_map)) {
    for (const id of Object.values(byProject)) if (!kbSections.has(id)) p.push(`section map "${focus}": ${id} does not exist`);
  }
  for (const entry of kb.faq.faq) if (!entry.source_pointers?.length) p.push(`faq ${entry.id}: no source pointers`);
  report('internal references: FAQ pointers and the Guide section map resolve', p);
}

// ─── Evidence documents ───────────────────────────────────────────────────────
{
  const p = [];
  const DOCUMENT_URL = /https?:\/\/[^\s)\]"'`\\]*(?:\.pdf|\/documents\/|(?:drive|docs)\.google\.com)[^\s)\]"'`\\]*/gi;
  const outsideRegistry = KB_FILES.filter(([path]) => !path.startsWith('evidence.'));
  for (const [path, value] of [...outsideRegistry, ['kb-loader.ts', src.loader], ['ask.ts', src.ask]]) {
    for (const url of value.match(DOCUMENT_URL) ?? []) p.push(`${path}: document URL outside evidence.json: ${url}`);
  }
  for (const [path, value] of [...KB_FILES, ['prompt', prompt]]) {
    for (const [, id] of value.matchAll(/\(evidence:([a-z0-9-]+)\)/g)) {
      if (!index.documents.has(id) && id !== 'its-id') p.push(`${path}: unknown evidence token ${id}`);
    }
  }
  for (const doc of kb.evidence.documents) {
    if (grounding.resolveRef(index, doc.supports.split('.')[0], doc.supports) !== doc.supports) p.push(`${doc.id}: supports ${doc.supports} does not resolve`);
    const onSite = doc.url.match(/^https:\/\/michaelsheinberg\.com\/(documents\/.+)$/)?.[1];
    if (onSite && existsSync(portfolio) && !existsSync(join(portfolio, 'public', onSite))) p.push(`${doc.id}: portfolio has no public/${onSite}`);
  }
  report('evidence: tokens resolve, and document URLs live only in the registry', p);
}

// ─── Contradictory status ─────────────────────────────────────────────────────
{
  const STALE = [
    [/not (?:yet )?published/i, 'says a case study is unpublished'],
    [/exactly three|three published/i, 'says there are three case studies'],
    [/no section-level deep links/i, 'denies MichaeLLM deep links'],
    [/\bcapstone\b/i, '"capstone" has no source'],
    [/freelancing as a product designer|currently freelancing|in-house product design role/i, 'stale career status'],
    [/two weeks, shipped|full loop solo|real B2B scope|fully redesigned/i, 'overstated project claim'],
    [/scroll anywhere|yields immediately|the moment they scroll|never moves you/i, 'stale Walkthrough behaviour'],
    [/at the same size|no colou?r of its own|AI-assisted route/i, 'stale MichaeLLM claim'],
    [/\d+ days of reserve/i, 'stale service-day count'],
    [/Startup Kidz/i, 'the program is spelled Startup Kid'],
    [/(?<!NEVER say it )ended because of (?:a )?reserve|due to reserve duty/, 'wrong reason for the Yuvital ending'],
    [/four (?:main )?(?:product )?contexts/i, 'the "four contexts" overview framing omits MichaeLLM'],
    [/\bthree (?:published )?case stud/i, 'says there are three case studies'],
    [/(?:tripair|innopark|stockvolution) (?:is|was) (?:a )?live\b/i, 'calls a concept project live'],
    [/only (?:live|built) (?:product|project)|only project in the Built|the only live product|currently the only Built/i, 'says MichaeLLM is the only Built or live project'],
    [/\b(?:the|all) four (?:published )?case stud|\bfour published case stud/i, 'says there are four case studies'],
  ];
  const p = [];
  for (const [path, value] of [...KB_FILES, ['prompt', promptWithoutRule]]) {
    for (const [pattern, why] of STALE) {
      const hit = value.match(pattern);
      if (hit && !/correction_note/.test(path)) p.push(`${path}: ${why} ("${hit[0]}")`);
    }
  }
  report('contradictory status: no retired claim has come back', p);
}

// ─── Inventory: every enumeration of the case studies names MichaeLLM ─────────
{
  const p = [];
  const GUIDE_SCOPED = /guide|recommend|onboarding|section_map|routing_rules|PROJECT_IDS|cta_defaults/i;
  const designed = catalog.projects.filter((x) => x.category === 'designed').map((x) => x.id);
  const built = catalog.projects.filter((x) => x.category === 'built').map((x) => x.id);
  const namesAllThree = (s) => designed.every((id) => namesProject(s, id));
  const scanned = [...KB_FILES.filter(([path]) => /^(about|faq|michaellm|experience|education)\b/.test(path)), ['prompt', promptWithoutRule]];
  for (const [path, value] of scanned) {
    if (GUIDE_SCOPED.test(path)) continue;
    // Each sentence or bullet that lists the three Guide projects must also name MichaeLLM,
    // unless it is explicitly about the Guide's set or about the concepts (what is not live).
    // A knowledge-base string is one unit; the prompt is read paragraph by paragraph.
    for (const raw of path === 'prompt' ? value.split(/\n{2,}/) : [value]) {
      const chunk = raw.replace(/^\s*WRONG:.*$/gm, ''); // a WRONG example is allowed to be wrong
      if (!namesAllThree(chunk)) continue;
      const missing = built.filter((id) => !namesProject(chunk, id));
      if (!missing.length) continue;
      if (GUIDE_SCOPED.test(chunk) || /other three|the three concepts|never launched|not live/i.test(chunk)) continue;
      p.push(`${path}: lists the Designed projects without ${missing.map((id) => TITLE[id])} ("${chunk.trim().slice(0, 70)}...")`);
    }
  }
  // The prompt's canonical overview example and AI block must carry the four links and the tool.
  const overview = prompt.match(/CANONICAL EXAMPLE \(use this structure[\s\S]*?(?=\n- [A-Z])/)?.[0] ?? '';
  for (const slug of PUBLISHED) {
    if (!overview.includes(`https://michaelsheinberg.com/${slug})`)) p.push(`prompt: the overview example does not link ${slug}`);
  }
  const ai = prompt.match(/AI CAPABILITY[\s\S]*?(?=\nANSWER COMPLETENESS)/)?.[0] ?? '';
  if (!ai) p.push('prompt: no AI CAPABILITY block');
  for (const need of ['Claude Code', 'Cloudflare Worker', 'OpenAI API', 'Stockvolution', ...built.map((id) => `https://michaelsheinberg.com/${id})`), 'NEVER imply he hand-wrote']) {
    if (!ai.includes(need)) p.push(`prompt: AI CAPABILITY block lacks "${need}"`);
  }
  const faqAi = kb.faq.faq.find((e) => e.id === 'which-project-demonstrates-ai');
  if (!faqAi || !/Claude Code/.test(faqAi.answer) || !faqAi.answer.includes('https://michaelsheinberg.com/michaellm)')) p.push('faq which-project-demonstrates-ai: must link MichaeLLM and name Claude Code');
  const faqKinds = kb.faq.faq.find((e) => e.id === 'what-kinds-of-products-michael-worked-on');
  for (const slug of PUBLISHED) {
    if (!faqKinds?.answer.includes(`https://michaelsheinberg.com/${slug})`)) p.push(`faq what-kinds-of-products-michael-worked-on: does not link ${slug}`);
  }
  report('inventory: no list of the case studies omits a Built project; AI evidence is structured', p);
}

// ─── Catalog integration: every project the portfolio lists is known to MichaeLLM ──
// The failure this exists for: a project listed on the homepage that Ask cannot
// talk about. Each catalog project must be described in the knowledge base with
// the portfolio's sections, recognised by name (title and every alias) by the same
// pre-classifier the Worker runs, and named in the prompt's authoritative lists.
{
  const p = [];
  const askBundle = await build({
    entryPoints: [join(worker, 'src', 'ask.ts')],
    bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent',
  });
  const ask = await import(`data:text/javascript;base64,${Buffer.from(askBundle.outputFiles[0].text).toString('base64')}`);
  const portfolioBundle = await build({
    entryPoints: [join(worker, 'src', 'portfolio.ts')],
    bundle: true, format: 'esm', platform: 'neutral', write: false, logLevel: 'silent',
  });
  const derived = await import(`data:text/javascript;base64,${Buffer.from(portfolioBundle.outputFiles[0].text).toString('base64')}`);

  const block = (start, end) => {
    const from = prompt.indexOf(start);
    const to = from < 0 ? -1 : prompt.indexOf(end, from + start.length);
    return from < 0 || to < 0 ? '' : prompt.slice(from, to);
  };
  const lists = {
    'the AUTHORITATIVE LIST': block('PUBLIC PORTFOLIO CASE STUDIES · AUTHORITATIVE LIST', 'DESIGNED AND BUILT'),
    'CORRECT PROJECT DESCRIPTIONS': block('CRITICAL · CORRECT PROJECT DESCRIPTIONS', 'STATUS RULE'),
    'TIER 4': block('TIER 4 · PUBLIC CASE STUDIES', 'DO NOT default to Tripair'),
    'NDA SCOPE': block('NDA SCOPE · CRITICAL', '- Military'),
    'LINKS': block('LINKS · HOW TO SEND A VISITOR SOMEWHERE', 'SCOPE OF THIS RULE'),
  };
  for (const [name, body] of Object.entries(lists)) if (!body) p.push(`prompt: no ${name} block`);
  const categoryLines = block('DESIGNED AND BUILT', 'A category names');
  const liveBlock = block('WHAT IS LIVE AND WHAT IS NOT', 'LINKS');

  for (const project of catalog.projects) {
    const { id, title } = project;
    const entry = id === 'michaellm'
      ? { title: 'MichaeLLM', sections: kb.michaellm.as_a_portfolio_project.case_study_sections }
      : kb.projects.projects.find((x) => x.id === id);
    if (!entry) { p.push(`${title}: listed by the portfolio, missing from the knowledge base`); continue; }
    if (entry.title !== title) p.push(`${id}: knowledge base calls it "${entry.title}", the portfolio "${title}"`);
    const have = entry.sections.map((s) => s.sectionId);
    const want = project.sections.map((s) => s.sectionId);
    if (!same(have, want)) p.push(`${title}: knowledge base sections ${have} differ from the portfolio's ${want}`);

    if (ask.preclassifyQuestion(`What is ${title}?`) !== 'relevant') p.push(`${title}: "What is ${title}?" is not classified relevant`);
    for (const name of NAMES[id]) {
      if (!derived.mentionedProjects(`Tell me about ${name}`).includes(id)) p.push(`${title}: the name "${name}" is not recognised`);
    }
    if (!derived.KNOWN_SECTIONS[id] || !derived.PAGE_META[id]) p.push(`${title}: no page context in portfolio.ts`);

    for (const [name, body] of Object.entries(lists)) if (body && !body.includes(title)) p.push(`prompt: ${name} does not name ${title}`);
    if (!lists.LINKS.includes(`(${project.case_study_url})`)) p.push(`prompt: LINKS does not link ${title}`);
    const line = categoryLines.split('\n').find((l) => l.trim().startsWith(project.category === 'built' ? 'Built:' : 'Designed:')) ?? '';
    const lineWithNext = categoryLines.slice(categoryLines.indexOf(line), categoryLines.indexOf(line) + line.length + 200);
    if (!line || !lineWithNext.includes(title)) p.push(`prompt: the ${project.category} line does not name ${title}`);
    if (project.live_product) {
      if (!liveBlock.includes(title)) p.push(`prompt: WHAT IS LIVE does not name ${title}`);
      if (!kb.about.portfolio.what_is_live.includes(title)) p.push(`about.portfolio.what_is_live does not name ${title}`);
    }
  }
  // Other companies' Copilots are never Michael's project.
  for (const q of ['What is GitHub Copilot?', 'Does Microsoft Copilot use RAG?']) {
    if (derived.mentionedProjects(q).length) p.push(`"${q}" is read as naming a portfolio project`);
  }
  if (!derived.mentionedProjects('How is Design Copilot different from GitHub Copilot?').includes('copilot')) {
    p.push('"Design Copilot" beside "GitHub Copilot" is no longer recognised');
  }
  report('catalog integration: every listed project is in the knowledge base, recognised and in the prompt', p);
}

// ─── Contact details ──────────────────────────────────────────────────────────
{
  const p = [];
  const { linkedin_url: linkedin, email, phone } = kb.about.contact;
  const scanned = [...KB_FILES, ['kb-loader.ts', src.loader], ['ask.ts', src.ask]];
  for (const [path, value] of scanned) {
    for (const url of value.match(/https:\/\/(?:www\.)?linkedin\.com\/in\/[^\s)\]"'`]*/g) ?? []) {
      if (url !== linkedin) p.push(`${path}: LinkedIn URL ${url}`);
    }
    for (const mail of value.match(/mailto:[^\s)\]"'`$]+/g) ?? []) {
      if (mail !== `mailto:${email}`) p.push(`${path}: ${mail}`);
    }
    for (const number of value.match(/\+972\d{6,}/g) ?? []) if (number !== phone) p.push(`${path}: phone ${number}`);
  }
  if (/linkedin\.com|\+972|mailto:[^$]/.test(src.ask)) p.push('ask.ts hardcodes a contact detail: read it from the knowledge base');
  const cta = kb.policies.cta_defaults;
  if (cta.linkedin_url !== linkedin || cta.email_url !== `mailto:${email}` || cta.phone !== phone) p.push('policies.cta_defaults differs from about.contact');
  report('contact URLs: one canonical value everywhere', p);
}

// ─── Canonical facts stated in more than one file ─────────────────────────────
{
  const p = [];
  const years = (s) => (s.match(/\b20\d\d\b/g) ?? []).join('-');
  for (const entry of kb.experience.experience.filter((e) => e.end ?? e.timeframe?.end)) {
    const heading = kb.cv_text.split('\n').find((line) => line.startsWith('###') && line.includes(entry.company.split(' (')[0]));
    if (!heading) p.push(`cv_text.md has no heading for ${entry.company}`);
    else if (years(heading) !== years(entry.timeframe.display)) p.push(`${entry.company}: dates differ between experience.json and cv_text.md`);
  }
  for (const entry of kb.education.education) {
    const line = kb.cv_text.split('\n').find((l) => l.startsWith('###') && l.includes(entry.title));
    if (!line) p.push(`cv_text.md has no heading for ${entry.title}`);
    else if (years(line) !== years(entry.dates)) p.push(`${entry.title}: dates differ between education.json and cv_text.md`);
  }
  for (const [path, value] of strings(kb.faq, 'faq')) {
    if (/Yuvital/.test(value) && /\b20\d\d to 20\d\d\b/.test(value) && !value.includes(kb.experience.experience[0].timeframe.display)) {
      p.push(`${path}: Yuvital dates differ from experience.json`);
    }
    if (/\b(?:two|three|four|five|several|many)\s+years\b/i.test(value) && !/not|does not/i.test(value)) p.push(`${path}: claims years of experience`);
  }
  report('canonical facts: dates agree across experience, education, CV and FAQ', p);
}

// ─── Generator ────────────────────────────────────────────────────────────────
{
  const p = [];
  try {
    execFileSync(process.execPath, [join(here, 'generate-kb.js'), '--check'], { stdio: 'pipe' });
  } catch {
    p.push('src/generated-kb.ts does not match /kb: run npm run generate');
  }
  report('generator: src/generated-kb.ts matches /kb', p);
}

// ─── Writing rule ─────────────────────────────────────────────────────────────
{
  const p = [];
  const LONG_DASH = /[\u2012-\u2015]/;
  for (const [path, value] of [...KB_FILES, ['prompt', promptWithoutRule]]) {
    if (LONG_DASH.test(value)) p.push(`${path}: long dash in "${value.match(/.{0,30}[\u2012-\u2015].{0,30}/)?.[0]}"`);
  }
  report('writing rule: no long dash in knowledge or prompt copy', p);
}

console.log(`\nprompt source: ${Math.round(prompt.length / 1000)}k chars. knowledge base: ${Math.round(JSON.stringify(kb).length / 1000)}k chars.`);
if (failures.length) {
  console.log(`\n${failures.length} problem(s).`);
  process.exit(1);
}
console.log('\nAll checks passed.');
