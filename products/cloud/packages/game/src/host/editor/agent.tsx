import { useEffect, useEffectEvent, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { getGameToastStack } from "../chrome/feedback";
import { useGameHost } from "../context";
import { StudioToast } from "../../../../../studio/src/components/StudioToast";

export function AgentLaunchDialog({ onClose }: { onClose: () => void }) {
  const { chrome, signal, i18n, portalRoot } = useGameHost();
  const { t } = i18n.useI18n();
  const [failed, setFailed] = useState(false);
  const request = useRef<Promise<boolean> | null>(null);
  const finish = useEffectEvent((opened: boolean) => {
    if (opened) onClose();
    else setFailed(true);
  });
  useEffect(() => {
    let live = true;
    request.current ??= chrome.openSettings({ section: "local", source: "game" }).then((r) => r.ok);
    const settle = (opened: boolean) => {
      if (live && !signal.aborted) finish(opened);
    };
    void request.current.then(settle, () => settle(false));
    return () => { live = false; };
  }, [chrome, signal]);
  if (!failed) return null;
  // Both controls close the owner immediately. A queued exit would outlive it.
  return createPortal(
    <StudioToast message="Could not load settings" tone="error" presentation="feedback"
      onDismiss={() => onClose()} action={{ key: "game-settings", label: t("Close"), onClick: onClose }} />,
    getGameToastStack(portalRoot),
  );
}
