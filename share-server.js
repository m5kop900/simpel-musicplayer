// LAN / Tailscale sharing: host server and downloads. Same protocol as Plainsong (Android).
const http = require('http'), fs = require('fs'), path = require('path'), os = require('os'), crypto = require('crypto');

const PORT = 47800;
const AUDIO = /\.(mp3|flac|wav|ogg|oga|m4a|aac|opus|weba)$/i;
const MIME = { mp3: 'audio/mpeg', flac: 'audio/flac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', m4a: 'audio/mp4', aac: 'audio/aac', weba: 'audio/webm' };
const ORIGINS = ['null', 'file://', 'tauri://localhost', 'http://tauri.localhost', 'https://tauri.localhost'];
const hash = s => crypto.createHash('sha256').update(s).digest();

function createServer({ tracks, playlists = [], password = '', name = os.hostname() }) {
  const files = tracks.filter(t => AUDIO.test(t.path));
  const library = JSON.stringify({ tracks: files.map((t, i) => ({ id: String(i), title: t.title, artist: t.artist || '', album: t.album || '', folder: t.folder || '', duration: t.duration || 0, ext: path.extname(t.path).slice(1).toLowerCase() })),
    playlists: playlists.map(p => ({ name: p.name, ids: p.paths.map(x => files.findIndex(t => t.path === x)).filter(i => i >= 0).map(String) })) });
  return http.createServer((req, res) => {
    let url;
    try { url = new URL(req.url, 'http://x') } catch { res.writeHead(400); return res.end() }
    if (ORIGINS.includes(req.headers.origin)) res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    const json = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Content-Length': Buffer.byteLength(body) }); res.end(body) };
    if (req.method !== 'GET') return json(405, '{}');
    if (url.pathname === '/api/info') return json(200, JSON.stringify({ app: 'plainsong', v: 1, name, auth: !!password }));
    if (password && !crypto.timingSafeEqual(hash(url.searchParams.get('key') || ''), hash(password))) return setTimeout(() => json(401, '{}'), 500);
    if (url.pathname === '/api/library') return json(200, library);
    const m = /^\/api\/track\/(\d+)$/.exec(url.pathname), t = m && files[+m[1]];
    let size;
    try { size = t && fs.statSync(t.path).size } catch {}
    if (size === undefined || size === null) return json(404, '{}');
    let from = 0, to = size - 1;
    const r = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
    if (r && (r[1] || r[2])) {
      if (r[1]) { from = +r[1]; if (r[2]) to = Math.min(to, +r[2]) } else from = Math.max(0, size - +r[2]);
      if (from > to) { res.writeHead(416, { 'Content-Range': `bytes */${size}`, 'Content-Length': 0 }); return res.end() }
      res.statusCode = 206; res.setHeader('Content-Range', `bytes ${from}-${to}/${size}`);
    }
    res.setHeader('Accept-Ranges', 'bytes'); res.setHeader('Content-Length', to - from + 1);
    res.setHeader('Content-Type', MIME[path.extname(t.path).slice(1).toLowerCase()]);
    if (!size) return res.end();
    const stream = fs.createReadStream(t.path, { start: from, end: to });
    stream.on('error', () => res.destroy()); res.on('close', () => stream.destroy()); stream.pipe(res);
  });
}

// saves into dir without overwriting; only audio names are accepted
function download(url, name, dir) {
  const clean = path.basename(name.replace(/[\\/:*?"<>|\x00-\x1f]/g, '_'));
  if (!AUDIO.test(clean) || !url.startsWith('http://')) return Promise.reject(new Error('Not an audio download'));
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, clean);
  if (fs.existsSync(file)) return Promise.resolve(file); // saved earlier
  return new Promise((resolve, reject) => {
    const fail = e => fs.rm(file + '.part', { force: true }, () => reject(e));
    http.get(url, res => {
      if (res.statusCode !== 200) { res.resume(); return fail(new Error('Host answered ' + res.statusCode)) }
      require('stream').pipeline(res, fs.createWriteStream(file + '.part'), e => { if (e) return fail(e); fs.renameSync(file + '.part', file); resolve(file) });
    }).on('error', fail);
  });
}

function register(ipcMain, app) {
  let server = null;
  const urls = () => Object.values(os.networkInterfaces()).flat().filter(a => a.family === 'IPv4' && !a.internal).map(a => `${a.address}:${PORT}`);
  const status = () => server ? { urls: urls() } : null;
  const stop = () => { if (server) { server.closeAllConnections(); server.close(); server = null } };
  ipcMain.handle('shareStart', (_e, cfg) => new Promise((resolve, reject) => {
    stop();
    const s = createServer(cfg);
    s.once('error', reject);
    s.listen(PORT, '0.0.0.0', () => { server = s; resolve(status()) });
  }));
  ipcMain.handle('shareStop', stop);
  ipcMain.handle('saveSettings', (_e, name, text) => saveSettings(app.getPath('downloads'), name, text));
  ipcMain.handle('shareStatus', status);
  ipcMain.handle('shareDownload', (_e, url, name) => download(url, name, path.join(app.getPath('music'), 'Simple')));
}
// into Downloads, without overwriting an earlier export
function saveSettings(dir, name, text) {
  const clean = path.basename(name);
  if (!/^simple-settings-[\d-]+\.json$/.test(clean)) throw new Error('Bad file name');
  fs.mkdirSync(dir, { recursive: true });
  let file = path.join(dir, clean), n = 2;
  while (fs.existsSync(file)) file = path.join(dir, clean.replace('.json', ` (${n++}).json`));
  fs.writeFileSync(file, text);
  return file;
}
module.exports = { createServer, download, register, saveSettings };
