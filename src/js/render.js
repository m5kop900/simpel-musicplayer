/* ============ 3. RENDER ============ */
function render(){renderSide(); renderMain(); if (lib) paintCovers()}

function renderSide(){
  $('#home').classList.toggle('on', view.kind === 'home' && !q); $('#setBtn').classList.toggle('on', view.kind === 'settings' && !q); $('#lyrBtn').classList.toggle('on', view.kind === 'lyrics' && !q);
  $('#netBtn').classList.toggle('on', view.kind === 'net' && !q);
  $('#queueBtn').classList.toggle('on', view.kind === 'queue' && !q);
  if (typeof syncQueueBadge === 'function'){syncQueueBadge(); setQueueBadgeTitle()}
  const item = (n, d) => `<button data-go="${esc(n.path)}" class="${view.kind === 'folder' && view.path === n.path && !q ? 'on' : ''}" title="${esc(album(n))}" style="--d:${d}">${cov(n, 'xs')}<span>${esc(album(n))}</span></button>` + n.dirs.map(c => item(c, d + 1)).join('');
  $('#tree').innerHTML = `<button data-playlists title="Playlists" class="${(view.kind === 'playlists' || view.kind === 'playlist') && !q ? 'on' : ''}"><div class="cov xs">≡</div><span>Playlists</span></button><button data-fav-view title="Favorites" class="${view.kind === 'fav' && !q ? 'on' : ''}"><div class="cov xs fv">${HEART}</div><span>Favorites</span></button>` + (lib ? lib.root.dirs.map(d => item(d, 0)).join('') : '');
}

const cov = (n, size) => `<div class="cov ${size}" data-cov="${esc(akey(n))}" data-node="${esc(n.path)}">${esc((album(n)[0] || '').toUpperCase())}</div>`;
const collage = n => n.mos ||= (async () => {const out = []; for (const t of deep(n).slice(0, 10)){const m = await getMeta(t); if (m.pic) out.push(m.pic); if (out.length === 4) break} return out})();
async function paintCovers(){
  if (!lib) return;
  for (const el of [...document.querySelectorAll('[data-cov]')].sort((a, b) => !!a.closest('aside') - !!b.closest('aside'))){
    if (el.dataset.locked) continue;
    const k = el.dataset.cov, n = lib.nodes[el.dataset.node];
    let u = covers[k];
    if (!u && n && (n.coverFile || n.coverUrl)){try{u = covers[k + '#f'] ||= (n.coverUrl || URL.createObjectURL(await n.coverFile()))}catch(e){}}
    if (u){el.style.backgroundImage = `url("${u}")`; el.textContent = ''; continue}
    if (!n || n === lib.root) continue;
    const c = await collage(n);
    if (!c.length || el.dataset.locked) continue;
    el.textContent = '';
    if (c.length < 4) el.style.backgroundImage = `url("${c[0]}")`;
    else {el.classList.add('mos'); el.innerHTML = [0, 3, 1, 2].map(i => `<div style="background-image:url('${c[i]}')"></div>`).join('')}
  }
}

const lab = s => `<div class="label" style="padding:0;margin-bottom:12px">${s}</div>`;

function renderList(m, title, list, none){
  shown = list;
  m.innerHTML = `<div class="inner"><h1>${title}</h1><p class="meta">${list.length} tracks</p>${list.length ? `<section>${trackList(list)}</section>` : `<p class="meta">${none}</p>`}</div>`;
  lazyDurations(list);
}

