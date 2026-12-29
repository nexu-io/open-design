export interface PreviewCommentTarget {
  filePath?: string;
  selector: string;
  elementId?: string;
  tagName?: string;
  label?: string;
  text?: string;
  htmlHint?: string;
  textSnippet?: string;
  htmlSnippet?: string;
  position?: { x: number; y: number; width: number; height: number };
  viewport?: { width: number; height: number };
  region?: { x: number; y: number; width: number; height: number };
  penMarks?: Array<{ points: Array<{ x: number; y: number }>; color?: string; width?: number }>;
  anchorVersion?: number;
  previewImageDataUrl?: string;
}

export interface PreviewComment {
  id: string;
  projectId?: string;
  conversationId?: string | null;
  filePath: string;
  elementId?: string;
  selector: string;
  label?: string;
  text?: string;
  htmlHint?: string;
  position?: { x: number; y: number; width: number; height: number };
  note: string;
  body?: string;
  status: 'open' | 'needs_review' | 'resolved';
  createdAt: number;
  updatedAt: number;
  authorMemberId?: string;
  authorDisplayName?: string | null;
  target?: PreviewCommentTarget | null;
}
