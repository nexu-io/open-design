import { useMvpEditor } from "../motion/StudioHost";
import { trackStudioClick } from "../motion/editorTracking";
import { useI18n } from "../i18n/I18n";
import { memo, Suspense, useCallback, type ReactNode } from "react";
import { FileTree } from "./editor/FileTree";
import { FileListError } from "./sidebar/FileListLoading";
import { MediaPreview } from "./MediaPreview";
import { AssetsTab } from "./sidebar/AssetsTab";
import type { BlockPreviewInfo } from "./sidebar/BlocksTab";
import { CaptionsPanel } from "../motion/CaptionsPanel";
import { TranscriptPanel } from "./studioPanelImports";
import { lazyWithChunkReload } from "../utils/chunkReload";
import { CompositionsPanel } from "./sidebar/CompositionsPanel";
import { SidebarLintButton } from "./sidebar/SidebarLintButton";
import { Dock } from "./dock/Dock";
import { useDockLayoutStore } from "./dock/dockLayoutStore";
import { isMediaFile } from "../utils/mediaTypes";
import { useStudioShellContext } from "../contexts/StudioContext";
import { useFileManagerContext } from "../contexts/FileManagerContext";
import { getPersistedRenderSettings } from "./renders/renderSettings";

const BlocksTab = lazyWithChunkReload(() => import("./sidebar/BlocksTab").then(m => ({ default: m.BlocksTab })));
const SourceEditor = lazyWithChunkReload(() => import('./editor/SourceEditor').then(module => ({ default: module.SourceEditor })), { viteOnly: true });

interface StudioLeftPanelsProps {
  onSelectComposition: (comp: string) => void;
  onAddBlock: (blockName: string) => unknown;
  onPreviewBlock?: (preview: BlockPreviewInfo | null) => void;
  onLint: () => void;
  linting: boolean;
  lintFindingCount?: number;
  lintHasError?: boolean;
  lintFindingsByFile?: Map<string, { count: number; messages: string[] }>;
  onAddAssetToTimeline?: (path: string) => unknown;
  onAddCompositionToTimeline?: (path: string) => void;
}

function PanelColumn({ footer, children }: { footer: ReactNode; children: ReactNode }) {
  return (
    <div className="flex h-full min-h-0 flex-col overflow-hidden">
      <div className="flex min-h-0 flex-1 flex-col">{children}</div>
      {footer}
    </div>
  );
}

