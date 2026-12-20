import { describe, expect, it } from 'vitest';
import * as detectors from './index';
import type { Fiber, FiberRoot } from './index';

// One public `Fiber` must flow into every exported helper and back out of the
// helpers that return fibers. `tsc` checks this file; the runtime checks the wiring.
function component(type: unknown, partial: Partial<Fiber> = {}): Fiber {
  return {
    tag: 0, key: null, elementType: type, type, stateNode: null, memoizedState: null, memoizedProps: {},
    pendingProps: {}, updateQueue: null, flags: detectors.FIBER_FLAG.PerformedWork, subtreeFlags: 0,
    lanes: 0, childLanes: 0, index: 0, alternate: null, return: null, child: null, sibling: null, ...partial,
  };
}

describe('public detectors surface', () => {
  it('accepts the public fiber type in every fiber helper', () => {
    function App() { return null; }
    function Child() { return null; }
    const root: FiberRoot = { current: component(null, { tag: detectors.FIBER_TAG.HostRoot }) };
    const app = component(App, { return: root.current });
    const child = component(Child, { return: app, _debugOwner: app });
    root.current.child = app;
    app.child = child;

    const named: string = detectors.getComponentName(child);
    const owners: Fiber[] = detectors.getOwnerFibers(child);
    const parents: Fiber[] = detectors.getReturnComponentFibers(child);
    const first: Fiber | null = detectors.firstComponentInSubtree(root.current);
    expect([named, owners.map(detectors.getComponentName), parents.map(detectors.getComponentName)]).toEqual(['Child', ['App'], ['App']]);
    expect(first).toBe(app);

    expect(detectors.countFiberWork(root.current)).toMatchObject({ visited: 3 });
    expect(detectors.countComponentSubtree(root.current)).toEqual({ components: 2, subtrees: 1 });
    expect(detectors.detectHookThrashing(null, child.memoizedState)).toEqual({ effects: [], callbacks: [], memos: [] });
    expect(detectors.didFiberUpdate(child)).toBe(true);
    expect(detectors.getOwnerChain(child).map(entry => entry.name)).toEqual(['App']);
    expect(detectors.describeComponent(child)).toMatchObject({ name: 'Child', ownerStackKind: 'owners' });
    expect(detectors.collectOwnerFibers(child, () => true).fibers).toEqual([app]);
    expect(detectors.getFiberSourceCandidate(child)).toBeNull();
    expect(detectors.describeSuspenseLocation(child)).toBeDefined();
    expect(detectors.collectFiberBoundaries([child, app])).toBeDefined();
    expect(detectors.fiberOnlyHookRecords(child)).toEqual([]);
    expect(detectors.grepFiber(child, /Child/, ['props'], detectors.DEFAULT_GREP_LIMITS, null).hits).toEqual([]);
    expect(detectors.firstElementOf(child)).toBeNull();

    const capture = detectors.captureFiberState({}, {
      getRootFibers: () => [root.current],
      getDisplayName: fiber => detectors.getComponentName(fiber as Fiber),
    });
    expect(capture.fibers.map(entry => entry.name)).toEqual(expect.arrayContaining(['App', 'Child']));
    expect(detectors.compareFiberStates(capture, capture)).toMatchObject({ ok: true });

    const visited: string[] = [];
    detectors.walkScope(root, {}, fiber => { visited.push(detectors.getComponentName(fiber)); });
    expect(visited).toEqual([]);
  });
});
