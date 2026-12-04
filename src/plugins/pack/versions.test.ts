import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { getContextProviders } from '../../layout-lab/marker-context';
import { resetPlugins } from '../index';
import { registerPack, resetPacks } from './index';
import { CHIPPY_VERSION, compareVersions, needsNewerChippy } from './versions';

afterEach(() => {
  resetPacks();
  resetPlugins();
  delete (window as { __NEWER_INIT?: boolean }).__NEWER_INIT;
});

describe('Chippy versions', () => {
  it('is the root package version', () => {
    const { version } = JSON.parse(readFileSync(resolve(__dirname, '../../../package.json'), 'utf8'));
    expect(CHIPPY_VERSION).toBe(version);
  });

  it.each([
    ['1.2.0', '1.2.0', 0],
    ['1.2.0', '1.10.0', -1],
    ['2.0.0', '1.99.99', 1],
    ['1.2.0-next.1', '1.2.0', -1],
    ['1.2.0', '1.2.0-next.1', 1],
    ['1.2.0-next.2', '1.2.0-next.10', -1],
  ])('compares %s with %s', (a, b, sign) => {
    expect(Math.sign(compareVersions(a, b))).toBe(sign);
  });

  it('needs a newer Chippy only when the running one is older than minChippy', () => {
    expect(needsNewerChippy(undefined, '1.0.0')).toBe(false);
    expect(needsNewerChippy('1.0.0', '1.0.0')).toBe(false);
    expect(needsNewerChippy('1.0.0', '1.4.2')).toBe(false);
    expect(needsNewerChippy('1.5.0', '1.4.2')).toBe(true);
  });
});

describe('a pack with minChippy', () => {
  it('reports a newer minChippy and still loads the pack', () => {
    const status = registerPack({
      id: 'newer',
      minChippy: '999.0.0',
      components: [{ kind: 'area', match: { names: ['Area'] } }],
      avalancheExtensions: { slot: { onInit: 'window.__NEWER_INIT = true;' } },
    });
    expect(status).toMatchObject({ minChippy: '999.0.0', needsNewerChippy: true, skipped: null, kinds: ['area'] });
    expect(status.warnings).toEqual([`expects Chippy 999.0.0 or newer; this is ${CHIPPY_VERSION}, so some of it may not work`]);
    expect((window as { __NEWER_INIT?: boolean }).__NEWER_INIT).toBe(true);
    expect(getContextProviders().map((provider) => provider.id)).toContain('newer');
  });

  it('is quiet when the running Chippy is new enough', () => {
    expect(registerPack({ id: 'current', minChippy: CHIPPY_VERSION })).toMatchObject({ needsNewerChippy: false, warnings: [] });
    expect(registerPack({ id: 'old', minChippy: '0.0.1' })).toMatchObject({ needsNewerChippy: false, warnings: [] });
  });
});
