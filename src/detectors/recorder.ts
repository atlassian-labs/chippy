// Remembers the last hook snapshot of every covered fiber and reports what
// changed when a commit re-renders it. The building block for detectors that
// compare one render of a component with its previous one.
import { type Fiber, type FiberRoot, getFiberName, matchesName } from './fiber';
import { type HookChurn, type HookChurnOptions, type HookSnapshot, findHookChurn, snapshotHooks } from './hooks';
import { type Scope, walkScope } from './scope';

export type HookRecorderOptions = Scope & {
  /** Leave out components whose display name contains a string or matches a regular expression. */
  ignore?: ReadonlyArray<string | RegExp>;
  churn?: HookChurnOptions;
};

/** A covered component that rendered since the recorder last saw it. */
export type RecordedRender = {
  fiber: Fiber;
  /** The closest component above `fiber`. */
  owner: Fiber | null;
  name: string;
  /** True when the recorder had no snapshot of the component, so there is nothing to compare. */
  mounted: boolean;
  churn: HookChurn[];
};

export type HookRecorder = {
  /** Snapshots covered fibers in `root` without reporting them. */
  baseline: (root: FiberRoot) => void;
  /**
   * Snapshots covered fibers in `root` that rendered since their last snapshot
   * and reports them. Walks the whole root, so it can be called at any time.
   */
  record: (root: FiberRoot) => RecordedRender[];
  /**
   * Like `record`, but walks only the subtrees this commit reconciled. Call it
   * from `onCommit` for every commit of `root`; a skipped commit's renders are missed.
   */
  recordCommit: (root: FiberRoot) => RecordedRender[];
  /** Whether the recorder has a snapshot of this fiber. */
  has: (fiber: Fiber) => boolean;
  /** Whether a component name is left out by `ignore`. */
  ignores: (name: string) => boolean;
  /** Forgets every snapshot. */
  reset: () => void;
};

export function createHookRecorder(options: HookRecorderOptions = {}): HookRecorder {
  const { ignore = [], churn: churnOptions, ...scope } = options;
  let seen = new WeakMap<Fiber, HookSnapshot>();
  const ignores = (name: string) => ignore.some(matcher => matchesName(matcher, name));

  const visit = (root: FiberRoot, report: boolean, reconciledOnly = false): RecordedRender[] => {
    const renders: RecordedRender[] = [];
    walkScope(root, scope, (fiber, owner) => {
      // React keeps two copies of each fiber and alternates between them.
      const previous = seen.get(fiber) ?? (fiber.alternate ? seen.get(fiber.alternate) : undefined);
      if (previous && previous.head === fiber.memoizedState) return;
      const snapshot = snapshotHooks(fiber);
      seen.set(fiber, snapshot);
      if (fiber.alternate) seen.set(fiber.alternate, snapshot);
      const name = getFiberName(fiber);
      if (!report || ignores(name)) return;
      renders.push({
        fiber, owner, name, mounted: !previous,
        churn: previous ? findHookChurn(previous, fiber, churnOptions) : [],
      });
    }, { reconciledOnly });
    return renders;
  };

  return {
    baseline: root => { visit(root, false); },
    record: root => visit(root, true),
    recordCommit: root => visit(root, true, true),
    has: fiber => seen.has(fiber),
    ignores,
    reset: () => { seen = new WeakMap(); },
  };
}
