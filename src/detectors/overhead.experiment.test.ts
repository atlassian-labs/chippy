import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

// Measures what a hook-churn detector built from the primitives costs per
// React commit, against a bare counter observer. Skipped in the normal suite; run it with
// CHIPPY_BENCH=1 npx vitest run --project unit src/detectors/overhead.experiment.test.ts
const app = `
import '${join(process.cwd(), '.agents/skills/chippy/extension/devtools-hook-shim.js')}';
import * as detectors from '${join(process.cwd(), 'src/detectors/index.ts')}';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
const h = React.createElement;
function Leaf({ value }) {
  const memo = React.useMemo(() => ({ value }), [value]);
  const callback = React.useCallback(() => memo, [memo]);
  React.useEffect(() => { callback(); }, [callback]);
  return h('i', null, value);
}
let bump;
function Ticker() {
  const [count, setCount] = React.useState(0);
  bump = () => setCount(c => c + 1);
  return h('b', null, count);
}
let bumpAll;
let bumpEqual;
function App({ n }) {
  const [all, setAll] = React.useState(0);
  const [, setEqual] = React.useState(0);
  bumpAll = () => setAll(a => a + 1);
  bumpEqual = () => setEqual(e => e + 1);
  const leaves = [];
  // Leaf is not memoized: bumpEqual re-renders every leaf with equal props, bumpAll with new ones.
  for (let i = 0; i < n; i += 1) leaves.push(h('div', { key: i }, h(Leaf, { value: i + all })));
  return h('section', null, h(Ticker), leaves);
}
window.__bench = { detectors, React, h, createRoot, flushSync, App, bump: () => bump(), bumpAll: () => bumpAll(), bumpEqual: () => bumpEqual() };
`;

it.skipIf(!process.env.CHIPPY_BENCH)('per-commit overhead', () => {
  const esbuild = join(process.cwd(), 'node_modules/.bin/esbuild');
  const bundle = execFileSync(esbuild, ['--bundle', '--format=iife', '--platform=browser', '--loader=jsx', '--define:process.env.NODE_ENV="production"'],
    { input: app, cwd: process.cwd(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const g = globalThis as any;
  new Function(bundle)();
  const { detectors, h, createRoot, flushSync, App, bump, bumpAll, bumpEqual } = g.__bench;
  const source = detectors.connectReactDevTools();
  const rows: string[] = [];

  for (const n of [100, 1000, 5000]) {
    const container = document.createElement('div');
    document.body.append(container);
    const root = createRoot(container);
    flushSync(() => root.render(h(App, { n })));
    const fiberRoot = source.roots().find((r: any) => r.containerInfo === container);
    let fibers = 0;
    detectors.forEachFiber(fiberRoot, () => { fibers += 1; });

    const run = (label: string, trigger: () => void, observer: null | (() => (r: any) => void), commits: number) => {
      let observerMs = 0;
      const onCommit = observer?.();
      const stop = onCommit ? source.observe({ onCommit: (r: any) => { const t = performance.now(); onCommit(r); observerMs += performance.now() - t; } }) : null;
      for (let i = 0; i < 5; i += 1) flushSync(trigger); // warm up
      observerMs = 0;
      const t0 = performance.now();
      for (let i = 0; i < commits; i += 1) flushSync(trigger);
      const totalMs = performance.now() - t0;
      stop?.();
      rows.push(`${String(n).padStart(5)} leaves ${String(fibers).padStart(6)} fibers | ${label.padEnd(36)} | commit ${(totalMs / commits).toFixed(3).padStart(8)} ms | observer ${(observerMs / commits).toFixed(3).padStart(8)} ms`);
    };

    let counter = 0;
    // Snapshot every covered fiber, then compare each one that rendered since.
    const churnObserver = (reconciledOnly: boolean) => () => {
      const seen = new WeakMap<object, any>();
      const visit = (root: any, report: boolean) => detectors.walkScope(root, {}, (fiber: any) => {
        const previous = seen.get(fiber) ?? (fiber.alternate && seen.get(fiber.alternate));
        if (previous && !detectors.didRenderSince(previous, fiber)) return;
        const snapshot = detectors.snapshotHooks(fiber);
        seen.set(fiber, snapshot);
        if (fiber.alternate) seen.set(fiber.alternate, snapshot);
        if (report && previous) detectors.findHookChurn(previous, fiber);
      }, { reconciledOnly: report && reconciledOnly });
      visit(fiberRoot, false);
      return (root: any) => visit(root, true);
    };
    const fullChurn = churnObserver(false);
    const walkOnly = () => (root: any) => detectors.walkScope(root, {}, () => {});
    let prunedVisits = 0;
    const prunedWalk = () => (root: any) => {
      prunedVisits = 0;
      detectors.walkScope(root, {}, () => { prunedVisits += 1; }, { reconciledOnly: true });
    };
    const recordCommit = churnObserver(true);
    const commits = n >= 5000 ? 40 : 200;
    // One component renders per commit.
    run('1 render: no observer', bump, null, commits);
    run('1 render: counter', bump, () => () => { counter += 1; }, commits);
    run('1 render: walkScope only', bump, walkOnly, commits);
    run('1 render: churn, full walk', bump, fullChurn, commits);
    run('1 render: walkScope reconciledOnly', bump, prunedWalk, commits);
    rows.push(`      reconciledOnly visited ${prunedVisits} components with hooks`);
    run('1 render: churn, reconciledOnly', bump, recordCommit, commits);
    // Every leaf renders with equal props: no churn to report.
    run('equal render: no observer', bumpEqual, null, commits / 4);
    run('equal render: churn, reconciledOnly', bumpEqual, recordCommit, commits / 4);
    // Every leaf renders with new props: three churns each.
    run('all render: no observer', bumpAll, null, commits / 4);
    run('all render: counter', bumpAll, () => () => { counter += 1; }, commits / 4);
    run('all render: churn, full walk', bumpAll, fullChurn, commits / 4);
    run('all render: churn, reconciledOnly', bumpAll, recordCommit, commits / 4);
    flushSync(() => root.unmount());
    container.remove();
    expect(counter).toBeGreaterThan(0);
  }
  console.log(`\n${rows.join('\n')}`);
}, 300000);
