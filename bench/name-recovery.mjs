// Measures how long production name recovery blocks the page's main thread.
//
// Serves a minified production React bundle with a linked source map and
// COMPONENTS distinct components, plus SCRIPTS large scripts without
// components that every lookup scans. On a fresh page per run, it exports the
// capture with names (the widest name recovery) and records the read's wall
// time, the long animation frames during it, and the longest stretch between
// two macrotasks of a heartbeat on the page.
//
// Builds nothing in the repository; needs the shipped bundles (`yarn shipped:build`).
//   node bench/name-recovery.mjs [components=1500] [scripts=4] [runs=3]
// PROFILE=1 adds the functions with the most self time during the first read.
import { chromium } from 'playwright';
import { readFileSync } from 'node:fs';
import { build } from 'esbuild';

const COMPONENTS = Number(process.argv[2] || 1500);
const SCRIPTS = Number(process.argv[3] || 4);
const RUNS = Number(process.argv[4] || 3);
const PROFILE = process.env.PROFILE === '1';
const ORIGIN = 'https://bench.example.test';
const EXTENSION = '.agents/skills/chippy/extension';

function appSource(count) {
  const parts = ["import { useState } from 'react';", "import { createRoot } from 'react-dom/client';"];
  for (let k = 0; k < count; k += 1) {
    parts.push(`function Item${k}({ tick }) {
  const [open, setOpen] = useState(false);
  return <li data-k="${k}" onClick={() => setOpen(!open)}>{'item-${k}-' + tick}{open ? ' (open ${k})' : ''}</li>;
}`);
  }
  parts.push(`function App() {
  const [tick, setTick] = useState(0);
  return <div><button id="tick" onClick={() => setTick(tick + 1)}>tick</button><ul>${
    Array.from({ length: count }, (_, k) => `<Item${k} tick={tick} />`).join('')
  }</ul></div>;
}
createRoot(document.getElementById('root')).render(<App />);`);
  return parts.join('\n');
}

function vendorSource(index, functions) {
  const parts = [];
  for (let k = 0; k < functions; k += 1) {
    parts.push(`export function vendor${index}_${k}(input) { const out = []; for (const value of input) out.push(String(value) + '-${index}-${k}'); return out.join('|'); }`);
  }
  return parts.join('\n');
}

async function bundle(contents, name, extra = {}) {
  const result = await build({
    stdin: { contents, sourcefile: `src/${name}.jsx`, loader: 'jsx', resolveDir: process.cwd() },
    bundle: true, minify: true, format: 'iife', jsx: 'automatic', sourcemap: 'linked',
    outfile: `assets/${name}.js`, write: false, logLevel: 'silent',
    define: { 'process.env.NODE_ENV': '"production"' }, ...extra,
  });
  const of = (suffix) => result.outputFiles.find((file) => file.path.endsWith(suffix)).text;
  return { [`/assets/${name}.js`]: of('.js'), [`/assets/${name}.js.map`]: of('.js.map') };
}

const files = { ...(await bundle(appSource(COMPONENTS), 'app')) };
for (let index = 0; index < SCRIPTS; index += 1) {
  Object.assign(files, await bundle(vendorSource(index, 6000), `vendor${index}`, { globalName: `vendor${index}` }));
}
const scripts = Object.keys(files).filter((path) => path.endsWith('.js'));
files['/'] = `<div id="root"></div>${scripts.map((path) => `<script src="${path}"></script>`).join('')}`;
const bytes = Object.entries(files).reduce((sum, [, body]) => sum + body.length, 0);

const browser = await chromium.launch({ headless: true });
const shim = readFileSync(`${EXTENSION}/devtools-hook-shim.js`, 'utf8');
const avalanche = readFileSync(`${EXTENSION}/avalanche.iife.js`, 'utf8');

