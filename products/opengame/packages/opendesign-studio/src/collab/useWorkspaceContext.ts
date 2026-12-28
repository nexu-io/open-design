// Lightweight workspace request token shim for browser-workspace.ts.
let requestToken = 0;

export function currentWorkspaceContextRequestToken(): number {
  return requestToken;
}

export function bumpWorkspaceContextRequestToken(): number {
  requestToken += 1;
  return requestToken;
}
