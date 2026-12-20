# Detectors: pieces for React runtime checks

The public `@atlassian/chippy/detectors` module. Consumers build their own
detectors from these pieces; `stability/` is a complete detector built only
from them and doubles as the reference example. User documentation is in
[docs/npm-package.md](../../docs/npm-package.md#build-your-own-detectors).

| Module | Responsibility |
| --- | --- |
| `devtools-hook.ts` | Installs a minimal DevTools hook when absent and turns it into a commit source with `roots`, `isConnected`, and `observe`. |
| `fiber.ts` | Fiber and hook shapes, tags, naming, ownership, component matching, traversal. |
| `scope.ts` | `walkScope`: covered function components under `anchor`, `tree`, `focus`, and `stop`; `reconciledOnly` prunes subtrees the commit reused. |
| `hooks.ts` | Hook classification, snapshots, dependency diffs, and churn between two renders. |
| `recorder.ts` | Per-fiber snapshot memory that turns commits into rendered components with churn. |
| `rerender.ts` | Lane-based forced re-renders that work with production React. |
| `stability/` | `createStabilityCheck` and, in `stability-render.tsx`, the React `StabilityRender` wrapper. |

## Invariants

- **No React instrumentation.** Read fibers and hook state; never patch hooks or
  React exports.
- **No React imports outside `stability/stability-render.tsx`.** The main entry
  must be importable before react-dom evaluates.
- **Production React works.** Re-renders go through a real state update plus
  lane marking, not DevTools `scheduleUpdate`. `detectors.react.test.ts` runs
  every case against React 18 and 19, development and production; keep it so.
- **Compose with other hook clients.** `connectReactDevTools` chains in front
  of existing handlers only while observed, and leaves a pass-through when
  another tool chained on top.
- **A check that checks nothing is an error**, not `stable`.
- **Per-commit cost follows React's work, not the tree size.** Observers walk
  with `reconciledOnly` (React keeps `child === alternate.child` for a reused
  subtree) and the churn loop allocates only for reported churn.
  `overhead.experiment.test.ts` measures both against a bare counter observer.
