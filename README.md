# MichaeLLM

The AI assistant on [michaelsheinberg.com](https://michaelsheinberg.com). It answers questions about my work from a fixed knowledge base, and links to the case study that backs up the answer.

![An answer from MichaeLLM on the live site](docs/images/answer.png)

## Why I built it

Recruiters have little time and different questions. I wanted them to be able to ask, and get a short answer with a link to the evidence. Because the assistant speaks about a real person, the hard part was stopping it from inventing things.

## How it works

One Cloudflare Worker exposes `POST /api/chat`, with two modes:

| Mode | What it does | Uses a model? |
|---|---|---|
| **Guide** | Asks a few questions and scores which project fits the visitor | No, fixed rules |
| **Ask** | Answers free text from the knowledge base | Yes, OpenAI |

- **No RAG.** The knowledge base is small enough to send with every question.
- **Checked after generation.** Code reviews citations, links and documents before the answer is returned.
- **Tested.** 121 tests run without calling a model, and a separate evaluation runs against a real one: see [`docs/answer-quality-evaluation.md`](docs/answer-quality-evaluation.md).

**Stack:** TypeScript, Cloudflare Workers, OpenAI API, React (widget)

## Project structure

| Path | What it is |
|---|---|
| `kb/` | The knowledge base |
| `worker/` | The Worker, its tests and the evaluation |
| `widget/` | The first version's chat widget, built for Figma Sites. The current site has its own interface |

## Run it

```bash
cd worker
npm install
npm run check                    # builds the knowledge base, type checks, runs the tests
cp .env.example .dev.vars        # add your OpenAI key
npm run dev
```

## About this copy

This is a cleaned snapshot. Contact details are placeholders, and some personal details were removed. The professional background in `kb/` is the same information that appears on my site.
