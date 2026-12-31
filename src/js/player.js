/* ============ 4. PLAYER ============ */
const au = $('#au');
let loadSeq = 0, pendingSeekTime = 0, lastProgressSave = 0, lastSec = -1, lastV = -1, drag = false;

const markPlaying = () => document.querySelectorAll('.row[data-i]').forEach(r => r.classList.toggle('playing', shown[+r.dataset.i] === cur));

function updateNowPlaying(t){
  $('#pTitle').textContent = t.name || 'Unknown track';
  syncNowArtist();
  const pc = $('#pCov');
  delete pc.dataset.locked; pc.classList.remove('mos'); pc.style.visibility = 'visible';
  pc.dataset.cov = akey(t.dir); pc.dataset.node = t.dir.path; pc.style.backgroundImage = '';
  pc.textContent = (album(t.dir)[0] || '').toUpperCase(); paintCovers();
  renderCard(); session(t);
  if (view.kind === 'lyrics' && !q) renderLyrics($('#main'));
  getMeta(t).then(m => {
    if (cur === t){
      session(t, m);
      if (m.pic){pc.style.backgroundImage = `url("${m.pic}")`; pc.textContent = ''; pc.classList.remove('mos'); pc.dataset.locked = '1'}
    }
  }).catch(e => console.warn('Could not read track metadata', e));
}

function resetNowPlayingUI(){
  $('#pTitle').textContent = 'Nothing playing';
  $('#pFolder').textContent = '';
  const pc = $('#pCov');
  delete pc.dataset.locked; pc.classList.remove('mos'); pc.style.visibility = 'hidden';
  pc.style.backgroundImage = ''; pc.textContent = ''; delete pc.dataset.cov; delete pc.dataset.node;
  const seekEl = $('#seek'); if (seekEl){seekEl.value = 0; seekEl.style.setProperty('--p', '0%')}
  $('#t0').textContent = '0:00'; $('#t1').textContent = '0:00';
  lastSec = -1; lastV = -1;
  renderCard();
  if (view.kind === 'lyrics' && !q) renderLyrics($('#main'));
}

function syncPlayButton(){
  const paused = au.paused;
  $('#playIco').innerHTML = paused ? '<path d="M7 4l13 8-13 8z"/>' : '<path d="M8 5v14M16 5v14"/>';
  document.body.classList.toggle('paused', paused);
}

async function loadCurrentTrack(t, opts = {}){
  const {autoplay = true, startAt = 0, record = true, entry = null} = opts;
  const seq = ++loadSeq;
  if (autoplay && typeof ensureAudioGraph === 'function') ensureAudioGraph();
  cur = t;
  if (entry){const i = queue.indexOf(entry); if (i >= 0) queuePos = i}
  pendingSeekTime = startAt > 0 ? startAt : 0;
  queueSavedTime = pendingSeekTime;
  updateQueuePlaybackUI();
  markPlaying(); syncCurrentFavorite();
  if (curUrl){URL.revokeObjectURL(curUrl); curUrl = null}
  let url;
  try{
    url = await Host.url(t);
  }catch(e){
    console.warn('Could not load track', t && t.path, e);
    if (entry && entry.track === t){entry.track = null; entry.unavailable = true; invalidateQueueSnapshot()}
    if (cur === t){cur = null; resetNowPlayingUI(); syncPlayButton();}
    persistQueue(); refreshQueueUI();
    if (autoplay && entry){
      const idx = queue.indexOf(entry);
      if (idx < 0 || !playQueueFrom(idx + 1, 1)) stopPlayback();
    }
    return;
  }
  if (seq !== loadSeq || cur !== t) return;
  curUrl = url;
  // another origin needs CORS mode, or the equalizer graph plays silence
  au.crossOrigin = t.remote || globalThis.__TAURI__ ? 'anonymous' : null;
  au.src = curUrl;
  if (pendingSeekTime > 0){
    const target = pendingSeekTime;
    const seekWhenReady = () => {
      if (seq !== loadSeq || cur !== t) return;
      try{au.currentTime = target}catch(e){console.warn('Could not restore playback position', e)}
      pendingSeekTime = 0; persistQueue();
    };
    if (au.readyState >= 1) seekWhenReady();
    else au.addEventListener('loadedmetadata', seekWhenReady, {once: true});
  }
  updateNowPlaying(t);
  if (record){
    const p = played().filter(x => pk(x) !== t.path);
    p.unshift({path: t.path, at: Date.now()});
    localStorage.setItem('sada.played', JSON.stringify(p.slice(0, 60)));
  }
  persistQueue();
  if (autoplay) startPlayback();
  else {try{au.pause()}catch(e){} syncPlayButton(); updateQueuePlaybackUI()}
}

