/* ============ 2. STATE ============ */
const $ = s => document.querySelector(s);
const esc = s => s.replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
const HEART = '<svg viewBox="0 0 24 24"><path d="M12 20s-7-4.4-7-10a4 4 0 017-2.6A4 4 0 0119 10c0 5.6-7 10-7 10z"/></svg>';
const VW = 'M16 9a4 4 0 010 6M18.5 6.5a8 8 0 010 11';
const store = (k, d) => JSON.parse(localStorage.getItem(k) || d), put = (k, v) => localStorage.setItem(k, JSON.stringify(v));
let names = store('simple.names', '{}'), favs = new Set(store('simple.favs', '[]')), covers = {};
const tkey = t => t.path, akey = n => n.path.includes('/') ? n.path : n.path + '/', album = n => names[akey(n)] || n.name;
const fmt = s => isFinite(s) ? Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0') : '–:––';
let base = [], shuf = false, rep = 0, cardOn = localStorage.getItem('simple.card') === '1', lib = null, view = {kind: 'home'}, q = '', folderQ = '', folderQPath = null, folderSort = localStorage.getItem('simple.folderSort') || 'recent', shown = [], queue = [], queuePos = -1, cur = null, curUrl = null, recentFolders = [], sources = [];
let firstSeen = store('simple.firstSeen', '{}');
const played = () => JSON.parse(localStorage.getItem('sada.played') || '[]'), pk = p => p.lib ? p.lib + '/' + p.path : p.path;

function place(l, nm){
  const walk = n => {n.path = n === l.root ? nm : nm + '/' + n.path; n.dirs.forEach(walk)}; walk(l.root); l.root.name = nm;
  l.nodes = {}; (function idx(n){l.nodes[n.path] = n; n.dirs.forEach(idx)})(l.root);
  l.all.forEach(t => t.path = nm + '/' + t.path); l.name = nm;
}
function addSrc(l){
  l.key = l.path || l.name; sources = sources.filter(x => x.key !== l.key);
  let nm = l.name, k = 2; while (sources.some(x => x.name === nm)) nm = `${l.name} (${k++})`;
  place(l, nm); sources.push(l);
}
function rebuild(){
  if (!sources.length){lib = null; return}
  const root = {name: 'Library', path: '', dirs: sources.map(s => s.root), tracks: [], count: 0};
  lib = {name: 'Library', root, nodes: Object.assign({'': root}, ...sources.map(s => s.nodes)), all: sources.flatMap(s => s.all)};
  finish(root);
}
const afterSources = () => {rebuild(); Host.persistSources && Host.persistSources(sources.map(s => s.path).filter(Boolean))};
async function setLib(l){
  if (!l) return;
  if (!l.all.length){alert('No audio files found in that folder.'); return}
  Host.saveRecent(l).then(refreshRecents).catch(() => {});
  addSrc(l); afterSources();
  if (typeof queueResyncLibrary === 'function' && lib) queueResyncLibrary(new Map(lib.all.map(t => [t.path, t])));
  nav({kind: 'folder', path: l.name});
}
async function refreshRecents(){recentFolders = await Host.recents(); if (view.kind === 'home') render()}
