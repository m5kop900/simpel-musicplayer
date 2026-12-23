/* ============ 4e. QUEUE, SHUFFLE, REPEAT ============ */
/* The queue is an ordered list of entries (not just tracks) so intentional
   duplicates get their own identity and the active entry is never ambiguous.
   Every entry keeps a metadata snapshot so unavailable files can still be
   shown and removed safely after a restart or rescan. */
const QUEUE_KEY = 'simple.queue.v1';
const deep = n => n.tracks.concat(...n.dirs.map(deep));
let queueIdSeq = 0, queueEntriesCache = null, queueSavedTime = 0, queueHydrateRun = 0, queueObserver = null, queueSuppressPersist = false;

const shuffled = (list, first) => {const a = list.filter(x => x !== first); for (let i = a.length - 1; i > 0; i--){const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]} return first ? [first, ...a] : a};
const newQueueId = () => `q${Date.now().toString(36)}-${(++queueIdSeq).toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
const invalidateQueueSnapshot = () => {queueEntriesCache = null};

function trackArtist(t){
  if (!t || !t.info) return '';
  return t.info.artist || t.info.albumartist || '';
}
function makeQueueEntry(track, data = {}){
  const name = data.name || (track && track.name) || (data.path || '').split('/').pop() || 'Unknown track';
  const duration = data.duration != null ? data.duration : (track && track.dur != null ? track.dur : null);
  return {
    id: data.id || newQueueId(),
    path: data.path || (track && track.path) || '',
    track: track || null,
    name,
    artist: data.artist || trackArtist(track),
    album: data.album || (track && track.dir ? album(track.dir) : ''),
    duration: Number.isFinite(duration) ? duration : null,
    unavailable: !track || data.unavailable === true
  };
}
function refreshEntrySnapshot(entry){
  const t = entry.track;
  if (!t) return;
  entry.name = t.name || entry.name;
  if (t.info){entry.artist = t.info.artist || t.info.albumartist || entry.artist; entry.album = t.info.album || entry.album}
  if (Number.isFinite(t.dur)) entry.duration = t.dur;
  invalidateQueueSnapshot();
}
function queueCurrentEntry(){return queuePos >= 0 ? queue[queuePos] || null : null}

function setQueue(list, first){
  const tracks = Array.isArray(list) ? list.filter(Boolean) : [];
  const entries = tracks.map(t => t && t.id && 'unavailable' in t ? t : makeQueueEntry(t));
  base = entries.slice();
  let pos = -1;
  if (first) pos = entries.findIndex(e => e.track === first || e.path === first.path);
  if (shuf && entries.length){
    if (pos >= 0){
      const active = entries[pos];
      queue = [active, ...shuffled(entries.filter((_, i) => i !== pos))];
      queuePos = 0;
    } else {
      queue = shuffled(entries);
      queuePos = -1;
    }
  } else {
    queue = entries.slice();
    queuePos = pos;
  }
  invalidateQueueSnapshot(); persistQueue();
  refreshQueueUI(); updateQueuePlaybackUI();
  return queuePos;
}

function queueSetActiveIndex(i){
  queuePos = i >= 0 && i < queue.length ? i : -1;
  persistQueue(); updateQueuePlaybackUI();
}

function queueAdd(tracks, opts = {}){
  if (typeof opts === 'string') opts = {position: opts};
  const list = (Array.isArray(tracks) ? tracks : [tracks]).filter(Boolean);
  if (!list.length) return [];
  const existing = opts.dedupe === true ? new Set(queue.map(e => e.path)) : null;
  const entries = [];
  for (const item of list){
    const entry = item && item.id && 'unavailable' in item && 'track' in item ? item : makeQueueEntry(item);
    if (existing){
      if (existing.has(entry.path)) continue;
      existing.add(entry.path);
    }
    entries.push(entry);
  }
  if (!entries.length) return [];
  if (!queue.length){
    queue = entries.slice();
    base = entries.slice();
    queuePos = -1;
  } else if (opts.position === 'next'){
    const at = queuePos >= 0 ? queuePos + 1 : 0;
    queue.splice(at, 0, ...entries);
    const active = queue[queuePos] || null;
    let baseAt = base.length;
    if (active){const bi = base.indexOf(active); if (bi >= 0) baseAt = bi + 1}
    else baseAt = 0;
    base.splice(baseAt, 0, ...entries);
  } else {
    queue.push(...entries);
    base.push(...entries);
  }
  invalidateQueueSnapshot(); persistQueue(); syncQueueBadge(); refreshQueueUI();
  return entries;
}

function queueRemove(id){
  const i = queue.findIndex(e => e.id === id);
  if (i < 0) return null;
  const entry = queue[i], wasActive = i === queuePos;
  queue.splice(i, 1);
  base = base.filter(e => e.id !== id);
  const nextEntry = wasActive && i < queue.length ? queue[i] : null;
  if (wasActive){
    queuePos = nextEntry ? i : -1;
  } else if (i < queuePos){
    queuePos--;
  }
  invalidateQueueSnapshot(); persistQueue(); syncQueueBadge(); refreshQueueUI();
  return {entry, wasActive, nextEntry};
}

function queueRemoveEntry(id){
  const res = queueRemove(id);
  if (!res) return null;
  if (res.wasActive){
    if (res.nextEntry && res.nextEntry.track) playEntry(res.nextEntry);
    else if (res.nextEntry){
      // Skip unavailable entries that may follow the removed current track.
      const played = playQueueFrom(queuePos, 1);
      if (!played) stopPlayback();
    } else stopPlayback();
  }
  refreshQueueUI();
  return res;
}

function queueClear(){
  queue = []; base = []; queuePos = -1;
  invalidateQueueSnapshot(); queueSavedTime = 0;
  stopPlayback();
  persistQueue(); syncQueueBadge(); refreshQueueUI();
}

function queueMove(fromIndex, toIndex){
  if (!Number.isInteger(fromIndex) || !Number.isInteger(toIndex)) return false;
  if (fromIndex < 0 || fromIndex >= queue.length) return false;
  toIndex = Math.max(0, Math.min(queue.length - 1, toIndex));
  if (fromIndex === toIndex) return false;
  const active = queue[queuePos] || null;
  const [entry] = queue.splice(fromIndex, 1);
  queue.splice(toIndex, 0, entry);
  queuePos = active ? queue.indexOf(active) : -1;
  base = queue.slice();
  invalidateQueueSnapshot(); persistQueue(); refreshQueueUI();
  return true;
}

function playQueueFrom(index, direction = 1){
  if (!queue.length) return false;
  const stepDir = direction < 0 ? -1 : 1;
  for (let i = index; i >= 0 && i < queue.length; i += stepDir){
    const entry = queue[i];
    if (entry.track){playEntry(entry); return true}
  }
  return false;
}

function queueToggleShuffle(){
  shuf = !shuf;
  const active = queue[queuePos] || null;
  if (shuf){
    const rest = queue.filter(e => e !== active);
    const mixed = shuffled(rest);
    queue = active ? [active, ...mixed] : mixed;
    queuePos = active ? 0 : -1;
  } else {
    const ids = new Set(queue.map(e => e.id));
    const ordered = base.filter(e => ids.has(e.id));
    const included = new Set(ordered);
    for (const e of queue) if (!included.has(e)) ordered.push(e);
    queue = ordered;
    queuePos = active ? queue.indexOf(active) : -1;
  }
  invalidateQueueSnapshot(); persistQueue(); refreshQueueUI();
  return shuf;
}

function queueNextPlayableIndex(){
  let start = queuePos >= 0 ? queuePos + 1 : 0;
  if (queuePos >= 0 && !cur && queue[queuePos] && queue[queuePos].track) start = queuePos;
  for (let i = start; i < queue.length; i++) if (queue[i].track) return i;
  return -1;
}

/* ---- persistence (localStorage, synchronous and validated on read) ---- */
function serializedQueueEntries(){
  if (queueEntriesCache != null) return queueEntriesCache;
  const rows = queue.map(e => ({
    id: e.id,
    path: e.path,
    name: e.name,
    artist: e.artist || trackArtist(e.track),
    album: e.album || (e.track && e.track.dir ? album(e.track.dir) : ''),
    duration: e.duration != null ? e.duration : (e.track && e.track.dur != null ? e.track.dur : null)
  }));
  queueEntriesCache = JSON.stringify(rows);
  return queueEntriesCache;
}

function persistQueue(){
  if (queueSuppressPersist) return;
  try{
    let time = queueSavedTime;
    let playing = false;
    if (typeof pendingSeekTime === 'number' && pendingSeekTime > 0) time = pendingSeekTime;
    else if (typeof au !== 'undefined' && au && cur && Number.isFinite(au.currentTime) && !au.ended) time = au.currentTime;
    if (typeof au !== 'undefined' && au && cur && !au.paused && !au.ended) playing = true;
    const raw = `{"v":1,"entries":${serializedQueueEntries()},"pos":${queuePos},"time":${Number.isFinite(time) ? time : 0},"playing":${playing},"updatedAt":${Date.now()}}`;
    localStorage.setItem(QUEUE_KEY, raw);
  }catch(e){console.warn('Could not save queue', e)}
}

function readSavedQueue(){
  try{
    const raw = localStorage.getItem(QUEUE_KEY);
    if (!raw) return null;
    const data = JSON.parse(raw);
    if (!data || data.v !== 1 || !Array.isArray(data.entries)) return null;
    return data;
  }catch(e){
    console.warn('Could not read saved queue', e);
    return null;
  }
}

function queueRestore(){
  const data = readSavedQueue();
  if (!data) return null;
  const byPath = new Map((lib ? lib.all : []).map(t => [t.path, t]));
  const seenIds = new Set(), entries = [];
  for (const saved of data.entries){
    if (!saved || typeof saved.path !== 'string' || !saved.path) continue;
    const id = typeof saved.id === 'string' && saved.id && !seenIds.has(saved.id) ? saved.id : newQueueId();
    seenIds.add(id);
    const track = byPath.get(saved.path) || null;
    entries.push(makeQueueEntry(track, {
      id, path: saved.path,
      name: typeof saved.name === 'string' ? saved.name : undefined,
      artist: typeof saved.artist === 'string' ? saved.artist : '',
      album: typeof saved.album === 'string' ? saved.album : '',
      duration: Number.isFinite(saved.duration) ? saved.duration : null,
      unavailable: !track
    }));
  }
  queue = entries;
  base = entries.slice();
  queuePos = Number.isInteger(data.pos) && data.pos >= 0 && data.pos < queue.length ? data.pos : -1;
  queueSavedTime = Number.isFinite(data.time) && data.time > 0 ? data.time : 0;
  invalidateQueueSnapshot();
  const active = queueCurrentEntry();
  cur = active && active.track ? active.track : null;
  return {time: queueSavedTime, playing: !!data.playing, pos: queuePos};
}

function queueResyncLibrary(byPath){
  const seen = new Set();
  for (const e of [...queue, ...base]){
    if (seen.has(e)) continue;
    seen.add(e);
    const t = byPath.get(e.path) || null;
    if (t){
      e.track = t; e.unavailable = false;
      refreshEntrySnapshot(e);
    } else if (e.track){
      e.track = null; e.unavailable = true;
      invalidateQueueSnapshot();
    }
  }
  const active = queueCurrentEntry();
  if (cur && active && active.track) cur = active.track;
  persistQueue(); syncQueueBadge(); refreshQueueUI();
}

function syncQueueBadge(){
  const el = typeof document !== 'undefined' && document.getElementById ? document.getElementById('qCount') : null;
  if (!el) return;
  el.hidden = !queue.length;
  el.textContent = queue.length > 99 ? '99+' : String(queue.length);
}

/* ---- shuffle / repeat controls ---- */
function setQueueBadgeTitle(){
  const b = typeof document !== 'undefined' && document.getElementById ? document.getElementById('queueBtn') : null;
  if (b) b.title = queue.length ? `Queue (${queue.length})` : 'Queue';
}
function syncTg(){
  $('#shuf').classList.toggle('on', shuf); $('#rep').classList.toggle('on', rep > 0); $('#rep').dataset.m = rep;
  $('#shuf').title = shuf ? 'Shuffle: on' : 'Shuffle: off'; $('#rep').title = ['Repeat: off', 'Repeat: all', 'Repeat: one'][rep];
  $('#shuf').setAttribute('aria-pressed', String(shuf));
  $('#rep').setAttribute('aria-pressed', String(rep > 0));
}
$('#shuf').onclick = () => {queueToggleShuffle(); syncTg()};
$('#rep').onclick = () => {rep = (rep + 1) % 3; syncTg(); persistQueue(); updateQueuePlaybackUI()};
function startShuffle(list){if (!list.length) return; shuf = true; syncTg(); play(list[Math.random() * list.length | 0], list)}

/* ---- queue panel ---- */
function queueNextIndicatorIndex(){
  const next = queueNextPlayableIndex();
  if (next >= 0 || rep !== 1) return next;
  const active = queueCurrentEntry();
  const activeId = active && active.track && cur === active.track ? active.id : null;
  for (let i = 0; i < queue.length; i++){
    if (queue[i].track && queue[i].id !== activeId) return i;
  }
  return -1;
}

function queueViewState(){
  const active = queueCurrentEntry();
  const activeId = active && active.track && cur === active.track ? active.id : null;
  const nextIdx = queueNextIndicatorIndex();
  const nextEntry = nextIdx >= 0 ? queue[nextIdx] : null;
  const audio = typeof au !== 'undefined' && au ? au : null;
  const ended = !!activeId && !!(audio && audio.ended);
  const paused = !!activeId && !!(audio && (audio.paused || audio.ended));
  return {active, activeId, nextId: nextEntry ? nextEntry.id : null, nextIdx, paused, ended};
}

function queueMetaText(){
  const nextIdx = queueNextIndicatorIndex();
  const upNext = nextIdx >= 0 ? queue.filter((e, i) => i > queuePos && e.track).length : 0;
  return queue.length
    ? `${queue.length} track${queue.length === 1 ? '' : 's'}${queuePos >= 0 ? ` · ${upNext} up next` : ''}`
    : 'Nothing queued yet.';
}

function queueBadgesHtml(entry, active, next, paused = false, ended = false){
  let html = '';
  if (active) html += `<span class="q-badge now${paused || ended ? ' paused' : ''}">${ended ? 'Ended' : paused ? 'Paused' : 'Playing'}</span>`;
  if (next) html += '<span class="q-badge next">Next</span>';
  if (entry.unavailable) html += '<span class="q-badge unavail">Unavailable</span>';
  return html;
}

function queueRowHtml(e, i, activeId, nextId, paused = false, ended = false){
  const active = e.id === activeId, next = e.id === nextId;
  const title = e.name || 'Unknown track';
  const artist = e.artist || '';
  const initial = ((e.album || title || '?')[0] || '?').toUpperCase();
  const dur = e.unavailable ? '' : fmt(e.duration);
  const cls = ['q-row', active ? 'active' : '', active && paused && !ended ? 'paused' : '', active && ended ? 'ended' : '', next ? 'next' : '', e.unavailable ? 'unavailable' : ''].filter(Boolean).join(' ');
  return `<div class="${cls}" role="listitem" data-qid="${esc(e.id)}" data-qidx="${i}" ${active ? 'aria-current="true"' : ''}>
    <button class="q-drag" type="button" title="Drag to reorder (or press ↑ / ↓)" aria-label="Reorder ${esc(title)}. Press up or down arrow to move."><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/></svg></button>
    <div class="cov sm q-cov" data-qcov="${esc(e.id)}">${e.unavailable ? '!' : esc(initial)}</div>
    <div class="q-main">
      <div class="q-title-row"><i class="eq q-eq" aria-hidden="true"><b></b><b></b><b></b><b></b></i><span class="q-title" dir="auto" data-qtitle="${esc(e.id)}">${esc(title)}</span><span class="q-badges">${queueBadgesHtml(e, active, next, paused, ended)}</span><span class="q-elapsed" aria-hidden="true"></span></div>
      <span class="q-artist" dir="auto" data-qartist="${esc(e.id)}">${esc(artist)}</span>
    </div>
    <span class="q-dur" data-qd="${esc(e.id)}">${dur}</span>
    <button class="q-rm" type="button" data-qremove="${esc(e.id)}" title="Remove from queue" aria-label="Remove ${esc(title)} from queue"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    <div class="q-prog" aria-hidden="true"><i></i></div>
  </div>`;
}

function renderQueue(m){
  const state = queueViewState();
  m.innerHTML = `<div class="inner q-view">
    <div class="q-head">
      <div><h1>Queue</h1><p class="meta q-meta">${queueMetaText()}</p></div>
      <button class="btn sec sm" type="button" data-qclear ${queue.length ? '' : 'disabled'}>Clear queue</button>
    </div>
    ${queue.length ? `<div class="q-list" role="list" aria-label="Playback queue">${queue.map((e, i) => queueRowHtml(e, i, state.activeId, state.nextId, state.paused, state.ended)).join('')}</div>`
      : '<div class="q-empty"><p class="meta">Your playback queue is empty.</p><p class="meta hint">Use the queue button on a track to play next or add to queue, or add all tracks from a folder page.</p></div>'}
  </div>`;
  const main = $('#main');
  main.querySelector('[data-qclear]')?.addEventListener('click', () => {if (queue.length) queueClear()});
  const list = main.querySelector('.q-list');
  if (list){
    list.addEventListener('click', e => {
      const rm = e.target.closest('[data-qremove]');
      if (rm){e.stopPropagation(); queueRemoveEntry(rm.dataset.qremove); return}
      if (e.target.closest('.q-drag')) return;
      const row = e.target.closest('.q-row');
      if (!row) return;
      const entry = queue.find(x => x.id === row.dataset.qid);
      if (!entry || !entry.track) return;
      if (entry === queueCurrentEntry() && cur){
        if (au.paused) startPlayback(); else au.pause();
      } else playEntry(entry);
    });
    bindQueueDrag(list);
    hydrateQueueRows(list);
  }
  syncQueueBadge(); setQueueBadgeTitle();
  updateQueueProgressUI();
}

/* Live playback state: patch the visible queue rows without rebuilding them,
   so play/pause, track changes, repeat and progress stay in sync without
   disturbing scroll position, drag handles or hydrated artwork. */
function updateQueuePlaybackUI(){
  if (typeof document === 'undefined' || typeof view === 'undefined') return;
  if (q || view.kind !== 'queue' || !document.querySelector) return;
  const root = document.querySelector('.q-view');
  if (!root) return;
  const state = queueViewState();
  const meta = root.querySelector('.q-meta');
  if (meta) meta.textContent = queueMetaText();
  const clear = root.querySelector('[data-qclear]');
  if (clear) clear.disabled = !queue.length;
  const rows = root.querySelectorAll ? root.querySelectorAll('.q-row') : [];
  rows.forEach(row => {
    const entry = queue.find(x => x.id === (row.dataset && row.dataset.qid));
    if (!entry) return;
    const active = entry.id === state.activeId, next = entry.id === state.nextId;
    row.classList.toggle('active', active);
    row.classList.toggle('paused', active && state.paused && !state.ended);
    row.classList.toggle('ended', active && state.ended);
    row.classList.toggle('next', next);
    row.classList.toggle('unavailable', !!entry.unavailable);
    if (active) row.setAttribute('aria-current', 'true');
    else row.removeAttribute('aria-current');
    const badges = row.querySelector('.q-badges');
    if (badges) badges.innerHTML = queueBadgesHtml(entry, active, next, state.paused, state.ended);
  });
  updateQueueProgressUI();
}

function updateQueueProgressUI(){
  if (typeof document === 'undefined' || typeof view === 'undefined') return;
  if (q || view.kind !== 'queue' || !document.querySelector) return;
  const root = document.querySelector('.q-view');
  if (!root || !root.querySelectorAll) return;
  const state = queueViewState();
  const audio = typeof au !== 'undefined' && au ? au : null;
  const duration = audio && Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : 0;
  const current = audio && Number.isFinite(audio.currentTime) && audio.currentTime > 0 ? audio.currentTime : 0;
  const frac = state.ended ? 1 : duration ? Math.max(0, Math.min(1, current / duration)) : 0;
  const rows = root.querySelectorAll('.q-row');
  rows.forEach(row => {
    const isActive = state.activeId && row.dataset && row.dataset.qid === state.activeId;
    const bar = row.querySelector('.q-prog i');
    const elapsed = row.querySelector('.q-elapsed');
    if (isActive){
      if (bar) bar.style.transform = `scaleX(${frac.toFixed(4)})`;
      if (elapsed) elapsed.textContent = state.ended ? fmt(duration || current) : duration ? fmt(current) : '';
    } else {
      if (bar) bar.style.transform = 'scaleX(0)';
      if (elapsed) elapsed.textContent = '';
    }
  });
}

function refreshQueueUI(){
  syncQueueBadge(); setQueueBadgeTitle();
  if (typeof document === 'undefined' || typeof view === 'undefined') return;
  if (view.kind === 'queue' && !q && $('#main')){
    const m = $('#main'), st = m.scrollTop;
    if (queueObserver){queueObserver.disconnect(); queueObserver = null}
    renderQueue(m);
    m.scrollTop = st;
  }
}

function updateQueueRowMeta(entry){
  if (typeof document === 'undefined') return;
  const title = document.querySelector(`[data-qtitle="${CSS.escape(entry.id)}"]`);
  if (title){title.textContent = entry.name; const row = title.closest('.q-row'); if (row) row.setAttribute('aria-label', entry.name)}
  const artist = document.querySelector(`[data-qartist="${CSS.escape(entry.id)}"]`);
  if (artist) artist.textContent = entry.artist || '';
  const dur = document.querySelector(`[data-qd="${CSS.escape(entry.id)}"]`);
  if (dur) dur.textContent = entry.unavailable ? '' : fmt(entry.duration);
}

function hydrateQueueRows(list){
  if (queueObserver){queueObserver.disconnect(); queueObserver = null}
  const run = ++queueHydrateRun;
  const hydrate = async row => {
    if (run !== queueHydrateRun) return;
    const entry = queue.find(x => x.id === row.dataset.qid);
    if (!entry || !entry.track) return;
    try{await getMeta(entry.track)}catch(e){}
    if (run !== queueHydrateRun || !row.isConnected) return;
    refreshEntrySnapshot(entry);
    updateQueueRowMeta(entry);
    try{
      if (entry.duration == null){await probeDuration(entry.track); entry.duration = entry.track.dur; refreshEntrySnapshot(entry); updateQueueRowMeta(entry)}
    }catch(e){}
    if (run !== queueHydrateRun || !row.isConnected) return;
    try{
      const u = await rowArt(entry.track);
      if (u && run === queueHydrateRun && row.isConnected){
        const box = row.querySelector('.q-cov');
        if (box){box.style.backgroundImage = `url("${u}")`; box.textContent = ''}
      }
    }catch(e){}
  };
  const rows = [...list.querySelectorAll('.q-row')];
  if (typeof IntersectionObserver === 'function' && $('#main')){
    queueObserver = new IntersectionObserver(entries => entries.forEach(en => {
      if (en.isIntersecting){queueObserver.unobserve(en.target); hydrate(en.target)}
    }), {root: $('#main'), rootMargin: '300px'});
    rows.forEach(r => queueObserver.observe(r));
  } else rows.forEach(hydrate);
}

/* Pointer based reordering works with mouse, touch and pen. Keyboard users can
   focus the handle and use ArrowUp / ArrowDown. */
function bindQueueDrag(list){
  const cleanup = () => {
    list.querySelectorAll('.q-row').forEach(r => r.classList.remove('dragging', 'drop-before', 'drop-after'));
    list.classList.remove('q-dragging');
  };
  const startDrag = (handle, ev) => {
    const row = handle.closest('.q-row'); if (!row) return;
    ev.preventDefault();
    const from = +row.dataset.qidx;
    let overIndex = from, after = false;
    row.classList.add('dragging'); list.classList.add('q-dragging');
    try{handle.setPointerCapture(ev.pointerId)}catch(e){}
    const move = e => {
      const el = document.elementFromPoint(e.clientX, e.clientY);
      const over = el && el.closest ? el.closest('.q-row') : null;
      if (!over || over.parentElement !== list) return;
      const rect = over.getBoundingClientRect();
      after = e.clientY > rect.top + rect.height / 2;
      overIndex = +over.dataset.qidx;
      list.querySelectorAll('.q-row').forEach(r => r.classList.remove('drop-before', 'drop-after'));
      over.classList.add(after ? 'drop-after' : 'drop-before');
    };
    const finish = e => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', finish);
      window.removeEventListener('pointercancel', finish);
      const indicator = list.querySelector('.drop-before,.drop-after');
      if (indicator && e.type !== 'pointercancel'){
        overIndex = +indicator.dataset.qidx;
        after = indicator.classList.contains('drop-after');
      }
      cleanup();
      let to = after ? overIndex + 1 : overIndex;
      if (to > from) to--;
      if (e.type !== 'pointercancel' && to !== from){
        const movedId = queue[from] && queue[from].id;
        queueMove(from, to);
        if (movedId){
          const h = $('.q-row[data-qid="' + CSS.escape(movedId) + '"] .q-drag');
          if (h) h.focus();
        }
      }
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', finish);
    window.addEventListener('pointercancel', finish);
  };
  list.addEventListener('pointerdown', e => {
    const handle = e.target.closest('.q-drag');
    if (!handle || (e.button != null && e.button !== 0)) return;
    startDrag(handle, e);
  });
  list.addEventListener('keydown', e => {
    const handle = e.target.closest('.q-drag');
    if (!handle || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return;
    e.preventDefault();
    const row = handle.closest('.q-row');
    if (!row) return;
    const from = +row.dataset.qidx, to = from + (e.key === 'ArrowUp' ? -1 : 1);
    if (to < 0 || to >= queue.length) return;
    const movedId = queue[from] && queue[from].id;
    if (queueMove(from, to) && movedId){
      const next = $('.q-row[data-qid="' + CSS.escape(movedId) + '"] .q-drag');
      if (next) next.focus();
    }
  });
}
