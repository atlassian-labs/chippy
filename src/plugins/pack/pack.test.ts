import { afterEach, describe, expect, it } from 'vitest';
import { createAvalancheHookRunner, resetAvalancheHooks } from '../../avalanche/avalanche-hooks';
import type { Fiber } from '../../layout-lab/fiber-walk';
import { describeContext, getContextProviders } from '../../layout-lab/marker-context';
import { listPlugins, registerPlugin, resetPlugins } from '../index';
import { PACK_SCHEMA_VERSION, listPacks, parsePack, readPack, registerPack, registerPacks, resetPacks, unregisterPack } from './index';

// A neutral example pack. Product packs live with their products, not in Chippy.
const regionPack = {
  id: 'regions',
  label: 'Region marks and app counters',
  instructions: 'A `region` boundary names the owning area. `hooks["regions.counters"].steps[commitId]` is the counter change in that commit.',
  components: [
    {
      kind: 'region',
      accent: '#0c66e4',
      match: { names: ['RegionMark'], pattern: '^Region___' },
      nameParts: { separator: '___', keys: ['marker', 'name', 'package'] },
      title: ['parts.name', 'props.name', 'name'],
      data: { name: ['parts.name', 'props.name'], packageName: 'parts.package', teamName: 'props.teamName' },
      fields: [{ label: 'team', value: 'props.teamName' }],
    },
    {
      kind: 'error',
      match: { names: ['AppErrorBoundary'] },
      data: { id: 'props.id', teamName: 'props.teamName' },
      fields: [
        { label: 'team', value: 'props.teamName' },
        { label: 'id', value: 'props.id' },
      ],
    },
    { kind: 'error', match: { pattern: 'ErrorView$' }, title: 'name', showError: true },
  ],
  avalancheExtensions: {
    counters: {
    onStart: 'var m = window.__APP_COUNTERS; ctx.state.last = m ? Object.assign({}, m) : null; ctx.state.total = {}; return { available: !!m };',
    onStep:
      'var m = window.__APP_COUNTERS; if (!m) return; var last = ctx.state.last || {}; var delta = {}; for (var k in m) { var d = m[k] - (last[k] || 0); if (d) { delta[k] = d; ctx.state.total[k] = (ctx.state.total[k] || 0) + d; } } ctx.state.last = Object.assign({}, m); return delta;',
    onEnd: 'return { commits: ctx.commits, total: ctx.state.total || {} };',
    },
  },
};

type CounterWindow = { __APP_COUNTERS?: Record<string, number> };

afterEach(() => {
  resetPacks();
  resetPlugins();
  resetAvalancheHooks();
  delete (window as CounterWindow).__APP_COUNTERS;
});

describe('parsePack', () => {
  it('accepts JSON text', () => {
    expect(parsePack(JSON.stringify(regionPack)).id).toBe('regions');
  });

  it.each([
    [{ id: 'Bad' }, /id/],
    [{ id: 'x', components: [{ kind: 'k', match: {}, title: 'name' }] }, /match/],
    [{ id: 'x', components: [{ kind: 'k', match: { names: ['K'] }, title: 'nope.x' }] }, /title/],
    [{ id: 'x', components: [{ kind: 'k', match: { pattern: '(' } }] }, /pattern/],
    [{ id: 'x', components: [{ kind: 'suspense', match: { names: ['S'] } }] }, /suspense/],
    [{ id: 'x', avalancheExtensions: { a: { onStep: 1 } } }, /avalancheExtensions\.a\.onStep/],
    [{ id: 'x', avalancheExtensions: { Bad: {} } }, /name must match/],
    [{ id: 'x', components: [{ kind: 'k', match: { names: 'K' }, extra: 1 }] }, /components\[0\]\.match\.names/],
    [{ id: 'x', schemaVersion: 0 }, /schemaVersion/],
    [{ id: 'x', schemaVersion: 1.5 }, /schemaVersion/],
    [{ id: 'x', schemaVersion: '1' }, /schemaVersion/],
    [{ id: 'x', minChippy: 'soon' }, /minChippy/],
    [{ id: 'x', minChippy: 1 }, /minChippy/],
    [{ id: 'x', matches: [] }, /matches/],
    [{ id: 'x', matches: {} }, /matches/],
    [{ id: 'x', matches: [{}] }, /matches\[0\]: needs origin or path/],
    [{ id: 'x', matches: [{ origin: 'https://app.example.com/' }] }, /did you mean "https:\/\/app\.example\.com"/],
    [{ id: 'x', matches: [{ origin: 'app.example.com' }] }, /matches\[0\]\.origin/],
    [{ id: 'x', matches: [{ path: '(' }] }, /matches\[0\]\.path/],
    [{ id: 'x', matches: [{ origin: 'nope', future: 1 }] }, /matches\[0\]\.origin/],
  ])('rejects %j', (input, message) => {
    expect(() => parsePack(input)).toThrow(message);
  });
});

