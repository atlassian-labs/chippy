import React, { memo, useState, useSyncExternalStore } from 'react';
import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { CS_BAILOUTS, CS_HOST_UPDATES, CS_PERFORMED_WORK, CS_VISITED_FIBERS, CS_VISITED_HOST_FIBERS } from './commit-stats-indices';
import { createAvalancheDetector } from './detector';
import { countFiberWork, type FiberWork } from './fiber-work';
import { PerformedWork, isComponentFiber, type Fiber } from './internals';

// React connects to the DevTools hook when react-dom loads, so the hook must
// exist before the imports run.
vi.hoisted(() => {
  (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
    onScheduleFiberRoot() {}, onCommitFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
  };
});

/**
 * Reference counter after Mark Erikson's countHook.js
 * (reduxjs/react-redux-benchmarks, costmodel/app/countHook.js): a fiber that
 * is not in the previous committed tree was visited. It reaches the same
 * fibers by a different route, so agreement checks the child-pointer rule.
 */
function createIdentitySetCounter() {
  const previous = new Set<Fiber>();
  return (root: Fiber) => {
    const visited: Fiber[] = [];
    const stack = [root];
    while (stack.length) {
      const fiber = stack.pop()!;
      if (previous.has(fiber)) continue;
      if (fiber.alternate) previous.delete(fiber.alternate);
      previous.add(fiber);
      visited.push(fiber);
      for (let child = fiber.child; child; child = child.sibling) stack.push(child);
    }
    return visited;
  };
}

