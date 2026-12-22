const { app, BrowserWindow, ipcMain, powerSaveBlocker, shell, protocol } = require('electron');
const streamCache = require('./streamCache.cjs');

// Custom scheme that serves direct-play files through the read-ahead cache.
protocol.registerSchemesAsPrivileged([
  { scheme: 'manubrium-stream', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true, bypassCSP: true } },
]);
const path = require('path');

// Media capabilities: HEVC hardware decode + per-track audio switching for direct play.
app.commandLine.appendSwitch('enable-features', 'PlatformHEVCDecoderSupport,PlatformHEVCEncoderSupport');
app.commandLine.appendSwitch('enable-blink-features', 'AudioVideoTracks');
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

let win;
let blockerId = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 960,
    minHeight: 600,
    backgroundColor: '#07080c',
    show: false,
    // macOS: native traffic lights inset into the top bar. Windows: drawn caption buttons.
    ...(process.platform === 'darwin'
      ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 18, y: 15 } }
      : { titleBarStyle: 'hidden', titleBarOverlay: { color: '#00000000', symbolColor: '#e8e9f0', height: 44 } }),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  win.once('ready-to-show', () => win.show());

  const devUrl = process.env.ELECTRON_START_URL;
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
}

ipcMain.on('playing', (_e, playing) => {
  if (playing && blockerId === null) blockerId = powerSaveBlocker.start('prevent-display-sleep');
  if (!playing && blockerId !== null) {
    powerSaveBlocker.stop(blockerId);
    blockerId = null;
  }
});

// Cursor watcher: reports pointer movement over the window even where the page gets no
// mouse events (drag regions, caption area, DPI quirks on mixed-scale monitors).
let cursorTimer = null;
let lastCursor = null;
ipcMain.on('watch-cursor', (_e, on) => {
  clearInterval(cursorTimer);
  cursorTimer = null;
  if (!on) return;
  const { screen } = require('electron');
  cursorTimer = setInterval(() => {
    if (!win || win.isDestroyed() || !win.isVisible() || win.isMinimized()) return;
    const p = screen.getCursorScreenPoint();
    const moved = lastCursor && (p.x !== lastCursor.x || p.y !== lastCursor.y);
    lastCursor = p;
    if (!moved) return;
    const b = win.getBounds();
    if (p.x >= b.x && p.x < b.x + b.width && p.y >= b.y && p.y < b.y + b.height) win.webContents.send('cursor-moved');
  }, 150);
});

ipcMain.on('set-fullscreen', (_e, on) => win && win.setFullScreen(!!on));
ipcMain.handle('is-fullscreen', () => (win ? win.isFullScreen() : false));

ipcMain.handle('cache-stats', () => streamCache.stats());
ipcMain.on('cache-clear', () => streamCache.clearAll());

const uninstall = require('./uninstall.cjs');
ipcMain.handle('uninstall-info', () => uninstall.info());
ipcMain.handle('uninstall', () => {
  streamCache.clearAll();
  return uninstall.run();
});

// Two copies would share, and could overwrite, the same saved accounts and settings.
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

app.whenReady().then(() => {
  if (!app.hasSingleInstanceLock()) return;
  protocol.handle('manubrium-stream', (req) => streamCache.handle(req));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
// macOS: clicking the Dock icon with no window open brings one back
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
