/**
 * Pack versioning: `schemaVersion` names the pack format a pack was written
 * for, and `minChippy` the oldest Chippy it expects. Neither stops a pack from
 * loading; an older Chippy loads what it can read and says what it left out.
 */

// A named import keeps the rest of package.json out of the bundle.
import { version } from '../../../package.json';

/** The running Chippy: the root package version this bundle was built from. */
export const CHIPPY_VERSION: string = version;

/** The pack format this Chippy reads. */
export const PACK_SCHEMA_VERSION = 1;

/** `MAJOR.MINOR.PATCH`, optionally with a `-prerelease` suffix. */
export const VERSION = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/;

/**
 * Compare two versions that match `VERSION`: negative when `a` is older.
 * A prerelease is older than its release, as in semantic versioning.
 */
export function compareVersions(a: string, b: string): number {
  const left = VERSION.exec(a);
  const right = VERSION.exec(b);
  if (!left || !right) throw new TypeError(`not a version: ${left ? b : a}`);
  for (let index = 1; index <= 3; index += 1) {
    const difference = Number(left[index]) - Number(right[index]);
    if (difference) return difference;
  }
  const [leftPre, rightPre] = [left[4], right[4]];
  if (leftPre === rightPre) return 0;
  if (leftPre === undefined) return 1;
  if (rightPre === undefined) return -1;
  return leftPre.localeCompare(rightPre, 'en', { numeric: true });
}

/** Whether `running` is older than a pack's `minChippy`. */
export function needsNewerChippy(minChippy: string | undefined, running: string = CHIPPY_VERSION): boolean {
  if (minChippy === undefined || !VERSION.test(running)) return false;
  return compareVersions(running, minChippy) < 0;
}
