// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CLOUD_API_PREFIX, LEGACY_API_PREFIX } from '../../../shared/api-paths';
import { I18nProvider } from '../i18n/I18n';
import { OD_SILENT_SIGNIN_OPT_OUT_KEY } from '../utils/accountStorage';
import { safeLocalStorage } from '../utils/safeStorage';
import {
  AssetAccessNoticePage,
  buildAssetAccessLoginHref,
  safeAssetDownloadReturnTo,
} from './AssetAccessNoticePage';
import { readWorkspacePage } from './workspacePageRouting';

const SAMPLE_RETURN_TO = `${LEGACY_API_PREFIX}/assets/1f1d401e-c2ad-46f5-9924-c12e74057b2a/versions/efa95d26-cbbc-4add-b21a-808b697c2cd6/file?download=1`;
const ALIAS_RETURN_TO = `${CLOUD_API_PREFIX}/assets/1f1d401e-c2ad-46f5-9924-c12e74057b2a/versions/efa95d26-cbbc-4add-b21a-808b697c2cd6/file?download=1`;

describe('AssetAccessNoticePage', () => {
  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  afterEach(() => {
    if (root) act(() => root?.unmount());
    container?.remove();
    root = null;
    container = null;
    safeLocalStorage()?.removeItem(OD_SILENT_SIGNIN_OPT_OUT_KEY);
  });

  function renderPage(element: React.ReactElement) {
    container = document.createElement('div');
    document.body.append(container);
    root = createRoot(container);
    act(() => {
      root!.render(<I18nProvider initialLocale="en">{element}</I18nProvider>);
    });
    return container;
  }

  it('validates returnTo strictly to asset file download paths', () => {
    expect(safeAssetDownloadReturnTo(SAMPLE_RETURN_TO)).toBe(SAMPLE_RETURN_TO);
    expect(safeAssetDownloadReturnTo(ALIAS_RETURN_TO)).toBe(ALIAS_RETURN_TO);
    expect(safeAssetDownloadReturnTo('https://evil.example/file')).toBeNull();
    expect(safeAssetDownloadReturnTo('//evil.example/file')).toBeNull();
    expect(safeAssetDownloadReturnTo('/odi')).toBeNull();
    expect(safeAssetDownloadReturnTo(`${LEGACY_API_PREFIX}/assets/a/versions/b/thumbnail`)).toBeNull();
    expect(safeAssetDownloadReturnTo(`${LEGACY_API_PREFIX}/assets/..%2Ffoo/versions/b/file`)).toBeNull();
    expect(safeAssetDownloadReturnTo(`${LEGACY_API_PREFIX}/assets/a/versions/..%2Fb/file`)).toBeNull();
    expect(buildAssetAccessLoginHref('https://evil.example')).toBe('/auth/login?returnTo=%2Fodi');

    safeLocalStorage()?.setItem(OD_SILENT_SIGNIN_OPT_OUT_KEY, '1');
    expect(buildAssetAccessLoginHref(SAMPLE_RETURN_TO)).toBe(
      `/auth/login?returnTo=${encodeURIComponent(SAMPLE_RETURN_TO)}&prompt=login`,
    );
  });

  it('renders open-design-ui sign-in flow and forwards validated returnTo to /auth/login', () => {
    const onExplore = vi.fn();
    const onOpenOdi = vi.fn();
    const onOpenChannels = vi.fn();
    const onNavigateExternal = vi.fn();

    const el = renderPage(
      <AssetAccessNoticePage
        reason="signin"
        returnTo={SAMPLE_RETURN_TO}
        authenticated={false}
        onExplore={onExplore}
        onOpenOdi={onOpenOdi}
        onOpenChannels={onOpenChannels}
        onNavigateExternal={onNavigateExternal}
      />,
    );

    expect(el.textContent).toContain('Sign in to view or download this file');
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button[data-odui-component="button"]')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain('Sign in / Sign up');
    expect(buttons[1].textContent).toContain('Open OpenDesign');

    act(() => buttons[0].click());
    expect(onNavigateExternal).toHaveBeenCalledWith(
      `/auth/login?returnTo=${encodeURIComponent(SAMPLE_RETURN_TO)}`,
    );

    act(() => buttons[1].click());
    expect(onExplore).toHaveBeenCalledOnce();
  });

  it('offers direct download retry when user is already signed in on a signin notice', () => {
    const onNavigateExternal = vi.fn();
    const onOpenOdi = vi.fn();

    const el = renderPage(
      <AssetAccessNoticePage
        reason="signin"
        returnTo={SAMPLE_RETURN_TO}
        authenticated={true}
        onExplore={vi.fn()}
        onOpenOdi={onOpenOdi}
        onOpenChannels={vi.fn()}
        onNavigateExternal={onNavigateExternal}
      />,
    );

    expect(el.textContent).toContain("You're signed in");
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button[data-odui-component="button"]')];
    expect(buttons).toHaveLength(2);
    act(() => buttons[0].click());
    expect(onNavigateExternal).toHaveBeenCalledWith(SAMPLE_RETURN_TO);
    act(() => buttons[1].click());
    expect(onOpenOdi).toHaveBeenCalledOnce();
  });

  it('renders open-design-ui workspace unavailable notice with Odi and Channels actions', () => {
    const onOpenOdi = vi.fn();
    const onOpenChannels = vi.fn();

    const el = renderPage(
      <AssetAccessNoticePage
        reason="unavailable"
        authenticated={true}
        onExplore={vi.fn()}
        onOpenOdi={onOpenOdi}
        onOpenChannels={onOpenChannels}
      />,
    );

    expect(el.textContent).toContain("This file isn't available in your current workspace");
    const buttons = [...el.querySelectorAll<HTMLButtonElement>('button[data-odui-component="button"]')];
    expect(buttons).toHaveLength(2);
    expect(buttons[0].textContent).toContain('Open Studio');
    expect(buttons[1].textContent).toContain('Set up my Odi');

    act(() => buttons[0].click());
    expect(onOpenOdi).toHaveBeenCalledOnce();
    act(() => buttons[1].click());
    expect(onOpenChannels).toHaveBeenCalledOnce();
  });

  it('parses /asset-access route state cleanly via readWorkspacePage', () => {
    const signinPage = readWorkspacePage(
      `?reason=signin&returnTo=${encodeURIComponent(SAMPLE_RETURN_TO)}`,
      '',
      '/asset-access',
    );
    expect(signinPage.notFound).toBe(false);
    expect(signinPage.assetAccess).toBe(true);
    expect(signinPage.assetAccessReason).toBe('signin');
    expect(signinPage.assetAccessReturnTo).toBe(SAMPLE_RETURN_TO);

    const unavailablePage = readWorkspacePage('?reason=unavailable', '', '/asset-access');
    expect(unavailablePage.notFound).toBe(false);
    expect(unavailablePage.assetAccess).toBe(true);
    expect(unavailablePage.assetAccessReason).toBe('unavailable');
  });
});
