import type { MountContext, ShellSdk } from "@opendesignai/shell-sdk";
import type { I18nAdapters, LanguageOption, MessageValues, TrackedEvents, Tracker } from "@opendesignai/shell-sdk/react";

export type Off = () => void;
export type Area = "local" | "session";
export type Change = { key: string | null, newValue: string | null };
export type Service = "game" | "agent" | "media" | "catalog" | "publish";
export interface GameHost<E extends TrackedEvents = TrackedEvents, L extends readonly LanguageOption[] = readonly LanguageOption[]> {
  session: ShellSdk["session"];
  billing: ShellSdk["billing"];
  chrome: ShellSdk["chrome"];
  projects?: ShellSdk["projects"];
  config: { previewOrigin?: string; ready(): Promise<void>; market(): "cn" | "global" | undefined; subscribe(listener: () => void): Off };
  models?: ShellSdk["models"];
  basePath: MountContext["basePath"];
  root: HTMLElement;
  portalRoot: HTMLElement;
  account: {
    owner(): string | null;
    diskless(): boolean;
    subscribe(changed: () => void): Off;
  };
  route: {
    current(): URL;
    go(relative: string, options?: { replace?: boolean }): Promise<void>;
    openProject(kind: "design" | "motion", id: string): Promise<void>;
    focusRunningTask(): boolean;
  };
  notifyBuild(chatId: string, title: string): Promise<boolean>;
  storage: {
    hydrate(area: Area, keys: readonly string[]): Promise<void>;
    /** Synchronous reads only see the hydrated snapshot. */
    read(area: Area, key: string): string | null;
    keys(area: Area, prefix: string): readonly string[];
    write(area: Area, key: string, value: string | null): void;
    notify(area: Area, key: string): void;
    subscribe(area: Area, listener: (change: Change) => void): Off;
    /** Reject if any pending write failed. */
    flush(options?: { retryFailed: true }): Promise<void>;
    generation(): number;
    hasChanges(): boolean;
    subscribeChanges(listener: () => void): Off;
  };
  tracking: Pick<Tracker<E>, "track" | "send" | "flush">;
  api: {
    writes: ReturnType<typeof import("./api/writes.ts").createWriteGuard>;
    url(service: Service, path: string): URL;
    request(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
    events(url: URL, onData: (event: MessageEvent) => void, onFailure: (error: unknown) => void): Off;
  };
  i18n: I18nAdapters<L, MessageValues>;
  signal: AbortSignal;
  dispose(): Promise<void>;
}

// A mount keeps its concrete tracker and locale catalog. Consumers of the
// shared binding can only call operations valid for every event and locale.
export type BoundGameHost = Omit<GameHost, "tracking" | "i18n"> & {
  tracking: Pick<GameHost["tracking"], "flush">;
  i18n: {
    useI18n(): Omit<ReturnType<GameHost["i18n"]["useI18n"]>, "setLocale">;
  };
};
