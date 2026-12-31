import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type {
  ByokConnectionTestResult,
  ByokMediaModality,
  ByokMediaProviderId,
  ByokTextProtocol,
} from "@open-design/bridge-contract";
import { redactSensitiveText } from "../redaction/redact.js";
import { httpJson, httpRequest, trimTrailingSlash } from "./http-client.js";
import { getMediaPreset } from "./presets.js";

export interface ByokMediaGenerateRequest {
  readonly providerId: ByokMediaProviderId;
  readonly apiKey: string;
  readonly baseUrl?: string | undefined;
  readonly model?: string | undefined;
  readonly modality: ByokMediaModality;
  readonly prompt: string;
  readonly size?: string | undefined;
  readonly aspectRatio?: string | undefined;
  readonly voice?: string | undefined;
  readonly durationSec?: number | undefined;
  readonly outputDir: string;
  readonly signal?: AbortSignal | undefined;
}

export interface ByokMediaGenerateResult {
  readonly providerId: ByokMediaProviderId;
  readonly model: string;
  readonly modality: ByokMediaModality;
  readonly localPath: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteLength: number;
  readonly previewUrl?: string | undefined;
}

interface RawMediaBinary {
  readonly bytes: Buffer;
  readonly mimeType: string;
  readonly ext: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new Error("Aborted"));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = (): void => {
      clearTimeout(timer);
      reject(new Error("Aborted"));
    };
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function extFromMime(mime: string, modality: ByokMediaModality): string {
  const lower = mime.toLowerCase();
  if (lower.includes("png")) return "png";
  if (lower.includes("jpeg") || lower.includes("jpg")) return "jpg";
  if (lower.includes("webp")) return "webp";
  if (lower.includes("gif")) return "gif";
  if (lower.includes("mp4")) return "mp4";
  if (lower.includes("webm")) return "webm";
  if (lower.includes("mpeg") || lower.includes("mp3")) return "mp3";
  if (lower.includes("wav")) return "wav";
  if (modality === "video") return "mp4";
  if (modality === "audio") return "mp3";
  return "png";
}

function detectImageMimeFromBytes(bytes: Buffer, fallbackMime = "image/png"): string {
  if (bytes.byteLength >= 4) {
    if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return "image/png";
    if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg";
    if (bytes[0] === 0x47 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x38) return "image/gif";
  }
  if (
    bytes.byteLength >= 12 &&
    bytes.subarray(0, 4).toString("ascii") === "RIFF" &&
    bytes.subarray(8, 12).toString("ascii") === "WEBP"
  ) {
    return "image/webp";
  }
  return fallbackMime;
}

const AZURE_IMAGE_DEFAULT_API_VERSION = "2024-02-01";
const AZURE_GPT_IMAGE_API_VERSION = "2025-04-01-preview";

function detectAzureEndpoint(baseUrl: string): boolean {
  if (!baseUrl) return false;
  try {
    const parsed = new URL(baseUrl);
    if (parsed.hostname.toLowerCase().endsWith(".azure.com")) return true;
    if (/\/openai\/deployments\//i.test(parsed.pathname)) return true;
  } catch {
    // fail-open: fall back to pattern check for malformed URLs
    if (/\.azure\.com\b|\/openai\/deployments\//i.test(baseUrl)) return true;
  }
  return false;
}

function buildOpenAiCompatibleMediaUrl(
  baseUrl: string,
  suffix: "/images/generations" | "/audio/speech",
  isAzure: boolean,
  model?: string,
): string {
  const normalizedBase = trimTrailingSlash(baseUrl);
  let parsed: URL;
  try {
    parsed = new URL(normalizedBase);
  } catch {
    // fail-open: fall back to simple concat so normal HTTP path reports the error
    const path = normalizedBase.endsWith(suffix) ? normalizedBase : `${normalizedBase}${suffix}`;
    return path;
  }
  const cleanPath = parsed.pathname.replace(/\/+$/, "");
  parsed.pathname = cleanPath.endsWith(suffix) ? cleanPath : `${cleanPath}${suffix}`;
  if (isAzure && !parsed.searchParams.has("api-version")) {
    const isGptImage =
      (model?.toLowerCase().startsWith("gpt-image-") ?? false) ||
      /\/deployments\/gpt-image-/i.test(parsed.pathname);
    parsed.searchParams.set(
      "api-version",
      suffix === "/images/generations" && isGptImage ? AZURE_GPT_IMAGE_API_VERSION : AZURE_IMAGE_DEFAULT_API_VERSION,
    );
  }
  return parsed.toString();
}

function isOpenRouterEndpoint(url: string): boolean {
  try {
    const host = new URL(url).hostname.toLowerCase();
    return host === "openrouter.ai" || host.endsWith(".openrouter.ai");
  } catch {
    // fail-open: invalid URL is never OpenRouter
    return false;
  }
}

function extractMiniMaxBaseRespError(data: unknown): string | null {
  if (!isRecord(data) || !isRecord(data.base_resp)) return null;
  const code = data.base_resp.status_code;
  if (typeof code !== "number" || code === 0) return null;
  const rawMsg = typeof data.base_resp.status_msg === "string" ? data.base_resp.status_msg.trim() : "";
  const safeMsg = rawMsg ? redactSensitiveText(rawMsg.slice(0, 200)) : "request rejected";
  const endpointHint =
    code === 2049 || /invalid api key|auth/i.test(rawMsg)
      ? " (verify whether your key is for https://api.minimax.io/v1 or https://api.minimax.chat/v1)"
      : "";
  return `MiniMax API error (${String(code)}): ${safeMsg}${endpointHint}`;
}

function decodeDataUrl(dataUrl: string, modality: ByokMediaModality): RawMediaBinary | null {
  const match = /^data:([^;]+);base64,(.+)$/s.exec(dataUrl.trim());
  if (!match || !match[1] || !match[2]) return null;
  const mimeType = match[1];
  const bytes = Buffer.from(match[2], "base64");
  return { bytes, mimeType, ext: extFromMime(mimeType, modality) };
}

function sameUrlOrigin(a: string, b: string): boolean {
  try {
    return new URL(a).origin === new URL(b).origin;
  } catch {
    // fail-open: invalid URLs never match origins
    return false;
  }
}

async function downloadBinary(
  url: string,
  modality: ByokMediaModality,
  signal?: AbortSignal,
  initialHeaders?: Readonly<Record<string, string>>,
): Promise<RawMediaBinary> {
  if (url.startsWith("data:")) {
    const decoded = decodeDataUrl(url, modality);
    if (!decoded) throw new Error("Invalid data URL from media provider");
    return decoded;
  }
  const initialOrigin = new URL(url).origin;
  let currentUrl = url;
  for (let hop = 0; hop <= 4; hop++) {
    const sameOriginHeaders =
      initialHeaders && new URL(currentUrl).origin === initialOrigin ? initialHeaders : undefined;
    const res = await httpRequest({
      method: "GET",
      url: currentUrl,
      ...(sameOriginHeaders ? { headers: sameOriginHeaders } : {}),
      timeoutMs: 120_000,
      signal,
    });
    const location = res.headers.location;
    if (
      (res.statusCode === 301 || res.statusCode === 302 || res.statusCode === 303 || res.statusCode === 307 || res.statusCode === 308) &&
      location
    ) {
      const next = new URL(location, currentUrl);
      if (next.protocol !== "https:" && next.protocol !== "http:") {
        throw new Error(`Refusing redirect to unsupported protocol: ${next.protocol}`);
      }
      currentUrl = next.toString();
      continue;
    }
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`Failed to download generated media (HTTP ${String(res.statusCode)})`);
    }
    const mimeType = res.headers["content-type"]?.split(";")[0]?.trim() || (
      modality === "video" ? "video/mp4" : modality === "audio" ? "audio/mpeg" : "image/png"
    );
    return { bytes: res.body, mimeType, ext: extFromMime(mimeType, modality) };
  }
  throw new Error("Failed to download generated media (too many redirects)");
}

