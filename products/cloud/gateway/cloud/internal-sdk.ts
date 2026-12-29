/**
 * Loader for the internal cloud SDKs (`@powerformer-internal/pilot-sdk` and `@powerformer-internal/shelf-sdk`).
 *
 * Both packages come from a private registry and are declared as optional dependencies, so a public source
 * checkout installs and runs without them. Only the cloud deployment talks to Pilot and Shelf: CI, cloud images
 * and the source-update publisher install them through `scripts/warp-npm-ci.mjs` or `scripts/cloud-npm-ci.sh`,
 * which fail when either package is missing after installation.
 *
 * Code must load the SDKs through this module (never a static value import), so local mode never touches them and
 * a cloud process without them fails with an actionable message instead of an opaque module resolution error.
 */
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

export const INTERNAL_SDK_PACKAGES = ['@powerformer-internal/pilot-sdk', '@powerformer-internal/shelf-sdk'] as const;
export type InternalSdkPackage = typeof INTERNAL_SDK_PACKAGES[number];

const INTERNAL_SDK_INSTALL_HINT =
  'It is an optional dependency installed only for cloud deployments; install it with scripts/cloud-npm-ci.sh (or scripts/warp-npm-ci.mjs in CI).';

export class InternalSdkMissingError extends Error {
  readonly code = 'INTERNAL_SDK_MISSING';
  readonly packageName: InternalSdkPackage;
  constructor(packageName: InternalSdkPackage, options?: { cause?: unknown }) {
    super(`${packageName} is not installed. ${INTERNAL_SDK_INSTALL_HINT}`, options);
    this.name = 'InternalSdkMissingError';
    this.packageName = packageName;
  }
}

const require = createRequire(import.meta.url);

/** Resolves the SDK's ESM entry; `resolve` is injectable so tests can simulate a public installation. */
export function resolveInternalSdk(
  name: InternalSdkPackage,
  resolve: (specifier: string) => string = specifier => import.meta.resolve(specifier),
): string {
  try {
    return fileURLToPath(resolve(name));
  } catch (error) {
    throw new InternalSdkMissingError(name, { cause: error });
  }
}

export function isInternalSdkInstalled(
  name: InternalSdkPackage,
  resolve?: (specifier: string) => string,
): boolean {
  try {
    resolveInternalSdk(name, resolve);
    return true;
  } catch (error) {
    if (error instanceof InternalSdkMissingError) return false;
    throw error;
  }
}

export function loadPilotSdk(): typeof import('@powerformer-internal/pilot-sdk') {
  return require(resolveInternalSdk('@powerformer-internal/pilot-sdk'));
}

export function loadShelfSdkModule(): typeof import('@powerformer-internal/shelf-sdk') {
  return require(resolveInternalSdk('@powerformer-internal/shelf-sdk'));
}

/**
 * Cloud startup check: a cloud deployment that configures Pilot or Shelf (and every production cloud
 * deployment) must have both SDKs installed. Returns the missing packages so the caller can fail closed.
 */
export function missingInternalSdks(resolve?: (specifier: string) => string): InternalSdkPackage[] {
  return INTERNAL_SDK_PACKAGES.filter(name => !isInternalSdkInstalled(name, resolve));
}

/**
 * The internal Pilot/Shelf SDKs are optional dependencies so public source installations work without the private
 * registry. A cloud deployment that uses Pilot or Shelf, and every production cloud deployment, fails closed at
 * startup when they are missing instead of failing on the first conversation or game file request.
 */
export function assertCloudInternalSdks(
  { cloud, required }: { cloud: boolean; required: boolean },
  resolve?: (specifier: string) => string,
): void {
  if (!cloud || !required) return;
  const missing = missingInternalSdks(resolve);
  if (missing.length) {
    throw new Error(`INVALID_CONFIG: cloud mode requires ${missing.join(' and ')}. ${INTERNAL_SDK_INSTALL_HINT}`);
  }
}
