import React, { type FC, type PropsWithChildren, type ReactNode } from 'react';
import { flushSync } from 'react-dom';
import type { CommitSource } from '../devtools-hook';
import { createStabilityCheck } from './check';
import type { StabilityCheck } from './types';

const hasDevStore = (element: object): element is { _store: { validated?: unknown } } =>
  '_store' in element && typeof element._store === 'object' && element._store !== null;

// Children.map would re-key the elements and remount them, so arrays are mapped by hand.
const withNewProps = (node: ReactNode): ReactNode => {
  if (Array.isArray(node)) return node.map(withNewProps);
  if (!React.isValidElement<{ children?: ReactNode }>(node)) return node;
  const clone = node.type === React.Fragment
    ? React.cloneElement(node, undefined, withNewProps(node.props.children))
    : React.cloneElement(node);
  // Development React resets key validation on clones, then warns about unkeyed static children.
  if (hasDevStore(node) && hasDevStore(clone)) clone._store.validated = node._store.validated;
  return clone;
};

/**
 * Returns a `StabilityRender` that anchors a stability check to its children,
 * and `checkStability`, bound to the most recently mounted `StabilityRender`.
 * Works with production React: the wrapper's own state update triggers the
 * re-render, so no class component is needed.
 */
export function createStabilityRender({ source }: { source?: CommitSource } = {}): {
  StabilityRender: FC<PropsWithChildren>;
  checkStability: StabilityCheck;
} {
  const mounted: StabilityCheck[] = [];

  const StabilityRender: FC<PropsWithChildren> = ({ children }) => {
    // The token is how the check finds this component's fiber in hook state.
    const [checker] = React.useState(() => createStabilityCheck({ flushSync, source }));
    const [token] = React.useState(() => ({}));
    const [cascades, setCascades] = React.useState({ count: 0 });

    React.useEffect(() => {
      const unbind = checker.bind({
        token,
        nudge: cascade => setCascades(previous => ({ count: previous.count + (cascade ? 1 : 0) })),
      });
      const check = checker.check;
      mounted.push(check);
      return () => {
        unbind();
        mounted.splice(mounted.lastIndexOf(check), 1);
      };
    }, [checker, token]);

    // A clone hands the children new props, so components without memo re-render for real.
    const content = React.useMemo(
      () => (cascades.count > 0 ? withNewProps(children) : children),
      [children, cascades.count],
    );
    return <>{content}</>;
  };

  return {
    StabilityRender,
    checkStability(options) {
      const check = mounted.at(-1);
      if (!check) return Promise.reject(new Error('Mount StabilityRender before checking stability'));
      return check(options);
    },
  };
}
