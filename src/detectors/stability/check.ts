// A stability check built only from the public detector pieces: settle on a
// quiet window, re-render every covered component once with equal inputs,
// and report every hook whose dependencies changed in that one commit.
import { type CommitSource, connectReactDevTools } from '../devtools-hook';
import { type Fiber, type FiberRoot, findHookOwner, getFiberName, getOwnerFiber } from '../fiber';
import { hasPassiveEffectWithDeps, type HookChurn } from '../hooks';
import { createHookRecorder, type HookRecorder, type RecordedRender } from '../recorder';
import { findClassComponentFiber, forceUpdateFiber, rerenderScope, type RenderTrigger } from '../rerender';
import { type Scope, walkScope } from '../scope';
import type { StabilityCheck, StabilityCheckOptions, StabilityCheckResult, UpdateEvent } from './types';

const NOT_CONNECTED =
  'React did not register with __REACT_DEVTOOLS_GLOBAL_HOOK__. Import @atlassian/chippy/bootstrap, ' +
  'or call installReactDevToolsHook(), before react-dom loads.';

/**
 * A component that anchors the check: its descendants are covered and its
 * state update triggers the re-render. `token` is a value the component holds
 * in a hook, so the check can find its fiber.
 */
export type StabilityAnchor = {
  token: unknown;
  /** Schedules a state update on the anchor; with `cascade`, it also hands its children new props. */
  nudge: (cascade: boolean) => void;
};

export type StabilityCheckConfig = {
  /** react-dom's `flushSync`, from the same copy of react-dom the page renders with. */
  flushSync: (callback: () => void) => void;
  source?: CommitSource;
};

export type StabilityChecker = {
  check: StabilityCheck;
  /** Covers only the anchor's descendants until the returned function is called. */
  bind: (anchor: StabilityAnchor) => () => void;
};

type Recording = {
  scope: Scope;
  recorder: HookRecorder;
  anchor: { fiber: Fiber; root: FiberRoot; nudge: StabilityAnchor['nudge'] } | null;
  events: UpdateEvent[];
  rendered: Set<string>;
  unmounted: Set<unknown>;
  failures: unknown[];
};

const delay = async (ms: number) => {
  // Two timeouts give macrotasks queued by the first one room to run.
  await new Promise(resolve => setTimeout(resolve, ms));
  await new Promise(resolve => setTimeout(resolve, ms));
};

function toUpdateEvent(churn: HookChurn, render: RecordedRender): UpdateEvent {
  const component = render.fiber.elementType;
  const parentLocation = getFiberName(render.owner);
  if (churn.type === 'syncExternalStore') {
    return { type: churn.type, at: render.name, hookIndex: churn.hookIndex, event: { component, parentLocation, snapshot: churn.snapshot } };
  }
  return {
    type: churn.type, at: render.name, hookIndex: churn.hookIndex,
    event: { component, parentLocation, callback: churn.callback, deps: churn.deps },
  };
}

/**
 * Creates a stability check. Unbound, it covers every mounted root and needs a
 * class component in each root to trigger the re-render: production React has
 * no API to re-render a function component from outside. Bind an anchor, such
 * as the `StabilityRender` from `@atlassian/chippy/detectors/react`, to cover
 * any function component tree.
 */
