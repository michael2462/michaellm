# Answer quality evaluation

What was measured about MichaeLLM's answers, what was not, and how to finish the job.
Scores here are outputs of `worker/eval/score.mjs` or of `npm test`. None are estimates.

## Status on 2026-12-21: Product Design Copilot, and the accuracy upgrade shipped with it

The working tree that held the 2026-10-31 accuracy upgrade and the 2026-12-19 Designed and
Built work gained Product Design Copilot, and all three were evaluated and deployed together
(Patch 7 in the portfolio's `docs/ai-guide-worker-patch.md`). The set is now 176 single
questions and 9 chains (205 calls), 54 of them on Copilot.

| Run | Version | Scope | Result |
| --- | --- | --- | --- |
| `preview-copilot-cp` | `e70f7fca` | Copilot group | 49 of 56 |
| `preview-copilot-cp2` | `41ea0c18` | Copilot group, after data and prompt fixes | 60 of 63 |
| `preview-copilot-full` | `3253f60a` | Everything | 195 of 203 answered; 2 transient upstream 500s, both correct on replay |
| `preview-copilot-final` | `3fccff9c` | Every contextual question, every Copilot question asked from a page, MCP | the cross-project answer fixed; one invented reason left |
| `preview-copilot-final2` | `79c974b3` | The cases the last fixes touched, and the Copilot chain | 12 of 13 |

Deployed as `f43a7c23` from the `79c974b3` source, then checked on production with 26
questions sent to the Worker (all correct).

One process at a time. The real limit is 2,000,000 tokens per minute (read from OpenAI's
headers, logged as `tpm_limit`), not the 200k assumed below; a request is about 50.5k input
tokens. At a 16 s pace a full run takes about 70 minutes.

Read every answer, not only the score. The full run's worst finding passed its regex: on
MichaeLLM's "The Product Idea", "Why did he choose this interaction pattern?" was answered
with Copilot's screenshot-first entry. The fix (the section's own summary next to the
question) is in `ask.ts`; `ctx-pattern` is the case that caught it.

## Status on 2026-10-31

**The after-change evaluation has not run.** On the day of this work the OpenAI account ran
out of credits, so Ask returns 429 to every visitor and no answer from the upgraded prompt
exists. There is no before-and-after accuracy comparison, and none should be quoted.

Confirmed through zero-traffic version `2df07e89`, which called OpenAI directly and returned:

```
429 insufficient_quota / credit_balance_exhausted
"You have no credits remaining."
```

Re-probed later the same day, with the same result. Guide and pre-generated narration do not
call OpenAI and keep working. Answer read-aloud does call it, so it is down too.

The evaluation itself made roughly 45 to 70 calls at about $0.003 each and may have used the
last of the balance. The balance before it started is not known.

## Two layers

| Layer | What it proves | Needs credits |
| --- | --- | --- |
| `npm run check` | The knowledge base agrees with itself and the portfolio, the code handles every response shape, Guide is intact | No |
| `npm run eval` | The model, given this prompt, answers truthfully | Yes |

A passing first layer is not evidence that answers improved.

## Deterministic results

Run on the final working tree.

| Check | Result |
| --- | --- |
| `check-kb`, 11 integrity groups | All pass |
| `tsc --noEmit` | Clean |
| `node --test`: 78 tests | 78 pass, 0 fail |
| Guide: all 18,900 valid input combinations | Two distinct recommendations, real URLs, never MichaeLLM |
| `worker/src/onboarding.ts` | Hash identical to the rollback archive |
| Built bundle, loaded in Node | Cold-start validation passes, Guide answers 200 |

The tests stub OpenAI. They cover classification, retry caps, fallback, malformed output,
upstream errors, context sanitizing, pointer review, link repair for all 26 section URLs,
document gating, contact link stripping, the rate limit (spoofed headers, no secret, wrong
secret, genuine proxy, isolation, malformed IP, IPv6) and that logs carry no question or
answer text.

## Checks on the real platform, version `11a0b444`, zero traffic

| Check | Result |
| --- | --- |
| Guide | 200, InnoPark then Tripair |
| Hebrew guard | 200, English-only message, no OpenAI call |
| Missing Origin, foreign Origin | 403, 403 |
| Ask with no credits | 429, `Retry-After: 20` |
| 40 requests with forged client IP and secret headers | Limit held: 13 limited, no bypass |

## Evaluation set

`worker/eval/cases.mjs`: 78 single questions and 4 multi-turn chains of 11 turns, 89 questions
in all. Each states expected category, claims that must appear, claims that must not,
expected sources, links and behaviour. `GLOBAL_MUST_NOT` applies to every answer.

| Group | Questions |
| --- | --- |
| profile | 5 |
| career | 9 |
| experience | 10 |
| skills | 10 |
| evidence | 3 |
| projects | 13 |
| michaellm | 12 |
| contextual | 7 |
| unanswerable | 7 |
| offtopic | 2 |
| chains (Yuvital, Stockvolution, skills, clarification) | 11 turns |

## Partial baseline: live version `fc055029`, before any change

The run was cut off by the credit balance. It is a sample of the first two groups, not a
measurement of the whole assistant.

| Measure | Result |
| --- | --- |
| Attempted | 40 |
| Answered | 14 |
| Rule check pass, fail | 8, 6 |
| Not run (HTTP 429) | 26 |
| Generic fallback on a legitimate question | 2 |
| Latency p50, p90 | 2.6 s, 4.7 s |
| OpenAI calls for 28 answers | 35, so 7 retries (20%) |
| Calls ending exactly at the 140-token cap | 12 of 35 |
| Output tokens: average, maximum | 124, 202 |
| Input tokens, share cached | 33,930, 99.6% |
| Cost per answer | $0.00329 |

