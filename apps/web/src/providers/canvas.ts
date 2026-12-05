import type {
  CanvasMutationResponse,
  CreateCanvasArtboardRequest,
  CreateCanvasArtboardResponse,
  PatchCanvasArtboardRequest,
  ProjectCanvasResponse,
  SaveProjectCanvasRequest,
  WorkspaceCollabContext,
} from '@open-design/contracts';
import { workspaceProjectHeaders } from '../collab/workspace-identity';

function headersFor(
  workspaceContext?: WorkspaceCollabContext | null,
  json = false,
): HeadersInit {
  const base: Record<string, string> = {};
  if (json) base['content-type'] = 'application/json';
  if (workspaceContext) {
    Object.assign(base, workspaceProjectHeaders(workspaceContext));
  }
  return base;
}

export async function fetchProjectCanvas(
  projectId: string,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<ProjectCanvasResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/canvas`, {
    method: 'GET',
    headers: headersFor(workspaceContext),
    cache: 'no-store',
  });
  if (!res.ok) {
    throw new Error(`Failed to load canvas (${res.status})`);
  }
  return (await res.json()) as ProjectCanvasResponse;
}

export async function saveProjectCanvas(
  projectId: string,
  req: SaveProjectCanvasRequest,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<CanvasMutationResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/canvas`, {
    method: 'PUT',
    headers: headersFor(workspaceContext, true),
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    throw new Error(`Failed to save canvas (${res.status})`);
  }
  return (await res.json()) as CanvasMutationResponse;
}

export async function createCanvasArtboard(
  projectId: string,
  req: CreateCanvasArtboardRequest,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<CreateCanvasArtboardResponse> {
  const res = await fetch(`/api/projects/${encodeURIComponent(projectId)}/canvas/artboards`, {
    method: 'POST',
    headers: headersFor(workspaceContext, true),
    body: JSON.stringify(req),
  });
  if (!res.ok) {
    throw new Error(`Failed to create artboard (${res.status})`);
  }
  return (await res.json()) as CreateCanvasArtboardResponse;
}

export async function patchCanvasArtboard(
  projectId: string,
  artboardId: string,
  patch: PatchCanvasArtboardRequest,
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<CanvasMutationResponse> {
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/canvas/artboards/${encodeURIComponent(artboardId)}`,
    {
      method: 'PATCH',
      headers: headersFor(workspaceContext, true),
      body: JSON.stringify(patch),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to update artboard (${res.status})`);
  }
  return (await res.json()) as CanvasMutationResponse;
}

export async function deleteCanvasArtboard(
  projectId: string,
  artboardId: string,
  options: { deleteFile?: boolean } = {},
  workspaceContext?: WorkspaceCollabContext | null,
): Promise<CanvasMutationResponse> {
  const qs = options.deleteFile ? '?deleteFile=1' : '';
  const res = await fetch(
    `/api/projects/${encodeURIComponent(projectId)}/canvas/artboards/${encodeURIComponent(artboardId)}${qs}`,
    {
      method: 'DELETE',
      headers: headersFor(workspaceContext),
    },
  );
  if (!res.ok) {
    throw new Error(`Failed to remove artboard (${res.status})`);
  }
  return (await res.json()) as CanvasMutationResponse;
}
