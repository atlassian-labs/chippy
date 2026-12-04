/**
 * Chippy pack: a JSON document that teaches Chippy one application without a
 * rebuild. The extension stores packs and hands them to the page at startup;
 * a page or agent can also register one at runtime.
 *
 * ```json
 * {
 *   "id": "feature-gates",
 *   "schemaVersion": 1,
 *   "matches": [{ "origin": "https://app.example.com", "path": "^/projects/" }],
 *   "label": "Feature gates",
 *   "instructions": "How an agent reads this pack's boundaries and hooks output.",
 *   "components": [
 *     { "kind": "gate", "label": "gate", "match": { "names": ["FeatureGate"] },
 *       "title": ["props.flag", "name"], "fields": [{ "label": "flag", "value": "props.flag" }] }
 *   ],
 *   "avalancheExtensions": {
 *     "flags": {
 *       "instructions": "`steps[commitId].reads` counts flag reads in that commit.",
 *       "onInit": "window.__FLAGS_READ = window.__FLAGS_READ || 0;",
 *       "onStart": "ctx.state.base = window.__FLAGS_READ;",
 *       "onStep": "var n = window.__FLAGS_READ; var d = n - ctx.state.base; ctx.state.base = n; return { reads: d };"
 *     }
 *   }
 * }
 * ```
 *
 * Value references read a matched fiber: `name` (display name),
 * `props.<key>`, or `parts.<key>` (a named piece of a split display name).
 * A list tries each reference in order and keeps the first non-empty value.
 *
 * Reading is tolerant of newer packs: a key this Chippy does not know is left
 * out and listed in `skippedKeys`, and the rest of the pack loads. A malformed
 * value of a known key still rejects the pack.
 */

import { type PackReadNotes, checkPattern, checkString, fail, isObject, keepKnown, unknownKeys } from './check';
import { type PackMatch, readMatches } from './matches';
import { PACK_SCHEMA_VERSION, VERSION } from './versions';

export type { PackMatch } from './matches';

export type PackValueRef = string | string[];

export type PackComponentRule = {
  /** Boundary kind. `error` enriches the core error boundary; any other kind is a new boundary kind. */
  kind: string;
  /** Lozenge label for a new kind; defaults to the kind. */
  label?: string;
  accent?: string;
  /** A fiber matches when its display name is in `names` or matches `pattern`. */
  match: { names?: string[]; pattern?: string };
  /** Split the display name, e.g. `Mark___type___name`, into `parts.<key>`. */
  nameParts?: { separator: string; keys: string[] };
  /** Card title for the kind. */
  title?: PackValueRef;
  /** Card fields for the kind; empty values are omitted. */
  fields?: Array<{ label: string; value: PackValueRef }>;
  /** Extra values on the boundary payload (or the error enrichment). */
  data?: Record<string, PackValueRef>;
  /** Show the error row even when the core found no error boundary. */
  showError?: boolean;
};

/**
 * How the application names one kind of fiber. Page scripts read the result
 * as `ref.label`, and the overlay uses it as the default box label.
 *
 * The rule reads `value` from the fiber itself (`from: "self"`, the default),
 * or from the nearest component within `within` components above (`parents`)
 * or below (`children`) it whose display name matches `match`. Rules for the
 * same kind are tried in order; the first non-empty value wins.
 */
export type PackLabelRule = {
  /** The fibers this rule names: `suspense`, `error`, or a kind from `components`. */
  for: string;
  from?: 'self' | 'parents' | 'children';
  /** The component that carries the name. Required for `parents` and `children`. */
  match?: { names?: string[]; pattern?: string };
  /** How many named components to look through; default 3, at most 10. */
  within?: number;
  nameParts?: { separator: string; keys: string[] };
  value: PackValueRef;
  /** Why this convention names the fiber. For people reading the pack; Chippy ignores it. */
  note?: string;
};

/**
 * One named Avalanche extension: optional instructions plus script bodies.
 * A pack may carry several; each keeps its own state, errors, and results,
 * reported under `hooks["<pack id>.<extension name>"]`.
 */
export type PackScripts = {
  /** Markdown for agents on this extension's results; defaults to the pack's instructions. */
  instructions?: string;
  /**
   * Runs once when the pack registers, with `ctx = { id }`. A pack loaded at
   * startup registers before the page's scripts, so this is where a pack
   * creates host globals the page must find while it loads (for example a
   * metrics slot an instrumented renderer writes to). Keep it idempotent: the
   * bundle can evaluate twice on one page. Return a function to undo what it
   * set up (observers, wrapped functions, globals); Chippy calls it when the
   * pack unregisters or a pack with the same id replaces it.
   */
  onInit?: string;
  /** Recording phases; each receives `ctx` (see AvalancheHookContext). */
  onStart?: string;
  onStep?: string;
  onEnd?: string;
};

