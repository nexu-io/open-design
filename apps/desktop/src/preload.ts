import type { HostInfo, JsonControlValue } from "@open-design/bridge-contract";

/**
 * Typed Preload surface exposed to privileged documents via contextBridge.
 * Strictly 4 JSON control methods + nativeTransfer (zero dead Day-1 `openPort` slot).
 */
export interface DesktopNativeTransferBridge {
  registerDroppedFile(file: unknown): Promise<{ readonly handleId: string }>;
  startDrag(handleId: string, iconKind: "file" | "folder" | "asset"): void;
}

export interface DesktopPreloadBridge {
  info(): Promise<HostInfo>;
  capabilities(): Promise<readonly string[]>;
  invoke<TOut extends JsonControlValue = JsonControlValue>(
    capability: string,
    input: JsonControlValue,
  ): Promise<TOut>;
  subscribe(
    topic: string,
    listener: (event: JsonControlValue) => void,
  ): () => void;
  readonly nativeTransfer: DesktopNativeTransferBridge;
}

export function createPreloadBridge(transport: {
  readonly invokeChannel: (channel: string, payload?: unknown) => Promise<unknown>;
  readonly sendSyncDrag: (handleId: string, iconKind: "file" | "folder" | "asset") => void;
  readonly subscribeTopic: (topic: string, listener: (event: JsonControlValue) => void) => () => void;
}): DesktopPreloadBridge {
  return Object.freeze({
    async info(): Promise<HostInfo> {
      return (await transport.invokeChannel("od:capability:invoke", {
        capability: "host.info",
        input: {},
      })) as HostInfo;
    },
    async capabilities(): Promise<readonly string[]> {
      return (await transport.invokeChannel("od:capability:list")) as readonly string[];
    },
    async invoke<TOut extends JsonControlValue = JsonControlValue>(
      capability: string,
      input: JsonControlValue,
    ): Promise<TOut> {
      return (await transport.invokeChannel("od:capability:invoke", {
        capability,
        input,
      })) as TOut;
    },
    subscribe(topic: string, listener: (event: JsonControlValue) => void): () => void {
      return transport.subscribeTopic(topic, listener);
    },
    nativeTransfer: Object.freeze({
      async registerDroppedFile(file: unknown): Promise<{ readonly handleId: string }> {
        return (await transport.invokeChannel("od:native-transfer:register-drop", file)) as {
          readonly handleId: string;
        };
      },
      startDrag(handleId: string, iconKind: "file" | "folder" | "asset"): void {
        transport.sendSyncDrag(handleId, iconKind);
      },
    }),
  });
}
