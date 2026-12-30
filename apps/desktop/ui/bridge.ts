import type {
  AgentExecutionMode,
  ByokConnectionTestResult,
  ByokMediaProviderId,
  ByokMediaProviderSaveInput,
  ByokMediaProviderSummary,
  ByokTextProviderSaveInput,
  ByokTextProviderSummary,
  CloudMcpAuthStatus,
  LegacyConfigScanSummary,
  LocalAgentBootstrapSnapshot,
  LocalAgentCliStatus,
  LocalAgentSession,
  LocalAgentSessionDetail,
  NormalizedAgentEvent,
} from "@open-design/bridge-contract";
import { createDemoWorkbenchBridge, type WorkbenchBridge } from "./demo-bridge.js";

function readWorkbenchToken(): string | null {
  const meta = document.querySelector('meta[name="od-workbench-token"]');
  const token = meta?.getAttribute("content")?.trim() ?? "";
  return token.length > 0 ? token : null;
}

function invokeProtocolRpc<T = unknown>(token: string, capability: string, input: unknown = {}): Promise<T> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/rpc", true);
    xhr.setRequestHeader("content-type", "application/json");
    xhr.setRequestHeader("x-workbench-token", token);
    xhr.onload = () => {
      try {
        const reply = JSON.parse(xhr.responseText) as {
          ok?: boolean;
          data?: T;
          error?: { code?: string; message?: string };
        };
        if (reply.ok === true) {
          resolve(reply.data as T);
          return;
        }
        reject(new Error(reply.error?.message || reply.error?.code || `RPC failed (${String(xhr.status)})`));
      } catch {
        reject(new Error(`Malformed RPC response (${String(xhr.status)})`));
      }
    };
    xhr.onerror = () => reject(new Error("Local workbench protocol transport error"));
    xhr.send(JSON.stringify({ capability, input }));
  });
}

export function createWorkbenchBridge(): WorkbenchBridge {
  const token = readWorkbenchToken();
  if (!token) {
    return createDemoWorkbenchBridge();
  }

  const invoke = <T = unknown>(capability: string, input: unknown = {}): Promise<T> =>
    invokeProtocolRpc<T>(token, capability, input);

  return {
    isDemo: false,
    bootstrap: () => invoke<LocalAgentBootstrapSnapshot>("localAgent.bootstrap", {}),
    setMode: (mode: AgentExecutionMode) =>
      invoke<{ readonly mode: AgentExecutionMode }>("localAgent.setMode", { mode }),
    refreshProviders: () => invoke<readonly LocalAgentCliStatus[]>("localAgent.providers.refresh", {}),
    listSessions: () => invoke<readonly LocalAgentSession[]>("localAgent.sessions.list", {}),
    createSession: (input) => invoke<LocalAgentSession>("localAgent.sessions.create", input ?? {}),
    getSession: (sessionId) => invoke<LocalAgentSessionDetail | null>("localAgent.sessions.get", { sessionId }),
    deleteSession: (sessionId) => invoke<{ readonly ok: boolean }>("localAgent.sessions.delete", { sessionId }),
    sendTurn: (input) => invoke("localAgent.turn.send", input),
    abortTurn: () => invoke("localAgent.turn.abort", {}),
    connectCloudMcp: () => invoke<CloudMcpAuthStatus>("localAgent.cloudMcp.connect", {}),
    disconnectCloudMcp: () => invoke<CloudMcpAuthStatus>("localAgent.cloudMcp.disconnect", {}),
    saveTextProvider: (input: ByokTextProviderSaveInput) =>
      invoke<readonly ByokTextProviderSummary[]>("localAgent.byok.saveText", input),
    deleteTextProvider: (id: string) =>
      invoke<readonly ByokTextProviderSummary[]>("localAgent.byok.deleteText", { id }),
    testTextProvider: (input) => invoke<ByokConnectionTestResult>("localAgent.byok.testText", input),
    saveMediaProvider: (input: ByokMediaProviderSaveInput) =>
      invoke<readonly ByokMediaProviderSummary[]>("localAgent.byok.saveMedia", input),
    deleteMediaProvider: (providerId: ByokMediaProviderId) =>
      invoke<readonly ByokMediaProviderSummary[]>("localAgent.byok.deleteMedia", { providerId }),
    testMediaProvider: (input) => invoke<ByokConnectionTestResult>("localAgent.byok.testMedia", input),
    updateMediaRouting: (input) => invoke("localAgent.byok.updateMediaRouting", input),
    importLegacyScan: () => invoke("localAgent.legacy.importScan", { includeMedia: true, includeText: true }),
    importLegacyPaste: (payload) => invoke("localAgent.legacy.importPaste", { payload }),
    dismissLegacy: () => invoke<LegacyConfigScanSummary>("localAgent.legacy.dismiss", {}),
    openStudioPreview: (url) => invoke("localAgent.preview.open", { url }),
    closeStudioPreview: () => invoke("localAgent.preview.close", {}),
    openExternalUrl: (url) => invoke("localAgent.preview.openExternal", { url }),
    subscribe: (listener) => {
      const es = new EventSource(`/events?token=${encodeURIComponent(token)}`);
      es.onmessage = (msg) => {
        try {
          listener(JSON.parse(msg.data) as NormalizedAgentEvent);
        } catch {
          // fail-open: ignore malformed SSE keepalive frames
        }
      };
      return () => {
        es.close();
      };
    },
  };
}
