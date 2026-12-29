export type SubtitleStyleKind = 'classic' | 'cinema' | 'vivid';

export interface EditorSubtitleItem {
  style?: SubtitleStyleKind;
  speaker?: string;
  color?: string;
  tag?: string;
  id: string;
  startSec: number;
  endSec: number;
  text: string;
}

// Media colors are independent of the application's light or dark theme.
export const subtitleInk = { white: '#ffffff', black: '#000000', yellow: '#ffdc32', classicBar: '#000000d6', vividBar: '#000000a3' } as const;

// ASS title, subheading and episode colors in RGB order for browser previews.
export const cardInk = {
  guofeng: '#f8e6c8', outline: '#0a0e12', subtitle: '#e0e0e0', episode: '#fcf4e8', badge: '#14141499',
} as const;
