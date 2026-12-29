import { createContext, useContext, type ReactNode } from 'react';
import { workbenchHost } from '../../platform/hosted-runtime';
import type { DesignCloudClient, DesignProjectSummary } from '../../providers/design-cloud-client';

import { designAttachments } from '../../platform/design-companion';
import type { DesignCommentBatchHandoff } from '../../comments/cloud-comment-handoff';

interface PilotActions {
  enabled: boolean;
  sendPrompt: (prompt: string, batch?: DesignCommentBatchHandoff) => Promise<boolean>;
}

const PilotContext = createContext<PilotActions>({
  enabled: false,
  sendPrompt: async () => false,
});

export function setInitialPrompt(_client: DesignCloudClient, _projectId: string, _prompt: string | undefined): void {
  // Prompts in the unified OpenGame shell are dispatched directly to SuperAgent.
}

export function useCloudPilotActions(): PilotActions {
  return useContext(PilotContext);
}

export function CloudPilotSlot(): null {
  return null;
}

export function CloudPilotSession({
  enabled,
  project,
  children,
}: {
  enabled: boolean;
  client: DesignCloudClient;
  project: DesignProjectSummary;
  hasUnsavedChanges?: boolean;
  onDiscardUnsaved?: () => void;
  onRunCompleted?: () => void;
  children: ReactNode;
}) {
  const host = workbenchHost();
  const canForward = Boolean(host?.onCompanionEvent);
  return (
    <PilotContext.Provider
      value={{
        enabled: enabled || canForward,
        sendPrompt: async (prompt, batch) => {
          const handled = host?.onCompanionEvent?.({
            type: 'prompt',
            ...(batch && { attachments: designAttachments(batch, host.apiPrefix) }),
            prompt,
            scenario: 'prototype',
            templateId: project.templateId ?? undefined,
          });
          return handled === true;
        },
      }}
    >
      {children}
    </PilotContext.Provider>
  );
}
