import { isComponentFiber, type Fiber } from './internals';

// A deletion root from `parent.deletions` keeps its `.sibling` link into the
// old child list, and that sibling is usually still mounted. Every walk here
// visits the root and its descendants only: it follows `.sibling` below the
// root and never from the root itself.

/** Calls `visit` for each child of `fiber`, in order. */
export function forEachChild(fiber: Fiber, visit: (child: Fiber) => void): void {
  for (let child = fiber.child; child; child = child.sibling) visit(child);
}

/** Returns the first component fiber in `root`'s subtree in document order, including `root`. */
export function firstComponentInSubtree(root: Fiber): Fiber | null {
  const stack: Fiber[] = [root];
  while (stack.length) {
    const f = stack.pop()!;
    if (isComponentFiber(f.tag)) return f;
    const children: Fiber[] = [];
    forEachChild(f, child => children.push(child));
    for (let i = children.length - 1; i >= 0; i--) stack.push(children[i]);
  }
  return null;
}

/**
 * Counts component fibers in `root`'s subtree, and the branches they form: a
 * branch starts at a component whose nearest walked parent is not a component.
 */
export function countComponentSubtree(
  root: Fiber | null,
  parentIsComponent = false,
): { components: number; subtrees: number } {
  if (!root) return { components: 0, subtrees: 0 };
  const isComponent = isComponentFiber(root.tag);
  let components = isComponent ? 1 : 0;
  let subtrees = isComponent && !parentIsComponent ? 1 : 0;
  forEachChild(root, child => {
    const counts = countComponentSubtree(child, isComponent);
    components += counts.components;
    subtrees += counts.subtrees;
  });
  return { components, subtrees };
}
