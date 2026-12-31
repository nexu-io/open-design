import { useEffect, useState } from 'react';
import { motionApi } from './useWorkspace';
import type { WorkspaceRoute } from './workspaceRouting';
import { useCloudDisklessMode } from '../utils/cloudRuntime';
import { getSuperAgentMotionEmbedConfig } from './superAgentMotionBridge';
import { isDesktopApp } from '../utils/platformHost';

/** Only the outer cloud web page owns the Agent workspace. Embedded consumers keep their own chrome. */
export function isCloudMotionWeb(cloud: boolean, search: string): boolean {
  if (!cloud || window.parent !== window || isDesktopApp()) return false;
  const params = new URLSearchParams(search);
  return params.get('embed') !== '1' && params.get('hostChrome') !== '1' && !params.has('saBridge')
    && params.get('conversation') !== '0' && params.get('utm_source') !== 'local_agent'
    && params.get('utm_medium') !== 'mcp';
}

// The Agent workspace hosts its editor in an iframe. Other embeds keep their own controls.
export function useCloudMotionEditor(): boolean {
  const cloud = useCloudDisklessMode();
  return isCloudMotionWeb(cloud, window.location.search) || (cloud && Boolean(getSuperAgentMotionEmbedConfig()));
}

export type CloudMotionEntry = {
  projectId: string;
  title: string;
  sessionId: string;
  chatId: string | null;
  verifiedAt?: number;
  onMissingChat?: () => void;
};

export function useCloudMotionEntry(route: WorkspaceRoute | null) {
  const [attempt, setAttempt] = useState(0);
  const [resolved, setResolved] = useState<{ route: WorkspaceRoute; entry: CloudMotionEntry | null } | null>(null);
  useEffect(() => {
    const project = route?.artifact;
    if (!route || !project) {
      setResolved(null);
      return;
    }
    const { projectId, title } = project;
    const controller = new AbortController();
    const finish = (chatId: string | null, verifiedAt?: number) => {
      if (controller.signal.aborted) return;
      setResolved({ route, entry: {
        projectId, title, sessionId: route.sessionId, chatId, verifiedAt,
        // The conversation can disappear between project resolution and the chat request.
        onMissingChat: () => finish(null, verifiedAt),
      } });
    };
    // The Studio session identifies the project container, not the Agent conversation.
    const fail = () => {
      if (controller.signal.aborted) return;
      setResolved({ route, entry: null });
      controller.abort();
    };
    const timeout = window.setTimeout(fail, 5000);
    void motionApi<{ projectId: string; chatId: string | null; verifiedAt?: number }>(
      `/projects/${encodeURIComponent(projectId)}/agent-chat`,
      { signal: controller.signal, suppressAuthRecovery: true },
    ).then(result => {
      if (result.projectId !== projectId || (result.chatId !== null && (typeof result.chatId !== 'string' || !result.chatId.trim()))) {
        fail();
        return;
      }
      finish(result.chatId, result.verifiedAt);
    }).catch(fail)
      .finally(() => window.clearTimeout(timeout));
    return () => {
      window.clearTimeout(timeout);
      controller.abort();
    };
  }, [route, attempt]);
  const current = resolved?.route === route ? resolved : undefined;
  return {
    motionEntry: current?.entry ?? undefined,
    lookupFailed: current?.entry === null,
    retryLookup: () => {
      setResolved(null);
      setAttempt(value => value + 1);
    },
  };
}
