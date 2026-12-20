// Cross-checks countFiberWork against React's own work loop. The test loads
// react-dom's development build with counters added to two functions:
//   beginWork                      runs once for every fiber a render processes
//   bailoutOnAlreadyFinishedWork   runs for every fiber that skips its render
// Those counts are the ground truth. Two counters read only the committed
// fiber tree and must both match them: countFiberWork (child pointers) and a
// port of Mark Erikson's identity-set counter (react-redux-benchmarks,
// costmodel/app/countHook.js). The function names are those of react-dom 18.3.1, and the test
// fails loudly if a React upgrade renames them.
import type { ReactElement } from 'react';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { countFiberWork, type FiberWork } from './fiber-work';
import { isComponentFiber, PerformedWork, type Fiber } from './internals';

vi.hoisted(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__ = {
    supportsFiber: true, renderers: new Map(), inject: () => 1, checkDCE() {},
    onScheduleFiberRoot() {}, onCommitFiberRoot() {}, onCommitFiberUnmount() {}, onPostCommitFiberRoot() {},
  };
});

type LoopCounts = { visited: number; bailouts: number; hostVisited: number };
const MEMO_COMPONENT = 14;
const HOST_TAGS = new Set([5, 6, 26, 27]);

const loop: LoopCounts = { visited: 0, bailouts: 0, hostVisited: 0 };
(globalThis as any).__chippyWorkLoopCounts = {
  begin(fiber: Fiber) {
    loop.visited++;
    if (HOST_TAGS.has(fiber.tag)) loop.hostVisited++;
  },
  bailout(fiber: Fiber, next: Fiber | null) {
    if (!isComponentFiber(fiber.tag)) return;
    // A memo wrapper that clones its child passes the work to the inner
    // component, which counts for itself (see fiber-work.ts).
    if (fiber.tag === MEMO_COMPONENT && next !== null) return;
    loop.bailouts++;
  },
};

const require = createRequire(import.meta.url);
const React = require('react') as typeof import('react');

function patch(source: string, find: string, replace: string): string {
  if (!source.includes(find)) throw new Error(`react-dom no longer contains: ${find}`);
  return source.replace(find, replace);
}

function loadCountedReactDom() {
  const path = require.resolve('react-dom').replace(/index\.js$/, 'cjs/react-dom.development.js');
  let source = readFileSync(path, 'utf8');
  source = patch(source,
    'function beginWork(current, workInProgress, renderLanes) {',
    'function beginWork(current, workInProgress, renderLanes) {\n  globalThis.__chippyWorkLoopCounts.begin(workInProgress);');
  source = patch(source,
    'function bailoutOnAlreadyFinishedWork(current, workInProgress, renderLanes) {',
    'function bailoutOnAlreadyFinishedWork(current, workInProgress, renderLanes) {\n'
    + '  var next = bailoutOnAlreadyFinishedWorkCounted(current, workInProgress, renderLanes);\n'
    + '  globalThis.__chippyWorkLoopCounts.bailout(workInProgress, next);\n'
    + '  return next;\n}\n'
    + 'function bailoutOnAlreadyFinishedWorkCounted(current, workInProgress, renderLanes) {');
  const module = { exports: {} as any };
  // eslint-disable-next-line no-new-func -- loads the patched CommonJS build
  new Function('exports', 'require', 'module', '__filename', '__dirname', source)(
    module.exports, createRequire(path), module, path, path.replace(/\/[^/]*$/, ''));
  return module.exports as { flushSync: (fn: () => void) => void } & typeof import('react-dom');
}

const ReactDOM = loadCountedReactDom();
const { createRoot } = require('react-dom/client') as typeof import('react-dom/client');
void createRoot; // the stock client entry is not used: it would load a second, uncounted react-dom
const h = React.createElement;

/**
 * Mark Erikson's method: a fiber that was not in the previous committed tree
 * was visited. A visited component without PerformedWork bailed out, except a
 * memo wrapper whose child is new: it passed the work through.
 */
