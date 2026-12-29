/**
 * Pure detection, replacement, and bilingual fuzzy filtering engine for the
 * Personal Agent unified `/` Command & `@` Context/Target palette.
 */
import type { ChannelPlatform } from '../../../../shared/channels';

export type PaletteTriggerKind = '/' | '@';

export type PaletteCategoryId =
  | 'views'
  | 'work_agents'
  | 'routines'
  | 'memory'
  | 'channels'
  | 'studios';

export type PaletteKindBadge =
  | 'UI surface'
  | 'Instant run'
  | 'Prompt kit'
  | 'Context ref'
  | 'Channel app';

export type PaletteIconName =
  | 'sparkling-line'
  | 'chat-1-line'
  | 'brain-line'
  | 'global-line'
  | 'add-line'
  | 'arrow-right-up-line'
  | 'information-line'
  | 'time-line'
  | 'edit-line'
  | 'user-3-line'
  | 'plug-line'
  | 'check-line'
  | 'stop-fill'
  | 'search-line'
  | 'settings-3-line'
  | 'file-code-line'
  | 'file-video-line'
  | 'file-image-line'
  | 'history-line'
  | 'stack-line'
  | 'folder-line';

export type PaletteItem = {
  id: string;
  trigger: PaletteTriggerKind;
  category: PaletteCategoryId;
  token: string;
  title: string;
  description: string;
  usageHint?: string;
  badge?: PaletteKindBadge;
  icon?: PaletteIconName;
  platform?: ChannelPlatform;
  statusDot?: 'idle' | 'running' | 'waiting' | 'failed' | 'cancelled' | 'connected';
  aliases: string[];
  onSelect: () => void;
};

export type PaletteTrigger = {
  trigger: PaletteTriggerKind;
  query: string;
  start: number;
  end: number;
};

export type PaletteGroup = {
  category: PaletteCategoryId;
  items: PaletteItem[];
};

const CATEGORY_ORDER: readonly PaletteCategoryId[] = [
  'views',
  'work_agents',
  'channels',
  'routines',
  'memory',
  'studios',
];

/**
 * Scans backwards from the cursor for an active `/` or `@` token preceded by
 * start-of-string or whitespace. Stops on whitespace so ordinary prose never
 * falsely opens the palette.
 */
export function detectPaletteTrigger(text: string, cursorPos: number): PaletteTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursorPos, text.length));
  let start = safeCursor - 1;
  while (start >= 0) {
    const ch = text[start]!;
    if (ch === '/' || ch === '@') {
      const prev = start > 0 ? text[start - 1]! : '';
      if (start === 0 || /\s/.test(prev)) {
        const query = text.slice(start + 1, safeCursor);
        return { trigger: ch, query, start, end: safeCursor };
      }
      return null;
    }
    if (/\s/.test(ch)) return null;
    start -= 1;
  }
  return null;
}

/**
 * Replaces the active trigger span cleanly while keeping surrounding text intact.
 */
export function replaceTriggerToken(
  text: string,
  trigger: PaletteTrigger,
  replacement: string,
): { nextText: string; nextCursor: number } {
  const before = text.slice(0, trigger.start);
  const after = text.slice(trigger.end);
  const nextText = `${before}${replacement}${after}`;
  return { nextText, nextCursor: before.length + replacement.length };
}

/**
 * Case-insensitive bilingual filtering across token, title, description, and aliases.
 */
export function filterAndGroupPaletteItems(
  items: readonly PaletteItem[],
  query: string,
): { flat: PaletteItem[]; groups: PaletteGroup[] } {
  const needle = query.trim().toLowerCase();
  const matched = needle
    ? items.filter((item) => {
        if (item.token.toLowerCase().includes(needle)) return true;
        if (item.title.toLowerCase().includes(needle)) return true;
        if (item.description.toLowerCase().includes(needle)) return true;
        return item.aliases.some((alias) => alias.toLowerCase().includes(needle));
      })
    : [...items];

  const buckets = new Map<PaletteCategoryId, PaletteItem[]>();
  for (const item of matched) {
    const list = buckets.get(item.category);
    if (list) list.push(item);
    else buckets.set(item.category, [item]);
  }

  const groups: PaletteGroup[] = [];
  const flat: PaletteItem[] = [];
  for (const category of CATEGORY_ORDER) {
    const list = buckets.get(category);
    if (list && list.length > 0) {
      groups.push({ category, items: list });
      flat.push(...list);
    }
  }
  return { flat, groups };
}