describe('reading a pack written for a newer Chippy', () => {
  it('leaves out unknown pack, rule, and extension keys and loads the rest', () => {
    const status = registerPack({
      id: 'newer',
      futureTop: { any: 'thing' },
      components: [{ kind: 'area', match: { names: ['Area'] }, futureRule: true }],
      labels: [{ for: 'area', value: 'name', futureLabel: 1 }],
      avalancheExtensions: { slot: { onStart: 'return 1;', onTick: 'return 2;' } },
    });
    expect(status.skippedKeys).toEqual(['futureTop', 'components[0].futureRule', 'labels[0].futureLabel', 'avalancheExtensions.slot.onTick']);
    expect(status.warnings).toEqual([
      'left out keys this Chippy does not read: futureTop, components[0].futureRule, labels[0].futureLabel, avalancheExtensions.slot.onTick',
    ]);
    expect(status.kinds).toEqual(['area']);
    expect(status.extensions).toEqual([{ name: 'slot', reportKey: 'newer.slot', scripts: ['onStart'] }]);
    const runner = createAvalancheHookRunner();
    runner.start();
    expect(runner.collect()!['newer.slot'].start).toBe(1);
  });

  it('returns the pack without the keys it left out', () => {
    const { pack, skippedKeys } = readPack({ id: 'newer', futureTop: 1, components: [{ kind: 'area', match: { names: ['Area'] }, futureRule: true }] });
    expect(pack).toEqual({ id: 'newer', components: [{ kind: 'area', match: { names: ['Area'] } }] });
    expect(skippedKeys).toEqual(['futureTop', 'components[0].futureRule']);
  });

  it('leaves out a component rule whose match uses an unknown key, since it could match too much', () => {
    const status = registerPack({
      id: 'selectors',
      components: [
        { kind: 'narrow', match: { names: ['Area'], futureFilter: { prop: 'x' } } },
        { kind: 'area', match: { names: ['Area'] } },
      ],
    });
    expect(status.kinds).toEqual(['area']);
    expect(status.skippedKeys).toEqual(['components[0].match.futureFilter']);
    expect(status.warnings).toEqual(['components[0] left out: its match uses components[0].match.futureFilter, which this Chippy does not read']);
  });

  it('reports a newer schemaVersion and still loads the pack', () => {
    const status = registerPack({ id: 'schema', schemaVersion: 2, components: [{ kind: 'area', match: { names: ['Area'] } }] });
    expect(status).toMatchObject({ schemaVersion: 2, skipped: null, kinds: ['area'] });
    expect(status.warnings).toEqual([`written for pack schema 2; this Chippy reads schema ${PACK_SCHEMA_VERSION} and loads only the keys it knows`]);
    expect(registerPack({ id: 'current', schemaVersion: 1 })).toMatchObject({ schemaVersion: 1, warnings: [] });
  });

  it('describes a pack that sets none of the new keys', () => {
    expect(registerPack({ id: 'plain' })).toMatchObject({
      skipped: null,
      matches: null,
      schemaVersion: null,
      minChippy: null,
      needsNewerChippy: false,
      skippedKeys: [],
      warnings: [],
    });
  });
});

