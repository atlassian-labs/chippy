# Changelog

Chippy ships three artifacts from this repository. Each has its own version:

| Artifact | Version source | Policy |
|---|---|---|
| Agent skill | This changelog | Follows the repository release tag. |
| Chrome extension | `.agents/skills/chippy/extension/manifest.json` | Bumped for every store upload; the store rejects a reused version. |
| npm package | `package.json` | Semantic versioning. Before 1.0, minor versions may contain breaking changes. |

The helper HTTP API is internal to the skill and the extension. Changes to the
routes the published extension calls (`GET /api/pages`, `POST /api/avalanche-arm`)
must stay compatible with the extension version in the store.

## Unreleased

### Removed

- The built-in `jira` and `atl` plugins, and all product knowledge with them.
  Chippy ships no plugins; ship product rules as a pack or a `chippy pack` build
  that lives with the product. The context provider and commit metrics adapter
  seams are unchanged. Breaking: `@atlassian/chippy/avalanche` no longer exports
  `atlCommitMetricsAdapter` or `createATLCommitMetricsAdapter`; reports no longer
  carry the `atlByCommit` alias; `avalanche-commit-peek` no longer accepts the
  `atl` include alias (use `metrics`); the `hook-metrics`, `hook-metrics-sample`,
  and `hook-tracker` snippets and the `jira-taxonomy` and `hook-metrics`
  references are gone. Extension 0.5.1.

### Added

- `@atlassian/chippy/detectors`: the pieces for building your own React
  runtime detectors. A commit source over the DevTools hook, scoped fiber
  walks, hook classification and churn, a hook snapshot recorder, and forced
  re-renders that work with production React 18 and 19. Nothing runs while no
  observer is attached, and per-commit recording costs time in proportion to
  the components that rendered, not to the size of the tree. `createStabilityCheck`
  is a complete detector built from them that reports `useMemo`,
  `useCallback`, and `useEffect` dependencies that change on an equal
  re-render. `@atlassian/chippy/detectors/react` adds a `StabilityRender`
  wrapper. Package 1.2.0.
