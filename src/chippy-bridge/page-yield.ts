/**
 * Give the page the main thread back during long background work.
 *
 * Name recovery scans every loaded script once per component type. Its
 * `await`s on cached modules resolve as microtasks, so without an explicit
 * yield a whole warm-up runs as one task and blocks input and rendering for
 * its full duration. `yieldIfDue` ends the current task once a slice of work
 * has run, so the page can handle input and paint between slices.
 */

/** Longest stretch of Chippy work between yields; well under a 50 ms long task. */
export const SLICE_MS = 16;

let sliceStart = Number.NEGATIVE_INFINITY;

/**
 * Resolve in a later task, queued behind the page's own tasks. Not
 * `scheduler.yield()`: its continuation runs ahead of the page's queued
 * timers and messages, which would leave them waiting for all of Chippy's
 * work.
 */
export function yieldToPage(): Promise<void> {
  if (typeof MessageChannel === 'function') {
    return new Promise((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/**
 * Yield to the page when `sliceMs` have passed since the last yield;
 * otherwise return at once. Time spent waiting, for a fetch say, counts too,
 * so the first call after a wait may yield early; that costs one task hop.
 */
export async function yieldIfDue(sliceMs = SLICE_MS): Promise<void> {
  if (performance.now() - sliceStart < sliceMs) return;
  if (sliceStart !== Number.NEGATIVE_INFINITY) await yieldToPage();
  sliceStart = performance.now();
}

/** Test hook: forget the current slice. */
export function resetSlice(): void {
  sliceStart = Number.NEGATIVE_INFINITY;
}
