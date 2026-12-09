import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import type { HelperConnection } from './helper';

const id = z.string().min(1);
const index = z.number().int().nonnegative();
const positive = z.number().int().positive();
const timeout = positive.max(60000).default(5000).describe('Milliseconds to wait for the page (1-60000)');
const clientId = id.describe('Page id from chippy_pages; never guess, and resolve it again after navigation');
const fromCommit = index.optional().describe('First commit id to include');
const toCommit = index.optional().describe('Last commit id to include');
const pagePath = (clientId: string) => `/api/pages/${encodeURIComponent(clientId)}`;

interface ToolSpec {
  title: string;
  description: string;
  schema: z.ZodRawShape;
  readOnly?: boolean;
}

export function registerChippyTools(server: McpServer, helper: HelperConnection) {
  function tool(name: string, { title, description, schema, readOnly = false }: ToolSpec,
    run: (args: any, signal: AbortSignal) => Promise<any>) {
    server.registerTool(name, {
      title, description,
      // A tool without parameters rejects stray arguments instead of accepting any object.
      inputSchema: Object.keys(schema).length ? schema : z.object({}).strict(),
      annotations: { title, readOnlyHint: readOnly, destructiveHint: !readOnly, openWorldHint: false },
    }, async (args, extra) => {
      try {
        const value = await run(args, extra.signal);
        const failed = value?.ok === false || value?.result?.ok === false;
        return { content: [{ type: 'text' as const, text: JSON.stringify(value) }], structuredContent: value, isError: failed };
      } catch (error) {
        return { content: [{ type: 'text' as const, text: String(error instanceof Error ? error.message : error) }], isError: true };
      }
    });
  }

  tool('chippy_status', {
    title: 'Chippy status', readOnly: true, schema: {},
    description: 'Start or reuse the helper. Returns helperUrl, browserConnected, and pages; no page yet is a normal setup state.',
  }, async (_, signal) => {
    const pages = await helper.request('/api/pages', undefined, signal);
    return { ok: pages.ok, ...helper.status(), browserConnected: pages.count > 0, pages: pages.pages, hint: pages.hint ?? null };
  });
  tool('chippy_pages', {
    title: 'List connected pages', readOnly: true, schema: {},
    description: 'List connected pages. Returns each page\'s clientId, url, and title; pick one by URL/title.',
  }, (_, signal) => helper.request('/api/pages', undefined, signal));
  tool('chippy_snapshot', {
    title: 'Read page snapshot',
    description: 'Read or refresh the page snapshot.',
    schema: { clientId, refresh: z.boolean().default(false).describe('Ask the page for a new snapshot; asynchronous, so read again after the page responds') },
  }, ({ clientId, refresh }, signal) => helper.request(`${pagePath(clientId)}/snapshot`, refresh ? {} : undefined, signal));
  tool('chippy_probe', {
    title: 'Inspect a probe',
    description: 'Inspect a placed probe. Before a hooks view, tell the user which probe it replays component code for.',
    schema: {
      clientId, probeId: id.describe('Probe id from the snapshot markers'),
      view: z.enum(['dom', 'parents', 'boundaries', 'owners', 'props', 'prop-value', 'hooks', 'hooks-summary']).describe('What to read. hooks and hooks-summary replay component and hook bodies: name the target first; use props or parents when replay is unsafe'),
      ownerIndex: index.optional().describe('Index into the owner chain listed by the owners view'),
      prop: id.optional().describe('Prop name; required for prop-value'),
      parentLevel: index.optional().describe('dom: DOM ancestors to climb above the probed element'),
      max: positive.optional().describe('Maximum entries to return'),
      timeoutMs: timeout,
    },
  }, ({ clientId, probeId, view, timeoutMs, ...fields }, signal) => {
    if (view === 'owners') return helper.request(`${pagePath(clientId)}/probe/${encodeURIComponent(probeId)}/owners?timeoutMs=${timeoutMs}`, undefined, signal, timeoutMs + 2000);
    if (view === 'prop-value' && !fields.prop) throw new Error('prop is required for prop-value');
    const command = view === 'prop-value' ? 'eval-prop-value' : `eval-probe-${view}`;
    return helper.request(`${pagePath(clientId)}/eval-probe`, { command, probeId, timeoutMs, ...fields }, signal, timeoutMs + 2000);
  });
  tool('chippy_find_fibers', {
    title: 'Find components', readOnly: true,
    description: 'Find components by name, file, prop, test id, or text. Returns items with fiberId and source location.',
    schema: {
      clientId,
      filters: z.object({
        name: id.optional().describe('Component name'),
        file: id.optional().describe('Source file path or fragment'),
        prop: id.optional().describe('Prop name the component receives'),
        testid: id.optional().describe('data-testid of a rendered element'),
        text: id.optional().describe('Rendered text'),
        grep: id.optional().describe('Text searched in prop keys/values and hook state'),
        in: id.optional().describe('Comma-separated grep scopes: props, state, debug; debug replays components that call useDebugValue'),
        depth: positive.max(12).optional().describe('Maximum depth to search values (1-12)'),
        max: positive.optional().describe('Maximum fibers to return'),
      }).strict().describe('Search criteria; combine them to narrow results'),
      timeoutMs: timeout,
    },
  }, ({ clientId, ...args }, signal) => helper.request(`${pagePath(clientId)}/eval-probe`, { command: 'find-fibers', ...args }, signal, args.timeoutMs + 2000));
  tool('chippy_inspect_fiber', {
    title: 'Inspect a component',
    description: 'Read a fiber\'s props, owners, parents, boundaries, hooks, or description. Before structure, describe, or explain, tell the user which fiber it may replay component code for.',
    schema: {
      clientId, fiberId: id.describe('Fiber id from chippy_find_fibers or a probe view; find it again after commits, HMR, or navigation'),
      view: z.enum(['props', 'owners', 'parents', 'boundaries', 'hooks', 'hooks-summary', 'structure', 'describe', 'explain']).describe('What to read. structure, describe, and explain may replay component bodies: name the target first; props, parents, and boundaries never replay'),
      hookIndex: index.optional().describe('Hook index; required for structure'),
      windowSize: positive.optional().describe('structure: hooks to show on each side of hookIndex (default 3)'),
      max: positive.optional().describe('Maximum entries to return'),
      timeoutMs: timeout,
    },
  }, ({ clientId, view, ...args }, signal) => {
    if (view === 'structure' && args.hookIndex === undefined) throw new Error('hookIndex is required for structure');
    const command = view === 'describe' ? 'describe-component' : view === 'explain' ? 'explain-component' : `inspect-fiber-${view}`;
    return helper.request(`${pagePath(clientId)}/eval-probe`, { command, ...args }, signal, args.timeoutMs + 2000);
  });
  // The three Avalanche tools share the helper's /avalanche route, which takes a flat body with an action.
  const avalanche = ({ clientId, ...args }: any, signal: AbortSignal) =>
    helper.request(`${pagePath(clientId)}/avalanche`, args, signal, args.timeoutMs + 2000);
  const requireFields = (action: string, rules: Record<string, string[]>, args: Record<string, unknown>) => {
    const missing = (rules[action] ?? []).filter(field => args[field] === undefined);
    if (missing.length) throw new Error(`${missing.join(' and ')} required for ${action}`);
  };
  tool('chippy_avalanche_capture', {
    title: 'Control commit capture',
    description: 'Start, reset, or stop React commit capture. Returns the capture status and loaded packs.',
    schema: {
      clientId,
      action: z.enum(['status', 'install', 'clear', 'uninstall']).describe('install starts capture, clear resets evidence, uninstall stops capture'),
      options: z.object({
        detectionMode: z.enum(['stats', 'sources', 'amplifiers', 'full']).optional().describe('Capture detail'),
        historySize: positive.optional().describe('Commits to retain'),
        captureFibers: z.boolean().optional().describe('Keep fibers for later inspection'),
      }).strict().optional().describe('install options; defaults keep one commit, so for analysis pass detectionMode: sources, captureFibers: true, historySize: 1000'),
      timeoutMs: timeout,
    },
  }, avalanche);
  tool('chippy_avalanche_commits', {
    title: 'Read captured commits', readOnly: true,
    description: 'Read captured React commits. Returns a summary, hot sources, commit details, recorded hook calls, actions, or an export. Start with summary; hot components do not prove a cause.',
    schema: {
      clientId,
      action: z.enum(['summary', 'hot-sources', 'commit-list', 'commit-peek', 'debug-hook', 'describe-action', 'export', 'export-last']).describe(
        'summary: commit count, stat totals, interactions, top commits by collateral with timing and sources, pack results. '
        + 'debug-hook reads recorded hook calls; export returns the whole capture'),
      top: positive.optional().describe('Commits to list; summary default 5, commit-list default 20'),
      maxItems: positive.optional().describe('summary: sources per commit (default 3); commit-peek: network items'),
      limit: positive.optional().describe('hot-sources: sources to list (default 20)'),
      by: id.optional().describe('commit-list sort key: a commit stat, sources, ticks, or network (default collateral)'),
      commitId: index.optional().describe('Captured commit id; required for commit-peek'),
      include: z.array(id).optional().describe('commit-peek sections: stats, sources, timing, metrics, hooks (the default set), unmounts, actions, rendered, network, dom, perf, console'),
      sourceId: id.optional().describe('Captured source id; required for debug-hook'),
      hookIndex: index.optional().describe('Hook index; required for debug-hook'),
      window: index.optional().describe('commit-list and commit-peek: request-to-commit link window in ms (default 250); debug-hook: hooks on each side of hookIndex (default 3)'),
      actionId: index.optional().describe('Captured action id; required for describe-action'),
      count: positive.optional().describe('export-last: commits to export (default 1)'),
      timeoutMs: timeout,
    },
  }, (args, signal) => {
    requireFields(args.action, { 'commit-peek': ['commitId'], 'debug-hook': ['sourceId', 'hookIndex'], 'describe-action': ['actionId'] }, args);
    return avalanche(args, signal);
  });
  tool('chippy_avalanche_timeline', {
    title: 'Read capture timeline', readOnly: true,
    description: 'Read events around captured commits. Returns input, requests, perf entries, console messages, or DOM changes, each linked to commits. Timing links do not prove a cause.',
    schema: {
      clientId,
      action: z.enum(['timeline', 'network', 'perf', 'console', 'dom-diff']).describe(
        'timeline: everything on one clock with a perceived-wait summary and Mermaid gantt. network: requests with nearby commits. '
        + 'perf: entries with the commits inside each. console: messages and errors with the commit each followed. dom-diff: DOM changes per commit'),
      fromCommit, toCommit,
      top: positive.optional().describe('Cap on entries: requests in timeline and network, entries per type in perf (default 20), commits in dom-diff'),
      match: id.optional().describe('network, perf, console, dom-diff: regex over URLs, names, messages, or changes'),
      by: id.optional().describe('network sort key: start, end, or duration'),
      window: index.optional().describe('network: request-to-commit link window in ms (default 250)'),
      initiators: z.array(id).optional().describe('network: request initiator types to keep'),
      types: z.array(id).optional().describe('perf: entry types to keep'),
      levels: z.array(z.enum(['error', 'warn', 'info', 'log', 'debug'])).optional().describe('console: levels to keep'),
      includeChippy: z.boolean().optional().describe("console: include Chippy's own messages"),
      maxItems: positive.optional().describe('dom-diff: changes per commit'),
      minRequestMs: index.optional().describe('timeline: hide requests shorter than this many ms'),
      minIdleMs: index.optional().describe('timeline: shortest idle gap to report, in ms'),
      exclude: id.optional().describe('timeline: regex of request URLs to hide'),
      format: z.enum(['summary', 'map', 'full']).optional().describe('timeline detail: map adds settleMapSvg, full adds lanes'),
      timeoutMs: timeout,
    },
  }, avalanche);
  tool('chippy_interact', {
    title: 'Apply a stimulus',
    description: 'Apply one stimulus; name the exact target and stimulus first.',
    schema: {
      clientId,
      action: z.enum(['click', 'prop-contract', 'invoke', 'schedule-update']).describe('prop-contract reads a callback prop\'s contract; invoke needs source inspection and a proven contract; schedule-update runs render/effect code without changing props or hooks'),
      target: id.describe('Element or fiber to act on; non-click actions take a fiber id'),
      targetKind: z.enum(['selector', 'probeId', 'fiberId']).default('selector').describe('How click resolves target'),
      propName: id.optional().describe('Callback prop; required for prop-contract and invoke'),
      args: z.array(z.unknown()).optional().describe('invoke arguments; an entry {"$event":"click"} passes a synthetic event targeting the fiber\'s element'),
      ownerIndex: index.optional().describe('schedule-update: owners to walk up from target before scheduling'),
      timeoutMs: timeout,
    },
  }, ({ clientId, action, target, targetKind, propName, args, ownerIndex, timeoutMs }, signal) => {
    if (['prop-contract', 'invoke'].includes(action) && !propName) throw new Error('propName is required for this action');
    const route = { click: 'page-click', 'prop-contract': 'fiber-prop-contract', invoke: 'fiber-invoke', 'schedule-update': 'fiber-schedule-update' }[action];
    const body = action === 'click' ? { [targetKind]: target, timeoutMs } : { fiberId: target, propName, args, ownerIndex, timeoutMs };
    return helper.request(`${pagePath(clientId)}/${route}`, body, signal, timeoutMs + 2000);
  });
  tool('chippy_wait_annotation', {
    title: 'Wait for a UI annotation', readOnly: true,
    description: 'Wait for a UI annotation. Returns status, cursor, and the annotation event. Repeat only while the user-requested wait loop is active; stop after two empty timeouts in a row.',
    schema: {
      clientId,
      timeoutMs: positive.max(60000).default(30000).describe('Milliseconds to wait (1-60000); a timeout is a normal empty result'),
      after: z.number().int().min(0).optional().describe('cursor from the previous result; always pass it so no annotation is missed'),
    },
  }, ({ clientId, timeoutMs, after }, signal) => helper.request(
    `${pagePath(clientId)}/probe-annotations/wait?timeoutMs=${timeoutMs}${after === undefined ? '' : `&after=${after}`}`,
    undefined, signal, timeoutMs + 2000,
  ));
  tool('chippy_ack_annotation', {
    title: 'Acknowledge a UI annotation',
    description: 'Acknowledge an annotation after you finish it.',
    schema: { clientId, sequence: z.number().int().min(1).describe('cursor of the handled annotation; the page clears that probe\'s intent and comment unless the user changed them') },
  }, ({ clientId, sequence }, signal) => helper.request(`${pagePath(clientId)}/probe-annotations/ack`, { sequence }, signal));
}
