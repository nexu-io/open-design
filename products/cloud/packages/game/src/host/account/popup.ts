import { linkSignInSignal } from './signInSignal.ts';
import type { HostCapabilityDescriptor, SignInRequest, UniversalHostBridge } from '@opendesignai/contracts';
import { withInvokeOptions, type ShellSdk } from '@opendesignai/shell-sdk';
import type { PopupSignIn } from './session.ts';

// chrome@1 1.1 added `popup` to requestSignIn. A 1.0 shell ignores it and leaves the page.
export function offersPopupSignIn(capabilities: readonly HostCapabilityDescriptor[]) {
  return capabilities.some(({ name, version, status }) => {
    const minor = /^1\.(\d+)\.\d+/.exec(version)?.[1];
    return name === 'chrome' && status !== 'unavailable' && minor !== undefined && Number(minor) >= 1;
  });
}

export async function createPopupSignIn(bridge: UniversalHostBridge, sdk: ShellSdk, mount: AbortSignal): Promise<PopupSignIn | undefined> {
  let capabilities: unknown;
  try {
    capabilities = await bridge.capabilities();
  } catch {
    // fail-open: Without a capability list the guest keeps the full-page sign-in.
    return;
  }
  mount.throwIfAborted();
  if (!Array.isArray(capabilities) || !offersPopupSignIn(capabilities)) return;
  return async (request, signal) => {
    // The installed contract predates `popup`. The shell forwards the field unchanged.
    const params: SignInRequest & { popup: true } = { ...request, popup: true };
    const link = linkSignInSignal(mount, signal);
    try {
      return await withInvokeOptions(sdk, { signal: link.signal }).chrome.requestSignIn(params);
    } finally {
      link.cleanup();
    }
  };
}
