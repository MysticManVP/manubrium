const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('manubrium', {
  isElectron: true,
  tokens: () => ipcRenderer.sendSync('vault-get'),
  saveTokens: (tokens) => ipcRenderer.invoke('vault-save', tokens),
  allowStream: (server, header) => ipcRenderer.invoke('stream-allow', server, header),
  discordAvailable: () => ipcRenderer.invoke('discord-available'),
  setDiscord: (video) => ipcRenderer.send('discord', video),
  platform: process.platform,
  setPlaying: (on) => ipcRenderer.send('playing', !!on),
  setFullscreen: (on) => ipcRenderer.send('set-fullscreen', !!on),
  cacheStats: () => ipcRenderer.invoke('cache-stats'),
  clearCache: () => ipcRenderer.send('cache-clear'),
  watchCursor: (on) => ipcRenderer.send('watch-cursor', !!on),
  onCursorMove: (cb) => {
    const h = () => cb();
    ipcRenderer.on('cursor-moved', h);
    return () => ipcRenderer.removeListener('cursor-moved', h);
  },
  checkUpdate: () => ipcRenderer.invoke('update-check'),
  downloadUpdate: () => ipcRenderer.send('update-download'),
  downloads: {
    list: () => ipcRenderer.invoke('dl-list'),
    add: (job) => ipcRenderer.invoke('dl-add', job),
    remove: (id) => ipcRenderer.invoke('dl-remove', id),
    pause: (id) => ipcRenderer.send('dl-pause', id),
    resume: (id) => ipcRenderer.send('dl-resume', id),
    signIn: (account, server, header) => ipcRenderer.send('dl-signin', account, server, header),
    progress: (id, p) => ipcRenderer.send('dl-progress', id, p),
    showFolder: () => ipcRenderer.send('dl-show'),
    chooseFolder: () => ipcRenderer.invoke('dl-choose'),
    onChange: (cb) => ipcRenderer.on('dl-changed', (_e, list) => cb(list)),
  },
  uninstallInfo: () => ipcRenderer.invoke('uninstall-info'),
  uninstall: () => ipcRenderer.invoke('uninstall'),
  isFullscreen: () => ipcRenderer.invoke('is-fullscreen'),
  onFullscreen: (cb) => {
    const h = (_e, v) => cb(v);
    ipcRenderer.on('fullscreen', h);
    return () => ipcRenderer.removeListener('fullscreen', h);
  },
});
