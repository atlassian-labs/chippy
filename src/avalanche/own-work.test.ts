import { afterEach, describe, expect, it } from 'vitest';
import { busyOwnWork, classifyFrame, clearOwnWork, isOwnFrame, noteOwnWork, ownWorkSince } from './own-work';

const span = [{ start: 100, end: 400, label: 'eval-avalanche' }];
const page = (duration: number) => ({ duration, chippy: undefined });

describe('own work', () => {
  afterEach(clearOwnWork);

  it('records valid spans in a bounded ring and reads them by end time', () => {
    noteOwnWork(10, 20.04, 'snapshot');
    noteOwnWork(30, 25, 'backwards');
    noteOwnWork('x', 40);
    for (let i = 0; i < 250; i += 1) noteOwnWork(100 + i, 101 + i, 'command');
    const spans = ownWorkSince();
    expect(spans).toHaveLength(200);
    expect(spans[0]).toEqual({ start: 150, end: 151, label: 'command' });
    expect(ownWorkSince(349)).toHaveLength(2);
  });

  it("counts a frame as Chippy's when it overlaps Chippy's work and page scripts cover less than half", () => {
    expect(isOwnFrame({ startTime: 200, duration: 100, scripts: [] }, span)).toBe(true);
    expect(isOwnFrame({ startTime: 200, duration: 100, scripts: [page(30)] }, span)).toBe(true);
  });

  it('keeps page frames that ran during a Chippy span or outside every span', () => {
    // The page's own scripts dominate: a page frame during a Chippy wait.
    expect(isOwnFrame({ startTime: 200, duration: 100, scripts: [page(80)] }, span)).toBe(false);
    expect(isOwnFrame({ startTime: 500, duration: 100, scripts: [] }, span)).toBe(false);
    expect(isOwnFrame({ startTime: 500, duration: 100, scripts: [] }, undefined)).toBe(false);
  });

  it('trusts scripts the browser attributed to Chippy without a span', () => {
    expect(isOwnFrame({ startTime: 500, duration: 100, scripts: [{ duration: 90, chippy: true }] }, undefined)).toBe(true);
  });

  it("counts a frame the page's listener wrapper ran as Chippy's when busy spans cover it", () => {
    // A page that wraps WebSocket listeners: the browser names the page's wrapper for the whole frame.
    const wrapper = { duration: 410, startTime: 1005, invoker: 'WebSocket.onmessage' };
    const own = [
      { start: 1000, end: 1600, label: 'eval-avalanche' },
      { start: 1005, end: 1400, label: 'eval-avalanche', busy: true as const },
    ];
    expect(classifyFrame({ startTime: 1000, duration: 427, scripts: [wrapper] }, own)).toEqual({ own: true, span: 'eval-avalanche' });
    // Without busy spans the wrapper's time reads as the page's.
    expect(classifyFrame({ startTime: 1000, duration: 427, scripts: [wrapper] }, own.slice(0, 1))).toEqual({ own: false, span: 'eval-avalanche' });
  });

  it('names a Chippy frame by the busy span that covers the most of it, not the first recorded', () => {
    // The bridge's send() records its `result` span before the read's busy span
    // that wraps it ends, so the inner span comes first in the ring.
    const wrapper = { duration: 320, startTime: 1000, invoker: 'WebSocket.onmessage' };
    const result = { start: 1305, end: 1315, label: 'result', busy: true as const };
    const read = { start: 1000, end: 1316, label: 'eval-avalanche', busy: true as const };
    const frame = { startTime: 998, duration: 330, scripts: [wrapper] };
    expect(classifyFrame(frame, [result, read])).toEqual({ own: true, span: 'eval-avalanche' });
    expect(classifyFrame(frame, [read, result])).toEqual({ own: true, span: 'eval-avalanche' });
    // Equal cover: the outer span of a nested pair, which starts first.
    const inner = { start: 1000, end: 1316, label: 'result', busy: true as const };
    expect(classifyFrame({ ...frame, startTime: 1000 }, [inner, { ...read, start: 990 }])).toEqual({ own: true, span: 'eval-avalanche' });
  });

  it("counts an unattributed frame inside a read as Chippy's, and names the read", () => {
    expect(classifyFrame({ startTime: 2000, duration: 317, scripts: [] }, [{ start: 1990, end: 2400, label: 'eval-avalanche' }]))
      .toEqual({ own: true, span: 'eval-avalanche' });
  });

  it('keeps page script time outside busy spans as the page\'s', () => {
    // Chippy's busy stretch covers 40 ms; the page's script ran 160 ms after it in the same frame.
    const own = [{ start: 1000, end: 1040, label: 'result', busy: true as const }, { start: 990, end: 1300, label: 'eval-avalanche' }];
    const frame = { startTime: 1000, duration: 200, scripts: [{ duration: 160, startTime: 1040 }] };
    expect(classifyFrame(frame, own)).toEqual({ own: false, span: 'eval-avalanche' });
  });

  it("leaves frames during a stimulus to the page, even without attribution or inside the handler's busy span", () => {
    const click = [{ start: 500, end: 900, label: 'page-click' }, { start: 500, end: 800, label: 'page-click', busy: true as const }];
    expect(classifyFrame({ startTime: 520, duration: 250, scripts: [] }, click)).toEqual({ own: false, span: 'page-click' });
    // A read running beside the stimulus does not claim it.
    expect(classifyFrame({ startTime: 520, duration: 250, scripts: [] }, [...click, { start: 400, end: 1000, label: 'eval-avalanche' }]))
      .toEqual({ own: false, span: 'page-click' });
  });

  it('keeps busy flags only when set and shares the ring across runtime copies', () => {
    noteOwnWork(1, 2, 'result', { busy: true });
    noteOwnWork(3, 4, 'eval-avalanche', { busy: 'yes' });
    const shared = (globalThis as unknown as Record<symbol, unknown[]>)[Symbol.for('chippy.ownWork')];
    expect(shared).toEqual([{ start: 1, end: 2, label: 'result', busy: true }, { start: 3, end: 4, label: 'eval-avalanche' }]);
    shared.push({ start: 5, end: 6, label: 'snapshot' });
    expect(ownWorkSince(5)).toEqual([{ start: 5, end: 6, label: 'snapshot' }]);
  });

  it('merges back-to-back busy spans of one kind and times busy work', () => {
    noteOwnWork(10, 12, 'name-recovery', { busy: true });
    noteOwnWork(12.5, 14, 'name-recovery', { busy: true });
    noteOwnWork(20, 21, 'name-recovery', { busy: true });
    noteOwnWork(21, 22, 'result', { busy: true });
    expect(ownWorkSince().map((s) => [s.start, s.end, s.label])).toEqual([[10, 14, 'name-recovery'], [20, 21, 'name-recovery'], [21, 22, 'result']]);
    expect(busyOwnWork('eval-avalanche', () => 42)).toBe(42);
    expect(() => busyOwnWork('eval-avalanche', () => { throw new Error('read failed'); })).toThrow('read failed');
    expect(ownWorkSince().slice(-1)[0]).toMatchObject({ label: 'eval-avalanche', busy: true });
  });
});

