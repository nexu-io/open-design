// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import readme from '../../../README.md?raw';
import chineseReadme from '../../../README.zh-CN.md?raw';
import { I18nProvider } from '../i18n/I18n';
import { setCachedCloudDisklessMode } from '../utils/cloudRuntime';
import {
  savedAutoMultimodalGeneration,
  savedFollowUpBehavior,
  setCachedAutoMultimodalGeneration,
  setFollowUpBehavior,
} from '../utils/superAgentPreferences';
import { SettingsCenter } from './SettingsCenter';

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
  vi.restoreAllMocks();
  setCachedCloudDisklessMode(null);
  localStorage.removeItem('hf-studio-ui-preferences');
  setFollowUpBehavior('steer');
  setCachedAutoMultimodalGeneration(true);
});

it.each([
  { locale: 'zh-CN', heading: '社群', labels: ['飞书群', 'Discord'], document: chineseReadme },
  { locale: 'en', heading: 'Community', labels: ['Discord', 'Feishu group'], document: readme },
] as const)('offers both README invitations in locale order from Help in $locale', ({ locale, heading, labels, document }) => {
  const html = renderToStaticMarkup(
    <I18nProvider initialLocale={locale}>
      <SettingsCenter section="help" onSection={() => {}} openConnections={() => {}} />
    </I18nProvider>,
  );
  const page = new DOMParser().parseFromString(html, 'text/html');
  const section = page.querySelector('section[aria-labelledby="om-community-heading"]');
  expect(section?.querySelector('h2')?.textContent).toBe(heading);
  const links = Array.from(section!.querySelectorAll('a'));
  expect(links.map(link => link.textContent)).toEqual(labels);
  for (const link of links) {
    expect(document).toContain(`href="${link.href}"`);
    expect(link.target).toBe('_blank');
    expect(link.relList.contains('noopener')).toBe(true);
  }
});

it('renders Follow-up behavior in General settings defaulting to Queue and persists Steer changes', async () => {
  localStorage.removeItem('hf-studio-ui-preferences');
  expect(savedFollowUpBehavior()).toBe('queue');

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="en">
          <SettingsCenter section="general" onSection={() => {}} openConnections={() => {}} />
        </I18nProvider>,
      );
    });

    expect(container.textContent).toContain('Follow-ups');
    const trigger = container.querySelector<HTMLElement>('[role="combobox"][aria-label="Follow-up behavior"]')!;
    expect(trigger).toBeTruthy();
    expect(trigger.textContent).toContain('Queue');

    await act(async () => trigger.click());
    const steerOption = [...document.querySelectorAll<HTMLElement>('[role="option"]')].find(
      el => el.textContent?.includes('Steer'),
    )!;
    expect(steerOption).toBeTruthy();
    await act(async () => steerOption.click());

    expect(savedFollowUpBehavior()).toBe('steer');
    expect(trigger.textContent).toContain('Steer');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('defaults Follow-up behavior to Queue across local and cloud modes while honoring an explicit Steer override', () => {
  localStorage.removeItem('hf-studio-ui-preferences');
  setCachedCloudDisklessMode(true);
  expect(savedFollowUpBehavior()).toBe('queue');

  setFollowUpBehavior('steer');
  expect(savedFollowUpBehavior()).toBe('steer');

  localStorage.removeItem('hf-studio-ui-preferences');
  setCachedCloudDisklessMode(false);
  expect(savedFollowUpBehavior()).toBe('queue');
});