describe('pack component rules', () => {
  it('reads an encoded display name as a new boundary kind', () => {
    registerPack(regionPack);
    const mark: Fiber = { type: { displayName: 'Region___Checkout___@shop/checkout' }, memoizedProps: { teamName: 'payments' } };
    const leaf: Fiber = { type: { name: 'Button' }, return: { type: { name: 'Body' }, return: mark } };
    const context = describeContext(leaf);
    expect(context?.boundaries.region).toEqual({
      distance: 2,
      componentName: 'Region___Checkout___@shop/checkout',
      name: 'Checkout',
      packageName: '@shop/checkout',
      teamName: 'payments',
    });
    expect(context?.display.kinds).toEqual([{ kind: 'region', label: 'region', accent: '#0c66e4' }]);
    expect(context?.display.titles.region).toBe('Checkout');
    expect(context?.display.fields.region).toEqual([{ label: 'team', value: 'payments' }]);
    expect(context?.providers).toEqual(['regions']);
  });

  it('enriches the error boundary and flags an error view', () => {
    registerPack(regionPack);
    const boundary: Fiber = { type: { name: 'AppErrorBoundary' }, memoizedProps: { id: 'checkout.form', teamName: 'payments' } };
    const error: Fiber = { type: { name: 'CheckoutErrorView' }, return: boundary };
    const context = describeContext(error);
    expect(context?.boundaries.error).toMatchObject({ componentName: 'AppErrorBoundary', id: 'checkout.form', teamName: 'payments' });
    expect(context?.display.showError).toBe(true);
    expect(context?.display.fields.error).toEqual([
      { label: 'team', value: 'payments' },
      { label: 'id', value: 'checkout.form' },
    ]);
  });
});

