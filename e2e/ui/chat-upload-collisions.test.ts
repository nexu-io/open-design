import { mkdir, writeFile } from 'node:fs/promises';
import type { Response } from '@playwright/test';
import { expect, test } from '@/playwright/suite';
import { applyStandardMocks } from '@/playwright/mock-factory';
import { AMR_PERSONAL_WORKSPACE_HEADERS, createProjectViaApi, gotoProject } from '@/playwright/amr';

test('[P1] chat preserves both attachments when their project filenames collide', async ({ page }, info) => {
  await applyStandardMocks(page);
  const id = `chat-uploads-${Date.now()}`;
  await createProjectViaApi(page, id, id);
  await gotoProject(page, id);

  const sources = ['A', 'B'].map((letter) => Buffer.alloc(1024, letter));
  for (const names of [['page 1.txt', 'page-1.txt'], ['copy.txt', 'copy.txt']]) {
    const paths = await Promise.all(names.map(async (name, index) => {
      const dir = String(index);
      await mkdir(info.outputPath(dir), { recursive: true });
      const path = info.outputPath(dir, name);
      await writeFile(path, sources[index]!);
      return path;
    }));

    const responses: Response[] = [];
    const collect = (response: Response) => {
      if (response.request().method() === 'POST' && response.url().endsWith(`/api/projects/${id}/upload`)) {
        responses.push(response);
      }
    };
    page.on('response', collect);
    try {
      await page.getByTestId('chat-file-input').setInputFiles(paths);
      await expect.poll(() => responses.length).toBe(2);
    } finally {
      page.off('response', collect);
    }

    const files = await Promise.all(responses.map(async (response) => {
      expect(response.status()).toBe(200);
      const { files } = await response.json();
      expect(files).toHaveLength(1);
      return files[0] as { originalName: string; path: string };
    }));
    expect(new Set(files.map((file) => file.path)).size).toBe(2);
    const matches = await Promise.all(files.map(async (file) => {
      const raw = await page.request.get(`/api/projects/${id}/raw/${file.path}`, {
        headers: { ...AMR_PERSONAL_WORKSPACE_HEADERS },
      });
      expect(raw.status()).toBe(200);
      const bytes = await raw.body();
      return sources.findIndex((source, index) => names[index] === file.originalName && source.equals(bytes));
    }));
    expect(matches.sort()).toEqual([0, 1]);
  }
});
