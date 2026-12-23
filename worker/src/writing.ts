/**
 * The writing rule, enforced in code at the Worker boundary.
 *
 * No long dash may reach a visitor. The system prompt carries the rule, and the
 * portfolio's /api/chat route applies the same rewrite (src/lib/writing.ts
 * there, which this file mirrors), but the legacy widget calls this Worker
 * directly and the evaluation reads the Worker's output, so the guard has to
 * live here as well. It rewrites rather than substitutes: a mechanical
 * dash-to-hyphen swap reads worse than the dash it replaces.
 *
 * Pure string to string. Keep the two copies identical.
 */

const LONG_DASHES = '–—―⸺⸻';
const LONG_DASH = new RegExp(`[${LONG_DASHES}]`);
const DASH_CLAUSE = new RegExp('([ \\t]*)[' + LONG_DASHES + ']+([ \\t]*)(\\S?)', 'g');

const CONTINUATION_WORDS = new Set([
  'and', 'but', 'or', 'nor', 'so', 'yet', 'plus', 'then', 'than', 'as',
  'which', 'who', 'whom', 'whose', 'that', 'because', 'while', 'whereas',
  'though', 'although', 'since', 'unless', 'until', 'when', 'where', 'if',
  'with', 'without', 'including', 'like', 'not', 'just', 'meaning', 'ie', 'eg',
]);

const CLAUSE_BREAK = /[.!?;:\n]/;
const LINK_TARGET = /\]\([^)]*\)/g;
const BARE_URL = /(?:https?:\/\/|www\.)\S+/gi;
const URL_LIKE = /^(?:https?:\/\/|mailto:|tel:|\/|#|www\.)/i;
const MIN_SENTENCE_WORDS = 3;

function clauseAround(text: string): string {
  return text.replace(LINK_TARGET, ']').replace(BARE_URL, 'link');
}

function wordCount(fragment: string): number {
  const trimmed = fragment.trim();
  return trimmed ? trimmed.split(/\s+/).length : 0;
}

export function containsLongDash(text: string): boolean {
  return LONG_DASH.test(text);
}

/**
 * Rewrites every long dash into normal punctuation chosen from the shape of the
 * sentence: a line-opening or line-closing dash is dropped, a pair inside one
 * sentence becomes commas, an unspaced dash between digits becomes a hyphen, a
 * break with a real sentence on each side becomes a period, anything else a comma.
 */
export function rewriteLongDashes(text: string): string {
  if (!LONG_DASH.test(text)) return text;

  const rewritten = text.replace(
    DASH_CLAUSE,
    (match: string, leftSpace: string, rightSpace: string, nextChar: string, offset: number, whole: string) => {
      const before = whole.slice(0, offset);
      if (before === '' || before.endsWith('\n')) return nextChar;
      if (nextChar === '') return '';

      const after = whole.slice(offset + match.length);
      if (!leftSpace && !rightSpace && /\d$/.test(before) && /\d/.test(nextChar)) return `-${nextChar}`;
      if (/[.,;:!?]$/.test(before)) return ` ${nextChar}`;

      const rightRest = nextChar + after;
      const leftClause = clauseAround(before).split(CLAUSE_BREAK).pop() ?? '';
      const rightClause = clauseAround(rightRest).split(CLAUSE_BREAK)[0] ?? '';
      if (LONG_DASH.test(leftClause) || LONG_DASH.test(rightClause)) return `, ${nextChar}`;

      const firstWord = (rightRest.match(/^[A-Za-z']+/)?.[0] ?? '').toLowerCase();
      const canOpenSentence = /^[A-Za-z]/.test(nextChar) && !CONTINUATION_WORDS.has(firstWord);
      if (canOpenSentence && wordCount(leftClause) >= MIN_SENTENCE_WORDS && wordCount(rightClause) >= MIN_SENTENCE_WORDS) {
        return `. ${nextChar.toUpperCase()}`;
      }
      return `, ${nextChar}`;
    },
  );

  return rewritten
    .replace(/[ \t]+([.,;:!?])/g, '$1')
    .replace(/,\s*,/g, ',')
    .replace(/([.!?])\s*,/g, '$1')
    .replace(/,\s*([.!?])/g, '$1')
    .replace(/[ \t]+$/gm, '');
}

/** Every string in a generated value, rewritten. URL-shaped strings pass through. */
export function normalizeGeneratedCopy<T>(value: T): T {
  if (typeof value === 'string') return (URL_LIKE.test(value) ? value : rewriteLongDashes(value)) as T;
  if (Array.isArray(value)) return value.map((item) => normalizeGeneratedCopy(item)) as T;
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) out[key] = normalizeGeneratedCopy(item);
    return out as T;
  }
  return value;
}
