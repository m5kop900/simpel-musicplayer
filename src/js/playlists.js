/* ============ 7. PLAYLISTS: saved on this computer as lists of track paths ============ */
let playlists = store('simple.playlists', '[]');
const savePlaylists = () => put('simple.playlists', playlists);
const playlistTracks = p => {
  const byPath = new Map((lib ? lib.all : []).map(t => [t.path, t]));
  return p.paths.map(x => byPath.get(x)).filter(Boolean);
};

const plDialog = document.createElement('dialog');
plDialog.className = 'rename-dialog pl-dialog';
document.body.appendChild(plDialog);
plDialog.onclick = e => {const b = e.target.closest('[data-v]'); if (b) plDialog.close(b.dataset.v)};
// one small dialog for picking, naming and confirming; resolves with the button's value, or null
function plAsk(title, body){
  plDialog.returnValue = '';
  plDialog.innerHTML = `<h2>${esc(title)}</h2>${body}<div class="rename-actions"><button class="btn sec sm" type="button" data-v="">Cancel</button></div>`;
  plDialog.showModal();
  return new Promise(done => plDialog.addEventListener('close', () => done(plDialog.returnValue || null), {once: true}));
}
async function plName(title, initial = ''){
  const asked = plAsk(title, `<form><input id="plInput" maxlength="80" value="${esc(initial)}" aria-label="Playlist name" autocomplete="off"><button class="btn sm">Save</button></form>`);
  const input = plDialog.querySelector('#plInput');
  plDialog.querySelector('form').onsubmit = e => {e.preventDefault(); if (input.value.trim()) plDialog.close(input.value.trim())};
  input.focus(); input.select();
  return asked;
}
async function plCreate(){
  const name = await plName('New playlist');
  if (!name) return null;
  let p = playlists.find(x => x.name === name);
  if (!p){p = {name, paths: []}; playlists.push(p); savePlaylists()}
  return p;
}
async function addToPlaylist(list){
  const local = list.filter(t => t && !t.remote);
  if (!local.length) return;
  const picked = await plAsk('Add to playlist', `<div class="pl-pick">${playlists.map((p, i) => `<button class="btn sec" type="button" data-v="${i}" dir="auto">${esc(p.name)}</button>`).join('')}<button class="btn" type="button" data-v="new">New playlist…</button></div>`);
  if (picked === null) return;
  const p = picked === 'new' ? await plCreate() : playlists[+picked];
  if (!p) return;
  p.paths = [...new Set([...p.paths, ...local.map(t => t.path)])];
  savePlaylists(); render();
}

// the first four covers of a list, or its first letter
const plCover = (name, list, cls) => `<div class="cov ${cls} pl-cover" data-plc="${esc(list.slice(0, 12).map(t => t.path).join('\n'))}">${esc((name[0] || '').toUpperCase())}</div>`;
async function plPaint(m){
  const byPath = new Map((lib ? lib.all : []).map(t => [t.path, t]));
  for (const el of m.querySelectorAll('[data-plc]')){
    const pics = [];
    for (const path of el.dataset.plc.split('\n')){
      const t = byPath.get(path), meta = t && await getMeta(t);
      if (meta?.pic && !pics.includes(meta.pic)) pics.push(meta.pic);
      if (pics.length === 4) break;
    }
    if (!pics.length) continue;
    el.textContent = '';
    if (pics.length < 4) el.style.backgroundImage = `url("${pics[0]}")`;
    else {el.classList.add('mos'); el.innerHTML = pics.map(u => `<div style="background-image:url('${u}')"></div>`).join('')}
  }
}
const plCount = n => `${n} ${n === 1 ? 'track' : 'tracks'}`;
const plTime = list => {const min = Math.round(list.reduce((a, t) => a + (t.dur || 0), 0) / 60); return min ? ` · ${min >= 60 ? Math.floor(min / 60) + ' h ' : ''}${min % 60} min` : ''};
let plEditing = null;