export function createStabilityCheck({ flushSync, source = connectReactDevTools() }: StabilityCheckConfig): StabilityChecker {
  let bound: StabilityAnchor | null = null;

  const coveredRoots = (recording: Recording): FiberRoot[] =>
    recording.anchor ? [recording.anchor.root] : source.roots();

  const record = (recording: Recording, root: FiberRoot) => {
    if (recording.anchor && root !== recording.anchor.root) return;
    for (const render of recording.recorder.recordCommit(root)) {
      recording.rendered.add(render.name);
      for (const churn of render.churn) recording.events.push(toUpdateEvent(churn, render));
    }
  };

  const recordUnmount = (recording: Recording, fiber: Fiber) => {
    const component = fiber.elementType;
    const at = getFiberName(fiber);
    if (
      !recording.recorder.has(fiber) || recording.unmounted.has(component) ||
      !hasPassiveEffectWithDeps(fiber) || recording.recorder.ignores(at)
    ) return;
    recording.unmounted.add(component);
    recording.events.push({ type: 'unmount', at, event: { component, parentLocation: getFiberName(getOwnerFiber(fiber)) } });
  };

  const start = (options: StabilityCheckOptions): Recording => {
    if (!source.isConnected()) throw new Error(NOT_CONNECTED);
    let anchor: Recording['anchor'] = null;
    if (bound) {
      const owner = findHookOwner(source.roots(), bound.token);
      if (!owner) throw new Error('StabilityCheck: the anchor is bound but not committed to a React root');
      anchor = { ...owner, nudge: bound.nudge };
    }
    const scope: Scope = { anchor: anchor?.fiber ?? null, tree: options.tree, focus: options.focus, stop: options.stop };
    const recording: Recording = {
      scope, anchor,
      recorder: createHookRecorder({ ...scope, ignore: options.ignoreComponents }),
      events: [], rendered: new Set(), unmounted: new Set(), failures: [],
    };
    for (const root of coveredRoots(recording)) recording.recorder.baseline(root);
    return recording;
  };

  const rerender = (recording: Recording, options: StabilityCheckOptions): number => {
    const { anchor, scope } = recording;
    const cascade = !options.focus && !options.tree;
    let rendered = 0;
    flushSync(() => {
      for (const root of coveredRoots(recording)) {
        const classFiber = anchor ? null : findClassComponentFiber(root);
        const trigger: RenderTrigger | null = anchor
          ? { fiber: anchor.fiber, schedule: () => anchor.nudge(cascade) }
          : classFiber && { fiber: classFiber, schedule: () => forceUpdateFiber(classFiber) };
        const marked = trigger ? rerenderScope(root, scope, trigger) : -1;
        if (marked < 0) {
          let covered: string | null = null;
          walkScope(root, scope, fiber => { covered ??= getFiberName(fiber); });
          if (covered) {
            throw new Error(
              `StabilityCheck: cannot re-render the root containing ${covered}, so it would go unchecked. ` +
              'Wrap it in a StabilityRender, or narrow the check with `tree` or `focus`.',
            );
          }
          continue;
        }
        rendered += marked;
      }
    });
    return rendered;
  };

  const check: StabilityCheck = async ({ verificationDelay = 100, ...options } = {}): Promise<StabilityCheckResult> => {
    let unobserve: (() => void) | null = null;
    try {
      const recording = start(options);
      const guard = (fn: () => void) => { try { fn(); } catch (error) { recording.failures.push(error); } };
      unobserve = source.observe({
        onCommit: root => guard(() => record(recording, root)),
        onUnmount: fiber => guard(() => recordUnmount(recording, fiber)),
      });
      await delay(verificationDelay);
      if (recording.failures.length) throw recording.failures[0];
      if (recording.events.length || recording.rendered.size) {
        return { type: 'running', effects: recording.events, rendered: [...recording.rendered] };
      }
      const rendered = rerender(recording, options);
      if (rendered === 0) {
        throw new Error(options.tree || options.focus
          ? 'StabilityCheck: no mounted component matched `tree` or `focus`, so nothing was checked'
          : 'StabilityCheck: no component was re-rendered, so nothing was checked');
      }
      if (recording.failures.length) throw recording.failures[0];
      return recording.events.length ? { type: 'unstable', effects: recording.events } : { type: 'stable' };
    } catch (error) {
      return { type: 'error', error };
    } finally {
      unobserve?.();
    }
  };

  return {
    check,
    bind(anchor) {
      bound = anchor;
      return () => { if (bound === anchor) bound = null; };
    },
  };
}
