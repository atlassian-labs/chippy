# Detectors: low-level React runtime helpers

The public `@atlassian/chippy/detectors` module. It publishes the fiber-level
helpers Chippy's own features are built from, so consumers compose the
detector or inspector they need. It ships no complete detector. User
documentation is in
[docs/npm-package.md](../../docs/npm-package.md#build-your-own-detectors).

`index.ts` is the public barrel. Most of it re-exports helpers that live with
the Chippy feature that owns them (`avalanche/`, `layout-lab/`,
`chippy-bridge/`, `debug-render/`); this directory holds only the pieces no
feature owned.

| Module | Responsibility |
| --- | --- |
| `index.ts` | The public surface. Each export has exactly one name; aliases resolve collisions between owning modules. |
| `fiber.ts` | The public `Fiber`, `Hook`, and `FiberRoot` types, `FIBER_TAG`, component matching, hidden boundaries, traversal. |
| `fiber-helpers.ts` | Owning-module helpers that return fibers, retyped to return the public `Fiber`. |
| `devtools-hook.ts` | Installs a minimal DevTools hook when absent and turns it into a commit source with `roots`, `isConnected`, and `observe`. |
| `scope.ts` | `walkScope`: covered function components under `anchor`, `tree`, `focus`, and `stop`; `reconciledOnly` prunes subtrees the commit reused. |
| `hooks.ts` | Hook classification, snapshots, dependency diffs, and churn between two renders. |
| `rerender.ts` | Lane-based forced re-renders that work with production React. |

## Invariants

- **Fiber-level only.** Export helpers that take a fiber, a DOM node, or a
  plain value. Bridge command plumbing (remembered fiber ids, script-kit
  dependencies, bridge responses) stays internal.
- **Pieces, not solutions.** Publish building blocks; do not publish a
  prescribed detector. Tests compose the pieces into small detectors instead.
- **One public `Fiber`.** Its value fields are `any`, so it satisfies every
  owning module's fiber slice. `public-api.test.ts` passes it through the
  exported helpers under `tsc`; keep every new export covered there.
- **No React instrumentation and no React imports.** Read fibers and hook
  state; never patch hooks or React exports. The entry must be importable
  before react-dom evaluates.
- **Production React works.** Re-renders go through a real state update plus
  lane marking, not DevTools `scheduleUpdate`. `detectors.react.test.ts` runs
  every case against React 18 and 19, development and production; keep it so.
- **Compose with other hook clients.** `connectReactDevTools` chains in front
  of existing handlers only while observed, and leaves a pass-through when
  another tool chained on top.
- **Per-commit cost follows React's work, not the tree size.** Observers walk
  with `reconciledOnly` (React keeps `child === alternate.child` for a reused
  subtree) and the churn loop allocates only for reported churn.
  `overhead.experiment.test.ts` measures both against a bare counter observer.
