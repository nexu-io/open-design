import claudeCodeIcon from "@/assets/agent-setup/agents/claude.svg";
import codexIcon from "@/assets/agent-setup/agents/codex.svg";
import logoMark from "@/assets/open-design-official-logo.svg";
import deepSeekIcon from "@/assets/provider-logos/deepseek.svg";
import { OPENMOTION_SITE_URL } from "@/lib/game-share-remix";
import { useI18n } from "@/lib/i18n-context";
import { Button } from "open-design-ui/button";
import RiArrowLeftSLine from "open-design-ui/icons/arrow-left-s-line";
import RiArrowRightSLine from "open-design-ui/icons/arrow-right-s-line";
import RiSparkling2Fill from "open-design-ui/icons/sparkling-2-fill";
import { useEffect, useRef, useState } from "react";
import styles from "./GameShareBar.module.css";
import { ShareIcon } from "./icons";

const COLLAPSED_KEY = "vela.game-share-bar.collapsed";

function readCollapsed(fallback: boolean): boolean {
  try {
    const value = localStorage.getItem(COLLAPSED_KEY);
    return value === null ? fallback : value === "1";
  } catch {
    return fallback;
  }
}
function writeCollapsed(value: boolean) {
  try {
    localStorage.setItem(COLLAPSED_KEY, value ? "1" : "0");
  } catch {
    /* A remembered layout is a convenience only. */
  }
}

/** Agents the OpenMotion install guide supports; the copied prompt works in any of them. */
const REMIX_AGENTS = [
  { name: "Codex", icon: codexIcon },
  { name: "Claude Code", icon: claudeCodeIcon },
  { name: "DeepSeek", icon: deepSeekIcon },
] as const;

function BrandMark({ className }: { className?: string }) {
  return <img className={className} src={logoMark} alt="" aria-hidden="true" />;
}
function SparkleGlyph() {
  return <RiSparkling2Fill className={styles.glyph} aria-hidden="true" />;
}
function CheckGlyph() {
  return (
    <svg className={styles.check} viewBox="0 0 16 16" aria-hidden="true">
      <circle cx="8" cy="8" r="8" fill="#87ea5c" />
      <path
        d="m4.8 8.2 2.1 2.1 4.3-4.4"
        fill="none"
        stroke="#0a0a0a"
        strokeWidth="1.7"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
function Chevron({ direction }: { direction: "left" | "right" }) {
  return direction === "right" ? (
    <RiArrowRightSLine className={styles.glyph} aria-hidden="true" />
  ) : (
    <RiArrowLeftSLine className={styles.glyph} aria-hidden="true" />
  );
}

/**
 * OpenMotion game shares: who made it plus one-click Remix. The bar sits
 * centered at the bottom of the canvas and can be tucked to the right edge;
 * the viewer's choice is remembered on this browser.
 */
export function GameShareBar({
  buildPrompt,
  shareUrl,
  title,
  defaultCollapsed,
}: {
  /** Built on click so the copied links reflect the current document. */
  buildPrompt: () => string;
  /** The play link to pass on; it keeps the game presentation. */
  shareUrl: () => string;
  title: string;
  defaultCollapsed: boolean;
}) {
  const { t } = useI18n();
  const [collapsed, setCollapsed] = useState(() =>
    readCollapsed(defaultCollapsed),
  );
  const [copied, setCopied] = useState<
    "idle" | "copied" | "failed" | "linkCopied" | "linkFailed"
  >("idle");
  const reset = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (reset.current) clearTimeout(reset.current);
    },
    [],
  );
  const toggle = (next: boolean) => {
    setCollapsed(next);
    writeCollapsed(next);
  };
  const show = (state: typeof copied, ms: number) => {
    setCopied(state);
    if (reset.current) clearTimeout(reset.current);
    reset.current = setTimeout(() => setCopied("idle"), ms);
  };
  const remix = async () => {
    try {
      await navigator.clipboard.writeText(buildPrompt());
      show("copied", 6000);
    } catch {
      show("failed", 2400);
    }
  };
  const share = async () => {
    const url = shareUrl();
    // Touch devices get the system share sheet; a dismissed sheet is not an error.
    if (
      typeof navigator.share === "function" &&
      window.matchMedia("(pointer: coarse)").matches
    ) {
      try {
        await navigator.share({ title, url });
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === "AbortError")
          return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      show("linkCopied", 3000);
    } catch {
      show("linkFailed", 2400);
    }
  };
  const remixLabel =
    copied === "failed" ? t("share.game.remixFailed") : t("share.game.remix");

  if (collapsed)
    return (
      <div className={styles.dockRight} data-game-share-bar="collapsed">
        <Button
          type="button"
          variant="plain"
          className={styles.tab}
          onClick={() => toggle(false)}
          aria-label={t("share.game.expand")}
          title={t("share.game.expand")}
        >
          <Chevron direction="left" />
          <BrandMark className={styles.mark} />
          <span>{t("share.game.remixShort")}</span>
        </Button>
      </div>
    );

  return (
    <div className={styles.dockCenter} data-game-share-bar="expanded">
      {copied === "linkCopied" || copied === "linkFailed" ? (
        <output className={styles.toast} data-game-share-toast="">
          <div className={styles.toastTitle}>
            {copied === "linkCopied" ? <CheckGlyph /> : null}
            {copied === "linkCopied"
              ? t("share.game.linkCopied")
              : t("share.game.linkFailed")}
          </div>
          {copied === "linkCopied" ? (
            <p className={styles.toastBodyLast}>{t("share.game.linkHint")}</p>
          ) : null}
        </output>
      ) : null}
      {copied === "copied" ? (
        <output className={styles.toast} data-game-remix-toast="">
          <div className={styles.toastTitle}>
            <CheckGlyph />
            {t("share.game.remixCopied")}
          </div>
          <p className={styles.toastBodyLast}>{t("share.game.remixPasteTo")}</p>
          <ul className={styles.agents}>
            {REMIX_AGENTS.map((agent) => (
              <li key={agent.name} className={styles.agent}>
                <img src={agent.icon} alt="" aria-hidden="true" />
                {agent.name}
              </li>
            ))}
            <li
              className={styles.agentMore}
              title={t("share.game.remixMoreAgents")}
              aria-label={t("share.game.remixMoreAgents")}
            >
              …
            </li>
          </ul>
        </output>
      ) : null}
      <div className={styles.bar}>
        <a
          className={styles.brand}
          href={OPENMOTION_SITE_URL}
          target="_blank"
          rel="noopener noreferrer"
        >
          <BrandMark className={styles.mark} />
          <span className={styles.made} title={t("share.game.madeWith")}>
            {t("share.game.madeWith")}
          </span>
        </a>
        <Button
          type="button"
          variant="plain"
          className={styles.remix}
          data-state={copied}
          onClick={() => void remix()}
          title={t("share.game.remixHint")}
        >
          <SparkleGlyph />
          <span>{remixLabel}</span>
        </Button>
        <Button
          type="button"
          variant="plain"
          className={styles.icon}
          data-game-share-link=""
          aria-label={t("share.game.share")}
          onClick={() => void share()}
          title={t("share.game.shareHint")}
        >
          <ShareIcon className={styles.glyph} />
        </Button>
        <Button
          type="button"
          variant="plain"
          className={styles.collapse}
          onClick={() => toggle(true)}
          aria-label={t("share.game.collapse")}
          title={t("share.game.collapse")}
        >
          <Chevron direction="right" />
        </Button>
      </div>
    </div>
  );
}
