import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("migrationDemo", {
  capture: (name: "overview" | "consent" | "project") => ipcRenderer.invoke("migration-demo:capture", name),
  bootstrap: () => ipcRenderer.invoke("migration-demo:bootstrap"),
  confirm: (ids: string[]) => ipcRenderer.invoke("migration-demo:confirm", ids),
  cancel: () => ipcRenderer.invoke("migration-demo:cancel"),
  status: () => ipcRenderer.invoke("migration-demo:status"),
  project: (id: string) => ipcRenderer.invoke("migration-demo:project", id),
});
