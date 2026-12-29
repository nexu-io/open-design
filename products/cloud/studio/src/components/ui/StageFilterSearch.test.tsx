// @vitest-environment happy-dom
import { act, useState } from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanupMounted, mountHost } from './mountHost.testHelpers';
import { StageFilterSearch } from './StageFilterSearch';

afterEach(cleanupMounted);

function mountSearch(initialValue = '') {
  const clear = vi.fn();
  let pin!: (value: boolean) => void;
  function Example() {
    const [pinned, setPinned] = useState(false);
    const [value, setValue] = useState(initialValue);
    pin = setPinned;
    return (
      <StageFilterSearch pinned={pinned} value={value} label="Search games"
        onClear={() => { clear(); setValue(''); }}>
        <input aria-label="Search games" value={value} onChange={e => setValue(e.target.value)} />
      </StageFilterSearch>
    );
  }
  const host = mountHost(<Example />);
  return {
    pin: (value: boolean) => act(() => pin(value)),
    trigger: () => host.querySelector<HTMLButtonElement>('button[aria-label="Search games"]'),
    input: () => host.querySelector('input'),
    clear,
  };
}

it('collapses only on pin, focuses on click and closes an empty field on blur', () => {
  const search = mountSearch();
  expect(search.input()).toBeTruthy();
  search.pin(true);
  expect(search.input()).toBeNull();
  act(() => search.trigger()!.click());
  expect(document.activeElement).toBe(search.input());
  act(() => search.input()!.blur());
  expect(search.trigger()).toBeTruthy();
  search.pin(false);
  expect(search.input()).toBeTruthy();
  expect(search.clear).not.toHaveBeenCalled();
});

it('preserves a focused field through scroll transitions, even before composition produces text', () => {
  const search = mountSearch();
  const input = search.input()!;
  act(() => input.focus());
  search.pin(true);
  expect(document.activeElement).toBe(input);
  expect(search.input()).toBe(input);
  search.pin(false);
  expect(search.input()).toBe(input);
});

it('keeps an existing query visible and ignores Escape during composition', () => {
  const search = mountSearch('arcade');
  search.pin(true);
  const input = search.input()!;
  expect(input.value).toBe('arcade');
  const escape = (isComposing: boolean) => act(() => {
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', isComposing }));
  });
  escape(true);
  expect(search.clear).not.toHaveBeenCalled();
  escape(false);
  expect(search.clear).toHaveBeenCalledTimes(1);
  expect(search.trigger()).toBeTruthy();
  search.pin(false);
  expect(search.input()?.value).toBe('');
});
