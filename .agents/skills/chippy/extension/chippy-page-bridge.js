/* eslint-disable */
// The page bridge is the transport/orchestration shell, not the owner of
// React-internals algorithms. It resolves page events and helper commands,
// delegates capability work to __AVALANCHE__.bridge, and publishes snapshots.
// Keeping that boundary thin is what lets the TypeScript bundle and the
// extension/import/Storybook integrations share behavior without drift.
(function installChippyPageBridge(global) {
  /** @type {ChippyPageRuntime} */
  const chippy = global.__CHIPPY = global.__CHIPPY || {};
  const BRIDGE_VERSION = '0.2.5';
  // Returned by every command that needs __AVALANCHE__.bridge when the Avalanche
  // runtime is absent. The helper reports it as an unavailable runtime rather
  // than an empty result, so callers never read `count: 0` as "nothing found".
  const BRIDGE_MODULE_MISSING = Object.freeze({
    ok: false,
    code: 'bridge-module-missing',
    error: 'bridge module not loaded',
  });
  // Read and removed by startup-handoff.js on the next document.
  const STARTUP_HANDOFF_KEY = '__chippyStartupHandoff';
  // The extension sets this flag just before it injects this script. When the
  // Storybook addon or an import claimed the frame in between, its bridge stays.
  const extensionInjected = /** @type {any} */ (global).__CHIPPY_EXTENSION_BRIDGE_PENDING__ === true;
  delete (/** @type {any} */ (global)).__CHIPPY_EXTENSION_BRIDGE_PENDING__;
  if (extensionInjected && isLiveForeignOwner(global.__CHIPPY_OWNER__)) {
    chippy.standDown = { at: Date.now(), owner: global.__CHIPPY_OWNER__.integration || null };
    return;
  }
  if (chippy.pageBridge) {
    // Always tear down and reinstall — version-equality skip caused stale code to win.
    try { chippy.pageBridge.destroy?.(); } catch (e) {}
  }
  const DEFAULTS = {
    helperBaseUrl: 'http://127.0.0.1:7823',
    // activated = false: bridge connects but does NOT auto-show probes.
    // User must explicitly call ensureProbes() or send 'ensure-probes' command.
    activated: false,
    // Marker context (declarative boundaries plus context-provider plugins) is
    // visible by default and can be toggled at runtime by the helper command.
    contextUiEnabled: true,
    reconnectDelayMs: 1500,
    publishDebounceMs: 180,
  };

  function normalizeBaseUrl(value) {
    return String(value || DEFAULTS.helperBaseUrl).replace(/\/+$/, '');
  }

  function deriveWsUrl(baseUrl) {
    // http → ws, https → wss. Respects whatever the user configured.
    return normalizeBaseUrl(baseUrl).replace(/^http/i, 'ws') + '/__chippy/ws';
  }

  function getIntegrationIdentity() {
    return config?.integration || global.__CHIPPY_OWNER__?.integration || null;
  }

  // Same-origin frames share sessionStorage, so each frame keys its id by its
  // position in the frame tree; the Storybook manager and its preview iframe
  // must not share one client id. The top frame keeps the original key.
  function frameKeySuffix() {
    const path = [];
    try {
      /** @type {Window} */
      let current = global;
      while (current !== current.parent && path.length < 16) {
        const siblings = current.parent.frames;
        let index = -1;
        for (let i = 0; i < siblings.length; i += 1) {
          if (siblings[i] === current) { index = i; break; }
        }
        path.unshift(index);
        current = current.parent;
      }
    } catch {
      return path.length ? ':frame' : '';
    }
    return path.length ? ':' + path.join('.') : '';
  }

  function getStoredClientId() {
    const key = '__chippyClientId' + frameKeySuffix();
    try {
      const existing = global.sessionStorage?.getItem(key);
      if (existing) return existing;
      const next = global.crypto?.randomUUID?.() || `chippy-${Date.now()}`;
      global.sessionStorage?.setItem(key, next);
      return next;
    } catch {
      return `chippy-${Date.now()}`;
    }
  }

  // The extension is the fallback integration. A live owner of another kind,
  // such as the Storybook addon in its manager window, outranks it.
  function isLiveForeignOwner(owner) {
    if (!owner || !owner.integration || owner.integration.kind === 'extension') return false;
    return !owner.staleAfterMs || Date.now() - (owner.heartbeatAt || 0) <= owner.staleAfterMs;
  }

  function isExtensionBridge() {
    return config?.integration?.kind === 'extension';
  }

  function getStoryId() {
    const params = new URLSearchParams(global.location.search || '');
    return params.get('id') || null;
  }

  // ─── Build mode detection ───────────────────────────────────────────────

  function detectBuildMode() {
    // Walk ALL elements with React fibers — cast a wider net than a single node.
    function getFiberKey(node) {
      return Object.getOwnPropertyNames(node).find((k) => k.startsWith('__reactFiber$'));
    }

    // Use body as root — head/meta/script nodes don't carry React fibers.
    const root = global.document.body || global.document.documentElement || global.document;
    const candidates = Array.from(root.querySelectorAll('*'));
    for (const el of candidates) {
      const key = getFiberKey(el);
      if (!key) continue;
      let fiber = el[key];
      let steps = 0;
      while (fiber && steps < 30) {
        // React <=18 exposes _debugSource; React 19 captures the JSX call site
        // in _debugStack instead. Both are development evidence.
        if (fiber._debugSource?.fileName || typeof fiber._debugStack?.stack === 'string') return 'dev';
        fiber = fiber.return;
        steps++;
      }
    }

    // No development source metadata found anywhere — check if we at least see named component functions.
    // That means production (names intact) vs fully stripped (unknown).
    for (const el of candidates) {
      const key = getFiberKey(el);
      if (!key) continue;
      let fiber = el[key];
      let steps = 0;
      while (fiber && steps < 30) {
        if (typeof fiber.type === 'function' && (fiber.type.name || fiber.type.displayName)) {
          return 'production';
        }
        fiber = fiber.return;
        steps++;
      }
    }

    return 'unknown';
  }

  // ─── Marker summaries ───────────────────────────────────────────────────

  function summarizeMarkerContext(id) {
    if (config.contextUiEnabled === false) return null;
    const fiber = chippy.layoutLab?.getMarkerProbe?.(id)?.probe?._bestFiber || null;
    const lab = global.__AVALANCHE__?.layoutLab;
    const describe = lab?.describeContext;
    if (!fiber || typeof describe !== 'function') return null;
    try {
      return describe(fiber) || null;
    } catch {
      return null;
    }
  }

  function summarizeMarkers() {
    const states = chippy.layoutLab?.getAllMarkerStates?.() || {};
    const activeIds = Object.entries(states)
      .filter(([, s]) => !s.docked)
      .map(([id]) => id);
    const summaries = activeIds.length > 0
      ? (chippy.resolveProbesCompact?.(...activeIds) || {})
      : {};
    const result = {};
    for (const id of ['1', '2']) {
      const context = summaries[id] ? summarizeMarkerContext(id) : null;
      result[id] = {
        position: states[id]?.position || null,
        docked: states[id]?.docked ?? true,
        intent: states[id]?.intent ?? null,
        comment: states[id]?.comment || '',
        annotationStatus: states[id]?.annotationStatus || null,
        resolved: summaries[id] || null,
        context,
      };
    }
    const commonInspection = global.__CHIPPY?.layoutLab?.getCommonParentInspection?.();
    if (commonInspection) {
      result['3'] = {
        position: null,
        docked: false,
        intent: null,
        comment: '',
        context: null,
        resolved: {
          confidence: commonInspection.component?.debugSource?.fileName || commonInspection.owners?.some((o) => o?.debugSource?.fileName) ? 'dev' : 'production',
          dom: {
            tag: commonInspection.dom?.tagName || null,
            text: (commonInspection.dom?.text || '').slice(0, 80),
            fiberType: commonInspection.fiber?.type || commonInspection.fiber?.elementType || null,
            source: commonInspection.fiber?.debugSource || null,
            parents: [],
            matchedStyles: [],
          },
          component: {
            name: commonInspection.component?.type || commonInspection.component?.elementType || null,
            key: commonInspection.component?.key ?? null,
            propNames: commonInspection.component?.memoizedPropsKeys?.filter((k) => k !== 'children') || [],
            props: {},
            hookCount: null,
            hookCountTruncated: false,
            hookCountMax: null,
            complexityNote: null,
            source: commonInspection.component?.debugSource || null,
            owners: (commonInspection.owners || []).map((o) => ({
              name: o?.type || o?.elementType || null,
              key: o?.key ?? null,
              source: o?.debugSource || null,
              propNames: o?.memoizedPropsKeys?.filter((k) => k !== 'children') || [],
              hookCount: null,
              hookCountTruncated: false,
              hookCountMax: null,
              complexityNote: null,
            })),
            componentStack: null,
            parents: (commonInspection.returns || []).map((o) => ({
              name: o?.type || o?.elementType || null,
              key: o?.key ?? null,
              source: o?.debugSource || null,
              propNames: o?.memoizedPropsKeys?.filter((k) => k !== 'children') || [],
              hookCount: null,
              hookCountTruncated: false,
              hookCountMax: null,
              complexityNote: null,
            })),
          },
          nearestTestId: commonInspection.nearestTestIdParent?.testId || null,
          note: 'Nearest common parent for probes 1, 2.',
        },
      };
    }
    return result;
  }

  function getCommonParentSourceFibers(lab) {
    const first = chippy.layoutLab?.getMarkerProbe?.('1')?.probe?._bestFiber || null;
    const second = chippy.layoutLab?.getMarkerProbe?.('2')?.probe?._bestFiber || null;
    if (!first || !second) return null;

    const firstElements = new Set();
    let current = first.return || null;
    let steps = 0;
    while (current && steps < 400) {
      if (current.stateNode?.nodeType === 1) firstElements.add(current.stateNode);
      current = current.return || null;
      steps += 1;
    }

    current = second.return || null;
    steps = 0;
    while (current && steps < 400) {
      const element = current.stateNode?.nodeType === 1 ? current.stateNode : null;
      if (element && firstElements.has(element)) {
        const exactFiber = typeof lab.getNearestFiber === 'function' ? lab.getNearestFiber(element) : current;
        const componentFiber = typeof lab.getNearestComponent === 'function'
          ? lab.getNearestComponent(element)
          : chippy.inspectReact?.getNearestCompositeFiber?.(exactFiber) || null;
        return { exactFiber, componentFiber };
      }
      current = current.return || null;
      steps += 1;
    }
    return null;
  }

  async function enrichOneMarkerSource(marker, exactFiber, componentFiber, lab) {
    if (!marker?.resolved || !componentFiber) return;
    const ownerFibers = typeof lab.getOwnerFibers === 'function' ? lab.getOwnerFibers(componentFiber).slice(0, 10) : [];
    const parentFibers = typeof lab.getReturnComponentFibers === 'function' ? lab.getReturnComponentFibers(componentFiber).slice(0, 20) : [];
    const [domSource, componentSource, ownerSources, parentSources] = await Promise.all([
      exactFiber ? lab.resolveFiberSource(exactFiber) : null,
      lab.resolveFiberSource(componentFiber),
      Promise.all(ownerFibers.map((fiber) => lab.resolveFiberSource(fiber))),
      Promise.all(parentFibers.map((fiber) => lab.resolveFiberSource(fiber))),
    ]);

    if (domSource && marker.resolved.dom) marker.resolved.dom.source = domSource;
    if (componentSource && marker.resolved.component) marker.resolved.component.source = componentSource;
    for (let index = 0; index < ownerSources.length; index++) {
      if (ownerSources[index] && marker.resolved.component?.owners?.[index]) {
        marker.resolved.component.owners[index].source = ownerSources[index];
      }
    }
    for (let index = 0; index < parentSources.length; index++) {
      if (parentSources[index] && marker.resolved.component?.parents?.[index]) {
        marker.resolved.component.parents[index].source = parentSources[index];
      }
    }
    if (domSource || componentSource || ownerSources.some(Boolean) || parentSources.some(Boolean)) {
      marker.resolved.confidence = 'dev';
      marker.resolved.note = null;
    }
    // Production builds: names and definitions recovered while resolving.
    const applyOrigin = getBridge()?.applyRecoveredOrigin;
    if (applyOrigin && marker.resolved.component) {
      applyOrigin(marker.resolved.component, componentFiber.type);
      getBridge()?.applyProductionBreadcrumbs?.(marker.resolved.component, componentFiber);
      ownerFibers.forEach((fiber, index) => applyOrigin(marker.resolved.component.owners?.[index], fiber.type));
      parentFibers.forEach((fiber, index) => applyOrigin(marker.resolved.component.parents?.[index], fiber.type));
    }
  }

  async function enrichMarkerSources(markers) {
    const lab = global.__AVALANCHE__?.layoutLab;
    if (typeof lab?.resolveFiberSource !== 'function') return markers;

    const jobs = ['1', '2'].map((id) => {
      const probe = chippy.layoutLab?.getMarkerProbe?.(id)?.probe || null;
      const componentFiber = probe?._bestFiber || null;
      const targetElement = probe?._targetEl || null;
      const exactFiber = targetElement && typeof lab.getNearestFiber === 'function'
        ? lab.getNearestFiber(targetElement)
        : null;
      return enrichOneMarkerSource(markers[id], exactFiber, componentFiber, lab);
    });

    const common = getCommonParentSourceFibers(lab);
    if (common) jobs.push(enrichOneMarkerSource(markers['3'], common.exactFiber, common.componentFiber, lab));
    await Promise.all(jobs);
    return markers;
  }

  function probesActive() {
    const states = chippy.layoutLab?.getAllMarkerStates?.() || {};
    // At least one probe must be placed (not docked) to count as active
    return Object.values(states).some((s) => !s.docked);
  }

  function probesInstalled() {
    const states = chippy.layoutLab?.getAllMarkerStates?.() || {};
    return ['1', '2'].every((id) => Boolean(states[id]));
  }

  function getPageState() {
    return {
      url: global.location.href,
      title: global.document.title,
      storyId: getStoryId(),
      readyState: global.document.readyState,
      frame: frameLink ? { ...frameLink.describe(), panelRemembered: framePanel?.remembered() || false } : null,
    };
  }

  // ─── Status overlay ─────────────────────────────────────────────────────

  function ensureStatus() {
    /** @type {HTMLElement | null} */
    let node = global.document.querySelector('[data-chippy-status]');
    if (!node) {
      node = global.document.createElement('div');
      node.setAttribute('data-chippy-status', 'true');
      node.style.cssText = [
        'position:fixed', 'top:16px', 'right:16px', 'max-width:320px',
        'padding:10px 12px', 'border-radius:12px',
        'background:rgba(15,23,42,0.94)', 'color:#e2e8f0',
        'font:12px/1.4 Inter,system-ui,sans-serif',
        'box-shadow:0 12px 28px rgba(0,0,0,0.28)',
        'z-index:2147483647', 'pointer-events:none', 'display:none',
      ].join(';');
      global.document.body.appendChild(node);
    }
    return node;
  }

  function showStatus(_message) {
    // Banner suppressed — connection state lives in chippy panel via setConnState().
    // Kept as no-op so existing call sites and command handlers don't break.
  }

  function hideStatus() {
    const node = global.document.querySelector('[data-chippy-status]');
    if (node) node.remove();
  }

  // Connection state is mirrored to chippy.connState and dispatched as event for layout-lab panel.
  function setConnState(state) {
    chippy.connState = state;
    try {
      global.dispatchEvent(new CustomEvent('chippy-conn-state', { detail: { state } }));
    } catch {}
  }

  // ─── State ──────────────────────────────────────────────────────────────

  // Config is stored in window.__CHIPPY.config by the extension or proxy bootstrap.
  function readExtensionConfig() {
    return chippy.config || {};
  }
  const extensionConfig = readExtensionConfig();
  // Child frames show no panel unless the agent chose them; see frame-link.js.
  const framePanel = chippy.createFramePanelPreference?.() || null;
  function gateActivation(requested, current) {
    return framePanel ? framePanel.gate(requested, current) : Boolean(requested);
  }

  /** @type {Record<string, any>} */
  let config = {
    ...DEFAULTS,
    ...extensionConfig,
    helperBaseUrl: normalizeBaseUrl(
      extensionConfig.helperBaseUrl || DEFAULTS.helperBaseUrl,
    ),
    activated: gateActivation(extensionConfig.activated ?? DEFAULTS.activated, false),
  };
  chippy.config = { ...config };

  let socket = null;
  // WebSocket state is disposable transport state. Probes and their marker
  // coordinates belong to the page integration and are re-published after a
  // reconnect; the helper must never become the source of truth for them.
  let reconnectTimer = null;
  let locationInterval = null;
  let heartbeatInterval = null;
  let lastPointerActivityAt = 0;
  let lastFocusActivityAt = 0;
  let lastVisibilityState = global.document.visibilityState || 'unknown';
  let destroyed = false;
  let onLayoutLabUpdate = null;
  let onWindowMessage = null;
  let onExtCommand = null;
  let onOwnerClaimed = null;
  let publishTimer = null;
  let snapshotSequence = 0;
  let lastLocationHref = global.location.href;
  const clientId = getStoredClientId();
  // Links this client to the Chippy client in its parent frame, when there is
  // one; the helper confirms a link only when both frames report it.
  const frameLink = chippy.createFrameLink?.({
    getClientId: () => clientId,
    onChange: () => { if (!destroyed) sendHello('frame-link'); },
  }) || null;
  // Build mode is detected lazily — React fibers are not available at injection
  // time if the script runs before the first render. We resolve it on first
  // snapshot and cache the result.
  let buildMode = 'unknown';

  function resolveBuildMode() {
    if (buildMode !== 'unknown') return buildMode;
    buildMode = detectBuildMode();
    return buildMode;
  }

  // ─── Messaging ──────────────────────────────────────────────────────────

  // A helper that announces `rawResults` takes a large Avalanche result as a
  // header line and the result JSON, without parsing and re-serializing it
  // (scripts/raw-result.js). Smaller results stay ordinary messages.
  const RAW_RESULT_MIN_CHARS = 256 * 1024;
  let helperAcceptsRawResults = false;

  function sendRawResult(message) {
    if (!helperAcceptsRawResults || !message || message.type !== 'eval-avalanche-result' || !message.requestId) return false;
    let resultText;
    try {
      resultText = JSON.stringify(message.result);
    } catch (error) {
      return false;
    }
    if (typeof resultText !== 'string' || resultText.length < RAW_RESULT_MIN_CHARS) return false;
    socket.send(JSON.stringify({
      type: message.type,
      clientId: message.clientId,
      requestId: message.requestId,
      rawResult: true,
    }) + '\n' + resultText);
    return true;
  }

  // ─── Own-work spans ──────────────────────────────────────────────────────
  // Chrome leaves extension scripts out of long animation frame attribution,
  // and a page that wraps WebSocket listeners gets Chippy's handler attributed
  // to its own wrapper, so Avalanche cannot tell a frame Chippy caused from
  // the page's own. Each command is timed from receipt until its result is
  // sent (it may wait), and each synchronous stretch of Chippy's code is
  // marked busy: the handler, a result read, serialization, a snapshot. The
  // perf summary leaves frames inside those spans out of the page's metrics.
  const pendingCommandStarts = new Map();

  function noteOwnWork(start, label, busy) {
    try { getBridge()?.noteOwnWork?.(start, performance.now(), label, busy ? { busy: true } : undefined); } catch (e) {}
  }

  function busyWork(label, work) {
    const at = performance.now();
    try {
      return work();
    } finally {
      noteOwnWork(at, label, true);
    }
  }

  function noteResultSent(message) {
    const requestId = message && message.requestId;
    if (!requestId || !pendingCommandStarts.has(requestId)) return;
    const started = pendingCommandStarts.get(requestId);
    pendingCommandStarts.delete(requestId);
    noteOwnWork(started.at, started.type);
  }

  function runTimedCommand(command, receivedAt) {
    const at = typeof receivedAt === 'number' ? receivedAt : performance.now();
    const type = String(command?.type || '');
    const requestId = command && command.requestId;
    if (requestId) {
      pendingCommandStarts.set(requestId, { at, type });
      // A command that never answers must not keep its start forever.
      if (pendingCommandStarts.size > 50) pendingCommandStarts.delete(pendingCommandStarts.keys().next().value);
    }
    try {
      handleCommand(command);
    } finally {
      noteOwnWork(at, type, true);
    }
  }

  function send(message) {
    // Serializing a large result is Chippy's work too: time it, and end the
    // command's span only once the result has left.
    if (!message || !message.requestId) return sendNow(message);
    try {
      return busyWork('result', () => sendNow(message));
    } finally {
      noteResultSent(message);
    }
  }

  function sendNow(message) {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    if (sendRawResult(message)) return true;
    let text;
    try {
      text = JSON.stringify(message);
    } catch (error) {
      // A result that cannot be serialized (for example a circular page value)
      // must still answer its request; otherwise the helper waits and times out.
      if (!message || !message.requestId) return false;
      text = JSON.stringify({
        type: message.type,
        clientId: message.clientId,
        requestId: message.requestId,
        result: {
          ok: false,
          error: 'Chippy could not serialize the result: ' + ((error && error.message) || String(error)).slice(0, 300),
        },
      });
    }
    socket.send(text);
    return true;
  }

  function sendActivity(reason, detail) {
    return send({
      type: 'activity',
      clientId,
      bridgeVersion: BRIDGE_VERSION,
      buildMode: resolveBuildMode(),
      page: getPageState(),
      integration: getIntegrationIdentity(),
      activated: config.activated,
      probesActive: probesActive(),
      activity: {
        reason,
        detail: detail || null,
        at: new Date().toISOString(),
      },
    });
  }

  function publishSnapshot(reason) {
    const startedAt = performance.now();
    try {
      return publishSnapshotNow(reason);
    } finally {
      noteOwnWork(startedAt, 'snapshot', true);
    }
  }

  function publishSnapshotNow(reason) {
    const sequence = ++snapshotSequence;
    const mode = resolveBuildMode();
    const markers = summarizeMarkers();
    const payload = {
      type: 'snapshot',
      clientId,
      bridgeVersion: BRIDGE_VERSION,
      buildMode: mode,
      page: getPageState(),
      integration: getIntegrationIdentity(),
      activated: config.activated,
      probesActive: probesActive(),
      reason,
      snapshot: {
        page: getPageState(),
        integration: getIntegrationIdentity(),
        buildMode: mode,
        activated: config.activated,
        probesActive: probesActive(),
        markers,
      },
    };
    const beforeResolution = JSON.stringify(markers);
    const sent = send(payload);
    if (!sent) return false;

    // React 19 locations require fetching the served module and decoding its
    // source map. Publish the immediate stack-frame position first, then replace
    // it with the original source position once the shared resolver finishes.
    Promise.resolve(enrichMarkerSources(markers)).then((resolvedMarkers) => {
      if (sequence !== snapshotSequence) return;
      if (JSON.stringify(resolvedMarkers) === beforeResolution) return;
      send({
        ...payload,
        reason: reason + '-source-resolved',
        snapshot: { ...payload.snapshot, markers: resolvedMarkers },
      });
    }).catch(() => {});

    return sent;
  }

  function setProbeAnnotation(probeId, patch) {
    return chippy.layoutLab?.setMarkerAnnotation?.(String(probeId), patch || {}) || null;
  }

  // Snapshot publication is debounced because marker placement, activation,
  // and probe resolution can change in the same browser task. Consumers need
  // the settled state, not a sequence of transient intermediate snapshots.
  function scheduleSnapshot(reason) {
    global.clearTimeout(publishTimer);
    publishTimer = global.setTimeout(() => publishSnapshot(reason), config.publishDebounceMs);
  }

  function sendHello(reason) {
    send({
      type: 'hello',
      reason,
      clientId,
      bridgeVersion: BRIDGE_VERSION,
      buildMode: resolveBuildMode(),
      page: getPageState(),
      integration: getIntegrationIdentity(),
      activated: config.activated,
      probesActive: probesActive(),
      userAgent: global.navigator.userAgent,
    });
  }

  // ─── Probe control ───────────────────────────────────────────────────────

  function activate() {
    config.activated = true;
    if (!probesInstalled()) chippy.layoutLab?.exposeDefaultMarkers?.();
    else chippy.layoutLab?.updatePanel?.();
    hideStatus();
    // Defer build-mode detection until after first render settles
    global.setTimeout(() => {
      buildMode = detectBuildMode();
      scheduleSnapshot('activate');
    }, 300);
  }

  function deactivate() {
    config.activated = false;
    chippy.layoutLab?.clearAll?.();
    scheduleSnapshot('deactivate');
  }

  function ensureProbes() {
    if (!config.activated) activate();
    else if (!probesInstalled()) chippy.layoutLab?.exposeDefaultMarkers?.();
    else chippy.layoutLab?.updatePanel?.();
    scheduleSnapshot('ensure-probes');
  }

  function clearProbes() {
    chippy.layoutLab?.clearAll?.();
    scheduleSnapshot('clear-probes');
  }

  function setContextUiEnabled(enabled, reason) {
    applyConfig({ contextUiEnabled: Boolean(enabled) });
    chippy.layoutLab?.updatePanel?.();
    scheduleSnapshot(reason);
  }

  // ─── Avalanche bridge (upstream-native) ──────────────────────────────────
  //
  // Reads the Avalanche IIFE published as globalThis.__AVALANCHE__. The page
  // bridge exposes lifecycle, status, export, metrics, help, and debug-hook
  // conveniences while request commands are translated to the bundled API.

  function getAvalancheApi() {
    const root = global.__AVALANCHE__ || null;
    if (!root) return null;
    if (typeof root.status === 'function' || typeof root.report === 'function' || typeof root.install === 'function') return root;
    const d = root.default || null;
    if (d && (typeof d.status === 'function' || typeof d.report === 'function' || typeof d.install === 'function')) return d;
    return root;
  } 

  function getAvalancheModule() {
    return global.__AVALANCHE__ || null;
  }

  // Upstream commitStats tuple index → field name.
  // Source: src/avalanche/detector.tsx ~line 952 (commitStats[N] = [...])
  // ─── Avalanche command surface — delegated to __AVALANCHE__.bridge ────────
  // Implementation lives in src/chippy-bridge/avalanche-commands.ts and is
  // bundled into __AVALANCHE__.bridge. The bridge supplies the live api/mod
  // refs at call time; the bundle owns all action handling, getReport,
  // tupleToStats, and the UPSTREAM_COMMIT_STAT_KEYS constant.
  function readAvalancheStatus() {
    const b = getBridge();
    return b
      ? b.readAvalancheStatus(getAvalancheApi(), getAvalancheModule())
      : { ok: false, available: false, ...BRIDGE_MODULE_MISSING };
  }

  function evalAvalanche(command) {
    const b = getBridge();
    if (!b) {
      const action = String(command?.action || 'status');
      return { ok: false, available: false, action, ...BRIDGE_MODULE_MISSING };
    }
    return b.evalAvalanche(command, getAvalancheApi(), getAvalancheModule());
  }

  // An armed reload must install Avalanche before the next document's React
  // commits. The arm config travels in sessionStorage, which the next
  // document's startup script reads synchronously; the extension registers that
  // script for one navigation. Without the extension the wait times out and the
  // page reloads anyway. Returns how early startup was prepared, for the ack.
  function prepareReload(avalanche) {
    if (!avalanche || !avalanche.autoStart) return Promise.resolve('not-armed');
    try {
      const startup = /** @type {any} */ (global).__CHIPPY_STARTUP_CONFIG || {};
      global.sessionStorage.setItem(STARTUP_HANDOFF_KEY, JSON.stringify({
        at: Date.now(),
        helperBaseUrl: config.helperBaseUrl,
        plugins: Array.isArray(startup.plugins) ? startup.plugins : undefined,
        packs: Array.isArray(startup.packs) ? startup.packs : undefined,
        avalanche: avalanche,
      }));
    } catch (e) {
      return Promise.resolve('storage-unavailable');
    }
    return new Promise(function(done) {
      let settled = false;
      function finish(state) {
        if (settled) return;
        settled = true;
        global.document.removeEventListener('chippy-armed-reload-ready', onReady);
        done(state);
      }
      function onReady(event) {
        let detail = {};
        try { detail = JSON.parse(String(event.detail || '{}')); } catch (e) {}
        finish(detail.ok ? 'registered' : 'handoff-only');
      }
      global.document.addEventListener('chippy-armed-reload-ready', onReady);
      setTimeout(function() { finish('handoff-only'); }, 500);
      global.document.dispatchEvent(new CustomEvent('chippy-armed-reload-prepare'));
    });
  }

  function handleCommand(command) {
    switch (command?.type) {
      case 'activate':
        framePanel?.remember(true);
        activate();
        break;
      case 'deactivate':
        framePanel?.remember(false);
        deactivate();
        break;
      case 'ensure-probes':
        ensureProbes();
        break;
      case 'clear-probes':
        clearProbes();
        break;
      case 'request-snapshot':
        publishSnapshot('request-snapshot');
        break;
      case 'clear-probe-annotation': {
        const cleared = chippy.layoutLab?.clearMarkerAnnotation?.(String(command.markerId), command.expected || null);
        sendActivity('probe-annotation-cleared', {
          markerId: command.markerId ?? null,
          ok: !!cleared?.ok,
          reason: cleared?.reason || (cleared ? null : 'layout-lab-unavailable'),
        });
        break;
      }
      case 'show-status':
        showStatus(command.text || 'Chippy is connected.');
        break;
      case 'hide-status':
        hideStatus();
        break;
      case 'set-context-ui':
        setContextUiEnabled(command.enabled !== false, 'set-context-ui');
        break;
      case 'reload':
        prepareReload(command.avalanche).then(function(earlyStartup) {
          try { send({ type: 'reload-ack', clientId, requestId: command.requestId || null, earlyStartup: earlyStartup }); } catch (e) {}
          setTimeout(function() { try { window.location.reload(); } catch (e) {} }, 50);
        });
        break;
      case 'storybook-force-remount': {
        // The Storybook addon owns the host API. The bridge only relays the
        // request so a Storybook SUT remount does not navigate its preview.
        // The arm, when present, lets the addon install Avalanche before the
        // remount commits.
        const remountEvent = new CustomEvent('chippy-storybook-force-remount', {
          cancelable: true,
          detail: { requestId: command.requestId || null, avalanche: command.avalanche || null },
        });
        global.dispatchEvent(remountEvent);
        try {
          send({
            type: 'reload-ack',
            clientId,
            requestId: command.requestId || null,
            action: 'storybook-force-remount',
            ok: remountEvent.defaultPrevented,
            error: remountEvent.defaultPrevented ? undefined : 'The Storybook preview did not remount: no rendered story matched the current selection',
          });
        } catch (e) {}
        break;
      }
      case 'eval-computed-style': {
        const requestId = command.requestId || null;
        const result = chippy.getComputedStyleAt
          ? chippy.getComputedStyleAt({ probeId: command.probeId, parentLevel: command.parentLevel || 0, selector: command.selector || undefined })
          : { error: 'getComputedStyleAt not available' };
        send({ type: 'computed-style-result', clientId, requestId, result });
        break;
      }
      case 'eval-probe-dom': {
        const requestId = command.requestId || null;
        const result = evalProbeDom(command.probeId, command.parentLevel || 0);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-probe-props': {
        const requestId = command.requestId || null;
        const result = evalProbeProps(command.probeId, command.ownerIndex);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-probe-owners': {
        const requestId = command.requestId || null;
        Promise.resolve(evalProbeOwners(command.probeId))
          .then((result) => send({ type: 'eval-probe-result', clientId, requestId, result }))
          .catch((e) => send({ type: 'eval-probe-result', clientId, requestId, result: { ok: false, error: e?.message || String(e) } }));
        break;
      }
      case 'eval-probe-parents': {
        const requestId = command.requestId || null;
        const result = evalProbeParents(command.probeId, command.max);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-probe-boundaries': {
        const requestId = command.requestId || null;
        const result = evalProbeBoundaries(command.probeId, command.max);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-probe-hooks': {
        const requestId = command.requestId || null;
        const result = evalProbeHooks(command.probeId);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-probe-hooks-summary': {
        const requestId = command.requestId || null;
        const result = evalProbeHooksSummary(command.probeId);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'find-fibers': {
        const requestId = command.requestId || null;
        Promise.resolve(evalFindFibers(command.filters || {}))
          .then((result) => send({ type: 'eval-probe-result', clientId, requestId, result }))
          .catch((e) => send({ type: 'eval-probe-result', clientId, requestId, result: { ok: false, count: 0, items: [], error: e?.message || String(e) } }));
        break;
      }
      case 'capture-fiber-state': {
        const requestId = command.requestId || null;
        const result = evalCaptureFiberState(command.options || {});
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'compare-fiber-states': {
        const requestId = command.requestId || null;
        const result = evalCompareFiberStates(command.before, command.after, command.options || {});
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'page-boundaries': {
        const requestId = command.requestId || null;
        const result = evalPageBoundaries(command.max);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-hooks': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberHooks(command.fiberId);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-hooks-summary': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberHooksSummary(command.fiberId);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-props': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberProps(command.fiberId);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-owners': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberOwners(command.fiberId);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-parents': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberParents(command.fiberId, command.max);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-boundaries': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberBoundaries(command.fiberId, command.max);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'inspect-fiber-structure': {
        const requestId = command.requestId || null;
        const result = evalInspectFiberStructure(command.fiberId, command.hookIndex, command.windowSize);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'describe-component': {
        const requestId = command.requestId || null;
        Promise.resolve(evalDescribeComponent(command.fiberId, command.name))
          .then((result) => send({ type: 'eval-probe-result', clientId, requestId, result }))
          .catch((error) => send({
            type: 'eval-probe-result',
            clientId,
            requestId,
            result: { ok: false, error: error?.message || String(error), stack: error?.stack },
          }));
        break;
      }
      case 'explain-component': {
        const requestId = command.requestId || null;
        Promise.resolve(evalExplainComponent(command.probeId, command.fiberId, command.name))
          .then((result) => send({ type: 'eval-probe-result', clientId, requestId, result }))
          .catch((error) => send({
            type: 'eval-probe-result',
            clientId,
            requestId,
            result: { ok: false, error: error?.message || String(error), stack: error?.stack },
          }));
        break;
      }
      case 'page-click': {
        const requestId = command.requestId || null;
        const result = evalPageClick(command.target || {});
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'fiber-invoke': {
        const requestId = command.requestId || null;
        Promise.resolve(evalFiberInvoke(command.fiberId, command.propName, command.args))
          .then((result) => {
            send({ type: 'eval-probe-result', clientId, requestId, result });
          })
          .catch((error) => {
            send({
              type: 'eval-probe-result',
              clientId,
              requestId,
              result: {
                ok: false,
                error: error && error.message ? error.message : String(error),
                stack: error && error.stack ? error.stack : undefined,
              },
            });
          });
        break;
      }
      case 'fiber-prop-contract': {
        const requestId = command.requestId || null;
        const result = evalFiberPropContract(command.fiberId, command.propName);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'fiber-schedule-update': {
        const requestId = command.requestId || null;
        const result = evalFiberScheduleUpdate(command.fiberId, command.ownerIndex);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-prop-value': {
        const requestId = command.requestId || null;
        const result = evalPropValue(command.probeId, command.prop, command.ownerIndex);
        send({ type: 'eval-probe-result', clientId, requestId, result });
        break;
      }
      case 'eval-avalanche': {
        const requestId = command.requestId || null;
        // Production builds: recover authored names for the components this
        // result names, so its source ids are readable.
        const b = getBridge();
        const named = resolveBuildMode() !== 'dev' && b?.evalAvalancheWithNames
          ? b.evalAvalancheWithNames(command, getAvalancheApi(), getAvalancheModule())
          : null;
        Promise.resolve(named).catch(() => null).then((result) => {
          // The read runs here, after the handler returned: mark it busy.
          busyWork('eval-avalanche', () => send({ type: 'eval-avalanche-result', clientId, requestId, result: result || evalAvalanche(command) }));
          // The panel shows whether Avalanche is installed.
          if (['install', 'uninstall', 'reset', 'clear'].includes(String(command.action))) notifyRecording();
        });
        break;
      }
      case 'eval-script': {
        const requestId = command.requestId || null;
        // async — must be handled with a promise. send result when ready.
        evalScript(command).then((result) => {
          send({ type: 'eval-script-result', clientId, requestId, result });
        });
        break;
      }
      default:
        break;
    }
  }

  // ─── Generic in-page script execution ────────────────────────────────────
  // Snippet receives ctx = { args, helpers, log[] }. Must return a JSON-serializable value.
  // Helpers walk React fibers from all roots discovered via DevTools renderer interface.

  // Delegated to avalanche.iife.js — see src/chippy-bridge/script-kit/run-script.ts.
  // The fallback below is the pre-toolkit runner, kept for a bundle that
  // predates runChippyScript; it has no ctx.chippy, limits, or gates.
  async function evalScript(command) {
    const b = getBridge();
    if (b && typeof b.runChippyScript === 'function') {
      return b.runChippyScript(command, {
        buildHelpers: buildScriptHelpers,
        rememberFiber,
        getRememberedFiber,
        evalFiberHooks,
        replayComponentHooks,
        scriptResultJson,
      });
    }
    const startedAt = Date.now();
    const source = String(command.source || '');
    const args = command.args && typeof command.args === 'object' ? command.args : {};
    const timeoutMs = Math.min(30000, Math.max(50, Number(command.timeoutMs) || 5000));
    if (!source.trim()) return { ok: false, error: 'empty script source' };
    const log = [];
    const helpers = buildScriptHelpers(log);
    const ctx = { args, helpers, log };
    try {
      // Wrap as async IIFE; allow `return` and `await`. Indirect Function() to keep page-scope, not extension scope.
      const factory = new Function(
        'ctx',
        '"use strict"; return (async function chippyScript(ctx){\n' + source + '\n}).call(globalThis, ctx);',
      );
      const resultPromise = Promise.resolve(factory(ctx));
      const timeout = new Promise((_, reject) => global.setTimeout(() => reject(new Error('script timeout after ' + timeoutMs + 'ms')), timeoutMs));
      const value = await Promise.race([resultPromise, timeout]);
      const safe = scriptResultJson(value);
      return { ok: true, durationMs: Date.now() - startedAt, log, result: safe };
    } catch (e) {
      return { ok: false, durationMs: Date.now() - startedAt, log, error: String(e?.stack || e?.message || e) };
    }
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/script-result.ts.
  // Snippet results nest deeper than probe values, so they use a node budget
  // instead of safeJson's six-level cut.
  function scriptResultJson(value) {
    const b = getBridge();
    if (b && typeof b.scriptResultJson === 'function') return b.scriptResultJson(value);
    return safeJson(value, 16);
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-introspect.ts
  function safeJson(value, depth, seen) {
    const b = getBridge();
    if (b) return b.safeJson(value, depth, seen);
    // Minimal fallback: pass primitives through, stringify the rest.
    if (value == null) return value;
    const t = typeof value;
    if (t === 'string' || t === 'number' || t === 'boolean') return value;
    return String(value);
  }

  const fiberRegistry = new Map();
  let fiberRegistrySeq = 1;

  function rememberFiber(fiber) {
    const id = 'fiber:' + (fiberRegistrySeq++);
    fiberRegistry.set(id, fiber);
    return id;
  }

  function normalizeRememberedFiberId(id) {
    const raw = String(id || '').trim();
    if (!raw) return '';
    return /^\d+$/.test(raw) ? `fiber:${raw}` : raw;
  }

  function getRememberedFiber(id) {
    const key = normalizeRememberedFiberId(id);
    return key ? (fiberRegistry.get(key) || null) : null;
  }

  function buildScriptHelpers(log) {
    function devtoolsHook() { return global.__REACT_DEVTOOLS_GLOBAL_HOOK__ || null; }
    // Delegated to avalanche.iife.js — see src/chippy-bridge/component-origin.ts
    const readComponentName = getBridge()?.readComponentName || null;
    function getDisplayName(fiber) {
      const t = fiber?.type;
      if (!t) return null;
      if (readComponentName) return readComponentName(t);
      return t.displayName || t.name || (typeof t === 'string' ? t : null);
    }
    // Return the live HostRoot fiber of every React root. A FiberRoot (from
    // `getFiberRoots`) exposes it as `.current`; a HostRoot fiber reached from a
    // DOM container or by climbing `.return` may be the stale alternate, so it
    // is re-resolved through its FiberRoot (`stateNode.current`).
    function getRootFibers() {
      const hook = devtoolsHook();
      const out = [];
      const seen = new Set();
      function add(candidate) {
        if (!candidate || typeof candidate !== 'object') return;
        const fiberRoot = candidate.current ? candidate
          : (candidate.tag === 3 && candidate.stateNode && candidate.stateNode.current ? candidate.stateNode : null);
        const live = fiberRoot ? fiberRoot.current : candidate;
        const key = fiberRoot || live;
        if (!live || seen.has(key)) return;
        seen.add(key);
        out.push(live);
      }
      if (hook?.renderers && typeof hook.getFiberRoots === 'function') {
        for (const [rendererId] of hook.renderers) {
          try {
            const roots = hook.getFiberRoots(rendererId);
            if (roots && typeof roots.forEach === 'function') roots.forEach(add);
          } catch (_) {}
        }
      }
      // Fallback for hooks without getFiberRoots: walk root containers in the document.
      const containers = document.querySelectorAll('[id], body div, body main');
      containers.forEach((el) => {
        const key = Object.keys(el).find((k) => k.startsWith('__reactContainer$') || k.startsWith('__reactFiber$'));
        if (!key) return;
        let fiber = el[key];
        while (fiber && fiber.return) fiber = fiber.return;
        add(fiber);
      });
      return out;
    }
    function walkAll(visit, options) {
      const limit = options?.limit ?? 200000;
      let count = 0;
      const roots = getRootFibers();
      for (const root of roots) {
        const stack = [root];
        while (stack.length) {
          const f = stack.pop();
          if (!f) continue;
          if (count++ > limit) { log.push('walkAll: hit limit ' + limit); return; }
          try { visit(f); } catch (e) { log.push('visit error: ' + (e?.message || e)); }
          if (f.child) stack.push(f.child);
          if (f.sibling) stack.push(f.sibling);
        }
      }
    }
    function findFibers(predicate, options) {
      const out = [];
      const max = options?.max ?? 5000;
      walkAll((f) => { if (out.length < max && predicate(f)) out.push(f); }, options);
      return out;
    }
    function fiberInfo(f) {
      const dom = f?.stateNode && f.stateNode.nodeType === 1 ? f.stateNode : null;
      return {
        name: getDisplayName(f),
        tag: typeof f?.tag === 'number' ? f.tag : null,
        elementType: typeof f?.elementType === 'object' ? null : (f?.elementType?.displayName || f?.elementType?.name || null),
        source: getFiberSource(f),
        owner: f?._debugOwner ? (getDisplayName(f._debugOwner) || null) : null,
        domTag: dom?.tagName?.toLowerCase() || null,
        domText: dom?.textContent ? String(dom.textContent).trim().slice(0, 120) : null,
        domTestId: dom?.getAttribute?.('data-testid') || null,
      };
    }
    function ancestorFibers(fiber, max = 30) {
      const out = [];
      let cur = fiber?.return || null;
      while (cur && out.length < max) { out.push(fiber.return ? fiberInfo(cur) : null); cur = cur.return; }
      return out.filter(Boolean);
    }
    return { getDisplayName, getRootFibers, walkAll, findFibers, fiberInfo, ancestorFibers, devtoolsHook };
  }

  // ─── DOM node inspection ──────────────────────────────────────────────────

  function getProbeData(probeId) {
    const probeData = chippy.layoutLab?.getMarkerProbe?.(String(probeId));
    if (!probeData?.probe) return { error: 'No probe data for ' + probeId };
    return probeData;
  }

  function getProbeElement(probeId) {
    const probeData = getProbeData(probeId);
    if (probeData?.error) return probeData;
    const element = probeData.probe?._targetEl || null;
    if (!element) return { error: 'No target element for probe ' + probeId + ' (probe not placed on an element)' };
    return { probeData, element };
  }

  function getProbeFiber(probeId) {
    const probeData = getProbeData(probeId);
    if (probeData?.error) return probeData;
    const fiber = probeData.probe?._bestFiber || null;
    if (!fiber) return { error: 'No fiber for probe ' + probeId };
    return { probeData, fiber };
  }

  function getFiberDomNode(fiber) {
    if (!fiber) return null;
    let current = fiber;
    while (current) {
      const node = current.stateNode;
      if (node && node.nodeType === 1) return node;
      current = current.child || null;
    }
    return null;
  }

  function normalizeTargetText(value) {
    if (typeof value !== 'string') return null;
    const normalized = value.replace(/\s+/g, ' ').trim();
    return normalized || null;
  }

  function describeClickedElement(element) {
    if (!element || element.nodeType !== 1) return null;
    return {
      tag: String(element.tagName || '').toLowerCase() || null,
      testId: element.getAttribute?.('data-testid') || null,
      text: normalizeTargetText(element.textContent || ''),
    };
  }

  /** @param {{ selector?: string, probeId?: string, fiberId?: string, [key: string]: any }} [target] */
  function resolvePageClickTarget(target = {}) {
    if (target == null || typeof target !== 'object') {
      return { ok: false, error: 'target object is required' };
    }
    if (target.selector != null) {
      const selector = String(target.selector || '').trim();
      if (!selector) return { ok: false, error: 'selector is required' };
      let elements;
      try {
        elements = Array.from(global.document.querySelectorAll(selector));
      } catch (e) {
        return { ok: false, error: `invalid selector: ${e.message}` };
      }
      if (elements.length === 0) return { ok: false, error: `selector matched no elements: ${selector}` };
      if (elements.length > 1) {
        return { ok: false, error: `selector matched ${elements.length} elements; refine the selector to one target`, matched: elements.length };
      }
      return { ok: true, mode: 'selector', selector, element: elements[0] };
    }
    if (target.probeId != null) {
      const probeId = String(target.probeId || '').trim();
      if (!probeId) return { ok: false, error: 'probeId is required' };
      const resolved = getProbeElement(probeId);
      if (resolved?.error) return { ok: false, error: resolved.error };
      return { ok: true, mode: 'probe', probeId, element: resolved.element };
    }
    if (target.fiberId != null) {
      const fiberId = normalizeRememberedFiberId(target.fiberId);
      if (!fiberId) return { ok: false, error: 'fiberId is required' };
      const fiber = getRememberedFiber(fiberId);
      if (!fiber) return { ok: false, error: `fiber ${fiberId} not found` };
      const element = getFiberDomNode(fiber);
      if (!element) return { ok: false, error: `fiber ${fiberId} has no DOM node` };
      return { ok: true, mode: 'fiber', fiberId, element };
    }
    return { ok: false, error: 'one of selector, probeId, or fiberId is required' };
  }

  function evalPageClick(target) {
    const resolved = resolvePageClickTarget(target);
    if (!resolved.ok) return resolved;
    const element = resolved.element;
    if (!element || typeof element.click !== 'function') {
      return { ok: false, error: 'target element is not clickable', target: describeClickedElement(element) };
    }
    element.click();
    return {
      ok: true,
      mode: resolved.mode,
      target: describeClickedElement(element),
      selector: resolved.selector || null,
      probeId: resolved.probeId || null,
      fiberId: resolved.fiberId ?? null,
    };
  }

  function readFiberProp(fiberId, propName) {
    const rememberedFiberId = normalizeRememberedFiberId(fiberId);
    if (!rememberedFiberId) return { ok: false, error: 'fiberId is required' };
    const name = String(propName || '').trim();
    if (!name) return { ok: false, error: 'propName is required' };
    const fiber = getRememberedFiber(rememberedFiberId);
    if (!fiber) return { ok: false, error: `fiber ${rememberedFiberId} not found`, fiberId: rememberedFiberId };
    const props = fiber.memoizedProps;
    if (!props || typeof props !== 'object') {
      return { ok: false, error: `fiber ${rememberedFiberId} has no props`, fiberId: rememberedFiberId, fiber };
    }
    if (!(name in props)) {
      return { ok: false, error: `prop ${name} not found on fiber ${rememberedFiberId}`, fiberId: rememberedFiberId, fiber, props };
    }
    return { ok: true, fiberId: rememberedFiberId, fiber, props, propName: name, value: props[name] };
  }

  function getFiberDisplayName(fiber) {
    if (!fiber) return 'Unknown';
    if (typeof fiber.type === 'string') return fiber.type;
    const recovered = getBridge()?.readComponentName?.(fiber.type);
    if (recovered) return recovered;
    if (fiber.type && (fiber.type.displayName || fiber.type.name)) return fiber.type.displayName || fiber.type.name;
    if (typeof fiber.elementType === 'string') return fiber.elementType;
    if (fiber.elementType && (fiber.elementType.displayName || fiber.elementType.name)) return fiber.elementType.displayName || fiber.elementType.name;
    return 'Unknown';
  }

  function functionSourcePreview(fn, max = 800) {
    try {
      const source = Function.prototype.toString.call(fn);
      return source.length > max ? source.slice(0, max) + '…' : source;
    } catch (e) {
      return null;
    }
  }

  function getFiberSource(fiber) {
    const b = getBridge();
    if (b?.describeFiberSource) return b.describeFiberSource(fiber);
    const source = fiber?._debugSource || fiber?.type?._debugSource || null;
    if (!source) return null;
    return {
      fileName: source.fileName || null,
      lineNumber: source.lineNumber || null,
      columnNumber: source.columnNumber || null,
    };
  }

  function summarizeFunctionContract(value) {
    if (typeof value !== 'function') {
      return { propType: typeof value, isFunction: false, fnLength: null, fnName: null, fnSourcePreview: null };
    }
    return {
      propType: 'function',
      isFunction: true,
      fnLength: Number.isFinite(value.length) ? value.length : null,
      fnName: value.name || null,
      fnSourcePreview: functionSourcePreview(value),
    };
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-invoke.ts
  function evalFiberPropContract(fiberId, propName) {
    const b = getBridge();
    if (!b || !b.evalFiberPropContract) return { ok: false, ...BRIDGE_MODULE_MISSING };
    return b.evalFiberPropContract(fiberId, propName, {
      normalizeRememberedFiberId,
      getRememberedFiber,
    });
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-invoke.ts
  // Returns a Promise. The handler routes async responses through `send` once resolved.
  function evalFiberInvoke(fiberId, propName, args) {
    const b = getBridge();
    if (!b || !b.evalFiberInvoke) return Promise.resolve({ ok: false, ...BRIDGE_MODULE_MISSING });
    return Promise.resolve(b.evalFiberInvoke(fiberId, propName, args, {
      normalizeRememberedFiberId,
      getRememberedFiber,
      safeSerialize,
    }));
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-schedule-update.ts
  // Forces one re-render on a fiber via the DevTools renderer's scheduleUpdate.
  function evalFiberScheduleUpdate(fiberId, ownerIndex) {
    const b = getBridge();
    if (!b || !b.evalFiberScheduleUpdate) {
      return { ok: false, reason: 'no-scheduleUpdate', ...BRIDGE_MODULE_MISSING };
    }
    return b.evalFiberScheduleUpdate(fiberId, ownerIndex, {
      normalizeRememberedFiberId,
      getRememberedFiber,
    });
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/eval-helpers.ts
  function evalElementDom(element, parentLevel) {
    const b = getBridge();
    if (!b) return { ...BRIDGE_MODULE_MISSING };
    return b.evalElementDom(element, parentLevel, window.getComputedStyle.bind(window));
  }

  function evalProbeDom(probeId, parentLevel) {
    const resolved = getProbeElement(probeId);
    if (resolved?.error) return resolved;
    return evalElementDom(resolved.element, parentLevel);
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/eval-helpers.ts
  function evalFiberProps(baseFiber, ownerIndex) {
    const b = getBridge();
    if (!b) return { ...BRIDGE_MODULE_MISSING };
    return b.evalFiberProps(baseFiber, ownerIndex, chippy.layoutLab?.getHookSummary, resolveOwnerFiber);
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/eval-helpers.ts
  function evalFiberPropValue(baseFiber, propName, ownerIndex) {
    const b = getBridge();
    if (!b) return { ...BRIDGE_MODULE_MISSING };
    return b.evalFiberPropValue(baseFiber, propName, ownerIndex, chippy.layoutLab?.getHookSummary, resolveOwnerFiber, safeSerialize);
  }

  // Delegated to avalanche.iife.js — see src/debug-render/replay.ts
  function evalFiberHooks(fiber) {
    const r = getReplay();
    if (r) return r.evalFiberHooks(fiber);
    if (!fiber) return { name: 'Unknown', hookCount: 0, truncated: false, maxHooks: 500, hooks: [], error: 'No fiber available' };
    return { name: (fiber.type && (fiber.type.displayName || fiber.type.name)) || 'Unknown', hookCount: 0, truncated: false, maxHooks: 500, hooks: [] };
  }

  function summarizeHookList(raw) {
    const b = getBridge();
    return b ? b.summarizeHookList(raw) : (raw || { ...BRIDGE_MODULE_MISSING });
  }

  function formatCounts(counts) {
    const b = getBridge();
    return b ? b.formatCounts(counts) : '';
  }

  // ─── Replay engine — delegated to avalanche.iife.js → __AVALANCHE__.replay ─
  // The full implementation lives in src/debug-render/replay.ts and is bundled
  // into dist/avalanche.iife.js (single Chippy IIFE; no extra globals).
  // These shims delegate to that module, with inline fallbacks so the bridge
  // does not hard-crash when avalanche.iife.js has not yet loaded.

  function getReplay() {
    const av = getAvalancheApi();
    return (av && av.replay) || null;
  }

  function getBridge() {
    const av = getAvalancheApi();
    return (av && av.bridge) || null;
  }

  function replayErrorPayload(e) {
    const r = getReplay();
    if (r) return r.replayErrorPayload(e);
    if (!e) return null;
    return { name: e.name || 'Error', message: e.message || String(e), stack: e.stack || '' };
  }

  function logReplayError(label, componentName, err) {
    const r = getReplay();
    if (r) { r.logReplayError(label, componentName, err); return; }
    try { console.error('[Chippy replay-error] ' + label + ' ' + componentName, err); } catch (_) {}
  }

  // ─── Safe serialization ───────────────────────────────────────────────────

  function safeSerialize(value, depth, seen) {
    const r = getReplay();
    if (r) return r.safeSerialize(value, depth === undefined ? 0 : depth, seen === undefined ? new Set() : seen);
    // Minimal inline fallback (used only before avalanche.iife.js loads).
    if (value === null || value === undefined) return value;
    if (typeof value === 'string') return value.length > 120 ? value.slice(0, 120) + '…' : value;
    if (typeof value === 'number' || typeof value === 'boolean') return value;
    if (typeof value === 'function') return '[function' + (value.name ? ':' + value.name : '') + ']';
    if (typeof value === 'symbol') return '[symbol:' + value.toString() + ']';
    if (Array.isArray(value)) return '[array:' + value.length + ']';
    return '[object]';
  }

  // ─── Probe props eval ─────────────────────────────────────────────────────

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-introspect.ts
  // Walks the _debugOwner chain for component fibers, or component parents when
  // the build records no owners; ownerIndex is deterministic.
  function resolveOwnerFiber(baseFiber, ownerIndex) {
    const b = getBridge();
    if (b) return b.resolveOwnerFiber(baseFiber, ownerIndex);
    return null; // safe fallback — caller treats null as "not found"
  }

  function getFiberDomSummary(fiber) {
    const dom = getFiberDomNode(fiber);
    if (!dom) return null;
    return {
      tag: dom.tagName ? dom.tagName.toLowerCase() : null,
      testId: dom.getAttribute?.('data-testid') || null,
      text: dom.textContent ? String(dom.textContent).trim().slice(0, 120) : null,
    };
  }

  function summarizePathFiber(fiber, index, relation) {
    if (!fiber) return null;
    const props = fiber.memoizedProps || {};
    const propNames = props && typeof props === 'object'
      ? Object.keys(props).filter((k) => k !== 'children')
      : [];
    const hooks = evalFiberHooks(fiber);
    return {
      index,
      relation,
      name: getFiberDisplayName(fiber),
      tag: typeof fiber.tag === 'number' ? fiber.tag : null,
      key: fiber.key ?? null,
      propNames,
      hookCount: hooks?.hookCount ?? null,
      hookCountTruncated: hooks?.truncated ?? false,
      hookCountMax: hooks?.maxHooks ?? null,
      source: getFiberSource(fiber),
      dom: getFiberDomSummary(fiber),
    };
  }

  function summarizeOwnerFiber(fiber, ownerIndex) {
    const summary = summarizePathFiber(fiber, ownerIndex, 'owner');
    if (!summary) return null;
    const { index, relation, tag, dom, ...owner } = summary;
    return { ownerIndex: index, ...owner };
  }

  function collectParentFibers(fiber, max) {
    const limit = Math.max(0, Math.min(200, Number(max) || 50));
    const parents = [];
    let cur = fiber?.return || null;
    while (cur && parents.length < limit) {
      parents.push(summarizePathFiber(cur, parents.length, 'return'));
      cur = cur.return || null;
    }
    return parents.filter(Boolean);
  }

  function evalFiberParents(fiber, fiberId, max) {
    if (!fiber) return { ok: false, error: 'No fiber available' };
    return {
      ok: true,
      fiberId: fiberId || null,
      component: summarizePathFiber(fiber, -1, 'self'),
      parents: collectParentFibers(fiber, max),
    };
  }

  function evalProbeParents(probeId, max) {
    const resolved = getProbeFiber(probeId);
    if (resolved?.error) return { ok: false, ...resolved };
    return { probeId: String(probeId), ...evalFiberParents(resolved.fiber, null, max) };
  }

  async function evalProbeOwners(probeId) {
    const resolved = getProbeFiber(probeId);
    if (resolved?.error) return { ok: false, ...resolved };
    // Production builds: recover the names and origins this result shows.
    const b = getBridge();
    if (b?.resolveFiberSource) {
      const fibers = [resolved.fiber];
      for (let i = 0; i < 50; i++) {
        const owner = resolveOwnerFiber(resolved.fiber, i);
        if (!owner) break;
        fibers.push(owner);
      }
      await Promise.all(fibers.map((fiber) => Promise.resolve(b.resolveFiberSource(fiber)).catch(() => null)));
    }
    const componentHooks = evalFiberHooks(resolved.fiber);
    const props = resolved.fiber?.memoizedProps || {};
    const propNames = props && typeof props === 'object'
      ? Object.keys(props).filter((k) => k !== 'children')
      : [];
    const owners = [];
    for (let i = 0; i < 50; i++) {
      const owner = resolveOwnerFiber(resolved.fiber, i);
      if (!owner) break;
      owners.push(summarizeOwnerFiber(owner, i));
    }
    return {
      ok: true,
      probeId: String(probeId),
      component: {
        name: getFiberDisplayName(resolved.fiber),
        propNames,
        hookCount: componentHooks?.hookCount ?? null,
        hookCountTruncated: componentHooks?.truncated ?? false,
        hookCountMax: componentHooks?.maxHooks ?? null,
      },
      ...probeOwnersBreadcrumbs(resolved.fiber),
      // 'parents' when the build records no debug owners; ownerIndex values
      // then address the component parent chain.
      ownerStackKind: getBridge()?.getOwnerStackKind?.(resolved.fiber) ?? null,
      owners,
    };
  }

  function probeOwnersBreadcrumbs(fiber) {
    const entry = {};
    getBridge()?.applyProductionBreadcrumbs?.(entry, fiber);
    return entry.breadcrumbs ? { breadcrumbs: entry.breadcrumbs } : {};
  }

  function evalProbeProps(probeId, ownerIndex) {
    const resolved = getProbeFiber(probeId);
    if (resolved?.error) return resolved;
    return evalFiberProps(resolved.fiber, ownerIndex);
  }

  // ─── Single prop value eval ───────────────────────────────────────────────

  function evalPropValue(probeId, propName, ownerIndex) {
    const resolved = getProbeFiber(probeId);
    if (resolved?.error) return resolved;
    return evalFiberPropValue(resolved.fiber, propName, ownerIndex);
  }

  // ─── Probe hooks eval ─────────────────────────────────────────────────────

  function evalProbeHooks(probeId) {
    const resolved = getProbeFiber(probeId);
    if (resolved?.error) return resolved;
    return evalFiberHooks(resolved.fiber);
  }

  function evalProbeHooksSummary(probeId) {
    const raw = evalProbeHooks(probeId);
    return summarizeHookList(raw);
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/eval-helpers.ts
  async function evalFindFibers(filters) {
    const b = getBridge();
    if (!b) return { count: 0, items: [], ...BRIDGE_MODULE_MISSING };
    const helpers = buildScriptHelpers([]);
    // Production builds: recover authored names before the name filter runs.
    const nameRecovery = b.warmFindFiberNames ? await b.warmFindFiberNames(filters, helpers) : null;
    const result = b.evalFindFibers(filters, helpers, rememberFiber);
    // Map each item's source through the served module, as `explain` does.
    if (b.resolveFindFiberSources && b.resolveFiberSource) {
      await b.resolveFindFiberSources(result.items, getRememberedFiber, b.resolveFiberSource);
    }
    if (nameRecovery) result.nameRecovery = nameRecovery;
    return result;
  }

  function evalCaptureFiberState(options) {
    const b = getBridge();
    if (!b?.captureFiberState) return { ok: false, ...BRIDGE_MODULE_MISSING };
    const helpers = buildScriptHelpers([]);
    return b.captureFiberState({
      ...options,
      page: { url: global.location?.href || null, title: global.document?.title || null },
    }, {
      getRootFibers: helpers.getRootFibers,
      getDisplayName: helpers.getDisplayName,
    });
  }

  function evalCompareFiberStates(before, after, options) {
    const b = getBridge();
    if (!b?.compareFiberStates) return { ok: false, ...BRIDGE_MODULE_MISSING };
    return b.compareFiberStates(before, after, options);
  }

  // Declarative Error/Suspense inspection is bundled with Avalanche so the
  // extension shim stays version-coupled but implementation-free.
  function evalBoundaryChain(fiber, max) {
    const b = getBridge();
    if (!b) return { ok: false, ...BRIDGE_MODULE_MISSING };
    return b.inspectDeclarativeBoundaryChain(fiber, max, {
      rememberFiber,
      getFiberDomNode: getAvalancheApi()?.layoutLab?.getFiberDomNode || getFiberDomNode,
    });
  }

  function evalProbeBoundaries(probeId, max) {
    const resolved = getProbeFiber(probeId);
    if (resolved?.error) return { ok: false, ...resolved };
    return { probeId: String(probeId), ...evalBoundaryChain(resolved.fiber, max) };
  }

  function evalInspectFiberBoundaries(fiberId, max) {
    const fiber = getRememberedFiber(fiberId);
    if (!fiber) return { ok: false, error: 'Unknown fiberId: ' + fiberId };
    return { fiberId: String(fiberId), ...evalBoundaryChain(fiber, max) };
  }

  function evalPageBoundaries(max) {
    const b = getBridge();
    if (!b) return { ok: false, ...BRIDGE_MODULE_MISSING };
    const helpers = buildScriptHelpers([]);
    return b.inspectPageDeclarativeBoundaries(max, {
      rememberFiber,
      getFiberDomNode: getAvalancheApi()?.layoutLab?.getFiberDomNode || getFiberDomNode,
      getRootFibers: helpers.getRootFibers,
    });
  }

  function evalInspectFiberHooks(fiberId) {
    const fiber = getRememberedFiber(fiberId);
    if (!fiber) return { error: 'Unknown fiberId: ' + fiberId };
    return { fiberId: String(fiberId), ...evalFiberHooks(fiber) };
  }

  function evalInspectFiberHooksSummary(fiberId) {
    return summarizeHookList(evalInspectFiberHooks(fiberId));
  }

  // Delegated to avalanche.iife.js — see src/debug-render/replay.ts
  function noop() {}
  function getDispatcherRef() { const r = getReplay(); return r ? r.getDispatcherRef() : null; }
  function readHookValueFromNode(hookNode) { const r = getReplay(); return r ? r.readHookValueFromNode(hookNode) : (hookNode ? hookNode.memoizedState : undefined); }
  function fiberOnlyHookRecords(fiber) { const r = getReplay(); return r ? r.fiberOnlyHookRecords(fiber) : []; }
  function readContextValueFromFiber(fiber, contextArg) { const r = getReplay(); return r ? r.readContextValueFromFiber(fiber, contextArg) : undefined; }
  function isDispatcherIdle(ref) { const r = getReplay(); return r ? r.isDispatcherIdle(ref) : false; }

  // Delegated to avalanche.iife.js — see src/debug-render/replay.ts
  function replayComponentHooks(fiber) {
    const r = getReplay();
    if (r) return r.replayComponentHooks(fiber);
    // Minimal fallback: fiber-only records, no replay attempted.
    const componentName = (fiber && fiber.type && (fiber.type.displayName || fiber.type.name)) || 'Unknown';
    return {
      componentName,
      records: fiberOnlyHookRecords(fiber),
      replayAttempted: false,
      replayError: 'avalanche.iife.js not loaded',
      replayErrorDetails: null,
      replayStatus: 'fiber-only-fallback',
    };
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-introspect.ts
  function evalInspectFiberStructure(fiberId, hookIndex, windowSize) {
    const fiber = getRememberedFiber(fiberId);
    if (!fiber) return { error: 'Unknown fiberId: ' + fiberId };
    const b = getBridge();
    if (!b) return { ...BRIDGE_MODULE_MISSING };
    return b.inspectFiberStructure(fiber, fiberId, hookIndex, windowSize, replayComponentHooks, evalFiberHooks);
  }

  function evalInspectFiberProps(fiberId) {
    const fiber = getRememberedFiber(fiberId);
    if (!fiber) return { error: 'Unknown fiberId: ' + fiberId };
    return { fiberId: String(fiberId), ...evalFiberProps(fiber, null) };
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-introspect.ts
  function findFiberByName(name) {
    const b = getBridge();
    if (!b) return null;
    return b.findFiberByName(name, buildScriptHelpers([]));
  }

  function renderTreeText(componentName, source, groups) {
    const b = getBridge();
    return b ? b.renderTreeText(componentName, source, groups) : componentName;
  }

  function resolveFiberTarget(probeIdRaw, fiberIdRaw, nameRaw) {
    let fiber = null;
    let resolvedBy = null;
    if (probeIdRaw != null) {
      const resolved = getProbeFiber(probeIdRaw);
      if (resolved?.error) return { error: resolved.error };
      fiber = resolved.fiber;
      resolvedBy = 'probe';
    }
    if (!fiber && fiberIdRaw) {
      fiber = getRememberedFiber(fiberIdRaw);
      if (fiber) resolvedBy = 'fiberId';
    }
    if (!fiber && nameRaw) {
      fiber = findFiberByName(nameRaw);
      if (fiber) resolvedBy = 'name';
    }
    if (!fiber) return { error: fiberIdRaw ? ('Unknown fiberId: ' + fiberIdRaw) : ('No fiber matches name: ' + nameRaw) };
    return { fiber, resolvedBy };
  }

  async function evalDescribeComponent(fiberIdRaw, nameRaw) {
    const b = getBridge();
    if (!b) return { ok: false, ...BRIDGE_MODULE_MISSING };
    const target = resolveFiberTarget(null, fiberIdRaw, nameRaw);
    if (target.error) return { ok: false, error: target.error };
    if (b.resolveFiberSource) await b.resolveFiberSource(target.fiber);
    return b.evalDescribeComponent(fiberIdRaw, nameRaw, {
      // Keep source resolution, hook reads, and replay on the same fiber even
      // if React commits while the source map is being fetched.
      resolveFiberTarget: () => target,
      rememberFiber,
      getRememberedFiber,
      evalFiberHooks,
      replayComponentHooks,
      renderTreeText: b.renderTreeText,
    });
  }

  function renderCompactComponentText(componentName, source, summary, records, warnings) {
    const b = getBridge();
    return b ? b.renderCompactComponentText(componentName, source, summary, records, warnings) : componentName;
  }

  async function evalExplainComponent(probeIdRaw, fiberIdRaw, nameRaw) {
    const target = resolveFiberTarget(probeIdRaw, fiberIdRaw, nameRaw);
    if (target.error) return { ok: false, error: target.error };
    const { fiber, resolvedBy } = target;
    const b = getBridge();
    if (b?.resolveFiberSource) await b.resolveFiberSource(fiber);
    const fiberId = fiberIdRaw && getRememberedFiber(fiberIdRaw) ? String(fiberIdRaw) : rememberFiber(fiber);
    const raw = { fiberId, ...evalFiberHooks(fiber) };
    const summary = summarizeHookList(raw);
    const { componentName, records, replayAttempted, replayError, replayErrorDetails, replayStatus } = replayComponentHooks(fiber);
    summary.liveHookCount = summary.hookCount;
    summary.replayedHookCount = records.filter((r) => r.index != null).length;
    const source = getFiberSource(fiber);
    const warnings = [];
    if (!replayAttempted) warnings.push('fiber-only: component functions and hooks were not executed; custom-hook ancestry is unavailable unless captured metadata exists');
    if (replayError) warnings.push('replay-error: ' + replayError + ' (stack logged to browser console)');
    // Production builds: the definition recovered from the bundle's source map.
    const origin = {};
    if (b?.applyRecoveredOrigin) b.applyRecoveredOrigin(origin, fiber.type);
    b?.applyProductionBreadcrumbs?.(origin, fiber);
    const text = renderCompactComponentText(componentName, source || origin.definition || null, summary, records, warnings);
    return {
      ok: true,
      componentName,
      ...(origin.minifiedName ? { minifiedName: origin.minifiedName } : {}),
      fiberId,
      resolvedBy,
      source: source ? { fileName: source.fileName || null, lineNumber: source.lineNumber || null } : null,
      ...(origin.definition ? { definition: origin.definition } : {}),
      ...(origin.breadcrumbs ? { breadcrumbs: origin.breadcrumbs } : {}),
      hookCount: summary.hookCount,
      liveHookCount: summary.liveHookCount,
      replayedHookCount: summary.replayedHookCount,
      replayStatus: replayStatus || 'not-run-fiber-only',
      text,
      captureEngineOk: true,
      warnings,
      replayError: replayError || undefined,
      replayErrorDetails: replayErrorDetails || undefined,
    };
  }

  // Delegated to avalanche.iife.js — see src/chippy-bridge/fiber-introspect.ts
  function evalInspectFiberOwners(fiberId) {
    const fiber = getRememberedFiber(fiberId);
    if (!fiber) return { error: 'Unknown fiberId: ' + fiberId };
    const b = getBridge();
    if (!b) return { ...BRIDGE_MODULE_MISSING };
    return b.inspectFiberOwners(fiber, fiberId, buildScriptHelpers([]));
  }

  function evalInspectFiberParents(fiberId, max) {
    const fiber = getRememberedFiber(fiberId);
    if (!fiber) return { ok: false, error: 'Unknown fiberId: ' + fiberId };
    return evalFiberParents(fiber, String(fiberId), max);
  }


  // ─── Connection ──────────────────────────────────────────────────────────

  function connect() {
    const wsUrl = deriveWsUrl(config.helperBaseUrl);
    socket = new WebSocket(wsUrl);

    socket.addEventListener('open', () => {
      setConnState('connected');
      // Defer hello + snapshot slightly so React has time to render
      // and detectBuildMode() has fibers to walk.
      global.setTimeout(() => {
        if (destroyed) return;
        buildMode = detectBuildMode();
        sendHello('open');
        frameLink?.refresh();
        if (config.activated && !probesInstalled()) {
          // A navigation clears the DOM; an ordinary socket reconnect does not.
          chippy.layoutLab?.exposeDefaultMarkers?.();
        } else if (config.activated) {
          chippy.layoutLab?.updatePanel?.();
        }
        scheduleSnapshot('open');
      }, 350);
    });

    socket.addEventListener('message', (event) => {
      // Parsing a command is part of Chippy's work on it.
      const receivedAt = performance.now();
      try {
        const payload = JSON.parse(event.data);
        if (payload.type === 'connected') {
          // server echoes back our real clientId if it assigned one
          helperAcceptsRawResults = payload.rawResults === true;
        }
        if (payload.type === 'command') {
          runTimedCommand(payload.command, receivedAt);
        }
      } catch (e) {
        console.error('[chippy-bridge] message parse error:', e?.message || e);
      }
    });

    socket.addEventListener('close', () => {
      // The next helper says again whether it takes raw results.
      helperAcceptsRawResults = false;
      if (destroyed) return;
      setConnState('reconnecting');
      reconnectTimer = global.setTimeout(connect, config.reconnectDelayMs);
    });

    socket.addEventListener('error', () => {
      setConnState('failed');
    });
  }

  // ─── Config update ───────────────────────────────────────────────────────

  function applyConfig(nextConfig) {
    const previousBaseUrl = config.helperBaseUrl;
    const wasActivated = config.activated;

    const contextUi = nextConfig?.contextUiEnabled;
    config = {
      ...config,
      ...nextConfig,
      helperBaseUrl: normalizeBaseUrl(nextConfig?.helperBaseUrl || config.helperBaseUrl),
      activated: gateActivation(nextConfig?.activated ?? config.activated, config.activated),
      ...(contextUi === undefined ? {} : { contextUiEnabled: contextUi !== false }),
    };
    chippy.config = { ...config };
    if (config.ui === 'storybook-panel' || config.ui === 'none') {
      chippy.layoutLab?.removeInPageUi?.();
    }

    if (config.activated && !wasActivated && !probesInstalled()) {
      chippy.layoutLab?.exposeDefaultMarkers?.();
    }
    if (!config.activated && wasActivated) {
      chippy.layoutLab?.clearAll?.();
    }

    if (socket && previousBaseUrl !== config.helperBaseUrl) {
      try { socket.close(); } catch {}
    }
  }

  // ─── Event listeners ─────────────────────────────────────────────────────

  // Publish a fresh snapshot whenever layout-lab updates (markers moved/dropped/docked).
  onLayoutLabUpdate = (event) => {
    const reason = event.detail?.reason || 'layout-lab-update';
    // A boundary selection is a structured signal, not just a snapshot refresh:
    // forward the collateral boundary + distance to the helper as activity so it
    // is recorded distinctly from generic marker movement.
    if (reason === 'inspect-boundary') {
      sendActivity('inspect-boundary', {
        markerId: event.detail?.markerId ?? null,
        boundaryKind: event.detail?.boundaryKind ?? null,
        boundary: event.detail?.boundary ?? null,
        distance: event.detail?.distance ?? event.detail?.boundary?.distance ?? null,
      });
    }
    scheduleSnapshot(reason);
  };
  global.addEventListener('layout-lab:update', onLayoutLabUpdate);

  // Legacy postMessage path from the extension content-script
  onWindowMessage = (event) => {
    if (event.source !== global || event.data?.source !== 'chippy-extension') return;
    if (event.data.type === 'config') { applyConfig(event.data.payload || {}); scheduleSnapshot('config'); }
    if (event.data.type === 'activate') activate();
    if (event.data.type === 'deactivate') deactivate();
  };
  global.addEventListener('message', onWindowMessage);

  // CSP-safe commands from the extension content-script via CustomEvent
  onExtCommand = (event) => {
    const detail = event.detail || {};
    if (detail.type === 'deactivate') deactivate();
    if (detail.type === 'activate') activate();
    if (detail.type === 'apply-config') {
      applyConfig({ helperBaseUrl: detail.helperBaseUrl, activated: detail.activated });
      scheduleSnapshot('apply-config');
    }
  };
  global.document.addEventListener('chippy-ext-command', onExtCommand);

  // An extension bridge that is already running stands down when another
  // integration claims the page; the background's owner check covers bridges
  // that have not loaded yet.
  function standDown(owner) {
    if (destroyed) return;
    destroy();
    try { chippy.layoutLab?.clearAll?.(); } catch (e) {}
    try { chippy.layoutLab?.removeInPageUi?.(); } catch (e) {}
    chippy.standDown = { at: Date.now(), owner: owner?.integration || null };
    setConnState('yielded');
  }
  onOwnerClaimed = () => {
    if (isExtensionBridge() && isLiveForeignOwner(global.__CHIPPY_OWNER__)) standDown(global.__CHIPPY_OWNER__);
  };
  global.addEventListener('chippy-owner-claimed', onOwnerClaimed);

  locationInterval = global.setInterval(() => {
    if (global.location.href !== lastLocationHref) {
      lastLocationHref = global.location.href;
      sendHello('location-change');
      scheduleSnapshot('location-change');
    }
  }, 1000);

  heartbeatInterval = global.setInterval(() => {
    send({
      type: 'heartbeat',
      clientId,
      bridgeVersion: BRIDGE_VERSION,
      buildMode: resolveBuildMode(),
      page: getPageState(),
      integration: getIntegrationIdentity(),
      activated: config.activated,
      probesActive: probesActive(),
    });
  }, 15000);

  function handleFocusActivity() {
    const now = Date.now();
    if (now - lastFocusActivityAt < 750) return;
    lastFocusActivityAt = now;
    sendActivity('focus', { visibilityState: global.document.visibilityState || 'unknown' });
  }

  function handleVisibilityActivity() {
    const nextState = global.document.visibilityState || 'unknown';
    if (nextState === lastVisibilityState) return;
    lastVisibilityState = nextState;
    sendActivity(nextState === 'visible' ? 'visible' : 'hidden', { visibilityState: nextState });
  }

  function handlePointerActivity() {
    const now = Date.now();
    if (now - lastPointerActivityAt < 3000) return;
    lastPointerActivityAt = now;
    sendActivity('pointer', { visibilityState: global.document.visibilityState || 'unknown' });
  }

  global.addEventListener('focus', handleFocusActivity, true);
  global.addEventListener('pointerdown', handlePointerActivity, true);
  global.document.addEventListener('visibilitychange', handleVisibilityActivity, true);

  function destroy() {
    destroyed = true;
    try { if (reconnectTimer) global.clearTimeout(reconnectTimer); } catch (e) {}
    try { if (locationInterval) global.clearInterval(locationInterval); } catch (e) {}
    try { if (heartbeatInterval) global.clearInterval(heartbeatInterval); } catch (e) {}
    try { if (socket) socket.close(); } catch (e) {}
    try { if (onLayoutLabUpdate) global.removeEventListener('layout-lab:update', onLayoutLabUpdate); } catch (e) {}
    try { if (onWindowMessage) global.removeEventListener('message', onWindowMessage); } catch (e) {}
    try { if (onExtCommand) global.document.removeEventListener('chippy-ext-command', onExtCommand); } catch (e) {}
    try { if (onOwnerClaimed) global.removeEventListener('chippy-owner-claimed', onOwnerClaimed); } catch (e) {}
    try { frameLink?.stop(); } catch (e) {}
  }

  // ─── Panel recording ─────────────────────────────────────────────────────
  //
  // The panel's Record button clears Avalanche's capture, as avalanche-clear
  // does, and Stop marks the end. There is one capture: Avalanche's own. The
  // agent reads or saves it with the usual avalanche-* commands. The Avalanche
  // pill reloads the page with Avalanche installed before React's first
  // commit, as reload-with-avalanche does.
  //
  // The extension injects this script again after in-page navigations, and
  // the new run replaces this closure. The recording lives on the page's
  // chippy object so the new run continues it; a new document starts idle.
  let recording = chippy.__panelRecording || { state: 'idle', startedAt: null, stoppedAt: null, error: null };

  function notifyRecording() {
    try { global.dispatchEvent(new CustomEvent('chippy-recording-state', { detail: getRecordingState() })); } catch (e) {}
  }

  function setRecording(next) {
    recording = { ...recording, ...next };
    chippy.__panelRecording = recording;
    notifyRecording();
  }

  // The panel's detection mode toggle. `sources` is the light default; `full`
  // also records effect, memo, and callback dependency churn. The choice is
  // kept per origin, so the next reload from the panel uses it.
  const AVALANCHE_MODE_KEY = 'chippy:avalanche-mode';
  const AVALANCHE_MODES = ['sources', 'full'];

  function getPreferredAvalancheMode() {
    try {
      const stored = global.localStorage.getItem(AVALANCHE_MODE_KEY);
      if (AVALANCHE_MODES.includes(stored)) return stored;
    } catch (e) {}
    return 'sources';
  }

  // `amplifiers` is `full` under its current name; other levels are shown as they are.
  function panelModeOf(level) {
    if (level === 'full' || level === 'amplifiers') return 'full';
    return level || null;
  }

  function readAvalancheCapture() {
    const api = getAvalancheApi();
    let status = null;
    try { status = api?.status?.() || null; } catch (e) {}
    const startup = /** @type {any} */ (global).__CHIPPY_STARTUP_CONFIG || null;
    const installed = !!status?.installed;
    return {
      available: !!api,
      installed,
      // Installed by an armed reload before React's first commit, so the
      // capture includes the initial mount. A mode switch on the live page
      // starts a new capture that does not.
      fromPageStart: installed && !!startup?.avalanche?.autoStart && !chippy.__avalancheSwitchedLive,
      commits: Number(status?.commitCount) || 0,
      mode: installed ? panelModeOf(status?.detectionMode || startup?.avalanche?.options?.detectionMode || 'sources') : null,
      preferredMode: getPreferredAvalancheMode(),
    };
  }

  /**
   * Choose the detection mode. When Avalanche is installed in another mode,
   * reinstall it in this one now, as `avalanche-recapture` does: the capture
   * starts again and no longer includes the page load. Refused while a panel
   * recording runs, since the switch would clear it.
   */
  function setAvalancheMode(mode) {
    if (!AVALANCHE_MODES.includes(mode)) return { ok: false, error: `unknown mode ${mode}` };
    if (recording.state === 'recording') return { ok: false, error: 'Stop the recording before switching mode.' };
    try { global.localStorage.setItem(AVALANCHE_MODE_KEY, mode); } catch (e) {}
    const api = getAvalancheApi();
    const capture = readAvalancheCapture();
    let switched = false;
    if (capture.installed && capture.mode !== mode && typeof api?.install === 'function') {
      api.install({ captureFibers: true, detectionMode: mode, historySize: 1000 });
      chippy.__avalancheSwitchedLive = true;
      switched = true;
      if (recording.state === 'stopped') recording = { ...recording, state: 'idle', startedAt: null, stoppedAt: null };
    }
    setRecording({ error: null });
    sendActivity('avalanche-panel-mode', { mode, switched });
    return { ok: true, mode, switched };
  }

  function getRecordingState() {
    return { ...recording, avalanche: readAvalancheCapture() };
  }

  function startRecording() {
    const api = getAvalancheApi();
    if (!api?.status?.()?.installed) {
      setRecording({ state: 'idle', error: 'Avalanche is not installed: reload with Avalanche first.' });
      return getRecordingState();
    }
    api.reset?.();
    setRecording({ state: 'recording', startedAt: Date.now(), stoppedAt: null, error: null });
    sendActivity('avalanche-recording-started', null);
    return getRecordingState();
  }

  function stopRecording() {
    if (recording.state !== 'recording') return getRecordingState();
    // Pausing ends the capture at Stop, so every later read covers only the
    // recording. Record (reset) starts the capture again.
    getAvalancheApi()?.pause?.();
    setRecording({ state: 'stopped', stoppedAt: Date.now() });
    sendActivity('avalanche-recording-stopped', { startedAt: recording.startedAt, stoppedAt: recording.stoppedAt });
    return getRecordingState();
  }

  function reloadWithAvalanche(mode) {
    const detectionMode = AVALANCHE_MODES.includes(mode) ? mode : getPreferredAvalancheMode();
    const avalanche = { autoStart: true, options: { captureFibers: true, detectionMode } };
    return prepareReload(avalanche).then(function(earlyStartup) {
      sendActivity('avalanche-panel-reload', { earlyStartup: earlyStartup });
      setTimeout(function() { try { global.location.reload(); } catch (e) {} }, 50);
      return earlyStartup;
    });
  }

  // ─── Public API ──────────────────────────────────────────────────────────

  chippy.evalElementDom = evalElementDom;
  chippy.evalFiberProps = evalFiberProps;
  chippy.evalFiberPropValue = evalFiberPropValue;
  chippy.evalFiberHooks = evalFiberHooks;

  chippy.pageBridge = {
    version: BRIDGE_VERSION,
    helpers: buildScriptHelpers([]),
    __debug: {
      replayComponentHooks,
      evalDescribeComponent,
      evalExplainComponent,
      evalInspectFiberStructure,
      evalScript,
      rememberFiber,
    },
    destroy,
    applyConfig,
     activate,
    deactivate,
    publishSnapshot,
    setProbeAnnotation,
    ensureProbes,
    clearProbes,
    showStatus,
    hideStatus,
    recording: {
      state: getRecordingState,
      start: startRecording,
      stop: stopRecording,
      setMode: setAvalancheMode,
      reloadWithAvalanche,
    },
    avalanche: {
      install() { return evalAvalanche({ action: 'install' }); },
      start(options) { return evalAvalanche({ action: 'start', max: options?.max }); },
      stop() { return evalAvalanche({ action: 'stop' }); },
      clear() { return evalAvalanche({ action: 'clear' }); },
      uninstall() { return evalAvalanche({ action: 'uninstall' }); },
      status() { return evalAvalanche({ action: 'status' }); },
      export() { return evalAvalanche({ action: 'export' }); },
      exportLast(count) { return evalAvalanche({ action: 'export-last', count }); },
      debugHook(sourceId, hookIndex, windowSize) { return evalAvalanche({ action: 'debug-hook', sourceId, hookIndex, window: windowSize }); },
      metrics() { return evalAvalanche({ action: 'metrics' }); },
      help() { return evalAvalanche({ action: 'help' }); },
    },
    getState() {
      return {
        clientId,
        config,
        owner: global.__CHIPPY_OWNER__ || null,
        ownerResult: global.__CHIPPY_OWNER_RESULT__ || null,
        integration: getIntegrationIdentity(),
        connState: chippy.connState || 'unknown',
        buildMode: resolveBuildMode(),
        page: getPageState(),
        activated: config.activated,
        probesActive: probesActive(),
        markers: summarizeMarkers(),
        avalanche: readAvalancheStatus(),
      };
    },
  };

  // If bootstrap/config asked for activation, expose probes immediately.
  // Do not wait for helper WebSocket open or an external command.
  if (config.activated && !probesInstalled()) {
    chippy.layoutLab?.exposeDefaultMarkers?.();
  }

  if (isExtensionBridge() && isLiveForeignOwner(global.__CHIPPY_OWNER__)) {
    standDown(global.__CHIPPY_OWNER__);
  } else {
    frameLink?.start();
    connect();
  }
})(window);
