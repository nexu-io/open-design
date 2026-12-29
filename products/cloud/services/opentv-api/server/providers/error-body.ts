// Error responses may be arbitrarily large or never terminate. Never retain more
// than the small JSON envelope needed for provider error classification.
export async function readErrorBody(response: Response): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) return;
  const bytes = new Uint8Array(4096);
  let size = 0;
  try {
    while (size < bytes.length) {
      const { value, done } = await reader.read();
      if (done) break;
      const part = value.subarray(0, bytes.length - size);
      bytes.set(part, size);
      size += part.length;
    }
    return JSON.parse(new TextDecoder().decode(bytes.subarray(0, size)));
  } catch {
    return undefined;
  } finally {
    void reader.cancel().catch(() => {});
  }
}
