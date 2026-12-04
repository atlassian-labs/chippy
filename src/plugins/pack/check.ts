/**
 * Validation primitives shared by the pack readers. A malformed value of a
 * known key throws; a key this Chippy does not know is recorded and left out,
 * so a pack written for a newer Chippy still loads.
 */

/** What reading a pack left out, for `status().packs`. */
export type PackReadNotes = {
  /** Paths of keys this Chippy does not read, for example `components[1].newKey`. */
  skippedKeys: string[];
  /** One line per consequence an agent should know about. */
  warnings: string[];
};

export function fail(path: string, message: string): never {
  throw new TypeError(`chippy pack ${path}: ${message}`);
}

export function isObject(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function checkString(value: unknown, path: string, optional = false): void {
  if (value === undefined && optional) return;
  if (typeof value !== 'string' || !value) fail(path, 'must be a non-empty string');
}

export function checkPattern(value: unknown, path: string): void {
  checkString(value, path);
  try {
    new RegExp(value as string);
  } catch (error) {
    fail(path, (error as Error).message);
  }
}

export function keyPath(path: string, key: string): string {
  return path ? `${path}.${key}` : key;
}

/** Keys of `value` outside `allowed`, as full paths. */
export function unknownKeys(value: Record<string, unknown>, allowed: Set<string>, path: string): string[] {
  return Object.keys(value).filter((key) => !allowed.has(key)).map((key) => keyPath(path, key));
}

/** A copy of `value` with only the `allowed` keys; the others go to `skipped` as paths. */
export function keepKnown(value: Record<string, unknown>, allowed: Set<string>, path: string, skipped: string[]): Record<string, unknown> {
  const unknown = unknownKeys(value, allowed, path);
  if (unknown.length === 0) return value;
  skipped.push(...unknown);
  return Object.fromEntries(Object.entries(value).filter(([key]) => allowed.has(key)));
}
