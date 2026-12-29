import { useCallback, useEffect, useRef, useState } from 'react';
import { remakeApi, remakeErrorCode, type AdaptLinkPreview } from '../../api/remake';

function release(id: string) {
  void remakeApi.releaseAdaptLink(id).catch(() => {
    // fail-open: The server expires unused receipts even if the page closes during cleanup.
  });
}

export function useLinkPreview(link: string | null) {
  const [result, setResult] = useState<AdaptLinkPreview & { url: string }>();
  const [failure, setFailure] = useState<{ url: string; code: string }>();
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);
  const receipt = useRef<string | null>(null);
  const preview = result?.url === link ? result : undefined;

  const prepare = useCallback(async () => {
    if (!link || active.current || receipt.current) return;
    const controller = new AbortController();
    active.current = controller;
    setFailure(undefined);
    setLoading(true);
    try {
      const data = await remakeApi.previewAdaptLink(link, controller.signal);
      if (controller.signal.aborted) {
        release(data.id);
        return;
      }
      receipt.current = data.id;
      setResult({ ...data, url: link });
    } catch (err) {
      if (!controller.signal.aborted) setFailure({ url: link, code: remakeErrorCode(err) ?? 'DOWNLOAD_FAILED' });
    } finally {
      if (active.current === controller) {
        active.current = null;
        setLoading(false);
      }
    }
  }, [link]);

  useEffect(() => {
    setLoading(false);
    setResult(undefined);
    setFailure(undefined);
    return () => {
      active.current?.abort();
      active.current = null;
      const id = receipt.current;
      receipt.current = null;
      if (id) release(id);
    };
  }, [link]);

  const consume = () => {
    receipt.current = null;
    setResult(undefined);
    return preview?.id;
  };

  return { loading, prepare, preview, consume, error: failure?.url === link ? failure.code : undefined };
}
