// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { I18nProvider } from '../i18n/I18n';
import { V2RouteContext } from '../router/V2RouteContext';
import { GameGenreDeck } from './GameGenreDeck';

const { trackV2ElementClicked } = vi.hoisted(() => ({
  trackV2ElementClicked: vi.fn(),
}));

vi.mock('../motion/trackingV2', () => ({
  trackV2ElementClicked,
}));

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('GameGenreDeck 2.0 tracking', () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    trackV2ElementClicked.mockReset();
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it('emits canonical 2.0 element_clicked for genre select and symmetric clear', () => {
    const onSelectGenre = vi.fn();
    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <V2RouteContext.Provider value={{ arrival: { page: 'studio', studio: 'game', workType: 'game' }, suppressed: false }}>
            <GameGenreDeck selectedGenre={null} onSelectGenre={onSelectGenre} />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });

    const shooterBtn = container.querySelector<HTMLButtonElement>('[data-genre="shooter"]')!;
    act(() => shooterBtn.click());
    expect(onSelectGenre).toHaveBeenCalledWith('shooter');
    expect(trackV2ElementClicked).toHaveBeenCalledWith(
      {
        page: 'studio',
        area: 'game_studio',
        element: 'game_genre_select',
        option_value: 'shooter',
        position: 1,
      },
      { studio: 'game', workType: 'game' },
    );

    trackV2ElementClicked.mockReset();
    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <V2RouteContext.Provider value={{ arrival: { page: 'studio', studio: 'game', workType: 'game' }, suppressed: false }}>
            <GameGenreDeck selectedGenre="shooter" onSelectGenre={onSelectGenre} />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });

    act(() => container.querySelector<HTMLButtonElement>('[data-genre="shooter"]')!.click());
    expect(trackV2ElementClicked).toHaveBeenCalledWith(
      {
        page: 'studio',
        area: 'game_studio',
        element: 'game_genre_clear',
        option_value: 'shooter',
        position: 1,
      },
      { studio: 'game', workType: 'game' },
    );
  });

  it('suppresses tracking when V2 route context is suppressed', () => {
    act(() => {
      root.render(
        <I18nProvider initialLocale="en">
          <V2RouteContext.Provider value={{ arrival: { page: 'studio', studio: 'game', workType: 'game' }, suppressed: true }}>
            <GameGenreDeck selectedGenre={null} onSelectGenre={vi.fn()} />
          </V2RouteContext.Provider>
        </I18nProvider>,
      );
    });

    act(() => container.querySelector<HTMLButtonElement>('[data-genre="horror"]')!.click());
    expect(trackV2ElementClicked).not.toHaveBeenCalled();
  });
});
