// Run from the repository root with node studio/tests/e2e/toast-layout.mjs.
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { build } from 'vite';
import { resolveChromeExecutable } from './chrome-executable.mjs';

const { output } = await build({
  configFile: 'studio/vite.config.ts', envDir: false, logLevel: 'error',
  build: {
    write: false, sourcemap: false, target: 'esnext', cssCodeSplit: false,
    rollupOptions: { input: fileURLToPath(new URL('./toast-layout.tsx', import.meta.url)) },
  },
});
const entry = output.find(file => file.isEntry).fileName;
const css = output.find(file => file.fileName.endsWith('.css')).source;
const browser = await chromium.launch({ executablePath: resolveChromeExecutable() });
try {
  const page = await browser.newPage({ viewport: { width: 320, height: 640 }, reducedMotion: 'reduce' });
  await page.route('**/*', route => {
    const { pathname } = new URL(route.request().url());
    const asset = output.find(file => '/' + file.fileName === pathname);
    if (asset) return route.fulfill({ body: asset.code ?? asset.source, contentType: 'text/javascript' });
    if (!route.request().isNavigationRequest()) return route.abort();
    return route.fulfill({ contentType: 'text/html', body: `<!doctype html>
      <html lang="${pathname.slice(1)}" data-motion-ui data-motion-studio data-theme="light">
      <style>${css}</style><body><script type="module" src="/${entry}"></script></body></html>` });
  });
  for (const lang of ['de', 'pt-BR', 'ru']) {
    for (const index of [0, 1]) {
      await page.goto(`https://studio.test/${lang}?${index}`);
      const toast = page.getByRole('alert');
      await toast.waitFor({ timeout: 5000 });
      const fits = await toast.evaluate(element => {
        const view = element.closest('.hf-toast-viewport');
        const message = element.querySelector('span[title]');
        return message.clientWidth >= 150 && view.scrollHeight <= view.clientHeight &&
          view.scrollWidth <= view.clientWidth && document.documentElement.scrollWidth <= innerWidth;
      });
      assert.ok(fits, `${lang} diagnostic ${index} must fit with both actions visible`);
      for (const button of [0, 1]) {
        await page.keyboard.press('Tab');
        assert.ok(await toast.getByRole('button').nth(button).evaluate(el => el === document.activeElement));
      }
    }
  }
} finally {
  await browser.close();
}