function extractFirstUrlOrBase64(data: unknown): { readonly b64?: string | undefined; readonly url?: string | undefined; readonly mime?: string | undefined } {
  if (!isRecord(data)) return {};

  // OpenAI / Volcengine / Grok / ImageRouter / Custom-image: { data: [{ b64_json | url }] }
  if (Array.isArray(data.data) && data.data.length > 0 && isRecord(data.data[0])) {
    const first = data.data[0];
    if (typeof first.b64_json === "string" && first.b64_json) return { b64: first.b64_json, mime: "image/png" };
    if (typeof first.url === "string" && first.url) return { url: first.url };
  }

  // MiniMax image_generation: { data: { image_base64: [...], image_urls: [...] } }
  if (isRecord(data.data)) {
    if (Array.isArray(data.data.image_base64) && typeof data.data.image_base64[0] === "string") {
      return { b64: data.data.image_base64[0], mime: "image/png" };
    }
    if (Array.isArray(data.data.image_urls) && typeof data.data.image_urls[0] === "string") {
      return { url: data.data.image_urls[0] };
    }
    if (typeof data.data.audio === "string" && data.data.audio) {
      return { b64: Buffer.from(data.data.audio, "hex").toString("base64"), mime: "audio/mpeg" };
    }
  }

  // fal.ai: { images: [{ url }], video: { url }, audio: { url }, audio_file: { url } }
  if (Array.isArray(data.images) && isRecord(data.images[0]) && typeof data.images[0].url === "string") {
    return { url: data.images[0].url };
  }
  if (isRecord(data.video) && typeof data.video.url === "string") return { url: data.video.url };
  if (isRecord(data.audio) && typeof data.audio.url === "string") return { url: data.audio.url };
  if (isRecord(data.audio_file) && typeof data.audio_file.url === "string") return { url: data.audio_file.url };

  // Google Veo predictLongRunning responses:
  // { generateVideoResponse: { generatedSamples: [{ video: { uri } }] } } or { generatedVideos: [{ video: { uri } }] }
  if (isRecord(data.generateVideoResponse) && Array.isArray(data.generateVideoResponse.generatedSamples)) {
    const sample = data.generateVideoResponse.generatedSamples[0];
    if (isRecord(sample) && isRecord(sample.video) && typeof sample.video.uri === "string" && sample.video.uri) {
      return { url: sample.video.uri };
    }
  }
  if (Array.isArray(data.generatedVideos) && isRecord(data.generatedVideos[0])) {
    const vid = data.generatedVideos[0].video;
    if (isRecord(vid) && typeof vid.uri === "string" && vid.uri) return { url: vid.uri };
  }

  // Generic direct fields
  if (typeof data.url === "string" && data.url) return { url: data.url };
  if (isRecord(data.file) && typeof data.file.download_url === "string" && data.file.download_url) {
    return { url: data.file.download_url };
  }
  if (isRecord(data.content) && typeof data.content.video_url === "string") return { url: data.content.video_url };
  if (typeof data.video_url === "string" && data.video_url) return { url: data.video_url };
  return {};
}

async function resolveOpenAiCompatibleImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  size: string | undefined,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const isAzure = detectAzureEndpoint(baseUrl);
  const isGptImage =
    model.toLowerCase().startsWith("gpt-image-") ||
    /\/deployments\/gpt-image-/i.test(baseUrl);
  const url = buildOpenAiCompatibleMediaUrl(baseUrl, "/images/generations", isAzure, model);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
    ...(isAzure ? { "api-key": apiKey } : {}),
  };
  const payload: Record<string, unknown> = {
    prompt,
    ...(size ? { size } : {}),
    ...(!isAzure ? { model } : {}),
    ...(!isGptImage ? { response_format: "b64_json" } : {}),
  };
  const res = await httpJson<unknown>({
    method: "POST",
    url,
    headers,
    body: JSON.stringify(payload),
    timeoutMs: 120_000,
    signal,
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`Image provider returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.rawText.slice(0, 240))}`);
  }
  const found = extractFirstUrlOrBase64(res.data);
  if (found.b64) {
    const bytes = Buffer.from(found.b64, "base64");
    const mimeType = detectImageMimeFromBytes(bytes, found.mime ?? "image/png");
    return { bytes, mimeType, ext: extFromMime(mimeType, "image") };
  }
  if (found.url) return downloadBinary(found.url, "image", signal);
  throw new Error("Image provider returned no image payload");
}

async function resolveOpenAiCompatibleSpeech(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  voice: string | undefined,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const isAzure = detectAzureEndpoint(baseUrl);
  const url = buildOpenAiCompatibleMediaUrl(baseUrl, "/audio/speech", isAzure, model);
  const headers: Record<string, string> = {
    "content-type": "application/json",
    authorization: `Bearer ${apiKey}`,
    ...(isAzure ? { "api-key": apiKey } : {}),
  };
  const res = await httpRequest({
    method: "POST",
    url,
    headers,
    body: JSON.stringify({
      ...(!isAzure ? { model } : {}),
      input: prompt,
      voice: voice ?? "alloy",
      response_format: "mp3",
    }),
    timeoutMs: 90_000,
    signal,
  });
  if (res.statusCode < 200 || res.statusCode >= 300) {
    throw new Error(`Speech provider returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.body.toString("utf8").slice(0, 240))}`);
  }
  const mimeType = res.headers["content-type"]?.split(";")[0]?.trim() || "audio/mpeg";
  return { bytes: res.body, mimeType, ext: extFromMime(mimeType, "audio") };
}

async function resolveOpenRouterImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const res = await httpJson<Record<string, unknown>>({
    method: "POST",
    url: `${trimTrailingSlash(baseUrl)}/chat/completions`,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      messages: [{ role: "user", content: prompt }],
      modalities: ["image", "text"],
    }),
    timeoutMs: 120_000,
    signal,
  });
  if (res.statusCode < 200 || res.statusCode >= 300 || !isRecord(res.data)) {
    throw new Error(`OpenRouter image returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.rawText.slice(0, 240))}`);
  }
  const choices = res.data.choices;
  if (Array.isArray(choices) && isRecord(choices[0]) && isRecord(choices[0].message)) {
    const msg = choices[0].message;
    if (Array.isArray(msg.images) && isRecord(msg.images[0]) && isRecord(msg.images[0].image_url)) {
      const url = msg.images[0].image_url.url;
      if (typeof url === "string" && url) return downloadBinary(url, "image", signal);
    }
  }
  throw new Error("OpenRouter response contained no generated image");
}

