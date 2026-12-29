import { expect, it } from 'vitest';
import { languages, translate } from './messages';

const notices = [
  'Please add the attachments again here.',
  'Your prompt could not be transferred. Resubmit it from the homepage.',
  'Your content was kept. The homepage prompt was not added. You can resubmit it from the homepage.',
  'Your prompt was not saved. Copy it before leaving this page.',
  'Your prompt was not found. Paste it here or resubmit it from the homepage.',
  'We could not verify your account. Return to the homepage in this tab and resubmit. Add any attachments again.',
  'Switch back to the original account and workspace to retrieve your prompt.',
  'This prompt expired. Return to the homepage and try again.',
];
const catalogs = import.meta.glob<Record<string, string>>('./super-agent-ui/*.json', { eager: true, import: 'default' });

it.each(languages)('renders landing notices in $locale', ({ locale }) => {
  for (const key of notices) {
    const message = translate(locale, key);
    if (locale === 'en') {
      expect(message).toBe(key);
      continue;
    }
    expect(message.trim()).not.toBe('');
    expect(message).not.toBe(key);
    expect(message).toBe(catalogs[`./super-agent-ui/${locale}.json`][key]);
  }
  if (locale === 'zh-CN') {
    expect(translate(locale, notices[0])).toBe('附件请在这里重新添加。');
    expect(translate(locale, notices[1])).toBe('提示词没能带过来，请回首页重新提交。');
  }
});
