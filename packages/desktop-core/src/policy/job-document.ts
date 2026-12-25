import { isPrivilegedStudioDocument, STUDIO_ORIGIN } from "@open-design/bridge-contract";

// Revocation only. Normalize both Studio mounts to the same path rules.
// Staying inside the mount never grants reporting on an unsigned route.
export function isJobDocumentInScope(raw: string): boolean {
  const url = URL.parse(raw);
  if (!url || url.protocol !== "https:" || url.username || url.password) return false;
  let path = url.pathname;
  if (url.origin === "https://open-design.ai" && path.startsWith("/studio/")) {
    path = path.slice("/studio".length);
  } else if (url.origin !== STUDIO_ORIGIN) return false;
  return isPrivilegedStudioDocument(STUDIO_ORIGIN, path, [
    { origin: STUDIO_ORIGIN, pathPrefix: "/", excludedPathPrefixes: ["/auth/"] },
  ]);
}
