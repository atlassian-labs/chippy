// Chippy's own fiber helpers, retyped against the public `Fiber`. Each module
// declares the slice of the fiber it reads; the public type satisfies every
// slice, so only helpers that return fibers need a narrower signature here.
import * as walk from '../layout-lab/fiber-walk';
import * as subtree from '../avalanche/deletion-subtree';
import type { OwnerChain } from '../chippy-bridge/owner-chain';
import type { Fiber } from './fiber';

type DomNode = Node | Element | null | undefined;

/** The fiber React attached to a DOM node, or null for a node React does not own. */
export const getFiber = walk.getFiber as (node: DomNode) => Fiber | null;

/** The fiber of the node or its closest React-owned DOM ancestor. */
export const getNearestFiber = walk.getNearestFiber as (node: DomNode) => Fiber | null;

/** The closest user component above the node's fiber. */
export const getNearestComponent = walk.getNearestComponent as (node: DomNode) => Fiber | null;

/**
 * The components that created `fiber`: React's debug owners in development,
 * otherwise the rendered parent components. `ownerStackKind` names the chain.
 */
export const getOwnerChainFibers = walk.getOwnerChainFibers as (fiber: Fiber | null | undefined) => OwnerChain<Fiber>;

/** The fibers of `getOwnerChainFibers`, nearest first. */
export const getOwnerFibers = walk.getOwnerFibers as (fiber: Fiber | null | undefined) => Fiber[];

/** The user components above `fiber` along `fiber.return`, nearest first. */
export const getReturnComponentFibers = walk.getReturnComponentFibers as (fiber: Fiber | null | undefined) => Fiber[];

/** The first component fiber in `root`'s subtree, `root` included. */
export const firstComponentInSubtree = subtree.firstComponentInSubtree as (root: Fiber) => Fiber | null;

/** Visits each direct child of `fiber`. */
export const forEachChild = subtree.forEachChild as (fiber: Fiber, visit: (child: Fiber) => void) => void;
