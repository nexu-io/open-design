import { useCallback, useState } from 'react';
import { stageFilterBar } from '../../../shared/stage-filter-bar';

export { stageFilterBar };

export function useStageFilterBar() {
  const [pinned, setPinned] = useState(false);
  const ref = useCallback((bar: HTMLElement | null) => stageFilterBar(bar, setPinned), []);
  return { ref, pinned };
}
