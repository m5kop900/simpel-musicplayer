/* ============ 5. EVENTS ============ */
const open = async () => setLib(await Host.pick());
const clearQ = () => {q = ''; $('#q').value = ''};
function askForAlbumName(initial){
  const dialog = $('#renameDialog'), form = $('#renameForm'), input = $('#renameInput'), cancel = $('#renameCancel');
  input.value = initial;
  return new Promise(resolve => {
    let result = null;
    const finish = value => {result = value; if (dialog.open) dialog.close()};
    const submit = e => {e.preventDefault(); finish(input.value)};
    const cancelClick = () => finish(null);
    const cancelKey = e => {e.preventDefault(); finish(null)};
    const closed = () => {
      form.removeEventListener('submit', submit); cancel.removeEventListener('click', cancelClick);
      extra.forEach(([b, f]) => b?.removeEventListener('click', f));
      dialog.removeEventListener('cancel', cancelKey); resolve(result);
    };
    form.addEventListener('submit', submit); cancel.addEventListener('click', cancelClick);
    dialog.addEventListener('cancel', cancelKey); dialog.addEventListener('close', closed, {once: true});
    dialog.showModal(); input.focus(); input.select();
  });
}
$('#open').onclick = open;
function askQueueAction(t){
  const dialog = $('#queueDialog'), trackEl = $('#queueDialogTrack');
  const cancel = $('#qdCancel'), add = $('#qdAdd'), next = $('#qdNext');
  trackEl.textContent = t ? t.name : '';
  return new Promise(resolve => {
    let result = null;
    const finish = value => {result = value; if (dialog.open) dialog.close()};
    const doCancel = () => finish(null);
    const doAdd = () => finish('add');
    const doNext = () => finish('next');
    const cancelKey = e => {e.preventDefault(); finish(null)};
    const closed = () => {
      cancel.removeEventListener('click', doCancel); add.removeEventListener('click', doAdd); next.removeEventListener('click', doNext);
      dialog.removeEventListener('cancel', cancelKey); resolve(result);
    };
    const extra = [['#qdList', 'list'], ['#qdUnlist', 'unlist']].map(([id, value]) => [$(id), () => finish(value)]);
    if (extra[1][0]) extra[1][0].hidden = view.kind !== 'playlist';
    extra.forEach(([b, f]) => b?.addEventListener('click', f));
    cancel.addEventListener('click', doCancel); add.addEventListener('click', doAdd); next.addEventListener('click', doNext);
    dialog.addEventListener('cancel', cancelKey);
    dialog.addEventListener('close', closed, {once: true});
    dialog.showModal(); next.focus();
  });
}
let hist = [{kind: 'home'}], hi = 0;
function syncNav(){$('#back').disabled = hi <= 0; $('#fwd').disabled = hi >= hist.length - 1}
const vkey = o => o.kind + '|' + (o.path || '');
function nav(v){
  if (vkey(hist[hi]) !== vkey(v)){hist[hi].q = q; hist = hist.slice(0, hi + 1); hist.push(v); hi++}
  else hist[hi].q = '';
  view = hist[hi]; clearQ(); syncNav(); render();
}
function stepHist(d){
  const i = hi + d; if (i < 0 || i >= hist.length) return;
  hist[hi].q = q; hi = i; view = hist[i]; q = hist[i].q || ''; $('#q').value = q; syncNav(); render();
}
$('#home').onclick = () => nav({kind: 'home'});
$('#queueBtn').onclick = () => nav({kind: 'queue'});
$('#lyrBtn').onclick = () => view.kind === 'lyrics' && !q && hi > 0 ? stepHist(-1) : nav({kind: 'lyrics'});
$('#back').onclick = () => stepHist(-1);
$('#fwd').onclick = () => stepHist(1);
addEventListener('mouseup', e => {if (e.button === 3 || e.button === 4){e.preventDefault(); stepHist(e.button === 3 ? -1 : 1)}});
addEventListener('keydown', e => {
  const k = e.key.toLowerCase();
  if ((e.ctrlKey || e.metaKey) && !e.shiftKey && (k === 's' || k === 'r')){e.preventDefault(); $(k === 's' ? '#shuf' : '#rep').click()}
  else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')){e.preventDefault(); stepHist(e.key === 'ArrowLeft' ? -1 : 1)}
});
function session(t, m = {}){
  if (!('mediaSession' in navigator)) return;
  navigator.mediaSession.metadata = new MediaMetadata({title: m.title || t.name, artist: m.artist || '', album: m.album || album(t.dir), artwork: m.pic ? [{src: m.pic, sizes: '512x512'}] : []});
}
if ('mediaSession' in navigator){
  const h = (a, f) => {try{navigator.mediaSession.setActionHandler(a, f)}catch(e){}};
  h('play', () => startPlayback()); h('pause', () => au.pause());
  h('previoustrack', () => $('#prev').click()); h('nexttrack', () => step(1));
  h('seekto', d => {au.currentTime = d.seekTime});
}
syncNav();

