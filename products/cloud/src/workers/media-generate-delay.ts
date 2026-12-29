export async function delayWithSignal(ms: number, signal: AbortSignal): Promise<void> {
  if (signal.aborted) throw new Error('COMMAND_CANCELLED');
  await new Promise<void>((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new Error('COMMAND_CANCELLED'));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    timer.unref();
    signal.addEventListener('abort', onAbort, { once: true });
  });
}