const folderDescendants = n => n.dirs.flatMap(d => [d, ...folderDescendants(d)]);
const trackAddedAt = t => firstSeen[t.path] || 0;
function rememberTracks(list){
  let changed = false;
  for (const t of list) if (!firstSeen[t.path]){firstSeen[t.path] = Date.now(); changed = true}
  if (changed) put('simple.firstSeen', firstSeen);
}
function folderToolbar(){
  return `<div class="folder-toolbar"><label class="folder-find"><svg viewBox="0 0 24 24"><circle cx="10.8" cy="10.8" r="6.8"/><path d="m16 16 5 5"/></svg><input id="folderSearch" type="search" value="${esc(folderQ)}" placeholder="Search in this folder" aria-label="Search in this folder"></label><label class="folder-sort"><span>Sort by</span><select id="folderSort"><option value="recent" ${folderSort === 'recent' ? 'selected' : ''}>Recently added</option><option value="title" ${folderSort === 'title' ? 'selected' : ''}>Title</option><option value="artist" ${folderSort === 'artist' ? 'selected' : ''}>Artist</option><option value="album" ${folderSort === 'album' ? 'selected' : ''}>Album</option></select></label><button class="view-toggle ${showCovers ? '' : 'on'}" id="folderView" title="${showCovers ? 'Hide track artwork' : 'Show track artwork'}" aria-label="${showCovers ? 'Hide track artwork' : 'Show track artwork'}"><svg viewBox="0 0 24 24"><path d="M4 6h2M9 6h11M4 12h2M9 12h11M4 18h2M9 18h11"/></svg></button></div>`;
}
async function sortedTracks(list){
  rememberTracks(list);
  if (folderSort === 'artist' || folderSort === 'album') await Promise.all(list.map(getMeta));
  const key = t => folderSort === 'artist' ? artistNames(t.info || {}).join(', ') : folderSort === 'album' ? albumName(t) : t.name;
  return [...list].sort((a, b) => folderSort === 'recent' ? trackAddedAt(b) - trackAddedAt(a) || collator.compare(a.name, b.name) : collator.compare(key(a), key(b)) || collator.compare(a.name, b.name));
}

function renderHome(m){
  const byPath = lib ? Object.fromEntries(lib.all.map(t => [t.path, t])) : {};
  const plays = played().filter(p => byPath[pk(p)]).slice(0, 30).map(p => byPath[pk(p)]);
  shown = plays.slice(0, 15);
  const nFav = lib ? lib.all.filter(t => favs.has(tkey(t))).length : 0;
  const ci = (attr, cv, title, sub) => `<div class="ci" ${attr}>${cv}<b>${esc(title)}</b><span>${esc(sub)}</span></div>`;
  const cards = [
    ci('data-fav-view', `<div class="cov fill fv">${HEART}</div>`, 'Favorites', nFav + ' tracks'),
    ...[...new Set(plays.map(t => t.dir))].slice(0, 12).map(d => ci(`data-go="${esc(d.path)}"`, cov(d, 'fill'), album(d), `Album • ${d.count} tracks`)),
    ...recentFolders.map((r, i) => [r, i]).filter(([r]) => !sources.some(s => r.path ? s.path === r.path : s.name === r.name))
      .map(([r, i]) => ci(`data-rf="${i}"`, `<div class="cov fill" data-cov="${esc(r.name)}/" data-node="">${esc((r.name[0] || '').toUpperCase())}</div>`, names[r.name + '/'] || r.name, 'Folder • ' + new Date(r.at).toLocaleDateString()))
  ];
  m.innerHTML = `<div class="inner wide"><h1>Home</h1><p class="meta">${lib ? 'Pick up where you left off.' : 'Add a folder and your music shows up here. Nothing is uploaded.'}</p>
  <p style="margin:0 0 40px"><button class="btn" data-act="open">Open folder</button></p>
  <section><div class="sh"><div class="label" style="padding:0">Recents</div><button class="lnk" data-act="showall">Show all</button></div><div class="cards">${cards.join('')}</div></section>
  <section>${lab('Recently played')}${shown.length ? trackList(shown) : '<p class="meta">Nothing played yet.</p>'}</section></div>`;
  lazyDurations(shown);
}

