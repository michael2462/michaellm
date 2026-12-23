/**
 * Citation and link review, against the real knowledge base.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './helpers.mjs';

const { buildSourceIndex, resolveRef, reviewPointers, reviewLinks, reviewEvidence, reconcileEvidence, supportsAnswer } = await load('grounding.ts');
const { generatedKB: kb } = await load('generated-kb.ts');
const index = buildSourceIndex(kb);

const YUVITAL = 'He designed the wellness app at Yuvital, working on the mobile product and its experiences.';

test('every spelling the model was seen using resolves to a real path', () => {
  const seen = [
    ['about', 'profile.bio_short', 'about.profile.bio_short'],
    ['about', 'about.current_focus.career_direction', 'about.current_focus.career_direction'],
    ['about', 'current_focus', 'about.current_focus'],
    ['experience', 'yuvital', 'experience.yuvital'],
    ['faq', 'michaels-strengths-and-weaknesses', 'faq.michaels-strengths-and-weaknesses'],
    ['education', 'education.programming_knowledge', 'education.programming_knowledge'],
  ];
  for (const [source, ref, expected] of seen) assert.equal(resolveRef(index, source, ref), expected, ref);
});

test('a section id resolves from any of its forms', () => {
  const canonical = 'projects.tripair.sections.tripair.research';
  assert.equal(resolveRef(index, 'project', 'tripair.research'), canonical);
  assert.equal(resolveRef(index, 'project', 'project.tripair.sections.tripair.research'), canonical);
  assert.equal(resolveRef(index, 'project', 'projects:tripair:tripair.research'), canonical);
  assert.equal(resolveRef(index, 'michaellm', 'michaellm.continuity'), 'michaellm.as_a_portfolio_project.case_study_sections.michaellm.continuity');
});

test('a deeper path that does not exist trims to its nearest real parent', () => {
  assert.equal(resolveRef(index, 'cv', 'cv.about'), 'cv');
  assert.equal(resolveRef(index, 'about', 'about.current_focus.no_such_field'), 'about.current_focus');
});

test('invented or file-level references are refused', () => {
  assert.equal(resolveRef(index, 'about', 'about'), null, 'a whole file supports anything');
  assert.equal(resolveRef(index, 'invented', 'not.a.thing'), null);
  assert.equal(resolveRef(index, 'about', ''), null);
  assert.equal(resolveRef(index, 'experience', 'experience.acme_corp'), null);
});

test('reviewPointers keeps support, drops invention and unrelated citations', () => {
  const { pointers, dropped } = reviewPointers([
    { source: 'experience', ref: 'yuvital' },
    { source: 'experience', ref: 'experience.acme_corp' },
    { source: 'education', ref: 'education.programming_knowledge.sql' },
  ], YUVITAL, index);
  assert.deepEqual(pointers, [{ source: 'experience', ref: 'experience.yuvital' }]);
  assert.equal(dropped, 2);
});

test('reviewPointers tolerates malformed input and caps at four', () => {
  assert.deepEqual(reviewPointers(undefined, YUVITAL, index), { pointers: [], dropped: 0 });
  assert.deepEqual(reviewPointers([null, 7, {}], YUVITAL, index).pointers, []);
  const many = Array.from({ length: 8 }, () => ({ source: 'experience', ref: 'yuvital' }));
  assert.equal(reviewPointers(many, YUVITAL, index).pointers.length, 1, 'duplicates collapse');
  const distinct = [...index.nodes.keys()].filter((k) => k.startsWith('experience.yuvital.')).map((ref) => ({ source: 'experience', ref }));
  assert.ok(reviewPointers(distinct, 'wellness app mobile product designer yuvital company design experience work role', index).pointers.length <= 4);
});

test('the support check compares content, and ignores link targets', () => {
  assert.equal(supportsAnswer('Designed a wellness mobile app', 'The wellness mobile work'), true);
  assert.equal(supportsAnswer('Designed a wellness mobile app', 'He studied music production'), false);
  assert.equal(supportsAnswer('tripair research', 'See [this](https://michaelsheinberg.com/tripair?section=tripair.research) now'), false);
});

test('every MichaeLLM section destination is kept exactly as a link', () => {
  const sections = kb.michaellm.as_a_portfolio_project.case_study_sections;
  assert.equal(sections.length, 8);
  for (const { section_url: url } of sections) {
    const { answer, repaired } = reviewLinks(`Read [the section](${url}).`, index);
    assert.equal(answer, `Read [the section](${url}).`);
    assert.equal(repaired, 0);
  }
});

test('every case study section URL round-trips', () => {
  for (const url of index.sectionUrls.keys()) {
    assert.equal(reviewLinks(`[a](${url})`, index).answer, `[a](${url})`);
  }
  // One per section of every case study in the portfolio catalog, and one page each.
  const catalog = kb.catalog.projects;
  assert.equal(index.sectionUrls.size, catalog.reduce((n, p) => n + p.sections.length, 0));
  assert.equal(index.pageUrls.size, catalog.length);
});

test('an invented section falls back to its page, an unknown page to the site', () => {
  assert.equal(reviewLinks('[a](https://michaelsheinberg.com/tripair?section=tripair.made_up)', index).answer, '[a](https://michaelsheinberg.com/tripair)');
  assert.equal(reviewLinks('[a](https://michaelsheinberg.com/blog)', index).answer, '[a](https://michaelsheinberg.com)');
  assert.equal(reviewLinks('[a](https://www.michaelsheinberg.com/michaellm)', index).answer, '[a](https://michaelsheinberg.com/michaellm)');
});

test('a bare URL becomes a link the frontend can render, keeping its punctuation', () => {
  const url = 'https://michaelsheinberg.com/michaellm?section=michaellm.continuity';
  const { answer, repaired } = reviewLinks(`See ${url}.`, index);
  assert.match(answer, /^See \[[^\]]+\]\(https:\/\/michaelsheinberg\.com\/michaellm\?section=michaellm\.continuity\)\.$/);
  assert.equal(repaired, 1);
});

test('links to other sites are left alone', () => {
  const answer = 'See [LinkedIn](https://www.linkedin.com/in/michael-sheinberg-uxui-designer/).';
  assert.equal(reviewLinks(answer, index).answer, answer);
});

// ─── Evidence documents ───────────────────────────────────────────────────────

const doc = (id) => index.documents.get(id);
const HACKERU = doc('hackeru-uxui-certificate');
const ANALIZA = doc('analiza-ai-certificate');
const LETTER = doc('yuvital-recommendation');
const EDUCATION = new Set(['education']);
const PROOF = new Set(['recommendation']);
const NONE = new Set();

test('a token on a matching question becomes the real link', () => {
  const { answer, linked } = reviewEvidence(`See [${ANALIZA.link_label}](evidence:${ANALIZA.id}).`, EDUCATION, index);
  assert.equal(answer, `See [${ANALIZA.link_label}](${ANALIZA.url}).`);
  assert.equal(linked, 1);
});

test('a token on a question of another topic keeps only its label', () => {
  const { answer, unlinked } = reviewEvidence(`He studied at [Analiza College](evidence:${ANALIZA.id}).`, NONE, index);
  assert.equal(answer, 'He studied at Analiza College.');
  assert.equal(unlinked, 1);
});

test('an unknown id keeps its label and links nothing', () => {
  assert.equal(reviewEvidence('[the diploma](evidence:made-up)', EDUCATION, index).answer, 'the diploma');
});

test('a document is linked once, on its first mention', () => {
  const { answer } = reviewEvidence(`[one](evidence:${LETTER.id}) and [two](evidence:${LETTER.id})`, PROOF, index);
  assert.equal(answer, `[one](${LETTER.url}) and two`);
});

test('a document link outside the registry is unlinked, in every spelling', () => {
  for (const url of [
    'https://michaelsheinberg.com/documents/certificates/fake.pdf',
    'https://drive.google.com/file/d/INVENTED/view',
    'https://example.com/diploma.pdf',
  ]) {
    assert.equal(reviewEvidence(`See [the certificate](${url}).`, EDUCATION, index).answer, 'See the certificate.', url);
    assert.doesNotMatch(reviewEvidence(`See ${url} for it.`, EDUCATION, index).answer, /https?:/, url);
  }
});

test('a raw registry URL is held to the same rules as its token', () => {
  assert.equal(reviewEvidence(`[the letter](${LETTER.url})`, PROOF, index).answer, `[the letter](${LETTER.url})`);
  assert.equal(reviewEvidence(`[the letter](${LETTER.url})`, NONE, index).answer, 'the letter');
  assert.equal(reviewEvidence(`See ${LETTER.url}.`, PROOF, index).answer, `See [${LETTER.link_label}](${LETTER.url}).`);
});

test('a token used as its own label or left bare never reaches the visitor', () => {
  assert.equal(reviewEvidence(`[evidence:${LETTER.id}](evidence:${LETTER.id})`, PROOF, index).answer, `[${LETTER.link_label}](${LETTER.url})`);
  assert.doesNotMatch(reviewEvidence('See evidence:made-up.', EDUCATION, index).answer, /evidence:/);
  assert.doesNotMatch(reviewEvidence(`See evidence:${HACKERU.id}.`, NONE, index).answer, /evidence:/);
});

test('reviewLinks leaves a resolved document alone', () => {
  const resolved = reviewEvidence(`[diploma](evidence:${HACKERU.id})`, EDUCATION, index).answer;
  assert.equal(reviewLinks(resolved, index).answer, resolved);
});

test('an education answer that skipped the link gets its first mention linked', () => {
  const { answer } = reviewEvidence('He studied design at HackerU, and later returned to HackerU.', EDUCATION, index);
  assert.equal(answer, `He studied design at [HackerU](${HACKERU.url}), and later returned to HackerU.`);
});

test('the fallback does not touch a mention inside another link', () => {
  const answer = '[Read about HackerU](https://michaelsheinberg.com/tripair) for more.';
  assert.equal(reviewEvidence(answer, EDUCATION, index).answer, answer);
});

test('a skill answer naming the college stays plain', () => {
  const answer = 'He has basic SQL from the coursework at Analiza College.';
  assert.equal(reviewEvidence(answer, NONE, index).answer, answer);
});

test('the HackerU certificate is never attached to the Complex Systems specialization', () => {
  const token = `He took a Specialization in Complex Systems Design at [HackerU](evidence:${HACKERU.id}).`;
  assert.doesNotMatch(reviewEvidence(token, EDUCATION, index).answer, /documents\//);
  const mention = 'He took a Specialization in Complex Systems Design at HackerU.';
  assert.equal(reviewEvidence(mention, EDUCATION, index).answer, mention);
  const both = 'He took a Specialization in Complex Systems Design at HackerU. His diploma is also from HackerU.';
  assert.equal(reviewEvidence(both, EDUCATION, index).answer, `He took a Specialization in Complex Systems Design at HackerU. His diploma is also from [HackerU](${HACKERU.url}).`);
});

test('ordinary links are not documents', () => {
  const answer = 'See [Tripair](https://michaelsheinberg.com/tripair) and [LinkedIn](https://www.linkedin.com/in/x/).';
  assert.equal(reviewEvidence(answer, EDUCATION, index).answer, answer);
});

test('no answer in the knowledge base keeps a token once reviewed, on any topic', () => {
  for (const topics of [NONE, EDUCATION, PROOF]) {
    for (const entry of kb.faq.faq) {
      assert.doesNotMatch(reviewEvidence(entry.answer, topics, index).answer, /evidence:S/, entry.id);
    }
  }
});

test('the FAQ skill answers name the college and carry no token', () => {
  const skill = kb.faq.faq.filter((e) => /\b(?:sql|python)\b/i.test(e.question));
  assert.ok(skill.length >= 2);
  for (const entry of skill) assert.doesNotMatch(entry.answer, /evidence:S/, entry.id);
});

test('evidence status cannot claim more than the citations left', () => {
  const pointer = [{ source: 'cv', ref: 'cv' }];
  assert.equal(reconcileEvidence('grounded', pointer), 'grounded');
  assert.equal(reconcileEvidence('grounded', []), 'inferred');
  assert.equal(reconcileEvidence('inferred', pointer), 'inferred');
  assert.equal(reconcileEvidence('insufficient_evidence', []), 'insufficient_evidence');
  assert.equal(reconcileEvidence(undefined, pointer), 'inferred');
});
