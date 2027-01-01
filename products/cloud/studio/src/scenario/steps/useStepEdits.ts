import { useRef } from 'react';
import type { ScenarioRunApi, StepEdits } from '../stepContract';

// Only unsaved input survives closing the step. The run hook owns its lifetime.
export function useStepEdits(api: ScenarioRunApi, stepId: string): StepEdits {
  const local = useRef<StepEdits>({});
  return api.edits?.steps[stepId] ?? local.current;
}
