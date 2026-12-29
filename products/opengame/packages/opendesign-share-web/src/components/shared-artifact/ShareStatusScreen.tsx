"use client";

import { Button } from "@/components/ui/button";
import { type I18nKey, useI18n } from "@/lib/i18n-context";
import type { ShareViewerStopReason } from "@/lib/share-stop-contract.gen";
import {
  type ShareErrorState,
  normalizeShareStopReason,
} from "@/lib/shared-artifact-status";
import { useId } from "react";
import styles from "./ShareStatusScreen.module.css";
import { BrokenLinkIcon, StatusRefreshIcon } from "./icons";

const errorCopy: Record<
  ShareErrorState,
  { title: I18nKey; description: I18nKey }
> = {
  E1: {
    title: "share.error.stopped.title",
    description: "share.error.stopped.description",
  },
  E2: {
    title: "share.error.unavailable.title",
    description: "share.error.unavailable.description",
  },
  E3: {
    title: "share.error.invalid.title",
    description: "share.error.invalid.description",
  },
};

export type ShareStatusScreenProps =
  | { state: "E1"; reason?: ShareViewerStopReason }
  | {
      state: "E2";
      onReload: () => void;
      retryPending?: boolean;
      retryFailed?: boolean;
    }
  | { state: "E3" };

/**
 * Controlled by the read owner: keep this component mounted during retries,
 * and set retryFailed after a failed attempt. Do not key it by retry count.
 * No transport or navigation is implied by the reload action.
 */
export function ShareStatusScreen(props: ShareStatusScreenProps) {
  const { t } = useI18n();
  const titleId = useId();
  const descriptionId = useId();
  const reason =
    props.state === "E1"
      ? normalizeShareStopReason(props.reason)
      : "unspecified";
  const copy =
    reason === "source_deleted"
      ? {
          title: "share.error.deleted.title" as const,
          description: "share.error.deleted.description" as const,
        }
      : reason === "stopped_by_owner"
        ? {
            title: "share.error.ownerStopped.title" as const,
            description: "share.error.stopped.description" as const,
          }
        : errorCopy[props.state];
  const description =
    props.state === "E2" && props.retryPending
      ? "share.error.unavailable.retryPending"
      : props.state === "E2" && props.retryFailed
        ? "share.error.unavailable.retryFailed"
        : copy.description;

  return (
    <main
      className={styles.screen}
      aria-labelledby={titleId}
      aria-describedby={descriptionId}
      data-share-state={props.state}
    >
      {/* OPEND-3512 (E1/E2/E3): no brand mark, header or footer. */}
      <div className={styles.body}>
        <div className={styles.content}>
          <div
            className={styles.symbol}
            aria-hidden="true"
            data-share-status-symbol=""
          >
            {props.state === "E2" ? <StatusRefreshIcon /> : <BrokenLinkIcon />}
          </div>
          <h1 id={titleId} className={styles.title}>
            {t(copy.title)}
          </h1>
          <p
            id={descriptionId}
            className={styles.description}
            aria-live="polite"
            aria-atomic="true"
          >
            {t(description)}
          </p>
          {props.state === "E2" ? (
            <Button
              key="reload"
              type="button"
              variant="dark-pill"
              className={styles.reload}
              onClick={props.onReload}
              disabled={props.retryPending}
              aria-busy={props.retryPending || undefined}
              aria-describedby={descriptionId}
              data-share-action="reload"
            >
              {props.retryPending ? (
                <span
                  className={styles.spinner}
                  aria-hidden="true"
                  data-share-retry-spinner=""
                />
              ) : null}
              {t(
                props.retryPending
                  ? "share.error.unavailable.loading"
                  : "share.error.unavailable.reload",
              )}
            </Button>
          ) : null}
        </div>
      </div>
    </main>
  );
}
