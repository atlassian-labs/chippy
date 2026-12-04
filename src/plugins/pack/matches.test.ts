import { afterEach, describe, expect, it } from 'vitest';
import { createAvalancheHookRunner, resetAvalancheHooks } from '../../avalanche/avalanche-hooks';
import { getContextProviders } from '../../layout-lab/marker-context';
import { listPlugins, resetPlugins } from '../index';
import { listPacks, registerPack, registerPacks, resetPacks, unregisterPack } from './index';
import { packFitsUrl } from './matches';

type InitWindow = { __SCOPED_INIT?: number };
const here = () => location.origin;

// A neutral pack with every part that `matches` must keep from running.
const scoped = (matches: unknown) => ({
  id: 'scoped',
  matches,
  components: [{ kind: 'area', match: { names: ['Area'] } }],
  avalancheExtensions: {
    slot: { onInit: 'window.__SCOPED_INIT = (window.__SCOPED_INIT || 0) + 1;', onStep: 'return ctx.commit.id;' },
  },
});

function stepOnce() {
  const runner = createAvalancheHookRunner();
  runner.start();
  runner.step({ id: 1, components: 1, startTime: 0, endTime: 1, root: {} as never });
  return runner.collect();
}

afterEach(() => {
  resetPacks();
  resetPlugins();
  resetAvalancheHooks();
  history.replaceState(null, '', '/');
  delete (window as InitWindow).__SCOPED_INIT;
});

describe('packFitsUrl', () => {
  const url = 'https://app.example.com/projects/7/board?view=list#top';

  it.each([
    [undefined, true],
    [[{ origin: 'https://app.example.com' }], true],
    [[{ origin: 'https://other.example.com' }], false],
    [[{ origin: 'http://app.example.com' }], false],
    [[{ path: '^/projects/\\d+/' }], true],
    [[{ path: '^/settings' }], false],
    [[{ path: 'view=list' }], false],
    [[{ origin: 'https://app.example.com', path: '^/settings' }], false],
    [[{ origin: 'https://other.example.com' }, { path: '/board$' }], true],
    [[], false],
  ])('%j on the page is %s', (matches, fits) => {
    expect(packFitsUrl(matches, url)).toBe(fits);
  });

  it('fits only an unscoped pack when the page has no URL', () => {
    expect(packFitsUrl(undefined, null)).toBe(true);
    expect(packFitsUrl([{ path: '.' }], null)).toBe(false);
  });
});

describe('registering a scoped pack', () => {
  it('skips a pack whose matches do not fit: no onInit, no provider, no extensions', () => {
    const status = registerPack(scoped([{ origin: 'https://other.example.com' }]));
    expect(status).toMatchObject({
      id: 'scoped',
      skipped: 'url',
      matches: [{ origin: 'https://other.example.com' }],
      kinds: [],
      extensions: [],
      compileErrors: [],
      initErrors: [],
    });
    expect((window as InitWindow).__SCOPED_INIT).toBeUndefined();
    expect(getContextProviders().map((provider) => provider.id)).not.toContain('scoped');
    expect(listPlugins().map((plugin) => plugin.id)).not.toContain('scoped');
    expect(stepOnce()).toBeNull();
    expect(listPacks()).toEqual([status]);
  });

  it('runs a pack whose origin and path fit the page', () => {
    history.replaceState(null, '', '/projects/7');
    const status = registerPack(scoped([{ origin: here(), path: '^/projects/' }]));
    expect(status).toMatchObject({ skipped: null, kinds: ['area'], matches: [{ origin: here(), path: '^/projects/' }] });
    expect((window as InitWindow).__SCOPED_INIT).toBe(1);
    expect(getContextProviders().map((provider) => provider.id)).toContain('scoped');
    expect(stepOnce()!['scoped.slot'].steps).toEqual({ 1: 1 });
  });

  it('checks the scope once: a route change keeps a loaded pack running', () => {
    history.replaceState(null, '', '/projects/7');
    registerPack(scoped([{ path: '^/projects/' }]));
    history.pushState(null, '', '/settings');
    expect(stepOnce()!['scoped.slot'].steps).toEqual({ 1: 1 });
    expect(listPacks()[0].skipped).toBeNull();
  });

  it('re-checks the scope when the pack registers again', () => {
    history.replaceState(null, '', '/projects/7');
    registerPack({ ...scoped([{ path: '^/projects/' }]), avalancheExtensions: { slot: { onInit: 'window.__SCOPED_INIT = 1; return () => { delete window.__SCOPED_INIT; };' } } });
    history.pushState(null, '', '/settings');
    const status = registerPack(scoped([{ path: '^/projects/' }]));
    expect(status.skipped).toBe('url');
    // The skipped version still unloads the one that ran, cleanup included.
    expect((window as InitWindow).__SCOPED_INIT).toBeUndefined();
    expect(getContextProviders().map((provider) => provider.id)).not.toContain('scoped');
  });

  it('never fits a matches entry that uses an unknown key, but another entry can', () => {
    const narrowed = registerPack(scoped([{ origin: here(), futureQuery: 'tab=1' }]));
    expect(narrowed).toMatchObject({ skipped: 'url', matches: [], skippedKeys: ['matches[0].futureQuery'] });
    expect(narrowed.warnings).toEqual(['matches[0] never fits: this Chippy does not read matches[0].futureQuery']);

    const fallback = registerPack(scoped([{ origin: here(), futureQuery: 'tab=1' }, { origin: here() }]));
    expect(fallback).toMatchObject({ skipped: null, matches: [{ origin: here() }], kinds: ['area'] });
  });

  it('counts a skipped pack as loaded and unloads it by id', () => {
    const [result] = registerPacks([scoped([{ path: '^/elsewhere' }])]);
    expect(result).toMatchObject({ ok: true, pack: { id: 'scoped', skipped: 'url' } });
    expect(unregisterPack('scoped')).toBe(true);
    expect(listPacks()).toEqual([]);
  });
});
