// The app windows' bridge to the main process (contextIsolation + sandbox): only these calls, no Node.
// Bundled by desktop/build.ts into desktop/dist/preload.cjs (a sandboxed preload must be CommonJS).
// `verge`: the launcher's calls (main.ts answers them only from the launcher window). `vergeDesk`: the DM screen's
// calls (answered only from the DM window on the table's own address): open a prepared table to players, stop it.
import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('verge', {
  info: () => ipcRenderer.invoke('launcher:info'),
  start: (campaign: string, port: number, prepare: boolean) => ipcRenderer.invoke('launcher:start', campaign, port, prepare),
  create: (name: string) => ipcRenderer.invoke('launcher:create', name),
  open: (what: 'campaigns' | 'saves' | 'data') => ipcRenderer.invoke('launcher:open', what),
  quit: () => ipcRenderer.invoke('launcher:quit'),
});

contextBridge.exposeInMainWorld('vergeDesk', {
  openToPlayers: () => ipcRenderer.invoke('dm:openPlayers'),
  stopTable: () => ipcRenderer.invoke('dm:stop'),
});
