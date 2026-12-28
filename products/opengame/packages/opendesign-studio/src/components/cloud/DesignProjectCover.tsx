import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { captureCloudPreviewPng } from '../../comments/cloud-comment-handoff';
import type { DesignCloudClient, DesignManifestFile, DesignProjectSummary } from '../../providers/design-cloud-client';
import { File } from '../../shims/lucide-icons';
import { collectPreviewAssetPaths, rewriteProjectAssetRefsToRawUrls } from '../file-viewer-preview-assets';
import { buildStaticPreviewSrcDoc, projectStylesheets, renderPreviewMarkup } from './preview-stylesheets';
import { assetUrl, usePreviewAssets } from './usePreviewAssets';

const policy = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; base-uri 'none'; form-action 'none'";
type Props = {
  client: Pick<DesignCloudClient, 'readPreviewFile'> & {
    getProject(id: string): Promise<{ filesManifest: DesignManifestFile[] }>;
  };
  project: Pick<DesignProjectSummary, 'projectId' | 'entryPath' | 'currentVersionId'>;
};

export function DesignProjectCover({ client, project }: Props) {
  const marker = useRef<HTMLSpanElement>(null);
  const [source, setSource] = useState<{ html: string; manifest: DesignManifestFile[] }>();
  const [image, setImage] = useState<string | null>();
  const { projectId, entryPath, currentVersionId } = project;
  const versionId = currentVersionId ?? undefined;

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined' || !marker.current || !entryPath || !/\.html?$/i.test(entryPath)) return;
    const controller = new AbortController();
    const { signal } = controller;
    async function load() {
      const response = await client.readPreviewFile(projectId, entryPath, { versionId, signal });
      const html = await response.text();
      if (signal.aborted || !html.trim() || html.length > 1_500_000) return;
      // Self-contained documents need no second request for the file manifest.
      const manifest = /<link\b|<img\b|url\(|@import/i.test(html)
        ? (await client.getProject(projectId)).filesManifest : [];
      if (!signal.aborted) setSource({ html, manifest });
    }
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      void load().catch(() => { /* Leave the file icon for inaccessible projects. */ });
    });
    observer.observe(marker.current);
    return () => {
      observer.disconnect();
      controller.abort();
    };
  }, [client, projectId, entryPath, versionId]);

  if (image) return <img src={image} alt="" />;
  return <>
    <span ref={marker} aria-hidden="true" style={{ position: 'absolute', inset: 0 }}><File size={28} /></span>
    {source && image === undefined && <Capture client={client} project={project} {...source} onDone={url => {
      setSource(undefined);
      setImage(url);
    }} />}
  </>;
}

function Capture({ client, project, html, manifest, onDone }: Props & {
  html: string; manifest: DesignManifestFile[]; onDone: (url: string | null) => void;
}) {
  const path = project.entryPath;
  const { paths, sheets, names } = useMemo(() => {
    const paths = new Set(manifest.map(file => file.path));
    const sheets = projectStylesheets(html, path, paths);
    const names = [...new Set([
      ...collectPreviewAssetPaths(html, path, paths).filter(name => paths.has(name)),
      ...sheets.flatMap(sheet => sheet.path ? [sheet.path] : []),
    ])];
    return { paths, sheets, names };
  }, [html, manifest, path]);
  const assets = usePreviewAssets({ client, project }, project.currentVersionId ?? undefined, manifest, names);
  if (names.length && !assets) return null;
  const body = renderPreviewMarkup(html, sheets, assets, markup =>
    rewriteProjectAssetRefsToRawUrls(markup, path, paths, name => assetUrl(assets?.urls.get(name))));
  return createPortal(
    <iframe sandbox="allow-same-origin" referrerPolicy="no-referrer" aria-hidden="true" tabIndex={-1}
      style={{ position: 'fixed', top: 0, left: 0, width: 1280, height: 720, visibility: 'hidden', pointerEvents: 'none' }}
      srcDoc={buildStaticPreviewSrcDoc(body, policy)}
      onLoad={async event => {
        const frame = event.currentTarget;
        const doc = frame.contentDocument;
        if (doc?.URL !== 'about:srcdoc') { onDone(null); return; }
        if (!doc.body?.innerText.trim() && !doc.querySelector('img,svg,body > :not(script,style)')) {
          onDone(null);
          return;
        }
        const png = await captureCloudPreviewPng(frame);
        onDone(png ?? null);
      }} />,
    document.body,
  );
}
