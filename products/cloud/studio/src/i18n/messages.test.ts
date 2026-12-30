import { describe, expect, it } from 'vitest';
import { languages, translate, isKnownMessage, sourceMessage } from './messages';
import { dictionaries, mvpMessages } from './sourceCatalog';
import mvpUi from './mvp-ui.json';
import errorUi from './error-ui.json';
import brandKitUi from './brand-kit-ui.json';
import settingsUi from './settings-ui.json';
import templateUi from './template-ui.json';
import mcpUi from './mcp-ui';
import studioNavigationUi from './studio-navigation-ui.json';
import gameStudioUi from './game-studio-ui.json';
import { gameGenreLabels } from '../../../shared/game-contract';
import editorLoadingUi from './editor-loading-ui.json';
import authRecoveryUi from './auth-recovery-ui.json';
import { mcpFaq } from '../motion/mcpCapabilities';
import { cloudMcpCapabilities, cloudMcpFaq } from '../motion/mcpCloudGuide';
import { creativeStudios } from '../../../shared/studio-catalog';
import { designScenarios } from '../../../shared/design-project';
import { errorNoticeMessage } from '../components/ui/errorNoticeMessage';
import { historyEntryLabel } from './historyMessages';

const superAgentUi = import.meta.glob<Record<string, string>>('./super-agent-ui/*.json', { eager: true, import: 'default' });
const scenarioUi = import.meta.glob<Record<string, string>>('./scenario-ui/*.json', { eager: true, import: 'default' });