async function resolveGoogleGeminiMedia(
  baseUrl: string,
  apiKey: string,
  model: string,
  modality: ByokMediaModality,
  prompt: string,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const base = trimTrailingSlash(baseUrl);
  if (modality === "image") {
    const res = await httpJson<Record<string, unknown>>({
      method: "POST",
      url: `${base}/models/${encodeURIComponent(model)}:generateContent`,
      headers: {
        "content-type": "application/json",
        "x-goog-api-key": apiKey,
      },
      body: JSON.stringify({
        contents: [{ role: "user", parts: [{ text: prompt }] }],
        generationConfig: { responseModalities: ["IMAGE", "TEXT"] },
      }),
      timeoutMs: 120_000,
      signal,
    });
    if (res.statusCode < 200 || res.statusCode >= 300 || !isRecord(res.data)) {
      throw new Error(`Google Gemini media returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.rawText.slice(0, 240))}`);
    }
    const candidates = res.data.candidates;
    if (Array.isArray(candidates)) {
      for (const cand of candidates) {
        if (!isRecord(cand) || !isRecord(cand.content) || !Array.isArray(cand.content.parts)) continue;
        for (const part of cand.content.parts) {
          if (!isRecord(part)) continue;
          const inlineData = isRecord(part.inlineData) ? part.inlineData : isRecord(part.inline_data) ? part.inline_data : null;
          if (inlineData && typeof inlineData.data === "string") {
            const mimeType = typeof inlineData.mimeType === "string"
              ? inlineData.mimeType
              : typeof inlineData.mime_type === "string"
                ? inlineData.mime_type
                : "image/png";
            return {
              bytes: Buffer.from(inlineData.data, "base64"),
              mimeType,
              ext: extFromMime(mimeType, "image"),
            };
          }
        }
      }
    }
    throw new Error("Google Gemini response contained no inline image data");
  }

  // Video via Gemini Veo long-running operation
  const submit = await httpJson<Record<string, unknown>>({
    method: "POST",
    url: `${base}/models/${encodeURIComponent(model)}:predictLongRunning`,
    headers: {
      "content-type": "application/json",
      "x-goog-api-key": apiKey,
    },
    body: JSON.stringify({ instances: [{ prompt }] }),
    timeoutMs: 90_000,
    signal,
  });
  if (submit.statusCode < 200 || submit.statusCode >= 300 || !isRecord(submit.data)) {
    throw new Error(`Google Veo returned HTTP ${String(submit.statusCode)}`);
  }
  const opName = typeof submit.data.name === "string" ? submit.data.name : "";
  if (!opName) {
    const direct = extractFirstUrlOrBase64(submit.data);
    if (direct.url) {
      return downloadBinary(
        direct.url,
        "video",
        signal,
        sameUrlOrigin(direct.url, base) ? { "x-goog-api-key": apiKey } : undefined,
      );
    }
    throw new Error("Google Veo returned no operation name");
  }
  for (let i = 0; i < 60; i++) {
    await sleepMs(1500, signal);
    const poll = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${base}/${opName.replace(/^\/+/, "")}`,
      headers: { "x-goog-api-key": apiKey },
      timeoutMs: 30_000,
      signal,
    });
    if (isRecord(poll.data) && poll.data.done === true) {
      const direct = extractFirstUrlOrBase64(poll.data.response ?? poll.data);
      if (direct.url) {
        return downloadBinary(
          direct.url,
          "video",
          signal,
          sameUrlOrigin(direct.url, base) ? { "x-goog-api-key": apiKey } : undefined,
        );
      }
      throw new Error("Google Veo operation completed without video URL");
    }
  }
  throw new Error("Google Veo polling timed out");
}

async function resolveVolcengineVideo(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const base = trimTrailingSlash(baseUrl);
  const submit = await httpJson<Record<string, unknown>>({
    method: "POST",
    url: `${base}/contents/generations/tasks`,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      content: [{ type: "text", text: prompt }],
    }),
    timeoutMs: 60_000,
    signal,
  });
  if (submit.statusCode < 200 || submit.statusCode >= 300 || !isRecord(submit.data)) {
    throw new Error(`Volcengine video returned HTTP ${String(submit.statusCode)}`);
  }
  const taskId = typeof submit.data.id === "string" ? submit.data.id : "";
  if (!taskId) {
    const direct = extractFirstUrlOrBase64(submit.data);
    if (direct.url) return downloadBinary(direct.url, "video", signal);
    throw new Error("Volcengine video task did not return an id");
  }
  for (let i = 0; i < 80; i++) {
    await sleepMs(1500, signal);
    const poll = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${base}/contents/generations/tasks/${encodeURIComponent(taskId)}`,
      headers: { authorization: `Bearer ${apiKey}` },
      timeoutMs: 30_000,
      signal,
    });
    if (!isRecord(poll.data)) continue;
    const status = typeof poll.data.status === "string" ? poll.data.status.toLowerCase() : "";
    if (status === "succeeded" || status === "completed") {
      const direct = extractFirstUrlOrBase64(poll.data);
      if (direct.url) return downloadBinary(direct.url, "video", signal);
      throw new Error("Volcengine video task succeeded without video URL");
    }
    if (status === "failed" || status === "cancelled") {
      throw new Error(`Volcengine video task ${status}`);
    }
  }
  throw new Error("Volcengine video task timed out");
}

function falModelModality(model: string): ByokMediaModality | null {
  const lower = model.toLowerCase();
  if (/(?:^|[/_.-])(?:audio|music|tts|speech|voice|whisper|suno|lyria\d*|stable-audio|ace-step|elevenlabs)(?=$|[/_.\d-])/.test(lower)) {
    return "audio";
  }
  if (/(?:^|[/_.-])(?:video|kling|veo\d*|sora\d*|wan\d*|hunyuan|seedance|minimax|hailuo|luma|ray\d*|mochi|ltx|pixverse|pika)(?=$|[/_.\d-])/.test(lower)) {
    return "video";
  }
  if (/(?:^|[/_.-])(?:flux|image|imagen\d*|sdxl|stable-diffusion|recraft|ideogram|qwen-image|seedream|gpt-image|nano-banana)(?=$|[/_.\d-])/.test(lower)) {
    return "image";
  }
  return null;
}

function hasFalImagePayload(data: unknown): boolean {
  if (!isRecord(data)) return false;
  if (Array.isArray(data.images) && data.images.length > 0) return true;
  if (Array.isArray(data.data) && data.data.length > 0 && isRecord(data.data[0])) {
    const first = data.data[0];
    if (typeof first.b64_json === "string" || typeof first.url === "string") return true;
  }
  return false;
}

function extractFalMedia(data: unknown, modality: ByokMediaModality): { readonly b64?: string | undefined; readonly url?: string | undefined; readonly mime?: string | undefined } {
  if (modality === "image") return extractFirstUrlOrBase64(data);
  if (modality === "video") {
    if (isRecord(data)) {
      if (isRecord(data.video) && typeof data.video.url === "string" && data.video.url) return { url: data.video.url };
      if (typeof data.video_url === "string" && data.video_url) return { url: data.video_url };
      if (Array.isArray(data.videos) && isRecord(data.videos[0]) && typeof data.videos[0].url === "string") {
        return { url: data.videos[0].url };
      }
    }
    if (hasFalImagePayload(data)) {
      throw new Error("fal.ai returned image media for a video generation request");
    }
    return extractFirstUrlOrBase64(data);
  }
  if (isRecord(data)) {
    if (isRecord(data.audio) && typeof data.audio.url === "string" && data.audio.url) return { url: data.audio.url };
    if (isRecord(data.audio_file) && typeof data.audio_file.url === "string" && data.audio_file.url) return { url: data.audio_file.url };
    if (typeof data.audio_url === "string" && data.audio_url) return { url: data.audio_url };
    if (Array.isArray(data.audios) && isRecord(data.audios[0]) && typeof data.audios[0].url === "string") {
      return { url: data.audios[0].url };
    }
  }
  if (hasFalImagePayload(data)) {
    throw new Error("fal.ai returned image media for an audio generation request");
  }
  return extractFirstUrlOrBase64(data);
}