function createIdentitySetCounter() {
  const previous = new Set<Fiber>();
  return (root: Fiber): LoopCounts => {
    const visited = new Set<Fiber>();
    const stack = [root];
    while (stack.length) {
      const fiber = stack.pop()!;
      if (previous.has(fiber)) continue;
      if (fiber.alternate) previous.delete(fiber.alternate);
      previous.add(fiber);
      visited.add(fiber);
      for (let child = fiber.child; child; child = child.sibling) stack.push(child);
    }
    const counts: LoopCounts = { visited: visited.size, bailouts: 0, hostVisited: 0 };
    for (const fiber of visited) {
      if (HOST_TAGS.has(fiber.tag)) counts.hostVisited++;
      if (!isComponentFiber(fiber.tag)) continue;
      // eslint-disable-next-line no-bitwise
      if ((fiber.flags & PerformedWork) !== 0) continue;
      if (fiber.tag === MEMO_COMPONENT && fiber.child && visited.has(fiber.child)) continue;
      counts.bailouts++;
    }
    return counts;
  };
}

type Commit = { loop: LoopCounts; tree: FiberWork; identitySet: LoopCounts };

function mount(element: ReactElement) {
  const commits: Commit[] = [];
  const identitySet = createIdentitySetCounter();
  (globalThis as any).__REACT_DEVTOOLS_GLOBAL_HOOK__.onCommitFiberRoot = (_id: number, root: { current: Fiber }) => {
    commits.push({ loop: { ...loop }, tree: countFiberWork(root.current), identitySet: identitySet(root.current) });
    loop.visited = 0; loop.bailouts = 0; loop.hostVisited = 0;
  };
  loop.visited = 0; loop.bailouts = 0; loop.hostVisited = 0;
  const container = document.createElement('div');
  const root = (ReactDOM as any).createRoot(container);
  ReactDOM.flushSync(() => root.render(element));
  return { commits, update: (fn: () => void) => ReactDOM.flushSync(fn), unmount: () => root.unmount() };
}

function expectAgreement(commit: Commit) {
  expect(commit.tree.visited).toBe(commit.loop.visited);
  expect(commit.tree.bailouts).toBe(commit.loop.bailouts);
  expect(commit.tree.hostVisited).toBe(commit.loop.hostVisited);
  expect(commit.identitySet).toEqual(commit.loop);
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

describe('countFiberWork and the identity-set counter against the React work loop', () => {
  it('agrees on a one-row store update in a flat list', () => {
    const N = 300;
    const store = createStore(N);
    const Cell = ({ value }: { value: number }) => h('span', null, value);
    const Row = React.memo(({ index }: { index: number }) => {
      const value = React.useSyncExternalStore(store.subscribe, () => store.read()[index]);
      return h('li', null, h(Cell, { value }));
    });
    const List = () => h('ul', null, Array.from({ length: N }, (_, i) => h(Row, { key: i, index: i })));
    const app = mount(h(List));
    app.update(() => store.bump(10));
    app.update(() => { store.bump(11); store.bump(12); });
    for (const commit of app.commits) expectAgreement(commit);
    expect(app.commits.at(-1)!.loop.bailouts).toBe(N - 1); // List + all rows but 11 and 12
    app.unmount();
  });

  it('agrees on memo rows, memo wrappers, context, and mount/unmount', () => {
    const Theme = React.createContext('light');
    const Leaf = ({ n }: { n: number }) => h('i', null, n);
    const Themed = () => h('b', null, React.useContext(Theme));
    const Stable = React.memo(Leaf, () => true);
    const Changing = React.memo(Leaf, (a, b) => a.n === b.n);
    const Counter = () => {
      const [n, setN] = React.useState(0);
      (globalThis as any).__bumpCounter = () => setN((v) => v + 1);
      return h('em', null, n);
    };
    const WrappedCounter = React.memo(Counter, () => true);
    const MemoThemed = React.memo(Themed);
    let set: (s: { n: number; theme: string; shown: boolean }) => void = () => {};
    const App = () => {
      const [s, setS] = React.useState({ n: 0, theme: 'light', shown: true });
      set = setS;
      return h(Theme.Provider, { value: s.theme },
        h('section', null,
          h(Changing, { n: s.n }), h(Stable, { n: s.n }), h(WrappedCounter), h(MemoThemed),
          s.shown ? h('div', null, Array.from({ length: 20 }, (_, i) => h(Leaf, { key: i, n: i }))) : null));
    };
    const app = mount(h(App));
    app.update(() => set({ n: 1, theme: 'light', shown: true }));
    app.update(() => set({ n: 1, theme: 'dark', shown: true }));
    app.update(() => (globalThis as any).__bumpCounter());
    app.update(() => set({ n: 1, theme: 'dark', shown: false }));
    app.update(() => set({ n: 2, theme: 'dark', shown: true }));
    expect(app.commits.length).toBe(6);
    for (const commit of app.commits) expectAgreement(commit);
    app.unmount();
  });
});
