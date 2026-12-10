/**
 * Phone layout guards (text checks; the rendered result was verified in real
 * Chromium and WebKit at 390x844, see the PR).
 *
 * - Project view: below 760px the chat/workspace split shows one pane at a
 *   time, full width. Before, the chat column kept its desktop width and the
 *   workspace got a ~40px strip; desktop auto-fit then rendered the artifact
 *   ~10x larger to fill it and iOS Safari ran out of memory.
 * - Home: at or below 1080px the open rail is an overlay drawer, so the
 *   toggle works on phones (#9798). The media query must match the one
 *   useEntryRailDrawerViewport listens to.
 */
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { PROJECT_SINGLE_PANE_QUERY } from '../../src/components/projectSinglePaneViewport';
import { ENTRY_RAIL_DRAWER_QUERY } from '../../src/components/useEntryRailDrawerViewport';

const here = dirname(fileURLToPath(import.meta.url));
const read = (rel: string) =>
  readFileSync(resolve(here, '../../src', rel), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/** The body of the first `@media <query> { ... }` block that contains `marker`. */
function mediaBlock(css: string, query: string, marker: string): string {
  let from = 0;
  for (;;) {
    const start = css.indexOf(`@media ${query}`, from);
    if (start < 0) return '';
    let depth = 0;
    let end = start;
    for (let i = css.indexOf('{', start); i < css.length; i += 1) {
      if (css[i] === '{') depth += 1;
      if (css[i] === '}') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }
    const body = css.slice(start, end + 1);
    if (body.includes(marker)) return body;
    from = end + 1;
  }
}

/** Declarations of `selector { ... }` inside a block, whitespace-normalised. */
function rule(block: string, selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
  const match = block.match(new RegExp(`(?:^|[}\\s])${escaped}\\s*\\{([^}]*)\\}`));
  return (match?.[1] ?? '').replace(/\s+/g, ' ').trim();
}

describe('project split on phones', () => {
  const block = mediaBlock(read('styles/shell.css'), PROJECT_SINGLE_PANE_QUERY, '.app > .split');

  it('is one column with the chat first and the workspace only in focus mode', () => {
    expect(PROJECT_SINGLE_PANE_QUERY).toBe('(max-width: 760px)');
    expect(rule(block, '.app > .split')).toContain('grid-template-columns: minmax(0, 1fr)');
    expect(rule(block, '.app > .split')).toContain('grid-template-rows: minmax(0, 1fr) 0');
    expect(rule(block, '.app > .split.split-focus')).toContain('grid-template-rows: 0 minmax(0, 1fr)');
    expect(rule(block, '.app > .split > .workspace')).toContain('grid-row: 2');
    expect(rule(block, '.app > .split:not(.split-focus) > .workspace')).toContain('visibility: hidden');
  });

  it('keeps the full-screen workspace clear and labels the way back', () => {
    expect(rule(block, 'body:has(.app > .split.split-focus) .chat-composer-fixed-layer')).toContain('display: none');
    expect(rule(block, '.app > .split.split-focus .ws-focus-expand::after')).toContain('content: attr(aria-label)');
  });
});

describe('entry rail drawer', () => {
  it('lives in the media block the drawer hook listens to', () => {
    expect(ENTRY_RAIL_DRAWER_QUERY).toBe('(max-width: 1080px)');
    const block = mediaBlock(read('styles/home/entry-layout.css'), ENTRY_RAIL_DRAWER_QUERY, 'entry--rail-drawer');
    const drawer = rule(block, '.entry-shell--no-header .entry.entry--rail-drawer .entry-nav-rail');
    expect(drawer).toContain('position: fixed');
    expect(drawer).toContain('pointer-events: auto');
    expect(rule(block, '.entry-rail-scrim')).toContain('position: fixed');
  });
});