async function resolveFalMedia(
  baseUrl: string,
  apiKey: string,
  model: string,
  modality: ByokMediaModality,
  prompt: string,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const base = trimTrailingSlash(baseUrl);
  const submit = await httpJson<Record<string, unknown>>({
    method: "POST",
    url: `${base}/${model.replace(/^\/+/, "")}`,
    headers: {
      "content-type": "application/json",
      authorization: `Key ${apiKey}`,
    },
    body: JSON.stringify({ prompt }),
    timeoutMs: 120_000,
    signal,
  });
  if (submit.statusCode < 200 || submit.statusCode >= 300 || !isRecord(submit.data)) {
    throw new Error(`fal.ai returned HTTP ${String(submit.statusCode)}: ${redactSensitiveText(submit.rawText.slice(0, 240))}`);
  }
  const direct = extractFalMedia(submit.data, modality);
  if (direct.url) return downloadBinary(direct.url, modality, signal);
  const responseUrl = typeof submit.data.response_url === "string" ? submit.data.response_url : "";
  const statusUrl = typeof submit.data.status_url === "string" ? submit.data.status_url : "";
  if (!responseUrl) throw new Error("fal.ai response contained neither media URL nor queue response_url");

  for (let i = 0; i < 60; i++) {
    await sleepMs(1200, signal);
    if (statusUrl) {
      const st = await httpJson<Record<string, unknown>>({
        method: "GET",
        url: statusUrl,
        headers: { authorization: `Key ${apiKey}` },
        timeoutMs: 30_000,
        signal,
      });
      const status = isRecord(st.data) && typeof st.data.status === "string" ? st.data.status.toUpperCase() : "";
      if (status === "FAILED") throw new Error("fal.ai queued generation failed");
      if (status && status !== "COMPLETED") continue;
    }
    const res = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: responseUrl,
      headers: { authorization: `Key ${apiKey}` },
      timeoutMs: 30_000,
      signal,
    });
    const found = extractFalMedia(res.data, modality);
    if (found.url) return downloadBinary(found.url, modality, signal);
  }
  throw new Error("fal.ai generation timed out");
}

