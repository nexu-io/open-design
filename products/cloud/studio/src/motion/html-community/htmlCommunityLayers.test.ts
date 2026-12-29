import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (path: string) => readFileSync(new URL(path, import.meta.url), 'utf8');

function layerOf(css: string, selector: string): number {
  const start = css.indexOf(`\n${selector} {`);
  expect(start, selector).toBeGreaterThanOrEqual(0);
  return Number(/z-index:\s*(\d+)/.exec(css.slice(start, css.indexOf('}', start)))?.[1]);
}

it('keeps every Explore and profile dialog above its own backdrop', () => {
  const cards = read('./styles/cards-feed.css');
  const backdrop = layerOf(cards, '.om-design-dialog-backdrop.om-html-dialog-backdrop');
  for (const [css, popup] of [
    [cards, '.om-html-dialog-popup'],
    [cards, '.om-html-detail-popup'],
    [read('./styles/layout.css'), '.om-html-mcp-dialog'],
    [read('../profile/styles/content.css'), '.om-profile-qr-dialog'],
  ] as const) expect(layerOf(css, popup), popup).toBeGreaterThanOrEqual(backdrop);

  for (const file of [
    './HtmlCommunityDetailModal.tsx', './HtmlCommunityUploadDialog.tsx', './HtmlCommunityHero.tsx',
    '../profile/ProfilePage.tsx', '../profile/ProfilePublicationList.tsx',
  ]) {
    for (const [, className] of read(file).matchAll(/<Dialog\.Backdrop className="([^"]+)"/g)) {
      expect(className, file).toContain('om-html-dialog-backdrop');
    }
  }
});
