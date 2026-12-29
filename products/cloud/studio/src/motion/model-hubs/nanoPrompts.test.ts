import { expect, it } from 'vitest';
import catalog from './nano-banana-3/catalog.json';
import translations from './nano-banana-3/prompts.zh-CN.json';

function literals(text: string) {
  // Keep quoted artwork copy intact without treating possessive apostrophes as quotes.
  const quoted = text.match(/"[^"]+"|“[^”]+”|‘[^’]+’|(?<!\w)'[^'\n]+'(?!\w)/gu) ?? [];
  const placeholders = text.match(/\{[^}]+\}|\[[^\]]+\]/g) ?? [];
  const numbers = text.match(/#[\da-f]{6}|(?:f\/)?\d+(?:[.:]\d+)*(?:mm|K|%|s)?/gi) ?? [];
  return { quoted, placeholders, numbers };
}

it('covers every Nano Banana community ID in Simplified Chinese and preserves prompt literals', () => {
  const prompts: Record<string, string> = translations;
  expect(Object.keys(prompts).sort()).toEqual(catalog.aestheticTemplates.map(item => item.id).sort());
  for (const { id, prompt } of catalog.aestheticTemplates) {
    expect(prompts[id], id).toMatch(/\p{Script=Han}/u);
    expect(literals(prompts[id]), id).toEqual(literals(prompt));
  }
});