async function resolveLeonardoImage(
  baseUrl: string,
  apiKey: string,
  model: string,
  prompt: string,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const base = trimTrailingSlash(baseUrl);
  const submit = await httpJson<Record<string, unknown>>({
    method: "POST",
    url: `${base}/generations`,
    headers: {
      "content-type": "application/json",
      authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ prompt, modelId: model, num_images: 1 }),
    timeoutMs: 60_000,
    signal,
  });
  if (submit.statusCode < 200 || submit.statusCode >= 300 || !isRecord(submit.data)) {
    throw new Error(`Leonardo returned HTTP ${String(submit.statusCode)}`);
  }
  const job = isRecord(submit.data.sdGenerationJob) ? submit.data.sdGenerationJob : submit.data;
  const genId = typeof job.generationId === "string" ? job.generationId : "";
  if (!genId) {
    const direct = extractFirstUrlOrBase64(submit.data);
    if (direct.url) return downloadBinary(direct.url, "image", signal);
    throw new Error("Leonardo response missing generationId");
  }
  for (let i = 0; i < 60; i++) {
    await sleepMs(1200, signal);
    const poll = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${base}/generations/${encodeURIComponent(genId)}`,
      headers: { authorization: `Bearer ${apiKey}` },
      timeoutMs: 30_000,
      signal,
    });
    const byPk = isRecord(poll.data) && isRecord(poll.data.generations_by_pk) ? poll.data.generations_by_pk : poll.data;
    if (isRecord(byPk) && Array.isArray(byPk.generated_images) && isRecord(byPk.generated_images[0])) {
      const url = byPk.generated_images[0].url;
      if (typeof url === "string" && url) return downloadBinary(url, "image", signal);
    }
    if (isRecord(byPk) && byPk.status === "FAILED") throw new Error("Leonardo generation failed");
  }
  throw new Error("Leonardo generation timed out");
}

async function resolveMiniMaxMedia(
  baseUrl: string,
  apiKey: string,
  model: string,
  modality: ByokMediaModality,
  prompt: string,
  voice: string | undefined,
  signal?: AbortSignal,
): Promise<RawMediaBinary> {
  const base = trimTrailingSlash(baseUrl);
  if (modality === "image") {
    const res = await httpJson<Record<string, unknown>>({
      method: "POST",
      url: `${base}/image_generation`,
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({ model, prompt, response_format: "base64" }),
      timeoutMs: 90_000,
      signal,
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`MiniMax image returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.rawText.slice(0, 240))}`);
    }
    const baseErr = extractMiniMaxBaseRespError(res.data);
    if (baseErr) throw new Error(baseErr);
    const found = extractFirstUrlOrBase64(res.data);
    if (found.b64) {
      const bytes = Buffer.from(found.b64, "base64");
      const mimeType = detectImageMimeFromBytes(bytes, "image/png");
      return { bytes, mimeType, ext: extFromMime(mimeType, "image") };
    }
    if (found.url) return downloadBinary(found.url, "image", signal);
    throw new Error("MiniMax image response contained no image");
  }
  if (modality === "audio") {
    const res = await httpJson<Record<string, unknown>>({
      method: "POST",
      url: `${base}/t2a_v2`,
      headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
      body: JSON.stringify({
        model: model === "image-01" ? "speech-02-turbo" : model,
        text: prompt,
        voice_setting: { voice_id: voice ?? "male-qn-qingse" },
      }),
      timeoutMs: 90_000,
      signal,
    });
    if (res.statusCode < 200 || res.statusCode >= 300) {
      throw new Error(`MiniMax audio returned HTTP ${String(res.statusCode)}: ${redactSensitiveText(res.rawText.slice(0, 240))}`);
    }
    const baseErr = extractMiniMaxBaseRespError(res.data);
    if (baseErr) throw new Error(baseErr);
    const found = extractFirstUrlOrBase64(res.data);
    if (found.b64) return { bytes: Buffer.from(found.b64, "base64"), mimeType: "audio/mpeg", ext: "mp3" };
    if (found.url) return downloadBinary(found.url, "audio", signal);
    throw new Error("MiniMax audio response contained no audio");
  }
  const submit = await httpJson<Record<string, unknown>>({
    method: "POST",
    url: `${base}/video_generation`,
    headers: { "content-type": "application/json", authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ model: model === "image-01" ? "MiniMax-Hailuo-02" : model, prompt }),
    timeoutMs: 90_000,
    signal,
  });
  if (submit.statusCode < 200 || submit.statusCode >= 300 || !isRecord(submit.data)) {
    throw new Error(`MiniMax video returned HTTP ${String(submit.statusCode)}: ${redactSensitiveText(submit.rawText.slice(0, 240))}`);
  }
  const submitErr = extractMiniMaxBaseRespError(submit.data);
  if (submitErr) throw new Error(submitErr);
  const direct = extractFirstUrlOrBase64(submit.data);
  if (direct.url) return downloadBinary(direct.url, "video", signal);
  const taskId = typeof submit.data.task_id === "string" ? submit.data.task_id : "";
  if (!taskId) throw new Error("MiniMax video response missing task_id");
  for (let i = 0; i < 60; i++) {
    await sleepMs(1500, signal);
    const poll = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${base}/query/video_generation?task_id=${encodeURIComponent(taskId)}`,
      headers: { authorization: `Bearer ${apiKey}` },
      timeoutMs: 30_000,
      signal,
    });
    const found = extractFirstUrlOrBase64(poll.data);
    if (found.url) return downloadBinary(found.url, "video", signal);
    if (isRecord(poll.data) && poll.data.status === "Success" && typeof poll.data.file_id === "string" && poll.data.file_id) {
      const retrieve = await httpJson<Record<string, unknown>>({
        method: "GET",
        url: `${base}/files/retrieve?file_id=${encodeURIComponent(poll.data.file_id)}`,
        headers: { authorization: `Bearer ${apiKey}` },
        timeoutMs: 30_000,
        signal,
      });
      const fileFound = extractFirstUrlOrBase64(retrieve.data);
      if (fileFound.url) return downloadBinary(fileFound.url, "video", signal);
      throw new Error("MiniMax file retrieval response contained no download_url");
    }
    if (isRecord(poll.data) && poll.data.status === "Fail") throw new Error("MiniMax video task failed");
  }
  throw new Error("MiniMax video task timed out");
}

/**
 * Directly invokes the user's configured multimodal BYOK provider endpoint using their local API key.
 * Zero Open Design cloud calls, zero cloud credits spent, API key never leaves the local machine
 * except to the user's chosen provider endpoint.
 */
