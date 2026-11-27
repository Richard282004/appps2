const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  getSettings: () => ipcRenderer.invoke('settings:get'),
  setSettings: (s) => ipcRenderer.invoke('settings:set', s),
  pickFolder: (current) => ipcRenderer.invoke('dialog:folder', current),
  pickExe: () => ipcRenderer.invoke('dialog:exe'),
  openPath: (p) => ipcRenderer.invoke('shell:open', p),
  scanLibrary: (dir) => ipcRenderer.invoke('library:scan', dir),
  usbInfo: (root) => ipcRenderer.invoke('usb:info', root),
  usbPrepare: (root) => ipcRenderer.invoke('usb:prepare', root),
  usbDelete: (root, game) => ipcRenderer.invoke('usb:delete', root, game),
  startTransfer: (items, root, opts) => ipcRenderer.invoke('transfer:start', items, root, opts),
  cancelTransfer: () => ipcRenderer.invoke('transfer:cancel'),
  downloadCovers: (ids, root) => ipcRenderer.invoke('covers:download', ids, root),
  launchOpl: (exe) => ipcRenderer.invoke('opl:launch', exe),
  checkUpdate: () => ipcRenderer.invoke('update:check'),
  downloadUpdate: () => ipcRenderer.invoke('update:download'),
  installUpdate: () => ipcRenderer.invoke('update:install'),
  version: () => ipcRenderer.invoke('app:version'),
  onProgress: (cb) => ipcRenderer.on('transfer:progress', (_e, d) => cb(d)),
  onCoverProgress: (cb) => ipcRenderer.on('covers:progress', (_e, d) => cb(d)),
});
