/**
 * Chippy's low-level React runtime helpers, for building your own detectors
 * and inspectors. Every helper reads or writes a fiber or DOM node directly;
 * none needs the Chippy bridge. Nothing here imports React, so the module can
 * load before react-dom.
 */
import {
  ChildDeletion,
  DidCapture,
  Hydrating,
  PerformedWork,
  Placement,
  Update,
} from '../avalanche/internals';

// Commit source: React DevTools global hook.
export {
  type CommitObserver,
  type CommitSource,
  type ReactDevToolsHook,
  connectReactDevTools,
  installReactDevToolsHook,
} from './devtools-hook';
export {
  type DevtoolsHookLike,
  type DispatcherSlot,
  type ReactRenderer,
  getDispatcherRef,
  getReactRenderers,
  getScheduleUpdate,
} from '../chippy-bridge/react-renderer';

// Fiber shape and traversal.
export {
  type ComponentTarget,
  type Fiber,
  type FiberRoot,
  type Hook,
  FIBER_TAG,
  findHookOwner,
  forEachFiber,
  getFirstHook,
  isHiddenBoundary,
  matchesComponent,
  matchesName,
} from './fiber';
export { type Scope, type WalkOptions, walkScope } from './scope';
export {
  firstComponentInSubtree,
  forEachChild,
  getFiber,
  getNearestComponent,
  getNearestFiber,
  getOwnerChainFibers,
  getOwnerFibers,
  getReturnComponentFibers,
} from './fiber-helpers';
export { countComponentSubtree } from '../avalanche/deletion-subtree';
export { type OwnerChain, type OwnerStackKind, collectOwnerFibers } from '../chippy-bridge/owner-chain';
export { getFiberDomNode, getFiberKey } from '../layout-lab/fiber-walk';

/** Fiber flag bits from React's `ReactFiberFlags`. Stable across React 18 and 19. */
export const FIBER_FLAG = {
  PerformedWork,
  Placement,
  Update,
  ChildDeletion,
  /** Render-phase only: React clears it before the commit. */
  DidCapture,
  Hydrating,
} as const;

// Names, descriptions, and source locations.
export {
  type ComponentDescription,
  type DescribedSource,
  type FiberTarget,
  type HookSummary,
  type OwnerEntry,
  type RecoveredOrigin,
  type SourceLocation,
  describeComponent,
  describeFiberSource,
  describeFiberTarget,
  describeRecoveredOrigin,
  describeSource,
  getDisplayName,
  getHookSummary,
  getOwnerChain,
  getReturnComponentChain,
  isUserComponent,
} from '../layout-lab/fiber-walk';
export { getComponentName, isComponentFiber, isReactInternalComponentType } from '../avalanche/internals';
export {
  type ComponentDefinition,
  type ComponentOrigin,
  type NameEvidence,
  componentFunctionOf,
  readComponentName,
  resolveComponentOrigin,
} from '../chippy-bridge/component-origin';
export {
  type CallSiteResolver,
  type FetchModule,
  type FiberSourceLocation,
  type StackFrame,
  createCallSiteResolver,
  getFiberSource,
  getFiberSourceCandidate,
  getFiberStackFrames,
  isVendorPath,
  parseStackFrames,
  resolveFiberSource,
} from '../chippy-bridge/fiber-source';
export { type NodeOwner, describeNodeOwner } from '../avalanche/node-owner';
export {
  type BoundaryRef,
  type ErrorBoundaryInfo,
  type FiberBoundaries,
  type SuspenseBoundaryInfo,
  MAX_BOUNDARY_FIBERS,
  collectFiberBoundaries,
  describeErrorBoundary,
  describeSuspenseBoundary,
} from '../layout-lab/fiber-boundaries';
export {
  type LocationEntry,
  type SuspenseLocation,
  describeSuspenseLocation,
  distinguishingLabels,
  pickLocationProps,
} from '../avalanche/suspense-location';

// What a commit changed.
export { type FiberWork, countFiberWork } from '../avalanche/fiber-work';
export {
  type ChangedHook,
  type DepOrigin,
  type StateChangeResult,
  type ThrashInfo,
  type ThrashingResult,
  detectHookStateChanges,
  detectHookThrashing,
  didContextValueChange,
  didFiberSelfUpdate,
  didFiberUpdate,
  didSuspenseStateChange,
  isContextProviderFiber,
  isExternalStoreHook,
  isStateHook,
  isSuspenseFiber,
} from '../avalanche/internals';

// Hooks.
export {
  type DepsChange,
  type HookChurn,
  type HookChurnOptions,
  type HookSnapshot,
  type HookState,
  HOOK_FLAG,
  describeHook,
  describeHookState,
  didRenderSince,
  diffDeps,
  findHookChurn,
  hasPassiveEffectWithDeps,
  isEffectScheduled,
  isSelectorMemo,
  snapshotHooks,
} from './hooks';
export {
  type ClassifiedHook,
  type FiberHooksResult,
  type HookNode,
  type HookRecord,
  type ReplayResult,
  PRIMITIVE_HOOK_NAMES,
  classifyHook,
  customHookPathFromStack,
  evalFiberHooks,
  fiberOnlyHookRecords,
  primitiveFamily,
  replayComponentHooks,
} from '../debug-render/replay';

// Props and values.
export { type PropValueSummarizer, createPropSummarizer } from '../avalanche/prop-summary';
export {
  type PropKeyChange,
  type PropKeyChangeKind,
  type PropKeyDiff,
  type PropKeyDiffer,
  createPropKeyDiffer,
} from '../avalanche/prop-key-diff';
export { type RebuiltPropGroup, type RebuiltPropsSummary, summarizeRebuiltProps } from '../avalanche/rebuilt-props';
export {
  type FiberGrepResult,
  type GrepHit,
  type GrepLimits,
  type GrepScope,
  type ReplayForGrep,
  DEFAULT_GREP_LIMITS,
  DEFAULT_GREP_SCOPES,
  callsUseDebugValue,
  grepFiber,
  grepValue,
  hookSlots,
  parseGrepScopes,
} from '../chippy-bridge/fiber-grep';
export {
  type CaptureFiberStateDeps,
  type FiberStateCapture,
  type FiberStateDiff,
  type FiberStateEntry,
  type FiberStateIdentity,
  type FiberStateProp,
  captureFiberState,
  compareFiberStates,
  fingerprintFiberProp,
} from '../chippy-bridge/fiber-state';

// Driving components.
export {
  type RenderTrigger,
  findClassComponentFiber,
  forceUpdateFiber,
  markFiberForRender,
  readScheduledLane,
  rerenderScope,
} from './rerender';
export {
  type EventPlaceholder,
  type SyntheticEventReport,
  createSyntheticEvent,
  describeElement,
  firstElementOf,
  isEventPlaceholder,
} from '../chippy-bridge/synthetic-event';
