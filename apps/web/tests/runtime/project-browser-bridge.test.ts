import { afterEach, describe, expect, it } from 'vitest';
import {
  getProjectBrowser,
  registerProjectBrowser,
  type ProjectBrowserHandle,
} from '../../src/runtime/project-browser-bridge';

describe('project browser bridge', () => {
  const projectId = 'project-browser-bridge-test';
  const tabId = 'tab-browser-bridge-test';

  afterEach(() => registerProjectBrowser(projectId, tabId, null));

  it('registers and resolves a browser handle by project and tab', () => {
    const handle: ProjectBrowserHandle = {
      executeJavaScript: async <T,>(code: string) => code as T,
      getURL: () => 'https://example.com/',
      getTitle: () => 'Example',
      isDesktopWebview: true,
    };

    registerProjectBrowser(projectId, tabId, handle);

    expect(getProjectBrowser(projectId, tabId)).toBe(handle);
    expect(getProjectBrowser(projectId, 'another-tab')).toBeNull();
    expect(getProjectBrowser('another-project', tabId)).toBeNull();
  });

  it('replaces and unregisters a tab handle', () => {
    const first: ProjectBrowserHandle = {
      executeJavaScript: async <T,>() => 1 as T,
      getURL: () => 'about:blank',
      getTitle: () => 'First',
      isDesktopWebview: true,
    };
    const second: ProjectBrowserHandle = {
      executeJavaScript: async <T,>() => 2 as T,
      getURL: () => 'https://example.com/',
      getTitle: () => 'Second',
      isDesktopWebview: true,
    };

    registerProjectBrowser(projectId, tabId, first);
    registerProjectBrowser(projectId, tabId, second);
    expect(getProjectBrowser(projectId, tabId)).toBe(second);

    registerProjectBrowser(projectId, tabId, null);
    expect(getProjectBrowser(projectId, tabId)).toBeNull();
  });
});
