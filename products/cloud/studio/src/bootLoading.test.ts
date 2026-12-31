import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import config from '../vite.config';

it('embeds one copy of the loading wordmark before the boot script', async () => {
  const plugin = config.plugins.flat().find(plugin => plugin.name === 'openmotion-boot-loading');
  const source = readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const html = await plugin.transformIndexHtml.handler(source);
  const svg = readFileSync(new URL('../../packages/design-system/brand/loading-wordmark.svg', import.meta.url));
  const shell = html.split('<body>')[1].split('<script')[0];
  expect(shell).toContain('data-opendesign-loading');
  expect(shell).toContain(`src="data:image/svg+xml;base64,${svg.toString('base64')}"`);
  expect(html.match(/data:image\/svg\+xml/g)).toHaveLength(1);
});
