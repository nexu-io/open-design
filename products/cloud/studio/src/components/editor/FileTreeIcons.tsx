import {
  type IconComponent,
  RiFileCodeLine,
  RiFileImageLine,
  RiFileLine,
  RiFileTextLine,
  RiFileVideoLine,
  RiFontSize,
  RiImageLine,
  RiMarkdownLine,
  RiVoiceprintLine,
} from "open-design-ui/icons";

const SZ = 14;

// Brand hues; each light half is darkened to hold 3:1 on a hovered or selected row.
const RED = "text-file-html";
const BLUE = "text-file-typescript";
const GREEN = "text-file-image";
const GRAY = "text-file-document";
export const DIM = "text-file-muted";
const ICONS = new Map<string, [IconComponent, string]>([
  ["html", [RiFileCodeLine, RED]],
  ["css", [RiFileCodeLine, "text-file-css"]],
  ["js", [RiFileCodeLine, "text-file-javascript"]],
  ["jsx", [RiFileCodeLine, "text-file-react"]],
  ["ts", [RiFileCodeLine, BLUE]],
  ["tsx", [RiFileCodeLine, BLUE]],
  ["json", [RiFileCodeLine, "text-file-json"]],
  ["svg", [RiFileImageLine, "text-file-svg"]],
  ["md", [RiMarkdownLine, GRAY]],
  ["txt", [RiFileTextLine, GRAY]],
  ["png", [RiFileImageLine, GREEN]],
  ["jpg", [RiFileImageLine, GREEN]],
  ["webp", [RiImageLine, GREEN]],
  ["mp4", [RiFileVideoLine, "text-file-video"]],
  ["mp3", [RiVoiceprintLine, "text-file-audio"]],
  ["woff", [RiFontSize, DIM]],
]);
const ALIAS = new Map(
  Object.entries({
    mjs: "js",
    cjs: "js",
    mts: "ts",
    mdx: "md",
    jpeg: "jpg",
    gif: "webp",
    ico: "webp",
    webm: "mp4",
    mov: "mp4",
    wav: "mp3",
    ogg: "mp3",
    m4a: "mp3",
    woff2: "woff",
    ttf: "woff",
    otf: "woff",
  }),
);

export function FileIcon({ path }: { path: string }) {
  const ext = path.split(".").pop()?.toLowerCase() ?? "";
  const [Glyph, color] = ICONS.get(ALIAS.get(ext) ?? ext) ?? [RiFileLine, DIM];
  return <Glyph size={SZ} className={`shrink-0 ${color}`} />;
}

// ── Tree Types ──

export interface TreeNode {
  name: string;
  fullPath: string;
  children: Map<string, TreeNode>;
  isFile: boolean;
}

export interface ContextMenuState {
  x: number;
  y: number;
  targetPath: string;
  targetIsFolder: boolean;
}

export interface InlineInputState {
  /** Parent folder path (empty string for root) */
  parentPath: string;
  /** "file" or "folder" creation, or "rename" */
  mode: "new-file" | "new-folder" | "rename";
  /** For rename mode, the original full path */
  originalPath?: string;
  /** For rename mode, the original name */
  originalName?: string;
  onCommit?: (name: string) => void;
  onCancel?: () => void;
}

// ── Tree Helpers ──

export function buildTree(files: string[]): TreeNode {
  const root: TreeNode = { name: "", fullPath: "", children: new Map(), isFile: false };
  for (const file of files) {
    const parts = file.split("/");
    let current = root;
    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      const isLast = i === parts.length - 1;
      const fullPath = parts.slice(0, i + 1).join("/");
      if (!current.children.has(part)) {
        current.children.set(part, {
          name: part,
          fullPath,
          children: new Map(),
          isFile: isLast,
        });
      }
      current = current.children.get(part)!;
      if (isLast) current.isFile = true;
    }
  }
  return root;
}

export function sortChildren(children: Map<string, TreeNode>): TreeNode[] {
  return Array.from(children.values()).sort((a, b) => {
    // index.html always first
    if (a.name === "index.html") return -1;
    if (b.name === "index.html") return 1;
    // Directories before files
    if (!a.isFile && b.isFile) return -1;
    if (a.isFile && !b.isFile) return 1;
    return a.name.localeCompare(b.name);
  });
}

export function isActiveInSubtree(node: TreeNode, activeFile: string | null): boolean {
  if (!activeFile) return false;
  if (node.fullPath === activeFile) return true;
  for (const child of node.children.values()) {
    if (isActiveInSubtree(child, activeFile)) return true;
  }
  return false;
}
