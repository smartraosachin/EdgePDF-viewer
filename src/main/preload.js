const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('pdfAPI', {
  openFileDialog: () => ipcRenderer.invoke('pdf:open-dialog'),
  readPdfBytes: (filePath) => ipcRenderer.invoke('pdf:read-bytes', filePath),
  getInitialFile: () => ipcRenderer.invoke('pdf:get-initial-file'),

  getRecentFiles: () => ipcRenderer.invoke('store:get-recent'),
  recordRecentFile: (entry) => ipcRenderer.invoke('store:record-recent', entry),
  updateRecentPage: (filePath, page, totalPages) =>
    ipcRenderer.invoke('store:update-page', { filePath, page, totalPages }),
  removeRecentFile: (filePath) => ipcRenderer.invoke('store:remove-recent', filePath),

  getPreferences: () => ipcRenderer.invoke('store:get-prefs'),
  savePreferences: (prefs) => ipcRenderer.invoke('store:save-prefs', prefs),

  setFullScreen: (enabled) => ipcRenderer.invoke('window:set-fullscreen', Boolean(enabled)),
  toggleFullScreen: () => ipcRenderer.invoke('window:toggle-fullscreen'),
  getFullScreenState: () => ipcRenderer.invoke('window:get-fullscreen'),
  showContextMenu: (opts) => ipcRenderer.invoke('window:show-context-menu', opts),

  getPathForFile: (file) => {
    try {
      return webUtils.getPathForFile(file);
    } catch {
      return file?.path || '';
    }
  },

  onOpenFile: (listener) => {
    const handler = (_event, filePath) => listener(filePath);
    ipcRenderer.on('app:open-file', handler);
    return () => ipcRenderer.removeListener('app:open-file', handler);
  },

  onFullScreenChanged: (listener) => {
    const handler = (_event, isFullScreen) => listener(Boolean(isFullScreen));
    ipcRenderer.on('window:fullscreen-changed', handler);
    return () => ipcRenderer.removeListener('window:fullscreen-changed', handler);
  },

  onMenuAction: (listener) => {
    const handler = (_event, action) => listener(action);
    ipcRenderer.on('app:menu-action', handler);
    return () => ipcRenderer.removeListener('app:menu-action', handler);
  },
});
