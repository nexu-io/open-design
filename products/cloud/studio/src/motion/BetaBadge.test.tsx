// @vitest-environment happy-dom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { BetaBadge } from './BetaBadge';

globalThis.IS_REACT_ACT_ENVIRONMENT = true;
let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); });

it('renders a static, untranslated Beta label without link, button or tooltip trigger', () => {
  act(() => root.render(<BetaBadge />));
  const badge = container.querySelector('.om-beta-badge')!;
  expect(badge.tagName).toBe('SPAN');
  expect(badge.textContent).toBe('Beta');
  expect(badge.getAttribute('data-size')).toBe('xs');
  expect(container.querySelector('a, button, [tabindex], [data-base-ui-tooltip-trigger]')).toBeNull();
});
