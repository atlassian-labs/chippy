import { describe, expect, it } from 'vitest';
import { createScriptIndex, KEY_LENGTH, scanOffsets } from './anchor-index';

// A deterministic generator, so a failure reproduces.
function random(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) >>> 0;
    return state % below;
  };
}

const pieces = [
  'function a(e){return e.x}', 'function(e){return e}', 'e=>e.x', '(e,t)=>{', 'class A extends B{render(){',
  'return ', '}', ';', 'var t=', '"function"', '=>=>', 'functionfunction', 'classy', 'x', ' ',
];

function sample(next: (below: number) => number, parts: number): string {
  let out = '';
  for (let k = 0; k < parts; k += 1) out += pieces[next(pieces.length)];
  return out;
}

describe('createScriptIndex', () => {
  it('finds the same offsets as a repeated indexOf', async () => {
    const next = random(7);
    for (let round = 0; round < 40; round += 1) {
      const code = sample(next, 400);
      const index = createScriptIndex(code);
      for (let probe = 0; probe < 30; probe += 1) {
        const start = next(code.length - 1);
        const text = code.slice(start, start + 12 + next(80));
        const limit = 1 + next(5);
        expect(await index.offsetsOf(text, limit), JSON.stringify({ round, text, limit })).toEqual(scanOffsets(code, text, limit));
      }
    }
  });

  it('reports overlapping repeats once, as indexOf does', async () => {
    const unit = `function f(){return 1}${'x'.repeat(KEY_LENGTH)}`;
    const code = unit.repeat(3);
    const text = unit + unit.slice(0, 8);
    expect(await createScriptIndex(code).offsetsOf(text, 10)).toEqual(scanOffsets(code, text, 10));
    expect(scanOffsets(code, text, 10)).toEqual([0]);
  });

  it('falls back to a scan for text without an anchor or a full key', async () => {
    const code = 'var a=1;function b(){};var a=1;';
    const index = createScriptIndex(code);
    expect(await index.offsetsOf('var a=1;', 10)).toEqual([0, 23]);
    expect(await index.offsetsOf('function b(){}', 10)).toEqual([8]);
  });

  it('wraps every stretch of synchronous work', async () => {
    const code = `${'function a(){return 1};'.repeat(50)}e=>e.value.that.is.long.enough.to.key`;
    const runs: number[] = [];
    let inside = false;
    const index = createScriptIndex(code, (work) => {
      inside = true;
      try { return work(); } finally { inside = false; runs.push(1); }
    });
    const offsets = await index.offsetsOf('e=>e.value.that.is.long.enough.to.key', 10);
    expect(offsets).toEqual([code.indexOf('e=>')]);
    expect(inside).toBe(false);
    expect(runs.length).toBeGreaterThanOrEqual(2);
  });
});
