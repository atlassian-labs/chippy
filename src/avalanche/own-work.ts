/**
 * Spans of time Chippy spent on its own work in the page, and the rule that
 * tells a long frame Chippy caused from one the page caused.
 *
 * The bridge records two kinds of span:
 * - a command span, from a command's receipt until its result is sent. It can
 *   include waits (name recovery fetching source maps, a script awaiting a
 *   timer) during which the page ran frames of its own.
 * - a busy span (`busy: true`), a synchronous stretch of Chippy's code: a
 *   command handler, a result read, result serialization, a snapshot. Nothing
 *   else ran on the main thread during it.
 *
 * Chrome leaves extension scripts out of long animation frame attribution, so
 * a frame Chippy caused lists no scripts. When the page wraps event listeners
 * (a framework that wraps `WebSocket` handlers, say), the frame instead lists
 * the page's wrapper as the script that ran Chippy's code. Busy spans resolve
 * both: time inside a busy span is Chippy's, whichever script the browser
 * named.
 *
 * Commands that act on the page on purpose (a click, a script, an invoked
 * handler, an update) are stimuli: the page's response to them is the page's
 * work, so their spans never make a frame Chippy's.
 *
 * Recording costs two `performance.now()` reads per span and a bounded ring,
 * kept whether or not Avalanche is capturing. The ring lives on a global, so
 * every copy of the runtime loaded into one page shares it.
 */

export type OwnWorkSpan = { start: number; end: number; label: string; busy?: true };

/** Commands whose page work is the stimulus being measured, not Chippy's overhead. */
export const STIMULUS_COMMANDS: ReadonlySet<string> = new Set([
  'page-click',
  'fiber-invoke',
  'fiber-schedule-update',
  'eval-script',
  'reload',
  'storybook-force-remount',
]);

const MAX_SPANS = 200;
const MERGE_GAP_MS = 1;
const STORE = Symbol.for('chippy.ownWork');

function store(): OwnWorkSpan[] {
  const holder = globalThis as unknown as Record<symbol, OwnWorkSpan[] | undefined>;
  if (!Array.isArray(holder[STORE])) holder[STORE] = [];
  return holder[STORE]!;
}

const round = (value: number): number => Math.round(value * 10) / 10;

export function noteOwnWork(start: unknown, end: unknown, label: unknown = '', flags?: { busy?: unknown }): void {
  const from = Number(start);
  const to = Number(end);
  if (!Number.isFinite(from) || !Number.isFinite(to) || to < from) return;
  const spans = store();
  const span: OwnWorkSpan = { start: round(from), end: round(to), label: String(label).slice(0, 60), ...(flags?.busy === true && { busy: true as const }) };
  // Back-to-back busy stretches of one kind (name recovery runs once per
  // component type) extend the last span instead of filling the ring.
  const last = spans[spans.length - 1];
  if (span.busy && last?.busy && last.label === span.label && span.start >= last.start && span.start - last.end <= MERGE_GAP_MS) {
    last.end = Math.max(last.end, span.end);
    return;
  }
  spans.push(span);
  if (spans.length > MAX_SPANS) spans.splice(0, spans.length - MAX_SPANS);
}

/** Spans that ended at or after `since`, oldest first. */
export function ownWorkSince(since = -Infinity): OwnWorkSpan[] {
  return store().filter((span) => span.end >= since);
}

/** Runs `work` and records it as a busy span: synchronous Chippy code, labelled `label`. */
export function busyOwnWork<T>(label: string, work: () => T): T {
  const start = performance.now();
  try {
    return work();
  } finally {
    noteOwnWork(start, performance.now(), label, { busy: true });
  }
}

export function clearOwnWork(): void {
  store().length = 0;
}

export const isStimulusSpan = (span: OwnWorkSpan): boolean => STIMULUS_COMMANDS.has(span.label);

type FrameLike = {
  startTime: number;
  duration: number;
  scripts?: Array<{ duration: number; startTime?: number | null; chippy?: true }>;
};

