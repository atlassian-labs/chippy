# Connection, bootstrap, and runtime integration

Read this page when you choose or repair how Chippy reaches a page, work inside
an iframe, describe the in-page panel to the user, run an explicit wait loop,
or read plugin, adapter, or pack state. The route table and the reload rule in
`SKILL.md` stay authoritative; this page holds the details behind them.

## Helper and routes

Chippy has a local helper and one page-side integration. `chippy_pages` or
`chippy.sh pages` is connection truth. The optional stdio MCP adapter manages
helper startup without a shell command; it needs host access to the browser's
network environment. Closing an MCP session preserves the shared helper.

Each route loads the same page runtime. The extension is one delivery route;
choose by who owns the browser and whether the task needs initial-load capture.
Each connected page reports `integration.kind`, `who`, `source`,
`reinjectsOnReload`, and `reloadAction`. Use those fields instead of inferring
how Chippy arrived.

An explicitly user-driven integration, such as the Storybook addon or a console
import, takes precedence over the extension, which stands down while that owner
is live. On a Storybook page, `pages` reports the `storybook` integration, not
`extension`; read `integration.kind` instead of inferring the owner.

The helper serves matching source maps alongside its Avalanche bundles; browser
developer tools can resolve the runtime frames without missing-map requests.

## Console import

For a user-controlled page without the extension, run this in the browser
console:

```js
import('http://127.0.0.1:7823/__chippy/inject.mjs')
```

The single `import(...)` is all that is needed: the ESM bootstrap installs
Chippy, loads the Avalanche bridge runtime (so fiber-backed reads and captures
work immediately — no second asset), and activates probes for the current
document. It renders no in-page control panel/overlay. When the user wants to
place probes without the extension, import
`http://127.0.0.1:7823/__chippy/inject.mjs?ui=panel` instead; it adds the same
P1/P2 launcher and panel, without the settings gear. After reload or
navigation, import again. A strict Content Security Policy blocks the import;
on a local dev server, use the proxy instead, which removes the page's CSP
headers.

## Reload and initial-load capture

For pages where reload destroys Chippy (console import or `connectChippy()`),
**do not use `reload-with-avalanche`**. The correct workflow is mid-page
capture: import Chippy once, install/arm Avalanche on the live page
(`avalanche-install` or `avalanche-arm`), then trigger a controlled render
stimulus such as `fiber-schedule-update` / the stability nudge.
`reload-with-avalanche` is for routes that load Chippy before page scripts on
the reloaded document: the extension, the local proxy, and the Storybook addon.
On Storybook, its reload step is a `FORCE_REMOUNT` of the current SUT, not an
iframe navigation. A Playwright page with the pre-page start-up variant
installs the detector on every document itself, so a plain `page.reload()`
captures the load.

For an agent-driven Playwright browser, follow
[mode-a-injection](mode-a-injection.md) for the loader variants and their
capture limits, and [playwright-cli-setup](playwright-cli-setup.md) for ad-hoc
`playwright-cli` sessions. The classic fallback requires `inject.js` followed
by `avalanche.iife.js`; `bridge module not loaded` means the second asset is
missing.

## In-page UI

The extension toolbar popup shows the Chippy mark and name with Enable and
Disable for the current origin. The in-page UI starts as one small
bottom-corner Chippy button. Expand it to reveal compact
`P1 — drag to source` and `P2 — drag to source` rows; each row is the probe's
dock and expands into its details once placed. Dragging a probe out keeps the
panel expanded, and a placed probe is document-anchored so it moves with its
target during page scroll. Hover the connection state in the panel header to
see the route that loaded Chippy (`Loaded via extension`, `via import`, and so
on, with `who` and `reloadAction`). A red `Runtime missing · reload` badge
means `avalanche.iife.js` is absent, so probes cannot read components; click it
to reload with the runtime. The gear contains the helper URL and a switch for
each plugin a packed build ships. Active probes: Choosing Explain or
Investigate sends the annotation; Change stays a draft until Enter is pressed
in the comment, and Enter also sends any edited comment; Shift+Enter inserts a
newline. The probe then shows it as queued for the agent until the agent
acknowledges it. Storybook intentionally keeps its probe dock in the preview
because its details panel lives in the manager frame.

Boundary blocks in a probe card are clickable and report an `inspect-boundary`
signal to the backend (surfaced as `lastInspectedBoundary`). Both the in-page
panel and the Storybook addon render the same three boundaries.

## Iframes

Each frame that loads Chippy, same-origin or cross-origin, connects as its own
page with its own `clientId`. Every command targets one frame: to read or click
inside an iframe, use the iframe's client, not its parent's. `page.frame` in
`pages` places a client in the frame tree: `isTop`, `path` (frame indexes from
the top window), `parentClientId`, `topClientId`, and `childClientIds`. A link
appears only when Chippy runs in both frames and both confirm it. Select a
frame client by its `page.url` and its `page.frame` link; never assume the top
page's client covers iframe content.

