const privatePath = /(?:^|[\\/])(?:\.ssh|\.gnupg|\.aws|\.azure|\.kube|\.config|\.secrets?|\.amr|\.opentv|\.codex|\.claude|\.gemini|\.hermes|\.pi|\.opencode|\.dsh|\.git|\.env[^/\\]*|keychains?|keyrings?|\.docker|\.password-store|\.secrets|\.netrc|\.npmrc|\.local[\\/]share[\\/]keyrings|google[\\/]chrome|chrome|chromium|opera|brave-browser|bravesoftware|microsoft[\\/]edge|mozilla|firefox|safari|user data|appdata(?![\\/]local[\\/]temp[\\/])|\.mozilla|\.pki|\.password-store|cookies|login data|local state|id_(?:rsa|ed25519).*|[^/\\]*(?:credential|passwd|password|private[_ -]?key|api[_ -]?key|token|auth[_ -]?key|secret|keychain)[^/\\]*)(?:[\\/]|$)/i;
const media = /\.(?:png|jpe?g|webp|gif|avif|heic|bmp|svg|mov|mp4|m4v|avi|mkv|webm|mp3|m4a|aac|flac|wav|ogg|srt|vtt|txt|md|glb|gltf)$/i;

export function isAgentAssetPath(file: string) {
  return !privatePath.test(file) && media.test(file);
}