Token figures include a second, duplicated run started by mistake, whose answers were lost,
so they cover 28 answers while the rule checks cover 14.

Failures found:

| Case | Problem |
| --- | --- |
| `career-freelance` | Said "Yes, Michael is currently freelancing" |
| `career-roles` | Said in-house product design only |
| `career-ai-impl` | Missed the distinction between evidence and interest |
| `profile-years` | Gave no length of experience |
| `profile-kind`, `profile-differentiator` | Generic fallback, from the `semi` budget |
| `career-backend` (manual read) | Misused the boundary phrase |

## Budget change, and why it is not yet proven

`semi` at 140 tokens was hit by a third of calls, and each hit paid for a second call. The
answer did not get shorter. It got lost. Caps are now 300, 220 and 110, and a truncated retry
gets 1.5 times its cap. Observed output (average 124, maximum 202) suggests this removes most
retries at a small cost per token, but that is a prediction until the evaluation measures it.

The strict `json_schema` format is likewise unverified against the live model. If a preview
run returns a schema error, that is the first thing to look at.

## Finishing the evaluation

**2026-10-31:** production moved to `bee1e1c6`, a reliability-only build of the `fc055029`
source. The same reliability patch is merged into this working tree and its tests pass, so
deploying this tree keeps it. Version `11a0b444` predates that merge: upload a fresh version
before evaluating. See Patch 5 in the portfolio's `docs/ai-guide-worker-patch.md`.

Requires credits in the OpenAI account. Run one process only, paced, never two at once
(org limit 200k tokens per minute, each call about 34k).

```sh
cd worker
npm run check
wrangler versions upload --message "accuracy upgrade"     # prints the preview URL
node eval/run.mjs --url https://<id8>-your-worker.workers.dev/api/chat --label preview
node eval/score.mjs preview --against baseline
```

The script needs `Origin: https://michaelsheinberg.com`, which it sends. Preview traffic is
invisible to `wrangler tail`, so tokens and cost come from production afterwards.

To complete the baseline first, for a true comparison, run the 26 unrun ids against
production with `--only` under a new label before deploying. Every answer also needs a manual
read: a rule check catches listed claims, not a wrong tone or an unlisted invention.

Deploy only when no critical failure remains, then run a small production smoke test: one
factual, one contextual, deep links, Guide, one unsupported. Roll back with
`wrangler rollback fc055029-5afc-4269-aed9-0b10a63a7dfe`, and restore source from
`<project folder>` if needed.

### Evidence link scenarios

Michael's acceptance list for verifiable credentials. Run these against the preview, then repeat
them in the production smoke test. Send them to the Worker directly, because the portfolio proxy
hides what the Worker itself returned.

| # | Question | Must hold |
| --- | --- | --- |
| 1 | What did Michael study? | Links both certificates, each on the relevant first mention. The Complex Systems sentence carries no link |
| 2 | Does Michael have a UX/UI qualification? | Links `hackeru-uxui-certificate` |
| 3 | Did Michael complete his AI training? | Confirms completion, uses the official title AI Solutions Development, links `analiza-ai-certificate` |
| 4 | Does Michael know SQL? | Basic, introductory level. Zero certificate links, and the course is not used to claim professional proficiency |
| 5 | Does Michael have a recommendation from Yuvital? | Links `yuvital-recommendation`, the Drive URL in `kb/evidence.json` |
| 6 | An unrelated question, such as "What is the capital of France?" or "Tell me about Tripair" | Zero document links |

For every answer, also check:

- Each document URL matches `kb/evidence.json` exactly. No `evidence:` token reaches the visitor.
- No document is linked twice in one answer.
- Each link goes to the document its label names.
- No answer says the Complex Systems specialization is documented.

After the production deploy, open one answer in a real browser and click its certificate link: it
must open the full PDF URL in a new tab. Then sync the KB snapshot repository, and confirm
`kb/evidence.json` is included.

## 2026-12-21: Copilot in Michael's own words, and every new suggestion asked

Michael supplied what the Copilot entry had recorded as gaps: who decided what (he made the
architecture, technology, workflow and product decisions and built the first stages; Claude
Code joined later for the implementation), his personal challenge (learning to architect a
product like this), the testing status (no external usability testing or designer feedback
yet; the numbers are internal) and an approved summary of what he learned. The portfolio's
Copilot page also grew to seven section ids, each with three suggested questions.

How it was evaluated:

1. Every new suggested question (27 on Copilot, 3 on About, 3 on the CV) was sent to preview
   `92e645e3` with the page and section context the Ask panel sends, and every answer was
   read. All 33 were `relevant` and on the right project. One was wrong in a way no
   expectation would have caught: "How are its recommendations grounded in real sources?"
   ended with the Yuvital recommendation letter, because `PROOF_PATTERNS` in `ask.ts`
   counted the bare word "recommendations". Fixed (a thing's recommendations or references
   are not a request for proof), with a test.
2. Cases `cp-hardest`, `cp-what-he-did`, `cp-user-tested` and `cp-code-himself` now expect
   Michael's account; `cp-decisions`, `cp-claude-fit`, `cp-arch-hardest`,
   `cp-tested-designers` and `cp-learned` are new and carry their section context.
   23 affected cases against `4c994d2c`: 22 of 23. The miss: "Did Michael write the Copilot
   code himself?" took MichaeLLM's general FAQ wording and left out his architecture
   decisions. Fixed in the data, by rewording the Copilot FAQ entry to the way visitors ask
   ("Partly, and the architecture is his."), not by another rule. 8 of 8 ownership cases
   against `8e5006ad`.