function renderSettings(m){
  const th = localStorage.getItem('simple.theme') || 'system';
  m.innerHTML = `<div class="inner"><h1>Settings</h1><p class="meta">Everything is stored on this computer.</p>
  <section>${lab('Library folders')}${sources.map((s, i) => `<div class="row s"><span class="n">/</span><span class="t">${esc(s.name)}<small>${esc(s.path || 'Chosen in the browser')}</small></span><span class="d">${s.root.count} tracks</span><button class="btn sec sm" data-act="rm" data-s="${i}">Remove</button></div>`).join('') || '<p class="meta">No folders yet.</p>'}
  <p><button class="btn" data-act="open">Add folder</button></p>${Host.persist ? '' : '<p class="meta" style="margin:0">Browsers forget folders after a refresh. The desktop app keeps them.</p>'}</section>
  <section>${lab('Appearance')}<div class="seg">${['system', 'light', 'dark'].map(v => `<button class="${th === v ? 'on' : ''}" data-act="theme" data-v="${v}">${v[0].toUpperCase() + v.slice(1)}</button>`).join('')}</div></section></div>`;
  const inner = m.querySelector('.inner'), eq = document.createElement('section');
  inner.appendChild(eq);
  renderEqualizer(eq);
  eq.firstElementChild?.classList.remove('inner'); // already inside the page's column
  inner.appendChild(backupSection());
  renderDeviceSettings(inner);
}

function renderMain(){
  const m = $('#main'); m.scrollTop = 0;
  if (q){
    const tracks = lib ? lib.all.filter(t => (t.path + ' ' + album(t.dir)).toLowerCase().includes(q.toLowerCase())) : [];
    const folders = lib ? Object.values(lib.nodes).filter(n => n !== lib.root && album(n).toLowerCase().includes(q.toLowerCase())) : [];
    shown = tracks;
    m.innerHTML = `<div class="inner"><h1>Results for “${esc(q)}”</h1>${folders.length ? `<section>${lab('Folders')}${folders.map(d => `<div class="row f" data-go="${esc(d.path)}">${cov(d, 'sm')}<span class="t">${esc(album(d))}<small>${esc(d.path)}</small></span><span></span><span class="d">${d.count} tracks</span></div>`).join('')}</section>` : ''}${tracks.length ? `<section>${lab('Tracks')}${trackList(tracks)}</section>` : ''}${!folders.length && !tracks.length ? '<p class="meta">Nothing matches.</p>' : ''}</div>`;
    lazyDurations(tracks); return;
  }
  if (view.kind === 'settings') return renderSettings(m);
  if (view.kind === 'lyrics') return renderLyrics(m);
  if (view.kind === 'queue') return renderQueue(m);
  if (view.kind === 'equalizer') return renderEqualizer(m);
  if (view.kind === 'net') return renderNet(m);
  if (view.kind === 'playlists' || view.kind === 'playlist') return renderPlaylists(m);
  if (view.kind === 'home' || !lib) return renderHome(m);
  if (view.kind === 'fav') return renderList(m, 'Favorites', lib.all.filter(t => favs.has(tkey(t))), 'Tap the heart on any track to add it here.');
  const node = lib.nodes[view.path] || lib.root, parts = node.path ? node.path.split('/') : [];
  const chain = [lib.root, ...parts.map((_, i) => lib.nodes[parts.slice(0, i + 1).join('/')])];
  shown = node.tracks;
  if (folderQPath !== node.path){folderQ = ''; folderQPath = node.path}
  const allFolders = folderDescendants(node);
  const folderRow = d => `<div class="row f" data-go="${esc(d.path)}">${cov(d, 'sm')}<span class="t">${esc(album(d))}<small>${esc(d.path)}</small></span><span></span><span class="d">${d.count} tracks</span></div>`;
  m.innerHTML = `<div class="inner"><div class="crumbs">${chain.map(n => `<button data-go="${esc(n.path)}">${esc(album(n))}</button>`).join(' / ')}</div>
  <div class="head">${cov(node, 'lg')}<div><h1>${esc(album(node))}</h1><p class="meta" style="margin:0">${node.tracks.length} tracks${node.dirs.length ? ' · ' + node.dirs.length + ' folders' : ''}</p><div class="acts">${node.tracks.length ? '<button class="btn sm" data-act="shuf">Shuffle</button>' : ''}${node.tracks.length ? '<button class="btn sec sm" data-act="qadd">Add to queue</button>' : ''}${node.tracks.length ? '<button class="btn sec sm" data-act="qnext">Play next</button>' : ''}${node.dirs.length ? `<button class="btn sec sm" data-act="shufall">Shuffle all (${node.count})</button>` : ''}<button class="btn sec sm" data-act="plist">Add to playlist</button><button class="btn sec sm" data-act="rename">Rename</button><button class="btn sec sm" data-act="cover">Change cover</button></div></div></div><section>${folderToolbar()}<div id="folderRows"></div></section><section id="trackSection"></section></div>`;

  // without a search: subfolders, then this folder's tracks.
  // with a search: matching folders first, then tracks inside those folders, then other tracks whose name matches.
  let seq = 0;
  async function fill(){
    const run = ++seq, term = folderQ.trim().toLowerCase();
    const has = s => s.toLowerCase().includes(term);
    const dirs = term ? allFolders.filter(d => has(d.name) || has(album(d))) : allFolders;
    let groups = [node.tracks];
    if (term){
      const inside = new Set(dirs.flatMap(deep));
      groups = [[...inside], deep(node).filter(t => !inside.has(t) && has(t.name))];
    }
    $('#folderRows').innerHTML = dirs.length ? dirs.map(folderRow).join('') : term ? '' : '<p class="meta">No subfolders in this folder.</p>';
    paintCovers();
    const draw = list => {
      shown = list;
      $('#trackSection').innerHTML = list.length ? `${lab('Tracks')}<div id="folderTracks">${trackList(list)}</div>` : term && !dirs.length ? '<p class="meta">Nothing matches.</p>' : '';
      lazyDurations(list);
    };
    draw(groups.flat());
    const sorted = (await Promise.all(groups.map(sortedTracks))).flat();
    if (run !== seq || view.path !== node.path || q || !$('#trackSection')) return;
    if (sorted.some((t, i) => t !== shown[i])) draw(sorted);
  }
  $('#folderSearch').oninput = e => {folderQ = e.target.value; fill()};
  $('#folderSort').onchange = e => {folderSort = e.target.value; localStorage.setItem('simple.folderSort', folderSort); fill()};
  $('#folderView').onclick = () => {
    showCovers = !showCovers; localStorage.setItem('simple.trackCovers', showCovers ? '1' : '0');
    document.body.classList.toggle('nocov', !showCovers);
    const button = $('#folderView'), label = showCovers ? 'Hide track artwork' : 'Show track artwork';
    button.classList.toggle('on', !showCovers); button.title = label; button.setAttribute('aria-label', label);
    if (showCovers) hydrateRows();
  };
  fill();
}

