const { contextBridge, ipcRenderer, webUtils } = require('electron');
const listen = (channel, callback) => { const handler = (_event, data) => callback(data); ipcRenderer.on(channel, handler); return () => ipcRenderer.removeListener(channel, handler); };
// A quick ask can arrive while the page is still loading: keep it until the page listens.
const askListeners = new Set(), earlyAsks = [];
ipcRenderer.on('quick:ask', (_event, text) => { if (askListeners.size) askListeners.forEach(callback => callback(text)); else earlyAsks.push(text); });
contextBridge.exposeInMainWorld('superai', {
  isDesktop: true, platform: process.platform,
  pickFolder: () => ipcRenderer.invoke('app:folder'),
  openExternal: url => ipcRenderer.invoke('app:external', url),
  revealFile: file => ipcRenderer.invoke('app:reveal', file),
  macPermissions: {
    status: () => ipcRenderer.invoke('mac-permissions:status'),
    request: permission => ipcRenderer.invoke('mac-permissions:request', permission),
    openSettings: permission => ipcRenderer.invoke('mac-permissions:open-settings', permission),
  },
  browser: (action, payload) => ipcRenderer.invoke('browser:action', action, payload),
  forgetSession: service => ipcRenderer.invoke('credentials:forget', service),
  onBrowser: callback => listen('browser:state', callback),
  onBrowserReveal: callback => listen('browser:reveal', callback),
  pathForFile: file => { try { return webUtils.getPathForFile(file) || ''; } catch { return ''; } },
  stageClipboardImage: filePath => ipcRenderer.invoke('clipboard:stage-image', filePath),
  update: action => ipcRenderer.invoke('update:action', action),
  onUpdate: callback => listen('update:state', callback),
  clientUpdate: action => ipcRenderer.invoke('client-update:action', action),
  onClientUpdate: callback => listen('client-update:state', callback),
  onClientUpdateReady: callback => listen('client-update:ready', callback),
  usage: (action, value) => ipcRenderer.invoke('usage:action', action, value),
  computer: (action, value) => ipcRenderer.invoke('computer:action', action, value),
  onComputer: callback => listen('computer:state', callback),
  notify: notice => ipcRenderer.invoke('app:notify', notice),
  onNotifyOpen: callback => listen('notify:open', callback),
  quickAsk: action => ipcRenderer.invoke('quick:action', action),
  onQuickAsk: callback => { askListeners.add(callback); earlyAsks.splice(0).forEach(text => callback(text)); return () => askListeners.delete(callback); },
});
