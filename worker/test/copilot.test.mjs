/**
 * Product Design Copilot, deterministically.
 *
 * The portfolio listed Copilot on 2026-12-20, and for a day every question about
 * it failed in production: "What problem does Product Design Copilot solve?"
 * scored as off-topic, its page context was dropped as unknown, and the prompt
 * told the model to say it was not in the portfolio. These tests pin what needs
 * no model: the name recognition (and its limit: GitHub Copilot is not his), the
 * page and section context, the links, the prompt's rules and the knowledge
 * entry's boundaries. Answer quality is in eval/ (cases tagged copilot).
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './helpers.mjs';

const { preclassifyQuestion } = await load('ask.ts');
const portfolio = await load('portfolio.ts');
const { buildSourceIndex, reviewLinks, linkProjectMentions } = await load('grounding.ts');
const { generatedKB: kb } = await load('generated-kb.ts');
const { buildSystemPrompt } = await load('kb-loader.ts');
const prompt = buildSystemPrompt();
const index = buildSourceIndex(kb);
const SITE = 'https://michaelsheinberg.com';
const copilot = kb.projects.projects.find((p) => p.id === 'copilot');

test('every name a visitor uses for Copilot is a portfolio question', () => {
  for (const question of [
    'What problem does Product Design Copilot solve?',
    'Why did Michael build Design Copilot?',
    'How is Design Copilot different from MichaeLLM?',
    'Tell me about UX Copilot',
    'What is Product Copilot?',
    'What is the design review tool?',
    "Does Michael's AI design assistant use RAG?",
    'What was the UX feedback project?',
    'How does Copilot verify its answers?',
    'product-design copilot: how does it work?',
    'Why did Michael use Qdrant?',
    'Is the Copilot built with LangGraph?',
  ]) assert.equal(preclassifyQuestion(question), 'relevant', question);
});

test("other companies' Copilots are not Michael's project", () => {
  assert.deepEqual(portfolio.mentionedProjects('What is GitHub Copilot?'), []);
  assert.deepEqual(portfolio.mentionedProjects('Can Microsoft Copilot write my emails?'), []);
  assert.deepEqual(portfolio.mentionedProjects('Is Copilot Studio any good?'), []);
  assert.ok(portfolio.namesOtherCopilot('Does Michael use GitHub Copilot?'));
  assert.deepEqual(portfolio.mentionedProjects('How is Design Copilot different from GitHub Copilot?'), ['copilot']);
  assert.deepEqual(portfolio.mentionedProjects('Compare Copilot and MichaeLLM').sort(), ['copilot', 'michaellm']);
});

test('Copilot is a known page with its seven sections, so its context reaches the model', () => {
  assert.ok(portfolio.KNOWN_PAGES.has('copilot'));
  assert.deepEqual([...portfolio.KNOWN_SECTIONS.copilot].sort(), [
    'copilot.development', 'copilot.knowledge', 'copilot.problem', 'copilot.product',
    'copilot.solution', 'copilot.system', 'copilot.workflow',
  ]);
  assert.deepEqual(portfolio.PAGE_META.copilot, { label: 'Product Design Copilot', isProject: true });
  for (const page of ['', 'about', 'cv']) assert.ok(portfolio.KNOWN_PAGES.has(page), `page "${page}"`);
  assert.equal(portfolio.KNOWN_SECTIONS.about, undefined, 'About has no section vocabulary');
});

test("a question in the project's own words, on its page, gets the full answer budget", () => {
  for (const q of ['How does the UX score work?', 'How does visual research work?', 'What happens when I upload a screenshot?', 'How much does a review cost?', 'How does the RAG pipeline work?']) {
    assert.ok(portfolio.sharesProjectVocabulary(q, 'copilot'), q);
  }
  assert.equal(portfolio.sharesProjectVocabulary('What is the weather today?', 'copilot'), false);
  assert.equal(portfolio.sharesProjectVocabulary('How does the UX score work?', undefined), false, 'no page, no upgrade');
});

test('Copilot links survive the link review, and the live product passes through', () => {
  for (const url of [`${SITE}/copilot`, ...['problem', 'solution', 'system', 'knowledge', 'workflow', 'development', 'product'].map((s) => `${SITE}/copilot?section=copilot.${s}`)]) {
    assert.equal(reviewLinks(`[a](${url})`, index).answer, `[a](${url})`, url);
  }
  const live = '[Product Design Copilot](https://copilot.michaelsheinberg.com)';
  assert.equal(reviewLinks(live, index).answer, live, 'the live product is not rewritten to the homepage');
  const r = linkProjectMentions('Product Design Copilot uses RAG.', index);
  assert.equal(r.answer, `[Product Design Copilot](${SITE}/copilot) uses RAG.`);
});

test('the prompt knows Copilot, keeps it apart from MichaeLLM, and does not become it', () => {
  assert.match(prompt, /FIVE published case studies/);
  assert.match(prompt, /PRODUCT DESIGN COPILOT · HOW TO ANSWER ABOUT IT/);
  assert.match(prompt, /EXPLAINING IS NOT DOING/);
  assert.match(prompt, /NEVER present\s+one as a user outcome/);
  assert.match(prompt, /Product Design Copilot, a different product, does use RAG/);
  assert.match(prompt, /GitHub Copilot, Microsoft Copilot and other companies' Copilots are NOT Michael's work/);
  assert.ok(!/MichaeLLM is currently the only Built/.test(prompt));
  assert.ok(!/MichaeLLM is the only live product/.test(prompt));
});

test("the knowledge entry is compact, sourced and keeps the private repository's internals out", () => {
  assert.equal(copilot.live_url, 'https://copilot.michaelsheinberg.com');
  assert.equal(copilot.team.team_size, 1);
  assert.match(copilot.team.note, /Claude Code/);
  assert.match(copilot.evaluation.rule, /not user outcomes/);
  assert.ok(copilot.knowledge_gaps.length > 0 && copilot.hard_problems_documented.length > 0);
  const text = JSON.stringify(copilot);
  assert.ok(text.length < 20000, `entry is ${text.length} chars`);
  for (const secret of [/api[_-]?key/i, /secret/i, /password/i, /us-east|iad1/i, /DAILY_LIMIT|QUOTA_/, /\.env\b/, /sk-[A-Za-z0-9]/, /admin dashboard/i]) {
    assert.ok(!secret.test(text), `no ${secret}`);
  }
  // Copilot's own UX knowledge base stays the product's: its domains may be counted, never copied in.
  assert.ok(!/knowledge-base\/|\.md\b/.test(text), 'no knowledge-base file references');
});

/* ── Found by the 2026-12-21 evaluation ─────────────────────────────────── */

