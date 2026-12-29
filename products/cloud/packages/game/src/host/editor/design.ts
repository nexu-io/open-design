import {
  RiDownload2Line,
  RiFilePdfLine,
  RiFilePptLine,
  RiGlobalLine,
  RiImageLine,
  RiPrinterLine,
} from "open-design-ui/icons";
import type { designClient as standalone } from "../../../../../studio/src/design/designClient";
import type { CloudExportFormat, CloudExportItem } from "../../../../opendesign-studio/src/runtime/cloud-export-menu";

type DesignActions = "createProject" | "listTemplates" | "listProjects" | "listSkills" | "downloadExport";

// The shell can open existing projects. It has no catalog, creation or export
// API for another product. Preserve the caller's error path for these requests.
async function unavailable(): Promise<never> {
  throw new Error("This action requires Design Studio.");
}

export const designClient: Pick<typeof standalone, DesignActions> = {
  createProject: unavailable,
  listTemplates: unavailable,
  listProjects: unavailable,
  listSkills: unavailable,
  downloadExport: unavailable,
};

export const CLOUD_DESIGN_EXPORT_ICONS: Record<CloudExportFormat, typeof RiGlobalLine> = {
  html: RiGlobalLine,
  zip: RiDownload2Line,
  png: RiImageLine,
  jpg: RiImageLine,
  pdf: RiFilePdfLine,
  "print-pdf": RiPrinterLine,
  pptx: RiFilePptLine,
};

export const CLOUD_DESIGN_EXPORT_LABELS: Record<CloudExportFormat, string> = {
  html: "Export HTML",
  zip: "Export ZIP",
  png: "Export PNG",
  jpg: "Export JPG",
  pdf: "Export PDF",
  "print-pdf": "Print / Vector PDF",
  pptx: "Export PPTX",
};

export function cloudDesignExportItemHint(item: CloudExportItem): string | undefined {
  if (item.disabledReason === "deck-only") return "Available for slide decks only";
  if (item.disabledReason === "html-only") return "Available for HTML and Markdown files only";
  if (item.format === "print-pdf") return "Selectable text, external fonts & full CSS";
  return undefined;
}

export async function detectCloudDesignDeckHtml(): Promise<boolean> {
  return false;
}

export const runCloudDesignBrowserExport = unavailable;
export const exportCloudDesignAsPrintPdf = unavailable;