/* rescan folders: picks up files added while the app is open */
let scanning = false, lastScan = Date.now();
async function rescan(manual){
  if (scanning || !sources.length) return false;
  scanning = true; $('#refBtn').classList.add('spin'); let changed = false;
  try{
    const next = [];
    for (const s of sources){
      let l = null;
      try{l = s.handle ? await fromHandle(s.handle) : (s.path && Host.reload ? await Host.reload(s) : null)}catch(e){}
      if (!l || !l.all.length){next.push(s); continue}
      place(l, s.name); l.key = s.key;
      const old = new Map(s.all.map(t => [t.path, t]));
      if (l.all.length === s.all.length && l.all.every(t => old.has(t.path)) && (l.lrcs || []).sort().join('|') === (s.lrcs || []).sort().join('|')){next.push(s); continue}
      l.all.forEach(t => {const o = old.get(t.path); if (o){t.meta = o.meta; t.info = o.info; t.thumb = o.thumb; t.dur = o.dur}});
      changed = true; next.push(l);
    }
    if (changed){
      sources = next;
      const by = new Map(next.flatMap(s => s.all).map(t => [t.path, t]));
      if (typeof queueResyncLibrary === 'function') queueResyncLibrary(by);
      else cur = cur && (by.get(cur.path) || cur);
      afterSources(); const m = $('#main'), st = m.scrollTop; render(); m.scrollTop = st;
    }
  } finally {
    if (manual) await new Promise(r => setTimeout(r, 600));
    scanning = false; $('#refBtn').classList.remove('spin');
  }
  return changed;
}
$('#refBtn').onclick = () => {lastScan = Date.now(); rescan(true)};
const autoScan = () => {if (document.visibilityState === 'visible' && Date.now() - lastScan > 3000){lastScan = Date.now(); rescan()}};
addEventListener('focus', autoScan); document.addEventListener('visibilitychange', autoScan);
$('#q').oninput = e => {q = e.target.value.trim(); render()};
$('#mute').onclick = () => {au.muted = !au.muted; syncVol()};
$('#coverIn').onchange = async e => {
  const f = e.target.files[0]; e.target.value = ''; if (!f || !lib) return;
  const k = akey(lib.nodes[view.path] || lib.root);
  await Host.saveCover(k, f); covers[k] = URL.createObjectURL(f); paintCovers();
};
document.addEventListener('click', async e => {
  const at = s => e.target.closest(s);
  const act = at('[data-act]'), currentFav = at('[data-current-fav]'), fav = at('[data-fav]'), go = at('[data-go]'), row = at('.row[data-i]'), rf = at('[data-rf]'), qmenu = at('[data-qmenu]');
  if (currentFav){toggleFavorite(cur); return}
  if (act){
    const a = act.dataset.act, n = lib && (lib.nodes[view.path] || lib.root);
    if (a === 'open') return open();
    if (a === 'showall'){const c = $('.cards'); c.classList.toggle('all'); act.textContent = c.classList.contains('all') ? 'Show less' : 'Show all'; return}
    if (a === 'rm'){sources.splice(+act.dataset.s, 1); afterSources(); if (typeof queueResyncLibrary === 'function' && lib) queueResyncLibrary(new Map(lib.all.map(t => [t.path, t]))); return render()}
    if (a === 'theme'){localStorage.setItem('simple.theme', act.dataset.v); const t = act.dataset.v, r = document.documentElement; t === 'system' ? delete r.dataset.theme : r.dataset.theme = t; return render()}
    if (a === 'zoom') return window.native.zoom(+act.dataset.v);
    if (a === 'hw'){await window.native.setHwAccel(act.dataset.v === '1'); return render()}
    if (a === 'relaunch') return window.native.relaunch();
    if (a === 'cover') return $('#coverIn').click();
    if (a === 'shuf') return startShuffle(n.tracks);
    if (a === 'shufall') return startShuffle(deep(n));
    if (a === 'qadd'){queueAdd(n.tracks, 'end'); return}
    if (a === 'qnext'){queueAdd(n.tracks, 'next'); return}
    if (a === 'rename'){
      const v = await askForAlbumName(album(n)); if (v === null) return;
      const s = v.trim(); if (s && s !== n.name) names[akey(n)] = s; else delete names[akey(n)];
      put('simple.names', names); syncNowArtist(); return render();
    }
  }
  if (fav){
    toggleFavorite(shown[fav.dataset.fav]);
    return !q && view.kind === 'fav' ? render() : undefined;
  }
  if (qmenu){
    const t = shown[+qmenu.dataset.qmenu];
    if (!t) return;
    askQueueAction(t).then(action => {
      if (action === 'next') queueAdd([t], 'next');
      else if (action === 'add') queueAdd([t], 'end');
      else if (action === 'list') addToPlaylist([t]);
      else if (action === 'unlist'){
        const p = playlists.find(x => x.name === view.path);
        if (p){p.paths = p.paths.filter(x => x !== t.path); savePlaylists(); render()}
      }
    });
    return;
  }
  if (at('[data-settings]')) return nav({kind: 'settings'});
  if (at('[data-fav-view]')) return nav({kind: 'fav'});
  if (go) return nav({kind: 'folder', path: go.dataset.go});
  if (rf) return setLib(await Host.openRecent(recentFolders[rf.dataset.rf]));
  const ly = at('.lyr.sync p'); if (ly && lyr){au.currentTime = lyr.lines[+ly.dataset.i].t / 1000; return}
  if (row){
    const t = shown[row.dataset.i];
    if (t === cur){if (au.paused) startPlayback(); else au.pause(); return}
    return play(t, [...shown]);
  }
});