export interface FrameOwnership {
  /** True when Chippy caused the frame. */
  own: boolean;
  /** Chippy's frame: the span that caused it. The page's frame: a Chippy span it overlapped, or null. */
  span: string | null;
}

const overlaps = (span: OwnWorkSpan, from: number, to: number) => span.start < to && span.end > from;

/** Milliseconds of `[from, to]` covered by `spans`, counting time two spans share once. */
function coveredMs(spans: readonly OwnWorkSpan[], from: number, to: number): number {
  const parts = spans
    .filter((span) => overlaps(span, from, to))
    .map((span) => [Math.max(from, span.start), Math.min(to, span.end)] as const)
    .sort((a, b) => a[0] - b[0]);
  let total = 0;
  let reach = from;
  for (const [start, end] of parts) {
    const begin = Math.max(start, reach);
    if (end > begin) total += end - begin;
    reach = Math.max(reach, end);
  }
  return total;
}

/**
 * The span that covers the most of `[from, to]`. Spans nest (a read's busy span
 * holds the `result` span of the send inside it, and the inner one is recorded
 * first), so record order cannot name the span that caused a frame. On a tie,
 * the earlier start wins: the outer span of a nested pair.
 */
function widest(spans: readonly OwnWorkSpan[], from: number, to: number): OwnWorkSpan {
  let best = spans[0];
  let bestMs = -1;
  for (const span of spans) {
    const ms = Math.min(to, span.end) - Math.max(from, span.start);
    if (ms > bestMs || (ms === bestMs && span.start < best.start)) {
      best = span;
      bestMs = ms;
    }
  }
  return best;
}

/**
 * Decides whether a long frame is Chippy's, in this order:
 * 1. Chippy's busy spans cover at least half of the frame: Chippy's, whichever
 *    script the browser named (a page wrapper that ran Chippy's handler). The
 *    busy span that covers the most of the frame names it.
 * 2. The page's attributed scripts, less the time inside busy spans, cover at
 *    least half of it: the page's.
 * 3. It overlaps a stimulus command: the page's response to the stimulus.
 * 4. A script attributed to Chippy's own files ran in it: Chippy's.
 * 5. It overlaps a command span (no attribution, during a read): Chippy's.
 */
export function classifyFrame(frame: FrameLike, own: readonly OwnWorkSpan[] | undefined): FrameOwnership {
  const from = frame.startTime;
  const to = frame.startTime + frame.duration;
  const near = (own ?? []).filter((span) => overlaps(span, from, to));
  const reads = near.filter((span) => !isStimulusSpan(span));
  const busy = reads.filter((span) => span.busy);
  // A page frame names the command it ran during: a stimulus first, then a command span over a busy stretch.
  const during = (near.find(isStimulusSpan) ?? near.find((span) => !span.busy) ?? near[0])?.label ?? null;

  if (busy.length && coveredMs(busy, from, to) * 2 >= frame.duration) return { own: true, span: widest(busy, from, to).label };

  const scripts = frame.scripts ?? [];
  let pageScriptMs = 0;
  for (const script of scripts) {
    if (script.chippy) continue;
    const duration = script.duration || 0;
    const start = typeof script.startTime === 'number' ? script.startTime : from;
    const end = typeof script.startTime === 'number' ? script.startTime + duration : to;
    pageScriptMs += Math.max(0, duration - (busy.length ? coveredMs(busy, start, end) : 0));
  }
  if (pageScriptMs * 2 >= frame.duration) return { own: false, span: during };
  if (near.some(isStimulusSpan)) return { own: false, span: during };
  if (scripts.some((script) => script.chippy)) return { own: true, span: reads[0]?.label ?? 'chippy-script' };
  if (reads.length) return { own: true, span: reads[0].label };
  return { own: false, span: during };
}

/** A long frame is Chippy's when `classifyFrame` says so. */
export function isOwnFrame(frame: FrameLike, own: readonly OwnWorkSpan[] | undefined): boolean {
  return classifyFrame(frame, own).own;
}
