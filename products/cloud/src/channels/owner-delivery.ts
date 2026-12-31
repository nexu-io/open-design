// Wrap the transport, not just sendMessage: Feishu may upload, fall back to
// another format or wait on Retry-After before making the next request.
export function guardOwnerDelivery(request: typeof fetch, authorized: () => Promise<boolean>) {
  let revoked = false;
  const check = async () => {
    if (!revoked && !await authorized()) revoked = true;
    return !revoked;
  };
  const guarded: typeof fetch = async (input, init) => {
    if (!await check()) throw new Error('channel_access_revoked');
    return request(input, init);
  };
  return { request: guarded, check, get revoked() { return revoked; } };
}
