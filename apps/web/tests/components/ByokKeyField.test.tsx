// @vitest-environment jsdom
import { createRef } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ByokKeyField } from '../../src/components/byok/ByokKeyField';
import { I18nProvider, tForLanguageTag } from '../../src/i18n';

describe('ByokKeyField', () => {
  it('uses Japanese API key placeholders when rendered in ja locale with SettingsDialog labels', () => {
    const t = tForLanguageTag('ja')!;
    render(
      <I18nProvider initial="ja">
        <ByokKeyField
          apiKey=""
          apiKeyConsoleLink={{ host: 'portal.azure.com', url: 'https://portal.azure.com' }}
          apiProtocol="azure"
          inputRef={createRef<HTMLInputElement>()}
          labels={{
            apiHint: t('settings.apiHint'),
            apiKey: t('settings.apiKey'),
            apiKeyCleaned: t('settings.apiKeyCleaned'),
            apiKeyGetLink: t('settings.apiKeyGetLink', { host: 'portal.azure.com' }),
            apiKeyInvalid: t('settings.apiKeyInvalid'),
            hide: t('settings.hide'),
            hideKey: t('settings.hideKey'),
            required: t('settings.required'),
            show: t('settings.show'),
            showKey: t('settings.showKey'),
          }}
          requiresApiKey
          showApiKeyInvalid={false}
          showApiKey={false}
          onBlur={vi.fn()}
          onChange={vi.fn()}
          onFocus={vi.fn()}
          onToggleShowApiKey={vi.fn()}
        />
      </I18nProvider>,
    );

    expect(t('settings.hide')).toBe('隠す');
    expect(screen.getByLabelText(t('settings.apiKey')).getAttribute('placeholder')).toBe('Azure API キー');
  });
});
