# Chippy over MCP

Use the local stdio MCP adapter when your agent host supports MCP tools. It starts
or reuses the helper automatically, so the agent does not need a shell command to
start a background server. The browser still needs the extension, module import,
or Storybook integration.

## Connect your agent

Follow these steps when the user asks you to connect Chippy over MCP. They apply
to any agent host that supports stdio MCP servers.

1. Resolve the absolute path of the directory that contains this skill's
   `SKILL.md`. It may be a user-level or a project-local install; do not assume
   `~/.agents/skills/chippy`. Confirm that `scripts/chippy-mcp.cjs` exists there. Check that `node --version` reports 22.12 or later.
2. Register a stdio MCP server named `chippy` that runs `node` with that
   absolute `scripts/chippy-mcp.cjs` path as its only argument. Use your host's
   documented way to add an MCP server: its own command if it has one, otherwise
   its MCP configuration file. Register it for the user, not one project, unless
   the user asks otherwise.
3. Merge the entry into the existing configuration. Keep the other servers, and
   update an existing `chippy` entry instead of adding a second one.
4. If your host loads MCP servers only at startup, tell the user to restart or
   reload it.
5. Verify the connection with `chippy_status`. If the Chippy tools do not
   appear, report what you changed and use `scripts/chippy.sh` until they do.

If your host has no MCP support, skip these steps and use `scripts/chippy.sh`.

## Server configuration

The server entry, in the common `mcpServers` JSON shape. Replace the example path
with the **absolute installed skill path**; JSON arguments do not expand `~`.

```json
{
  "mcpServers": {
    "chippy": {
      "command": "node",
      "args": ["/absolute/path/to/chippy/scripts/chippy-mcp.cjs"]
    }
  }
}
```

Node.js 22.12+ is required. The executable bundles its MCP dependencies and their
licenses; the installed skill needs no `npm install`. The Chippy npm library also
includes the `chippy-mcp` executable.
Host configuration syntax varies; the example shows the command and arguments
that the host must launch, not a file Chippy installs into your host.

Start with `chippy_status`, then `chippy_pages`. Select a page by URL and title,
read `chippy_snapshot`, and inspect the relevant probe or find components directly.
A ready helper with `browserConnected: false` means enable Chippy on a browser page,
not restart the server. The skill's replay, stimulus, evidence, and edit rules apply
to MCP calls exactly as they do to CLI calls.

## Helper lifecycle and sandbox behavior

- New helpers bind to `127.0.0.1:7823`. Set `CHIPPY_HELPER_PORT` in the MCP process
  environment to use another port (integer 1–65535); configure the browser's helper
  URL to match. Set `CHIPPY_HELPER_HOST` (for example `0.0.0.0`) only when the
  browser must reach the helper over the network. The adapter always connects to
  loopback on that port. The Storybook addon always uses port 7823; keep the
  default port for Storybook pages.
- A matching helper version is reused. An incompatible response or occupied port
  produces a tool error; Chippy does not replace that process. Stop or upgrade it
  explicitly, or choose another port.
- The helper is a persistent shared service. Closing the MCP host/session closes
  the stdio adapter but leaves the helper, probes, and other sessions available.
  Default-port helpers can be stopped with the existing `chippy.sh stop` when no
  session needs them. Chippy does not kill other helpers on shutdown.
- `chippy_status` returns `helperUrl`, `startedPid` (the child started by this MCP
  process, otherwise null), `lifetime: "persistent"`, `browserConnected`, `pages`,
  `hint`, and `ok`. An empty page list is normal setup state.
- The MCP process needs host permission to launch Node and connect to the helper.
  MCP avoids reliance on the agent's shell sandbox only when the host launches
  MCP servers with suitable access. It cannot bridge an isolated container to a
  browser without networking/forwarding supplied by the environment.
- Logs use stderr; stdout contains only MCP messages. Requests are cancellable.
  Helper errors are returned as MCP tool errors, not as successful empty evidence.

The adapter reads the helper's access token from `~/.chippy/helper-<port>.token`
(or `$CHIPPY_STATE_DIR`) on each request, so it keeps working after a helper
restart. `CHIPPY_HELPER_TOKEN` overrides the file. Reusing an existing helper does
not change its listening address.

## Tools

All page tools require `clientId`. Resolve it afresh after navigation. Optional
`timeoutMs` defaults to 5000 and accepts integers 1–60000, except annotation waits,
which default to 30000. Structured results preserve the existing helper response
and are also included as JSON text.