describe('registerPack', () => {
  it('lists the pack with its instructions and enables it', () => {
    const status = registerPack(regionPack);
    expect(status).toMatchObject({
      id: 'regions',
      kinds: ['region'],
      extensions: [{ name: 'counters', reportKey: 'regions.counters', scripts: ['onStart', 'onStep', 'onEnd'] }],
      compileErrors: [],
      initErrors: [],
    });
    expect(status.instructions).toBe(regionPack.instructions);
    expect(listPlugins()).toContainEqual({ id: 'regions', label: regionPack.label, enabled: true });
    expect(listPacks().map((pack) => pack.id)).toEqual(['regions']);
  });

  it('replaces a registered plugin with the same id', () => {
    registerPlugin({ id: 'gate', label: 'Feature gates', contextProvider: { id: 'gate', describe: () => null } });
    registerPack({ id: 'gate', label: 'override', components: [{ kind: 'area', match: { names: ['Area'] } }] });
    expect(listPlugins().find((plugin) => plugin.id === 'gate')).toEqual({ id: 'gate', label: 'override', enabled: true });
    const providers = getContextProviders().filter((provider) => provider.id === 'gate');
    expect(providers).toHaveLength(1);
    expect(providers[0].kinds).toEqual([{ kind: 'area', label: 'area' }]);
  });

  it('loads several packs, keeps going past a bad one, and unloads by id', () => {
    const results = registerPacks([{ id: 'one' }, { id: 'Nope' }, { id: 'two', instructions: 'read me' }]);
    expect(results.map((result) => result.ok)).toEqual([true, false, true]);
    expect(listPacks().map((pack) => pack.id)).toEqual(['one', 'two']);
    expect(unregisterPack('one')).toBe(true);
    expect(unregisterPack('one')).toBe(false);
    expect(listPacks().map((pack) => pack.id)).toEqual(['two']);
  });

  it('runs pack scripts as per-commit counter deltas', () => {
    const counters = { mounts: 1, updates: 0 };
    (window as CounterWindow).__APP_COUNTERS = counters;
    registerPack(regionPack);
    const runner = createAvalancheHookRunner();
    runner.start();
    counters.updates = 3;
    runner.step({ id: 1, components: 3, startTime: 0, endTime: 1, root: {} as never });
    counters.updates = 4;
    counters.mounts = 3;
    runner.step({ id: 2, components: 3, startTime: 1, endTime: 2, root: {} as never });
    const result = runner.collect()!['regions.counters'];
    expect(result.instructions).toBe(regionPack.instructions);
    expect(result.start).toEqual({ available: true });
    expect(result.steps).toEqual({ 1: { updates: 3 }, 2: { updates: 1, mounts: 2 } });
    expect(result.end).toEqual({ commits: 2, total: { updates: 4, mounts: 2 } });
  });

  it('runs onInit once at registration so a pack creates the globals it reads', () => {
    const status = registerPack({
      ...regionPack,
      avalancheExtensions: {
        counters: { ...regionPack.avalancheExtensions.counters, onInit: 'window.__APP_COUNTERS = window.__APP_COUNTERS || { mounts: 0 }; window.__INIT_ID = ctx.id;' },
      },
    });
    expect(status.extensions[0].scripts).toEqual(['onInit', 'onStart', 'onStep', 'onEnd']);
    expect(status.initErrors).toEqual([]);
    expect((window as CounterWindow).__APP_COUNTERS).toEqual({ mounts: 0 });
    expect((window as { __INIT_ID?: string }).__INIT_ID).toBe('regions.counters');

    const runner = createAvalancheHookRunner();
    runner.start();
    (window as CounterWindow).__APP_COUNTERS!.mounts = 2;
    runner.step({ id: 1, components: 2, startTime: 0, endTime: 1, root: {} as never });
    expect(runner.collect()!['regions.counters']).toMatchObject({ start: { available: true }, steps: { 1: { mounts: 2 } } });
    delete (window as { __INIT_ID?: string }).__INIT_ID;
  });

  it('records an onInit failure and still registers the pack', () => {
    const status = registerPack({ id: 'init-fails', avalancheExtensions: { slot: { onInit: 'throw new Error("no slot")' } } });
    expect(status.initErrors).toEqual(['init-fails.slot: Error: no slot']);
    expect(listPacks().map((pack) => pack.id)).toEqual(['init-fails']);
  });

  it('runs the function onInit returns when the pack unregisters', () => {
    const host = window as { __PACK_LIVE?: boolean };
    registerPack({ id: 'cleans', avalancheExtensions: { slot: { onInit: 'window.__PACK_LIVE = true; return () => { delete window.__PACK_LIVE; };' } } });
    expect(host.__PACK_LIVE).toBe(true);
    expect(unregisterPack('cleans')).toBe(true);
    expect(host.__PACK_LIVE).toBeUndefined();
  });

  it('cleans up the old version before a same-id pack initializes', () => {
    const host = window as { __PACK_LOG?: string[] };
    host.__PACK_LOG = [];
    const version = (v: number) => ({
      id: 'upgrades',
      avalancheExtensions: { slot: { onInit: `window.__PACK_LOG.push('init ${v}'); return () => window.__PACK_LOG.push('cleanup ${v}');` } },
    });
    registerPack(version(1));
    const status = registerPack(version(2));
    expect(host.__PACK_LOG).toEqual(['init 1', 'cleanup 1', 'init 2']);
    expect(status.initErrors).toEqual([]);
    resetPacks();
    expect(host.__PACK_LOG).toEqual(['init 1', 'cleanup 1', 'init 2', 'cleanup 2']);
    delete host.__PACK_LOG;
  });

  it('reports a throwing cleanup in the replacing version and still registers it', () => {
    const throwing = { id: 'bad-cleanup', avalancheExtensions: { slot: { onInit: 'return () => { throw new Error("stuck"); };' } } };
    registerPack(throwing);
    const status = registerPack(throwing);
    expect(status.initErrors).toEqual(['bad-cleanup.slot cleanup: Error: stuck']);
    expect(listPacks().map((pack) => pack.id)).toEqual(['bad-cleanup']);
  });

  it('composes named extensions with separate state, results, and instructions', () => {
    registerPack({
      id: 'combo',
      instructions: 'pack-level guide',
      avalancheExtensions: {
        a: { instructions: 'a counts commits', onStart: 'ctx.state.n = 0;', onStep: 'ctx.state.n += 1; return ctx.state.n;' },
        b: { onStep: 'if (ctx.commit.id === 1) throw new Error("b failed"); return "ok";' },
      },
    });
    const runner = createAvalancheHookRunner();
    runner.start();
    runner.step({ id: 1, components: 1, startTime: 0, endTime: 1, root: {} as never });
    runner.step({ id: 2, components: 1, startTime: 1, endTime: 2, root: {} as never });
    const result = runner.collect()!;
    expect(Object.keys(result)).toEqual(['combo.a', 'combo.b']);
    expect(result['combo.a']).toMatchObject({ instructions: 'a counts commits', steps: { 1: 1, 2: 2 }, errorCount: 0 });
    expect(result['combo.b']).toMatchObject({ instructions: 'pack-level guide', steps: { 2: 'ok' }, errorCount: 1 });
    unregisterPack('combo');
    expect(runner.collect()).toBeNull();
  });

  it('reports a script that does not compile from its phase', () => {
    const status = registerPack({ id: 'broken', avalancheExtensions: { x: { onStep: 'return (' } } });
    expect(status.compileErrors[0]).toMatch(/^broken\.x onStep did not compile/);
    const runner = createAvalancheHookRunner();
    runner.start();
    runner.step({ id: 1, components: 1, startTime: 0, endTime: 1, root: {} as never });
    expect(runner.collect()!['broken.x'].errors[0].message).toMatch(/onStep did not compile/);
  });
});
