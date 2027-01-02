// @vitest-environment happy-dom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { studioEvents } from '../../../tracking/events.ts';
import { validProperties } from '../../../tracking/core.ts';
import { Menu } from '../components/ui/Menu';
import { I18nProvider } from '../i18n/I18n';
import { BalanceMenuItem, BalanceRing, formatBalance, planLabel, quotaShare } from './BalanceEntry';
import { trackMotion } from './tracking';
import { trackV2ElementClicked } from './trackingV2';
import { clearActiveTemplateAttribution, rememberActiveTemplateAttribution } from './entitlementAttribution';

vi.mock('./trackingV2', () => ({ trackV2ElementClicked: vi.fn() }));
vi.mock('./tracking', () => ({ trackMotion: vi.fn(async () => 'queued') }));
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;
beforeEach(() => {
  vi.mocked(trackMotion).mockClear();
  vi.mocked(trackV2ElementClicked).mockClear();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});
afterEach(() => { act(() => root.unmount()); container.remove(); clearActiveTemplateAttribution(); });

it('formats the balance as dollars with two decimals', () => {
  expect(formatBalance('4.8')).toBe('$4.80');
  expect(formatBalance('12.3456')).toBe('$12.35');
  expect(formatBalance('0')).toBe('$0.00');
  expect(formatBalance('75.0000')).toBe('$75.00');
});

it('formats large, negative, tiny and malformed balances the same way everywhere', () => {
  expect(formatBalance('1234567.891')).toBe('$1,234,567.89');
  expect(formatBalance('-1.5')).toBe('-$1.50');
  expect(formatBalance('-0.004')).toBe('$0.00');
  expect(formatBalance('0.004')).toBe('<$0.01');
  expect(formatBalance('0.005')).toBe('$0.01');
  expect(formatBalance('n/a')).toBe('$n/a');
});

it('reads the share of the plan quota left, and nothing when there is no quota', () => {
  expect(quotaShare({ kind: '7d', remainingPercent: 62, resetsAt: null })).toBe(0.62);
  expect(quotaShare({ kind: '5h', remainingPercent: 0, resetsAt: null })).toBe(0);
  expect(quotaShare(undefined)).toBeNull();
});

it('draws the credits left as the avatar ring and flags low quota at or below 25%', () => {
  act(() => root.render(<BalanceRing share={0.62} />));
  const paths = container.querySelectorAll('path');
  expect(paths).toHaveLength(2);
  expect(paths[1].getAttribute('stroke-dasharray')).toBe('62 100');
  expect(paths[1].hasAttribute('data-low')).toBe(false);
  act(() => root.render(<BalanceRing share={0.93} />));
  const ninetyThree = container.querySelectorAll('path');
  expect(ninetyThree[1].getAttribute('stroke-dasharray')).toBe('93 100');
  expect(ninetyThree[1].getAttribute('stroke-dashoffset')).toBeNull();
  act(() => root.render(<BalanceRing share={1} />));
  const full = container.querySelectorAll('path');
  expect(full[1].getAttribute('stroke-dasharray')).toBe('94 100');
  expect(full[1].getAttribute('stroke-dashoffset')).toBe('-3');
  expect(container.querySelector('svg')?.getAttribute('data-share')).toBe('100');
  act(() => root.render(<BalanceRing share={0.25} />));
  const lowPaths = container.querySelectorAll('path');
  expect(lowPaths).toHaveLength(2);
  expect(lowPaths[1].getAttribute('data-low')).toBe('true');
  act(() => root.render(<BalanceRing share={0} />));
  expect(container.querySelectorAll('path')).toHaveLength(1);
  expect(container.querySelector('svg[data-depleted="true"] circle')?.getAttribute('r')).toBe('1');
  act(() => root.render(<BalanceRing share={0.05} />));
  expect(container.querySelector('circle')).toBeNull();
  expect(container.querySelector('path[data-low="true"]')?.getAttribute('stroke-dasharray')).toBe('5 100');
});

const renderItem = (props: Parameters<typeof BalanceMenuItem>[0]) => act(() => root.render(<I18nProvider initialLocale="zh-CN"><Menu open trigger={<button type="button">menu</button>}>
  <BalanceMenuItem {...props} />
</Menu></I18nProvider>));
const menuItem = () => [...document.querySelectorAll('[role="menuitem"]')].find(node => node.textContent?.includes('剩余')) as HTMLElement;

it('shows the plan quota left as a percentage and bar, with the wallet below, and opens Subscription & usage', async () => {
  const openUsage = vi.fn();
  rememberActiveTemplateAttribution({ gameId: 'recommended-game' });
  renderItem({ balance: '12.4', quota: { kind: '7d', remainingPercent: 62, resetsAt: null }, trackingPage: 'explore', openUsage });
  await act(async () => {});
  const item = menuItem();
  expect(item.textContent).toContain('套餐额度');
  expect(item.textContent).toContain('剩余 62%');
  expect(item.textContent).toContain('可用余额 $12.40');
  expect(item.querySelector('[style*="width: 62%"]')).not.toBeNull();
  await act(async () => { item.click(); });
  expect(openUsage).toHaveBeenCalledTimes(1);
  expect(trackV2ElementClicked).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    page: 'explore', area: 'header', element: 'manage_subscription', work_id: 'recommended-game',
  }));
  const click = vi.mocked(trackMotion).mock.calls.find(([event]) => event === 'ui_click')![1] as Record<string, unknown>;
  expect(click).toMatchObject({ page_name: 'explore', area: 'header', element: 'open_balance' });
  expect(validProperties(studioEvents, 'ui_click', click)).toBe(true);
});

it('falls back to the wallet balance left, with no bar, when the plan has no quota', async () => {
  renderItem({ balance: '5', trackingPage: 'explore', openUsage: vi.fn() });
  await act(async () => {});
  const item = menuItem();
  expect(item.textContent).toContain('可用余额');
  expect(item.textContent).toContain('剩余 $5.00');
  expect(item.querySelector('[style*="width"]')).toBeNull();
});

it('names the plan under the account name', () => {
  const t = (message: string, values?: Record<string, string | number>) => ({ 'Free plan': '免费版', '{plan} plan': `${values?.plan} 套餐` })[message] ?? message;
  expect(planLabel('free', t)).toBe('免费版');
  expect(planLabel('plus', t)).toBe('Plus 套餐');
  expect(planLabel('Pro', t)).toBe('Pro 套餐');
  expect(planLabel('ultra_400', t)).toBe('Ultra 400 套餐');
  expect(planLabel('go_max', t)).toBe('Go Max 套餐');
});

it('uses Pricing 2026 spring-green usage ring and shields account-menu promo rows from generic gray hover', () => {
  const balanceCss = readFileSync(resolve(import.meta.dirname, './BalanceEntry.module.css'), 'utf8');
  const balanceTsx = readFileSync(resolve(import.meta.dirname, './BalanceEntry.tsx'), 'utf8');
  const appCss = readFileSync(resolve(import.meta.dirname, './application.css'), 'utf8');
  expect(balanceCss).toMatch(/\.ringFill\s*\{[^}]*stroke:\s*var\(--motion-promo-green-accent\);/);
  expect(balanceTsx).toContain('data-sidebar-upgrade-control="true"');
  expect(appCss).toContain(':not(:disabled, [data-disabled], [aria-disabled="true"], [data-sidebar-upgrade-control])');
});
