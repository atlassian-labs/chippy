import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// Real React renderers, bundled per version and build so each resolves its own
// `react`, `react-dom` and `scheduler`. Chippy's DevTools hook shim loads
// first, as `@atlassian/chippy/bootstrap` does in an application.
const app = `
import '${join(process.cwd(), '.agents/skills/chippy/extension/devtools-hook-shim.js')}';
import * as detectors from '${join(process.cwd(), 'src/detectors/index.ts')}';
import React from 'react';
import { createRoot } from 'react-dom/client';
import { flushSync } from 'react-dom';
const h = React.createElement;
const fresh = () => ({});
function ChurningHooks() {
  const dependency = fresh();
  const memo = React.useMemo(() => ({ dependency }), [dependency]);
  const callback = React.useCallback(() => memo, [memo]);
  React.useEffect(() => { callback(); }, [callback]);
  return null;
}
function StableHooks({ value }) {
  const memo = React.useMemo(() => ({ value }), [value]);
  const callback = React.useCallback(() => memo, [memo]);
  React.useEffect(() => { callback(); }, [callback]);
  return null;
}
function PropDependent({ options }) {
  React.useEffect(() => {}, [options]);
  return null;
}
function InlineOptions() {
  React.useState(0);
  return h(PropDependent, { options: {} });
}
const MemoChurning = React.memo(function MemoChurning() { return h(ChurningHooks); });
function Remounting() {
  const Inner = React.useMemo(() => function Keyed() { React.useEffect(() => {}, [1]); return null; }, [fresh()]);
  return h(Inner, { key: Math.random() });
}
function Ticking() {
  const [count, setCount] = React.useState(0);
  React.useEffect(() => { const id = setTimeout(() => setCount(count + 1), 1); return () => clearTimeout(id); }, [count]);
  return null;
}
class Shell extends React.Component { render() { return this.props.children; } }
window.__fixture = { detectors, React, h, createRoot, flushSync,
  components: { ChurningHooks, StableHooks, InlineOptions, MemoChurning, Remounting, Ticking, Shell, PropDependent } };
`;

const variants: Array<[string, Record<string, string>, string]> = [
  ['React 18 development', {}, 'development'],
  ['React 18 production', {}, 'production'],
  ['React 19 development', { react: 'react-19', 'react-dom': 'react-dom-19' }, 'development'],
  ['React 19 production', { react: 'react-19', 'react-dom': 'react-dom-19' }, 'production'],
];
const bundles = new Map<string, string>();