// fallow-ignore-next-line complexity
export const StudioLeftPanels = memo(function StudioLeftPanels({
  onSelectComposition,
  onAddBlock,
  onPreviewBlock,
  onLint,
  linting,
  lintFindingCount,
  lintHasError,
  lintFindingsByFile,
  onAddAssetToTimeline,
  onAddCompositionToTimeline,
}: StudioLeftPanelsProps) {
  const mvp = useMvpEditor();
  const { projectId, activeCompPath, renderQueue, waitForPendingDomEditSaves } = useStudioShellContext();
  const {
    compositions,
    assets,
    assetNames,
    handleRenameAsset,
    editingFile,
    fileTree,
    fileTreeLoaded,
    fileTreeError,
    revealSourceOffset,
    handleFileSelect,
    handleCreateFile,
    handleCreateFolder,
    handleDeleteFile,
    handleRenameFile,
    handleDuplicateFile,
    handleMoveFile,
    handleImportFiles,
    refreshFileTree,
    handleContentChange,
    flushPendingSourceSave,
    getPendingSourceCandidate,
  } = useFileManagerContext();

  const handleRenderComposition = useCallback(
    async (comp: string) => {
      // startRender refuses without an encoder and reports why as a row in the
      // Renders panel, which may be closed or behind another tab: bring it up.
      if (renderQueue.ffmpegMissing) {
        useDockLayoutStore.getState().activatePanel("renders");
        return;
      }
      await waitForPendingDomEditSaves();
      const { format, quality, fps, gpu } = getPersistedRenderSettings();
      await renderQueue.startRender({ composition: comp, format, quality, fps, gpu, origin: "composition_card" });
    },
    [renderQueue, waitForPendingDomEditSaves],
  );

  const importFiles = async (files: FileList, dir?: string) => {
    await handleImportFiles(files, dir);
  };
  const importAssets = async (files: FileList, entryPoint?: "assets_button" | "assets_drop") => {
    await handleImportFiles(files, undefined, entryPoint);
  };
  const lintButton = mvp ? null : (
    <SidebarLintButton
      onLint={onLint}
      linting={linting}
      findingCount={lintFindingCount}
      hasError={lintHasError}
    />
  );

  return (
    <>
      <Dock.Panel id="compositions">
        <PanelColumn footer={lintButton}>
          <CompositionsPanel
            projectId={projectId}
            compositions={compositions}
            loading={!fileTreeLoaded}
            error={fileTreeError}
            onRetry={refreshFileTree}
            onSelect={(...args: Parameters<typeof onSelectComposition>) => {
              trackStudioClick("clips", "select_clip", projectId);
              return onSelectComposition(...args);
            }}
            onAddToTimeline={mvp ? undefined : onAddCompositionToTimeline}
            onRenderComposition={mvp ? undefined : handleRenderComposition}
            isRendering={renderQueue.exportBusy}
            lintFindingsByFile={lintFindingsByFile}
          />
        </PanelColumn>
      </Dock.Panel>
      <Dock.Panel id="assets">
        <PanelColumn footer={lintButton}>
          <AssetsTab
            projectId={projectId}
            assets={assets}
            loading={!fileTreeLoaded}
            error={fileTreeError}
            onRetry={refreshFileTree}
            onImport={importAssets}
            onLibraryImport={refreshFileTree}
            onDelete={handleDeleteFile}
            assetNames={assetNames}
            onRename={handleRenameAsset}
            onAddAssetToTimeline={onAddAssetToTimeline}
          />
        </PanelColumn>
      </Dock.Panel>
      <Dock.Panel id="transcript"><TranscriptPanel onAddToTimeline={onAddAssetToTimeline} /></Dock.Panel>
      <Dock.Panel id="captions"><CaptionsPanel /></Dock.Panel>
      <Dock.Panel id="code">
        <PanelColumn footer={lintButton}>
          <div className="flex min-h-0 flex-1">
            {fileTree.length > 0 && (
              <div className="w-[160px] shrink-0 border-r border-neutral-800 overflow-y-auto">
                <FileTree
                  files={fileTree}
                  activeFile={editingFile?.path ?? null}
                  onSelectFile={handleFileSelect}
                  onCreateFile={handleCreateFile}
                  onCreateFolder={handleCreateFolder}
                  onDeleteFile={handleDeleteFile}
                  onRenameFile={handleRenameFile}
                  onDuplicateFile={handleDuplicateFile}
                  onMoveFile={handleMoveFile}
                  onImportFiles={importFiles}
                  lintFindingsByFile={lintFindingsByFile}
                />
              </div>
            )}
            <div className="flex-1 overflow-hidden min-w-0">
              {fileTreeError && fileTree.length === 0 && !editingFile ? (
                <FileListError onRetry={refreshFileTree} />
              ) : (
                <CodeBody
                  projectId={projectId}
                  editingFile={editingFile}
                  revealOffset={revealSourceOffset}
                  onChange={handleContentChange}
                  onFlush={flushPendingSourceSave}
                  hasPendingChange={() => Boolean(getPendingSourceCandidate())}
                />
              )}
            </div>
          </div>
        </PanelColumn>
      </Dock.Panel>
      <Dock.Panel id="catalog">
        <PanelColumn footer={lintButton}>
          <BlocksTab onAddBlock={onAddBlock} onPreviewBlock={onPreviewBlock} />
        </PanelColumn>
      </Dock.Panel>
    </>
  );
});

function CodeBody({
  projectId,
  editingFile,
  revealOffset,
  onChange,
  onFlush,
  hasPendingChange,
}: {
  projectId: string;
  editingFile: { path: string; content: string | null; submitted?: string } | null;
  revealOffset: React.ComponentProps<typeof SourceEditor>["revealOffset"];
  onChange: (content: string) => void;
  onFlush: () => void;
  hasPendingChange: () => boolean;
}) {
  const { t } = useI18n();
  if (!editingFile) {
    return (
      <div className="flex items-center justify-center h-full text-neutral-600 text-sm">
        {t("Select a file to edit")}</div>
    );
  }
  if (isMediaFile(editingFile.path)) {
    return <MediaPreview projectId={projectId} filePath={editingFile.path} />;
  }
  // Never mount the editor on unloaded content: a keystroke would autosave an
  // empty document over the real file.
  const loadingFile = (
    <div className="flex h-full items-center justify-center text-[11px] text-neutral-600">
      {t("Loading")}{" "}{editingFile.path}…
    </div>
  );
  if (editingFile.content == null) return loadingFile;
  return <Suspense fallback={loadingFile}>
    <SourceEditor
      content={editingFile.content}
      submitted={editingFile.submitted}
      filePath={editingFile.path}
      onChange={onChange}
      onFlush={onFlush}
      hasPendingChange={hasPendingChange}
      revealOffset={revealOffset}
    />
  </Suspense>;
}