export type ChippyPack = {
  id: string;
  label?: string;
  /** The pack format this pack was written for; this Chippy reads format 1. */
  schemaVersion?: number;
  /** The oldest Chippy version the pack expects, for example `1.2.0`. An older Chippy still loads it and says so. */
  minChippy?: string;
  /** The pages this pack is for; any entry that fits is enough. Without it the pack runs on every page. */
  matches?: PackMatch[];
  /** Markdown for agents: what this pack's data means and how to read it. */
  instructions?: string;
  components?: PackComponentRule[];
  /** How the application names its boundaries and components. */
  labels?: PackLabelRule[];
  /** Named Avalanche extensions, for example `{ "counters": { "onInit": "...", "onStep": "..." } }`. */
  avalancheExtensions?: Record<string, PackScripts>;
};

const ID = /^[a-z][a-z0-9-]*$/;
const TOP_KEYS = new Set(['id', 'label', 'schemaVersion', 'minChippy', 'matches', 'instructions', 'components', 'labels', 'avalancheExtensions']);
const LABEL_KEYS = new Set(['for', 'from', 'match', 'within', 'nameParts', 'value', 'note']);
const LABEL_FROM = new Set(['self', 'parents', 'children']);
export const MAX_LABEL_WITHIN = 10;
const RULE_KEYS = new Set(['kind', 'label', 'accent', 'match', 'nameParts', 'title', 'fields', 'data', 'showError']);
const SELECTOR_KEYS = new Set(['names', 'pattern']);
const SCRIPT_KEYS = new Set(['onInit', 'onStart', 'onStep', 'onEnd']);
const EXTENSION_KEYS = new Set(['instructions', ...SCRIPT_KEYS]);
const REF = /^(name|props\.[^.\s]+|parts\.[^.\s]+)$/;

/** A validated pack and what reading it left out. */
export type PackReadResult = { pack: ChippyPack } & PackReadNotes;

/** What one reader collects while it walks a pack. */
type Reading = {
  /** Unknown keys that were simply left out. */
  ignored: string[];
  /** Unknown keys that also left out their rule or `matches` entry, and the warnings that say so. */
  notes: PackReadNotes;
};

function checkRef(value: unknown, path: string): void {
  const refs = Array.isArray(value) ? value : [value];
  if (refs.length === 0) fail(path, 'must name at least one reference');
  for (const ref of refs) {
    if (typeof ref !== 'string' || !REF.test(ref)) fail(path, `"${String(ref)}" is not name, props.<key>, or parts.<key>`);
  }
}

/**
 * Validate a component selector; returns the keys this Chippy does not read.
 * The caller leaves the rule out when there are any, because an unread key may
 * narrow the selection and the rule would match components it was not meant to.
 */
function checkSelector(match: unknown, path: string): string[] {
  if (!isObject(match)) fail(path, 'must be an object');
  const { names, pattern } = match;
  if (names !== undefined && (!Array.isArray(names) || names.some((name) => typeof name !== 'string' || !name))) {
    fail(`${path}.names`, 'must be a list of names');
  }
  if (pattern !== undefined) checkPattern(pattern, `${path}.pattern`);
  const unknown = unknownKeys(match, SELECTOR_KEYS, path);
  if (unknown.length === 0 && names === undefined && pattern === undefined) fail(path, 'needs names or pattern');
  return unknown;
}

/** Keep the rule unless its selector uses keys this Chippy does not read. */
function keepRule<T>(rule: Record<string, unknown>, selectorKeys: string[], path: string, reading: Reading): T | null {
  if (selectorKeys.length === 0) return rule as T;
  reading.notes.skippedKeys.push(...selectorKeys);
  reading.notes.warnings.push(`${path} left out: its match uses ${selectorKeys.join(', ')}, which this Chippy does not read`);
  return null;
}

function checkNameParts(parts: unknown, path: string): void {
  if (parts === undefined) return;
  if (!isObject(parts)) fail(path, 'must be an object');
  checkString(parts.separator, `${path}.separator`);
  if (!Array.isArray(parts.keys) || parts.keys.some((key) => typeof key !== 'string')) {
    fail(`${path}.keys`, 'must be a list of keys');
  }
}

function readLabel(input: unknown, path: string, reading: Reading): PackLabelRule | null {
  if (!isObject(input)) fail(path, 'must be an object');
  const rule = keepKnown(input, LABEL_KEYS, path, reading.ignored);
  checkString(rule.for, `${path}.for`);
  if (rule.from !== undefined && !LABEL_FROM.has(rule.from as string)) fail(`${path}.from`, 'must be self, parents, or children');
  const from = rule.from ?? 'self';
  const selectorKeys = rule.match !== undefined || from !== 'self' ? checkSelector(rule.match, `${path}.match`) : [];
  if (rule.within !== undefined) {
    const within = rule.within;
    if (typeof within !== 'number' || !Number.isInteger(within) || within < 1 || within > MAX_LABEL_WITHIN) {
      fail(`${path}.within`, `must be a whole number from 1 to ${MAX_LABEL_WITHIN}`);
    }
  }
  checkNameParts(rule.nameParts, `${path}.nameParts`);
  checkRef(rule.value, `${path}.value`);
  checkString(rule.note, `${path}.note`, true);
  return keepRule(rule, selectorKeys, path, reading);
}