describe('editor language resources', () => {
  it('localizes design trash feedback and preserves every result count', () => {
    const messages = [
      'Move "{title}" to trash?',
      'Published public links will stop working. Restoring a design project will not restore its links. Publish again to create new links.',
      'Could not confirm the change. Check the refreshed list before trying again.',
      'Invalid design project list.',
      'Design workspace changed. Reload the library.',
      'Project unavailable or already being updated. Refresh the library.',
      'Design projects can only be restored here.',
      'Restored {restored} items. {failed} failed and {unconfirmed} could not be confirmed. Check the refreshed list.',
      'Completed {completed}. Failed {failed}. Unconfirmed {unconfirmed}. Check the refreshed list.',
      'Permanently deleted {deleted}. Moved to trash {trashed}. Failed {failed}. Unconfirmed {unconfirmed}. Check the refreshed list.',
    ];
    for (const { locale } of languages) {
      if (locale === 'en') continue;
      for (const message of messages) {
        const localized = translate(locale, message);
        expect(localized, locale).not.toBe(message);
        expect(localized.match(/\{\w+\}/g)?.sort()).toEqual(message.match(/\{\w+\}/g)?.sort());
      }
    }
  });

  it('localizes all authentication recovery and embedded sign-in messages in every supported locale', () => {
    const keys = Object.keys(authRecoveryUi['zh-CN']).sort();
    // These form and modal labels include shared core messages outside this resource.
    const embeddedFormLabels = [
      'Email', 'Password', 'Verify', 'and', 'Your name', 'Change', 'Continue', 'Sign in',
      'Continue with', 'Opens provider page', 'Choose a provider on OpenDesign to continue.',
      'Verification code', 'Enter the verification code sent to your email.', 'Resend code',
      'Hide password', 'Show password', 'Start again', 'Set password', 'Create account',
      'Continue on OpenDesign', 'By continuing, you agree to the', 'Terms of Service', 'Privacy Policy',
      'Close', 'Welcome to OpenDesign', 'Turn your ideas into designs.', 'Connecting…',
      'Sign-in failed. Please try again or choose another sign-in method.',
      'Email sign-in continues on OpenDesign.', 'Google may open an account selection or provider window.',
    ];
    for (const { locale } of languages) {
      if (locale === 'en') continue;
      const entries: Record<string, string> = authRecoveryUi[locale];
      expect(Object.keys(entries).sort(), locale).toEqual(keys);
      for (const [message, translation] of Object.entries(entries)) {
        expect(translation.trim(), `${locale}: ${message}`).not.toBe('');
        expect(translation, `${locale}: ${message}`).not.toBe(message);
        expect(translate(locale, message), `${locale}: ${message}`).not.toBe(message);
      }
      for (const message of embeddedFormLabels) {
        expect(translate(locale, message).trim(), `${locale}: ${message}`).not.toBe('');
        expect(translate(locale, message), `${locale}: ${message}`).not.toBe(message);
      }
    }
  });

  it('uses the generation offer upgrade label only in locales that need different copy', () => {
    for (const { locale } of languages) {
      const upgrade = translate(locale, 'Upgrade');
      expect(translate(locale, 'Upgrade', undefined, 'generation offer')).toBe(locale === 'zh-CN' ? '立即升级' : upgrade);
    }
    expect(translate('zh-CN', 'Upgrade')).toBe('升级');
    expect(translate('zh-CN', 'Upgrade to Plus')).toBe('升级到 Plus');
    expect(translate('zh-CN', 'Upgrade to Plus', undefined, 'subscription offer')).toBe('立即升级');
  });

  it('keeps the Explore play cue separate from the leaderboard label', () => {
    expect(translate('zh-CN', 'Play now', undefined, 'Explore game')).toBe('立刻试玩');
    expect(translate('en', 'Play', undefined, 'game')).toBe('Play');
    expect(translate('zh-CN', 'Play', undefined, 'game')).toBe('试玩');
  });

  it('uses 二创 for game studio Remix in zh-CN without altering shared Remix labels', () => {
    expect(translate('en', 'Remix', undefined, 'game')).toBe('Remix');
    expect(translate('zh-CN', 'Remix', undefined, 'game')).toBe('二创');
    expect(translate('zh-CN', 'Remix')).toBe('做同款');
    expect(translate('zh-CN', 'Remix · {title}', { title: '黄金矿工' })).toBe('二创 · 黄金矿工');
    expect(translate('en', 'Surprise me', undefined, 'game')).toBe('Surprise me');
    expect(translate('zh-CN', 'Surprise me', undefined, 'game')).toBe('随机试玩');
    for (const { locale } of languages) {
      if (locale === 'en' || locale === 'zh-CN') continue;
      expect(translate(locale, 'Remix', undefined, 'game'), locale).toBe(translate(locale, 'Remix'));
      expect(translate(locale, 'Surprise me', undefined, 'game'), locale).toBe(translate(locale, 'Surprise me'));
    }
  });

  it('keeps Studio navigation and handbook messages complete in each supported locale', () => {
    const keys = Object.keys(studioNavigationUi['zh-CN']).sort();
    for (const { locale } of languages) {
      if (locale === 'en') continue;
      const entries = studioNavigationUi[locale];
      expect(Object.keys(entries).sort(), locale).toEqual(keys);
      for (const [message, translation] of Object.entries(entries)) {
        expect(translation.trim(), `${locale}: ${message}`).not.toBe('');
        expect(translation.match(/openmotion_\w+/g) ?? []).toEqual(message.match(/openmotion_\w+/g) ?? []);
        const placeholders = (text: string) => [...text.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
        expect(placeholders(translation), `${locale}: ${message}`).toEqual(placeholders(message));
      }
      for (const label of [...creativeStudios.map(studio => studio.title), 'Marketing Studio', 'More Studio']) {
        const translated = translate(locale, label);
        expect(translated.trim(), `${locale}: ${label}`).not.toBe('');
        // Brand proper noun OpenAds stays "OpenAds" in non-Chinese locales and localizes to "广告工作室" in zh-CN.
        if (label !== 'OpenAds' || locale === 'zh-CN') {
          expect(translated, `${locale}: ${label}`).not.toBe(label);
        }
      }
    }
  });

  it('keeps studio-navigation-ui free of untranslated English placeholders, clobbered base keys, and superseded playstyle keys', () => {
    // Only true brand terms and verified target-language cognates may match the English source key.
    const allowedIdentical: Record<string, Set<string>> = {
      '*': new Set(['OpenDesign API Key', 'OpenAds']),
      de: new Set(['Studios', 'Transparent', 'Details', 'Workflows', 'Inpaint', 'Team']),
      fr: new Set(['Studios', 'Transparent', 'Documentation', 'FAQ']),
      es: new Set(['Popular', 'Roles', 'Personal']),
      'pt-BR': new Set(['Popular', 'Zoom 100%']),
    };
    const supersededKeys = [
      'Text to image', 'Character consistency', 'Multi-shot narrative', 'Extend video',
      'Shot reference', 'Multi-image fusion', 'Inpainting', '4K Upscale',
      'Batch set', 'Lipsync', '4K video upscale', 'Keyframes',
    ];
    for (const { locale } of languages) {
      if (locale === 'en') continue;
      const entries = studioNavigationUi[locale];
      const base = dictionaries[locale];
      for (const dead of supersededKeys) {
        expect(Object.hasOwn(entries, dead), `${locale}: superseded key ${dead}`).toBe(false);
      }
      for (const [message, translation] of Object.entries(entries)) {
        const permitted = allowedIdentical['*'].has(message) || Boolean(allowedIdentical[locale]?.has(message));
        if (!permitted) {
          expect(translation, `${locale}: untranslated "${message}"`).not.toBe(message);
        }
        // Never allow an untranslated English placeholder to overwrite a translated base dictionary entry.
        const baseValue = base[message];
        if (typeof baseValue === 'string' && baseValue !== message) {
          expect(translation, `${locale}: clobbered base "${message}"`).not.toBe(message);
        }
      }
      // Verify prompt-only history action resolves to studio-navigation-ui rather than a dead Sound Studio override.
      expect(translate(locale, 'Reuse prompt'), `${locale}: Reuse prompt`).toBe(entries['Reuse prompt']);
    }
  });

  it('localizes the component placement example and preserves the public field names', () => {
    const prompt = cloudMcpCapabilities.find(item => item.id === 'motion-components')!.prompt;
    for (const { locale } of languages.filter(language => language.locale !== 'en')) {
      const translation = translate(locale, prompt);
      expect(translation, locale).not.toBe(prompt);
      for (const field of ['hostFile', 'baseVersion', 'compositionFile']) expect(translation, locale).toContain(field);
    }
  });

  it('translates the active local and cloud recreation answers across supported locales', () => {
    const answers = [mcpFaq, cloudMcpFaq].map(faq => faq.find(([question]) => question === 'Can I recreate a reference video?')![1]);
    expect(new Set(answers).size).toBe(2);
    for (const { locale } of languages.filter(language => language.locale !== 'en')) {
      const messages = mcpUi[locale as keyof typeof mcpUi] as Record<string, string>;
      expect(Object.keys(messages).filter(key => key.startsWith('Yes. Give your Agent the reference and your brand.')).sort(), locale).toEqual([...answers].sort());
      for (const answer of answers) {
        expect(messages[answer]?.trim(), locale).toBeTruthy();
        expect(translate(locale, answer), locale).toBe(messages[answer]);
        expect(translate(locale, answer), locale).not.toBe(answer);
      }
    }
  });

  it('localizes the storyboard review FAQ in every supported non-English locale', () => {
    const entry = mcpFaq.find(([question]) => question === 'How do I review a storyboard or creative direction?')!;
    for (const { locale } of languages.filter(language => language.locale !== 'en')) {
      for (const message of entry) expect(translate(locale, message), locale).not.toBe(message);
    }
  });

  it('offers the eleven requested languages and a complete vocabulary in each dictionary', () => {
    expect(languages.map(language => language.locale)).toEqual(['en', 'zh-CN', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt-BR', 'it', 'tr']);
    const keys = Object.keys(dictionaries['zh-CN']).sort();
    for (const [locale, dictionary] of Object.entries(dictionaries)) {
      expect(Object.keys(dictionary).sort(), locale).toEqual(keys);
      for (const [source, value] of Object.entries(dictionary)) {
        const placeholders = (message: string) => [...message.matchAll(/\{(\w+)\}/g)].map(match => match[1]).sort();
        for (const message of typeof value === 'string' ? [value] : Object.values(value)) {
          expect(message?.trim(), `${locale}: ${source}`).toBeTruthy();
          expect(placeholders(message!), `${locale}: ${source}`).toEqual(placeholders(source));
        }
      }
    }
  });

  it('selects Russian and German plural forms, including zero and fractional counts', () => {
    expect(translate('ru', '{count} files', { count: 1 })).toBe('1 файл');
    expect(translate('ru', '{count} files', { count: 2 })).toBe('2 файла');
    expect(translate('ru', '{count} files', { count: 5 })).toBe('5 файлов');
    expect(translate('ru', '{count} files', { count: 21 })).toBe('21 файл');
    expect(translate('ru', '{count} files', { count: 0 })).toBe('0 файлов');
    expect(translate('ru', '{count} files', { count: 1.5 })).toBe('1.5 файла');
    expect(translate('de', '{count} files', { count: 1 })).toBe('1 Datei');
    expect(translate('de', '{count} files', { count: 2 })).toBe('2 Dateien');
  });

  it('preserves authored interpolation values and unknown diagnostics across languages', () => {
    for (const { locale } of languages) {
      expect(translate(locale, 'Download {value0}', { value0: 'Preview.mp4' }), locale).toContain('Preview.mp4');
      expect(translate(locale, 'Unrecognized provider diagnostic: /assets/原稿.png')).toBe('Unrecognized provider diagnostic: /assets/原稿.png');
    }
  });

  it('localizes Prism cache warnings while retaining the original failure diagnostic', () => {
    for (const { locale } of languages) {
      const diagnostic = 'HTTP 503: /templates/原稿';
      expect(translate(locale, `模板更新失败，使用已缓存目录：${diagnostic}`)).toBe(translate(locale, 'Template update failed; using cached catalogue: {message}', { message: diagnostic }));
      expect(translate(locale, '模板缓存不可用，重新下载')).toBe(translate(locale, 'Template cache unavailable; downloading again'));
    }
  });
});

it('keeps Chinese additions interpolated and preserves fallback for unexposed advanced controls', () => {
  const otherLocales = languages.filter(language => language.locale !== 'zh-CN').map(({ locale }) => {
    const entries = [errorUi, brandKitUi, templateUi, settingsUi].map(resource =>
      resource[locale as keyof typeof resource]);
    const additions: Record<string, string> = Object.assign(
      {},
      ...entries,
      scenarioUi[`./scenario-ui/${locale}.json`],
      superAgentUi[`./super-agent-ui/${locale}.json`],
    );
    return { locale, additions };
  });
  for (const [source, translated] of Object.entries(mvpMessages['zh-CN']!)) {
    expect(isKnownMessage(source)).toBe(true);
    expect(typeof translated).toBe('string');
    const values = Object.fromEntries([...source.matchAll(/\{(\w+)\}/g)].map(match => [match[1], 'sample']));
    expect(translate('zh-CN', source, values)).not.toMatch(/\{\w+\}/);
    for (const { locale, additions } of otherLocales) {
      if (!additions[source] && !mvpMessages[locale]?.[source] && (locale === 'en' || !dictionaries[locale]?.[source])) expect(translate(locale, source, values)).toBe(translate('en', source, values));
    }
  }
});

it('covers phase-one additions in all nine other languages without losing placeholders', () => {
  const keys = Object.keys(mvpUi.de).sort();
  expect(Object.keys(mvpUi).sort()).toEqual(languages.map(l => l.locale).filter(l => l !== 'en' && l !== 'zh-CN').sort());
  for (const [locale, messages] of Object.entries(mvpUi)) {
    expect(Object.keys(messages).sort(), locale).toEqual(keys);
    for (const [source, value] of Object.entries(messages)) {
      expect(value.trim(), `${locale}: ${source}`).toBeTruthy();
      const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(match => match[0]).sort();
      expect(placeholders(value), `${locale}: ${source}`).toEqual(placeholders(source));
    }
  }
});

it('recognizes error additions before reverse lookup and preserves their specific guidance', () => {
  for (const [locale, messages] of Object.entries(errorUi)) for (const [source, value] of Object.entries(messages)) {
    expect(isKnownMessage(source), source).toBe(true);
    expect(sourceMessage(source), source).toBe(source);
    expect(translate('en', source), source).toBe(source);
    expect(translate(locale as keyof typeof errorUi, source), `${locale}: ${source}`).toBe(value);
    expect([...value.matchAll(/\{\w+\}/g)].map(m => m[0]).sort()).toEqual([...source.matchAll(/\{\w+\}/g)].map(m => m[0]).sort());
  }
  const guidance = 'Please wait 30 seconds before exporting diagnostics again.';
  expect(errorNoticeMessage(guidance)).toBe(guidance);
});

it('covers preparation and import feedback in every supported language', () => {
  const messages = [
    'Rendering component', 'Media components', 'Media processing', 'Media inspection',
    'Waiting to prepare', 'Waiting for shared download', 'Downloading', 'Verifying download',
    'Extracting', 'Checking component', 'Ready', 'Preparation failed',
    'Video components are not ready. Check preparation status.',
    'Media components are preparing. Selected files are kept for retry.',
    'Files waiting for import: {count}', 'Preparing video features', 'Video export is not ready',
    'You can keep editing', 'View progress', 'Video preparation', 'Technical details',
    'Preparation progress unavailable', 'Your files are ready to import', 'Continue import',
    'Download verification failed. Retry the download.',
    'Not enough disk space. Free some space and retry.',
    'Cannot write the preparation cache. Check folder permissions.',
    'This platform needs compatible video components.',
    'Download failed. Check your connection and retry.',
    'About {seconds}s remaining', 'Download attempt {attempt}/{total}',
    'Download timed out after automatic retries. Check your connection and retry.',
    'The component could not be prepared. Retry or inspect the details.',
    'Name cannot contain slashes or two consecutive dots.',
  ];
  for (const { locale } of languages.filter(l => l.locale !== 'en')) for (const message of messages) {
    expect(translate(locale, message), `${locale}: ${message}`).not.toBe(message);
  }
  expect(translate('en', '{count} active effects', { count: 1 })).toBe('1 active effect');
});

it('uses the current Chinese project terminology in every resource layer', () => {
  const messages = { ...dictionaries['zh-CN'], ...mvpMessages['zh-CN'], ...errorUi['zh-CN'] };
  for (const [source, value] of Object.entries(messages)) {
    for (const text of typeof value === 'string' ? [value] : Object.values(value)) expect(text, source).not.toContain('工程');
  }
});

it('uses editing actions rather than unrelated noun meanings for common controls', () => {
  expect(translate('de', 'Retry')).toBe('Erneut versuchen');
  expect(translate('ja', 'Apply')).toBe('適用');
  expect(translate('fr', 'Apply')).toBe('Appliquer');
  expect(translate('tr', 'Apply')).toBe('Uygula');
  expect(translate('ko', 'Fit')).toBe('화면에 맞추기');
  expect(translate('it', 'Draft')).toBe('Bozza');
  for (const key of ['Initializing', 'Preparing', 'Encoding', 'Play forward', 'Save project name', 'Rename project', 'Create project']) {
    expect(translate('de', key), key).not.toBe(key);
  }
});

it('localizes audited controls and history without translating authored names', () => {
  expect(translate('de', 'Undo')).toBe('Rückgängig');
  expect(translate('ru', 'Align left')).toBe('По левому краю');
  expect(translate('ja', 'Expand')).toBe('展開');
  for (const { locale } of languages.filter(l => l.locale !== 'en')) {
    const t = (message: string, values?: Record<string, string | number>) => translate(locale, message, values);
    for (const key of ['Expand left panel', 'Split', 'Import files', 'Took {value0}', 'Edit layer style', 'Move timeline clips']) {
      expect(t(key), `${locale}: ${key}`).not.toBe(key);
    }
    expect(historyEntryLabel('Hide track 2', t)).toContain('2');
    expect(historyEntryLabel('Hide track 2', t)).not.toBe('Hide track 2');
    expect(historyEntryLabel('Undid: Move timeline clips', t)).toContain(t('Move timeline clips'));
    expect(historyEntryLabel('Add block: My Custom Title', t)).toContain('My Custom Title');
    expect(historyEntryLabel('My authored version name', t)).toBe('My authored version name');
  }
});

it('localizes game template filters across all supported locales', () => {
  expect(gameGenreLabels.story).toBe('Visual novel');
  expect(translate('en', gameGenreLabels.story)).toBe('Visual novel');
  expect(translate('zh-CN', gameGenreLabels.story)).toBe('视觉小说');
  expect(translate('ja', gameGenreLabels.story)).toBe('ビジュアルノベル');
  expect(translate('en', 'Top earning')).toBe('Top earning');
  expect(translate('zh-CN', 'Top earning')).toBe('TOP赚钱');
  for (const { locale } of languages.filter(language => language.locale !== 'en')) {
    const entries = gameStudioUi[locale as keyof typeof gameStudioUi] as Record<string, string>;
    for (const label of [...Object.values(gameGenreLabels), 'Top earning']) {
      expect(entries[label]?.trim(), `${locale}: ${label}`).toBeTruthy();
      expect(translate(locale, label), `${locale}: ${label}`).toBe(entries[label]);
    }
  }
});

it('keeps editor asset-loading messages complete and placeholder-safe across all locales', () => {
  const keys = Object.keys(editorLoadingUi['zh-CN']).sort();
  for (const { locale } of languages) {
    if (locale === 'en') continue;
    const entries = editorLoadingUi[locale];
    expect(Object.keys(entries).sort(), locale).toEqual(keys);
    for (const [source, translation] of Object.entries(entries)) {
      expect(translation.trim(), `${locale}: ${source}`).not.toBe('');
      if (locale === 'zh-CN') expect(translation, source).not.toContain('工程');
      const placeholders = (text: string) => [...text.matchAll(/\{\w+\}/g)].map(m => m[0]).sort();
      expect(placeholders(translation), `${locale}: ${source}`).toEqual(placeholders(source));
    }
  }
});

it('localizes the game, design and workflow browsing entry points', () => {
  for (const { locale } of languages) {
    if (locale === 'en') continue;
    for (const label of ['Explore games', 'Open Game Studio', 'Design Studio', 'Workflows', 'Continue in Super Agent']) {
      expect(isKnownMessage(label), label).toBe(true);
      const entries = label === 'Continue in Super Agent' ? gameStudioUi[locale] : studioNavigationUi[locale];
      const translated = (entries as Record<string, string>)[label];
      expect(translated?.trim(), `${locale}: ${label}`).toBeTruthy();
      expect(translate(locale, label), `${locale}: ${label}`).toBe(translated);
    }
  }
});

it('localizes all Design Studio quick-example prompts in every supported locale', () => {
  const examples = designScenarios.flatMap(scenario => scenario.examples);
  expect(examples.length).toBeGreaterThanOrEqual(14);
  for (const { locale } of languages) {
    if (locale === 'en') continue;
    for (const example of examples) {
      const translated = translate(locale, example);
      expect(translated.trim(), `${locale}: ${example}`).not.toBe('');
      expect(translated, `${locale}: ${example}`).not.toBe(example);
    }
  }
});
