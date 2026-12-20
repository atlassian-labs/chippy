// Hook classification and churn detection from fiber state alone. Nothing here
// patches React; every helper reads shapes shared by React 18 and 19.
import { type Fiber, type Hook, getFirstHook } from './fiber';

/** Effect tag bits from React's `HookFlags`. */
export const HOOK_FLAG = {
  HasEffect: 0b0001,
  Insertion: 0b0010,
  Layout: 0b0100,
  Passive: 0b1000,
} as const;

type Deps = ReadonlyArray<unknown> | null;

/** What a hook is, as far as its stored state tells. */
export type HookState =
  | { kind: 'effect'; passive: boolean; layout: boolean; insertion: boolean; effect: object; callback: unknown; deps: Deps }
  | { kind: 'memo'; value: unknown; deps: Deps }
  | { kind: 'syncExternalStore'; value: unknown }
  | { kind: 'state'; value: unknown }
  | { kind: 'other' };

const isDeps = (value: unknown): value is Deps => value === null || Array.isArray(value);

/**
 * Classifies a hook from its `memoizedState` and `queue`. `useMemo` and
 * `useCallback` store the same `[value, deps]` pair, so a memoized function is
 * indistinguishable from a callback. Pass `queue` separately to classify a
 * stored earlier state against the hook's current queue.
 */
export function describeHookState(state: unknown, queue: unknown): HookState {
  if (typeof queue === 'object' && queue !== null) {
    if ('getSnapshot' in queue) return { kind: 'syncExternalStore', value: state };
    if ('dispatch' in queue) return { kind: 'state', value: state };
    return { kind: 'other' };
  }
  if (
    typeof state === 'object' && state !== null &&
    'tag' in state && typeof state.tag === 'number' &&
    'create' in state && 'deps' in state && isDeps(state.deps)
  ) {
    const tag = state.tag;
    return {
      kind: 'effect',
      passive: (tag & HOOK_FLAG.Passive) !== 0,
      layout: (tag & HOOK_FLAG.Layout) !== 0,
      insertion: (tag & HOOK_FLAG.Insertion) !== 0,
      effect: state,
      callback: state.create,
      deps: state.deps,
    };
  }
  if (Array.isArray(state) && state.length === 2 && isDeps(state[1])) {
    return { kind: 'memo', value: state[0], deps: state[1] };
  }
  return { kind: 'other' };
}

/** Classifies a live hook. */
export function describeHook(hook: Hook): HookState {
  return describeHookState(hook.memoizedState, hook.queue);
}

/** Stored hook states of one render, to compare with a later one. */
export type HookSnapshot = {
  /** React clones the first hook whenever the component renders, so a new head means a render. */
  head: unknown;
  states: ReadonlyArray<unknown>;
};

/** Reads a fiber's hook list into a comparable snapshot. */
export function snapshotHooks(fiber: Fiber): HookSnapshot {
  const states: unknown[] = [];
  for (let hook = getFirstHook(fiber); hook; hook = hook.next) states.push(hook.memoizedState);
  return { head: fiber.memoizedState, states };
}

/** Whether the fiber rendered since `snapshot` was taken. */
export function didRenderSince(snapshot: HookSnapshot, fiber: Fiber): boolean {
  return snapshot.head !== fiber.memoizedState;
}

/** Positions in `next` whose value differs from `prev` by `Object.is`, mapped to the new value. */
export function diffDeps(next: ReadonlyArray<unknown>, prev: ReadonlyArray<unknown>): Record<string, unknown> {
  const diff: Record<string, unknown> = {};
  if (!next || !prev) return diff;
  next.forEach((value, index) => {
    if (!Object.is(value, prev[index])) diff[index] = value;
  });
  return diff;
}

const SELECTOR_DEPS_LENGTH = 4;

/**
 * Whether `hook` is the memo inside `useSyncExternalStoreWithSelector`, which
 * backs react-redux `useSelector`. It memoizes `[getSnapshot,
 * getServerSnapshot, selector, isEqual]` into `[getSelection,
 * getServerSelection]`, and the next hook is the `useSyncExternalStore` that
 * reads it.
 */
export function isSelectorMemo(hook: Hook): boolean {
  const state = hook.memoizedState;
  if (!Array.isArray(state) || state.length !== 2) return false;
  const [selection, deps] = state;
  const next = hook.next;
  return (
    Array.isArray(selection) && typeof selection[0] === 'function' &&
    Array.isArray(deps) && deps.length === SELECTOR_DEPS_LENGTH &&
    !!next && typeof next.queue === 'object' && next.queue !== null &&
    'getSnapshot' in next.queue && typeof (next.queue as { getSnapshot: unknown }).getSnapshot === 'function'
  );
}

type EffectNode = { tag: number; next: unknown };

const isEffectNode = (value: unknown): value is EffectNode =>
  typeof value === 'object' && value !== null && 'tag' in value && typeof value.tag === 'number' && 'next' in value;

/**
 * Whether React will run `effect` when it commits `fiber`. A hook can hold an
 * effect flagged to run that React dropped by bailing out, so only effects in
 * the fiber's update queue count.
 */
