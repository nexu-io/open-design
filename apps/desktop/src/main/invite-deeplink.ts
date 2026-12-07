import { takeLaunchOpenUrls } from "@open-design/launcher-proto";
import { app } from "electron";
import {
  INVITE_DEEPLINK_SCHEME,
  createInviteDeeplinkDispatcher,
  continueInviteFromUrl,
  findDeeplinkArg,
  planProtocolClientRegistration,
  type InviteDeeplinkDeps,
} from "./invite-deeplink-core.js";

// Desktop side of the invite hand-off ("桌面唤起", C's lane in the B-C invite
// contract). The cloud web app accepts the invite, then opens
// `opendesign://workspace/invite/continue?...&nonce=...` to wake this client. We
// register the scheme and route the deeplink to the daemon, which consumes the
// one-time continuation on B with the signed-in vela session; the client then
// focuses and the web re-reads the context to switch into the team workspace.
//
// The same scheme also carries `opendesign://workspace/open` — the cloud
// device-activation page's post-sign-in hand-off. That one is payload-free and
// only refocuses the client (see `isWorkspaceOpenDeeplink`), so the caller's
// `focus` dep is the whole feature there; it must go through
// `focusDesktopForDeeplink` rather than any window-list guess.

export {
  continueInviteFromUrl,
  createInviteDeeplinkDispatcher,
  findDeeplinkArg,
  planProtocolClientRegistration,
  INVITE_DEEPLINK_SCHEME,
  type InviteDeeplinkDeps,
} from "./invite-deeplink-core.js";

const deeplinkDispatcher = createInviteDeeplinkDispatcher();
let secondInstanceHandlerRegistered = false;

/**
 * Take over from the synchronous packaged entry, which can receive the cold
 * Apple event while Electron is still importing this module. Source runs have
 * no entry buffer, and plain Node imports have no Electron app.
 */
function attachOpenUrlListenerWhenHosted(): void {
  if (process.platform !== "darwin" || typeof app?.on !== "function") return;
  for (const url of takeLaunchOpenUrls()) deeplinkDispatcher.dispatch(url);
  app.on("open-url", (event, url) => {
    event.preventDefault();
    deeplinkDispatcher.dispatch(url);
  });
}

attachOpenUrlListenerWhenHosted();

export function dispatchInviteDeeplink(url: string | null): void {
  deeplinkDispatcher.dispatch(url);
}

export function pendingInviteDeeplinks(): string[] {
  return deeplinkDispatcher.pendingUrls();
}

/**
 * Register the `opendesign://` scheme and wire the OS deeplink events to
 * {@link continueInviteFromUrl}. macOS delivers via `open-url`; Windows/Linux via
 * a second-instance argv (requires the single-instance lock the app already
 * holds). Explicit startup arguments can also carry a link on any platform.
 * Call the returned function once the main window can be focused.
 *
 * Claiming the scheme with the OS is gated by
 * {@link planProtocolClientRegistration}; the dispatcher wiring below is not,
 * so a source/dev run still handles a deeplink handed to it directly.
 */
export function registerInviteDeeplink(deps: InviteDeeplinkDeps): () => void {
  const registration = planProtocolClientRegistration({
    isPackaged: app?.isPackaged === true,
    platform: process.platform,
    protocolClientPath: deps.protocolClientPath,
  });
  if (registration.register) {
    if (registration.clientPath) {
      app.setAsDefaultProtocolClient(INVITE_DEEPLINK_SCHEME, registration.clientPath);
    } else {
      app.setAsDefaultProtocolClient(INVITE_DEEPLINK_SCHEME);
    }
  }
  if (!secondInstanceHandlerRegistered) {
    secondInstanceHandlerRegistered = true;
    app.on("second-instance", (_event, argv) => {
      deeplinkDispatcher.dispatch(findDeeplinkArg(argv));
    });
  }

  const nativeUrls = new Set(pendingInviteDeeplinks());
  for (const url of process.argv) {
    if (url.startsWith(`${INVITE_DEEPLINK_SCHEME}://`) && !nativeUrls.has(url)) {
      deeplinkDispatcher.dispatch(url);
    }
  }
  return () => deeplinkDispatcher.setDeps(deps);
}