const { ORIGIN, chatRequest, openaiOk, stubFetch } = await import('./helpers.mjs');
const { default: worker } = await load('index.ts');
const env = { ALLOWED_ORIGINS: ORIGIN, OPENAI_API_KEY: 'test-key' };
let visitor = 0;
function ask(question, extra = {}) {
  visitor += 1;
  return worker.fetch(
    chatRequest({ mode: 'ask', question, strike_count: 0, ...extra }, { 'CF-Connecting-IP': `198.51.103.${visitor}` }),
    env,
  );
}
const BOUNDARY = "This assistant only supports Michael's portfolio and hiring context.";

test('"its" points at the page like "it": the full answer budget on a case study', async () => {
  const stub = stubFetch(openaiOk({ answer: 'On 12 internal test questions, latency fell from 13.0 s to 7.3 s.' }));
  try {
    const res = await ask('How did Michael improve its performance?', { current_page: 'copilot' });
    assert.equal((await res.json()).category, 'relevant');
  } finally { stub.restore(); }
});

test('the boundary line never follows an answer to a fair question, and stays on an off-topic one', async () => {
  let stub = stubFetch(openaiOk({ answer: `There are no usage or user numbers for Product Design Copilot. ${BOUNDARY}` }));
  try {
    const body = await (await ask('How many people use Product Design Copilot?')).json();
    assert.equal(body.category, 'relevant');
    assert.ok(!body.answer.includes(BOUNDARY), body.answer);
    assert.match(body.answer, /no usage or user numbers/);
  } finally { stub.restore(); }

  stub = stubFetch(openaiOk({ category: 'not_relevant', answer: `I don't have that. ${BOUNDARY}` }));
  try {
    const body = await (await ask("What's the weather in Tel Aviv today?")).json();
    assert.equal(body.category, 'not_relevant');
    assert.ok(body.answer.includes(BOUNDARY), body.answer);
  } finally { stub.restore(); }
});

test('the knowledge entry carries each benchmark with its test set, and the hardest-part answer', () => {
  for (const [key, set] of [['review_flow_12_questions', /^On 12 internal test questions/], ['retrieval_66_questions', /^On 66 labelled retrieval questions/], ['visual_research_12_requests', /^On 12 visual-research requests/]]) {
    assert.match(copilot.evaluation[key], set, key);
  }
  assert.match(copilot.product_story.ux_score, /^An AI heuristic estimate from one screenshot, not a validated usability metric/);
  assert.match(copilot.product_story.design_iterations_note, /never write .feedback showed/);
  assert.match(copilot.name_note, /GitHub Copilot as a tool is not recorded/);
});

/* ── Michael's own account, added 2026-12-21 ─────────────────────────────── */