export async function generateByokMedia(request: ByokMediaGenerateRequest): Promise<ByokMediaGenerateResult> {
  const preset = getMediaPreset(request.providerId);
  if (!preset.modalities.includes(request.modality)) {
    throw new Error(`${preset.label} does not support ${request.modality} generation`);
  }
  const baseUrl = trimTrailingSlash(request.baseUrl?.trim() || preset.defaultBaseUrl);
  const explicitModel = request.model?.trim();
  const modalityDefault = preset.defaultModelsByModality?.[request.modality];
  let model = explicitModel || preset.defaultModel;
  if (modalityDefault && (!explicitModel || model === preset.defaultModel)) {
    model = modalityDefault;
  }
  const declaredFalModality = request.providerId === "fal" ? falModelModality(model) : null;
  if (declaredFalModality && declaredFalModality !== request.modality) {
    throw new Error(
      `fal.ai model "${model}" is not valid for ${request.modality} generation. Choose a ${request.modality}-capable model before generating.`,
    );
  }
  const mediaKey = request.apiKey.trim();
  if (!mediaKey) {
    throw new Error(`Missing API key for BYOK media provider ${request.providerId}`);
  }

  let binary: RawMediaBinary;
  switch (request.providerId) {
    case "openai":
    case "aihubmix":
      if (request.modality === "audio") {
        binary = await resolveOpenAiCompatibleSpeech(baseUrl, mediaKey, model, request.prompt, request.voice, request.signal);
      } else {
        binary = await resolveOpenAiCompatibleImage(baseUrl, mediaKey, model, request.prompt, request.size, request.signal);
      }
      break;
    case "custom-image":
      binary = await resolveOpenAiCompatibleImage(baseUrl, mediaKey, model, request.prompt, request.size, request.signal);
      break;
    case "grok":
    case "imagerouter":
      binary = await resolveOpenAiCompatibleImage(baseUrl, mediaKey, model, request.prompt, request.size, request.signal);
      break;
    case "volcengine":
      if (request.modality === "video") {
        binary = await resolveVolcengineVideo(baseUrl, mediaKey, model, request.prompt, request.signal);
      } else {
        binary = await resolveOpenAiCompatibleImage(baseUrl, mediaKey, model, request.prompt, request.size, request.signal);
      }
      break;
    case "openrouter":
      binary = await resolveOpenRouterImage(baseUrl, mediaKey, model, request.prompt, request.signal);
      break;
    case "nanobanana":
      binary = await resolveGoogleGeminiMedia(baseUrl, mediaKey, model, request.modality, request.prompt, request.signal);
      break;
    case "fal":
      binary = await resolveFalMedia(baseUrl, mediaKey, model, request.modality, request.prompt, request.signal);
      break;
    case "leonardo":
      binary = await resolveLeonardoImage(baseUrl, mediaKey, model, request.prompt, request.signal);
      break;
    case "minimax":
      binary = await resolveMiniMaxMedia(baseUrl, mediaKey, model, request.modality, request.prompt, request.voice, request.signal);
      break;
    case "elevenlabs": {
      const voiceId = request.voice?.trim() || "21m00Tcm4TlvDq8ikWAM";
      const res = await httpRequest({
        method: "POST",
        url: `${baseUrl}/text-to-speech/${encodeURIComponent(voiceId)}`,
        headers: {
          "content-type": "application/json",
          "xi-api-key": mediaKey,
          accept: "audio/mpeg",
        },
        body: JSON.stringify({ text: request.prompt, model_id: model }),
        timeoutMs: 90_000,
        signal: request.signal,
      });
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`ElevenLabs returned HTTP ${String(res.statusCode)}`);
      }
      binary = { bytes: res.body, mimeType: "audio/mpeg", ext: "mp3" };
      break;
    }
    case "fishaudio": {
      const res = await httpRequest({
        method: "POST",
        url: `${baseUrl}/tts`,
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${mediaKey}`,
        },
        body: JSON.stringify({ text: request.prompt, format: "mp3", model }),
        timeoutMs: 90_000,
        signal: request.signal,
      });
      if (res.statusCode < 200 || res.statusCode >= 300) {
        throw new Error(`Fish Audio returned HTTP ${String(res.statusCode)}`);
      }
      binary = { bytes: res.body, mimeType: "audio/mpeg", ext: "mp3" };
      break;
    }
    case "senseaudio":
      binary = await resolveOpenAiCompatibleSpeech(baseUrl, mediaKey, model, request.prompt, request.voice, request.signal);
      break;
  }

  if (binary.bytes.byteLength === 0) {
    throw new Error(`BYOK media provider (${request.providerId}) returned an empty ${request.modality} payload`);
  }

  await mkdir(request.outputDir, { recursive: true });
  const fileName = `${String(Date.now())}-${request.providerId}-${randomUUID().slice(0, 8)}.${binary.ext}`;
  const localPath = join(request.outputDir, fileName);
  await writeFile(localPath, binary.bytes);

  const previewUrl =
    request.modality === "image" && binary.bytes.byteLength <= 1_200_000
      ? `data:${binary.mimeType};base64,${binary.bytes.toString("base64")}`
      : undefined;

  return {
    providerId: request.providerId,
    model,
    modality: request.modality,
    localPath,
    fileName,
    mimeType: binary.mimeType,
    byteLength: binary.bytes.byteLength,
    previewUrl,
  };
}

export async function testByokTextConnection(input: {
  readonly protocol: ByokTextProtocol;
  readonly baseUrl: string;
  readonly apiKey: string;
  readonly model?: string | undefined;
}): Promise<ByokConnectionTestResult> {
  const started = Date.now();
  const base = trimTrailingSlash(input.baseUrl.trim());
  const key = input.apiKey.trim();

  try {
    if (input.protocol === "anthropic") {
      const anthropicUrl = base.endsWith("/v1") ? `${base}/models` : `${base}/v1/models`;
      const res = await httpJson<Record<string, unknown>>({
        method: "GET",
        url: anthropicUrl,
        headers: {
          "x-api-key": key,
          "anthropic-version": "2023-06-01",
        },
        timeoutMs: 12_000,
      });
      const latencyMs = Date.now() - started;
      const models = isRecord(res.data) && Array.isArray(res.data.data)
        ? res.data.data
            .map((item) => (isRecord(item) && typeof item.id === "string" ? item.id : null))
            .filter((x): x is string => x !== null)
            .slice(0, 20)
        : undefined;
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      return {
        ok,
        statusCode: res.statusCode,
        latencyMs,
        message: ok ? "Connected to Anthropic-compatible endpoint" : `Endpoint returned HTTP ${String(res.statusCode)}`,
        ...(models && models.length > 0 ? { discoveredModels: models } : {}),
      };
    }

    if (input.protocol === "google") {
      const res = await httpJson<Record<string, unknown>>({
        method: "GET",
        url: `${base}/models`,
        headers: { "x-goog-api-key": key },
        timeoutMs: 12_000,
      });
      const latencyMs = Date.now() - started;
      const models = isRecord(res.data) && Array.isArray(res.data.models)
        ? res.data.models
            .map((item) => (isRecord(item) && typeof item.name === "string" ? item.name.replace(/^models\//, "") : null))
            .filter((x): x is string => x !== null)
            .slice(0, 20)
        : undefined;
      const ok = res.statusCode >= 200 && res.statusCode < 300;
      return {
        ok,
        statusCode: res.statusCode,
        latencyMs,
        message: ok ? "Connected to Google Gemini endpoint" : `Endpoint returned HTTP ${String(res.statusCode)}`,
        ...(models && models.length > 0 ? { discoveredModels: models } : {}),
      };
    }

    const headers: Record<string, string> = {};
    if (key) {
      if (input.protocol === "azure") headers["api-key"] = key;
      else headers.authorization = `Bearer ${key}`;
    }

    // OpenRouter's GET /models is public and ignores invalid keys; verify credentials via GET /auth/key first.
    if (isOpenRouterEndpoint(base)) {
      const authRes = await httpJson<Record<string, unknown>>({
        method: "GET",
        url: `${base}/auth/key`,
        headers,
        timeoutMs: 12_000,
      });
      if (authRes.statusCode < 200 || authRes.statusCode >= 300) {
        return {
          ok: false,
          statusCode: authRes.statusCode,
          latencyMs: Date.now() - started,
          message: `OpenRouter rejected API key (HTTP ${String(authRes.statusCode)})`,
        };
      }
      let models: string[] | undefined;
      try {
        const modelsRes = await httpJson<Record<string, unknown>>({
          method: "GET",
          url: `${base}/models`,
          headers,
          timeoutMs: 8_000,
        });
        if (modelsRes.statusCode >= 200 && modelsRes.statusCode < 300 && isRecord(modelsRes.data) && Array.isArray(modelsRes.data.data)) {
          models = modelsRes.data.data
            .map((item) => (isRecord(item) && typeof item.id === "string" ? item.id : null))
            .filter((x): x is string => x !== null)
            .slice(0, 25);
        }
      } catch {
        // fail-open: model listing is best-effort after /auth/key already passed
      }
      return {
        ok: true,
        statusCode: authRes.statusCode,
        latencyMs: Date.now() - started,
        message: "Connected to OpenRouter endpoint",
        ...(models && models.length > 0 ? { discoveredModels: models } : {}),
      };
    }

    const res = await httpJson<Record<string, unknown>>({
      method: "GET",
      url: `${base}/models`,
      headers,
      timeoutMs: 12_000,
    });
    const latencyMs = Date.now() - started;
    const models = isRecord(res.data) && Array.isArray(res.data.data)
      ? res.data.data
          .map((item) => (isRecord(item) && typeof item.id === "string" ? item.id : null))
          .filter((x): x is string => x !== null)
          .slice(0, 25)
      : undefined;
    const ok = res.statusCode >= 200 && res.statusCode < 300;
    return {
      ok,
      statusCode: res.statusCode,
      latencyMs,
      message: ok ? "Connected to OpenAI-compatible endpoint" : `Endpoint returned HTTP ${String(res.statusCode)}`,
      ...(models && models.length > 0 ? { discoveredModels: models } : {}),
    };
  } catch (error) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: Date.now() - started,
      message: redactSensitiveText(error instanceof Error ? error.message : "Connection check failed"),
    };
  }
}

export async function testByokMediaConnection(input: {
  readonly providerId: ByokMediaProviderId;
  readonly baseUrl?: string | undefined;
  readonly apiKey: string;
}): Promise<ByokConnectionTestResult> {
  const started = Date.now();
  const preset = getMediaPreset(input.providerId);
  const base = trimTrailingSlash(input.baseUrl?.trim() || preset.defaultBaseUrl);
  const key = input.apiKey.trim();
  if (!key) {
    return { ok: false, statusCode: null, latencyMs: 0, message: "API key is required" };
  }

  let testUrl = `${base}/models`;
  const headers: Record<string, string> = {};
  if (preset.authStyle === "x-goog-api-key") {
    headers["x-goog-api-key"] = key;
  } else if (preset.authStyle === "xi-api-key") {
    headers["xi-api-key"] = key;
    testUrl = `${base}/voices`;
  } else if (preset.authStyle === "key") {
    headers.authorization = `Key ${key}`;
    testUrl = `${base}/`;
  } else if ((input.providerId === "openai" || input.providerId === "custom-image") && detectAzureEndpoint(base)) {
    headers["api-key"] = key;
    headers.authorization = `Bearer ${key}`;
    try {
      const origin = new URL(base).origin;
      testUrl = `${origin}/openai/models?api-version=2024-10-21`;
    } catch {
      // fail-open: keep default testUrl if URL parsing fails
    }
  } else {
    headers.authorization = `Bearer ${key}`;
    if (input.providerId === "leonardo") testUrl = `${base}/me`;
    else if (input.providerId === "openrouter" || isOpenRouterEndpoint(base)) testUrl = `${base}/auth/key`;
  }

  try {
    const res = await httpRequest({ method: "GET", url: testUrl, headers, timeoutMs: 12_000 });
    const latencyMs = Date.now() - started;
    if (input.providerId === "minimax" && res.statusCode >= 200 && res.statusCode < 300) {
      try {
        const parsed: unknown = JSON.parse(res.body.toString("utf8"));
        const baseErr = extractMiniMaxBaseRespError(parsed);
        if (baseErr) {
          return { ok: false, statusCode: res.statusCode, latencyMs, message: baseErr };
        }
      } catch {
        // fail-open: non-JSON 2xx body is treated as connected
      }
    }
    // Some media providers reject GET /models with 404/405 while accepting the auth header (401/403 indicates bad key).
    const ok = (res.statusCode >= 200 && res.statusCode < 300) || (preset.authStyle === "key" && res.statusCode === 404);
    return {
      ok,
      statusCode: res.statusCode,
      latencyMs,
      message: ok
        ? `Connected to ${preset.label}`
        : `Provider rejected preflight (HTTP ${String(res.statusCode)})`,
    };
  } catch (error) {
    return {
      ok: false,
      statusCode: null,
      latencyMs: Date.now() - started,
      message: redactSensitiveText(error instanceof Error ? error.message : "Media preflight failed"),
    };
  }
}
