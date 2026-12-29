import { useEffect, useLayoutEffect, useRef, useState, type DragEvent, type ComponentProps } from 'react';
import type { AssetComposer } from './AssetComposer';

type UploadOptions = Pick<ComponentProps<typeof AssetComposer>, 'active' | 'mode' | 'onUploadFiles'> & {
  sceneId?: string;
  framesUploadTarget?: { mode: 'frames'; supportsEndFrame: boolean };
  allowVideo?: boolean;
  showReferenceSection: boolean;
};

export function useComposerUploads({ active, allowVideo, mode, sceneId, onUploadFiles, framesUploadTarget, showReferenceSection }: UploadOptions) {
  const [draggingFiles, setDraggingFiles] = useState(false);
  const dragDepth = useRef(0);
  useEffect(() => {
    dragDepth.current = 0;
    setDraggingFiles(false);
  }, [sceneId]);

  const hasFileTransfer = (transfer?: DataTransfer | null) => Boolean(transfer && Array.from(transfer.types).includes('Files'));
  const handleReferenceDragEnter = (event: DragEvent<HTMLElement>) => {
    if (!onUploadFiles || !hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth.current++;
    setDraggingFiles(true);
  };
  const handleReferenceDragOver = (event: DragEvent<HTMLElement>) => {
    if (!onUploadFiles || !hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const handleReferenceDragLeave = (event: DragEvent<HTMLElement>) => {
    if (!onUploadFiles || !hasFileTransfer(event.dataTransfer)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDraggingFiles(false);
  };
  const handleReferenceDrop = (event: DragEvent<HTMLElement>) => {
    if (!onUploadFiles || !hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    event.stopPropagation();
    dragDepth.current = 0;
    setDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length) {
      if (framesUploadTarget) onUploadFiles(files, 'drop', framesUploadTarget);
      else onUploadFiles(files, 'drop');
    }
  };
  const handleComposerDragOver = (event: DragEvent<HTMLElement>) => {
    if (!showReferenceSection || !onUploadFiles || !hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  };
  const handleComposerDrop = (event: DragEvent<HTMLElement>) => {
    if (!showReferenceSection || !onUploadFiles || !hasFileTransfer(event.dataTransfer)) return;
    event.preventDefault();
    dragDepth.current = 0;
    setDraggingFiles(false);
    const files = Array.from(event.dataTransfer.files ?? []);
    if (files.length) {
      if (framesUploadTarget) onUploadFiles(files, 'drop', framesUploadTarget);
      else onUploadFiles(files, 'drop');
    }
  };
  const hasUploadFiles = Boolean(onUploadFiles);
  const onUploadFilesRef = useRef(onUploadFiles);
  const framesUploadTargetRef = useRef(framesUploadTarget);
  useLayoutEffect(() => {
    onUploadFilesRef.current = onUploadFiles;
    framesUploadTargetRef.current = framesUploadTarget;
  }, [onUploadFiles, framesUploadTarget]);
  useEffect(() => {
    if (!active || mode !== 'direct' || !showReferenceSection || !hasUploadFiles) return;
    const isImageClipboardFile = (file: File) => file.type.startsWith('image/')
      || (!file.type && /\.(png|jpe?g|webp|gif|avif|heic|heif|bmp|tiff?)$/i.test(file.name));
    const handleDocumentPaste = (event: ClipboardEvent) => {
      const upload = onUploadFilesRef.current;
      if (!upload || document.querySelector('[role="dialog"]')) return;
      const target = event.target instanceof HTMLElement ? event.target : null;
      const inEditable = Boolean(target && (target.matches('textarea, input, [contenteditable="true"]') || target.isContentEditable));
      const plainText = typeof event.clipboardData?.getData === 'function' ? event.clipboardData.getData('text/plain') : '';
      if (inEditable && plainText.trim().length > 0) return;
      const items = Array.from(event.clipboardData?.items ?? []);
      const itemFiles = items
        .filter(item => item.kind === 'file')
        .map(item => item.getAsFile())
        .filter((file): file is File => Boolean(file));
      const files = itemFiles.length ? itemFiles : Array.from(event.clipboardData?.files ?? []);
      const images = files.filter(file => isImageClipboardFile(file) || (allowVideo && file.type.startsWith('video/')));
      if (!images.length) return;
      event.preventDefault();
      const frameTarget = framesUploadTargetRef.current;
      if (frameTarget) upload(images, 'paste', frameTarget);
      else upload(images, 'paste');
    };
    document.addEventListener('paste', handleDocumentPaste);
    return () => document.removeEventListener('paste', handleDocumentPaste);
  }, [active, allowVideo, hasUploadFiles, mode, showReferenceSection]);
  return {
    draggingFiles, hasFileTransfer, handleReferenceDragEnter, handleReferenceDragOver, handleReferenceDragLeave,
    handleReferenceDrop, handleComposerDragOver, handleComposerDrop,
  };
}
