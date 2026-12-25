// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ThemePicker } from '../../src/components/ThemePicker';
import { I18nProvider } from '../../src/i18n';
import { APP_THEMES } from '../../src/state/theme-registry';

afterEach(cleanup);

function renderPicker(value: 'light' | 'midnight', onChange = vi.fn()) {
  return render(
    <I18nProvider initial="en">
      <ThemePicker value={value} onChange={onChange} />
    </I18nProvider>,
  );
}

describe('ThemePicker', () => {
  it('renders a labelled radio card for every registry theme', () => {
    renderPicker('light');

    expect(screen.getByRole('radiogroup', { name: 'Theme' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Light' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Dark' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Midnight' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Nord' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'Sepia' })).toBeTruthy();
    expect(screen.getByRole('radio', { name: 'High contrast' })).toBeTruthy();
    expect(screen.getAllByRole('radio')).toHaveLength(APP_THEMES.length);
  });

  it('marks only the selected theme as checked', () => {
    renderPicker('midnight');

    expect(screen.getByRole('radio', { name: 'Midnight' }).getAttribute('aria-checked')).toBe('true');
    expect(screen.getByRole('radio', { name: 'Light' }).getAttribute('aria-checked')).toBe('false');
  });

  it('reports the picked theme id', () => {
    const onChange = vi.fn();
    renderPicker('light', onChange);

    fireEvent.click(screen.getByRole('radio', { name: 'Sepia' }));

    expect(onChange).toHaveBeenCalledWith('sepia');
  });

  it('moves selection with arrow keys', () => {
    const onChange = vi.fn();
    renderPicker('light', onChange);

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Light' }), {
      key: 'ArrowRight',
    });
    expect(onChange).toHaveBeenLastCalledWith('dark');

    fireEvent.keyDown(screen.getByRole('radio', { name: 'Light' }), {
      key: 'End',
    });
    expect(onChange).toHaveBeenLastCalledWith('contrast');
  });
});
