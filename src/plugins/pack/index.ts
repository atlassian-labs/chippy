/**
 * Register Chippy packs: JSON documents that add component rules, Avalanche
 * scripts, and agent instructions without a rebuild (see ./spec).
 *
 * A pack becomes a plugin with the same id and is enabled at once, because a
 * pack is only ever present when someone deliberately injected it. A pack
 * whose id matches a registered plugin replaces that plugin. A pack whose
 * `matches` do not fit the page is listed with `skipped: 'url'` and nothing of
 * it runs (see ./matches for why the scope is checked once).
 */

import { enablePlugins, registerPlugin } from '../index';
import { compileComponents } from './components';
import { type PackMatch, packFitsUrl } from './matches';
import { compileScripts } from './scripts';
import { readPack } from './spec';
import { CHIPPY_VERSION, needsNewerChippy } from './versions';

export type { ChippyPack, PackComponentRule, PackLabelRule, PackMatch, PackReadResult, PackScripts, PackValueRef } from './spec';
export { parsePack, readPack } from './spec';
export { CHIPPY_VERSION, PACK_SCHEMA_VERSION } from './versions';

export type PackStatus = {
  id: string;
  label: string;
  /** `url` when the pack's `matches` do not fit the page, so nothing of it runs; otherwise null. */
  skipped: 'url' | null;
  /** The pages the pack is for; null when it runs on every page. */
  matches: PackMatch[] | null;
  schemaVersion: number | null;
  minChippy: string | null;
  /** True when the running Chippy is older than `minChippy`; the pack still loads. */
  needsNewerChippy: boolean;
  /** Keys this Chippy does not read, as paths such as `components[1].newKey`; the rest of the pack loaded. */
  skippedKeys: string[];
  /** What reading or scoping the pack left out, one line each. */
  warnings: string[];
  /** How an agent reads this pack's data. */
  instructions: string | null;
  /** Boundary kinds the pack's component rules add. */
  kinds: string[];
  /** Named Avalanche extensions: report key and the script phases each runs. */
  extensions: Array<{
    name: string;
    reportKey: string;
    scripts: Array<'onInit' | 'onStart' | 'onStep' | 'onEnd'>;
    /** Present only when the extension has its own; otherwise the pack's apply. */
    instructions?: string;
  }>;
  /** Scripts the page refused to compile, for example under a strict CSP. */
  compileErrors: string[];
  /**
   * What an extension's `onInit` threw, as `<report key>: <error>`, plus what the
   * replaced version's cleanup threw, as `<report key> cleanup: <error>`.
   */
  initErrors: string[];
};

export type PackLoadResult = { ok: true; pack: PackStatus } | { ok: false; error: string };

/** What a pack's status says before anything of it runs. */
type PackDescription = Omit<PackStatus, 'kinds' | 'extensions' | 'compileErrors' | 'initErrors'>;

/** `unregister` runs the pack's onInit cleanups and returns what they threw. */
const packs = new Map<string, { status: PackStatus; unregister: () => string[] }>();

function currentUrl(): string | null {
  return typeof location === 'undefined' ? null : location.href;
}

/**
 * Validate, compile, register, and enable one pack. Throws on an invalid pack.
 * A pack whose `matches` do not fit the page replaces a same-id pack but runs
 * nothing, and is listed with `skipped: 'url'`.
 */
export function registerPack(input: unknown): PackStatus {
  const { pack, skippedKeys, warnings } = readPack(input);
  const tooOld = needsNewerChippy(pack.minChippy);
  if (tooOld) warnings.push(`expects Chippy ${pack.minChippy} or newer; this is ${CHIPPY_VERSION}, so some of it may not work`);
  const described: PackDescription = {
    id: pack.id,
    label: pack.label ?? pack.id,
    skipped: null,
    matches: pack.matches ?? null,
    schemaVersion: pack.schemaVersion ?? null,
    minChippy: pack.minChippy ?? null,
    needsNewerChippy: tooOld,
    skippedKeys,
    warnings,
    instructions: pack.instructions ?? null,
  };
  if (!packFitsUrl(pack.matches, currentUrl())) return recordSkipped(described);
  const contextProvider = compileComponents(pack) ?? undefined;
  const { extensions, hooks, compileErrors } = compileScripts(pack);
  // A replaced pack cleans up first, so the new onInit sees a page without it.
  const initErrors: string[] = packs.get(pack.id)?.unregister() ?? [];
  // Init first: it creates the host globals the page and the other phases read.
  const cleanups: Array<{ id: string; cleanup: () => unknown }> = [];
  for (const { id, init } of extensions) {
    if (!init) continue;
    try {
      const cleanup = init({ id });
      if (typeof cleanup === 'function') cleanups.push({ id, cleanup: cleanup as () => unknown });
    } catch (error) {
      initErrors.push(`${id}: ${messageOf(error)}`);
    }
  }
  const unregister = registerPlugin({
    id: pack.id,
    label: pack.label ?? pack.id,
    ...(contextProvider && { contextProvider }),
    ...(hooks.length && { avalancheHooks: hooks }),
  });
  enablePlugins([pack.id]);
  const status: PackStatus = {
    ...described,
    kinds: (contextProvider?.kinds ?? []).map((kind) => kind.kind),
    extensions: extensions.map(({ id, name }) => ({
      name,
      reportKey: id,
      scripts: (['onInit', 'onStart', 'onStep', 'onEnd'] as const).filter((phase) => !!pack.avalancheExtensions?.[name][phase]),
      ...(pack.avalancheExtensions?.[name].instructions && { instructions: pack.avalancheExtensions[name].instructions }),
    })),
    compileErrors,
    initErrors,
  };
  packs.set(pack.id, {
    status,
    unregister: () => {
      unregister();
      packs.delete(pack.id);
      // Undo onInit's page side effects (observers, wrapped functions, globals), newest first.
      const errors: string[] = [];
      for (const { id, cleanup } of cleanups.reverse()) {
        try {
          cleanup();
        } catch (error) {
          errors.push(`${id} cleanup: ${messageOf(error)}`);
        }
      }
      return errors;
    },
  });
  return status;
}

/** List a pack whose `matches` do not fit the page, after unloading a same-id pack. */
function recordSkipped(described: PackDescription): PackStatus {
  const initErrors = packs.get(described.id)?.unregister() ?? [];
  const status: PackStatus = { ...described, skipped: 'url', kinds: [], extensions: [], compileErrors: [], initErrors };
  const unregister = () => {
    packs.delete(status.id);
    return [];
  };
  packs.set(status.id, { status, unregister });
  return status;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? `${error.name}: ${error.message}` : String(error);
}

/** Register many packs; one bad pack does not stop the others. */
export function registerPacks(inputs: unknown): PackLoadResult[] {
  const list = Array.isArray(inputs) ? inputs : inputs == null ? [] : [inputs];
  return list.map((input) => {
    try {
      return { ok: true as const, pack: registerPack(input) };
    } catch (error) {
      return { ok: false as const, error: error instanceof Error ? error.message : String(error) };
    }
  });
}

/** Remove a pack by id. Returns false when no pack has that id. */
export function unregisterPack(id: string): boolean {
  const entry = packs.get(id);
  if (!entry) return false;
  entry.unregister();
  return true;
}

/** Every pack registered on this page, including the ones `matches` skipped. */
export function listPacks(): PackStatus[] {
  return [...packs.values()].map((entry) => ({ ...entry.status }));
}

/** Forget every pack. Test helper. */
export function resetPacks(): void {
  for (const id of [...packs.keys()]) unregisterPack(id);
}
