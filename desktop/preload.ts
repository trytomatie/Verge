// The launcher window's bridge to the main process (contextIsolation + sandbox): only these calls, no Node.
// Bundled by desktop/build.ts into desktop/dist/preload.cjs (a sandboxed preload must be CommonJS).
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('verge', {
  info: () => ipcRenderer.invoke('launcher:info'),
  start: (campaign: string, port: number, prepare: boolean) => ipcRenderer.invoke('launcher:start', campaign, port, prepare),
  open: (what: 'campaigns' | 'saves' | 'data') => ipcRenderer.invoke('launcher:open', what),
  quit: () => ipcRenderer.invoke('launcher:quit'),
});
