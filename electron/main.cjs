const { app, BrowserWindow, ipcMain, dialog, powerSaveBlocker, session, shell, protocol } = require('electron');
const streamCache = require('./streamCache.cjs');
const vault = require('./vault.cjs');
const discord = require('./discord.cjs');
const { Downloads, downloadRoot } = require('./downloads.cjs');

// Custom scheme that serves direct-play files through the read-ahead cache.
protocol.registerSchemesAsPrivileged([
  { scheme: 'manubrium-stream', privileges: { standard: true, secure: true, stream: true, supportFetchAPI: true, corsEnabled: true } },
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
    // reopens where it was closed: size, position, monitor, maximized
    name: 'main',
    windowStatePersistence: true,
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
      sandbox: true,
    },
  });

  win.once('ready-to-show', () => win.show());

  const devUrl = app.isPackaged ? null : process.env.ELECTRON_START_URL; // development only
  if (devUrl) win.loadURL(devUrl);
  else win.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));

  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });

  // The window only ever shows the app itself.
  win.webContents.on('will-navigate', (e, url) => {
    if (url.split('#')[0] !== win.webContents.getURL().split('#')[0]) e.preventDefault();
  });
  win.webContents.on('will-attach-webview', (e) => e.preventDefault());

  win.on('enter-full-screen', () => win.webContents.send('fullscreen', true));
  win.on('leave-full-screen', () => win.webContents.send('fullscreen', false));
}

// Messages count only when they come from the app's own page.
const own = (e) => !!win && !win.isDestroyed() && e.senderFrame === win.webContents.mainFrame;
const on = (name, fn) => ipcMain.on(name, (e, ...args) => own(e) && fn(e, ...args));
const answer = (name, fn) =>
  ipcMain.handle(name, (e, ...args) => {
    if (!own(e)) throw new Error('Not allowed');
    return fn(e, ...args);
  });

ipcMain.on('vault-get', (e) => (e.returnValue = own(e) ? vault.get() : {}));
answer('vault-save', (_e, tokens) => vault.save(tokens));
answer('stream-allow', (_e, server, header) => streamCache.allow(server, header));
answer('discord-available', () => discord.available());
on('discord', (_e, video) => discord.set(video));

let downloads = null; // created once the app is ready
const appDir = app.isPackaged && process.platform === 'win32' ? path.dirname(process.execPath) : null;
const downloadFolder = () => downloadRoot(app.getPath('videos'), appDir);
answer('dl-list', () => downloads.list());
answer('dl-add', (_e, job) => downloads.add(job));
answer('dl-remove', (_e, id) => downloads.remove(id));
on('dl-pause', (_e, id) => downloads.pause(id));
on('dl-resume', (_e, id) => downloads.resume(id));
on('dl-signin', (_e, account, server, header) => downloads.signIn(account, server, header));
on('dl-progress', (_e, id, p) => downloads.progress(id, p));
on('dl-show', () => {
  const dir = downloads.root || downloadFolder();
  require('fs').mkdirSync(dir, { recursive: true });
  shell.openPath(dir);
});
answer('dl-choose', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Where should downloads go?', defaultPath: downloads.root || downloadFolder(), properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled || !r.filePaths[0]) return;
  downloads.root = downloadRoot(r.filePaths[0], appDir);
  downloads.save();
});

on('playing', (_e, playing) => {
  // keep up to speed in the background only while something is playing
  win.webContents.setBackgroundThrottling(!playing);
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
on('watch-cursor', (_e, active) => {
  clearInterval(cursorTimer);
  cursorTimer = null;
  if (!active) return;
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

on('set-fullscreen', (_e, full) => win.setFullScreen(!!full));
answer('is-fullscreen', () => win.isFullScreen());

answer('cache-stats', () => streamCache.stats());
on('cache-clear', () => streamCache.clearAll());

const update = require('./update.cjs');
answer('update-check', () => update.check(app.getVersion()));
on('update-download', () => update.link() && shell.openExternal(update.link()));

const uninstall = require('./uninstall.cjs');
answer('uninstall-info', () => uninstall.info());
answer('uninstall', () => {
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

// The page may go fullscreen and use installed fonts (subtitles). Nothing else is needed.
const PERMISSIONS = ['fullscreen', 'local-fonts'];

app.whenReady().then(async () => {
  if (!app.hasSingleInstanceLock()) return;
  session.defaultSession.setPermissionRequestHandler((_wc, name, done) => done(PERMISSIONS.includes(name)));
  session.defaultSession.setPermissionCheckHandler((_wc, name) => PERMISSIONS.includes(name));
  await vault.open();
  downloads = new Downloads({
    store: path.join(app.getPath('userData'), 'downloads.json'),
    folder: downloadFolder,
    changed: (list) => win && !win.isDestroyed() && win.webContents.send('dl-changed', list),
  });
  protocol.handle('manubrium-stream', (req) => (new URL(req.url).hostname === 'offline' ? downloads.serve(req) : streamCache.handle(req)));
  createWindow();
});
app.on('window-all-closed', () => app.quit());
// macOS: clicking the Dock icon with no window open brings one back
app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
});