/* lazy duration loading for the tracks currently on screen */
let durRun = 0, durProbeChain = Promise.resolve();
function probeDuration(t){
  if (t.dur != null) return Promise.resolve(t.dur);
  if (t._durP) return t._durP;
  const job = durProbeChain = durProbeChain.then(async () => {
    if (t.dur != null) return t.dur;
    const a = new Audio(); a.preload = 'metadata';
    let u = null;
    try{
      u = await Host.url(t);
      t.dur = await new Promise(res => {a.onloadedmetadata = () => res(a.duration); a.onerror = () => res(NaN); a.src = u});
    }catch(e){t.dur = NaN}
    finally {if (u){try{URL.revokeObjectURL(u)}catch(e){}} try{a.removeAttribute('src'); a.load()}catch(e){}}
    return t.dur;
  }).catch(e => {t.dur = NaN; return NaN}).finally(() => {delete t._durP});
  t._durP = job;
  return job;
}
async function lazyDurations(list){
  hydrateRows();
  const run = ++durRun;
  for (const t of list){
    if (run !== durRun) return;
    if (t.dur != null) continue;
    const d = await probeDuration(t);
    if (run !== durRun) return;
    t.dur = d;
    const el = document.querySelector(`[data-d="${CSS.escape(t.path)}"]`); if (el) el.textContent = fmt(t.dur);
  }
}