it('renders Auto-generate multimodal assets toggle in General settings defaulting to ON and syncs updates with backend', async () => {
  localStorage.removeItem('hf-studio-ui-preferences');
  expect(savedAutoMultimodalGeneration()).toBe(true);

  let serverEnabled = true;
  let failNextPatch = false;
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/cloud-api/super-agent/preferences')) {
      if (init?.method === 'PATCH') {
        if (failNextPatch) {
          return new Response(JSON.stringify({ error: 'Disk full' }), { status: 500 });
        }
        const body = JSON.parse(String(init.body ?? '{}')) as { autoMultimodalGeneration?: boolean };
        serverEnabled = Boolean(body.autoMultimodalGeneration);
        return new Response(JSON.stringify({ preferences: { autoMultimodalGeneration: serverEnabled } }), { status: 200 });
      }
      return new Response(JSON.stringify({ preferences: { autoMultimodalGeneration: serverEnabled } }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SettingsCenter section="general" onSection={() => {}} openConnections={() => {}} />
        </I18nProvider>,
      );
    });

    const toggle = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="自动生成多模态素材"]')!;
    expect(toggle).toBeTruthy();
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    // Turn OFF -> persists to backend
    await act(async () => {
      toggle.click();
    });
    expect(serverEnabled).toBe(false);
    expect(savedAutoMultimodalGeneration()).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');

    // Failed PATCH -> reverts switch cleanly
    failNextPatch = true;
    await act(async () => {
      toggle.click();
    });
    expect(savedAutoMultimodalGeneration()).toBe(false);
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(fetchSpy).toHaveBeenCalledWith(
      '/cloud-api/super-agent/preferences',
      expect.objectContaining({ method: 'PATCH' }),
    );
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('ignores a slow mount GET response that arrives after the user toggles Auto-generate multimodal assets', async () => {
  localStorage.removeItem('hf-studio-ui-preferences');
  expect(savedAutoMultimodalGeneration()).toBe(true);

  let resolveSlowGet!: (res: Response) => void;
  vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/cloud-api/super-agent/preferences')) {
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body ?? '{}')) as { autoMultimodalGeneration?: boolean };
        return Promise.resolve(new Response(JSON.stringify({ preferences: { autoMultimodalGeneration: Boolean(body.autoMultimodalGeneration) } }), { status: 200 }));
      }
      return new Promise<Response>(resolve => {
        resolveSlowGet = resolve;
      });
    }
    return Promise.resolve(new Response(JSON.stringify({}), { status: 200 }));
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SettingsCenter section="general" onSection={() => {}} openConnections={() => {}} />
        </I18nProvider>,
      );
    });

    const toggle = container.querySelector<HTMLButtonElement>('button[role="switch"][aria-label="自动生成多模态素材"]')!;
    expect(toggle.getAttribute('aria-checked')).toBe('true');

    // User toggles OFF while the initial mount GET is still in flight
    await act(async () => {
      toggle.click();
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(savedAutoMultimodalGeneration()).toBe(false);

    // Stale mount GET finally resolves with the old `true` value -> must be ignored
    await act(async () => {
      resolveSlowGet(new Response(JSON.stringify({ preferences: { autoMultimodalGeneration: true } }), { status: 200 }));
      await Promise.resolve();
    });
    expect(toggle.getAttribute('aria-checked')).toBe('false');
    expect(savedAutoMultimodalGeneration()).toBe(false);
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it.each([
  [true, 'OpenDesign'], [false, 'OpenMotion'],
] as const)('uses the correct About identity in cloud mode %s', (cloud, product) => {
  setCachedCloudDisklessMode(cloud);
  const html = renderToStaticMarkup(
    <I18nProvider initialLocale="zh-CN">
      <SettingsCenter section="about" onSection={() => {}} openConnections={() => {}} />
    </I18nProvider>,
  );
  expect(html).toContain(`aria-label="关于 ${product}"`);
  expect(html).toContain(`<h1 class="om-title">关于 ${product}</h1>`);
  expect(html).toContain(`aria-label="${product}"`);
});

it('uses OpenDesign About identity inside the desktop client even when cloud diskless mode is false', () => {
  setCachedCloudDisklessMode(false);
  window.__OPENMOTION_HOST__ = {
    info: async () => ({
      hostKind: 'desktop',
      shellVersion: '1.0.0',
      contractVersion: '1.0.0',
      platform: 'darwin',
      arch: 'arm64',
      releaseChannel: 'stable',
      isPackaged: true,
    }),
    capabilities: async () => [],
    invoke: vi.fn(),
    subscribe: () => () => {},
  };
  try {
    const html = renderToStaticMarkup(
      <I18nProvider initialLocale="zh-CN">
        <SettingsCenter section="about" onSection={() => {}} openConnections={() => {}} />
      </I18nProvider>,
    );
    expect(html).toContain('关于 OpenDesign');
    expect(html).not.toContain('关于 OpenMotion');
  } finally {
    delete window.__OPENMOTION_HOST__;
  }
});

it('falls back to the liveness probe version when the readiness health check fails in cloud mode (OPEND-6661)', async () => {
  setCachedCloudDisklessMode(true);
  const fetchSpy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/motion-api/health')) {
      return new Response(JSON.stringify({ ok: false }), { status: 503 });
    }
    if (url.endsWith('/api/health/live')) {
      return new Response(JSON.stringify({ ok: true, version: '0.0.1' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SettingsCenter section="about" onSection={() => {}} openConnections={() => {}} />
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
    expect(fetchSpy).toHaveBeenCalledWith('/api/health/live');
    expect(container.querySelector('.om-about-identity .om-badge')?.textContent).toBe('版本 0.0.1');
    expect(container.textContent).not.toContain('版本信息不可用');
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

it('omits the About version badge instead of showing Version unavailable when every cloud health probe fails (OPEND-6661)', async () => {
  setCachedCloudDisklessMode(true);
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify({ ok: false }), { status: 503 }));

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SettingsCenter section="about" onSection={() => {}} openConnections={() => {}} />
        </I18nProvider>,
      );
    });
    await act(async () => { await Promise.resolve(); });
    expect(container.textContent).not.toContain('版本信息不可用');
    expect(container.querySelector('.om-about-identity .om-badge')).toBeNull();
  } finally {
    act(() => root.unmount());
    container.remove();
  }
});

function addWebBuildConfig() {
  const cfgScript = document.createElement('script');
  cfgScript.type = 'application/json';
  cfgScript.id = 'openmotion-tracking-config';
  cfgScript.textContent = JSON.stringify({
    enabled: true,
    posthogEnabled: false,
    allowlistEnabled: true,
    locked: true,
    reason: 'cloud',
    tracert: null,
    appVersion: '0.0.1',
    appCommit: 'abc1234',
  });
  document.head.appendChild(cfgScript);
  return cfgScript;
}

it.each(['1.0.0-beta.4', undefined])('separates desktop version %s from the Web Studio build (OPEND-9710)', async shellVersion => {
  setCachedCloudDisklessMode(true);
  const cfgScript = addWebBuildConfig();
  window.__OPENMOTION_HOST__ = {
    info: async () => {
      if (!shellVersion) throw new Error('Host info unavailable');
      return {
        hostKind: 'desktop', shellVersion, contractVersion: '1.0.0', platform: 'darwin',
        arch: 'arm64', releaseChannel: 'test', isPackaged: true,
      };
    },
    capabilities: async () => [],
    invoke: vi.fn(),
    subscribe: () => () => {},
  };
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => Response.json({ version: '0.0.1' }));
  const container = document.createElement('div');
  const root = createRoot(container);
  try {
    await act(async () => root.render(
      <I18nProvider initialLocale="zh-CN">
        <SettingsCenter section="about" onSection={() => {}} openConnections={() => {}} />
      </I18nProvider>,
    ));
    const versions = [...container.querySelectorAll('.om-about-identity .om-badge')].map(badge => badge.textContent);
    expect(versions).toEqual(shellVersion
      ? ['桌面客户端版本 1.0.0-beta.4', 'Web Studio 构建版本 0.0.1 (abc1234)']
      : ['Web Studio 构建版本 0.0.1 (abc1234)']);
  } finally {
    act(() => root.unmount());
    cfgScript.remove();
    delete window.__OPENMOTION_HOST__;
  }
});

it('displays the bootstrap cloud app version immediately on About (OPEND-6661)', async () => {
  setCachedCloudDisklessMode(true);
  const cfgScript = addWebBuildConfig();

  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (url.endsWith('/motion-api/health')) {
      return new Response(JSON.stringify({ ok: false }), { status: 503 });
    }
    if (url.endsWith('/api/health/live')) {
      return new Response(JSON.stringify({ ok: true, version: '0.0.1' }), { status: 200 });
    }
    return new Response(JSON.stringify({}), { status: 200 });
  });

  const container = document.createElement('div');
  document.body.appendChild(container);
  const root = createRoot(container);
  try {
    await act(async () => {
      root.render(
        <I18nProvider initialLocale="zh-CN">
          <SettingsCenter section="about" onSection={() => {}} openConnections={() => {}} />
        </I18nProvider>,
      );
    });
    expect(container.textContent).toContain('版本 0.0.1 (abc1234)');
    expect(container.textContent).not.toContain('版本信息不可用');
  } finally {
    cfgScript.remove();
    container.remove();
  }
});
