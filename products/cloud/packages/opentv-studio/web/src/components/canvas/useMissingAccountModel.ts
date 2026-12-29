import { useMemo } from 'react';
import { selectTextModels } from '@/platform/models';
import type { CanvasNode } from '@shared/types';
import { useAppStore } from '@/store/useAppStore';
import {
  evaluateCanvasNodeAvailability,
  type NodeModelAvailability,
} from './nodeModelAvailability';

export function useNodeAvailabilityEvaluator(forExecution = false) {
  const models = useAppStore(s => s.models);
  const providers = useAppStore(s => s.providers);
  const localAgents = useAppStore(s => s.localAgents);
  const allLocalAgents = useAppStore(s => s.allLocalAgents);
  const accountStatus = useAppStore(s => s.accountStatus);
  const standalone = useAppStore(s => s.standalone);
  const modelsLoaded = useAppStore(s => s.modelsLoaded);
  const modelsStatus = useAppStore(s => s.modelsStatus);
  const modelWarnings = useAppStore(s => s.modelWarnings);
  const defaultTextModel = useAppStore(s => s.userSettings.defaultModels?.text);
  const modelDefaults = useAppStore(s => s.modelDefaults);
  const isZh = useAppStore(s => s.locale === 'zh-CN');

  return useMemo(() => {
    const discoveredAgents = allLocalAgents.length > 0 ? allLocalAgents : localAgents;
    const textSelection = selectTextModels(
      models,
      providers,
      Boolean(accountStatus?.signedIn),
      defaultTextModel,
      undefined,
      undefined,
      { native: true, hostDefaults: standalone ? undefined : modelDefaults },
    );
    return (node: CanvasNode): NodeModelAvailability =>
      evaluateCanvasNodeAvailability({
        forExecution,
        node,
        models,
        textModels: textSelection.textModels,
        selectedTextModelId: textSelection.selectedModelId,
        localAgents: discoveredAgents,
        providers,
        accountStatus,
        standalone,
        modelsLoaded,
        modelsStatus,
        modelWarnings,
        isZh,
      });
  }, [
    forExecution,
    models,
    providers,
    localAgents,
    allLocalAgents,
    accountStatus,
    standalone,
    modelsLoaded,
    modelsStatus,
    modelWarnings,
    defaultTextModel,
    modelDefaults,
    isZh,
  ]);
}

export function useMissingAccountModel() {
  const evaluate = useNodeAvailabilityEvaluator();
  return useMemo(
    () => (node: CanvasNode) => {
      const result = evaluate(node);
      return result.ready ? undefined : result.kind;
    },
    [evaluate],
  );
}

export function useNodeRunAvailability(node: CanvasNode): NodeModelAvailability {
  const evaluate = useNodeAvailabilityEvaluator(true);
  return useMemo(() => evaluate(node), [evaluate, node]);
}
