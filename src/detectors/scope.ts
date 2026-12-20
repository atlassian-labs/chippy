import { isComponentFiber } from '../avalanche/internals';
import {
  type ComponentTarget,
  type Fiber,
  type FiberRoot,
  getFirstHook,
  isHiddenBoundary,
  matchesComponent,
} from './fiber';

/** Which function components a detector covers. Every field is optional. */
export type Scope = {
  /** Cover only descendants of this fiber (either of its two copies). */
  anchor?: Fiber | null;
  /** Cover only this component and its descendants. */
  tree?: ComponentTarget;
  /** Cover only fibers rendering this component. */
  focus?: ComponentTarget;
  /** Skip this component's subtree. */
  stop?: ComponentTarget;
};

export type WalkOptions = {
  /**
   * Skip subtrees the latest commit did not reconcile. React keeps a bailed-out
   * subtree's child list, so `child === alternate.child` means nothing under
   * the fiber rendered. Use it only from a commit observer that sees every
   * commit: it compares with the previous commit, not with an older walk.
   */
  reconciledOnly?: boolean;
};

type Frame = { fiber: Fiber; inAnchor: boolean; inTree: boolean; owner: Fiber | null };

/**
 * Visits every committed, visible function component with hooks that `scope`
 * covers. `owner` is the closest component above the visited fiber. Costs
 * O(fibers in the root), or with `reconciledOnly`, O(fibers the commit
 * reconciled and their siblings).
 */
export function walkScope(
  root: FiberRoot,
  scope: Scope,
  visit: (fiber: Fiber, owner: Fiber | null) => void,
  { reconciledOnly = false }: WalkOptions = {},
): void {
  const { anchor = null, tree, focus, stop } = scope;
  const stack: Frame[] = [{ fiber: root.current, inAnchor: anchor === null, inTree: !tree, owner: null }];
  for (let frame = stack.pop(); frame; frame = stack.pop()) {
    const { fiber, inAnchor, owner } = frame;
    const skipped = isHiddenBoundary(fiber) || (inAnchor && stop != null && matchesComponent(stop, fiber));
    const inTree = frame.inTree || (tree != null && matchesComponent(tree, fiber));
    if (!skipped && inAnchor && inTree && getFirstHook(fiber) && (focus == null || matchesComponent(focus, fiber))) {
      visit(fiber, owner);
    }
    const childInAnchor = inAnchor || fiber === anchor || fiber.alternate === anchor;
    const childOwner = isComponentFiber(fiber.tag) ? fiber : owner;
    // The fiber itself is still visited above: one that renders no children keeps `child === null`.
    const reused = reconciledOnly && fiber.alternate != null && fiber.child === fiber.alternate.child;
    for (let child = skipped || reused ? null : fiber.child; child; child = child.sibling) {
      stack.push({ fiber: child, inAnchor: childInAnchor, inTree, owner: childOwner });
    }
  }
}
