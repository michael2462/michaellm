/**
 * Project inventory and AI-capability coverage, deterministically.
 *
 * The 2026-10-31 audit found two regressions on the live Worker: "Which project
 * best demonstrates Michael's AI capability?" named MichaeLLM without a link and
 * without the development workflow, and "What kinds of products has Michael
 * worked on?" listed four contexts and omitted MichaeLLM. These tests pin the
 * parts of the fix that need no model: the classifier, the link review, the
 * prompt's structure, and the Guide's untouched three-project set.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './helpers.mjs';

const { preclassifyQuestion } = await load('ask.ts');
const { buildSourceIndex, reviewLinks } = await load('grounding.ts');
const { generatedKB: kb } = await load('generated-kb.ts');
const { buildSystemPrompt } = await load('kb-loader.ts');
const prompt = buildSystemPrompt();
const index = buildSourceIndex(kb);

const SITE = 'https://michaelsheinberg.com';
// Every case study the portfolio lists, from the catalog it exports.
const PUBLISHED = kb.catalog.projects.map((p) => p.id);

test('inventory and AI-capability questions are relevant before the model sees them', () => {
  for (const question of [
    "Which project best demonstrates Michael's AI capability?",
    'What kinds of products has Michael worked on?',
    'What has he built?',
    'Which projects are in his portfolio?',
    'How many case studies are there?',
    'List his projects.',
    'Which of his projects are actually live?',
    'Which project shows AI in his design workflow?',
    'What is MichaeLLM and how was it built?',
    'Did he write the entire codebase himself?',
    'Did Michael use Claude Code?',
    'Does he have commercial AI engineering experience?',
    'What is his AI experience?',
    'Which project best shows complex systems?',
    'Where can I read the MichaeLLM case study?',
    'Can I see the Tripair case study?',
    'Which project is the strongest evidence of product thinking?',
  ]) assert.equal(preclassifyQuestion(question), 'relevant', question);
});

test('every public case study page URL survives the link review', () => {
  for (const slug of PUBLISHED) {
    const url = `${SITE}/${slug}`;
    assert.equal(reviewLinks(`[${slug}](${url})`, index).answer, `[${slug}](${url})`);
  }
  const all = PUBLISHED.map((s) => `[${s}](${SITE}/${s})`).join(', ');
  assert.equal(reviewLinks(all, index).repaired, 0);
});

test('the overview example in the prompt links every case study and names Yuvital unlinked', () => {
  const example = prompt.match(/CANONICAL EXAMPLE \(use this structure[\s\S]*?(?=\n- [A-Z])/)?.[0];
  assert.ok(example, 'canonical example present');
  for (const slug of PUBLISHED) assert.ok(example.includes(`${SITE}/${slug})`), `links ${slug}`);
  assert.ok(/Yuvital/.test(example) && !/\[Yuvital\]/.test(example), 'Yuvital is plain text');
  assert.ok(!/four (?:main )?(?:product )?contexts/i.test(prompt), 'the four-contexts framing is gone');
  assert.ok(!/three published/i.test(prompt), 'no "three published" claim');
});

test('the prompt structures AI evidence into five kinds, with both Built products linked', () => {
  const block = prompt.match(/AI CAPABILITY[\s\S]*?(?=\nANSWER COMPLETENESS)/)?.[0];
  assert.ok(block, 'AI CAPABILITY block present');
  for (const need of ['A.', 'B.', 'C.', 'D.', 'E.', 'Claude Code', 'Next.js', 'Cloudflare Worker', 'OpenAI API', 'Stockvolution', 'Loveable', 'Qdrant', `${SITE}/michaellm)`, `${SITE}/copilot)`]) {
    assert.ok(block.includes(need), `AI block names ${need}`);
  }
  assert.ok(/NEVER imply he hand-wrote/.test(block), 'never claims unaided code');
  assert.ok(/NEVER present this as\s+professional software engineering seniority/.test(block), 'never claims engineering seniority');
});

test('the knowledge base agrees: every catalog project published, the live ones live, built with Claude Code', () => {
  assert.deepEqual(kb.about.portfolio.projects.map((p) => p.pageSlug).sort(), [...PUBLISHED].sort());
  for (const p of kb.catalog.projects.filter((x) => x.live_product)) assert.ok(kb.about.portfolio.what_is_live.includes(p.title), `${p.title} is named live`);
  for (const p of kb.catalog.projects.filter((x) => !x.live_product)) assert.ok(!new RegExp(`${p.title} (?:is|was) (?:a )?live`, 'i').test(kb.about.portfolio.what_is_live), `${p.title} is not called live`);
  assert.match(kb.michaellm.as_a_portfolio_project.how_it_was_built.implementation.tool, /Claude Code/);
  assert.ok(Object.keys(kb.about.ai_practice.evidence_kinds).length >= 4, 'four evidence kinds');
  const faq = Object.fromEntries(kb.faq.faq.map((e) => [e.id, e]));
  for (const slug of PUBLISHED) assert.ok(faq['what-kinds-of-products-michael-worked-on'].answer.includes(`${SITE}/${slug})`), `overview FAQ links ${slug}`);
  assert.match(faq['which-project-demonstrates-ai'].answer, /Claude Code/);
  assert.ok(faq['which-project-demonstrates-ai'].answer.includes(`${SITE}/michaellm)`));
  assert.match(faq['did-michael-write-the-code-himself'].answer, /^No\b/);
  assert.match(faq['does-michael-have-commercial-ai-engineering-experience'].answer, /^No\b/);
});

test('the Guide still recommends from exactly three projects', async () => {
  const { handleOnboarding } = await load('onboarding.ts');
  const seen = new Set();
  for (const role of ['Recruiter', 'Product Manager', 'Designer', 'Developer']) {
    for (const focus of ['Complex systems', 'UX research', 'AI', 'Visual design', 'Mobile']) {
      const result = handleOnboarding({ mode: 'onboarding', role, business_context: 'B2B', product_categories: ['SaaS'], step3_selections: [focus] });
      assert.equal(result.recommended.length, 2);
      for (const rec of result.recommended) seen.add(rec.url.replace('https://michaelsheinberg.com/', '').split(/[?#]/)[0]);
    }
  }
  assert.ok(seen.size > 0, 'the Guide returned projects');
  for (const id of seen) assert.ok(['tripair', 'stockvolution', 'innopark'].includes(id), `Guide never recommends ${id}`);
});

test('a bare case study mention links to its page once, outside existing links', async () => {
  const { linkProjectMentions } = await load('grounding.ts');
  const site = 'https://michaelsheinberg.com';
  let r = linkProjectMentions('MichaeLLM is the product; Stockvolution used Loveable. MichaeLLM again.', index);
  assert.equal(r.answer, `[MichaeLLM](${site}/michaellm) is the product; [Stockvolution](${site}/stockvolution) used Loveable. MichaeLLM again.`);
  assert.equal(r.linked, 2);
  r = linkProjectMentions(`See [the Tripair research](${site}/tripair?section=tripair.research). Tripair is academic.`, index);
  assert.equal(r.linked, 0, 'a page already linked, even via a section, is not linked again');
  r = linkProjectMentions("Tripair's research phase", index);
  assert.equal(r.answer, `[Tripair](${site}/tripair)'s research phase`);
  r = linkProjectMentions('Yuvital work is under NDA.', index);
  assert.equal(r.linked, 0, 'Yuvital never links to a case study');
  r = linkProjectMentions('michaellm.the_four_verbs is a pointer', index);
  assert.equal(r.linked, 0, 'a dotted identifier is not a mention');
});

test('no long dash leaves the Worker', async () => {
  const { rewriteLongDashes, normalizeGeneratedCopy, containsLongDash } = await load('writing.ts');
  const out = rewriteLongDashes('The other projects—Tripair, InnoPark, and Stockvolution—are published case studies.');
  assert.equal(containsLongDash(out), false);
  assert.equal(out, 'The other projects, Tripair, InnoPark, and Stockvolution, are published case studies.');
  assert.equal(rewriteLongDashes('He designed it — Claude Code wrote the code with him.'), 'He designed it. Claude Code wrote the code with him.');
  assert.equal(rewriteLongDashes('2024–2025'), '2024-2025');
  const value = normalizeGeneratedCopy({ answer: 'A — b', suggested_questions: ['Why – now?'], url: 'https://x/a—b' });
  assert.deepEqual(value, { answer: 'A, b', suggested_questions: ['Why, now?'], url: 'https://x/a—b' });
});

test("MichaeLLM's own capabilities classify as relevant", () => {
  for (const question of [
    'What does Walkthrough do?',
    'How does Listen work?',
    "How does the assistant know which section I'm reading?",
    'Do you know where I am on the page?',
    'Does Guide use an LLM?',
  ]) assert.equal(preclassifyQuestion(question), 'relevant', question);
});

test('a question about Complex Systems never attracts the UX/UI diploma certificate', async () => {
  const { reviewEvidence } = await load('grounding.ts');
  const topics = new Set(['education']);
  const answer = 'No, there is no certificate on file for the Complex Systems specialization. It was part of his studies at HackerU College.';
  const gated = reviewEvidence(answer, topics, index, 'Does Michael have a certificate for the Complex Systems specialization?');
  assert.equal(gated.linked, 0);
  assert.ok(!/documents\/certificates/.test(gated.answer));
  const open = reviewEvidence('He studied at HackerU.', topics, index, 'Does he have a UX/UI diploma?');
  assert.equal(open.linked, 1);
});
