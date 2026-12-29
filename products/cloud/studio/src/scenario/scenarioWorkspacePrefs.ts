import { safeLocalStorage } from '../utils/safeStorage';

export const HIGHLIGHT_DURATION_MS = 1500;
export const POOL_WIDTH_STORAGE_KEY = 'opendesign.scenario.poolWidth';
export const POOL_COLLAPSED_STORAGE_KEY = 'opendesign.scenario.poolCollapsed';
export const WORKBENCH_WIDTH_STORAGE_KEY = 'opendesign.scenario.workbenchWidth';
export const DEFAULT_POOL_WIDTH = 320;
export const MIN_POOL_WIDTH = 240;
const MAX_POOL_WIDTH = 520;
export const POOL_KEYBOARD_STEP = 20;
export const DEFAULT_WORKBENCH_WIDTH = 620;
export const MIN_WORKBENCH_WIDTH = 380;
const MAX_WORKBENCH_WIDTH = 860;
export const WORKBENCH_KEYBOARD_STEP = 24;

export function maxPoolWidthFor(containerWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return MAX_POOL_WIDTH;
  return Math.max(MIN_POOL_WIDTH, Math.min(MAX_POOL_WIDTH, Math.floor(containerWidth * 0.45)));
}

export function clampPoolWidth(width: number, maxWidth: number): number {
  if (!Number.isFinite(width)) return DEFAULT_POOL_WIDTH;
  return Math.max(MIN_POOL_WIDTH, Math.min(maxWidth, Math.round(width)));
}

export function readStoredPoolWidth(): number {
  const raw = safeLocalStorage()?.getItem(POOL_WIDTH_STORAGE_KEY);
  if (!raw) return DEFAULT_POOL_WIDTH;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? clampPoolWidth(parsed, MAX_POOL_WIDTH) : DEFAULT_POOL_WIDTH;
}

export function maxWorkbenchWidthFor(containerWidth: number, reservedPoolWidth: number): number {
  if (!Number.isFinite(containerWidth) || containerWidth <= 0) return MAX_WORKBENCH_WIDTH;
  return Math.max(MIN_WORKBENCH_WIDTH, Math.min(MAX_WORKBENCH_WIDTH, Math.floor(containerWidth - reservedPoolWidth - 280)));
}

export function clampWorkbenchWidth(width: number, maxWidth: number): number {
  if (!Number.isFinite(width)) return DEFAULT_WORKBENCH_WIDTH;
  return Math.max(MIN_WORKBENCH_WIDTH, Math.min(maxWidth, Math.round(width)));
}

export function readStoredWorkbenchWidth(): number {
  const raw = safeLocalStorage()?.getItem(WORKBENCH_WIDTH_STORAGE_KEY);
  if (!raw) return DEFAULT_WORKBENCH_WIDTH;
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? clampWorkbenchWidth(parsed, MAX_WORKBENCH_WIDTH) : DEFAULT_WORKBENCH_WIDTH;
}

export function readStoredPoolCollapsed(): boolean {
  return safeLocalStorage()?.getItem(POOL_COLLAPSED_STORAGE_KEY) === 'true';
}
