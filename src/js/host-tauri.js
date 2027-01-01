/* ============ 1a2. TAURI BRIDGE ============
   Defines the same window.native API that preload.js exposes in Electron, backed by Tauri
   commands, so host-electron.js and settings.js run unchanged. Skipped in Electron/browser. */
(() => {
  const T = window.__TAURI__;
  if (!T || window.native) return;
  const { invoke, convertFileSrc } = T.core;
  const ZOOM_KEYS = { Equal: 1, NumpadAdd: 1, Minus: -1, NumpadSubtract: -1, Digit0: 0, Numpad0: 0 };
  const N = {
    toUrl: p => convertFileSrc(p),
    pickFolder: () => invoke('pick_folder'),
    readText: p => invoke('read_text', { p }),
    sources: () => invoke('sources'),
    setSources: list => invoke('set_sources', { list }),
    size: p => invoke('size', { p }),
    read: (p, a, b) => invoke('read', { p, a, b }),
    scan: root => invoke('scan', { root }),
    recents: () => invoke('recents'),
    addRecent: (name, p) => invoke('add_recent', { name, p }),
    saveCover: async (key, buf, name) => invoke('save_cover', { key, fname: name || '', data: Array.from(new Uint8Array(buf)) }),
    allCovers: () => invoke('covers'),
    getSettings: () => invoke('get_settings'),
    setHwAccel: on => invoke('set_hw_accel', { on: !!on }),
    zoom: d => invoke('zoom', { d }),
    onZoom: cb => T.event.listen('zoomed', e => cb(e.payload)),
    shareStart: cfg => invoke('share_start', { cfg }),
    shareStop: () => invoke('share_stop'),
    shareStatus: () => invoke('share_status'),
    shareDownload: (url, name) => invoke('share_download', { url, name }),
    saveSettings: (name, text) => invoke('save_settings', { name, text }),
    relaunch: () => invoke('relaunch')
  };
  window.native = N;
  // Tauri's asset protocol is cross-origin from the webview; CORS mode is required
  // before MediaElementAudioSourceNode (the equalizer graph) can read the audio.
  const au = document.getElementById('au');
  if (au) au.crossOrigin = 'anonymous';
  // e.code is the physical key, so this also works with a Persian keyboard layout
  addEventListener('keydown', e => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey || !(e.code in ZOOM_KEYS)) return;
    e.preventDefault();
    N.zoom(ZOOM_KEYS[e.code]);
  });
})();
