/**
 * Pack scoping: `matches` lists the pages a pack is for. A pack fits a page
 * when any entry fits; an entry fits when every key it sets fits.
 *
 * Chippy checks the scope once, when the pack registers. A route change in a
 * single-page app does not re-check it: `onInit`, the context provider, and the
 * Avalanche extensions are one unit, the recording scripts read what `onInit`
 * set up, and `onInit` for a startup pack has to run before the page's scripts.
 * Gating only the per-commit scripts by route would run them without their
 * setup, or skip commits a recording already counts. To rescope, reload the
 * page or register the pack again.
 */

import { type PackReadNotes, checkPattern, checkString, fail, isObject, unknownKeys } from './check';

export type PackMatch = {
  /** Exact page origin, for example `https://app.example.com`. */
  origin?: string;
  /** Regular expression tested against the page's path (`location.pathname`). */
  path?: string;
};

const MATCH_KEYS = new Set(['origin', 'path']);

function checkOrigin(value: unknown, path: string): void {
  checkString(value, path);
  let origin: string;
  try {
    origin = new URL(value as string).origin;
  } catch {
    fail(path, `"${String(value)}" is not an origin such as https://app.example.com`);
  }
  if (origin !== value) fail(path, `"${String(value)}" is not an origin; did you mean "${origin}"?`);
}

/**
 * Validate `matches` and return the usable entries. An entry with a key this
 * Chippy does not read never fits: the key may narrow the scope, and running a
 * pack where its author did not mean it to run is worse than not running it.
 */
export function readMatches(value: unknown, notes: PackReadNotes): PackMatch[] {
  if (!Array.isArray(value) || value.length === 0) fail('matches', 'must be a non-empty list of { origin?, path? }');
  const usable: PackMatch[] = [];
  value.forEach((entry, index) => {
    const path = `matches[${index}]`;
    if (!isObject(entry)) fail(path, 'must be an object');
    if (entry.origin !== undefined) checkOrigin(entry.origin, `${path}.origin`);
    if (entry.path !== undefined) checkPattern(entry.path, `${path}.path`);
    const unknown = unknownKeys(entry, MATCH_KEYS, path);
    if (unknown.length) {
      notes.skippedKeys.push(...unknown);
      notes.warnings.push(`${path} never fits: this Chippy does not read ${unknown.join(', ')}`);
      return;
    }
    if (entry.origin === undefined && entry.path === undefined) fail(path, 'needs origin or path');
    usable.push({
      ...(entry.origin !== undefined && { origin: entry.origin as string }),
      ...(entry.path !== undefined && { path: entry.path as string }),
    });
  });
  return usable;
}

/** Whether a pack with these `matches` runs on `href`. No `matches` means every page. */
export function packFitsUrl(matches: PackMatch[] | undefined, href: string | null | undefined): boolean {
  if (!matches) return true;
  let url: URL;
  try {
    url = new URL(href ?? '');
  } catch {
    return false;
  }
  return matches.some(
    (match) => (match.origin === undefined || match.origin === url.origin) && (match.path === undefined || new RegExp(match.path).test(url.pathname)),
  );
}
