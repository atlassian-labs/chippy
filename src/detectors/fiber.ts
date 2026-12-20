// The parts of React's internal fiber that detectors read or write, and the
// structural helpers every detector needs. Shapes are shared by React 18 and 19.
import { readComponentName } from '../chippy-bridge/component-origin';

/**
 * A React fiber, reduced to the fields Chippy's helpers read or write. Value
 * fields are `any` so one fiber type is accepted by every helper this module
 * exports, whichever slice of the fiber each one reads.
 */
export type Fiber = {
  tag: number;
  key: string | null;
  elementType: any;
  type: any;
  stateNode: any;
  /** The first hook for function components, the state for class components. */
  memoizedState: any;
  memoizedProps: any;
  pendingProps: any;
  /** For function components, holds the effects that run in the next commit. */
  updateQueue: any;
  flags: number;
  subtreeFlags: number;
  lanes: number;
  childLanes: number;
  index: number;
  alternate: Fiber | null;
  return: Fiber | null;
  child: Fiber | null;
  sibling: Fiber | null;
  deletions?: Fiber[] | null;
  /** The contexts this fiber read during its last render. */
  dependencies?: any;
  /** Development builds only. */
  _debugOwner?: Fiber | null;
  _debugSource?: any;
  _debugStack?: any;
  _debugHookTypes?: string[];
};

/** One entry in a function component's hook list. */
export type Hook = {
  memoizedState: any;
  baseState: any;
  baseQueue: any;
  /** The update queue of `useState`, `useReducer`, and `useSyncExternalStore`; null otherwise. */
  queue: any;
  next: Hook | null;
};

/** A committed React root, as passed to `onCommitFiberRoot`. */
export type FiberRoot = {
  current: Fiber;
};

/** A component, or its display name, that a detector option points at. */
export type ComponentTarget = string | ((...args: any[]) => unknown) | object;

/** Fiber tags that are stable across React 18 and 19. */
export const FIBER_TAG = {
  FunctionComponent: 0,
  ClassComponent: 1,
  HostRoot: 3,
  HostComponent: 5,
  HostText: 6,
  ContextProvider: 10,
  ForwardRef: 11,
  SuspenseComponent: 13,
  MemoComponent: 14,
  SimpleMemoComponent: 15,
  Offscreen: 22,
  LegacyHidden: 23,
} as const;

const isHook = (value: unknown): value is Hook =>
  typeof value === 'object' && value !== null && 'next' in value && 'queue' in value;

/** The head of a function component's hook list, or null for any other fiber. */
export function getFirstHook(fiber: Fiber): Hook | null {
  if (
    fiber.tag !== FIBER_TAG.FunctionComponent &&
    fiber.tag !== FIBER_TAG.ForwardRef &&
    fiber.tag !== FIBER_TAG.SimpleMemoComponent
  ) {
    return null;
  }
  return isHook(fiber.memoizedState) ? fiber.memoizedState : null;
}

/** Whether `name` contains a string matcher or satisfies a regular expression. */
export function matchesName(matcher: string | RegExp, name: string): boolean {
  if (typeof matcher === 'string') return name.includes(matcher);
  return matcher instanceof RegExp && matcher.test(name);
}

const isTarget = (target: unknown, type: unknown): boolean =>
  typeof target === 'string' ? target === readComponentName(type) : target === type;

const rendersTarget = (target: unknown, fiber: Fiber): boolean =>
  fiber.elementType != null && typeof fiber.elementType !== 'string' &&
  (isTarget(target, fiber.elementType) || isTarget(target, fiber.type));

/** Whether a fiber renders `target`, given as a component or its exact display name. */
export function matchesComponent(target: ComponentTarget, fiber: Fiber): boolean {
  return (
    rendersTarget(target, fiber) ||
    // `memo(Component)` renders `Component` as a separate child fiber that holds the hooks.
    (fiber.return?.tag === FIBER_TAG.MemoComponent && rendersTarget(target, fiber.return))
  );
}

/** Whether a fiber is inside a hidden `Offscreen` or `LegacyHidden` subtree boundary. */
export function isHiddenBoundary(fiber: Fiber): boolean {
  return (
    (fiber.tag === FIBER_TAG.Offscreen || fiber.tag === FIBER_TAG.LegacyHidden) &&
    fiber.memoizedState !== null
  );
}

/**
 * Finds the committed function component that holds `state` in one of its
 * hooks. A component can locate its own fiber by storing a unique object with
 * `useState` and searching for it.
 */
export function findHookOwner(roots: Iterable<FiberRoot>, state: unknown): { root: FiberRoot; fiber: Fiber } | null {
  for (const root of roots) {
    let found: Fiber | null = null;
    forEachFiber(root, fiber => {
      for (let hook = getFirstHook(fiber); hook; hook = hook.next) {
        if (hook.memoizedState === state) {
          found = fiber;
          return false;
        }
      }
      return true;
    });
    if (found) return { root, fiber: found };
  }
  return null;
}

/** Depth-first visit of every fiber under `root`, including host fibers. Return `false` to stop. */
export function forEachFiber(root: FiberRoot, visit: (fiber: Fiber) => boolean | void): void {
  const stack: Fiber[] = [root.current];
  for (let fiber = stack.pop(); fiber; fiber = stack.pop()) {
    if (visit(fiber) === false) return;
    for (let child = fiber.child; child; child = child.sibling) stack.push(child);
  }
}