| Tool | Arguments and behavior |
| --- | --- |
| `chippy_status` | No arguments; starts/reuses helper and reports browser readiness. |
| `chippy_pages` | No arguments; lists connected pages. |
| `chippy_snapshot` | `clientId`, `refresh` (default false). Reads stored evidence; true requests an asynchronous refresh, so read again after the page responds. Always returns the `standard` slice (owners and parents truncated); use `chippy_probe` `owners` or `parents` for complete chains. |
| `chippy_probe` | `clientId`, `probeId`, `view`, optional `ownerIndex`, `prop`, `parentLevel`, `max`, `timeoutMs`. Views: `dom`, `parents`, `boundaries`, `owners`, `props`, `prop-value`, `hooks`, `hooks-summary`. `prop-value` requires `prop`. `owners` uses the existing live-owner route and cached-snapshot fallback. |
| `chippy_find_fibers` | `clientId`, `filters`, optional `timeoutMs`. Filters: `name`, `file`, `prop`, `testid`, `text`, `grep`, `in`, `depth`, `max`. `grep` searches prop keys/values and hook state; `in: "props,state,debug"` adds `useDebugValue` labels, which replays the components that call it. Returns current fibers; refresh ids after commits or HMR. |
| `chippy_inspect_fiber` | `clientId`, `fiberId`, `view`, optional `hookIndex`, `windowSize`, `max`, `timeoutMs`. Views: `props`, `owners`, `parents`, `boundaries`, `hooks`, `hooks-summary`, `structure`, `describe`, `explain`. `structure` requires `hookIndex`. Replay-capable views can execute component/hook bodies. `describe` and `explain` take only a `fiberId`; resolve a name with `chippy_find_fibers` or a probe with a `chippy_probe` view first. |
| `chippy_avalanche_capture` | `clientId`, `action`, optional `options`, `timeoutMs`. Actions: `status`, `install`, `clear`, `uninstall`. The only Avalanche tool that changes page state. |
| `chippy_avalanche_commits` | `clientId`, `action`, optional fields described below. Actions: `summary`, `hot-sources`, `commit-list`, `commit-peek`, `debug-hook`, `describe-action`, `export`, `export-last`. Read-only. |
| `chippy_avalanche_timeline` | `clientId`, `action`, optional fields described below. Actions: `timeline`, `network`, `perf`, `console`, `dom-diff`. Read-only. |
| `chippy_interact` | `clientId`, `action`, `target`, optional `targetKind` (default `selector`; alternatives `probeId`, `fiberId`), `propName`, `args`, `ownerIndex`, `timeoutMs`. Actions: `click`, `prop-contract`, `invoke`, `schedule-update`. `targetKind` selects click resolution; other actions take a fiber id as `target`. `prop-contract` and `invoke` require `propName`; `invoke` forwards a JSON argument array. Name the stimulus before execution and prove callback contracts before invoking them. |
| `chippy_wait_annotation` | `clientId`, optional `timeoutMs` (default 30000, maximum 60000), optional `after` cursor. Returns the oldest UI intent/comment after `after`, waits once, or returns normal `status: "timeout"`. Pass the previous result's `cursor` as `after` on each repeat so no annotation is missed. Repeat only while the user-requested loop remains active, and stop after two consecutive empty timeouts; cancellation closes the HTTP long poll. |
| `chippy_ack_annotation` | `clientId`, `sequence`. Marks the event handled; the page clears those probes' intent and comment unless the user changed them since. |

All three Avalanche tools use the existing Avalanche command builder.
`install` starts capture; `clear` resets evidence; `uninstall` stops capture.
Optional `options` contains `detectionMode` (`stats`, `sources`, `amplifiers`,
`full`), `historySize`, and `captureFibers`. Without `options`, `install` uses
the runtime defaults (`amplifiers`, `historySize: 1`, no fiber capture), not the
CLI's settings; one retained commit is rarely enough for analysis. To match
`avalanche-install`, pass
`options: { detectionMode: "sources", captureFibers: true, historySize: 1000 }`.
For `avalanche-recapture <mode>`, call `install` with those options and the
chosen `detectionMode`, then `clear`.

`chippy_avalanche_commits` fields are `top`, `maxItems`, `limit`, `by`,
`commitId`, `include` (array), `sourceId`, `hookIndex`, `window`, `actionId`,
`count`, and `timeoutMs`. `commit-peek` requires `commitId`, `debug-hook`
requires `sourceId` and `hookIndex`, and `describe-action` requires `actionId`;
the tool rejects the call before it reaches the page. For `summary`, `top` caps
the commits listed by collateral (default 5) and `maxItems` the sources per
commit (default 3). For `commit-list` and `commit-peek` with the `network`
include, `window` is the request-to-commit link window in ms (default 250); for
`debug-hook` it is the hooks shown on each side of `hookIndex` (default 3).

`chippy_avalanche_timeline` fields are `fromCommit`, `toCommit`, `top`,
`match`, `by`, `window`, `initiators` (array), `types` (array), `levels`
(array), `includeChippy`, `maxItems`, `minRequestMs`, `minIdleMs`, `exclude`,
`format`, and `timeoutMs`. For `network`, `window` is the request-to-commit link
window in ms (default 250). For `dom-diff`, `fromCommit` and `toCommit` bound
the commits, `match` filters the changes, `maxItems` caps changes per commit,
and `top` caps commits. For `perf`, `types` picks entry types, `top` caps
entries per type (default 20), `match` filters entry names, and `fromCommit` and
`toCommit` bound the commits. The CLI's `depth` field is not exposed; the live
bridge ignores it.
Use captured ids for commit, hook, and action analysis. See the
[Avalanche reference](avalanche-detector.md) for result semantics.

Indices are nonnegative integers; limits, counts, maxima, and window sizes are
positive integers, except Avalanche's `window`, which permits zero. Fields apply
to their selected view/action; for example, owner selection does not apply to the
owner-chain list. These twelve tools cover the main inspection, capture, and UI-intent
loop. The CLI remains available for recipes, snippets, reload/arm workflows,
state comparisons, and other commands not exposed here. MCP does not change those
contracts or modify agent-host lifecycle hooks.
