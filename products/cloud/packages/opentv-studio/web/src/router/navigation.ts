import type { NavigateOptions } from 'react-router';

type AppNavigateFn = (to: string, options?: NavigateOptions) => void | Promise<void>;

let appNavigate: AppNavigateFn | null = null;

export function registerAppNavigate(fn: AppNavigateFn | null): void {
  appNavigate = fn;
}

export function navigateApp(to: string, options?: NavigateOptions): boolean {
  if (!appNavigate) return false;
  void appNavigate(to, options);
  return true;
}