function readRule(input: unknown, path: string, reading: Reading): PackComponentRule | null {
  if (!isObject(input)) fail(path, 'must be an object');
  const rule = keepKnown(input, RULE_KEYS, path, reading.ignored);
  checkString(rule.kind, `${path}.kind`);
  if (rule.kind === 'suspense') fail(`${path}.kind`, 'suspense is a core kind');
  checkString(rule.label, `${path}.label`, true);
  checkString(rule.accent, `${path}.accent`, true);
  const selectorKeys = checkSelector(rule.match, `${path}.match`);
  checkNameParts(rule.nameParts, `${path}.nameParts`);
  if (rule.title !== undefined) checkRef(rule.title, `${path}.title`);
  if (rule.fields !== undefined) {
    if (!Array.isArray(rule.fields)) fail(`${path}.fields`, 'must be a list');
    rule.fields.forEach((field, index) => {
      if (!isObject(field)) fail(`${path}.fields[${index}]`, 'must be an object');
      checkString(field.label, `${path}.fields[${index}].label`);
      checkRef(field.value, `${path}.fields[${index}].value`);
    });
  }
  if (rule.data !== undefined) {
    if (!isObject(rule.data)) fail(`${path}.data`, 'must be an object');
    for (const [key, ref] of Object.entries(rule.data)) checkRef(ref, `${path}.data.${key}`);
  }
  if (rule.showError !== undefined && typeof rule.showError !== 'boolean') fail(`${path}.showError`, 'must be a boolean');
  return keepRule(rule, selectorKeys, path, reading);
}

function readList<T>(value: unknown, path: string, read: (item: unknown, path: string) => T | null): T[] {
  if (!Array.isArray(value)) fail(path, 'must be a list');
  return value.map((item, index) => read(item, `${path}[${index}]`)).filter((item): item is T => item !== null);
}

function readExtensions(value: unknown, reading: Reading): Record<string, PackScripts> {
  if (!isObject(value)) fail('avalancheExtensions', 'must be an object of named extensions');
  const extensions: Record<string, PackScripts> = {};
  for (const [name, input] of Object.entries(value)) {
    const path = `avalancheExtensions.${name}`;
    if (!ID.test(name)) fail(path, 'name must match /^[a-z][a-z0-9-]*$/');
    if (!isObject(input)) fail(path, 'must be an object');
    const extension = keepKnown(input, EXTENSION_KEYS, path, reading.ignored);
    for (const key of EXTENSION_KEYS) checkString(extension[key], `${path}.${key}`, true);
    extensions[name] = extension as PackScripts;
  }
  return extensions;
}

function readVersions(value: Record<string, unknown>, notes: PackReadNotes): void {
  const { schemaVersion, minChippy } = value;
  if (schemaVersion !== undefined) {
    if (typeof schemaVersion !== 'number' || !Number.isInteger(schemaVersion) || schemaVersion < 1) fail('schemaVersion', 'must be a whole number from 1');
    if (schemaVersion > PACK_SCHEMA_VERSION) {
      notes.warnings.push(`written for pack schema ${schemaVersion}; this Chippy reads schema ${PACK_SCHEMA_VERSION} and loads only the keys it knows`);
    }
  }
  if (minChippy !== undefined && (typeof minChippy !== 'string' || !VERSION.test(minChippy))) fail('minChippy', 'must be a version such as 1.2.0');
}

/**
 * Validate a pack (object or JSON text). Throws a TypeError naming the bad
 * path for a malformed value; leaves out keys this Chippy does not know and
 * lists them in `skippedKeys`.
 */
export function readPack(input: unknown): PackReadResult {
  let value = input;
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch (error) {
      fail('', `is not valid JSON (${(error as Error).message})`);
    }
  }
  if (!isObject(value)) fail('', 'must be an object');
  const reading: Reading = { ignored: [], notes: { skippedKeys: [], warnings: [] } };
  const pack = keepKnown(value, TOP_KEYS, '', reading.ignored);
  if (typeof pack.id !== 'string' || !ID.test(pack.id)) fail('id', 'must match /^[a-z][a-z0-9-]*$/');
  checkString(pack.label, 'label', true);
  readVersions(pack, reading.notes);
  checkString(pack.instructions, 'instructions', true);
  const read: Record<string, unknown> = { ...pack };
  if (pack.matches !== undefined) read.matches = readMatches(pack.matches, reading.notes);
  if (pack.components !== undefined) read.components = readList(pack.components, 'components', (rule, path) => readRule(rule, path, reading));
  if (pack.labels !== undefined) read.labels = readList(pack.labels, 'labels', (rule, path) => readLabel(rule, path, reading));
  if (pack.avalancheExtensions !== undefined) read.avalancheExtensions = readExtensions(pack.avalancheExtensions, reading);
  const { ignored, notes } = reading;
  const warnings = ignored.length ? [`left out keys this Chippy does not read: ${ignored.join(', ')}`, ...notes.warnings] : notes.warnings;
  return { pack: read as ChippyPack, skippedKeys: [...ignored, ...notes.skippedKeys], warnings };
}

/** Validate a pack (object or JSON text) and return it without the keys this Chippy does not read. */
export function parsePack(input: unknown): ChippyPack {
  return readPack(input).pack;
}
