// A commit source over `__REACT_DEVTOOLS_GLOBAL_HOOK__`. Keeps every handler
// already on the hook (the DevTools extension, Avalanche, the Chippy shim)
// working, and adds no React imports, so it can load before react-dom.
import type { Fiber, FiberRoot } from './fiber';

/** The subset of `__REACT_DEVTOOLS_GLOBAL_HOOK__` that react-dom and detectors use. */
export type ReactDevToolsHook = {
  supportsFiber: boolean;
  renderers: Map<number, unknown>;
  inject: (renderer: unknown) => number;
  getFiberRoots?: (rendererId: number) => Set<FiberRoot>;
  onCommitFiberRoot: (rendererId: number, root: FiberRoot, ...rest: unknown[]) => void;
  onCommitFiberUnmount: (rendererId: number, fiber: Fiber) => void;
  onPostCommitFiberRoot?: (rendererId: number, root: FiberRoot) => void;
};

export type CommitObserver = {
  onCommit?: (root: FiberRoot) => void;
  /** Called for every deleted fiber before React detaches it, so `fiber.return` is intact. */
  onUnmount?: (fiber: Fiber) => void;
};

export type CommitSource = {
  /** Mounted roots: those React DevTools tracks plus those committed since connecting. */
  roots: () => FiberRoot[];
  /**
   * Whether React reports to the hook: a renderer registered or a root committed.
   * React registers only with a hook that existed before react-dom evaluated.
   */
  isConnected: () => boolean;
  /** Adds an observer and returns a function that removes it. */
  observe: (observer: CommitObserver) => () => void;
};

type HookGlobal = typeof globalThis & { __REACT_DEVTOOLS_GLOBAL_HOOK__?: ReactDevToolsHook };

/**
 * Defines a minimal `__REACT_DEVTOOLS_GLOBAL_HOOK__` unless one already exists,
 * and returns the hook in use. react-dom reads the hook once, while its module
 * evaluates, so call this before react-dom loads. `@atlassian/chippy/bootstrap`
 * does the same as a side-effect import.
 */
export function installReactDevToolsHook(): ReactDevToolsHook {
  const global = globalThis as HookGlobal;
  const existing = global.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  if (existing) return existing;
  const renderers = new Map<number, unknown>();
  const hook: ReactDevToolsHook = {
    supportsFiber: true,
    renderers,
    inject(renderer) {
      const id = renderers.size + 1;
      renderers.set(id, renderer);
      return id;
    },
    onCommitFiberRoot: () => undefined,
    onCommitFiberUnmount: () => undefined,
    onPostCommitFiberRoot: () => undefined,
  };
  global.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
  return hook;
}

const isMounted = (root: FiberRoot): boolean => {
  const state = root?.current?.memoizedState;
  return typeof state === 'object' && state !== null && 'element' in state && state.element != null;
};

const sources = new WeakMap<ReactDevToolsHook, CommitSource>();

/**
 * Subscribes to React commits through the DevTools hook. One source exists per
 * hook. Its handlers are chained in front of the hook's current ones while at
 * least one observer is attached, and removed when the last observer leaves,
 * unless another tool chained on top since, in which case they stay as a
 * pass-through so that tool keeps its predecessor.
 */
export function connectReactDevTools(hook: ReactDevToolsHook = installReactDevToolsHook()): CommitSource {
  const existing = sources.get(hook);
  if (existing) return existing;

  const committed = new Set<FiberRoot>();
  const observers = new Set<CommitObserver>();
  let chained: { commit: ReactDevToolsHook['onCommitFiberRoot']; unmount: ReactDevToolsHook['onCommitFiberUnmount'] } | null = null;

  const attach = () => {
    const previousCommit = hook.onCommitFiberRoot;
    const previousUnmount = hook.onCommitFiberUnmount;
    const commit: ReactDevToolsHook['onCommitFiberRoot'] = function chippyDetectorsCommit(this: unknown, ...args) {
      previousCommit?.apply(this, args);
      const root = args[1];
      if (isMounted(root)) committed.add(root);
      else committed.delete(root);
      for (const observer of [...observers]) observer.onCommit?.(root);
    };
    const unmount: ReactDevToolsHook['onCommitFiberUnmount'] = function chippyDetectorsUnmount(this: unknown, ...args) {
      previousUnmount?.apply(this, args);
      for (const observer of [...observers]) observer.onUnmount?.(args[1]);
    };
    hook.onCommitFiberRoot = commit;
    hook.onCommitFiberUnmount = unmount;
    chained = { commit, unmount };
    return { previousCommit, previousUnmount };
  };

  let previous: ReturnType<typeof attach> | null = null;
  const detach = () => {
    if (!chained || !previous) return;
    // Restore only when no other tool chained on top of ours since attaching.
    if (hook.onCommitFiberRoot === chained.commit && hook.onCommitFiberUnmount === chained.unmount) {
      hook.onCommitFiberRoot = previous.previousCommit;
      hook.onCommitFiberUnmount = previous.previousUnmount;
      chained = null;
      previous = null;
    }
  };

  const source: CommitSource = {
    roots() {
      const all = new Set<FiberRoot>(committed);
      hook.renderers?.forEach((_, id) => hook.getFiberRoots?.(id)?.forEach(root => {
        if (isMounted(root)) all.add(root);
      }));
      return [...all];
    },
    // React Refresh can define the hook with an `inject` that does not fill `renderers`.
    isConnected: () => (hook.renderers?.size ?? 0) > 0 || source.roots().length > 0,
    observe(observer) {
      observers.add(observer);
      if (!chained) previous = attach();
      return () => {
        observers.delete(observer);
        if (observers.size === 0) detach();
      };
    },
  };
  sources.set(hook, source);
  return source;
}
