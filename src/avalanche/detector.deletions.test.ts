import { afterEach, describe, expect, it } from 'vitest';
import { createAvalancheDetector } from './detector';
import { ChildDeletion, PerformedWork, type Fiber } from './internals';

// Unmount counting walks each deletion root from `parent.deletions`. React
// leaves the root's `.sibling` pointing at the next fiber of the old child
// list, which is usually still mounted. These tests delete one child among
// live siblings and check that only the deleted subtree is counted.

const CS_UNMOUNTED_COMPONENTS = 8;
const CS_UNMOUNTED_SUBTREES = 9;

const runtime = globalThis as any;
const previousHook = runtime.__REACT_DEVTOOLS_GLOBAL_HOOK__;
let detector: ReturnType<typeof createAvalancheDetector> | null = null;

afterEach(() => {
  detector?.uninstall();
  detector = null;
  runtime.__REACT_DEVTOOLS_GLOBAL_HOOK__ = previousHook;
});

function fiber(tag: number, type: unknown, props: Record<string, unknown> | string = {}): Fiber {
  return {
    tag, type, flags: 0, subtreeFlags: 0,
    child: null, sibling: null, return: null,
    memoizedState: null, memoizedProps: props, alternate: null, deletions: null,
  } as unknown as Fiber;
}

function component(name: string): Fiber {
  const type = { [name]: function () { return null; } }[name];
  return fiber(0, type);
}

function host(tag: string, props: Record<string, unknown> = {}): Fiber {
  return fiber(5, tag, props);
}

function link(parent: Fiber, ...children: Fiber[]): Fiber {
  parent.child = children[0] ?? null;
  children.forEach((child, i) => {
    child.return = parent;
    child.sibling = children[i + 1] ?? null;
  });
  return parent;
}

/** Commits `parent` with `deleted` in its deletion list and returns the report. */
function commitDeletion(parent: Fiber, deleted: Fiber) {
  const hook: any = { onCommitFiberRoot() {}, onCommitFiberUnmount() {} };
  runtime.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
  detector = createAvalancheDetector({ historySize: 20 });
  detector.install();
  parent.flags = PerformedWork | ChildDeletion;
  (parent as any).deletions = [deleted];
  hook.onCommitFiberRoot(1, { current: parent, memoizedUpdaters: new Set([parent]) });
  return detector.report(20, 'effect') as any;
}

describe('Avalanche deletion walk', () => {
  it('counts only the deleted subtree when the deletion root still links to live siblings', () => {
    // Parent renders [Removed, Kept]; Removed is deleted, Kept stays mounted.
    const removed = link(
      component('Removed'),
      link(component('RemovedA'), host('div', { 'data-testid': 'removed.body' })),
      component('RemovedB'),
    );
    const kept = link(component('Kept'), link(host('section'), component('KeptLeaf'), link(host('span'))));
    const parent = link(component('Parent'), removed, kept);

    const report = commitDeletion(parent, removed);

    // Removed + RemovedA + RemovedB. Siblings below the root are still walked.
    expect(report.commitStats[1][CS_UNMOUNTED_COMPONENTS]).toBe(3);
    expect(report.commitStats[1][CS_UNMOUNTED_SUBTREES]).toBe(1);
    const samples = report.unmountsByCommit[1] as Array<{ name: string; count: number; host: { elements: number; tagsTop: Array<[string, number]> } }>;
    expect(samples.map(s => s.name)).not.toContain('Kept');
    expect(samples.map(s => s.name)).not.toContain('KeptLeaf');
    for (const sample of samples.filter(s => s.name === 'Removed')) {
      expect(sample.count).toBe(3);
      expect(sample.host.elements).toBe(1);
      expect(sample.host.tagsTop).toEqual([['div', 1]]);
    }
  });

  it('labels a host-wrapped deletion root from its own subtree, not from a live sibling', () => {
    // Parent renders [<aside><Wrapped/></aside>, Kept]; the <aside> is deleted.
    const wrapper = link(host('aside'), component('Wrapped'));
    const kept = link(component('Kept'), link(component('KeptLeaf'), host('span')));
    const parent = link(component('Parent'), wrapper, kept);

    const report = commitDeletion(parent, wrapper);

    expect(report.commitStats[1][CS_UNMOUNTED_COMPONENTS]).toBe(1);
    expect(report.commitStats[1][CS_UNMOUNTED_SUBTREES]).toBe(1);
    type Sample = { name: string; count: number; host: { elements: number; tagsTop: Array<[string, number]> } };
    const samples = report.unmountsByCommit[1] as Sample[];
    // One root-level sample (host summary from the <aside>) and one branch-start
    // sample for Wrapped; both name Wrapped and neither sees the live sibling.
    expect(samples.map(s => s.name)).toEqual(['Wrapped', 'Wrapped']);
    for (const sample of samples) expect(sample.count).toBe(1);
    expect(samples.flatMap(s => s.host.tagsTop)).toEqual([['aside', 1]]);
  });

  it('counts a host-wrapped deletion with no component descendants as zero unmounts', () => {
    const wrapper = link(host('ul'), host('li'));
    const kept = component('Kept');
    const parent = link(component('Parent'), wrapper, kept);

    const report = commitDeletion(parent, wrapper);

    expect(report.commitStats[1][CS_UNMOUNTED_COMPONENTS]).toBe(0);
    expect(report.commitStats[1][CS_UNMOUNTED_SUBTREES]).toBe(0);
    expect(report.unmountsByCommit[1] ?? []).toEqual([]);
  });
});
