import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

// Real React renderers, bundled per version and build so each resolves its own
// `react`, `react-dom` and `scheduler`. Chippy's DevTools hook shim loads
// first, as `@atlassian/chippy/bootstrap` does in an application.
const app = `
import '${join(process.cwd(), '.agents/skills/chippy/extension/devtools-hook-shim.js')}';
import * as detectors from '${join(process.cwd(), 'src/detectors/index.ts')}';
import { createStabilityRender } from '${join(process.cwd(), 'src/detectors/stability/stability-render.tsx')}';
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
window.__fixture = { detectors, createStabilityRender, React, h, createRoot, flushSync,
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

const summarise = (result: any) =>
  result.type === 'unstable' || result.type === 'running'
    ? result.effects.map((effect: any) => `${effect.type}@${effect.at}`).sort()
    : [];

describe.each(variants.map(([name]) => name))('%s', (name) => {
  it('reports hooks whose dependencies change on an equal re-render', async () => {
    const { h, mount, createStabilityRender, components: c } = load(name);
    const { StabilityRender, checkStability } = createStabilityRender();
    mount(h(StabilityRender, null, h(c.ChurningHooks), h(c.StableHooks, { value: 1 })));
    const result = await checkStability({ verificationDelay: 5 });
    expect(result.type).toBe('unstable');
    expect(summarise(result)).toEqual(['callback@ChurningHooks', 'do-effect@ChurningHooks', 'effect@ChurningHooks', 'memo@ChurningHooks']);
    expect(result.effects.find((e: any) => e.type === 'memo').event.deps.diff).toHaveProperty('0');
  });

  it('reports stable for a tree whose hooks keep their dependencies', async () => {
    const { h, mount, createStabilityRender, components: c } = load(name);
    const { StabilityRender, checkStability } = createStabilityRender();
    mount(h(StabilityRender, null, h(c.StableHooks, { value: 1 })));
    expect(await checkStability({ verificationDelay: 5 })).toEqual({ type: 'stable' });
  });

  it('cascades new props so an inline object prop churns its consumer', async () => {
    const { h, mount, createStabilityRender, components: c } = load(name);
    const { StabilityRender, checkStability } = createStabilityRender();
    mount(h(StabilityRender, null, h(c.InlineOptions)));
    const result = await checkStability({ verificationDelay: 5 });
    expect(summarise(result)).toContain('do-effect@PropDependent');
    expect(result.effects[0].event.parentLocation).toBe('InlineOptions');
  });

  it('narrows to a focused component and finds memo children', async () => {
    const { h, mount, createStabilityRender, components: c } = load(name);
    const { StabilityRender, checkStability } = createStabilityRender();
    mount(h(StabilityRender, null, h(c.MemoChurning), h(c.InlineOptions)));
    const result = await checkStability({ verificationDelay: 5, focus: 'ChurningHooks' });
    // A focused re-render hands no new props, so React bails out and runs no effect.
    expect(summarise(result)).toEqual(['callback@ChurningHooks', 'do-effect@ChurningHooks', 'memo@ChurningHooks']);
    expect(await checkStability({ verificationDelay: 5, tree: 'Nothing' })).toMatchObject({ type: 'error' });
  });

  it('reports an unmount when a re-render replaces a component', async () => {
    const { h, mount, createStabilityRender, components: c } = load(name);
    const { StabilityRender, checkStability } = createStabilityRender();
    mount(h(StabilityRender, null, h(c.Remounting)));
    const result = await checkStability({ verificationDelay: 5 });
    expect(summarise(result)).toContain('unmount@Keyed');
  });

  it('reports running while a component keeps rendering', async () => {
    const { h, mount, createStabilityRender, components: c } = load(name);
    const { StabilityRender, checkStability } = createStabilityRender();
    mount(h(StabilityRender, null, h(c.Ticking)));
    const result = await checkStability({ verificationDelay: 20 });
    expect(result).toMatchObject({ type: 'running', rendered: ['Ticking'] });
  });

  it('checks a whole page through a class component without a wrapper', async () => {
    const { h, mount, detectors, flushSync, components: c } = load(name);
    mount(h(c.Shell, null, h(c.ChurningHooks), h(c.StableHooks, { value: 1 })));
    const { check } = detectors.createStabilityCheck({ flushSync });
    const result = await check({ verificationDelay: 5, ignoreComponents: [/^Stable/] });
    expect(summarise(result)).toEqual(['callback@ChurningHooks', 'do-effect@ChurningHooks', 'memo@ChurningHooks']);
  });

  it('refuses a root it cannot re-render instead of calling it stable', async () => {
    const { h, mount, detectors, flushSync, components: c } = load(name);
    mount(h(c.ChurningHooks));
    const result = await detectors.createStabilityCheck({ flushSync }).check({ verificationDelay: 5 });
    expect(result.type).toBe('error');
    expect(String(result.error)).toContain('cannot re-render the root containing ChurningHooks');
  });

  it('builds a custom detector from the commit source and hook recorder', () => {
    const { h, mount, detectors, flushSync, React, components: c } = load(name);
    // A custom detector: count, per component, renders whose memo values were rebuilt.
    const source = detectors.connectReactDevTools();
    const recorder = detectors.createHookRecorder({ tree: 'Shell' });
    const rebuilt = new Map<string, number>();
    for (const root of source.roots()) recorder.baseline(root);
    const stop = source.observe({
      onCommit: (root: any) => {
        for (const render of recorder.record(root)) {
          const memos = render.churn.filter((churn: any) => churn.type === 'memo').length;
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

  it('recordCommit reports the same renders as a full walk', () => {
    const { h, mount, detectors, flushSync, React, components: c } = load(name);
    const source = detectors.connectReactDevTools();
    const full = detectors.createHookRecorder();
    const pruned = detectors.createHookRecorder();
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
        renders.full.push(full.record(root).map((r: any) => r.name).sort().join());
        renders.pruned.push(pruned.recordCommit(root).map((r: any) => r.name).sort().join());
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
});
