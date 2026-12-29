import { Component, createElement, lazy, type CustomComponentPropsWithRef, type ComponentType } from "react";
import { getGameHost } from "../binding.ts";
import type { BoundGameHost } from "../types.ts";

type ImportView<T> = () => Promise<{ default: T }>;

// The host's Attempt boundary already retires the failed view before the
// shared Studio boundary receives the error. There is no global cache to clear.
export function resetFailedImport(_error: unknown): void {
  return;
}

export function lazyWithChunkReload<T extends ComponentType<any>>(importer: ImportView<T>) {
  return preloadableLazyWithChunkReload(importer);
}

export function preloadableLazyWithChunkReload<T extends ComponentType<any>>(importer: ImportView<T>) {
  let loaded: T | undefined;
  let pending: ReturnType<typeof importer> | undefined;
  const preload = () => pending ??= importer().then((module) => {
    loaded = module.default;
    return module;
  }, (error) => {
    pending = undefined;
    throw error;
  });

  // React.lazy retains rejections. Keep one attempt through Suspense retries,
  // then retire it when React commits the error or the product remounts.
  const attempts = new WeakMap<BoundGameHost, ReturnType<typeof lazy<T>>>();
  type Props = CustomComponentPropsWithRef<T>;
  class Attempt extends Component<{ viewProps: Props }> {
    private readonly host = getGameHost();
    componentDidCatch(error: unknown) {
      attempts.delete(this.host);
      throw error;
    }
    render() {
      if (loaded) return createElement(loaded, this.props.viewProps);
      let attempt = attempts.get(this.host);
      if (!attempt) {
        attempt = lazy(preload);
        attempts.set(this.host, attempt);
      }
      return createElement(attempt, this.props.viewProps);
    }
  }
  // React 19 passes ref to function components as a prop. Keep it off the
  // error boundary instance so only the actual view can expose a handle.
  function View(props: Props) {
    return createElement(Attempt, { viewProps: props });
  }
  return Object.assign(View, { preload });
}