- Extension: enabling an origin enables Chippy in every frame of that origin,
  including an iframe inside a page whose origin is not enabled. Chippy is not
  injected into that parent page.
- Playwright: pre-page init scripts run in every frame. For the ad-hoc import,
  evaluate the import in each `page.frames()` entry you need.
- Console import: run it in the iframe's context (DevTools console context
  selector).
- Proxy: only the document whose path matches `originalUrl` gets Chippy.

An iframe connects without showing the Chippy panel, so the user sees one
panel, on the top page. When the user asks for Chippy in an iframe, run
`activate <clientId>` on that frame's client. The frame remembers the choice
under its address and shows the panel again when it loads;
`page.frame.panelRemembered` reports it. `deactivate <clientId>` hides the
panel and forgets the choice. `ensure-probes` shows probes in a frame without
remembering.

## Explicit wait mode

`wait <clientId> [timeoutSeconds] [afterSequence]` performs one cancellable
long poll inside the current agent turn. It returns the oldest
`marker-annotation-change` event after the cursor, or waits for the next one.
Reading does not remove events, so always pass the previous result's `cursor`
when you wait again; an event that arrived between waits then comes back
immediately. A timeout is an ordinary empty result, not a failure.
`missed: true` means events were evicted before you read them; tell the user.
When the user explicitly requests a loop, handle the returned annotation, run
`ack <clientId> <sequence>` so the page clears that note and shows it done, and
invoke `wait` again with the cursor. Stop when the task is interrupted, the
user ends loop mode, or two consecutive waits time out with no annotation and
no user message. Then tell the user the loop stopped and give the last cursor;
annotations sent later stay in the log, so the next wait from that cursor still
returns them. Do not keep re-arming an idle loop. Acknowledge only after you
finish the annotation.

Chippy owns only its browser integration, helper queue, and explicit commands.
It must not discover, install, edit, merge, or depend on Codex, Cursor, Claude,
or other host lifecycle hooks. If an environment cannot keep an ordinary tool
call open, report that capability gap instead of taking over host
configuration.

## Runtime globals

Only these globals are public Chippy state:

| Global | Meaning |
|---|---|
| `window.__CHIPPY` | Chippy core is loaded. |
| `window.__AVALANCHE__` | Avalanche and bridge-backed capabilities are loaded. |

Global presence proves loading, not behavior. Verify callbacks and
integrations through page summaries, command output, probe output, commit
count, or another observed state transition. Do not use lowercase variants or
`window.__chippyPageBridge` as a top-level success signal.

## React compatibility, plugins, and packs

Chippy requires no React or React DOM package patch. Avalanche uses DevTools
commit callbacks until a callback from an optional commit metrics adapter,
which a plugin supplies, proves that host instrumentation is live; a seeded
metrics object alone does not establish support. Both callback orders produce
one capture per commit, with adapter counters preserved when supplied. Adapter
counters remain optional evidence.

Chippy ships no built-in plugins. Plugins that a packed build or the page
registers are off until the user enables them in the Chippy panel's settings,
after which the page must reload; on a page already loaded,
`__AVALANCHE__.enablePlugins([...ids])` enables them for later probes and the
next Avalanche install, without initial-load metrics.
`status().metricsAdapter` names the active adapter; `listPlugins()` lists the
registered plugins and which ones run.

Packs are JSON plugins a product team shares and loads into Chippy.
`status().packs` lists the loaded packs and each pack's
`extensions[].reportKey`; before reading a pack's boundary kinds or its
`report.hooks["<pack>.<extension>"]` evidence, read the `instructions`, which
also travel in each `report.hooks[<key>].instructions`. `avalanche-status`
returns each extension's `start`, `end`, and errors under `hooks`, and
`avalanche-commit-peek` returns its per-commit result in the `hooks` slice,
included by default. Treat `hooks[<key>].errors`, `compileErrors`, and
`initErrors` as a broken pack, not as page behavior. A pack with
`skipped: "url"` is scoped by its `matches` to other pages and runs nothing
here. Non-empty `skippedKeys` or `needsNewerChippy: true` means the pack
expects a newer Chippy: the rest of it loaded, and its `warnings` say what is
missing. When the user asks for a pack, write it with [packs](packs.md): it
covers the shape, the script lifecycle, the `onInit` cleanup that lets a new
version replace the old one, and iterating with `registerPack` on the live
page.

React must see the DevTools hook when its renderer evaluates for commit capture
and dispatcher-backed replay; importing Chippy afterward cannot retroactively
register a renderer. Use fiber-only reads when that integration is unavailable.

## Source metadata by React version

Development source metadata is version-dependent: React <=18 supplies
`_debugSource`; React 19 supplies `_debugStack`. Chippy filters dependency
frames, fetches the served module in the page realm, decodes its inline or
external source map, and republishes the authored file/line. It also corrects
`_debugSource` lines that a dev-server transform shifted before JSX
compilation, such as Vite's Fast Refresh header. `find-fibers`,
`describe-component`, and `explain-component` return the mapped position.
Absence of `_debugSource` alone is not production evidence.