function captureCommits() {
  const reference = createIdentitySetCounter();
  const commits: Array<{ work: FiberWork; referenceVisited: number; referenceRendered: number }> = [];
  const hook = (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__;
  hook.onCommitFiberRoot = (_id: number, root: { current: Fiber }) => {
    const visited = reference(root.current);
    commits.push({
      work: countFiberWork(root.current),
      referenceVisited: visited.length,
      // eslint-disable-next-line no-bitwise
      referenceRendered: visited.filter((f) => isComponentFiber(f.tag) && (f.flags & PerformedWork) !== 0).length,
    });
  };
  return commits;
}

function createStore(size: number) {
  let state = Array.from({ length: size }, () => 0);
  const listeners = new Set<() => void>();
  return {
    read: () => state,
    subscribe: (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; },
    bump: (i: number) => { state = state.slice(); state[i]++; listeners.forEach((fn) => fn()); },
  };
}

describe('countFiberWork', () => {
  it('counts the sibling bailouts a one-row store update causes', () => {
    const N = 200;
    const store = createStore(N);
    const Cell = ({ value }: { value: number }) => <span>{value}</span>;
    const Row = memo(({ index }: { index: number }) => {
      const value = useSyncExternalStore(store.subscribe, () => store.read()[index]);
      return <li><Cell value={value} /></li>;
    });
    const List = () => <ul>{Array.from({ length: N }, (_, i) => <Row key={i} index={i} />)}</ul>;
    const commits = captureCommits();
    render(<List />);
    act(() => store.bump(7));

    const update = commits.at(-1)!;
    // List bails out, the parent clones all 200 rows, and 199 of them bail out.
    expect(update.work.bailouts).toBe(200);
    expect(update.referenceRendered).toBe(2); // Row 7 and its Cell
    expect(update.work.hostUpdates).toBe(1); // the <span> text
    expect(update.work.visited).toBe(update.referenceVisited);
  });

  it('stops at memo rows whose props did not change', () => {
    const N = 50;
    let select: (n: number) => void = () => {};
    const Row = memo(({ selected }: { selected: boolean }) => <li><b>{selected ? 'x' : 'o'}</b></li>);
    const List = () => {
      const [current, setCurrent] = useState(0);
      select = setCurrent;
      return <ul>{Array.from({ length: N }, (_, i) => <Row key={i} selected={i === current} />)}</ul>;
    };
    const commits = captureCommits();
    render(<List />);
    act(() => select(1));

    const update = commits.at(-1)!;
    expect(update.referenceRendered).toBe(3); // List, old row, new row
    expect(update.work.bailouts).toBe(N - 2);
    // The bailed-out rows' <li> and <b> are not visited: only the two rendered rows' hosts and the <ul>.
    expect(update.work.hostVisited).toBe(1 + 2 * 2);
    expect(update.work.visited).toBe(update.referenceVisited);
  });

  it('counts a memo wrapper as the bailout only when it stopped the work', () => {
    let bump: () => void = () => {};
    const Inner = ({ n }: { n: number }) => <i>{n}</i>;
    // A custom comparator makes React use the MemoComponent wrapper fiber.
    const Changing = memo(Inner, (a, b) => a.n === b.n);
    const Stable = memo(Inner, () => true);
    const App = () => {
      const [n, setN] = useState(0);
      bump = () => setN((v) => v + 1);
      return <div><Changing n={n} /><Stable n={0} /></div>;
    };
    const commits = captureCommits();
    render(<App />);
    act(() => bump());

    const update = commits.at(-1)!;
    // App, the Changing wrapper (React flags it when props change), and its
    // Inner render; the Stable wrapper is the one bailout.
    expect(update.referenceRendered).toBe(3);
    expect(update.work.bailouts).toBe(1);
    expect(update.work.visited).toBe(update.referenceVisited);
  });

  it('does not count a memo wrapper that passed work through to its own state update', () => {
    let bump: () => void = () => {};
    const Counter = () => {
      const [n, setN] = useState(0);
      bump = () => setN((v) => v + 1);
      return <i>{n}</i>;
    };
    const Wrapped = memo(Counter, () => true);
    const commits = captureCommits();
    render(<div><Wrapped /></div>);
    act(() => bump());

    const update = commits.at(-1)!;
    expect(update.referenceRendered).toBe(1); // Counter
    expect(update.work.bailouts).toBe(0);
    expect(update.work.visited).toBe(update.referenceVisited);
  });

  it('counts a mount as all work and leaves unmounted fibers out', () => {
    let toggle: () => void = () => {};
    const Leaf = () => <p>leaf</p>;
    const App = () => {
      const [shown, setShown] = useState(true);
      toggle = () => setShown((v) => !v);
      return <section>{shown ? <Leaf /> : null}</section>;
    };
    const commits = captureCommits();
    render(<App />);
    const mount = commits.at(-1)!;
    expect(mount.work.bailouts).toBe(0);
    expect(mount.work.hostVisited).toBe(2); // <section>, <p>

    act(() => toggle());
    const unmount = commits.at(-1)!;
    expect(unmount.work.bailouts).toBe(0);
    expect(unmount.work.hostVisited).toBe(1); // <section> only; <p> is deleted
    expect(unmount.work.visited).toBe(unmount.referenceVisited);

    act(() => toggle());
    expect(commits.at(-1)!.work.visited).toBe(commits.at(-1)!.referenceVisited);
  });

  it('reaches commitStats through the Avalanche detector', () => {
    const N = 100;
    const store = createStore(N);
    const Row = memo(({ index }: { index: number }) => {
      const value = useSyncExternalStore(store.subscribe, () => store.read()[index]);
      return <li>{value}</li>;
    });
    const List = () => <ul>{Array.from({ length: N }, (_, i) => <Row key={i} index={i} />)}</ul>;
    const hook = (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__;
    hook.onCommitFiberRoot = () => {};
    const detector = createAvalancheDetector({ detectionMode: 'full', metricsAdapter: null });
    detector.install();
    try {
      render(<List />);
      act(() => store.bump(3));
      const stats = Object.values(detector.report().commitStats).at(-1)!;
      expect(stats[CS_PERFORMED_WORK]).toBe(1);
      expect(stats[CS_BAILOUTS]).toBe(N); // List and the 99 unchanged rows
      expect(stats[CS_VISITED_FIBERS]).toBeGreaterThan(N);
      expect(stats[CS_VISITED_HOST_FIBERS]).toBe(2); // the <ul> and the updated <li>
      expect(stats[CS_HOST_UPDATES]).toBe(1);
    } finally {
      detector.uninstall();
    }
  });
});
