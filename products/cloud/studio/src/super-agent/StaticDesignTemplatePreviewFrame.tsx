interface StaticDesignTemplatePreviewFrameProps {
  id: string;
  reloadKey: number;
  title: string;
  url: string;
  viewport: 'desktop' | 'tablet' | 'mobile';
}

export function StaticDesignTemplatePreviewFrame({
  id,
  reloadKey,
  title,
  url,
  viewport,
}: StaticDesignTemplatePreviewFrameProps) {
  const frameStyle = viewport === 'mobile'
    ? { width: 390, height: 844, maxWidth: '100%', maxHeight: '100%' }
    : viewport === 'tablet'
      ? { width: 820, height: 1180, maxWidth: '100%', maxHeight: '100%' }
      : { width: '100%', height: '100%' };
  return (
    <div
      className="om-design-tpl-stage-frame-host"
      style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'auto' }}
    >
      <div className="om-design-tpl-stage-frame" style={frameStyle}>
        <iframe
          key={`${id}:${reloadKey}`}
          title={title}
          src={url}
          sandbox="allow-scripts allow-forms allow-popups"
          className="om-design-iframe"
          style={{ width: '100%', height: '100%', border: 0 }}
        />
      </div>
    </div>
  );
}
