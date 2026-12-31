const { app, BrowserWindow, ipcMain, dialog, Menu, nativeTheme } = require('electron');
const path = require('path'), fs = require('fs'), crypto = require('crypto');

const AUDIO = /\.(mp3|flac|wav|ogg|oga|m4a|aac|opus|weba)$/i;
const COVER = /^(cover|folder|front|album|art)\.(jpe?g|png|webp)$/i;
let win;
require('./share-server').register(ipcMain, app);
app.commandLine.appendSwitch('enable-features', 'HardwareMediaKeyHandling,MediaSessionService');

const data = f => path.join(app.getPath('userData'), f);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(data(f), 'utf8')) } catch { return d } };
const writeJson = (f, v) => fs.writeFileSync(data(f), JSON.stringify(v));

const settings = () => readJson('settings.json', {});
const saveSettings = patch => writeJson('settings.json', { ...settings(), ...patch });
// must be decided before the app is ready, so changing it needs a restart
const hwActive = settings().hwAccel !== false;
if (!hwActive) { app.disableHardwareAcceleration(); app.commandLine.appendSwitch('disable-gpu'); }

// d: 1 = bigger, -1 = smaller, 0 = reset, undefined = just read
function zoom(d) {
  let z = settings().zoom || 1;
  if (d === undefined) return z;
  z = d === 0 ? 1 : Math.min(1.8, Math.max(0.6, Math.round((z + d * 0.1) * 10) / 10));
  saveSettings({ zoom: z });
  win.webContents.setZoomFactor(z);
  win.webContents.send('zoomed', z);
  return z;
}
const ZOOM_KEYS = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0, Numpad0: 0 };

ipcMain.handle('getSettings', () => ({ hwAccel: settings().hwAccel !== false, hwActive }));
ipcMain.handle('setHwAccel', (_e, on) => saveSettings({ hwAccel: !!on }));
ipcMain.handle('zoom', (_e, d) => zoom(d));
ipcMain.handle('relaunch', () => {
  // AppImage and Windows portable builds run from a temp folder, so restart the original file
  const execPath = process.env.APPIMAGE || process.env.PORTABLE_EXECUTABLE_FILE;
  app.relaunch(execPath ? { execPath, args: process.argv.slice(1) } : undefined);
  app.quit();
});

async function walk(dir, rel, out) {
  let ents;
  try { ents = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return }
  for (const e of ents) {
    if (e.name.startsWith('.')) continue;
    if (e.isDirectory()) await walk(path.join(dir, e.name), rel.concat(e.name), out);
    else if (AUDIO.test(e.name) || COVER.test(e.name) || /\.lrc$/i.test(e.name)) out.push(rel.concat(e.name).join('/'));
  }
}

ipcMain.handle('pick', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('scan', async (_e, root) => { const out = []; await walk(root, [], out); return out });
ipcMain.handle('size', (_e, p) => AUDIO.test(p) ? fs.statSync(p).size : 0);
ipcMain.handle('read', async (_e, p, a, b) => {
  if (!AUDIO.test(p)) return new ArrayBuffer(0);
  const fh = await fs.promises.open(p, 'r');
  try { const buf = Buffer.alloc(Math.max(0, b - a)); const { bytesRead } = await fh.read(buf, 0, buf.length, a); return buf.buffer.slice(buf.byteOffset, buf.byteOffset + bytesRead) }
  finally { await fh.close() }
});
ipcMain.handle('readText', async (_e, p) => /\.lrc$/i.test(p) ? (await fs.promises.readFile(p, 'utf8')).slice(0, 1 << 20) : '');
ipcMain.handle('sources', () => readJson('sources.json', []).filter(p => fs.existsSync(p)));
ipcMain.handle('setSources', (_e, list) => writeJson('sources.json', list));
ipcMain.handle('recents', () => readJson('recents.json', []).filter(r => fs.existsSync(r.path)).slice(0, 8));
ipcMain.handle('addRecent', (_e, name, p) => {
  const list = readJson('recents.json', []).filter(r => r.path !== p);
  list.unshift({ name, path: p, at: Date.now() });
  writeJson('recents.json', list.slice(0, 20));
});
ipcMain.handle('saveCover', (_e, key, buf, fname) => {
  const dir = data('covers'); fs.mkdirSync(dir, { recursive: true });
  let ext = path.extname(fname || '').toLowerCase(); if (!/^\.(jpe?g|png|webp)$/.test(ext)) ext = '.jpg';
  const file = path.join(dir, crypto.createHash('sha1').update(key).digest('hex') + ext);
  fs.writeFileSync(file, Buffer.from(buf));
  const idx = readJson('covers.json', {}); idx[key] = file; writeJson('covers.json', idx);
  return file;
});
ipcMain.handle('covers', () => {
  const idx = readJson('covers.json', {});
  return Object.fromEntries(Object.entries(idx).filter(([, f]) => fs.existsSync(f)));
});

function createWindow() {
  win = new BrowserWindow({
    width: 1180, height: 780, minWidth: 760, minHeight: 520, title: 'Simple', autoHideMenuBar: true,
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#14140f' : '#f5f2ea',
    icon: path.join(__dirname, 'build', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', e => e.preventDefault());
  // e.code is the physical key, so this also works with a Persian keyboard layout
  win.webContents.on('before-input-event', (e, input) => {
    if (input.type !== 'keyDown' || !(input.control || input.meta) || input.alt || !(input.code in ZOOM_KEYS)) return;
    e.preventDefault();
    zoom(ZOOM_KEYS[input.code]);
  });
  win.webContents.on('did-finish-load', () => win.webContents.setZoomFactor(zoom()));
  win.loadFile(path.join(__dirname, 'src', 'index.html'));
}

Menu.setApplicationMenu(null);
app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
