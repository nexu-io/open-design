import { providerFailureMessage } from './providerFailureMessage';
import { useEffect, useState } from 'react';
import { Button } from '@open-design/components';
import type { InstanceProviderInfo, InstanceProviderResponse } from '@open-design/contracts';
import { useI18n } from '../../i18n';
import { testApiProvider } from '../../providers/connection-test';
import { fetchProviderModels } from '../../providers/provider-models';

export function InstanceProviderSettings({ selected, onSelect }: {
  selected: boolean;
  onSelect: (provider: InstanceProviderInfo | undefined) => void;
}) {
  const { t } = useI18n();
  const [provider, setProvider] = useState<InstanceProviderInfo | null>(null);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    void fetch('/api/provider/instance', { signal: controller.signal })
      .then(async (response) => response.ok ? await response.json() as InstanceProviderResponse : null)
      .then((result) => { if (!controller.signal.aborted) setProvider(result?.provider ?? null); })
      .catch(() => {});
    return () => controller.abort();
  }, []);
  if (!provider) return null;
  const check = async (models: boolean) => {
    const { protocol, baseUrl, model } = provider;
    const input = { protocol, baseUrl, model, apiKey: '', credentialSource: 'instance' as const };
    setBusy(true);
    setStatus(t(models ? 'settings.fetchModelsRunning' : 'settings.testRunning'));
    try {
      if (models) {
        const result = await fetchProviderModels(input);
        setStatus(result.ok
          ? result.models?.map((model) => model.label ?? model.id).join(', ') || t('settings.fetchModelsSuccess', { count: 0 })
          : providerFailureMessage(t, result, model) ?? t('settings.instanceProviderUnavailable'));
      } else {
        const result = await testApiProvider(input);
        setStatus(result.ok
          ? t('settings.testSuccessApi', { ms: result.latencyMs, sample: result.sample ?? '' })
          : providerFailureMessage(t, result, model) ?? t('settings.instanceProviderUnavailable'));
      }
    } finally {
      setBusy(false);
    }
  };
  return (
    <fieldset>
      <legend>{provider.label}</legend>
      <label>
        <input type="checkbox" checked={selected} onChange={(event) => onSelect(event.target.checked ? provider : undefined)} />
        BYOK OpenCode · {provider.model}
      </label>
      <p>{provider.baseUrl} · {t('settings.apiKey')} ••••{provider.keySuffix}</p>
      <Button disabled={busy} onClick={() => void check(false)}>{t('settings.test')}</Button>
      <Button disabled={busy} onClick={() => void check(true)}>{t('settings.fetchModels')}</Button>
      <p role="status">{status}</p>
    </fieldset>
  );
}
