import type { I18nKey } from "./i18n";

/**
 * Relative labels use local calendar days, not 24-hour windows: a comment
 * from last night is "yesterday" even if only two hours have elapsed.
 * This is evaluated once per render; an already-mounted row updates on its
 * next render rather than running a timer of its own.
 */
export function shareCommentRelativeTimestamp(
  createdAt: number,
  now: number,
  t: (key: I18nKey, params?: Record<string, string | number>) => string,
  fallback: () => string,
  locale: string,
): string {
  if (!Number.isFinite(createdAt) || !Number.isFinite(now)) return fallback();
  const deltaMs = now - createdAt;
  if (deltaMs < 0) return fallback();
  if (deltaMs < 60_000) return t("share.comment.time.justNow");
  const minutes = Math.floor(deltaMs / 60_000);
  if (minutes < 60)
    return t("share.comment.time.minutesAgo", { count: minutes });
  const date = new Date(createdAt);
  const today = new Date(now);
  const sameDay = (other: Date) =>
    date.getFullYear() === other.getFullYear() &&
    date.getMonth() === other.getMonth() &&
    date.getDate() === other.getDate();
  if (sameDay(today))
    return t("share.comment.time.hoursAgo", {
      count: Math.floor(deltaMs / 3_600_000),
    });
  const yesterday = new Date(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (sameDay(yesterday)) return t("share.comment.time.yesterday");
  try {
    return date.toLocaleDateString(
      locale,
      date.getFullYear() === today.getFullYear()
        ? { month: "short", day: "numeric" }
        : { year: "numeric", month: "short", day: "numeric" },
    );
  } catch {
    return fallback();
  }
}
