---
name: chippy
description: Debug a running React page with live runtime evidence. Use to explore components (find by name, text, test id, file, or prop; explain structure and hooks), debug where an element, value, prop, or loading/error boundary comes from, compare two rendered states or pages, and investigate slow interactions, re-renders, and initial load with Avalanche commit capture. Connects a local helper to the page through the browser extension, an agent-driven Playwright browser, the helper's local proxy, the Storybook addon, or a console/module import; not for static code review without a running page.
allowed-tools: Bash(chippy.sh:*)
---

# Chippy

Chippy is a React debugger and a friendly one: it reads the running page so you
can explore, debug, compare, and investigate with evidence instead of guesses,
then helps the user understand what happened, find the cause, and fix it.

| Verb | Ask it | Start with |
|---|---|---|
| Explore | What renders here, what is inside it, and where does a value live? | `find-fibers` (`--grep` for values), `explain-component` |
| Debug | Where does this element, value, or boundary come from? | `probe-owners`, `probe-props`, `probe-boundaries` |
| Compare | What changed between two states or pages, or between two flags or builds of one page? | `fiber-state-capture` → `fiber-state-compare`; `ab-capture` → `ab-compare` |
| Investigate | Why is this slow or re-rendering? | `avalanche-arm`, `reload-with-avalanche` |

Use the running page as evidence. Connect visible React behavior to exact source, explain what the evidence proves, and verify any edit against the same signal.

## Start every task

