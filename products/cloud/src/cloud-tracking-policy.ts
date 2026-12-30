import { isCloudBrowserEventAllowed as isCloudBrowserEventAllowedShared } from '../shared/tracking-runtime-config.ts';
import { runtimeEnv } from '../shared/runtime-env.ts';

export function isCloudBrowserEventAllowed(
  raw: unknown,
  env: NodeJS.ProcessEnv = runtimeEnv.source,
): boolean {
  return isCloudBrowserEventAllowedShared(raw, env);
}
