// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { lineStartsOf, nameOccurrence } from './component-occurrence';
import { parseSourceMap } from './source-map';
import type { ModuleMaps } from './module-maps';

const URL = 'https://app.example.test/assets/index.js';
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function vlq(value: number): string {
  let rest = value < 0 ? (-value << 1) | 1 : value << 1;
  let out = '';
  do {
    let digit = rest & 31;
    rest >>>= 5;
    if (rest > 0) digit |= 32;
    out += B64[digit];
  } while (rest > 0);
  return out;
}

/** A one-line generated module whose segments are [generatedColumn, authoredLine, authoredColumn], 0-based. */
function moduleOf(code: string, authored: string, segments: Array<[number, number, number]>): ModuleMaps {
  let previous = [0, 0, 0];
  const mappings = segments.map((segment) => {
    const encoded = [segment[0] - previous[0]!, 0, segment[1] - previous[1]!, segment[2] - previous[2]!].map(vlq).join('');
    previous = segment;
    return encoded;
  }).join(',');
  const map = JSON.stringify({ version: 3, sources: ['src/card.jsx'], sourcesContent: [authored], names: [], mappings });
  return { code, maps: parseSourceMap(map), sourceBaseUrl: URL };
}

function name(code: string, text: string, module: ModuleMaps) {
  const offset = code.indexOf(text);
  return nameOccurrence(text, { script: { key: URL, url: URL, text: null }, module, offset }, lineStartsOf(code));
}

describe('nameOccurrence keyword guard', () => {
  it('reads the name after `export function` when the mapping lands on `export`', () => {
    const authored = 'export function ProjectCard() {\n  return null;\n}\n';
    const code = 'function s(){return null}';
    const origin = name(code, code, moduleOf(code, authored, [[0, 0, 0], [9, 0, 0]]));
    expect(origin).toMatchObject({ status: 'resolved', name: 'ProjectCard', nameEvidence: 'map-name' });
  });

  it('does not take the `null` of a ternary for a binding name', () => {
    const authored = 'const x = c ? null : function () {\n  return 1;\n};\n';
    const code = 'x=c?null:function(){return 1}';
    const origin = name(code, 'function(){return 1}', moduleOf(code, authored, [[4, 0, 14], [9, 0, 21]]));
    expect(origin.status).toBe('resolved');
    expect(origin.name).toBeNull();
    expect(origin.definition).toMatchObject({ lineNumber: 1, columnNumber: 22 });
  });

  it('keeps a binding name that starts with a keyword', () => {
    const authored = 'const functionalCard = function () {\n  return 1;\n};\n';
    const code = 'f=function(){return 1}';
    const origin = name(code, 'function(){return 1}', moduleOf(code, authored, [[0, 0, 6], [2, 0, 23]]));
    expect(origin).toMatchObject({ name: 'functionalCard', nameEvidence: 'binding-map-name' });
  });

  it('does not take `extends` for the own name of an anonymous class', () => {
    const authored = 'export default class extends Base {\n  render() { return null; }\n}\n';
    const code = 'class extends B{render(){return null}}';
    const origin = name(code, code, moduleOf(code, authored, [[0, 0, 0]]));
    expect(origin.status).toBe('resolved');
    expect(origin.name).toBeNull();
  });

  it('does not take `return` for the name when the mapping lands on the body', () => {
    const authored = 'function () {\n  return <Row />;\n}\n';
    const code = 'function a(){return r(o,{})}';
    const origin = name(code, code, moduleOf(code, authored, [[0, 0, 0], [9, 1, 2]]));
    expect(origin.name).toBeNull();
  });
});