1. If neither Chippy MCP tools nor this skill's scripts are installed, have the user run `npx skills add atlassian-labs/chippy --skill chippy -g`. Otherwise, resolve the absolute path of the directory that contains this `SKILL.md`, resolving symlinks. It may be a user-level or project-local install; do not assume a home-folder path or a copy in the current repository. Every path you run or give the user starts from that directory: `scripts/chippy.sh`, `scripts/chippy-mcp.cjs`, and the `extension` folder for **Load unpacked**. Prefer available Chippy MCP tools when permitted by the host; otherwise run this skill's `scripts/chippy.sh`.
2. With MCP available, use `chippy_status` → `chippy_pages` → `chippy_snapshot` (refresh, then read). MCP starts/reuses the helper automatically; follow [MCP setup and tools](references/mcp.md). MCP covers probe and fiber inspection, `find-fibers`, Avalanche capture and analysis, interaction, and annotation waits. Everything else is CLI-only, so use `scripts/chippy.sh` for it: compare (`fiber-state-*`, `ab-*`), `page-boundaries`, `get-computed-style`, `probe-owner`, snippets (`eval-page`, including `perf-entries`, and `component-area`), `avalanche-arm`, `avalanche-recapture`, `reload-with-avalanche`, `avalanche-save` / `avalanche-offline`, `page-reload`, probe and status UI control, `recent-pages`, the proxy, `handoff-to-playwright`, and `recipes`. Otherwise run `health` → `pages` → `request-snapshot <clientId>`; helper-contacting shell commands must run outside the agent sandbox. The agent owns helper startup and command execution.
3. Select the page by URL, title, integration identity, and recency. When no page is connected, choose a route in [Connection and bootstrap](#connection-and-bootstrap); the extension is one route, not a prerequisite. Resolve a fresh `clientId` every turn; a reload or navigation can replace it. When two pages match closely, ask which page is in scope.
4. Use the first read-only signal to leave ❓ Disorder and name the Cynefin domain. Then iterate with OODA inside that domain: observe one fact, orient it to the invariant and proof gap, decide one permitted move, act, and observe again.
5. Choose the narrowest route below. Do not edit until the proof packet names the fix, the protections it keeps, and a repeatable verification command.

`health`, `pages`, `request-snapshot`, and reads of existing probe state are orientation. Active stimuli, diagnosis, and source edits are not.

When a page connected in the user's own browser already has the target state, work there first. Use Playwright only when automation or replay is required, the user asks for it, or the connected page cannot provide the evidence.

## Route by question

Before `explain-component`, `describe-component`, or `inspect-fiber-structure`, run the [debug replay preflight](references/active-stimulus.md#debug-replay-preflight): name the exact target, disclose that replay can execute component and hook bodies, and use fiber-only summaries/props/owners instead when render-time execution is unsafe or cannot be accepted.

| Question or symptom | First route | Completion signal |
|---|---|---|
| What is Chippy's recipe for a task, symptom, command, or recovery path? | `recipes <query...> [--limit N]`; load only the returned canonical references when more detail is needed | The top record gives an executable answer, completion signal, guardrail, and deeper reference without loading the full recipe corpus. |
| Which components match a name, text, test id, source file, or prop? | `find-fibers <clientId> --name … / --text … / --testid … / --file … / --prop …` → `explain-component` or `inspect-fiber-props` on a returned `fiberId` | Matching fibers are listed with `fiberId`, component name, source, and owner. If `count` equals `--max`, narrow the filter or raise `--max` before treating the list as complete. |
| Which components hold a value, prop, state, or `useDebugValue` label that looks like X? | `find-fibers <clientId> --grep <regex> [--in props,state,debug]`, narrowed with `--name` / `--file`; add `debug` only after the [debug replay preflight](references/active-stimulus.md#debug-replay-preflight) | Each returned fiber lists `hits` with scope, path, and matched preview. `grep.note` reports `useDebugValue` callers left unsearched; `truncated: false` proves the walk finished. |
| Where does this visible element or value come from? | `probe-dom` → `probe-owners` → `probe-props` / `probe-prop-value` → open the reported file and line | Component, file, line/render block, and forwarding hops are named. |
| Walk the React fiber path from a probe or fiber | `probe-parents <clientId> <probeId>` for the `fiber.return` parent chain; use `explain-component <probeId>` → `inspect-fiber-parents <fiberId>` when starting from a remembered fiber | Parent/return-chain entries are named with hook counts, prop names, source/test-id context, or the exact runtime gap. `probe-owners` reads debug-build `_debugOwner`; on production builds it falls back to component parents labeled `ownerStackKind: "parents"`. |
| Which loading/error boundaries contain this target or partition the whole page? | `probe-boundaries <clientId> <probeId>` for the complete inner→outer chain; `page-boundaries <clientId>` for the page-wide boundary-only forest; `inspect-fiber-boundaries` for a remembered fiber | Every Error/Suspense boundary is reported with nesting distance, source, DOM block, `fiberId`, and current Suspense content/fallback state; `truncated: false` proves the requested view was complete. |
| What computed CSS does this element, an ancestor, or a descendant have? | `get-computed-style <clientId> <probeId> [parentLevel] [selector]`; matched rules travel in the probe snapshot's `matchedStyles` | The resolved `getComputedStyle` values are read for the exact probed node, its Nth DOM ancestor, or a `selector` match inside it. |
| What is inside this component? | `explain-component`; use `describe-component` for the detailed hook tree | The component's structure is described, with replay status and warnings disclosed. |
| What changed between two rendered states or pages? | `fiber-state-capture` before and after → `fiber-state-compare` | The bounded diff names matched fibers and added, removed, or changed props without returning either full capture. |
| Does a flag, build, or other condition change performance without changing what the user sees? | Load [A/B testing](references/ab-testing.md): per run, reset and stimulate, then `ab-capture <clientId> <armDir>`; 2–3 runs per condition; `ab-arm` → `ab-compare <armA> <armB>` | `verdict` is `equivalent` or `behavior-changed` with stable differences listed, and `performance` names counts that are better or worse beyond in-arm noise. `inconclusive` means more samples are needed. |
| Why is an interaction slow, late, or re-rendering? | `avalanche-arm` → reproduce the interaction → `avalanche-summary`; then follow [perf triage](references/perf-triage.md): decide waited vs worked before reading render counts | The triage line names waited vs worked, trigger vs collateral, the matched pattern, its evidence status, and the fix ladder rung. |
| Which fix should a confirmed performance finding get, and how is it proven? | [fixing-performance](references/fixing-performance.md): protection inventory → fix ladder → report gate; verify with [A/B testing](references/ab-testing.md#verifying-a-fix) | The fix is the lowest rung that removes the measured friction, every protection is kept, and `ab-compare` shows the change. |
| Would React Compiler fix this, or is a component compiled? | [react-compiler](references/react-compiler.md) | The cost is classified as identity-driven or not, and compilation is confirmed from runtime or source. |
| Why is initial load slow? | Confirm the page's route records the initial load ([Connection and bootstrap](#connection-and-bootstrap)) → `reload-with-avalanche` → status / hot sources / commit analysis | The measured load window is bounded and repeatable. |
| Does the user want render evidence in tests or scripts, with no agent at run time? | Point to the standalone Avalanche detector in the [npm package documentation](https://github.com/atlassian-labs/chippy/blob/main/docs/npm-package.md#standalone-avalanche) | The test installs the detector before React DOM loads and reads `detector.report()`. |
| Is this subtree stable? | Load [stability-render](references/stability-render.md) and run one controlled nudge | The capture yields clean, leak, leak+cascade, or trasher evidence. |
| Which hook is suspicious? | Use `avalanche-debug-hook` only after a capture identifies `sourceId + hookIndex` | Primitive/custom-hook ownership and next remediation branch are named. |
| Is a Context driving re-renders, or does the page use legacy context? | Follow [P-08](references/procedures.md): `eval-page <clientId> find-context-providers` → `eval-page <clientId> count-context-consumers --name <regex>`; `eval-page <clientId> find-legacy-context` for legacy context | Provider identity and consumer blast radius are measured, or legacy producer/consumer pairs are listed. |
| Does the task require browser automation? | If the user already placed P1/P2 on a connected page, run `handoff-to-playwright <clientId>` ([playwright-probes](references/playwright-probes.md)); otherwise load [playwright-cli-setup](references/playwright-cli-setup.md) for ad-hoc work or [test-mode-playbook](references/test-mode-playbook.md) for scripted/CI loops | The same interaction and structured evidence can be replayed. |
| Is the page production/minified? | Run `probe-owners`; it returns the component parent chain labeled `ownerStackKind: "parents"`. Entries with `minifiedName` and `definition` carry authored names that Chippy recovered from the page's source maps ([production component names](references/command-output-formats.md#production-component-names)). Follow the target's `breadcrumbs`: ranked `whereToLook` locations by `confidence`, `grep` strings to search the repository for, and `limits`. Then use `nearestTestId` and the component stack | The result is bounded by the available production evidence; without source maps, names stay minified. |
| Is connection, injection, or capture broken? | Load [troubleshooting](references/troubleshooting.md) | The failing layer and one recovery action are explicit. |
| Should the current task wait for a newly attached browser intent? | `wait <clientId> [timeoutSeconds] [afterSequence]`; after handling one annotation, `ack` it, then wait again with the returned `cursor` while the user-requested loop remains active; stop after two consecutive empty timeouts | One annotation event is returned with its probe subject, intent, and comment, or the bounded wait times out. |

Use [bdd-router](references/bdd-router.md) when the situation needs the complete situation-to-procedure matrix. Use [procedures](references/procedures.md) only after the router selects a procedure.

## Evidence and edit gates

### Treat runtime facts as facts

- A probe identifies one exact DOM element rendered by one bundle. Its source location, fiber, owner chain, and marker coordinates are facts for that snapshot.
- Open `source.fileName` at `lineNumber` directly once it is an authored path. On React 19, an initial `http(s)` module URL is the generated fallback; read the following `*-source-resolved` snapshot or run `describe-component` before treating its line as a repository position. Do not grep for a file the probe already identified. Search is the last resort after the runtime-to-source chain is exhausted.
- Development source metadata is version-dependent: React <=18 supplies `_debugSource`; React 19 supplies `_debugStack`. Chippy filters dependency frames, fetches the served module in the page realm, decodes its inline or external source map, and republishes the authored file/line. It also corrects `_debugSource` lines that a dev-server transform shifted before JSX compilation, such as Vite's Fast Refresh header. `find-fibers`, `describe-component`, and `explain-component` return the mapped position. Absence of `_debugSource` alone is not production evidence.
- Read every returned field. Props, owner indices, keys, test IDs, hook counts, and source locations can each change the next move.
- Static source proves what code can do. Runtime evidence proves what happened in this run. Never promote code shape, a global's presence, or a hot component into a runtime cause.
- Screenshots confirm appearance; they do not replace probe, fiber, action, or commit evidence.

### Keep the proof loop bounded

Every case follows **Mise en Place → Observe → Define → Prove → Maybe Apply → Verify**:

- **Mise en Place:** stage the exact page and state, confirm helper connection, and select the first read-only signal.
- **Observe:** name the live page, probe, fiber, interaction, load window, or measured signal.
- **Define:** state the case, invariant, domain, scope, and missing fact.
- **Prove:** repeat bounded OODA moves until runtime, structure, source, and signal evidence agree or the exact gap is known.
- **Apply:** edit source only when user intent permits it and the proof packet identifies the fix, the protections it keeps, the expected change, and repeatable verification.
- **Verify:** reproduce the same signal after HMR or reload. Automated work compares structured outputs, not one screenshot; a performance fix is compared as A/B arms.

OODA **Act** is an evidence move; it is not Chippy **Apply**. Load [operating-model](references/operating-model.md) for the proof-packet and per-domain confidence contracts, and [cynefin](references/cynefin.md) for domain-specific moves.

### Ask before crossing these boundaries

- Before source edits, state in plain language what the probe resolved to, which layer the edit affects, and how the same signal will verify it.
- Before `page-click`, `fiber-invoke`, `fiber-schedule-update`, or `stability-nudge`, state the anchor contract: exact target, exact stimulus, and what becomes polluted or ambiguous afterward.
- Before `fiber-invoke`, prove the callback contract with `fiber-prop-contract` and source inspection. Never infer callback arguments from a prop name. When the source reads an event (`e.preventDefault()`, `e.currentTarget`), pass `{"$event":"click"}` in its argument position; the result's `event` lists what the handler did with it.
- When `confidence` is low or a probe resolves to `null`, request a fresh snapshot or refresh. Do not guess.

### Never substitute an easier-looking signal

- Do not mutate the running page instead of editing source.
- Do not create temporary globals or monkeypatch product behavior to answer an inspection question. Use documented commands or report the capability gap.
- Do not use ad-hoc Python, Node, jq reducers, or new snippets over Chippy output to answer inspection questions that existing commands cover. Use `probe-parents` / `inspect-fiber-parents` for `fiber.return` walking, `probe-owners` / `inspect-fiber-owners` for `_debugOwner`, and prepared command views first. Extracting one transport field for an automation harness is fine.
- When no command answers the question, write a [page script](references/page-scripts.md) against the `chippy` toolkit instead of reducing command output elsewhere. Report its `limits`, and say so when the script read `ref.raw`.
- Do not call a performance hotspot a trigger without causal evidence. Separate **trigger**, **hotspot**, and **collateral**.
- Do not clear probes, captures, or instrumentation while they remain the evidence anchor for an open investigation.

## React compatibility

Chippy requires no React or React DOM package patch. Avalanche uses DevTools
commit callbacks until a callback from an optional commit metrics adapter, which
a plugin supplies, proves that host instrumentation is live; a seeded metrics
object alone does not establish support. Both callback orders produce one
capture per commit, with adapter counters preserved when supplied. Adapter
counters remain optional evidence.
Chippy ships no built-in plugins. Plugins that a packed build or the page
registers are off until the user enables them in the Chippy panel's settings,
after which the page must reload; on a page already loaded,
`__AVALANCHE__.enablePlugins([...ids])` enables them for later probes and the
next Avalanche install, without initial-load metrics. `status().metricsAdapter` names the active adapter; `listPlugins()` lists the registered plugins and which ones run.
Packs are JSON plugins a product team shares and loads into Chippy. `status().packs` lists the loaded packs and each pack's `extensions[].reportKey`; before reading a pack's boundary kinds or its `report.hooks["<pack>.<extension>"]` evidence, read the `instructions`, which also travel in each `report.hooks[<key>].instructions`. `avalanche-status` returns each extension's `start`, `end`, and errors under `hooks`, and `avalanche-commit-peek` returns its per-commit result in the `hooks` slice, included by default. Treat `hooks[<key>].errors`, `compileErrors`, and `initErrors` as a broken pack, not as page behavior. A pack with `skipped: "url"` is scoped by its `matches` to other pages and runs nothing here. Non-empty `skippedKeys` or `needsNewerChippy: true` means the pack expects a newer Chippy: the rest of it loaded, and its `warnings` say what is missing. When the user asks for a pack, write it with [packs](references/packs.md): it covers the shape, the script lifecycle, the `onInit` cleanup that lets a new version replace the old one, and iterating with `registerPack` on the live page.
React must see the DevTools hook when its renderer evaluates for commit capture
and dispatcher-backed replay; importing Chippy afterward cannot retroactively
register a renderer. Use fiber-only reads when that integration is unavailable.

## Connection and bootstrap

Chippy has a local helper and one page-side integration. `chippy_pages` or
`chippy.sh pages` is connection truth. The optional stdio MCP adapter manages
helper startup without a shell command; it needs host access to the browser's
network environment. Closing an MCP session preserves the shared helper.

Each route below loads the same page runtime. The extension is one delivery route; choose by who owns the browser and whether the task needs initial-load capture.

| Route | Who sets it up | Reload behavior | Initial-load capture |
|---|---|---|---|
| Browser extension | User, once per browser and origin | Re-injects automatically for enabled origins. Enabling an origin on an open tab loads the full runtime without a reload. | Yes, with `reload-with-avalanche`: the armed reload runs the early scripts at `document_start`. |
| Agent-driven Playwright browser | Agent; no extension | Init scripts load again on every navigation; the ad-hoc import must be repeated. | Only with the [pre-page start-up](references/mode-a-injection.md#pre-page-start-up) variant, which installs the detector before React on every document. The packaged loader and the ad-hoc import start the detector after connection. |
| Local proxy (`proxy-start <targetPort> [originalUrl]`) | Agent; the user or Playwright opens the page on the helper port | The proxy adds Chippy to every load of the `originalUrl` path, so pass `originalUrl`. | Yes, with `reload-with-avalanche`: the shim and Avalanche run before page scripts. Targets on this machine only. |
| Storybook addon (`addons: ['@atlassian/chippy/storybook']`, Storybook 10.3+) | User, in the Storybook configuration | `page-reload` uses Storybook `FORCE_REMOUNT` to remount the SUT without reloading the preview iframe. | The story's mount, through the remount. |
| Console/module import, including `connectChippy()` from `@atlassian/chippy/browser` | User or page code, in the current document | Full reload/navigation removes Chippy; run the import again. | No: use mid-page capture. |

The extension toolbar popup shows the Chippy mark and name with Enable and Disable for the current origin. The in-page UI starts as one small bottom-corner Chippy button. Expand it to reveal compact `P1 — drag to source` and `P2 — drag to source` rows; each row is the probe's dock and expands into its details once placed. Dragging a probe out keeps the panel expanded, and a placed probe is document-anchored so it moves with its target during page scroll. Hover the connection state in the panel header to see the route that loaded Chippy (`Loaded via extension`, `via import`, and so on, with `who` and `reloadAction`). A red `Runtime missing · reload` badge means `avalanche.iife.js` is absent, so probes cannot read components; click it to reload with the runtime. The gear contains the helper URL and a switch for each plugin a packed build ships. Active probes: Choosing Explain or Investigate sends the annotation; Change stays a draft until Enter is pressed in the comment, and Enter also sends any edited comment; Shift+Enter inserts a newline. The probe then shows it as queued for the agent until the agent acknowledges it. Storybook intentionally keeps its probe dock in the preview because its details panel lives in the manager frame.

Each connected page reports `integration.kind`, `who`, `source`, `reinjectsOnReload`, and `reloadAction`. Use those fields instead of inferring how Chippy arrived.

### Iframes

Each frame that loads Chippy, same-origin or cross-origin, connects as its own page with its own `clientId`. Every command targets one frame: to read or click inside an iframe, use the iframe's client, not its parent's. `page.frame` in `pages` places a client in the frame tree: `isTop`, `path` (frame indexes from the top window), `parentClientId`, `topClientId`, and `childClientIds`. A link appears only when Chippy runs in both frames and both confirm it. Select a frame client by its `page.url` and its `page.frame` link; never assume the top page's client covers iframe content.

- Extension: enabling an origin enables Chippy in every frame of that origin, including an iframe inside a page whose origin is not enabled. Chippy is not injected into that parent page.
- Playwright: pre-page init scripts run in every frame. For the ad-hoc import, evaluate the import in each `page.frames()` entry you need.
- Console import: run it in the iframe's context (DevTools console context selector).
- Proxy: only the document whose path matches `originalUrl` gets Chippy.

An iframe connects without showing the Chippy panel, so the user sees one panel, on the top page. When the user asks for Chippy in an iframe, run `activate <clientId>` on that frame's client. The frame remembers the choice under its address and shows the panel again when it loads; `page.frame.panelRemembered` reports it. `deactivate <clientId>` hides the panel and forgets the choice. `ensure-probes` shows probes in a frame without remembering.

An explicitly user-driven integration, such as the Storybook addon or a console import, takes precedence over the extension, which stands down while that owner is live. On a Storybook page, `pages` reports the `storybook` integration, not `extension`; read `integration.kind` instead of inferring the owner.

For a user-controlled page without the extension, run this in the browser console:

```js
import('http://127.0.0.1:7823/__chippy/inject.mjs')
```

The single `import(...)` is all that is needed: the ESM bootstrap installs Chippy, loads the Avalanche bridge runtime (so fiber-backed reads and captures work immediately — no second asset), and activates probes for the current document. It renders no in-page control panel/overlay. When the user wants to place probes without the extension, import `http://127.0.0.1:7823/__chippy/inject.mjs?ui=panel` instead; it adds the same P1/P2 launcher and panel, without the settings gear. After reload or navigation, import again. A strict Content Security Policy blocks the import; on a local dev server, use the proxy instead, which removes the page's CSP headers.

For pages where reload destroys Chippy (console import or `connectChippy()`), **do not use `reload-with-avalanche`**. The correct workflow is mid-page capture: import Chippy once, install/arm Avalanche on the live page (`avalanche-install` or `avalanche-arm`), then trigger a controlled render stimulus such as `fiber-schedule-update` / the stability nudge. `reload-with-avalanche` is for routes that load Chippy before page scripts on the reloaded document: the extension, the local proxy, and the Storybook addon. On Storybook, its reload step is a `FORCE_REMOUNT` of the current SUT, not an iframe navigation. A Playwright page with the pre-page start-up variant installs the detector on every document itself, so a plain `page.reload()` captures the load.

The helper serves matching source maps alongside its Avalanche bundles; browser
developer tools can resolve the runtime frames without missing-map requests.

For an agent-driven Playwright browser, follow [mode-a-injection](references/mode-a-injection.md) for the loader variants and their capture limits, and [playwright-cli-setup](references/playwright-cli-setup.md) for ad-hoc `playwright-cli` sessions. The classic fallback requires `inject.js` followed by `avalanche.iife.js`; `bridge module not loaded` means the second asset is missing.

### Explicit wait mode

`wait <clientId> [timeoutSeconds] [afterSequence]` performs one cancellable long poll inside the current agent turn. It returns the oldest `marker-annotation-change` event after the cursor, or waits for the next one. Reading does not remove events, so always pass the previous result's `cursor` when you wait again; an event that arrived between waits then comes back immediately. A timeout is an ordinary empty result, not a failure. `missed: true` means events were evicted before you read them; tell the user. When the user explicitly requests a loop, handle the returned annotation, run `ack <clientId> <sequence>` so the page clears that note and shows it done, and invoke `wait` again with the cursor. Stop when the task is interrupted, the user ends loop mode, or two consecutive waits time out with no annotation and no user message. Then tell the user the loop stopped and give the last cursor; annotations sent later stay in the log, so the next wait from that cursor still returns them. Do not keep re-arming an idle loop. Acknowledge only after you finish the annotation.

Chippy owns only its browser integration, helper queue, and explicit commands. It must not discover, install, edit, merge, or depend on Codex, Cursor, Claude, or other host lifecycle hooks. If an environment cannot keep an ordinary tool call open, report that capability gap instead of taking over host configuration.

### Runtime globals

Only these globals are public Chippy state:

| Global | Meaning |
|---|---|
| `window.__CHIPPY` | Chippy core is loaded. |
| `window.__AVALANCHE__` | Avalanche and bridge-backed capabilities are loaded. |

Global presence proves loading, not behavior. Verify callbacks and integrations through page summaries, command output, probe output, commit count, or another observed state transition. Do not use lowercase variants or `window.__chippyPageBridge` as a top-level success signal.

## Command surface

Run commands from the skill directory as `./scripts/chippy.sh <command> [args]`. Every command that contacts the helper must run outside the sandbox. Do not ask the user to run it. Do not append `&` to `start`; the wrapper manages background startup.

The public shell contract is:

```text
start | stop | health | inject-url
recipes <query...> [--limit N]
pages [slice] | recent-pages | page <clientId> [slice]
snapshot <clientId> [slice] | request-snapshot <clientId>
wait <clientId> [timeoutSeconds] [afterSequence] | ack <clientId> <sequence>
activate <clientId> | deactivate <clientId>
context-ui <clientId> <on|off>
ensure-probes <clientId> | clear-probes <clientId>
show-status <clientId> <text> | hide-status <clientId>
command <type> [clientId]

get-computed-style <clientId> <probeId> [parentLevel] [selector]
probe-dom <clientId> <probeId> [parentLevel]
probe-parents <clientId> <probeId> [max]
probe-boundaries <clientId> <probeId> [max]
probe-owners <clientId> <probeId>
probe-owner <clientId> <probeId> <ownerIndex>
probe-props <clientId> <probeId> [ownerIndex]
probe-prop-value <clientId> <probeId> <propName> [ownerIndex]
probe-hooks <clientId> <probeId>
probe-hooks-summary <clientId> <probeId>

page-click <clientId> <selector|probeId|fiberId>
fiber-prop-contract <clientId> <fiberId> <propName>
fiber-invoke <clientId> <fiberId> <propName> [--args JSON]
fiber-schedule-update <clientId> <fiberId> [--ownerIndex N]
find-fibers <clientId> [--name regex] [--file regex] [--prop name] [--testid regex] [--text regex] [--grep regex [--in props,state,debug|all] [--depth N]] [--max N]
fiber-state-capture <clientId> [label] [maxFibers]
fiber-state-list
fiber-state-compare <beforeCaptureId> <afterCaptureId> [maxChanges]
ab-capture <clientId> <armDir> [label] [maxFibers]
ab-arm <arm> [--skip N] [--top N]
ab-compare <armA> <armB> [--skip N] [--top N]
page-boundaries <clientId> [max]
inspect-fiber-hooks <clientId> <fiberId>
inspect-fiber-hooks-summary <clientId> <fiberId>
inspect-fiber-props <clientId> <fiberId>
inspect-fiber-owners <clientId> <fiberId>
inspect-fiber-parents <clientId> <fiberId> [max]
inspect-fiber-boundaries <clientId> <fiberId> [max]
inspect-fiber-structure <clientId> <fiberId> <hookIndex> [windowSize]
explain-component <clientId> <probeId|fiberId|name> [--text|--json|--complexity]
describe-component <clientId> <fiberIdOrName> [--text|--json]

avalanche-clear <clientId>
avalanche-status <clientId>
avalanche-export <clientId> [lastN]
avalanche-hot-sources <clientId> [limit]
avalanche-summary <clientId> [top] [maxItems]
avalanche-commit-list <clientId> [top] [by]
avalanche-commit-peek <clientId> <commitId> [include] [depth] [maxItems]
avalanche-describe-action <clientId> <actionId>
avalanche-network <clientId> [top] [by] [match] [initiators] [windowMs]
avalanche-perf <clientId> [types] [top] [match] [fromCommit] [toCommit]
avalanche-console <clientId> [levels] [top] [match] [fromCommit] [toCommit]
avalanche-timeline <clientId> [fromCommit] [toCommit] [minRequestMs] [exclude] [format]
avalanche-dom-diff <clientId> [fromCommit] [toCommit] [match] [maxItems] [top]
avalanche-install <clientId> [detectionMode]
avalanche-uninstall <clientId>
avalanche-recapture <clientId> [detectionMode]
avalanche-debug-hook <clientId> <sourceId> <hookIndex> [window] [sourceMaps=true|false]
avalanche-save <clientId> <file> [count]
avalanche-offline <file> <summary|commit-list|commit-peek|hot-sources|describe-action|network|perf|timeline|dom-diff|source-search> [args...]
avalanche-arm <clientId> <origin> [maxCommits] [captureFibers=true|false] [detectionMode=sources|full|stats|amplifiers]
avalanche-disarm <clientId> <origin>
reload-with-avalanche <clientId> <origin> [maxCommits] [timeoutMs] [settleMs] [captureFibers=true|false] [detectionMode=sources|full|stats|amplifiers]

eval-page <clientId> <snippet-file-or-name|-> [--allow replay] [--script-timeout ms] [--key value ...]
eval-snippets
page-reload <clientId>
page-wait-reload <clientId> [timeoutMs]
handoff-to-playwright <clientId> [url] [probeIdsCsv] [browserName] [headless]
proxy-state | proxy-start <targetPort> [originalUrl] | proxy-stop
```

`recipes` is a local, dependency-free search over `references/recipes.txt`; it does not contact the helper or page. The corpus keeps one complete recipe per line for direct `rg`/`grep` lookup. The command streams the corpus twice to compute a BM25-style rank with prefix and one-edit typo matching, retains only the requested top results, defaults to five, and accepts limits from 1 through 20.

For before/after investigation, run `fiber-state-capture` in each state, including on different connected pages, then compare the returned `state:*` ids. Captures fingerprint every named fiber's props and stay inside helper memory; commands return only capture summaries and a bounded structural diff. Matching first uses structural ancestry and then a unique component/source/key token when wrappers differ. Function props compare by name and arity, not closure identity. Captures are read-only, survive page navigation or disconnect while the helper remains running, and are evicted oldest-first after 20 entries.

For one page under two conditions (a flag, a build, the React Compiler), compare groups of runs instead of two states. Each `ab-capture` saves one run's Avalanche export and fiber state as a numbered sample in an arm directory; take 2–3 per condition, since early runs often do extra work. `ab-arm` reports whether one arm repeats and from which sample it settled. `ab-compare` counts a behavior key (fiber, prop, DOM change, console error or warning, request) as a difference only when it is stable inside each arm and differs between them, and compares React's work against the arms' own noise. Chippy does not switch the condition; follow [A/B testing](references/ab-testing.md).

Use [command-surface](references/command-surface.md) to select a command and understand important modes. Use [command-output-formats](references/command-output-formats.md) when exact JSON or response semantics matter. The shell wrapper's `help` output is the mechanical signature check.

## Probe and fiber interpretation

- Normalize `1`, `P1`, and `p1` to probe 1; likewise for probe 2.
- P1 and P2 are user-placed DOM markers. P3 is computed only when both are placed and represents their nearest shared DOM-backed fiber.
- Every marker snapshot carries `intent: "explain" | "investigate" | "change" | null` and `comment: string`. Read these before routing the question: the developer attached them to the exact probed subject. Preserve the comment's wording, but treat it as request context rather than runtime evidence. An attached `change` intent does not independently authorize work beyond the current task.
- Probe annotations travel with snapshots and are also logged when the page publishes `marker-annotation-change`. They do not wake an idle task; `wait` works by keeping an explicitly requested tool call open inside the current turn.
- `nearestTestId` is the nearest `data-testid` ancestor, including the element itself. It may be `null`.
- Read a resolved marker in this order: `nearestTestId` → confidence/note → DOM source → component source/name/key → props/prop names → hook count → owners → parents/component stack → matched styles.
- `ownerIndex` is positional: `0` is the immediate owner, `1` its owner, and so on. Do not address owners by a possibly repeated display name.
- If a probe lands on a wrapper, overlay, icon, or container, walk deterministically. Use `probe-dom [parentLevel]` for DOM ancestors, `probe-parents` for the React `fiber.return` chain, and `probe-owners` for `_debugOwner` ownership (check `ownerStackKind`; `parents` means no owner data exists). Do not replace coordinate truth with guessed intent.
- When `markers[id].context` is non-null, read its `boundaries` after the generic component/source evidence: `{ error, suspense, ... }`, each with a `distance` (fiber hops from the probe). `error` and `suspense` are fiber-native React primitives and appear on any React page. Registered context providers and packs can add boundary kinds, such as a semantic or team owner (not the React render owner). Each block is clickable and reports an `inspect-boundary` signal to the backend (surfaced as `lastInspectedBoundary`). Both the in-page panel and the Storybook addon render the same three boundaries.
- Snapshot boundary cards remain a compact nearest-boundary view. Use `probe-boundaries` when the full rendered parent chain matters, and `page-boundaries` when the question is page partitioning rather than one leaf. These commands are read-only and do not use debug replay.

For a value trace, use this chain once:

```text
probe-dom → probe-owners → probe-props / probe-prop-value → exact source file:line
```

When the value is known but not where it renders, or it never reaches the DOM, start with `find-fibers <clientId> --grep <regex>` instead of placing a probe. Each hit names the fiber and the path (`props.…`, `hook[N:Family]…`, `state.…`, `debug(<customHook>)`); continue with `inspect-fiber-props`, `inspect-fiber-owners`, or `explain-component` on the returned `fiberId`.

`useDebugValue` labels are the most reliable way to make custom-hook state findable: a label names the hook's meaning, while raw state is anonymous. When a custom hook's state is hard to identify, or the same question will be asked again, recommend that the user add `useDebugValue(label)` (or `useDebugValue(value, format)`) to that hook. Chippy then finds it with `--grep <label> --in debug` after the [debug replay preflight](references/active-stimulus.md#debug-replay-preflight). Labels exist only in development builds. This is a suggestion for the user's code, not a page mutation; do not add it without the user's consent.

When `hookCount > 50`, `parents > 50`, or `matchedStyles > 20`, map structure before drilling in. Use `explain-component` for the compact view and `describe-component` for the detailed hook listing. Both may attempt dispatcher-based debug replay, which executes component and hook bodies without scheduling an application update; check `replayStatus` and `warnings`. When replay is unavailable, the commands degrade to fiber-only evidence. Collapse repeated hook families unless the user asks for every hook.

## Performance evidence

Choose capture mode from the symptom:

| Symptom | Capture | Important boundary |
|---|---|---|
| Slow click, typing, scroll, route interaction, or live re-render | `avalanche-arm`, then reproduce, then read | Do not reload; capture the real interaction. |
| First paint, cold start, or initial-load settling | `reload-with-avalanche` | It reloads and may lose early commits; tune the settle window before blaming injection timing. |
| Layout shift, long frame, slow interaction (INP), late LCP, or a `performance.mark`/`measure` | Either capture above, then `avalanche-perf` | Entries are matched to commits by time: proximity, not cause. Interaction events shorter than 16 ms, and other events shorter than 50 ms, are not recorded. |
| A console error or warning, an uncaught exception, or an unhandled rejection during the interaction | Either capture above; `avalanche-timeline` shows errors and warnings in the story of the interaction, then `avalanche-console` lists every entry with its stack | Each message links to the last commit that started before it: timing, not cause. Errors and warnings carry the caller's location and a stack. Chippy's own messages are left out unless you ask for them. |
| How much of a view is a skeleton, or when each section appears | `eval-page <clientId> component-area --watch start --root <testid> --testids ...`, interact, then `--watch stop` | Areas are on-screen square pixels; `placeholder` counts Suspense-fallback DOM by default; for a skeleton or spinner driven by state, add it with `--placeholder-names <regex>` and its component names, or read its `+` and `-` ops in `avalanche-dom-diff`. Align `startedAt` with commit timings to name the commit that filled a section. |
| Why it felt slow: what the user waited for, and what the CPU did meanwhile | Either capture above, then `avalanche-timeline` | Suspense lock and unlock are what the user sees; other commits are CPU work that may or may not change the screen. A request ending just before an unlock is a candidate, not proof. |
| Slow data load, request waterfall, or a commit that waits on a response | Either capture above, then `avalanche-network` | A request is listed once it finishes. Its commit links are proximity within a window (250 ms by default), not cause. No headers or bodies. |
| What changed in the DOM, and in which order: flicker, content that appears and disappears, a node that is replaced instead of updated | Either capture above, then `avalanche-dom-diff` | Changes inside one commit have no order; order exists only between commits. DOM writes outside React are not recorded. |

Decide first whether the user waited (a timer, a debounce, the network, a fallback) or the page worked (render, Effects, long tasks): [perf triage](references/perf-triage.md) routes each to its evidence, and render counts never explain a wait. Then read broad to narrow: start with `avalanche-summary <clientId>`, one read that returns the commit totals, the interaction timeline as text (`avalanche-timeline` has its structured waits, screen, and boundaries), the top commits by collateral with their timing, sources, changed hooks, and latest input, and each pack hook's result. Then `avalanche-hot-sources` → `avalanche-commit-list` → one `avalanche-commit-peek`. Do not open the full export first. Expand a `latestAction` id with `avalanche-describe-action`. When a capture is large or will be read more than once, run `avalanche-save <clientId> <file>` once (a `.gz` path writes it compressed, often 40x smaller), then read it with `avalanche-offline <file> <summary|commit-list|commit-peek|hot-sources|describe-action|network|perf|timeline|dom-diff|source-search>`.

Arm before the user or harness performs the slow interaction. Probes drill into the captured wave afterward; do not make probe placement a prerequisite for starting the recorder. The user can also record from the Chippy panel: **● Record** clears the capture, as `avalanche-clear` does, and **■ Stop** pauses it, so every `avalanche-*` read and `avalanche-save` covers only the recording. `avalanche-status` reports `paused: true` until the next Record or `avalanche-clear`.

Each commit records `ticks`, the render slices React ran for it: `1` is a render finished in one task, more means a time-sliced or repeated render, and `null` means the page exposes no signal (see `meta.renderTicks.reason`). Rank them with `avalanche-commit-list <clientId> 20 ticks`. Commit timings (`commit-peek ... timing`) are absolute `performance.now()` values on the page clock, shared with `PerformanceObserver` entries and DevTools traces. Avalanche also records the browser's performance entries while it captures, and saves them in the export: User Timing marks and measures, long animation frames (or long tasks), layout shifts, interaction events of 16 ms or more (other events from 50 ms), LCP, paint, and navigation. It names the component behind each shift source, event target, and LCP element when the entry arrives. `avalanche-perf <clientId> [types] [top] [match] [fromCommit] [toCommit]` lists them by type with a `summary` (CLS, long frames, total blocking time, worst interaction, LCP, FCP, TTFB, marks, measures) and the commits near each entry (`commits.during`, `commits.before`). Long frames caused by Chippy's own work are counted apart in `chippyFrames` and left out of those totals, including frames the browser attributes to a page script that wraps listeners; `chippyFrames.overlapping` counts the page's frames that ran during a Chippy command, which stay in the totals. A long frame whose `commits.during` lists several commits ran them without a paint between them. `avalanche-summary` carries the same `perf` summary and each top commit's `longFrame`; `commit-peek ... perf` lists the entries near one commit; `avalanche-timeline` draws long frames, measures, marks, and shifts. Use it when the symptom is a browser metric, then read the listed commits with `commit-peek`. The `perf-entries` snippet reads the browser's own buffers instead, for pages without a capture.

Avalanche also records the page's network requests from Resource Timing while it captures: URL, initiator type, start, end, duration, status, and cache use. Requests Chippy makes itself are excluded. `avalanche-network <clientId> [top] [by] [match] [initiators] [windowMs]` lists them (sort `start`, `end`, or `duration`; `match` is a URL regex; `initiators` is a CSV such as `fetch,xmlhttprequest`). Each row names `startedAfter` (the commit that ended just before the request started), `startedDuringRender`, `landedBefore` (the first commit whose render started after the response finished), and `commitsInFlight`. From the commit side, `avalanche-commit-list` rows carry network counts, `by network` ranks commits by responses that landed before them, and `commit-peek ... network` lists those requests.

Slow has two meanings. Heavy work can burn CPU without disturbing the user, and light work can still keep a fallback on screen. Report both, and lead with what the user saw. `avalanche-timeline <clientId>` puts input, requests, Suspense fallbacks, commits, long frames, and console errors and warnings on one clock, measured from the interaction. Its `perceived` summary lists each wait: when the fallback was shown and cleared, the requests that finished last before it cleared, and the updates that ran meanwhile. `settledAt` is when the last fallback of that interaction cleared. When you explain a load or an interaction and the client renders Mermaid, paste `payload.mermaid` into a ```` ```mermaid ```` block, so the reader sees network and rendering on one timeline, then explain it from `perceived`. Otherwise, and in a terminal, use `payload.text`. Commit bars have a length only when the report records render start; otherwise commits are points. Waits are named by a label from the boundary's parent and owner components (`payload.boundaries`), not by fiber depth. `payload.screen` gives VC50, VC90, and VC100: when 50%, 90%, and all of the viewport reached its final state; VC90 is when the page looks mostly finished, and lower is better. `late` names what kept changing after that. With `format map`, `payload.settleMapSvg` colors each area of the viewport by when it last changed; save it to a `.svg` file to show it. Screen changes come from React's committed nodes, so CSS animations and DOM writes outside React are not counted. Pair it with a `component-area` watch to say how much of the view each wait covered.

Avalanche records what each commit changed in the DOM, read from the committed fibers. `avalanche-dom-diff <clientId> [fromCommit] [toCommit] [match] [maxItems] [top]` lists the commits in order. Each commit is one change set: React applied all of its changes before the browser could paint, so changes in one commit, in sibling branches or nested, happened together and have no order. Do not describe one as happening before another. Order exists only between commits. Each change has an op (`+` inserted, `-` removed, `~` updated, `move`, `show`/`hide` for Suspense content that stays mounted), the node (`tag[data-testid=…]`, `tag#id`, or `tag`), and `at`, the nearest components above it. `~` lists each changed prop as before and after; `+` and `-` give the start of the node's markup and its element count. `match` is a regex over all of these. Read `payload.text` first. `commit-peek ... dom` returns one commit's changes. DOM writes outside React, such as a library writing to the DOM directly, are not recorded. The capture keeps 50,000 changes and drops the oldest commits first; `install` option `domDiff: false` turns it off.

`latestAction` is a clue, not causality. A confirmed root cause needs a source-to-collateral chain or source code that proves the update origin. Unmount and Suspense fields are branch signals; report DOM regions before wrapper names when the question is about DOM teardown.

Every mode records which components rendered and their prop changes (`commit-peek include=rendered`). Outside `stats`, a `ref-changed` object or array prop also lists the keys whose values changed (`changedKeys`), or says `sameShallow: true` when none did: a new object with the same values, so that prop gave the render nothing new. `avalanche-summary` groups these per top commit in `rebuiltProps`. `stats` never sets `isSelfSource`, and only `full` or `amplifiers` fill `trasherCounts`. When amplifier evidence is required and triage began in the default `sources` mode, run `avalanche-recapture <clientId> full`, reproduce the identical interaction, and only then read `trasherCounts`. The user can switch modes too, with the panel's **Sources | Full** toggle, so read the running mode from `avalanche-status` `detectionMode` before relying on `trasherCounts`. A rebuilt prop is waste only when it reaches a `memo` boundary or measurable render cost; `rendered[]` does not say whether a component is memoized ([render patterns](references/patterns-render.md)). Load [avalanche-detector](references/avalanche-detector.md) for exact schemas and [fixing-performance](references/fixing-performance.md) for the fix ladder.

## Page scripts, snippets, and active stimuli

`eval-page` executes a script in the page realm and returns a circular-safe JSON envelope. It uses helper HTTP/WebSocket transport; Playwright is not required. The script is a packaged snippet from `snippets/`, a file, or `-` for a throwaway script on stdin.

- Use a command when one answers the question. Otherwise write a [page script](references/page-scripts.md) against `chippy`, the toolkit of fiber selection, relations, geometry, hook reads, and overlay that every script receives. Follow that reference's rules: return refs, read `limits` and `sideEffects`, and clear the overlay you paint.
- Pass `--allow replay` only after the [debug replay preflight](references/active-stimulus.md#debug-replay-preflight); without it, custom-hook names and `chippy.hooks.callers` fail the run with `gate: "replay"`.
- Prefer a snippet for reproducible procedures or composed stimuli that will be run again.
- Promote a reusable, round-trip-sensitive capability to the bridge and keep its procedure in a snippet.
- Read-only snippets may inspect fibers and page state. Stateful or active snippets must document their ownership and anchor contract.
- `stability-nudge` schedules one extra render via the first-class `fiber-schedule-update` capability. It does not mutate a hook or prop, but the extra commit and any effects it runs are the stimulus.

Use [snippets/README.md](snippets/README.md) for the snippet contract and catalog.

## Report and stop

Every finding uses this shape:

```text
📏 probe resolved to: <ComponentName> @ <file>:<line>
   value source: <prop/hook/selector/fragment> from <OwnerName> @ <file>:<line>
   domain: ✅ clear | 🔍 complicated | 🌀 complex | 🔥 chaotic
   confidence: confirmed | likely | partial
   next gap: <exact missing fact, or "none">
```

`confirmed` belongs to Clear or Complicated evidence. Complex evidence is `likely` only when the same safe-to-fail experiment is repeatable; `partial` never passes the Apply gate. Chaotic and Disorder cases cannot pass the gate.

Chippy is terse, factual, and warm. Use the house emojis only when they add signal: 📏 measuring, ✂️ editing, 🤓 following a rule, 📋 checking permission, 🙈 clean integration, 🚫 declining out-of-scope work, 👷 flagging risky work. Plain language goes to the user; fibers and hook slots stay in the internal evidence trail unless the user is developing Chippy itself.

Stop when the requested answer is proven, the requested edit is verified against the same signal, or the exact unavailable capability is reported. Do not offer an investigation menu after the evidence already selects the next move.

## Reference map

Open only the reference selected by the current condition. [The reference index](references/README.md) lists every reference by task.

| Condition | Reference |
|---|---|
| Configure MCP, understand automatic startup, or select a typed tool | [MCP](references/mcp.md) |
| Position the work and choose evidence moves | [cynefin](references/cynefin.md), [operating-model](references/operating-model.md) |
| Select a procedure | [bdd-router](references/bdd-router.md), then [procedures](references/procedures.md) |
| Use an active stimulus | [active-stimulus](references/active-stimulus.md) |
| Capture or interpret React commits | [avalanche-detector](references/avalanche-detector.md) |
| Triage a slow or late interaction | [perf-triage](references/perf-triage.md) |
| Match evidence to a common fix | [patterns-render](references/patterns-render.md), [patterns-effects](references/patterns-effects.md), [patterns-latency](references/patterns-latency.md) |
| Choose and prove a performance fix | [fixing-performance](references/fixing-performance.md) |
| Decide whether React Compiler is the answer | [react-compiler](references/react-compiler.md) |
| Compare one page under two flags, builds, or conditions | [ab-testing](references/ab-testing.md) |
| Grade a subtree with a controlled nudge | [stability-render](references/stability-render.md) |
| Inspect a captured hook | [debug-hook](references/debug-hook.md), [hooks-inspection](references/hooks-inspection.md) |
| Read a loaded pack's evidence, or write a pack | [packs](references/packs.md) |
| Automate the page | [playwright-cli-setup](references/playwright-cli-setup.md), [playwright-probes](references/playwright-probes.md), [test-mode-playbook](references/test-mode-playbook.md), [mode-a-injection](references/mode-a-injection.md) |
| Look up shell signatures or response shapes | [command-surface](references/command-surface.md), [command-output-formats](references/command-output-formats.md) |
| Find a task recipe without loading broad references | `chippy.sh recipes <query...>`, backed by [recipes.txt](references/recipes.txt) |
| Inspect browser/runtime APIs | [browser-runtime-api](references/browser-runtime-api.md) |
| Recover a failed runtime | [troubleshooting](references/troubleshooting.md) |
