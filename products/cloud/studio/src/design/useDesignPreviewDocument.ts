import { useEffect, useMemo, useState } from 'react';
import { designPreviewHref, type DesignProjectDetail } from '../../../shared/design-project';
import { designClient } from './designClient';
import { buildBridgeSrcDoc, withPreviewBase } from './previewBridge';

type PreviewOptions = {
  project: DesignProjectDetail | null;
  file: string | undefined;
  frameIdentity: string;
  baseRawPreviewUrl: string;
  bridgeToken: string;
  embedded: boolean;
  historical: boolean;
  previewing: boolean;
  fileContent: string;
  unavailable: string;
};

export function useDesignPreviewDocument({
  project, file, frameIdentity, baseRawPreviewUrl, bridgeToken,
  embedded, historical, previewing, fileContent, unavailable,
}: PreviewOptions) {
  const rawUrl = (embedded || historical || project?.previewBase) && baseRawPreviewUrl
    ? `${baseRawPreviewUrl}&omBridge=${encodeURIComponent(bridgeToken)}`
    : baseRawPreviewUrl;
  const path = file || project?.entry || '';
  const html = previewing && /\.html?$/i.test(path);
  // The remote host permits signed CORS reads but excludes the Vite parent from frame-ancestors.
  const devUrl = import.meta.env.DEV && project?.previewBase && html ? rawUrl : '';
  const [snapshot, setSnapshot] = useState<{ identity: string; html: string | null }>();
  useEffect(() => {
    if (!devUrl) return;
    const controller = new AbortController();
    const { signal } = controller;
    void designClient.readSignedPreview(devUrl, signal).then(source => {
      if (!signal.aborted) setSnapshot({ identity: frameIdentity, html: withPreviewBase(source, new URL('.', devUrl).href) });
    }).catch(() => {
      if (!signal.aborted) setSnapshot({ identity: frameIdentity, html: null });
    });
    return () => controller.abort();
  }, [devUrl, frameIdentity]);

  const local = !project?.previewBase && !embedded && html && !historical;
  const srcDoc = useMemo(() => {
    if (devUrl) return snapshot?.identity === frameIdentity ? snapshot.html ?? unavailable : undefined;
    if (!local || !fileContent || !project) return undefined;
    const base = new URL('.', new URL(designPreviewHref(project, path), window.location.origin));
    return buildBridgeSrcDoc(fileContent, base.href, bridgeToken, false);
  }, [devUrl, snapshot, frameIdentity, unavailable, local, fileContent, project, path, bridgeToken]);
  return { src: devUrl || local ? undefined : rawUrl, srcDoc };
}
