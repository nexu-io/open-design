import { appInfo, type ProductHost } from '../../host.ts';

export async function desktopAppVersion(host: ProductHost): Promise<string | undefined> {
  if (host.surface !== 'desktop' || !host.available(appInfo)) return;
  const result = await host.invoke<{ appVersion?: unknown }>(appInfo, 'getAppInfo');
  if (result.ok && typeof result.data?.appVersion === 'string') return result.data.appVersion.trim() || undefined;
}
