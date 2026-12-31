import type { HostMapping } from "../../../build/resolve-host.ts";

export default [
  { from: "studio/src/super-agent/DeferredPromptEditor.tsx", to: "./prompt.ts", exports: ["DeferredPromptEditor"] },
  { from: "studio/src/gameHostBoundary/editor.ts", to: "./boundary.ts", exports: ["embeddedEditors"] },
  { from: "studio/src/super-agent/gamePublish/usePublishMarket.ts", to: "./boundary.ts", exports: ["usePublishMarket"] },
  { from: "studio/src/motion/MotionEditorLink.tsx", to: "./views.tsx", exports: ["MotionEditorLink"] },
  { from: "studio/src/motion/AgentSettings.tsx", to: "./agent.tsx", exports: ["AgentLaunchDialog"] },
  { from: "studio/src/design/designClient.ts", to: "./design.ts", exports: ["designClient"] },
  {
    from: "studio/src/opendesign/cloudExportBridge.ts",
    to: "./design.ts",
    exports: [
      "CLOUD_DESIGN_EXPORT_ICONS",
      "CLOUD_DESIGN_EXPORT_LABELS",
      "cloudDesignExportItemHint",
      "detectCloudDesignDeckHtml",
      "runCloudDesignBrowserExport",
      "exportCloudDesignAsPrintPdf",
    ],
  },
  { from: "studio/src/design/CodeViewer.tsx", to: "./views.tsx", exports: ["CodeViewer"] },
  { from: "studio/src/design/DesignProjectEditor.tsx", to: "./views.tsx", exports: ["DesignProjectEditor"] },
  { from: "studio/src/opendesign/OpenDesignStudioSurface.tsx", to: "./views.tsx", exports: ["default"] },
  { from: "studio/src/design/ScaledPreviewThumb.tsx", to: "./views.tsx", exports: ["ScaledPreviewThumb"] },
  { from: "studio/src/motion/WebBrowser.tsx", to: "./views.tsx", exports: ["WebBrowser"] },
  { from: "studio/src/super-agent/MotionProjectArtifactView.tsx", to: "./views.tsx", exports: ["MotionProjectArtifactView"] },
  {
    from: "studio/src/motion/superAgentMotionBridge.ts",
    to: "./selection.ts",
    exports: ["motionLayoutPresets", "formatTimeShort", "formatMotionSelectionLabel", "hasRichMotionSelection"],
  },
  { from: "studio/src/player/lib/previewLease.ts", to: "./preview.ts", exports: ["isolatedPreviewOrigin"] },
  { from: "shared/composition-canvas.ts", to: "./ratios.ts", exports: ["canvasPresets"] },
  { from: "studio/src/utils/studioSaveDiagnostics.ts", to: "./diagnostics.ts", exports: ["getStudioSaveStatusCode"] },
  { from: "studio/src/motion/diagnostics.ts", to: "./diagnostics.ts", exports: ["diagnosticsActive", "recordBrowserDiagnostic"] },
  { from: "studio/src/motion/editorStability.ts", to: "./diagnostics.ts", exports: ["reportEditorSaveFailed"] },
] as const satisfies readonly HostMapping[];
