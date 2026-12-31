// Design-system preview surface — showcase thumbnail with a brand-patch fallback.
//
// Most design-system plugins reference an upstream design system in
// `od.context.designSystem.ref`. When available, reuse the same
// showcase route as the detail modal so the home grid reads like real
// website thumbnails rather than synthetic color swatches. The iframe
// uses native lazy loading so off-screen cards do not eagerly render.

import { useEffect, useState } from 'react';
import { isVisualStabilityMode } from '../../../utils/visualStability';
import { workspaceAccountScopedCacheKey } from '../../../collab/workspace-identity';
import { designSystemShowcaseUrl, fetchDesignSystemShowcaseFrameUrl } from '../../../providers/registry';
import type { DesignPreviewSpec } from '../preview';

interface Props {
  preview: DesignPreviewSpec;
  inView: boolean;
}

export function DesignSystemSurface({ preview, inView }: Props) {
  if (!preview.designSystemId) return <DesignPatch preview={preview} />;
  return (
    <ShowcaseCard
      key={JSON.stringify([preview.designSystemId, workspaceAccountScopedCacheKey(preview.workspaceContext)])}
      id={preview.designSystemId}
      preview={preview}
      inView={inView}
    />
  );
}

function ShowcaseCard({ id, preview, inView }: Props & { id: string }) {
  const [src, setSrc] = useState<string | null>(null);
  const { workspaceContext } = preview;

  useEffect(() => {
    const eager = isVisualStabilityMode();
    if (!inView && !eager) {
      setSrc(null);
      return;
    }
    const controller = new AbortController();
    function load() {
      if (location.protocol !== 'od:') {
        setSrc(designSystemShowcaseUrl(id, workspaceContext));
        return;
      }
      void fetchDesignSystemShowcaseFrameUrl(id, workspaceContext, controller.signal).then((url) => {
        if (!controller.signal.aborted) setSrc(url);
      });
    }
    const timer = eager ? undefined : window.setTimeout(load, 520);
    if (eager) load();
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [id, inView, workspaceContext]);

  return (
    <div className="plugins-home__design plugins-home__design--showcase">
      <div className="plugins-home__design-showcase">
        {src ? (
          <iframe
            title={`${preview.brand} showcase preview`}
            src={src}
            sandbox="allow-scripts"
            loading="lazy"
            tabIndex={-1}
            aria-hidden
            className="plugins-home__design-iframe"
          />
        ) : (
          <DesignPatch preview={preview} />
        )}
      </div>
    </div>
  );
}

function DesignPatch({ preview }: { preview: DesignPreviewSpec }) {
  const [primary, secondary, ink] = preview.swatches;
  return (
    <div
      className="plugins-home__design"
      style={{
        background: `linear-gradient(135deg, ${primary} 0%, ${secondary} 100%)`,
        color: ink,
      }}
    >
      <div className="plugins-home__design-headline">
        The system that <br />
        makes <strong>{preview.brand}</strong> <br />
        feel like {preview.brand}.
      </div>
      <div className="plugins-home__design-specimen" aria-hidden>
        <span>Aa</span>
        <span>Bb</span>
        <span>Cc</span>
      </div>
      <div className="plugins-home__design-swatches" aria-hidden>
        {preview.swatches.map((c, i) => (
          <span key={i} style={{ background: c }} />
        ))}
      </div>
    </div>
  );
}
