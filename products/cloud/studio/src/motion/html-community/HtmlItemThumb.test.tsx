// @vitest-environment happy-dom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { apiUrl } from '../../../../shared/api-paths';
import type { HtmlCommunityItem } from '../../../../shared/html-community';
import { HtmlItemThumb, HtmlRelatedThumb, orderRelatedByVisual } from './HtmlItemThumb';

vi.mock('../hostedGamePreviews', () => ({
  hostedGamePreviewUrl: (id: string) => (id === 'community-turbo-kart' ? 'https://media.example/turbo-kart.mp4' : undefined),
}));

function work(patch: Partial<HtmlCommunityItem>): HtmlCommunityItem {
  return {
    id: 'work', title: 'Work', category: 'games', sourceKind: 'user-published', coverUrl: null, previewVideoUrl: null,
    previewUrl: 'https://demo.example/', authorName: 'Alice', authorHandle: null, ...patch,
  } as HtmlCommunityItem;
}

const repository = work({ id: 'oss-board', sourceKind: 'open-source', coverUrl: 'https://media.example/board.png' });
const game = work({ id: 'curated-turbo-kart', sourceKind: 'curated-game' });
const template = work({ id: 'tpl-deck', sourceKind: 'design-template', previewUrl: apiUrl('design/catalog/templates/deck/preview/example.html') });

it('shows repository cards whole and still fills the frame with other covers', () => {
  expect(renderToStaticMarkup(<HtmlItemThumb item={repository} title="Board" />)).toContain('data-fit="contain"');
  expect(renderToStaticMarkup(<HtmlRelatedThumb item={repository} />)).toContain('data-fit="contain"');
  const cover = work({ sourceKind: 'game-template', coverUrl: apiUrl('games/a/play/cover.webp') });
  expect(renderToStaticMarkup(<HtmlItemThumb item={cover} title="Game" />)).not.toContain('data-fit');
});

it('uses the recorded clip for a community game without a cover', () => {
  expect(renderToStaticMarkup(<HtmlItemThumb item={game} title="Kart" />)).toContain('src="https://media.example/turbo-kart.mp4"');
  expect(renderToStaticMarkup(<HtmlRelatedThumb item={game} />)).toContain('src="https://media.example/turbo-kart.mp4#t=0.1"');
});

it('shows the page itself for a related template without a cover', () => {
  expect(renderToStaticMarkup(<HtmlRelatedThumb item={template} />)).toContain('om-design-card-thumb');
});

it('lists related works with a picture first and otherwise keeps their order', () => {
  const plain = work({ id: 'plain' });
  const other = work({ id: 'curated-unknown', sourceKind: 'curated-game' });
  expect(orderRelatedByVisual([plain, repository, other, game, template]).map(item => item.id))
    .toEqual(['oss-board', 'curated-turbo-kart', 'tpl-deck', 'plain', 'curated-unknown']);
});
