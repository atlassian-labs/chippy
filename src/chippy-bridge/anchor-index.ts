/**
 * Find function texts in a large script without one full scan per text.
 *
 * Name recovery looks up the source text of every component in every loaded
 * script. One `indexOf` per text costs a pass over the script each time, so
 * thousands of components cost thousands of passes. Every function text holds
 * an anchor token (`function`, `class` or `=>`), so this module scans a script
 * once per anchor, keys each anchor's position by the characters that follow
 * it, and answers a lookup with one map read and a `startsWith` check per
 * candidate. A text without an anchor, or with too few characters after it,
 * falls back to `indexOf`.
 */

import { yieldIfDue } from './page-yield';

const ANCHORS = ['function', 'class', '=>'] as const;
type Anchor = (typeof ANCHORS)[number];

/** Characters after an anchor that key its position. */
export const KEY_LENGTH = 32;

/** Positions read between checks for a due yield while building an index. */
const BUILD_CHUNK = 2048;

/** Anchor positions by the hash of their key; a collision only costs a `startsWith`. */
type Positions = Map<number, number | number[]>;

/** FNV-1a over the key's UTF-16 code units. */
function hashAt(code: string, start: number): number {
  let hash = 0x811c9dc5;
  const end = Math.min(code.length, start + KEY_LENGTH);
  for (let at = start; at < end; at += 1) hash = Math.imul(hash ^ code.charCodeAt(at), 0x01000193);
  return hash;
}

export interface ScriptIndex {
  /**
   * Offsets of the non-overlapping occurrences of `text` in the script, in
   * order, up to `limit`; the same offsets a repeated `indexOf` would give.
   */
  offsetsOf(text: string, limit: number): Promise<number[]>;
}

function anchorOf(text: string): { anchor: Anchor; at: number } | null {
  let best: { anchor: Anchor; at: number } | null = null;
  for (const anchor of ANCHORS) {
    const at = text.indexOf(anchor);
    if (at !== -1 && (best === null || at < best.at)) best = { anchor, at };
  }
  return best && text.length - best.at >= KEY_LENGTH ? best : null;
}

/** `indexOf` repeated from the end of each match, as a single pass would find them. */
export function scanOffsets(code: string, text: string, limit: number): number[] {
  const offsets: number[] = [];
  for (let at = code.indexOf(text); at !== -1 && offsets.length < limit; at = code.indexOf(text, at + text.length)) {
    offsets.push(at);
  }
  return offsets;
}

async function buildPositions(code: string, anchor: Anchor, run: <T>(work: () => T) => T): Promise<Positions> {
  const positions: Positions = new Map();
  let at = 0;
  while (at !== -1) {
    await yieldIfDue();
    at = run(() => {
      let next = code.indexOf(anchor, at);
      for (let read = 0; next !== -1 && read < BUILD_CHUNK; read += 1) {
        const key = hashAt(code, next);
        const seen = positions.get(key);
        if (seen === undefined) positions.set(key, next);
        else if (typeof seen === 'number') positions.set(key, [seen, next]);
        else seen.push(next);
        next = code.indexOf(anchor, next + anchor.length);
      }
      return next;
    });
  }
  return positions;
}

/**
 * Index one script's code. `run` wraps each synchronous stretch of work, so the
 * caller can mark it as its own; the build yields to the page between chunks.
 */
export function createScriptIndex(code: string, run: <T>(work: () => T) => T = (work) => work()): ScriptIndex {
  const built = new Map<Anchor, Promise<Positions>>();
  function positionsFor(anchor: Anchor): Promise<Positions> {
    let positions = built.get(anchor);
    if (!positions) {
      positions = buildPositions(code, anchor, run);
      built.set(anchor, positions);
    }
    return positions;
  }

  return {
    async offsetsOf(text, limit) {
      const found = anchorOf(text);
      if (!found) return run(() => scanOffsets(code, text, limit));
      const positions = await positionsFor(found.anchor);
      return run(() => {
        const seen = positions.get(hashAt(text, found.at));
        const offsets: number[] = [];
        if (seen === undefined) return offsets;
        const candidates = typeof seen === 'number' ? [seen] : seen;
        let end = 0;
        for (const position of candidates) {
          if (offsets.length >= limit) break;
          const start = position - found.at;
          if (start < end || !code.startsWith(text, start)) continue;
          offsets.push(start);
          end = start + text.length;
        }
        return offsets;
      });
    },
  };
}