- Avalanche counts the work React did in each commit, not only the components
  that re-rendered: `commitStats[N]` gains `visitedFibers`, `bailouts` (components
  React visited without re-rendering), `visitedHostFibers`, and `hostUpdates` at
  positions 10–13, and `commit-list` sorts by each. A commit with one render and
  thousands of bailouts was invisible before. The method, reading visited work
  from fiber identity instead of render flags, comes from Mark Erikson's React
  update cost model in
  [reduxjs/react-redux-benchmarks](https://github.com/reduxjs/react-redux-benchmarks/tree/master/costmodel).
  Report version 11.

- Packs can be scoped to pages with `matches: [{ origin?, path? }]`, where
  `origin` is exact and `path` is a regular expression tested against the
  page's path. A pack whose `matches` do not fit is not initialized and is
  listed in `status().packs` with `skipped: "url"`. The scope is checked when
  the pack registers, not on single-page-app route changes.
- Packs load on older Chippy versions. A key Chippy does not read is left out
  and listed in `status().packs[].skippedKeys`, with a line in `warnings`; a
  malformed value of a known key still rejects the pack. Optional
  `schemaVersion` and `minChippy` say which format and Chippy version a pack
  expects; a pack whose `minChippy` is newer than the running Chippy still
  loads and reports `needsNewerChippy: true`. `status().chippyVersion` reports
  the running version.

- `avalanche-timeline` reports `perceived.firstResponse` and
  `perceived.idleGaps`: stretches after the action with no request, long
  frame, or render, and what ended each. They measure debounce and timer
  waits that show no Suspense fallback. `minIdleMs` sets the shortest gap.
- `avalanche-network` rows carry `repeatOf`, `landedAfterNewer`, and
  `chainedAfter`; the summary adds `repeats`, `mostRepeated`,
  `landedAfterNewer`, `chained`, and `longestChain`.
- `avalanche-offline` reads `ab-capture` sample files.
- Performance guidance for more wait shapes: pattern cards for lazy code on
  interaction (NW-4), refetching data already shown (NW-5), non-critical
  content on the critical path (NW-6), a fallback replacing shown content
  (NW-7), refetch after a write (NW-8), a debounce in front of continuous
  input (LT-5), a large mount commit (EX-2), and layout shifts (LS-1). Also:
  the P-23 critical-path test, triage rows for each card, the Moved and Stuck
  classes, a "Not a wait or work" section, and the `check-app-measure` recipe.
- Troubleshooting for helper 504s, curl exit codes, missing bridge modules,
  a page runtime older than the helper, and partial debug replay.
- A/B comparison of one page under two flags, builds, or conditions.
  `ab-capture <clientId> <armDir> [label...]` saves one run (the Avalanche
  export and a portable fiber-state capture) as the next sample of an arm;
  `ab-arm <arm>` reports where an arm settled and which keys vary inside it;
  `ab-compare <armA> <armB>` gates on user-visible behavior (fibers, props,
  DOM changes, console, network) that is stable inside each arm and differs
  between them, and reports commits, renders, collateral, and timings against
  the in-arm noise. Arms take any number of samples; `--skip N` drops warm-up
  runs. A timing that only climbs or falls across an arm is `drifting`, and an
  arm with an empty capture makes the verdict `inconclusive`.
  `fiber-state-capture` gains a `portable` identity that matches across
  rebuilds. See `references/ab-testing.md`.
- Avalanche records the console while it is installed: `console.error`, `warn`,
  `info`, `log`, and `debug` calls, uncaught errors, and unhandled promise
  rejections, each with the caller's location, a stack for errors and warnings,
  and a repeat count for consecutive identical messages. `avalanche-console
  <clientId> [levels] [top] [match] [fromCommit] [toCommit]` (also offline and
  in the MCP `chippy_avalanche_timeline` tool) lists them with the commit each followed
  and a summary naming the first error; `commit-peek` include `console` and
  `avalanche-summary` `console` carry them too. Chippy's own messages are
  flagged and left out by default. `avalanche-timeline` tells errors and warnings
  in the story of the interaction: `error` and `warn` rows with location and
  repeat count, a `Console:` header line naming the first error, a Console
  gantt section, and `lanes.console`. Reports are version 10 (`consoleEntries`,
  `meta.console`); `consoleCapture: false` turns capture off.
- A pack's `onInit` can return a cleanup function. Chippy calls it when
  `unregisterPack(id)` removes the pack and before a same-id pack's `onInit`, so
  loading a newer version replaces the old one instead of leaving its observers
  and wrapped functions running. A throwing cleanup is reported in the new
  version's `initErrors` as `"<report key> cleanup: <error>"`.
- The skill's [packs](.agents/skills/chippy/references/packs.md) reference: how
  to read a loaded pack's evidence and how to write and iterate on a pack. The
  README describes production profiling, what Chippy senses, and packs.

- Avalanche `propChanges` entries of kind `ref-changed` on plain objects and
  arrays say which top-level keys changed: `changedKeys` (the first 8, each
  `added`, `removed`, `scalar-changed` with both summaries, or `ref-changed`),
  `changedKeyCount`, and `changedKeysTruncated`. A new object with the same
  values reports `sameShallow: true` with `changedKeys: []`, which tells a
  wasted render from a real state change. Values over 1000 keys report
  `keysNotCompared` instead. The comparison is shallow, runs in every mode but
  `stats`, and is computed once for children that receive the same object
  pair. `avalanche-summary` top commits add `rebuiltProps`, which groups these
  changes by prop across the commit's rendered components.

- Avalanche output on production builds uses authored component names
  everywhere. Reading a capture recovers the source-mapped name of each
  component type the result mentions, once per type, and renames it in source
  ids, `renderedByCommit` entries, DOM change anchors, Suspense locations,
  screen regions, perf owners, unmount samples, interaction targets, and the
  summary and timeline text. Previously a component that first mounted during
  the capture kept its minified name in commit peeks. Renamed rendered entries
  keep `minifiedName`; results list the renames that apply to them in
  `componentNames`, and exports and saved files carry `meta.componentNames`.
  Nothing is resolved during a commit.

- `avalanche-debug-hook` maps production call stacks to authored source. The
  page keeps only each frame's script URL; the helper fetches the script's
  tail and its source map when the command runs, caches the six most recent
  scripts, and returns each frame's authored `source`, `code`, and, where the
  map names them, `calls` and `fn`, with a `sourceMaps` status. React's own
  frames are dropped. Nothing is fetched or decoded unless a command asks.

- The perf summary and timeline leave long frames caused by Chippy's own
  commands out of `longFrames`, `totalBlockingMs`, and `worstFrame`, and count
  them in `chippyFrames`. Chrome omits extension scripts from long frame
  attribution, so the bridge records when each command ran (report `ownWork`).
  Extension 0.5.2.

- Long frames caused by Chippy's own reads are now detected when the page
  wraps `WebSocket` listeners, and when the frame lists no scripts at all.
  Previously a page wrapper took the attribution for Chippy's handler, and
  serializing a result, or a read that ran after the handler returned, fell
  outside the command's span, so those frames were counted as the page's.
  Reads also dropped `ownWork` when they serialized the report, so live
  `perf`, `summary`, and `timeline` reads and exports never saw Chippy's spans
  at all; reports now carry them. The bridge now marks each synchronous
  stretch of its own work as busy (the handler, the read, serialization, a
  snapshot, and production name recovery's source map parsing, naming pass,
  and second read), and a command's span ends only once its result is sent.
  Commands that act on the page (`page-click`, `fiber-invoke`,
  `fiber-schedule-update`, `eval-script`, `reload`, `storybook-force-remount`)
  never make a frame Chippy's. `chippyFrames` adds `overlapping`, the page's
  frames that ran during a Chippy command, and `spans`, how many spans of
  Chippy's work were recorded; perf entries add `chippy` or `duringChippy`,
  long frame scripts add `startTime`, and the timeline header lists the
  commands page frames ran during. Extension 0.5.2.

- `fiber-invoke` passes a synthetic event to handlers that read one. An
  argument written as `{"$event": "click"}` (extra fields such as `"key"`
  become event fields) is replaced with a React-style event whose `target` and
  `currentTarget` are the fiber's element, with `preventDefault`,
  `stopPropagation`, `persist`, and a matching `nativeEvent`. The result adds
  `event`: the methods the handler called and the fields it read that the
  event lacks. A handler that throws a `TypeError` without one gets a `hint`.
  The event is never dispatched.

- The Chippy panel has a **Sources | Full** detection mode toggle beside the
  Avalanche pill. Full also records effect, memo, and callback dependency
  churn. With Avalanche running, choosing the other mode reinstalls it now, as
  `avalanche-recapture` does; the pill then turns amber, and clicking it reloads
  in that mode to capture the page load. The choice is kept per origin and used
  by the pill's reloads, which previously always used `sources`.
  `avalanche-status` adds `detectionMode`, the level the capture runs at.

- `avalanche-summary <clientId> [top] [maxItems]` (MCP `summary` action) reads
  a live capture in one call: commit totals, the interaction timeline, the top
  commits by collateral with timing, sources, changed hooks, and latest input,
  and each pack hook's result. `avalanche-offline <file> summary` returns the
  same digest, now with those fields too. The timeline comes as text only
  (`avalanche-timeline` has the structured waits, screen, and boundaries), and
  zero counts are dropped, which keeps the digest near a third of its earlier size.

- Avalanche records the browser's performance entries while it captures and
  keeps them in exports (report version 9: `perfEntries` and `meta.perf`):
  User Timing marks and measures, long animation frames (long tasks where
  those are unsupported), layout shifts, interaction events of 16 ms or more
  (other events from 50 ms), LCP, paint, and navigation. Shift sources, event targets, and the LCP element are named
  with their component when the entry arrives. `avalanche-perf <clientId>
  [types] [top] [match] [fromCommit] [toCommit]` (MCP `perf` action,
  `avalanche-offline <file> perf`) lists them with page metrics and the commits
  near each entry. `avalanche-summary` adds `perf` and each top commit's
  `longFrame`; `commit-peek` accepts the `perf` include; `avalanche-timeline`
  draws long frames, measures, marks, and shifts. The helper now forwards the
  `types` field.

- Page scripts: `eval-page <clientId> -` runs a throwaway script from stdin
  for a question no command answers. Every script receives `chippy`, a toolkit
  that finds fibers, walks parents and the nearest Suspense or error boundary,
  measures areas, reads hooks, and paints a page overlay. Returned fibers
  serialize as refs with a `fiberId`. The envelope adds `limits` (answers that
  were cut short or uncertain) and `sideEffects` (DOM mutations, commits, and
  new globals during the run). `--script-timeout <ms>` raises the wait to 120 s,
  and naming custom hooks needs `--allow replay`. See
  `references/page-scripts.md`.
- Avalanche records what each commit changed in the DOM, read from the
  committed fibers: inserted, removed, and moved nodes, each changed prop
  before and after, and Suspense content hidden or shown. Each commit is one
  change set with no order inside it; order is between commits.
  `avalanche-dom-diff` lists the commits in order, `commit-peek` include `dom`
  returns one commit's changes, and saved captures support both offline.
  `install` option `domDiff: false` turns the capture off.
- `perf-entries` reads User Timing `mark` and `measure` entries by default, with
  their `detail` and nearby Avalanche commits. Other entry types the browser
  supports, such as `resource`, can be requested with `--types` and no longer
  make the snippet fail.
- `find-fibers --grep <regex>` searches the whole fiber tree for matching prop
  keys and values, hook state, and class state, and with `--in debug`,
  `useDebugValue` labels. Each hit carries its scope and path. Only components
  that call `useDebugValue` are replayed.
- Command routes on the local helper require a per-run token. The helper binds
  to loopback by default; `chippy.sh start --host <address>` or
  `CHIPPY_HELPER_HOST` opts into a wider bind.
- Local MCP server with automatic helper startup.
- Offline Avalanche analysis runs the live command code over a saved export.
  `source-search --name` finds components by name.
- The skill installs with the [skills CLI](https://github.com/vercel-labs/skills):
  `npx skills add atlassian-labs/chippy --skill chippy -g`. The npm package does
  not install the skill; `npx @atlassian/chippy install` prints that command.
  The repository's maintainer skills are marked internal, so the skills CLI
  offers only `chippy`.
- CI for unit and browser tests, type checking, and staleness of committed bundles.
- Avalanche exports carry absolute timestamps on the page's performance clock:
  `meta.timeOrigin`, `commitTimings[N].startTime` and `endTime`, and a
  `timestamp` on each linked action. Commits can be aligned with
  `PerformanceObserver` entries and DevTools traces. Report version is 7.
- The `perf-entries` snippet (`eval-page <clientId> perf-entries`) reads the
  browser's buffered layout shifts, long animation frames, slow interactions,
  LCP, FCP, and TTFB. It names the component behind each layout-shift source,
  interaction target, and LCP element, and lists the Avalanche commits near
  each entry.
- The npm package ships the skill at `skills/chippy/`, the Agent Skills layout
  that skill installers look for, instead of `lib/mcp-skill/`. The `chippy-mcp`
  bin moves with it.
- `npx @atlassian/chippy pack` builds a custom skill and extension with extra
  plugins, default plugin selections, its own extension identity, and extra skill
  documentation. `@atlassian/chippy/plugin` exports the plugin types and helpers;
  the runtime adds `registerPlugin()` and `listPlugins()`.

### Changed

- The Chippy skill's `SKILL.md` is about 37% shorter (55.5 KB to 35.1 KB). Bootstrap
  details, the in-page UI, iframes, wait-mode semantics, runtime globals, React and
  pack compatibility, and source-metadata mapping moved to the new
  `references/connection.md`; the full shell signatures, fiber-state, and A/B
  semantics now live only in `references/command-surface.md`; per-view performance
  field descriptions stay in `references/avalanche-detector.md`. Gates and routing
  stay inline, each moved section leaves a conditional pointer, and agent behavior
  on a 30-scenario evaluation is unchanged or better.

- The Chippy panel is 380 px wide, capped to the viewport, and its header no
  longer shows "via extension"; hover the connection state for the route that
  loaded Chippy.
- MCP tools have a title, and each parameter has a description. Tool
  descriptions are half as long; rules that apply to one parameter, such as
  passing the annotation cursor, moved to that parameter's description. The
  Avalanche install options now name `detectionMode`, so agents no longer pass
  an invalid `sources` key. `chippy_status` and `chippy_pages` reject
  arguments, and the server reports the package version instead of `0.1.0`.
- Breaking for MCP callers: `chippy_avalanche` is split into
  `chippy_avalanche_capture` (`status`, `install`, `clear`, `uninstall`),
  `chippy_avalanche_commits` (`summary`, `hot-sources`, `commit-list`,
  `commit-peek`, `debug-hook`, `describe-action`, `export`, `export-last`), and
  `chippy_avalanche_timeline` (`timeline`, `network`, `perf`, `console`,
  `dom-diff`). The `action` values and fields are unchanged, so move each call
  to the tool that owns its action. Only the capture tool is marked as changing
  page state, so hosts no longer ask to confirm every read. The commits tool
  rejects `commit-peek` without `commitId`, `debug-hook` without `sourceId` and
  `hookIndex`, and `describe-action` without `actionId` before reaching the
  page. The ignored `depth` field is gone from MCP; the CLI still accepts it.

### Fixed

- A long frame Chippy caused is named by the busy span that covers most of it
  (perf entry `chippy`). Previously it took the first busy span recorded, which
  for a slow read could be the short `result` span of the send inside it
  rather than `eval-avalanche`.
  
- Avalanche counts only what a deletion removes. When one child left while its
  siblings stayed mounted, the unmount walk followed the deleted fiber's
  sibling link into the live siblings after it, so `unmountedComponents`,
  `unmountedSubtrees`, and the `unmounts` samples counted mounted components
  as unmounted. The walk now follows sibling links only below each deletion
  root.
- Production name recovery no longer names a component after a keyword. A
  coarse source map mapping that landed on `export function X`, on a `return`,
  or on the `null` of a ternary read `export`, `return` or `null` as the name;
  it now reads `X`, or leaves the component unnamed.
- `avalanche-save` exports keep unmount samples (`unmountsByCommit`), so
  `avalanche-offline <path> commit-peek <id> unmounts` returns them instead of
  an empty list.
- `avalanche-network` no longer counts cache hits as repeats: a request served
  from cache is neither a repeat nor the request repeated, in `repeatOf`,
  `repeats`, or `mostRepeated`.
- A GraphQL operation sent as `?q=<Name>` on a `graphql` path now labels the
  request in `avalanche-timeline` and keys it for `landedAfterNewer`, like
  `operationName`.

- Production name recovery no longer blocks the page while it runs, and takes
  a fifth of the time. It searched every loaded script once per component
  type, and its waits on cached scripts never left the task, so naming a large
  capture ran as one long frame: 290 ms for 1,500 components over 11 MB of
  scripts, 680 ms for 4,000 components over 23 MB (`bench/name-recovery.mjs`).
  Recovery now indexes each script once by the text after every `function`,
  `class` and `=>`, so a lookup reads the index rather than the script, and it
  hands the main thread back to the page every 16 ms, behind the page's own
  queued tasks. The same reads take 82 ms and 134 ms, with no long frames. The
  work is marked as Chippy's own, and the page's script list is read once per
  change rather than once per component. Extension 0.5.2.

- `avalanche-timeline` draws a performance entry that started before the
  origin, such as a measure from navigation start, from the origin and says how
  long before it started. Previously its row read `+-112608` and its chart bar
  stretched the axis back to navigation.
- `avalanche-timeline` tells identical waits once with `×N`, in the summary,
  the rows, and the chart. Sibling boundaries rendered by one component
  previously produced duplicate lines.
- `avalanche-timeline` labels a console message by its first line with text,
  so a message that opens with a blank line no longer has an empty label.
- `eval-page` prints a failed script's whole envelope, `log` included, and
  exits 1. The docs had described an HTTP 504 for a script that throws; the
  helper answers 504 only when the page sends no answer.
- `avalanche-offline` treats an empty position (`""`) as skipped. Previously it
  read as 0, so `timeline 40 "" 100` ended the window at commit 0.
- `find-fibers` fails on an invalid regex in `--grep`, `--name`, `--file`,
  `--testid`, or `--text`, and on an unknown `--in` scope. The helper answers
  HTTP 422 with the page's error, so `chippy.sh` exits non-zero. Previously the
  command succeeded with zero items, which looked like a valid search with no
  matches.
- `avalanche-commit-peek ... timing` and Avalanche exports return per-commit
  timing. The serializer previously dropped `commitTimings`, so the slice was
  always `null`.
- The helper binds each page WebSocket to its handshake `Origin`. A page on
  another origin can no longer report a foreign page URL or reuse another page's
  client id to take over its entry and receive its commands.
- `GET /api/avalanche-arm` no longer lists armed origins and client ids to
  websites; pages may read only their own origin's arm state. The unused
  `/proxy/go` redirect is removed.
- Debug replay of custom hooks and the capture engine work on React 19, which
  keeps the hooks dispatcher in `ReactSharedInternals.H`.
- Proxy mode reaches dev servers that listen on `::1` (Vite on macOS) as well as
  `127.0.0.1`, refuses targets off this machine, and loads the DevTools hook shim
  and the Avalanche runtime before page code, so fiber queries work on proxied pages.
- A page that lacks the Avalanche runtime answers fiber queries with HTTP 503 and
  a hint instead of `ok: true, count: 0`. `chippy.sh` prints the helper's error
  and hint when a request fails, instead of only the HTTP status.
- `reload-with-avalanche` captures boot commits with the extension and in proxy
  mode. Before an armed reload the page stores the arm in `sessionStorage`, and
  the next document installs Avalanche synchronously at `document_start`: the
  extension registers its startup scripts for that one navigation, and the proxy
  document loads the handoff reader before the runtime. Previously the extension
  injected only after several asynchronous lookups, so a fast page committed
  before capture started and the reload reported 0 commits. The reload ack
  reports `earlyStartup`. Extension 0.4.25.
- Evaluating `avalanche.iife.js` a second time on a page keeps the published
  `__AVALANCHE__` runtime. Previously each evaluation replaced it with a new,
  uninstalled runtime, so status and capture read from that runtime while the
  first one kept recording.
- The Storybook addon builds with Vite's default browser targets. Its arm lookup
  no longer uses top-level await; a global loader holds the first story render
  until the arm is applied, so an armed preview still captures the first mount.
- On a Storybook page, `page-reload` and `reload-with-avalanche` remount the
  selected story. The addon sent `FORCE_REMOUNT` without a story id, which
  Storybook ignores, so the reload reported success and captured 0 commits. An
  armed remount installs Avalanche first. A remount that matches no rendered
  story fails with HTTP 409 and the page's error.
- The Chippy extension stands down in the Storybook manager when the addon is
  present, so `pages` lists the preview's `storybook` client and not Storybook's
  own UI. Same-origin frames keep separate client ids; the manager and the
  preview shared one through `sessionStorage`. The addon panel warns when an
  extension bridge is still connected from the manager.
- Tree walks follow the live React root after commits. The DevTools-hook shim
  tracks committed roots (`getFiberRoots`), so boundaries, fiber-state capture,
  and compare no longer read the tree as it was at first render.
- `find-fibers` reports authored source lines. On React 19 it returned the
  served module URL and generated line; it now awaits the same source-map
  resolution as `explain-component`. On React 18, `_debugSource` lines were
  offset by the lines a dev-server transform added before JSX compilation (19
  lines for Vite's Fast Refresh header); Chippy now maps the recorded position
  through the module the page loaded for that file.
- `avalanche-install`, `avalanche-recapture`, and `avalanche-arm` reject an
  unknown detection mode. The CLI exits 1, and the helper answers HTTP 400
  instead of installing with the default mode.
- `reload-with-avalanche` exits 1 with an explanation when the page does not
  reconnect after the reload, for example when Chippy was injected without init
  scripts. Previously it failed with curl's raw 404.
- `handoff-to-playwright` prints the helper's error and hint instead of curl's
  HTTP 503.
- `npx @atlassian/chippy` accepts `--help` and `--version` with any command and
  rejects unknown options. `pack` rejects unknown configuration keys at every
  level instead of ignoring them.
- `install --force` moves a directory that is not a Chippy skill aside to
  `<dir>.replaced-<timestamp>` instead of deleting its contents. `pack` refuses
  to replace an output skill directory that is not a Chippy skill.
- The README links to absolute repository URLs, so they resolve from the npm
  package page.
- The skill documentation states that every detection mode records rendered
  components and prop changes, and that a page normally keeps its client id
  across a reload.
- `avalanche-save` and `avalanche-offline` work with the current export format.
- The skill archive includes every file the helper needs.
- `chippy.sh` no longer passes the helper token on the curl command line.
- `npx @atlassian/chippy` no longer exits without running when npx starts it
  through a symlink.
