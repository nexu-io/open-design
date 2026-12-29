// Prepare the official game migration inventory from a published Prism main.json.
// Run from the repository root: node scripts/prepare-prism-game-catalog.ts <main.json> > inventory.json
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { isListedGameTemplate } from '../shared/game-contract.ts';
import { planGameTemplates } from './game-template-publication.ts';

type PublishedCard = { id: string; isVisible?: boolean };
type PublishedPage = { pageId: string; games: PublishedCard[] };
type PublishedCatalog = {
  resourceId: string;
  publicationId: string;
  environment: string;
  defaultLocale: string;
  content: Record<string, PublishedPage>;
};

async function prepareInventory(filename: string) {
  const catalog: PublishedCatalog = JSON.parse(await readFile(filename, 'utf8'));
  assert(catalog.publicationId && catalog.resourceId && catalog.content?.[catalog.defaultLocale],
    'Expected a published Prism main.json with a default locale');
  const published = new Map<string, Record<string, boolean>>();
  for (const [locale, page] of Object.entries(catalog.content)) {
    assert(page.pageId === 'templates.game' && Array.isArray(page.games), 'Expected an OpenGame templates page');
    for (const card of page.games) {
      assert(typeof card.id === 'string' && card.id.length > 0, 'Missing published game ID');
      const visibility = published.get(card.id) ?? Object.create(null);
      assert(!Object.hasOwn(visibility, locale), `Duplicate published game: ${locale}/${card.id}`);
      visibility[locale] = card.isVisible !== false;
      published.set(card.id, visibility);
    }
  }

  const root = 'templates/games';
  const { entries, hosted } = await planGameTemplates(root);
  const templates = [];
  for (const id of entries) {
    const directory = path.posix.join(root, id);
    const card = JSON.parse(await readFile(path.join(directory, 'game.json'), 'utf8'));
    assert.equal(card.id, id, 'Template ID must match its directory');
    const listed = isListedGameTemplate(id) && card.status === 'published';
    const publishedLocales = published.get(id);
    let action = 'prepare-addition';
    if (!listed) action = 'keep-withdrawn';
    else if (publishedLocales) action = 'reconcile-existing';
    templates.push({
      id, action, publishedLocales: publishedLocales ?? {},
      display: {
        title: card.title, description: card.description, controls: card.controls, i18n: card.i18n,
        genre: card.genre, style: card.style, setting: card.setting, orientation: card.orientation,
        multiplayer: card.multiplayer, maxPlayers: card.maxPlayers, tags: card.tags ?? [],
        cover: card.cover, createdAt: card.createdAt, updatedAt: card.updatedAt,
      },
      // A release digest identifies source bytes. Only a verified Prism upload can supply an internal file URL.
      repositorySource: { directory, entry: card.entry ?? 'index.html', releaseBundle: hosted[id] ?? null },
    });
  }
  const localIds = new Set(entries);
  const prismOnly = [...published].filter(([id]) => !localIds.has(id))
    .map(([id, publishedLocales]) => ({ id, publishedLocales, action: 'preserve-existing' }));
  return {
    resourceId: catalog.resourceId, publicationId: catalog.publicationId,
    environment: catalog.environment, locales: Object.keys(catalog.content), templates, prismOnly,
  };
}

if (process.argv.length !== 3) throw new Error('Usage: node scripts/prepare-prism-game-catalog.ts <published-main.json>');
console.log(JSON.stringify(await prepareInventory(process.argv[2]), null, 2));