export function isEffectScheduled(fiber: Fiber, effect: object): boolean {
  const queue = fiber.updateQueue;
  if (typeof queue !== 'object' || queue === null || !('lastEffect' in queue)) return false;
  const last = queue.lastEffect;
  if (!isEffectNode(last)) return false;
  let node: EffectNode = last;
  do {
    if (!isEffectNode(node.next)) return false;
    node = node.next;
    if (node === effect) return (node.tag & HOOK_FLAG.HasEffect) !== 0;
  } while (node !== last);
  return false;
}

/** Whether a fiber has a `useEffect` with a non-empty dependency list. */
export function hasPassiveEffectWithDeps(fiber: Fiber): boolean {
  for (let hook = getFirstHook(fiber); hook; hook = hook.next) {
    const state = describeHook(hook);
    if (state.kind === 'effect' && state.passive && state.deps?.length) return true;
  }
  return false;
}

export type DepsChange = {
  current: ReadonlyArray<unknown>;
  prev: ReadonlyArray<unknown>;
  /** Changed positions, mapped to the new value. */
  diff: Record<string, unknown>;
};

/** One hook whose dependencies or external-store value changed between two renders. */
export type HookChurn =
  | {
      /** `do-effect`: a `useEffect`'s dependencies changed; `effect`: React will run it this commit. */
      type: 'memo' | 'callback' | 'do-effect' | 'effect';
      /** Position in the component's hook list, counting every stored hook from 0. */
      hookIndex: number;
      callback: unknown;
      deps: DepsChange;
    }
  | { type: 'syncExternalStore'; hookIndex: number; snapshot: { prev: unknown; next: unknown } };

export type HookChurnOptions = {
  /** Also compare `useLayoutEffect` and `useInsertionEffect`. Off by default. */
  layoutEffects?: boolean;
  /**
   * Report a memo inside `useSyncExternalStoreWithSelector` whose only changed
   * inputs are the selector or equality function. Off by default: react-redux
   * documents inline selectors as supported and they never cause a render.
   */
  selectorMemos?: boolean;
};

// `useSyncExternalStoreWithSelector` takes the selector and equality function at these positions.
const SELECTOR_ONLY_DEPS = new Set(['2', '3']);

type EffectState = { tag: number; create: unknown; deps: Deps };

// Allocation-free readers for the churn loop, which runs for every hook of every rendered component.
const asEffect = (state: unknown): EffectState | null =>
  typeof state === 'object' && state !== null &&
  'tag' in state && typeof state.tag === 'number' &&
  'create' in state && 'deps' in state && isDeps(state.deps)
    ? (state as EffectState)
    : null;

const asMemo = (state: unknown): readonly [unknown, Deps] | null =>
  Array.isArray(state) && state.length === 2 && isDeps(state[1]) ? (state as [unknown, Deps]) : null;

const depsChanged = (next: ReadonlyArray<unknown>, prev: ReadonlyArray<unknown>): boolean => {
  for (let index = 0; index < next.length; index += 1) if (!Object.is(next[index], prev[index])) return true;
  return false;
};

/**
 * Compares a rendered fiber's hooks with an earlier snapshot of the same
 * component. Reports passive effects and memoized values whose dependencies
 * changed, plus `useSyncExternalStore` values that changed. Costs O(hooks) and
 * allocates only for reported churn.
 */
export function findHookChurn(previous: HookSnapshot, fiber: Fiber, options: HookChurnOptions = {}): HookChurn[] {
  const churn: HookChurn[] = [];
  let hook = getFirstHook(fiber);
  for (let hookIndex = 0; hook && hookIndex < previous.states.length; hookIndex += 1, hook = hook.next) {
    const prevState = previous.states[hookIndex];
    const state = hook.memoizedState;
    // React keeps the same state object for a memo with equal deps and for unchanged state.
    if (state === prevState) continue;
    const queue = hook.queue;
    if (typeof queue === 'object' && queue !== null) {
      if ('getSnapshot' in queue && !Object.is(prevState, state)) {
        churn.push({ type: 'syncExternalStore', hookIndex, snapshot: { prev: prevState, next: state } });
      }
      continue;
    }
    const effect = asEffect(state);
    if (effect) {
      if ((effect.tag & HOOK_FLAG.Passive) === 0 && !options.layoutEffects) continue;
      const prev = asEffect(prevState)?.deps;
      if (!effect.deps || !prev || !depsChanged(effect.deps, prev)) continue;
      const deps = { current: effect.deps, prev, diff: diffDeps(effect.deps, prev) };
      churn.push({ type: 'do-effect', hookIndex, callback: effect.create, deps });
      if (isEffectScheduled(fiber, effect)) churn.push({ type: 'effect', hookIndex, callback: effect.create, deps });
      continue;
    }
    const memo = asMemo(state);
    const prev = memo && asMemo(prevState)?.[1];
    if (!memo || !memo[1] || !prev || !depsChanged(memo[1], prev)) continue;
    const diff = diffDeps(memo[1], prev);
    if (!options.selectorMemos && Object.keys(diff).every(index => SELECTOR_ONLY_DEPS.has(index)) && isSelectorMemo(hook)) continue;
    const deps = { current: memo[1], prev, diff };
    churn.push({ type: typeof memo[0] === 'function' ? 'callback' : 'memo', hookIndex, callback: memo[0], deps });
  }
  return churn;
}
