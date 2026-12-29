import { useLayoutEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import type { PoolKind, ScenarioStepDefinition } from '../../../shared/scenarios';
import type { StepIteration } from '../../../shared/scenario-runs';

export function primarySlotForStep(step: ScenarioStepDefinition, kind: PoolKind): string {
  switch (step.type) {
    case 'image':
      return 'references';
    case 'web-page':
      return 'embedImages';
    case 'video':
      return kind === 'audio' ? 'soundtrack' : 'firstFrame';
    case 'audio':
      return 'script';
    case 'social-pack':
      return 'postMedia';
    default:
      return 'inputs';
  }
}

export type StepOutputToolbarState = {
  mounted: boolean;
  status?: 'running' | 'failed' | 'ready';
  version?: number;
};

export function StepCardPopoverPortal({
  host,
  status,
  version,
  onMetaChange,
  children,
}: {
  host: HTMLElement | null;
  status?: 'running' | 'failed' | 'ready';
  version?: number;
  onMetaChange: (next: StepOutputToolbarState) => void;
  children: ReactNode;
}) {
  useLayoutEffect(() => {
    onMetaChange({ mounted: true, status, version });
    return () => onMetaChange({ mounted: false });
  }, [onMetaChange, status, version]);

  if (host) {
    return createPortal(children, host);
  }
  return null;
}

export function StepIterationsBridge({
  renderOutput,
  renderOutputRef,
}: {
  renderOutput: (iteration: StepIteration) => ReactNode;
  renderOutputRef: { current: ((iteration: StepIteration) => ReactNode) | null };
}) {
  renderOutputRef.current = renderOutput;
  return null;
}