function startPlayback(){
  if (!cur){
    if (queue.length){
      const idx = queueNextPlayableIndex();
      if (idx >= 0) return playEntry(queue[idx]);
    }
    return;
  }
  if (typeof ensureAudioGraph === 'function') ensureAudioGraph();
  try{
    const p = au.play();
    updateQueuePlaybackUI();
    if (p && p.catch) p.catch(err => {
      if (err && err.name === 'AbortError') return;
      console.warn('Playback could not start', err);
      syncPlayButton(); updateQueuePlaybackUI();
    });
  }catch(e){console.warn('Playback could not start', e); syncPlayButton(); updateQueuePlaybackUI()}
}

async function playEntry(entry, opts = {}){
  if (!entry) return false;
  if (!entry.track){
    console.warn('Track is unavailable', entry.path);
    return false;
  }
  const i = queue.indexOf(entry);
  if (i >= 0) queuePos = i;
  await loadCurrentTrack(entry.track, {autoplay: true, startAt: opts.startAt || 0, record: opts.record !== false, entry});
  return true;
}

async function play(t, list){
  if (!t) return;
  if (list) setQueue(list, t);
  let entry = queuePos >= 0 && queue[queuePos] && queue[queuePos].track === t ? queue[queuePos] : null;
  if (!entry){
    entry = queue.find(e => e.track === t) || null;
    if (!entry){setQueue([t], t); entry = queue[queuePos] || null}
  }
  if (entry) await playEntry(entry);
}

async function restoreQueuePlayback(info = {}){
  const entry = queueCurrentEntry();
  if (!entry || !entry.track){
    cur = null; resetNowPlayingUI(); syncPlayButton();
    if (queue.length) persistQueue();
    return false;
  }
  queueSavedTime = Number.isFinite(info.time) ? info.time : 0;
  cur = entry.track;
  await loadCurrentTrack(entry.track, {autoplay: false, startAt: queueSavedTime, record: false, entry});
  return true;
}

function stopPlayback(){
  loadSeq++;
  if (curUrl){URL.revokeObjectURL(curUrl); curUrl = null}
  pendingSeekTime = 0; queueSavedTime = 0;
  try{au.pause()}catch(e){}
  try{au.removeAttribute('src'); au.load()}catch(e){}
  cur = null; queuePos = -1;
  resetNowPlayingUI(); markPlaying(); syncCurrentFavorite(); syncPlayButton();
  updateQueuePlaybackUI();
  persistQueue();
}

const step = (d) => {
  if (!queue.length) return false;
  if (queuePos < 0) return playQueueFrom(d > 0 ? 0 : queue.length - 1, d);
  for (let i = queuePos + d; i >= 0 && i < queue.length; i += d){
    const entry = queue[i];
    if (entry.track){playEntry(entry); return true}
  }
  if (rep && queue.length){
    for (let i = d > 0 ? 0 : queue.length - 1; i >= 0 && i < queue.length; i += d){
      const entry = queue[i];
      if (entry.track){playEntry(entry); return true}
    }
  }
  return false;
};

