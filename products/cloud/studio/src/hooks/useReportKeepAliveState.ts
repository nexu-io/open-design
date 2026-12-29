import { useEffect, useRef } from 'react';

/**
 * Report a boolean keep-alive retention flag to an optional parent callback and
 * automatically clear it back to `false` on unmount.
 */
export function useReportKeepAliveState(
  retained: boolean,
  onChange?: (retained: boolean) => void,
): void {
  const onChangeRef = useRef(onChange);
  onChangeRef.current = onChange;
  const lastReportedRef = useRef<boolean | null>(null);

  useEffect(() => {
    if (lastReportedRef.current === retained) return;
    lastReportedRef.current = retained;
    onChangeRef.current?.(retained);
  }, [retained]);

  useEffect(() => () => {
    if (lastReportedRef.current) {
      lastReportedRef.current = false;
      onChangeRef.current?.(false);
    }
  }, []);
}