beforeAll(() => {
  // esbuild cannot run inside the jsdom realm, so bundle through the CLI.
  const esbuild = join(process.cwd(), 'node_modules/.bin/esbuild');
  for (const [name, alias, env] of variants) {
    const args = [
      '--bundle', '--format=iife', '--platform=browser', '--loader=jsx', `--define:process.env.NODE_ENV="${env}"`,
      ...Object.entries(alias).map(([from, to]) => `--alias:${from}=${to}`),
    ];
    bundles.set(name, execFileSync(esbuild, args, { input: app, cwd: process.cwd(), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
  }
}, 60000);

const g = globalThis as any;
const unmounts: Array<() => void> = [];

afterEach(() => {
  for (const unmount of unmounts.splice(0)) unmount();
  document.body.innerHTML = '';
  delete g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  delete g.__fixture;
});

function load(name: string) {
  delete g.__REACT_DEVTOOLS_GLOBAL_HOOK__;
  // eslint-disable-next-line no-new-func
  new Function(bundles.get(name)!)();
  const fixture = g.__fixture;
  const mount = (element: unknown) => {
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = fixture.createRoot(container);
    fixture.flushSync(() => root.render(element));
    unmounts.push(() => fixture.flushSync(() => root.unmount()));
  };
  return { ...fixture, mount };
}

type Detectors = typeof import('./index');

// A small detector built from the primitives: remember each covered fiber's
// hook snapshot and report the components that rendered since, with churn.
function createRecorder(d: Detectors, scope: import('./index').Scope = {}) {
  const seen = new WeakMap<object, import('./index').HookSnapshot>();
  const visit = (root: import('./index').FiberRoot, report: boolean, reconciledOnly = false) => {
    const renders: Array<{ name: string; churn: import('./index').HookChurn[] }> = [];
    d.walkScope(root, scope, fiber => {
      const previous = seen.get(fiber) ?? (fiber.alternate ? seen.get(fiber.alternate) : undefined);
      if (previous && !d.didRenderSince(previous, fiber)) return;
      const snapshot = d.snapshotHooks(fiber);
      seen.set(fiber, snapshot);
      if (fiber.alternate) seen.set(fiber.alternate, snapshot);
      if (report) renders.push({ name: d.getComponentName(fiber), churn: previous ? d.findHookChurn(previous, fiber) : [] });
    }, { reconciledOnly });
    return renders;
  };
  return {
    baseline: (root: import('./index').FiberRoot) => { visit(root, false); },
    record: (root: import('./index').FiberRoot) => visit(root, true),
    recordCommit: (root: import('./index').FiberRoot) => visit(root, true, true),
  };
}

const churnTypes = (renders: Array<{ name: string; churn: Array<{ type: string }> }>) =>
  renders.flatMap(render => render.churn.map(churn => `${churn.type}@${render.name}`)).sort();

describe.each(variants.map(([name]) => name))('%s', (name) => {
  it('builds a custom detector from the commit source and hook snapshots', () => {
    const { h, mount, detectors, flushSync, React, components: c } = load(name);
    const source = detectors.connectReactDevTools();
    const recorder = createRecorder(detectors, { tree: 'Shell' });
    const rebuilt = new Map<string, number>();
    for (const root of source.roots()) recorder.baseline(root);
    const stop = source.observe({
      onCommit: (root: any) => {
        for (const render of recorder.record(root)) {
          const memos = render.churn.filter(churn => churn.type === 'memo').length;
          if (memos) rebuilt.set(render.name, (rebuilt.get(render.name) ?? 0) + memos);
        }
      },
    });
    let bump: () => void = () => {};
    function Parent() {
      const [, setCount] = React.useState(0);
      bump = () => setCount((n: number) => n + 1);
      return h(c.Shell, null, h(c.ChurningHooks), h(c.StableHooks, { value: 1 }));
    }
    mount(h(Parent));
    flushSync(() => bump());
    flushSync(() => bump());
    stop();
    expect(Object.fromEntries(rebuilt)).toEqual({ ChurningHooks: 2 });
  });

  it('reports scheduled effects for new props and inline object props', () => {
    const { h, mount, detectors, flushSync, React, components: c } = load(name);
    const source = detectors.connectReactDevTools();
    const recorder = createRecorder(detectors);
    let bump: () => void = () => {};
    function Parent() {
      const [, setCount] = React.useState(0);
      bump = () => setCount((n: number) => n + 1);
      return h('div', null, h(c.ChurningHooks), h(c.StableHooks, { value: 1 }), h(c.InlineOptions));
    }
    mount(h(Parent));
    for (const root of source.roots()) recorder.baseline(root);
    const renders: any[] = [];
    const stop = source.observe({ onCommit: (root: any) => renders.push(...recorder.recordCommit(root)) });
    flushSync(() => bump());
    stop();
    expect(churnTypes(renders)).toEqual([
      'callback@ChurningHooks', 'do-effect@ChurningHooks', 'do-effect@PropDependent',
      'effect@ChurningHooks', 'effect@PropDependent', 'memo@ChurningHooks',
    ]);
  });

  it('re-renders a scope through lane marking, with production React too', () => {
    const { h, mount, detectors, flushSync, components: c } = load(name);
    mount(h(c.Shell, null, h(c.MemoChurning), h(c.StableHooks, { value: 1 })));
    const [root] = detectors.connectReactDevTools().roots();
    const recorder = createRecorder(detectors);
    recorder.baseline(root);
    const trigger = detectors.findClassComponentFiber(root)!;
    expect(detectors.getComponentName(trigger)).toBe('Shell');
    let marked = 0;
    flushSync(() => {
      marked = detectors.rerenderScope(root, { focus: 'ChurningHooks' }, {
        fiber: trigger, schedule: () => detectors.forceUpdateFiber(trigger),
      });
    });
    expect(marked).toBe(1);
    // A marked re-render hands no new props, so React bails out and runs no effect.
    expect(churnTypes(recorder.record(root))).toEqual(['callback@ChurningHooks', 'do-effect@ChurningHooks', 'memo@ChurningHooks']);
  });

  it('a reconciled-only walk reports the same renders as a full walk', () => {
    const { h, mount, detectors, flushSync, React, components: c } = load(name);
    const source = detectors.connectReactDevTools();
    const full = createRecorder(detectors);
    const pruned = createRecorder(detectors);
    const renders = { full: [] as string[], pruned: [] as string[] };
    const Theme = React.createContext(0);
    let setTheme: (value: number) => void = () => {};
    let bumpDeep: () => void = () => {};
    function Consumer() { React.useContext(Theme); return h(c.ChurningHooks); }
    function Deep() {
      const [, setCount] = React.useState(0);
      bumpDeep = () => setCount((n: number) => n + 1);
      return h(c.StableHooks, { value: 1 });
    }
    // Memo bails out on context and deep updates, so only the path down to them reconciles.
    const Frozen = React.memo(function Frozen() { return h('div', null, h(Consumer), h('section', null, h(Deep)), h(c.StableHooks, { value: 2 })); });
    function App() {
      const [theme, set] = React.useState(0);
      setTheme = set;
      return h(Theme.Provider, { value: theme }, h(Frozen), h(c.StableHooks, { value: 3 }));
    }
    mount(h(App));
    for (const root of source.roots()) { full.baseline(root); pruned.baseline(root); }
    const stop = source.observe({
      onCommit: (root: any) => {
        renders.full.push(full.record(root).map(r => r.name).sort().join());
        renders.pruned.push(pruned.recordCommit(root).map(r => r.name).sort().join());
      },
    });
    flushSync(() => setTheme(1));
    flushSync(() => bumpDeep());
    flushSync(() => { setTheme(2); bumpDeep(); });
    stop();
    expect(renders.pruned).toEqual(renders.full);
    // useContext keeps no hook state, so Consumer itself is not a covered component.
    expect(renders.full).toEqual([
      'App,ChurningHooks,StableHooks',
      'Deep,StableHooks',
      'App,ChurningHooks,Deep,StableHooks,StableHooks',
    ]);
  });

  it("composes Chippy's fiber helpers on a committed tree", () => {
    const { h, mount, detectors, flushSync, React, components: c } = load(name);
    let bump: () => void = () => {};
    function Parent() {
      const [count, setCount] = React.useState(0);
      bump = () => setCount((n: number) => n + 1);
      return h(c.Shell, null, h('button', { 'data-testid': 'go' }, String(count)), h(c.ChurningHooks));
    }
    mount(h(Parent));
    const source = detectors.connectReactDevTools();
    const [root] = source.roots();
    const commits: Array<{ work: import('./index').FiberWork; thrashed: string[] }> = [];
    const stop = source.observe({
      onCommit: (committed: any) => {
        const thrashed: string[] = [];
        detectors.walkScope(committed, {}, fiber => {
          const result = detectors.detectHookThrashing(fiber.alternate?.memoizedState ?? null, fiber.memoizedState, 'all');
          if (fiber.alternate && result.memos.length) thrashed.push(detectors.getComponentName(fiber));
        }, { reconciledOnly: true });
        commits.push({ work: detectors.countFiberWork(committed.current), thrashed });
      },
    });
    flushSync(() => bump());
    stop();
    expect(commits).toHaveLength(1);
    expect(commits[0].thrashed).toEqual(['ChurningHooks']);
    expect(commits[0].work.visited).toBeGreaterThan(0);

    const button = document.querySelector('[data-testid="go"]')!;
    const host = detectors.getFiber(button)!;
    expect(detectors.getFiberDomNode(host)).toBe(button);
    expect(detectors.getReturnComponentFibers(host).map(f => detectors.getComponentName(f))).toEqual(['Shell', 'Parent']);
    expect(detectors.describeNodeOwner(button)).toMatchObject({ element: 'button', testId: 'go', component: 'Shell' });
    const owner = detectors.getNearestComponent(button)!;
    expect(detectors.describeComponent(owner)).toMatchObject({ name: 'Shell' });
    expect(detectors.matchesComponent(c.Shell, owner)).toBe(true);
    expect(detectors.findHookOwner(source.roots(), owner.alternate?.memoizedState ?? Symbol('none'))).toBeNull();

    const capture = (portable: boolean) => detectors.captureFiberState({ portable }, {
      getRootFibers: () => source.roots().map(r => r.current),
      getDisplayName: fiber => detectors.getComponentName(fiber as import('./index').Fiber),
    });
    const before = capture(true);
    flushSync(() => bump());
    const diff = detectors.compareFiberStates(before, capture(true));
    expect(diff).toMatchObject({ ok: true });
  });
});
