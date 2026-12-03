// @vitest-environment node
import { afterEach, describe, expect, it, vi } from 'vitest';
import { resetSlice, SLICE_MS, yieldIfDue, yieldToPage } from './page-yield';

/** Queue a page task the way a page would: a posted message. */
function pageTask(order: string[], name: string) {
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    order.push(name);
  };
  channel.port2.postMessage(null);
}

afterEach(() => {
  vi.restoreAllMocks();
  resetSlice();
});

describe('yieldToPage', () => {
  it('resumes behind page tasks queued before it', async () => {
    const order: string[] = [];
    pageTask(order, 'page');
    await yieldToPage();
    order.push('chippy');
    expect(order).toEqual(['page', 'chippy']);
  });
});

describe('yieldIfDue', () => {
  it('runs on within a slice and yields once the slice has run out', async () => {
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const order: string[] = [];
    await yieldIfDue(); // starts a slice
    pageTask(order, 'page');
    now += SLICE_MS - 1;
    await yieldIfDue();
    order.push('within');
    now += 2;
    await yieldIfDue();
    order.push('after');
    expect(order).toEqual(['within', 'page', 'after']);
  });

  it('starts a slice without yielding on the first call', async () => {
    const order: string[] = [];
    pageTask(order, 'page');
    await yieldIfDue();
    order.push('chippy');
    expect(order).toEqual(['chippy']);
    await yieldToPage();
    expect(order).toEqual(['chippy', 'page']);
  });
});
