import {
  SHARE_VIEWER_STOP_REASONS,
  type ShareViewerStopReason,
} from "@/lib/share-stop-contract.gen";

/** Missing/unknown reasons never imply that the owner stopped the share. */
export function normalizeShareStopReason(
  value: unknown,
): ShareViewerStopReason {
  return (
    SHARE_VIEWER_STOP_REASONS.find((reason) => reason === value) ??
    "unspecified"
  );
}

/** Final-design numbering: E1 stopped, E2 retryable, E3 invalid. */
export type ShareErrorState = "E1" | "E2" | "E3";

/** Explicit invalid statuses are terminal; unknown/network/5xx and bare 410 retry. */
export function classifyShareError(
  status?: number | null,
  code?: string | null,
): ShareErrorState {
  if (status === 410 && code === "SHARE_STOPPED") return "E1";
  if (status === 400 || status === 403 || status === 404) return "E3";
  return "E2";
}
