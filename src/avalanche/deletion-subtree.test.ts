import { describe, expect, it } from 'vitest';
import { countComponentSubtree, firstComponentInSubtree, forEachChild } from './deletion-subtree';
import type { Fiber } from './internals';

function fiber(tag: number, name: string, ...children: Fiber[]): Fiber {
  const f = { tag, type: name, child: children[0] ?? null, sibling: null, return: null } as unknown as Fiber;
  children.forEach((child, i) => {
    child.return = f;
    child.sibling = children[i + 1] ?? null;
  });
  return f;
}
const component = (name: string, ...children: Fiber[]) => fiber(0, name, ...children);
const host = (name: string, ...children: Fiber[]) => fiber(5, name, ...children);

describe('deletion subtree walks', () => {
  // [root, live]: the root's sibling must never be visited.
  function rootWithLiveSibling(root: Fiber): Fiber {
    root.sibling = component('Live', component('LiveChild'));
    return root;
  }

  it('lists children in order without leaving the parent', () => {
    const root = rootWithLiveSibling(component('Root', component('A'), host('b'), component('C')));
    const names: unknown[] = [];
    forEachChild(root, child => names.push(child.type));
    expect(names).toEqual(['A', 'b', 'C']);
  });

  it('counts the root subtree and ignores the root sibling', () => {
    const root = rootWithLiveSibling(component('Root', component('A', component('A1')), component('B')));
    expect(countComponentSubtree(root)).toEqual({ components: 4, subtrees: 1 });
    expect(countComponentSubtree(null)).toEqual({ components: 0, subtrees: 0 });
  });

  it('finds the first component in document order inside a host root only', () => {
    const wrapped = rootWithLiveSibling(host('div', host('span', component('Deep')), component('Shallow')));
    expect(firstComponentInSubtree(wrapped)?.type).toBe('Deep');
    const empty = rootWithLiveSibling(host('ul', host('li')));
    expect(firstComponentInSubtree(empty)).toBeNull();
  });
});
