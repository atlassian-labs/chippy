import type { ComponentTarget } from '../fiber';
import type { DepsChange } from '../hooks';

/** One hook churn or unmount that a stability check observed. */
export type UpdateEvent =
  | {
      /** `do-effect`: the dependencies changed; `effect`: the effect is going to run. */
      type: 'effect' | 'memo' | 'callback' | 'do-effect';
      /** Display name of the component. */
      at: string;
      /** Position of the hook in the component, counting every stored hook from 0. */
      hookIndex: number;
      event: { component: unknown; callback: unknown; parentLocation: string; deps: DepsChange };
    }
  | {
      type: 'syncExternalStore';
      at: string;
      hookIndex: number;
      event: { component: unknown; parentLocation: string; snapshot: { prev: unknown; next: unknown } };
    }
  | { type: 'unmount'; at: string; event: { component: unknown; parentLocation: string } };

export type StabilityCheckResult =
  /** Covered components rendered or churned while the check waited for the page to settle. */
  | { type: 'running'; effects: UpdateEvent[]; rendered: string[] }
  /** The check's own re-render changed these hooks. */
  | { type: 'unstable'; effects: UpdateEvent[] }
  /** The check could not run; nothing was measured. */
  | { type: 'error'; error: unknown }
  | { type: 'stable' };

export type StabilityCheckOptions = {
  /** Only check this component and its descendants. Other components are not re-rendered. */
  tree?: ComponentTarget;
  /** Only report and re-render this component. */
  focus?: ComponentTarget;
  /** Skip this component's subtree. */
  stop?: ComponentTarget;
  /** Drop events from components whose display name contains a string or matches a regular expression. */
  ignoreComponents?: ReadonlyArray<string | RegExp>;
  /** How long the covered components must go without rendering before the re-render, in ms. Default 100. */
  verificationDelay?: number;
};

export type StabilityCheck = (options?: StabilityCheckOptions) => Promise<StabilityCheckResult>;