// Self time per function name and script from a CDP CPU profile.
function hottest(profile, limit = 15) {
  const self = new Map();
  const byId = new Map(profile.nodes.map((node) => [node.id, node]));
  const deltas = profile.timeDeltas;
  profile.samples.forEach((id, index) => {
    const frame = byId.get(id).callFrame;
    const key = `${frame.functionName || '(anonymous)'} ${frame.url.split('/').pop()}:${frame.lineNumber + 1}`;
    self.set(key, (self.get(key) ?? 0) + (deltas[index] ?? 0) / 1000);
  });
  return [...self].sort((a, b) => b[1] - a[1]).slice(0, limit).map(([key, ms]) => `${Math.round(ms)}ms ${key}`);
}

async function once(profile) {
  const page = await browser.newPage();
  await page.route(`${ORIGIN}/**`, (route) => {
    const path = new URL(route.request().url()).pathname;
    const body = files[path];
    if (body === undefined) return route.fulfill({ status: 404 });
    const type = path === '/' ? 'text/html' : path.endsWith('.map') ? 'application/json' : 'text/javascript';
    return route.fulfill({ body, contentType: type });
  });
  await page.addInitScript({ content: shim });
  await page.addInitScript({ content: avalanche });
  await page.addInitScript({ content: "window.__AVALANCHE__.install({ detectionMode: 'full', captureFibers: true });" });
  await page.goto(`${ORIGIN}/`);
  await page.locator('#tick').click();
  await page.waitForTimeout(300);
  const cdp = profile ? await page.context().newCDPSession(page) : null;
  if (cdp) {
    await cdp.send('Profiler.enable');
    await cdp.send('Profiler.setSamplingInterval', { interval: 200 });
    await cdp.send('Profiler.start');
  }
  const result = await page.evaluate(async () => {
    const frames = [];
    const observer = new PerformanceObserver((list) => frames.push(...list.getEntries()));
    observer.observe({ type: 'long-animation-frame' });
    // A heartbeat of macrotasks: the longest gap is the longest stretch the
    // page could not run anything else, frames or input.
    let last = performance.now();
    let gap = 0;
    let beating = true;
    const channel = new MessageChannel();
    channel.port1.onmessage = () => {
      const now = performance.now();
      gap = Math.max(gap, now - last);
      last = now;
      if (beating) channel.port2.postMessage(0);
    };
    channel.port2.postMessage(0);
    const av = window.__AVALANCHE__;
    const start = performance.now();
    const read = await av.bridge.evalAvalancheWithNames({ action: 'export', timeoutMs: 20000 }, av, null);
    const wallMs = performance.now() - start;
    await new Promise((done) => setTimeout(done, 200));
    beating = false;
    observer.disconnect();
    const during = frames.filter((frame) => frame.startTime + frame.duration >= start);
    return {
      wallMs,
      longestStretchMs: gap,
      longFrames: during.length,
      worstFrameMs: during.reduce((max, frame) => Math.max(max, frame.duration), 0),
      blockingMs: during.reduce((sum, frame) => sum + (frame.blockingDuration ?? 0), 0),
      nameRecovery: read.nameRecovery,
    };
  });
  if (cdp) result.hottest = hottest((await cdp.send('Profiler.stop')).profile);
  await page.close();
  return result;
}

const round = (value) => Math.round(value);
const runs = [];
for (let run = 0; run < RUNS; run += 1) runs.push(await once(PROFILE && run === 0));
await browser.close();
const median = (key) => round(runs.map((run) => run[key]).sort((a, b) => a - b)[Math.floor(runs.length / 2)]);
console.log(JSON.stringify({
  components: COMPONENTS, scripts: scripts.length, megabytes: +(bytes / 1e6).toFixed(1),
  median: {
    wallMs: median('wallMs'), longestStretchMs: median('longestStretchMs'), worstFrameMs: median('worstFrameMs'),
    longFrames: median('longFrames'), blockingMs: median('blockingMs'),
  },
  nameRecovery: runs[0].nameRecovery,
  ...(PROFILE && { hottest: runs[0].hottest }),
  runs: runs.map(({ nameRecovery, hottest: _, ...rest }) => Object.fromEntries(Object.entries(rest).map(([k, v]) => [k, round(v)]))),
}, null, 1));
