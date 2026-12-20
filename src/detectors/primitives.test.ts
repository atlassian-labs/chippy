import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type Fiber,
  type FiberRoot,
  type ReactDevToolsHook,
  connectReactDevTools,
  describeHookState,
  diffDeps,
  findHookChurn,
  installReactDevToolsHook,
  markFiberForRender,
  matchesComponent,
  matchesName,
  readScheduledLane,
  snapshotHooks,
  walkScope,
} from './index';

const g = globalThis as any;
afterEach(() => { delete g.__REACT_DEVTOOLS_GLOBAL_HOOK__; });

function fiber(partial: Partial<Fiber> = {}): Fiber {
  return {
    tag: 0, key: null, elementType: null, type: null, stateNode: null, memoizedState: null, memoizedProps: null,
    pendingProps: null, updateQueue: null, flags: 0, subtreeFlags: 0, lanes: 0, childLanes: 0, index: 0,
    alternate: null, return: null, child: null, sibling: null, ...partial,
  };
}

function link(parent: Fiber, ...children: Fiber[]): Fiber {
  parent.child = children[0] ?? null;
  children.forEach((child, index) => { child.return = parent; child.sibling = children[index + 1] ?? null; });
  return parent;
}

const hooks = (...states: unknown[]) => {
  const nodes = states.map(memoizedState => ({ memoizedState, queue: null, next: null as any }));
  nodes.forEach((node, index) => { node.next = nodes[index + 1] ?? null; });
  return nodes[0];
};

describe('installReactDevToolsHook and connectReactDevTools', () => {
  it('keeps an existing hook and chains in front of its handlers only while observed', () => {
    const previous = vi.fn();
    const hook = { renderers: new Map(), onCommitFiberRoot: previous, onCommitFiberUnmount: vi.fn() } as unknown as ReactDevToolsHook;
    g.__REACT_DEVTOOLS_GLOBAL_HOOK__ = hook;
    expect(installReactDevToolsHook()).toBe(hook);
    const source = connectReactDevTools();
    expect(connectReactDevTools()).toBe(source);
    const onCommit = vi.fn();
    const stop = source.observe({ onCommit });
    const root = { current: fiber({ memoizedState: { element: {} } }) } as FiberRoot;
    hook.onCommitFiberRoot(1, root);
    expect(previous).toHaveBeenCalledTimes(1);
    expect(onCommit).toHaveBeenCalledWith(root);
    expect(source.roots()).toEqual([root]);
    expect(source.isConnected()).toBe(true);
    stop();
    expect(hook.onCommitFiberRoot).toBe(previous);
  });

  it('stays as a pass-through when another tool chained on top', () => {
    const hook = installReactDevToolsHook();
    const source = connectReactDevTools(hook);
    const onCommit = vi.fn();
    const stop = source.observe({ onCommit });
    const ours = hook.onCommitFiberRoot;
    const other = vi.fn((...args: any[]) => ours(...(args as [number, FiberRoot])));
    hook.onCommitFiberRoot = other;
    stop();
    expect(hook.onCommitFiberRoot).toBe(other);
    hook.onCommitFiberRoot(1, { current: fiber() });
    expect(onCommit).not.toHaveBeenCalled();
    const again = vi.fn();
    source.observe({ onCommit: again });
    hook.onCommitFiberRoot(1, { current: fiber() });
    expect(again).toHaveBeenCalledTimes(1);
  });
});

describe('hook state', () => {
  it('classifies effects, memos, state, and external stores', () => {
    expect(describeHookState({ tag: 0b1001, create: () => {}, deps: [1] }, null)).toMatchObject({ kind: 'effect', passive: true, layout: false });
    expect(describeHookState({ tag: 0b0100, create: () => {}, deps: null }, null)).toMatchObject({ kind: 'effect', passive: false, layout: true });
    expect(describeHookState([1, [2]], null)).toEqual({ kind: 'memo', value: 1, deps: [2] });
    expect(describeHookState(3, { dispatch() {} })).toEqual({ kind: 'state', value: 3 });
    expect(describeHookState(4, { getSnapshot() {} })).toEqual({ kind: 'syncExternalStore', value: 4 });
    expect(describeHookState('x', null)).toEqual({ kind: 'other' });
  });

  it('diffs dependencies by Object.is', () => {
    const shared = {};
    expect(diffDeps([shared, NaN, 2], [shared, NaN, 1])).toEqual({ 2: 2 });
  });

  it('reports memo and callback churn against a snapshot', () => {
    const shared = {};
    const target = fiber({ memoizedState: hooks([{}, [shared]], [() => 1, [{}]]) });
    const previous = snapshotHooks(target);
    target.memoizedState = hooks([{}, [shared]], [() => 2, [{}]]);
    expect(findHookChurn(previous, target).map(churn => `${churn.type}#${churn.hookIndex}`)).toEqual(['callback#1']);
  });
});

