import {
  newQuickJSWASMModuleFromVariant,
  newVariant,
  type QuickJSSyncVariant,
  type QuickJSWASMModule,
} from 'quickjs-emscripten-core';
import releaseSyncPkg from '@jitl/quickjs-wasmfile-release-sync';

const releaseSync = (
  'default' in releaseSyncPkg ? releaseSyncPkg.default : releaseSyncPkg
) as QuickJSSyncVariant;

// Cap the shared WebAssembly linear memory at 128 MiB (2048 x 64 KiB pages) so
// guest allocations can never expand the WASM heap to the default 2 GiB Emscripten limit.
const WASM_INITIAL_PAGES = 256;
const WASM_MAX_PAGES = 2048;

export async function loadQuickJsWasm(wasmLocation?: string): Promise<QuickJSWASMModule> {
  const wasmMemory = new WebAssembly.Memory({
    initial: WASM_INITIAL_PAGES,
    maximum: WASM_MAX_PAGES,
  });
  const variant = newVariant(releaseSync, {
    wasmMemory,
    ...(wasmLocation ? { wasmLocation } : {}),
  });
  return newQuickJSWASMModuleFromVariant(variant);
}
