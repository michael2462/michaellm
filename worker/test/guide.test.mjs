/**
 * Guide is deterministic and stays on the three case studies it was built for. Its
 * scoring was deliberately left alone in the knowledge base cleanup, so these run
 * every combination the Worker accepts.
 */

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { load } from './helpers.mjs';

const { handleOnboarding } = await load('onboarding.ts');
const { generatedKB: kb } = await load('generated-kb.ts');

const ROLES = ['Recruiter', 'Design Manager', 'Product Manager', 'Founder', 'Other'];
const CONTEXTS = ['B2B', 'B2C', 'Hybrid', 'Agency / services'];
const CATEGORIES = ['Mobile', 'SaaS', 'AI product', 'Desktop', 'Marketplace'];
const FOCUS = ['Research and problem solving', 'Product thinking and user flows', 'UI quality and visual craft', 'Complex systems', 'Speed and execution', 'Teamwork and delivery', 'AI-assisted workflow'];

const subsets = (items, max) => {
  const out = [];
  const walk = (start, chosen) => {
    if (chosen.length) out.push(chosen);
    if (chosen.length === max) return;
    for (let i = start; i < items.length; i++) walk(i + 1, [...chosen, items[i]]);
  };
  walk(0, []);
  return out;
};

const sectionUrls = new Set(kb.projects.projects.flatMap((p) => p.sections.map((s) => s.section_url)));
const pageUrls = new Set(kb.projects.projects.map((p) => p.url));

test('every valid combination gives two distinct recommendations from the three projects', () => {
  let combinations = 0;
  for (const role of ROLES) {
    for (const business_context of CONTEXTS) {
      for (const product_categories of subsets(CATEGORIES, 2)) {
        for (const step3_selections of subsets(FOCUS, 3)) {
          combinations++;
          const result = handleOnboarding({ mode: 'onboarding', role, business_context, product_categories, step3_selections });
          const label = JSON.stringify({ role, business_context, product_categories, step3_selections });
          assert.equal(result.recommended.length, 2, label);
          assert.equal(new Set(result.recommended.map((r) => r.url)).size, 2, label);
          for (const rec of result.recommended) {
            assert.ok(pageUrls.has(rec.url), `${label}: ${rec.url}`);
            assert.ok(rec.why_for_you.length > 0, `${label}: no reason for ${rec.title}`);
            assert.ok(rec.sections_for_you.length > 0, `${label}: no sections for ${rec.title}`);
            for (const section of rec.sections_for_you) assert.ok(sectionUrls.has(section.anchor_url), `${label}: ${section.anchor_url}`);
          }
        }
      }
    }
  }
  assert.equal(combinations, 18900);
});

test('Guide copy claims nothing the corrected knowledge base withdrew', () => {
  const copy = JSON.stringify(kb.onboarding_copy);
  assert.doesNotMatch(copy, /\bshipped\b|full loop solo|real B2B scope|\bhandoff\b/i);
});
