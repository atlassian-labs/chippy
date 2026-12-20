/**
 * Counts the fibers React worked on in one commit, including the components it
 * visited and then skipped (bailouts).
 *
 * The render counts elsewhere in Avalanche read the PerformedWork flag, so they
 * see only components that re-rendered. React also visits components that
 * bail out: a memo row whose props did not change, or every sibling of the one
 * row a store update touched. In a flat list of N rows, that bailout walk is
 * O(N) per update even when one row renders, so it can cost more than the
 * renders themselves.
 *
 * Method: React builds the next tree by cloning the fibers it works on. A
 * fiber it skips entirely keeps the same child object as its alternate (the
 * tree before this commit); a fiber whose children React visited has new child
 * objects. Walking down only where `fiber.child !== fiber.alternate.child`
 * reaches exactly the fibers this render processed, keeps no state between
 * commits, and costs O(fibers visited), not O(tree).
 *
 * The idea of reading work from fiber identity, and the split into rendered,
 * bailed-out, and host fibers, come from Mark Erikson's React update cost
 * model (reduxjs/react-redux-benchmarks, costmodel/). His counter keeps the
 * previous committed tree in a Set; this version compares child pointers
 * instead, which needs no cleanup on unmount and works per root.
 *
 * fiber-work.react-loop.test.ts checks these counts against React's own work
 * loop (counted beginWork and bailoutOnAlreadyFinishedWork calls).
 *
 * Limits: only committed work is visible. Render work React started and threw
 * away (interrupted concurrent renders) never reaches the committed tree.
 */

import { PerformedWork, Update, isComponentFiber, type Fiber } from './internals';

/** Work one commit did, counted from the committed fiber tree. */
export interface FiberWork {
  /** Every fiber this render processed: components, host nodes, and React internals. */
  visited: number;
  /** Component fibers React visited without re-rendering them. */
  bailouts: number;
  /** Host element and text fibers React visited. */
  hostVisited: number;
  /** Host fibers React flagged for a DOM update. React 19 flags any host whose props object changed. */
  hostUpdates: number;
}

// MemoComponent wraps the component it memoizes in a separate child fiber.
const MEMO_COMPONENT = 14;
const HOST_TAGS = new Set([5, 6, 26, 27]); // HostComponent, HostText, HostHoistable, HostSingleton

/** True when React produced new child fibers for this fiber in this render. */
function childrenVisited(fiber: Fiber): boolean {
  return !fiber.alternate || fiber.child !== fiber.alternate.child;
}

export function countFiberWork(root: Fiber): FiberWork {
  const work: FiberWork = { visited: 0, bailouts: 0, hostVisited: 0, hostUpdates: 0 };
  const stack: Fiber[] = [root];
  while (stack.length > 0) {
    const fiber = stack.pop()!;
    const descend = childrenVisited(fiber);
    work.visited++;
    if (isComponentFiber(fiber.tag)) {
      // A memo wrapper whose inner component was visited is not the bailout:
      // the inner fiber records whether it rendered or bailed out.
      // eslint-disable-next-line no-bitwise -- React fiber flags are bitmasks
      const rendered = (fiber.flags & PerformedWork) !== 0;
      if (!rendered && !(fiber.tag === MEMO_COMPONENT && descend && fiber.child)) work.bailouts++;
    } else if (HOST_TAGS.has(fiber.tag)) {
      work.hostVisited++;
      // eslint-disable-next-line no-bitwise
      if (fiber.alternate && (fiber.flags & Update) !== 0) work.hostUpdates++;
    }
    if (!descend) continue;
    for (let child = fiber.child; child; child = child.sibling) stack.push(child);
  }
  return work;
}
