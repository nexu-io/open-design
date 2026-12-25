import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveSystemLocale } from '../../src/i18n';
import {
  localizePluginChrome,
  localizePluginDisplayValue,
  localizePluginInputLabel,
} from '../../src/i18n/plugin-content';
import { en } from '../../src/i18n/locales/en';
import { id } from '../../src/i18n/locales/id';
import { zhCN } from '../../src/i18n/locales/zh-CN';
import { zhTW } from '../../src/i18n/locales/zh-TW';
import { LOCALES, LOCALE_LABEL, type Dict, type Locale } from '../../src/i18n/types';

const EXPECTED_LOCALES = ['en', 'id', 'de', 'zh-CN', 'zh-TW', 'pt-BR', 'es-ES', 'ru', 'fa', 'ar', 'ja', 'ko', 'pl', 'hu', 'fr', 'uk', 'tr', 'th', 'it'];

function placeholders(value: string): string[] {
  const names: string[] = [];
  for (const match of value.matchAll(/\{(\w+)\}/g)) {
    if (match[1]) {
      names.push(match[1]);
    }
  }
  return names.sort();
}

async function loadDict(locale: Locale): Promise<Dict> {
  const module = await import(`../../src/i18n/locales/${locale}.ts`);
  const dict = Object.values(module).find((value): value is Dict => {
    return Boolean(value) && typeof value === 'object';
  });
  if (!dict) {
    throw new Error(`No dictionary export found for locale ${locale}`);
  }
  return dict;
}

function explicitLocaleKeys(locale: Locale): string[] {
  const source = readFileSync(new URL(`../../src/i18n/locales/${locale}.ts`, import.meta.url), 'utf8');
  return Array.from(source.matchAll(/^\s*['"]([^'"]+)['"]:/gm), (match) => match[1] ?? '').filter(Boolean);
}

