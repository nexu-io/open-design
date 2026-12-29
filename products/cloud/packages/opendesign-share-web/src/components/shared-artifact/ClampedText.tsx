import { Button } from "@/components/ui/button";
import { shouldExpandText } from "@/lib/clamp-lines";
import { useI18n } from "@/lib/i18n-context";
import { useId, useLayoutEffect, useRef, useState } from "react";
import styles from "./ClampedText.module.css";

export function ClampedText({ text }: { text: string }) {
  // A changed body starts collapsed without sharing state with other consumers.
  return <MeasuredText key={text} text={text} />;
}

function MeasuredText({ text }: { text: string }) {
  const { t } = useI18n();
  const id = useId();
  const body = useRef<HTMLDivElement>(null);
  const [expandable, setExpandable] = useState(false);
  const [expanded, setExpanded] = useState(false);

  useLayoutEffect(() => {
    const element = body.current;
    if (!element) return;
    let disposed = false;
    const measure = () => {
      if (disposed) return;
      // Measure this exact rendered element without truncating or copying text.
      // Restore the clamp synchronously, before the browser paints.
      const previous = element.style.webkitLineClamp;
      element.style.webkitLineClamp = "unset";
      const lineHeight = Number.parseFloat(
        getComputedStyle(element).lineHeight,
      );
      const height = element.getBoundingClientRect().height;
      element.style.webkitLineClamp = previous;
      const overflows = shouldExpandText(Math.round(height / lineHeight));
      setExpandable(overflows);
      if (!overflows) setExpanded(false);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    document.fonts.addEventListener("loadingdone", measure);
    void document.fonts.ready.then(measure);
    return () => {
      disposed = true;
      observer.disconnect();
      document.fonts.removeEventListener("loadingdone", measure);
    };
  }, []);

  return (
    <div className={styles.root}>
      <div ref={body} id={id} className={styles.body} data-expanded={expanded}>
        {text}
      </div>
      {expandable ? (
        <Button
          type="button"
          variant="text-link"
          size="sm"
          className={styles.toggle}
          aria-controls={id}
          aria-expanded={expanded}
          onClick={() => setExpanded((value) => !value)}
        >
          {t(expanded ? "share.text.collapse" : "share.text.expand")}
        </Button>
      ) : null}
    </div>
  );
}
