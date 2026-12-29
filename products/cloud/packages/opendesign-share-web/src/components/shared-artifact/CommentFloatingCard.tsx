import { animateWithMotion } from "@/lib/anime";
import { useI18n } from "@/lib/i18n-context";
import { shareCardPlacement } from "@/lib/share-card-placement";
import type { ShareBridgeViewportRect } from "@vela/shared";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { CSSProperties } from "react";
import cardShellStyles from "./CardShell.module.css";
import { CloseButton } from "./CloseButton";
import styles from "./CommentFloatingCard.module.css";

/**
 * Board C3/C7 floating shell shared by the composer and the comment detail.
 * Presentation + dismissal only: the caller owns what closing means
 * (clearing a selection, clearing selectedId, leaving comment mode) and
 * loses nothing about when comments can be sent.
 *
 * Composer canvas clicks are captured on the existing input shield. The first
 * warns; the second dismisses. Explicit controls retain their own actions.
 */
export function CommentFloatingCard({
  onClose,
  dismissOnOutside = false,
  children,
  anchor,
  frame,
}: {
  onClose: () => void;
  dismissOnOutside?: boolean;
  children: React.ReactNode;
  anchor?: ShareBridgeViewportRect | null;
  frame?: HTMLIFrameElement | null;
}) {
  const { t } = useI18n();
  const ref = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<CSSProperties>({
    visibility: "hidden",
  });
  const outsideArmed = useRef(false);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;
  useEffect(() => {
    if (!dismissOnOutside) return;
    const card = ref.current;
    if (!card) return;
    let animation: ReturnType<typeof animateWithMotion> | undefined;
    const reset = () => {
      outsideArmed.current = false;
      delete card.dataset.shareOutsideArmed;
      animation?.cancel();
      card.style.transform = "";
    };
    const click = (event: MouseEvent) => {
      if (!(event.target instanceof Element)) return;
      if (card.contains(event.target)) {
        reset();
        return;
      }
      if (!event.target.closest("[data-share-input-lock]")) return;
      event.preventDefault();
      event.stopPropagation();
      // A pending write keeps its draft and feedback until the result arrives.
      if (card.querySelector('[aria-busy="true"]')) return;
      if (outsideArmed.current) {
        reset();
        onCloseRef.current();
        return;
      }
      outsideArmed.current = true;
      card.dataset.shareOutsideArmed = "true";
      animation = animateWithMotion(card, {
        translateX: [0, -6, 6, -4, 4, 0],
        duration: 300,
        ease: "outQuad",
      });
    };
    document.addEventListener("click", click, true);
    card.addEventListener("input", reset);
    return () => {
      document.removeEventListener("click", click, true);
      card.removeEventListener("input", reset);
      reset();
    };
  }, [dismissOnOutside]);
  useLayoutEffect(() => {
    if (!anchor || !frame || !ref.current) {
      setPlacement({ visibility: "hidden" });
      return;
    }
    const card = ref.current;
    const update = () => {
      const next = shareCardPlacement(
        anchor,
        frame.getBoundingClientRect(),
        card.offsetHeight,
        window.innerWidth,
        window.innerHeight,
      );
      setPlacement((previous) =>
        JSON.stringify(previous) === JSON.stringify(next) ? previous : next,
      );
    };
    update();
    const observer = new ResizeObserver(update);
    observer.observe(frame);
    observer.observe(card);
    window.addEventListener("resize", update);
    window.addEventListener("scroll", update, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", update);
      window.removeEventListener("scroll", update, true);
    };
  }, [anchor, frame]);
  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.key !== "Escape" ||
        event.defaultPrevented ||
        event.isComposing ||
        event.keyCode === 229
      )
        return;
      event.preventDefault();
      onClose();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [onClose]);
  return (
    <div
      ref={ref}
      style={placement}
      className={`${cardShellStyles.shell} ${styles.shell}`}
      data-share-floating-card=""
    >
      <CloseButton
        className={styles.close}
        onClick={onClose}
        ariaLabel={t("share.page.dismiss")}
        width={20}
        height={20}
        color="#a0a0a0"
        fontSize={13}
      />
      {children}
    </div>
  );
}
