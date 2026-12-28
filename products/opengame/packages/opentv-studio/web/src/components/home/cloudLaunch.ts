import type { AspectRatio } from '@shared/types';
import type { NavigateFunction } from 'react-router';
import { uploadBlobDirect } from '@/api/client';
import { cloudScope } from '@/api/cloud';
import { prepareAdaptation, type AdaptationIntent } from './adaptHandoff';
import { isApiMounted } from '@/api/transport';
import { getHost } from '@/host';
import { buildWorkspacePath } from '@/router/paths';
import { useAppStore } from '@/store/useAppStore';
import {
  appendCloudMentionContext,
  buildSuperAgentMessage,
  mapExecutionModeForSuperAgent,
  postSuperAgentHandoff,
  requestSuperAgentHandoff,
  stripTrailingMentionTrigger,
  type SuperAgentExecutionMode,
  type SuperAgentHandoffPayload,
  type SuperAgentHandoffResult,
  type SuperAgentMessage,
  type SuperAgentPermissionMode,
} from './superAgentHandoff';

export {
  appendCloudMentionContext,
  buildSuperAgentMessage,
  mapExecutionModeForSuperAgent,
  postSuperAgentHandoff,
  requestSuperAgentHandoff,
  stripTrailingMentionTrigger,
  type SuperAgentExecutionMode,
  type SuperAgentHandoffPayload,
  type SuperAgentHandoffResult,
  type SuperAgentMessage,
  type SuperAgentPermissionMode,
};

function normalizeCloudAspectRatio(raw?: string): AspectRatio | undefined {
  if (raw === '9:16' || raw === '16:9' || raw === '1:1' || raw === '4:3' || raw === '3:4') {
    return raw;
  }
  return undefined;
}

export async function launchCloudPrompt(options: {
  prompt: string;
  projectTitle?: string;
  adaptation?: AdaptationIntent;
  intent?: 'interactive_drama';
  aspectRatioSource?: 'default' | 'explicit';
  files?: File[];
  aspectRatio?: string;
  executionMode?: string;
  permissionMode?: SuperAgentPermissionMode;
  modelId?: string;
  createProject: (input: {
    name: string;
    aspectRatio?: AspectRatio;
    initialPrompt?: string;
    initialFiles?: File[];
  }) => Promise<{ id: string; activeCanvasId?: string; canvases?: Array<{ id: string }> } | null | undefined>;
  navigate: NavigateFunction;
  setCreating: (busy: boolean) => void;
  onSuccess: () => void;
  onError: (message: string) => void;
  fallbackError: string;
}): Promise<void> {
  options.setCreating(true);
  try {
    // Embedded cloud Home 0->1 hands off directly to the host SuperAgent without
    // pre-creating an empty TV project or passing projectId/canvasId.
    // Wait for host ACK so prompt & staged files are never cleared on upload/validation failure.
    const workspace = cloudScope();
    const requiresHost = Boolean(options.adaptation || options.intent === 'interactive_drama');
    if (requiresHost && !workspace?.id) {
      options.onError(options.fallbackError);
      return;
    }
    const message = options.adaptation
      ? await prepareAdaptation(options.adaptation, options.prompt, options.files ?? [], uploadBlobDirect)
      : { prompt: options.prompt, files: options.files };
    if (requiresHost && workspace !== cloudScope()) {
      options.onError(options.fallbackError);
      return;
    }
    const handoff = await requestSuperAgentHandoff({
      ...message,
      ...(requiresHost ? { autoSend: true, intent: options.adaptation ? 'adapt_drama' : options.intent } : {}),
      aspectRatioSource: options.aspectRatioSource,
      aspectRatio: options.aspectRatio,
      executionMode: mapExecutionModeForSuperAgent(options.executionMode),
      permissionMode: options.permissionMode,
      ...(options.modelId ? { modelId: options.modelId } : {}),
    });
    // Adaptations and interactive stories require the host. Never fall back to a blank project or
    // clear another workspace's draft when an upload / ACK races a switch.
    if (requiresHost && (!handoff.handedOff || workspace !== cloudScope())) {
      options.onError(handoff.error || options.fallbackError);
      return;
    }
    if (handoff.handedOff) {
      if (handoff.ok) {
        options.onSuccess();
      } else {
        options.onError(handoff.error || options.fallbackError);
      }
      return;
    }

    const aspectRatio = normalizeCloudAspectRatio(options.aspectRatio);
    const created = await options.createProject({
      name: (options.projectTitle || options.prompt).slice(0, 40),
      ...(aspectRatio ? { aspectRatio } : {}),
      initialPrompt: options.prompt,
      ...(options.files?.length ? { initialFiles: options.files } : {}),
    });
    const cid = created?.activeCanvasId || created?.canvases?.[0]?.id;
    if (!created || !cid) return;
    const state = useAppStore.getState();
    state.addNode('text', {
      data: {
        prompt: options.prompt,
        ...(aspectRatio ? { aspectRatio } : {}),
      },
    });
    await state.saveActiveCanvas(true);
    void options.navigate(buildWorkspacePath(created.id, 'canvas', cid));
    const activeScope = cloudScope();
    if (isApiMounted() && activeScope) {
      void getHost().invoke('events@1', 'publish', {
        topic: 'opentv:director.turn',
        payload: {
          workspaceId: activeScope.id,
          projectId: created.id,
          canvasId: cid,
          sessionId: crypto.randomUUID(),
          prompt: options.prompt,
          ...(aspectRatio ? { aspectRatio } : {}),
        },
      });
    }
    options.onSuccess();
  } catch (err) {
    options.onError(err instanceof Error ? err.message : options.fallbackError);
  } finally {
    options.setCreating(false);
  }
}