describe('i18n locales', () => {
  it('localizes the home invitation entry and member tooltip in every language', async () => {
    const keys = ['homeInvite.banner', 'homeInvite.invite', 'homeInvite.dismiss', 'homeInvite.sent', 'workspaceInvite.teamPlanBody'] as const;
    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      for (const key of keys) {
        expect(dict[key], `${locale}.${key}`).toBeTruthy();
        expect(placeholders(dict[key]), `${locale}.${key} placeholders`).toEqual(placeholders(en[key]));
        if (locale !== 'en') expect(dict[key], `${locale}.${key}`).not.toBe(en[key]);
      }
    }
  });
  it('localizes the OpenCode Zen outdated-runtime guidance in every non-English language', async () => {
    const keys = ['settings.testAgentZenOutdatedByok', 'settings.testAgentZenOutdatedCli'] as const;
    for (const locale of LOCALES) {
      if (locale === 'en') continue;
      const dict = await loadDict(locale);
      for (const key of keys) {
        expect(dict[key], `${locale}.${key}`).toBeTruthy();
        expect(dict[key], `${locale}.${key}`).not.toBe(en[key]);
        expect(placeholders(dict[key]), `${locale}.${key} placeholders`).toEqual(placeholders(en[key]));
      }
    }
  });
  it('resolves the initial locale from browser language preferences', () => {
    expect(resolveSystemLocale(['zh-Hans-CN', 'en-US'])).toBe('zh-CN');
    expect(resolveSystemLocale(['zh-Hant-HK', 'en-US'])).toBe('zh-TW');
    expect(resolveSystemLocale(['pt-PT', 'en-US'])).toBe('pt-BR');
    expect(resolveSystemLocale(['es-MX', 'en-US'])).toBe('es-ES');
    expect(resolveSystemLocale(['nl-NL', 'en-US'])).toBe('en');
    expect(resolveSystemLocale(['nl-NL'])).toBeNull();
  });

  it('registers every supported locale in the language menu', () => {
    expect(LOCALES).toEqual(EXPECTED_LOCALES);
    expect((LOCALE_LABEL as Record<string, string>).id).toBe('Bahasa Indonesia');
    expect((LOCALE_LABEL as Record<string, string>).de).toBe('Deutsch');
    expect((LOCALE_LABEL as Record<string, string>).it).toBe('Italiano');
    expect((LOCALE_LABEL as Record<string, string>).ja).toBe('日本語');
  });

  it('localizes the Home prototype creation type in every supported locale', async () => {
    const expected: Record<Locale, string> = {
      ar: 'نموذج أولي',
      de: 'Prototyp',
      en: 'Prototype',
      'es-ES': 'Prototipo',
      fa: 'نمونه اولیه',
      fr: 'Prototype',
      hu: 'Prototípus',
      id: 'Prototipe',
      it: 'Prototipo',
      ja: 'プロトタイプ',
      ko: '프로토타입',
      pl: 'Prototyp',
      'pt-BR': 'Protótipo',
      ru: 'Прототип',
      th: 'ต้นแบบ',
      tr: 'Prototip',
      uk: 'Прототип',
      'zh-CN': '原型',
      'zh-TW': '原型',
    };

    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      expect(dict['homeHero.chip.prototype'], `${locale}.homeHero.chip.prototype`).toBe(
        expected[locale],
      );
    }
  });

  // PR #7303 round 3: the ACP handshake-refusal copy used to be an English
  // paragraph the DAEMON wrote into `run.error`, so a Chinese UI showed a
  // Chinese title over an English body. It is a dictionary entry now — pin the
  // language the product signed off, and let the parity test below prove the
  // other seventeen exist with the same placeholders.
  it('localizes the ACP CLI session refusal card', async () => {
    const zh = await loadDict('zh-CN');
    expect(zh['chat.runError.title.cliSessionRefused']).toBe('智能体版本不兼容');
    expect(zh['chat.runError.cliSessionRefusedMessage']).toBe(
      'Open Design 暂不支持当前智能体版本，请更换为支持的版本后再试。',
    );

    // Product supplementary copy revision 96 has no interpolation slots. A locale with a
    // `{version}` placeholder would render a literal `{version}` at the user,
    // because nothing supplies one — which is exactly how a half-reverted
    // version variant would escape into production copy.
    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      expect(
        dict['chat.runError.cliSessionRefusedMessage'],
        `${locale}.cliSessionRefusedMessage`,
      ).not.toMatch(/\{\w+\}/);
    }

    // No locale may quietly fall back to English prose for these keys.
    for (const locale of LOCALES) {
      if (locale === 'en') continue;
      const dict = await loadDict(locale);
      for (const key of [
        'chat.runError.title.cliSessionRefused',
        'chat.runError.cliSessionRefusedMessage',
      ] as const) {
        expect(dict[key], `${locale}.${key}`).not.toBe(en[key]);
        expect(dict[key], `${locale}.${key}`).not.toMatch(/TODO/i);
      }
    }
  });

  it('keeps locale dictionaries aligned with English keys and placeholders', async () => {
    const englishKeys = Object.keys(en).sort();

    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      expect(Object.keys(dict).sort()).toEqual(englishKeys);

      for (const key of englishKeys) {
        const dictKey = key as keyof Dict;
        expect(placeholders(dict[dictKey]), `${locale}.${key}`).toEqual(
          placeholders(en[dictKey]),
        );
      }
    }
  });

  it('labels workspace USD spending power as allowance instead of points or account balance', async () => {
    const expected: Record<Locale, string> = {
      ar: 'الحصة',
      de: 'Kontingent',
      en: 'Allowance',
      'es-ES': 'Cuota',
      fa: 'سهمیه',
      fr: 'Quota',
      hu: 'Keret',
      id: 'Kuota',
      it: 'Quota',
      ja: '利用枠',
      ko: '사용 한도',
      pl: 'Limit',
      'pt-BR': 'Cota',
      ru: 'Лимит',
      th: 'โควตา',
      tr: 'Kota',
      uk: 'Ліміт',
      'zh-CN': '额度',
      'zh-TW': '額度',
    };

    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      expect(dict['entry.credits'], `${locale}.entry.credits`).toBe(expected[locale]);
      expect(dict['settings.amrBalance'], `${locale}.settings.amrBalance`).toBe(
        expected[locale],
      );
    }
  });

  it('keeps Chinese workspace wallet and pre-run gate copy on the 额度 terminology', () => {
    const keys: Array<keyof Dict> = [
      'chat.amrError.balanceMessage',
      'chat.amrBalanceGate.message',
      'chat.amrBalanceGate.watchingWallet',
      // `chat.amrLowBalance.title` / `.message` 曾经也在这张表里 —— 那两条属于
      // 首页的软提醒弹窗 `AmrLowBalanceDialog`,产品 2026-09-06 裁决删掉整张弹窗
      // (规格 T53),key 随之清掉。
      //
      // 软那一档现在只剩项目页流水里的升级卡,而它的 `chat.upgrade.balance`
      // **不能**加进这张表:zh-CN「剩余额度」/ zh-TW「剩餘額度」里天然含有
      // 「余额」/「餘額」这两个子串,会被下面那条反向断言判红。术语一致性对
      // 那一族另说,不在这条用例的范围里。
      'chat.runError.title.balance',
      'entry.creditsAria',
      'entry.creditsAriaWithBalance',
      'entry.creditsGrantTip',
      'entry.creditsRemaining',
    ];

    for (const [locale, dict, quota] of [
      ['zh-CN', zhCN, '额度'],
      ['zh-TW', zhTW, '額度'],
    ] as const) {
      for (const key of keys) {
        expect(dict[key], `${locale}.${key}`).toContain(quota);
        expect(dict[key], `${locale}.${key}`).not.toMatch(/余额|餘額|积分|積分/);
      }
    }
  });

  it('keeps the recharge recovery action concise enough to sit beside retry', async () => {
    const expected: Record<Locale, string> = {
      ar: 'شحن',
      de: 'Aufladen',
      en: 'Top up',
      'es-ES': 'Recargar',
      fa: 'شارژ',
      fr: 'Recharger',
      hu: 'Feltöltés',
      id: 'Isi ulang',
      it: 'Ricarica',
      ja: 'チャージ',
      ko: '충전',
      pl: 'Doładuj',
      'pt-BR': 'Recarregar',
      ru: 'Пополнить',
      th: 'เติมเงิน',
      tr: 'Bakiye yükle',
      uk: 'Поповнити',
      'zh-CN': '充值',
      'zh-TW': '儲值',
    };

    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      expect(dict['chat.amrError.rechargeCta'], `${locale}.chat.amrError.rechargeCta`).toBe(
        expected[locale],
      );
    }
  });

  it('keeps Indonesian connector settings copy translated instead of falling back to English', () => {
    const translatedKeys: Array<keyof Dict> = [
      'settings.connectorsNavHint',
      'settings.connectorsHint',
      'settings.connectorsComposioApiKey',
      'settings.connectorsSavedTitle',
      'settings.connectorsSaved',
      'settings.connectorsGetApiKey',
      'settings.connectorsApiKeyPlaceholder',
      'settings.connectorsClear',
      'settings.connectorsSaveKey',
      'settings.connectorsKeyError',
      'settings.connectorsHelpEmpty',
      'settings.connectorsLoadingSavedKey',
      'settings.autosaveSaving',
      'settings.autosaveSaved',
      'settings.autosaveError',
      'settings.orbit.eyebrow',
      'settings.orbit.navHint',
      'settings.orbit.lede',
      'settings.orbit.statusOnTitle',
      'settings.orbit.statusOffTitle',
      'settings.orbit.runTitle',
      'settings.orbit.running',
      'settings.orbit.runOpen',
      'settings.orbit.dailySummaryTitle',
      'settings.orbit.dailySummarySub',
      'settings.orbit.runTimeTitle',
      'settings.orbit.runTimeSub',
      'settings.orbit.nextRun',
      'settings.orbit.nextRunScheduledAfterSave',
      'settings.orbit.schedule',
      'settings.orbit.pausedManualOnly',
      'settings.orbit.templateTitle',
      'settings.orbit.templateMissing',
      'settings.orbit.templateMissingOption',
      'settings.orbit.templateMissingInstall',
      'settings.orbit.templateMissingPickAnother',
      'settings.orbit.templateResetTitle',
      'settings.orbit.templateReset',
      'settings.orbit.templateHelp',
      'settings.orbit.templatesLoading',
      'settings.orbit.templatesOptgroup',
      'settings.orbit.lastRun',
      'settings.orbit.countChecked',
      'settings.orbit.countSucceeded',
      'settings.orbit.countSkipped',
      'settings.orbit.countFailed',
      'settings.orbit.runError',
      'settings.orbit.artifactKickerLive',
    ];

    for (const key of translatedKeys) {
      expect(id[key], key).not.toBe(en[key]);
    }
  });

  it('keeps Chinese integrations copy translated instead of falling back to English', () => {
    const translatedKeys: Array<keyof Dict> = [
      'entry.navIntegrations',
      'integrations.kicker',
      'integrations.lede',
      'integrations.agentReady',
      'integrations.tabLabel.mcp',
      'integrations.tabLabel.skills',
      'integrations.tabHint.mcp',
      'integrations.tabHint.connectors',
      'integrations.tabHint.useEverywhere',
      'integrations.skillsTitle',
      'integrations.skillsBody',
      'mcpClient.title',
      'mcpClient.subtitle',
      'mcpClient.addServer',
      'mcpClient.emptyTitle',
      'mcpClient.emptyBody',
      'mcpClient.saveChanges',
      'mcpClient.storedAt',
      'mcpClient.daemonError',
      'mcpClient.saveFailed',
      'tasks.comingSoon',
    ];

    for (const key of translatedKeys) {
      expect(zhCN[key], `zh-CN.${key}`).not.toBe(en[key]);
      expect(zhTW[key], `zh-TW.${key}`).not.toBe(en[key]);
    }
  });

  it('explains API provider draft activation in English and Chinese', () => {
    expect(en['settings.byokDraftNotice']).toBe(
      'Complete the required fields to save this provider. Your current setup will remain active.',
    );
    expect(zhCN['settings.byokDraftNotice']).toBe(
      '填写必填项后即可保存此提供商；当前配置将继续保持生效。',
    );
    expect(zhTW['settings.byokDraftNotice']).toBe(
      '填寫必填欄位後即可儲存此供應商；目前的設定將繼續維持生效。',
    );
  });

  it('keeps Routines settings page copy translated in Chinese (issue #1372)', () => {
    const translatedKeys: Array<keyof Dict> = [
      'routines.title',
      'routines.subtitle',
      'routines.newAutomation',
      'routines.runNow',
      'routines.pause',
      'routines.resume',
      'routines.history',
      'routines.delete',
      'routines.describe.daily',
      'routines.describe.weekly',
      'routines.status.succeeded',
      'routines.status.failed',
      'routines.modeCreate',
      'routines.confirmDelete',
      'routines.errorPickProject',
    ];

    for (const key of translatedKeys) {
      expect(zhCN[key], `zh-CN.${key}`).not.toBe(en[key]);
      expect(zhTW[key], `zh-TW.${key}`).not.toBe(en[key]);
    }
  });

  it('declares CI-sensitive Indonesian fallback keys explicitly', () => {
    const explicitKeys = new Set(explicitLocaleKeys('id'));
    const requiredExplicitKeys = Object.keys(en).filter((key) => {
      return key.startsWith('connectors.category.') || key.startsWith('liveArtifact.viewer.');
    });

    expect(requiredExplicitKeys.filter((key) => !explicitKeys.has(key))).toEqual([]);
  });

  it('avoids brittle per-key English lookups in the Indonesian locale source', () => {
    const source = readFileSync(new URL('../../src/i18n/locales/id.ts', import.meta.url), 'utf8');

    expect(source).not.toMatch(/en\['(?:connectors\.category\.|liveArtifact\.viewer\.)/);
  });

  // Tier-1 locale parity lock (issue #1894):
  //
  // Most locale modules use `...en` spread so missing translations silently
  // fall back to English at runtime — that satisfies the dictionary-shape
  // test above (`Object.keys(dict)` is complete) but hides drift between
  // English and the rendered locale. `zh-CN` is the one locale today that
  // declares every key explicitly with no `...en` spread, so a new English
  // key without a matching `zh-CN` entry is a *real* hole, not a benign
  // fallback. The two cases below lock that property in place: any future
  // PR that lets `zh-CN` drift, or reintroduces an implicit spread, fails
  // CI loudly instead of regressing translation coverage in silence.
  it('keeps zh-CN explicitly translated for every English key (tier-1 parity lock)', () => {
    const englishKeys = Object.keys(en).sort();
    const explicit = explicitLocaleKeys('zh-CN').sort();

    expect(
      explicit,
      'zh-CN must explicitly declare every English key (no implicit `...en` spread fallback). ' +
        'Add the missing translations to `apps/web/src/i18n/locales/zh-CN.ts` rather than re-introducing the spread.',
    ).toEqual(englishKeys);
  });

  it('keeps the zh-CN locale source free of the `...en` spread fallback', () => {
    const source = readFileSync(
      new URL('../../src/i18n/locales/zh-CN.ts', import.meta.url),
      'utf8',
    );

    expect(
      source,
      'zh-CN.ts must not use `...en` spread — every key must be explicitly translated. ' +
        'If you need to add new keys, declare them with their Chinese values directly.',
    ).not.toMatch(/\.\.\.en\b/);
  });

  // Tier-1 locale parity lock for Japanese (matches the zh-CN guarantee above):
  // `ja` is now fully localized — every English key has an explicit Japanese
  // value with no `...en` spread fallback. These two cases keep that property
  // from regressing: a new English key without a matching `ja` entry, or a
  // reintroduced spread, fails CI loudly instead of silently rendering English
  // to Japanese users.
  it('keeps ja explicitly translated for every English key (tier-1 parity lock)', () => {
    const englishKeys = Object.keys(en).sort();
    const explicit = explicitLocaleKeys('ja').sort();

    expect(
      explicit,
      'ja must explicitly declare every English key (no implicit `...en` spread fallback). ' +
        'Add the missing translations to `apps/web/src/i18n/locales/ja.ts` rather than re-introducing the spread.',
    ).toEqual(englishKeys);
  });

  it('keeps the ja locale source free of the `...en` spread fallback', () => {
    const source = readFileSync(
      new URL('../../src/i18n/locales/ja.ts', import.meta.url),
      'utf8',
    );

    expect(
      source,
      'ja.ts must not use `...en` spread — every key must be explicitly translated. ' +
        'If you need to add new keys, declare them with their Japanese values directly.',
    ).not.toMatch(/\.\.\.en\b/);
  });

  // Brand / proper-noun lock: these labels are product or technical proper
  // nouns and must stay verbatim English in EVERY locale, never translated.
  // (e.g. the plugin-details "Integrity" field was wrongly localized to
  // 完整性 / Integrität / etc.; lock it so a future translation pass can't
  // re-localize it.)
  it('keeps brand/proper-noun labels verbatim English across every locale', async () => {
    const verbatim: Array<{ key: keyof Dict; value: string }> = [
      { key: 'plugins.availableDetails.integrity', value: 'Integrity' },
    ];
    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      for (const { key, value } of verbatim) {
        expect(dict[key], `${locale}.${String(key)}`).toBe(value);
      }
    }
  });

  /*
   * `assistant.waitingFirstOutput` briefly had a reader (2026-09-03 → 2026-09-07):
   * an ACP turn silent for 60s swapped the in-shell row's copy to it. Product
   * reverted that copy on 2026-09-07 — the row reads 「思考中」 again — so the key
   * is back to being a dead key. See
   * `tests/components/chat/waiting-first-output.test.tsx` for the revert, and
   * `ExecutionShell.tsx` for why the *detection* behind it stayed.
   *
   * ⚠️ **The key and its 19 translations stay.** Product removed a rendering,
   * not the situation it describes; the plan of record is to bring it back in a
   * different form (same call product made for S12 on 2026-08-27). Deleting the
   * key now means re-translating it into 19 locales later — and it is exactly
   * the dead-key period that let the bug below slip in unnoticed the first time.
   *
   * That dead period had already hidden a mistranslation: `tr` read
   * 「İlk girdi için bekleniyor」— *waiting for first **input***, the exact
   * inverse of what the line reports. This test is what keeps the next dead
   * period from hiding another one.
   *
   * ⚠️ **What this test can and cannot prove.** Asserting a translated string
   * against the file that defines it is a tautology — it can never tell you
   * whether the Turkish is *good*, only that it is not the specific broken
   * string we already found. So the two halves below claim exactly that much:
   *
   *  · the key resolves to non-empty text in all 19 locales (a real
   *    completeness check — `types.ts` forces the key to exist, not to be
   *    filled in with something), and
   *  · no locale's value carries its own language's word for **input**, which
   *    is a lint pinning one known regression shut, not evidence of quality.
   *
   * The `input`-word list stays SHORT and evidence-backed: only languages
   * where a wrong-direction word was actually observed, or where the
   * input/output pair is close enough to swap by accident. Guessing an
   * "input" word for a language nobody here reads would make this test lie in
   * the other direction.
   */
  it('never says "waiting for first INPUT" in any locale (assistant.waitingFirstOutput)', async () => {
    const inputWords: Partial<Record<Locale, RegExp>> = {
      tr: /girdi/i,
      de: /Eingabe/i,
      it: /\binput\b/i,
      'es-ES': /\bentrada\b/i,
      fr: /\bentrée\b/i,
      'pt-BR': /\bentrada\b/i,
      en: /\binput\b/i,
    };
    for (const locale of LOCALES) {
      const dict = await loadDict(locale);
      const value = dict['assistant.waitingFirstOutput'];
      expect(typeof value, `${locale} must define assistant.waitingFirstOutput`).toBe('string');
      expect(value.trim(), `${locale}.assistant.waitingFirstOutput must not be blank`).not.toBe('');
      const wrongDirection = inputWords[locale];
      if (wrongDirection) {
        expect(
          value,
          `${locale}.assistant.waitingFirstOutput reports the model's first OUTPUT, not its input`,
        ).not.toMatch(wrongDirection);
      }
    }
  });
});

