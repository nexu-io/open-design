import { useEffect, useId, useState } from "react";
import { useNearViewport } from "../../hooks/useNearViewport";
import { resolveMediaPreviewUrl } from "../../player/components/thumbnailUtils";
import { usePlayerStore } from "../../player/store/playerStore";
import { mediaThumbnailRevisionOf } from "../../player/store/thumbnailSlice";
import { useDockPanelVisible } from "../dock/Dock";

/** Preview a project font under a private family in the editor, outside the composition. */
export function FontSample({ asset, projectId }: { asset: string; projectId: string }) {
  const [node, setNode] = useState<HTMLSpanElement | null>(null);
  const visible = useNearViewport(node, useDockPanelVisible());
  const revision = usePlayerStore(s => mediaThumbnailRevisionOf(s.thumbnailRevisions, asset));
  const family = "asset-sample-" + useId().replace(/[^a-z0-9_-]/gi, "");

  useEffect(() => {
    if (!visible || typeof FontFace === "undefined" || !document.fonts) return;
    const url = resolveMediaPreviewUrl(asset, projectId) + (revision ? "?revision=" + revision : "");
    const face = new FontFace(family, "url(" + JSON.stringify(url) + ")", { display: "swap" });
    document.fonts.add(face);
    return () => { document.fonts.delete(face); };
  }, [asset, projectId, revision, family, visible]);

  return (
    <span ref={setNode} className="motion-asset-sample" aria-hidden="true"
      style={{ fontFamily: family + ", sans-serif" }}>Aa</span>
  );
}