function renderPlaylists(m){
  const p = view.kind === 'playlist' ? playlists.find(x => x.name === view.path) : null;
  if (!p){
    const liked = lib ? lib.all.filter(t => favs.has(tkey(t))).length : 0;
    m.innerHTML = `<div class="inner wide"><h1>Playlists</h1><p class="meta">Your own mixes, saved on this computer.</p><div class="pl-grid">
      <button class="ci" data-pl="new"><div class="cov fill pl-new">+</div><b>New playlist</b><span>Start a mix</span></button>
      <button class="ci" data-fav-view><div class="cov fill fv">${HEART}</div><b>Liked songs</b><span>${plCount(liked)}</span></button>
      ${playlists.map((x, i) => {const list = playlistTracks(x); return `<button class="ci" data-pl="open" data-v="${i}">${plCover(x.name, list, 'fill')}<b dir="auto">${esc(x.name)}</b><span>${plCount(list.length)}</span></button>`}).join('')}
    </div></div>`;
    plPaint(m);
    return;
  }
  shown = playlistTracks(p);
  const off = shown.length ? '' : 'disabled', editing = plEditing === p.name && shown.length;
  const rows = editing ? shown.map((t, i) => `<div class="net-row"><span dir="auto">${esc(t.name)}</span>
      <button class="btn sec sm" data-pl="up" data-v="${i}" aria-label="Move up" ${i ? '' : 'disabled'}>↑</button><button class="btn sec sm" data-pl="down" data-v="${i}" aria-label="Move down" ${i < shown.length - 1 ? '' : 'disabled'}>↓</button><button class="btn sec sm" data-pl="remove" data-v="${i}" aria-label="Remove">✕</button></div>`).join('') : trackList(shown);
  m.innerHTML = `<div class="inner"><button class="btn sec sm pl-back" type="button" data-playlists>← Playlists</button><div class="head pl-head">${plCover(p.name, shown, 'lg')}<div><p class="meta pl-top">Playlist · <button data-pl="rename">Rename</button> · <button data-pl="delete">Delete</button></p><h1 dir="auto">${esc(p.name)}</h1><p class="meta" style="margin:0">${plCount(shown.length)}${plTime(shown)}</p>
    <div class="acts"><button class="btn sm" data-pl="play" ${off}>▶ Play</button><button class="btn sec sm" data-pl="shuffle" ${off}>Shuffle</button><button class="btn sec sm" data-pl="add">+ Add songs</button><button class="btn sec sm" data-pl="queue" ${off}>Add to queue</button><button class="btn sec sm" data-pl="edit" ${off}>${editing ? 'Done' : 'Edit'}</button></div></div></div>
    <section>${shown.length ? rows : '<div class="pl-empty"><p>This playlist is empty.</p><button class="btn" data-pl="add">+ Add songs</button></div>'}</section></div>`;
  plPaint(m);
  if (!editing) lazyDurations(shown);
}

// search the library and tick songs in or out, without leaving the playlist
function plAddSongs(p){
  plAsk('Add songs', '<input type="search" id="plFind" placeholder="Search your library" aria-label="Search your library" autocomplete="off"><div class="pl-pick" id="plFound"></div>').then(render);
  plDialog.querySelector('[data-v=""]').textContent = 'Done';
  const find = plDialog.querySelector('#plFind'), found = plDialog.querySelector('#plFound');
  const list = () => {
    const text = find.value.toLowerCase(), hits = (lib ? lib.all : []).filter(t => t.name.toLowerCase().includes(text)).slice(0, 50);
    found.innerHTML = hits.map(t => {const on = p.paths.includes(t.path); return `<button type="button" class="pl-song ${on ? 'on' : ''}" data-path="${esc(t.path)}" aria-pressed="${on}"><span dir="auto">${esc(t.name)}</span><b>${on ? '✓' : '+'}</b></button>`}).join('') || '<p class="meta">No songs found.</p>';
  };
  found.onclick = e => {
    const b = e.target.closest('[data-path]'); if (!b) return;
    const path = b.dataset.path, on = !p.paths.includes(path);
    p.paths = on ? [...p.paths, path] : p.paths.filter(x => x !== path);
    savePlaylists();
    b.classList.toggle('on', on); b.setAttribute('aria-pressed', on); b.querySelector('b').textContent = on ? '✓' : '+';
  };
  find.oninput = list; list(); find.focus();
}

document.addEventListener('click', async e => {
  if (e.target.closest('[data-playlists]')) return nav({kind: 'playlists'});
  const act = e.target.closest('[data-act="plist"]');
  if (act && view.kind === 'folder'){
    const node = lib.nodes[view.path];
    return addToPlaylist(node.tracks.length ? node.tracks : deep(node));
  }
  const el = e.target.closest('[data-pl]');
  if (!el) return;
  const p = playlists.find(x => x.name === view.path), what = el.dataset.pl;
  if (what === 'open') return nav({kind: 'playlist', path: playlists[+el.dataset.v].name});
  if (what === 'new'){const made = await plCreate(); if (made) nav({kind: 'playlist', path: made.name}); return}
  if (!p) return;
  if (what === 'add') return plAddSongs(p);
  if (what === 'edit'){plEditing = plEditing === p.name ? null : p.name; return render()}
  if (what === 'up' || what === 'down' || what === 'remove'){
    // positions are among the songs that are loaded; others keep their place
    const i = +el.dataset.v, a = p.paths.indexOf(shown[i].path);
    if (what === 'remove') p.paths.splice(a, 1);
    else {const other = shown[i + (what === 'up' ? -1 : 1)]; if (!other) return; const b = p.paths.indexOf(other.path); [p.paths[a], p.paths[b]] = [p.paths[b], p.paths[a]]}
    savePlaylists(); return render();
  }
  if (what === 'play') return play(shown[0], [...shown]);
  if (what === 'shuffle'){const list = [...shown].sort(() => Math.random() - .5); return play(list[0], list)}
  if (what === 'queue') return queueAdd([...shown], 'end');
  if (what === 'rename'){
    const name = await plName('Rename playlist', p.name);
    if (!name || playlists.some(x => x.name === name)) return;
    p.name = view.path = name; savePlaylists(); render();
  }
  if (what === 'delete' && await plAsk(`Delete “${p.name}”?`, '<p><button class="btn sm" type="button" data-v="yes">Delete playlist</button></p>')){
    playlists = playlists.filter(x => x !== p); savePlaylists(); nav({kind: 'playlists'});
  }
});
