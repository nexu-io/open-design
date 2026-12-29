// @vitest-environment happy-dom
import { clearAuthPendingDraft } from './authRecoveryStore';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { authPrefixes, mountAuthPrefix } from './publicBaseTestUtils';
import { useAssetBrowser } from './AssetBrowser';
import { MediaGenerationHistory } from './MediaGenerationHistory';
import * as accountLogin from './accountLogin';
import * as modalBus from './entitlementModalBus';
import { WorkspaceFrame } from './WorkspaceFrame';
import { WorkspaceChromeContext, type WorkspaceChrome } from './WorkspaceChromeContext';
import { WorkspaceGoogleOneTap } from './WorkspaceGoogleOneTap';
import { MotionGoogleOneTap } from './googleOneTap';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';

vi.mock('./googleOneTap', async importOriginal => ({
  ...await importOriginal<typeof import('./googleOneTap')>(),
  MotionGoogleOneTap: vi.fn(() => null),
}));

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let host: HTMLDivElement;
let root: Root;
beforeEach(() => {
  setCachedCloudDisklessMode(true);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({}, { status: 401 }));
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});

afterEach(() => {
  act(() => root.unmount());
  host.remove();
  setCachedCloudDisklessMode(null);
  clearAuthPendingDraft();
  vi.restoreAllMocks();
});

it.each(authPrefixes)('keeps asset and workspace sign-in on the auth mount "%s"', async prefix => {
  mountAuthPrefix(prefix);
  const queryAndHash = '?next=%2Feditor%2Fdemo%3Fx%3D1%26y%3D2&tab=media#draft';
  const returnTo = '/studios/motion' + queryAndHash;
  history.replaceState(null, '', prefix ? '/studio/motion/' + queryAndHash : returnTo);
  vi.spyOn(modalBus, 'hasEntitlementModalListeners').mockReturnValue(false);
  const build = vi.spyOn(accountLogin, 'buildLoginUrl');
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  let chrome: WorkspaceChrome | null = null;
  function History() {
    const browser = useAssetBrowser({ kind: 'image', active: false });
    return <MediaGenerationHistory active modality="image" browser={{ ...browser, authRequired: true }}
      placeholderJobs={[]} onOpenDetail={vi.fn()} onReusePrompt={vi.fn()} onCancelJob={vi.fn()}
      onViewJob={vi.fn()} onDismissJob={vi.fn()} />;
  }
  await act(async () => root.render(
    <I18nProvider initialLocale="en">
      <WorkspaceFrame projectId="proj-1" waitForSaves={async () => {}} onNavigate={vi.fn()}>
        <WorkspaceChromeContext.Consumer>{value => { chrome = value; return <History />; }}</WorkspaceChromeContext.Consumer>
      </WorkspaceFrame>
    </I18nProvider>,
  ));
  await act(async () => host.querySelector<HTMLButtonElement>('[data-guest-auth-guide] button')!.click());
  await act(async () => chrome!.startGuestSignIn!({ action: 'open_editor' }));
  expect(assign).toHaveBeenCalledTimes(2);
  expect(assign.mock.calls).toEqual(build.mock.results.map(({ value }) => [value]));
  for (const [href] of assign.mock.calls) {
    const login = new URL(String(href), location.origin);
    expect(login.pathname).toBe(prefix + '/auth/login');
    expect(login.searchParams.get('returnTo')).toBe(returnTo);
  }
});

it.each(authPrefixes)('preserves the One Tap recovery URL with and without a callback on "%s"', async prefix => {
  mountAuthPrefix(prefix);
  const returnTo = '/templates?next=%2Feditor%3Fid%3Ddemo#draft';
  history.replaceState(null, '', (prefix ? '/studio' : '') + returnTo);
  const build = vi.spyOn(accountLogin, 'buildLoginUrl');
  const assign = vi.spyOn(location, 'assign').mockImplementation(() => {});
  const navigate = vi.fn();
  for (const navigateToLogin of [undefined, navigate]) {
    const showToast = vi.fn().mockReturnValue(1);
    await act(async () => root.render(
      <I18nProvider initialLocale="en">
        <WorkspaceGoogleOneTap bfBannerVisible={false} hostChrome={false} showToast={showToast}
          dismissToast={vi.fn()} navigateToLogin={navigateToLogin} />
      </I18nProvider>,
    ));
    vi.mocked(MotionGoogleOneTap).mock.calls.at(-1)![0].onError!('Sign-in failed');
    showToast.mock.calls[0]![3].onClick();
  }
  expect(assign).toHaveBeenCalledExactlyOnceWith(build.mock.results[0]!.value);
  expect(navigate).toHaveBeenCalledExactlyOnceWith(build.mock.results[1]!.value);
  for (const target of [assign, navigate]) {
    expect(target).toHaveBeenCalledOnce();
    const login = new URL(String(target.mock.calls[0]![0]), location.origin);
    expect(login.pathname).toBe(prefix + '/auth/login');
    expect(login.searchParams.get('returnTo')).toBe(returnTo);
  }
});
