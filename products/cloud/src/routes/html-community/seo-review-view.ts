import labels from './seo-review-view.json' with { type: 'json' };
import { html } from 'hono/html';
import type { HtmlCommunityService } from '../../services/html-community/service.ts';

type ReviewPage = Awaited<ReturnType<HtmlCommunityService['listSeoReviews']>>;

const languages = ['en', 'zh', 'ja', 'ko', 'de', 'fr', 'ru', 'es', 'pt', 'it', 'tr'] as const;

export function renderSeoReviews(page: ReviewPage, acceptLanguage = '') {
  const requested = acceptLanguage.toLowerCase().split(/[-,;]/)[0];
  const index = Math.max(0, languages.findIndex(language => language === requested));
  const t = (key: keyof typeof labels) => labels[key][index]!;
  const field = (key: keyof typeof labels, value?: string) =>
    value ? html`<dt>${t(key)}</dt><dd>${value}</dd>` : '';
  return html`<!doctype html>
    <html data-motion-ui lang="${languages[index]}">
    <head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <meta name="format-detection" content="telephone=no,email=no,address=no,url=no">
    <title>${t('heading')}</title><link rel="stylesheet" href="/design-system/ui.css">
    <style>
      main {max-width: 48rem; margin: auto; padding: var(--motion-space-24); overflow-wrap: anywhere}
      h1 {font-size: var(--motion-text-title)}
      h2 {font-size: var(--motion-text-heading)}
      article {background: var(--motion-inset); padding: var(--motion-space-16); border-radius: var(--motion-radius-xl)}
      article, dt, main > p {margin-top: var(--motion-space-12)}
      dt {color: var(--motion-muted); font-size: var(--motion-text-sm)}
      dd {margin: 0; white-space: pre-wrap}
    </style></head>
    <body><main><h1>${t('heading')}</h1>
    <p>${t('readOnly')}</p>
    ${!page.items.length ? html`<p>${t('empty')}</p>` : ''}
    ${page.items.map(({ title, reasons, draft }) => {
      const zh = draft.suggestedTranslations?.['zh-CN'];
      return html`<article><h2>${title}</h2>
        <p>${reasons.map(reason => t(reason)).join(' · ')}</p>
        <dl>
          ${field('title', draft.seoTitle)}
          ${field('description', draft.seoDescription)}
          ${field('overview', draft.seoOverview)}
          ${field('topics', [draft.suggestedCategory, ...draft.suggestedTags ?? []].filter(Boolean).join(' · '))}
          ${field('faq', draft.faqs?.map(faq => faq.question + '\n' + faq.answer).join('\n\n'))}
          ${field('translation', zh && [zh.title, zh.description].join('\n'))}
        </dl>
      </article>`;
    })}
    ${page.nextOffset === null ? '' : html`<a class="ui-text-link" href="?offset=${page.nextOffset}">${t('next')}</a>`}
    </main></body></html>`;
}