test("who did what: the architecture is Michael's, the later implementation Claude Code's", () => {
  const { note, division_of_work: split } = copilot.team;
  assert.match(note, /genuine AI-assisted/);
  assert.match(note, /initial stages/);
  assert.match(note, /Never say he wrote every line of code/);
  assert.match(note, /never reduce his part to prompting an AI/);
  assert.ok(split.michael.some((x) => /architecture/.test(x)) && split.michael.some((x) => /technologies/.test(x)));
  assert.ok(split.claude_code.some((x) => /later stage/.test(x)));
  assert.ok(split.claude_code.some((x) => /lower-level implementation decisions/.test(x)));
  assert.ok(!/throughout/.test(JSON.stringify(copilot.team)), 'Claude Code joined later, not throughout');
  assert.match(prompt, /WHO DID WHAT/);
  assert.match(prompt, /give BOTH halves in the same answer/);
});

test('the hardest part is his own, and the documented problems stay separate', () => {
  assert.match(copilot.hardest_part, /^His biggest personal challenge was learning how to architect a product of this kind/);
  assert.match(copilot.hardest_part, /separate from the engineering problems in hard_problems_documented/);
  assert.ok(!/not recorded/.test(copilot.hardest_part));
  assert.ok(!/hardest/.test(copilot.knowledge_gaps), 'no longer a gap');
  assert.ok(!/isn't recorded, but the project documents four hard problems/.test(prompt), 'the old template is gone');
});

test('no external validation is claimed: internal evaluations only', () => {
  assert.match(copilot.validation_status, /^No external usability testing and no structured feedback from other designers yet/);
  assert.match(copilot.validation_status, /internal technical evaluations/);
  assert.match(copilot.validation_status, /Never claim product-market fit, adoption, user satisfaction/);
  assert.match(copilot.public_fact_scope_note, /validation_status/);
});

test('the learning is an approved summary, never a quote', () => {
  assert.match(copilot.lessons[0], /^One of Michael's biggest takeaways was that building a reliable AI product requires designing the entire system around the model\./);
  assert.match(copilot.lessons[1], /system architecture, AI behavior, information flow and trustworthy product experiences/);
  assert.match(copilot.lessons_note, /not a quote/);
  assert.match(prompt, /An approved summary, not a quote/);
});

test('the FAQ carries the four answers the suggestions ask for', () => {
  const faq = Object.fromEntries(kb.faq.faq.map((e) => [e.id, e]));
  for (const id of ['copilot-who-built-what', 'copilot-hardest-part', 'copilot-user-testing', 'copilot-what-michael-learned']) {
    assert.ok(faq[id], id);
  }
  assert.match(faq['copilot-who-built-what'].answer, /initial stages/);
  assert.match(faq['copilot-who-built-what'].answer, /^Partly, and the architecture is his\./);
  assert.match(faq['copilot-user-testing'].answer, /^Not yet\./);
  assert.ok(!/["\u201c]/.test(faq['copilot-what-michael-learned'].answer), 'the learning is not presented as a quote');
});

test("a section's own summary reaches the model, so a short question stays on that project", async () => {
  const stub = stubFetch(openaiOk({ answer: 'Two entrances: Ask for a question, Guide for a visitor who has none.' }));
  try {
    await ask('Why did he choose this interaction pattern?', {
      current_page: 'michaellm', current_section: 'michaellm.idea', current_section_title: 'The Product Idea',
    });
    const system = stub.calls[0].input[0].content;
    const context = system.slice(system.lastIndexOf('User context:'));
    assert.match(context, /"The Product Idea" section \(what it covers: Two entrances/);
    assert.match(context, /"This" and "here" mean MichaeLLM\. Never attribute another project's features to it\./);
  } finally { stub.restore(); }
});

test("a product's recommendations are not a request for proof: no Yuvital letter", async () => {
  const stub = stubFetch(openaiOk({ answer: 'Each recommendation cites numbered sources from the curated knowledge base.' }));
  try {
    for (const question of [
      'How are its recommendations grounded in real sources?',
      "Are Copilot's recommendations reliable?",
      'Has Copilot had any validation?',
      'Is MichaeLLM one of the Guide recommendations?',
    ]) {
      const body = await (await ask(question, {
        current_page: 'copilot', current_section: 'copilot.solution', current_section_title: 'The solution',
      })).json();
      assert.ok(!/recommendation letter/i.test(body.answer), `${question} → ${body.answer}`);
    }
  } finally { stub.restore(); }

  const proof = stubFetch(openaiOk({ answer: 'Yes, from the CEO of the company he worked with.' }));
  try {
    const body = await (await ask('Does he have any recommendations?')).json();
    assert.match(body.answer, /\[recommendation letter\]\(https:/, 'a request for proof still gets it');
  } finally { proof.restore(); }
});
