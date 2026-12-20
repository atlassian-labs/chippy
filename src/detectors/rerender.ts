// Forced re-renders that work with production React. Production builds lack
// the DevTools `scheduleUpdate` API, so a re-render goes through one real
// state update (the trigger) and lane marking on the fibers to re-run.
import { FIBER_TAG, type Fiber, type FiberRoot, forEachFiber } from './fiber';
import { type Scope, walkScope } from './scope';

/**
 * Runs `schedule`, which must queue an update on `fiber`, and returns the lane
 * React picked. Reading it at runtime avoids depending on lane values, which
 * differ between React versions. Returns 0 when nothing was scheduled.
 */
export function readScheduledLane(fiber: Fiber, schedule: () => void): number {
  const lanesOf = () => fiber.lanes | (fiber.alternate?.lanes ?? 0);
  const before = lanesOf();
  schedule();
  const after = lanesOf();
  return (after & ~before) || (after & -after);
}

/**
 * Makes React re-run a function component in the render for `lane`, which must
 * already be scheduled on the root. With unchanged props, state and context,
 * React keeps the recomputed hooks but bails out of the output and effects, as
 * DevTools `scheduleUpdate` does. Unlike `scheduleUpdate`, this also works with
 * production React.
 */
export function markFiberForRender(fiber: Fiber, lane: number): void {
  fiber.lanes |= lane;
  if (fiber.alternate) fiber.alternate.lanes |= lane;
  for (let parent = fiber.return; parent; parent = parent.return) {
    const { alternate } = parent;
    if ((parent.childLanes & lane) !== 0 && (!alternate || (alternate.childLanes & lane) !== 0)) return;
    parent.childLanes |= lane;
    if (alternate) alternate.childLanes |= lane;
  }
}

/** The first class component fiber under `root`, a trigger that `forceUpdate` can schedule. */
export function findClassComponentFiber(root: FiberRoot): Fiber | null {
  let found: Fiber | null = null;
  forEachFiber(root, fiber => {
    if (fiber.tag !== FIBER_TAG.ClassComponent) return true;
    found = fiber;
    return false;
  });
  return found;
}

/** Schedules an update on a class component fiber through its instance. */
export function forceUpdateFiber(fiber: Fiber): void {
  const instance = fiber.stateNode as { forceUpdate?: () => void } | null;
  if (typeof instance?.forceUpdate === 'function') instance.forceUpdate();
}

/** A fiber that can schedule an update, and the call that schedules it. */
export type RenderTrigger = { fiber: Fiber; schedule: () => void };

/**
 * Schedules `trigger` and marks every fiber `scope` covers in `root` for the
 * same render. Returns how many fibers were marked, or -1 when the trigger
 * scheduled nothing. Call inside react-dom's `flushSync` to render now.
 */
export function rerenderScope(root: FiberRoot, scope: Scope, trigger: RenderTrigger): number {
  const lane = readScheduledLane(trigger.fiber, trigger.schedule);
  if (!lane) return -1;
  let marked = 0;
  walkScope(root, scope, fiber => {
    markFiberForRender(fiber, lane);
    marked += 1;
  });
  return marked;
}
