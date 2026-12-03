// Chippy's own long frames end to end: the unpacked extension, the helper, and
// a React page. Chrome leaves extension scripts out of long animation frame
// attribution, so a slow Chippy read shows up as a frame without scripts, or,
// on a page that wraps WebSocket listeners, as a frame the page's wrapper ran.
// Both must count as Chippy's, not the page's.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { chromium, type BrowserContext, type Page } from 'playwright';
import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { startReactCompatibilityFixture } from '../test/react-compatibility-fixture';
import { testHelperEnv, withHelperToken } from '../test/helper-auth';

declare const chrome: any;

const SKILL = resolve(__dirname, '../../.agents/skills/chippy');
const HELPER = join(SKILL, 'scripts/chippy-helper-server.js');
const SLOW_READ_MS = 300;
let fixture: Awaited<ReturnType<typeof startReactCompatibilityFixture>>;
let helper: ChildProcess;
let port: number;
let profile: string;
let context: BrowserContext;

async function freePort() {
  const server = createServer();
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  const value = (server.address() as any).port;
  await new Promise<void>((done) => server.close(() => done()));
  return value;
}

async function waitFor<T>(read: () => Promise<T>, accept: (value: T) => boolean, timeoutMs = 15_000) {
  const started = Date.now();
  let latest: T | undefined;
  while (Date.now() - started < timeoutMs) {
    latest = await read();
    if (accept(latest)) return latest;
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`Timed out: ${JSON.stringify(latest)}`);
}

const api = (path: string, body?: unknown) => fetch(`http://127.0.0.1:${port}/__chippy${path}`, withHelperToken(body === undefined
  ? {}
  : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }));

const avalanche = async (clientId: string, body: Record<string, unknown>) =>
  ((await (await api(`/api/pages/${clientId}/avalanche`, body)).json()) as any).result;

// A framework that wraps every WebSocket listener in its own function, so the
// browser names the page's wrapper as the script that ran Chippy's handler.
const WRAP_WEBSOCKET_LISTENERS = `(() => {
  const add = WebSocket.prototype.addEventListener;
  WebSocket.prototype.addEventListener = function (type, listener, options) {
    const wrapped = typeof listener === 'function' ? function pageListenerWrapper(event) { return listener.call(this, event); } : listener;
    return add.call(this, type, wrapped, options);
  };
})();`;

beforeAll(async () => {
  fixture = await startReactCompatibilityFixture();
  port = await freePort();
  helper = spawn(process.execPath, [HELPER, '--host', '127.0.0.1', '--port', String(port)], { env: testHelperEnv(), stdio: 'ignore' });
  await waitFor(() => api('/health').then((r) => r.ok).catch(() => false), Boolean);
  profile = mkdtempSync(join(tmpdir(), 'chippy-own-frames-'));
  const extension = join(SKILL, 'extension');
  context = await chromium.launchPersistentContext(profile, {
    channel: 'chromium',
    headless: true,
    args: [`--disable-extensions-except=${extension}`, `--load-extension=${extension}`],
  });
  const worker = context.serviceWorkers()[0] ?? await context.waitForEvent('serviceworker');
  await worker.evaluate(({ origin, helperBaseUrl }) => chrome.storage.local.set({
    helperBaseUrl, enabledOrigins: { [origin]: true },
  }), { origin: new URL(fixture.url).origin, helperBaseUrl: `http://127.0.0.1:${port}` });
}, 60_000);

afterAll(async () => {
  await context?.close();
  helper?.kill('SIGTERM');
  await fixture?.stop();
  if (profile) rmSync(profile, { recursive: true, force: true });
});

async function openCapturedPage(wrapListeners: boolean): Promise<{ page: Page; clientId: string }> {
  const page = await context.newPage();
  if (wrapListeners) await page.addInitScript({ content: WRAP_WEBSOCKET_LISTENERS });
  const url = `${new URL(fixture.url).origin}/stock`;
  await page.goto(url);
  const pages = await waitFor(
    async () => ((await (await api('/api/pages')).json()) as any).pages.filter((entry: any) => entry.page?.url === url && entry.connected !== false),
    (matches: any[]) => matches.length >= 1,
  );
  const clientId = pages[pages.length - 1].clientId;
  await avalanche(clientId, { action: 'install' });
  await waitFor(() => page.evaluate(() => (window as any).__AVALANCHE__?.status?.().installed === true), Boolean);
  // Stand in for a read that is slow on a large capture: Chippy's own read
  // of the capture keeps the main thread busy while it builds the result.
  await page.evaluate((ms) => {
    const av = (window as any).__AVALANCHE__;
    const report = av.report;
    av.report = function (...args: unknown[]) {
      if ((window as any).__slowRead) {
        (window as any).__slowRead = false;
        const start = performance.now();
        (window as any).__slowReadAt = start;
        while (performance.now() < start + ms) { /* busy */ }
      }
      return report.apply(this, args);
    };
  }, SLOW_READ_MS);
  return { page, clientId };
}

// The frame that contains the slow read, not just any long frame: a loaded
// machine can add long frames of its own.
const containing = (at: number) => (e: any) => e.duration >= SLOW_READ_MS && e.startTime <= at && at <= e.startTime + e.duration;

async function slowReadFrame(page: Page, clientId: string) {
  await page.evaluate(() => { (window as any).__slowRead = true; });
  await avalanche(clientId, { action: 'summary' });
  const at = await page.evaluate(() => (window as any).__slowReadAt as number);
  // The browser reports the frame after it ends; the next read carries it.
  const { payload } = await waitFor(
    () => avalanche(clientId, { action: 'perf', types: 'long-animation-frame' }),
    (result: any) => (result?.payload?.entries?.['long-animation-frame']?.items ?? []).some(containing(at)),
  );
  return { payload, frame: payload.entries['long-animation-frame'].items.find(containing(at)) };
}

describe("Chippy's own long frames", () => {
  it.each([
    ['without attributed scripts', false],
    ['run by a page wrapper of WebSocket listeners', true],
  ])('counts a slow read %s as Chippy\'s', async (_name, wrapListeners) => {
    const { page, clientId } = await openCapturedPage(wrapListeners);
    try {
      const { payload, frame } = await slowReadFrame(page, clientId);
      if (wrapListeners) {
        // The browser credits the page's wrapper, not Chippy.
        expect(frame.scripts.length).toBeGreaterThan(0);
        expect(frame.scripts.some((s: any) => s.chippy)).toBe(false);
      } else {
        expect(frame.scripts).toEqual([]);
      }
      expect(frame.chippy).toBe('eval-avalanche');
      expect(payload.summary.chippyFrames.count).toBeGreaterThanOrEqual(1);
      expect(payload.summary.chippyFrames.spans).toBeGreaterThan(0);
      expect(payload.summary.worstFrame?.id).not.toBe(frame.id);
    } finally {
      await page.close();
    }
  }, 60_000);
});
