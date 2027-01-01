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

function renderPlaylists(m){
  const p = view.kind === 'playlist' ? playlists.find(x => x.name === view.path) : null;
  if (!p){
    m.innerHTML = `<div class="inner"><h1>Playlists</h1><p class="acts"><button class="btn sm" data-pl="new">New playlist</button></p>
      ${playlists.map((x, i) => `<div class="net-row" data-pl="open" data-v="${i}"><span dir="auto">${esc(x.name)}</span><small>${x.paths.length} tracks</small></div>`).join('') || '<p class="meta">No playlists yet. Use a track’s options button to add songs.</p>'}</div>`;
    return;
  }
  shown = playlistTracks(p);
  const off = shown.length ? '' : 'disabled';
  m.innerHTML = `<div class="inner"><h1 dir="auto">${esc(p.name)}</h1><p class="meta">${shown.length} tracks</p>
    <p class="acts"><button class="btn sm" data-pl="play" ${off}>Play</button> <button class="btn sec sm" data-pl="shuffle" ${off}>Shuffle</button> <button class="btn sec sm" data-pl="queue" ${off}>Add to queue</button> <button class="btn sec sm" data-pl="rename">Rename</button> <button class="btn sec sm" data-pl="delete">Delete</button></p>
    <section>${shown.length ? trackList(shown) : '<p class="meta">Empty. Use a track’s options button to add songs.</p>'}</section></div>`;
  lazyDurations(shown);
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