describe('component matching and scope', () => {
  function Widget() {}
  it('matches components by reference, exact name, and through memo', () => {
    const memo = fiber({ tag: 14, elementType: { $$typeof: Symbol.for('react.memo'), type: Widget } });
    const inner = fiber({ elementType: Widget, type: Widget });
    link(memo, inner);
    expect(matchesComponent(Widget, inner)).toBe(true);
    expect(matchesComponent('Widget', inner)).toBe(true);
    expect(matchesComponent('Widg', inner)).toBe(false);
    expect(matchesName('Widg', 'Widget')).toBe(true);
    expect(matchesName(/^W/, 'Widget')).toBe(true);
  });

  it('walks components with hooks inside tree and outside stop', () => {
    const named = (name: string) => { const type = () => null; Object.defineProperty(type, 'name', { value: name }); return type; };
    const make = (name: string) => fiber({ elementType: named(name), memoizedState: hooks([1, null]) });
    const [app, panel, item, skipped, leaf] = ['App', 'Panel', 'Item', 'Skipped', 'Leaf'].map(make);
    const host = fiber({ tag: 3 });
    link(host, app);
    link(app, panel, skipped);
    link(panel, item);
    link(skipped, leaf);
    const visited: string[] = [];
    walkScope({ current: host }, { tree: 'App', stop: 'Skipped' }, f => visited.push((f.elementType as any).name));
    expect(visited.sort()).toEqual(['App', 'Item', 'Panel']);
    const anchored: string[] = [];
    walkScope({ current: host }, { anchor: panel }, f => anchored.push((f.elementType as any).name));
    expect(anchored).toEqual(['Item']);
  });

  it('with reconciledOnly, visits reused fibers but not their children', () => {
    const named = (name: string) => { const type = () => null; Object.defineProperty(type, 'name', { value: name }); return type; };
    const make = (name: string) => fiber({ elementType: named(name), memoizedState: hooks([1, null]) });
    const [app, reused, hidden, rendered, leaf] = ['App', 'Reused', 'Hidden', 'Rendered', 'Leaf'].map(make);
    const host = fiber({ tag: 3 });
    link(host, app);
    link(app, reused, rendered);
    link(reused, hidden);
    link(rendered, leaf);
    // Reused bailed out: its alternate holds the same child list. Rendered reconciled a new one.
    reused.alternate = fiber({ child: hidden });
    rendered.alternate = fiber({ child: fiber() });
    leaf.alternate = fiber();
    const visited: string[] = [];
    walkScope({ current: host }, {}, f => visited.push((f.elementType as any).name), { reconciledOnly: true });
    expect(visited.sort()).toEqual(['App', 'Leaf', 'Rendered', 'Reused']);
  });
});

describe('lane marking', () => {
  it('reads the newly scheduled lane and marks the path to the root', () => {
    const trigger = fiber({ lanes: 0b10 });
    expect(readScheduledLane(trigger, () => { trigger.lanes |= 0b1000; })).toBe(0b1000);
    expect(readScheduledLane(trigger, () => {})).toBe(0b10);
    const root = fiber();
    const middle = fiber({ alternate: fiber() });
    const target = fiber();
    link(root, middle);
    link(middle, target);
    markFiberForRender(target, 0b100);
    expect(target.lanes).toBe(0b100);
    expect(middle.childLanes & 0b100).toBe(0b100);
    expect(middle.alternate!.childLanes & 0b100).toBe(0b100);
    expect(root.childLanes & 0b100).toBe(0b100);
  });
});