$('#play').onclick = () => {
  if (!cur){
    if (queue.length){
      const idx = queueNextPlayableIndex();
      if (idx >= 0) playEntry(queue[idx]);
    }
    return;
  }
  if (au.paused) startPlayback(); else au.pause();
};
$('#prev').onclick = () => au.currentTime > 3 ? au.currentTime = 0 : step(-1);
$('#next').onclick = () => step(1);
au.onended = () => {
  if (rep === 2){au.currentTime = 0; startPlayback(); return}
  const played = step(1);
  if (!played){queueSavedTime = 0; persistQueue(); syncPlayButton(); updateQueuePlaybackUI()}
};
au.onplay = au.onpause = () => {syncPlayButton(); persistQueue(); updateQueuePlaybackUI()};
const seek = $('#seek');
const paintBar = () => {
  if (document.hidden) return;
  const f = au.duration ? au.currentTime / au.duration : 0, v = Math.round(f * 10000);
  if (!drag && v !== lastV){lastV = v; seek.value = v; seek.style.setProperty('--p', f * 100 + '%')}
  syncLyrics();
  updateQueueProgressUI();
  const sec = au.currentTime | 0;
  if (sec !== lastSec){lastSec = sec; $('#t0').textContent = fmt(au.currentTime); $('#t1').textContent = fmt(au.duration)}
  if (cur && !au.paused && !au.ended){
    const now = Date.now();
    if (now - lastProgressSave >= 1500){lastProgressSave = now; persistQueue()}
  }
};
/* no requestAnimationFrame loop: the audio element fires timeupdate ~4x/sec, which is plenty for a 2px/sec progress bar and keeps the UI idle between ticks */
['timeupdate', 'loadedmetadata', 'seeked'].forEach(ev => au.addEventListener(ev, paintBar));
document.addEventListener('visibilitychange', () => {paintBar(); if (document.hidden) persistQueue()});
seek.oninput = e => {const f = e.target.value / 10000; seek.style.setProperty('--p', f * 100 + '%'); if (au.duration) au.currentTime = f * au.duration};
seek.onpointerdown = () => drag = true;
addEventListener('pointerup', () => drag = false);
const WAVES = ['M16 9.5a3.5 3.5 0 010 5', 'M16 9.5a3.5 3.5 0 010 5M18.5 7a7 7 0 010 10', 'M16 9.5a3.5 3.5 0 010 5M18.5 7a7 7 0 010 10M21 4.5a10.5 10.5 0 010 15'];
function syncVol(){const v = au.volume; $('#vw').setAttribute('d', au.muted || v === 0 ? 'M17 9l5 6M22 9l-5 6' : WAVES[v > .7 ? 2 : v > .3 ? 1 : 0])}
$('#vol').oninput = e => {au.volume = e.target.value; if (au.muted && au.volume > 0) au.muted = false; syncVol()};
au.volume = .8; syncVol();
addEventListener('keydown', e => {if (e.code === 'Space' && !/INPUT|TEXTAREA|SELECT/.test(e.target.tagName)){e.preventDefault(); $('#play').click()}});
addEventListener('beforeunload', () => persistQueue());
addEventListener('pagehide', () => persistQueue());

let audioErrorHandled = false;
au.addEventListener('error', () => {
  if (!cur || !au.error || au.error.code === 1 || audioErrorHandled) return;
  audioErrorHandled = true;
  console.warn('Could not play track', cur.path, au.error);
  const entry = queue[queuePos];
  if (entry && entry.track === cur){entry.track = null; entry.unavailable = true; invalidateQueueSnapshot()}
  const failedAt = queuePos;
  cur = null; queueSavedTime = 0;
  persistQueue(); refreshQueueUI();
  const advanced = failedAt >= 0 && playQueueFrom(failedAt + 1, 1);
  if (!advanced) stopPlayback();
  audioErrorHandled = false;
});
