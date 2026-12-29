import { act, useRef, useState } from 'react';
import type { AgentSelection } from './ConversationStream';
import { useLandingHomeHandoff } from './useLandingHomeHandoff';

export async function flush(ticks = 8) {
  for (let i = 0; i < ticks; i++) {
    await act(async () => {
      await Promise.resolve();
    });
  }
}

export interface HandoffHarnessControls {
  onSent?: (id: string) => Promise<void>;
  onEdit?: (draft: import('./useLandingDraft').LandingEditor) => void;
  setEpoch: (epoch: number) => void;
  setAgentsLoaded: (loaded: boolean) => void;
}

export function LandingHarness({
  onNotice,
  controls,
  applyPendingHandoff,
  initialAgentsLoaded = true,
}: {
  onNotice: (message: string) => void;
  controls: HandoffHarnessControls;
  applyPendingHandoff: () => void;
  initialAgentsLoaded?: boolean;
}) {
  const [epoch, setEpoch] = useState(1);
  const [agentsLoaded, setAgentsLoaded] = useState(initialAgentsLoaded);
  controls.setEpoch = setEpoch;
  controls.setAgentsLoaded = setAgentsLoaded;
  const [selection, setSelection] = useState<AgentSelection>({
    engine: 'pilot',
    model: 'default',
    reasoning: 'default',
  });
  const routedChatIdRef = useRef<string | null>(null);
  const markModelPicked = useRef(() => {}).current;
  const onChatIdChange = useRef(() => {}).current;
  const landing = useLandingHomeHandoff({
    active: true,
    onNotice,
    agents: [],
    agentsLoaded,
    chatId: null,
    cloudGuest: false,
    cloudAccountEpoch: epoch,
    selection,
    routedChatIdRef,
    setSelection,
    markModelPicked,
    onChatIdChange,
    applyPendingHandoff,
  });
  controls.onSent = landing?.finish;
  controls.onEdit = landing?.onEditor;
  return null;
}