it('localizes every reset-card notice state and preserves placeholders', async () => {
  const keys = ['label', 'registered', 'pending', 'pendingAt', 'exhausted', 'remaining', 'invite', 'subscribe', 'dismiss', 'openFailed'] as const;
  for (const locale of LOCALES) {
    const dict = await loadDict(locale);
    for (const suffix of keys) {
      const key = `referral.notice.${suffix}` as keyof Dict;
      expect(dict[key], `${locale} ${key}`).toBeTruthy();
      expect(placeholders(dict[key]), `${locale} ${key}`).toEqual(placeholders(en[key]));
      if (locale !== 'en') expect(dict[key], `${locale} ${key}`).not.toBe(en[key]);
    }
  }
});

it('keeps Japanese client surfaces and plugin detail chrome localized in native Japanese', async () => {
  const ja = await loadDict('ja');
  const criticalKeys: Array<keyof Dict> = [
    'settings.onboardingBack',
    'settings.onboardingContinue',
    'settings.onboardingFinish',
    'settings.memoryTabHow',
    'entry.accountFeatureRequest',
    'entry.blankDraftsTitle',
    'entry.blankCreate',
    'account.openFailed',
    'messageCenter.title',
    'community.title',
    'pluginsView.marketplaceTitle',
    'pluginsView.scope.official',
    'pluginsView.kind.plugins',
    'recentProjects.moveToTeam',
    'fileViewer.unifiedShareTab',
    'fileViewer.unifiedExportTab',
    'fileViewer.workspaceAccessPrivate',
    'manualEdit.sectionContent',
    'manualEdit.parameters',
    'chat.plus.attachFiles',
    'chat.plus.referenceProject',
    'library.title',
    'mcp.connect',
  ];

  for (const key of criticalKeys) {
    expect(ja[key], `ja.${String(key)}`).not.toBe(en[key]);
  }
  expect(ja['preview.showSidebar']).toBe('{label}を表示');
  expect(ja['preview.hideSidebar']).toBe('{label}を非表示');

  expect(localizePluginChrome('ja', 'exampleQuery')).toBe('サンプルプロンプト');
  expect(localizePluginChrome('ja', 'inputs')).toBe('入力パラメータ');
  expect(localizePluginInputLabel('ja', { name: 'aspect', label: 'Aspect ratio', type: 'select' })).toBe(
    'アスペクト比',
  );
  expect(localizePluginDisplayValue('ja', 'Select…')).toBe('選択してください…');
});
