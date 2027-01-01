/* ============ 6. NETWORK SHARING: host this library, or connect to another device ============ */
let netDir = '', netKind = 'albums', netTab = 'connected', netRemote = null, netOpen = null, netQ = '', netBusy = false, netErr = '';
const netSel = {all: true, fav: false, queue: false, dirs: new Set(), tracks: new Set(), lists: new Set()};
const netSaved = k => localStorage.getItem('simple.net.' + k) || '';
// which kinds of things the picker lists; ticks are kept while a kind is hidden
const netShow = new Set((netSaved('show') || 'Playlists,Folders').split(','));

async function netConnect(address, password){
  let base = address.trim().replace(/^http:\/\//, '').replace(/\/+$/, '');
  if (!base.includes(':')) base += ':47800';
  base = 'http://' + base;
  const key = password ? '?key=' + encodeURIComponent(password) : '';
  const get = async p => {
    const r = await fetch(base + p, {signal: AbortSignal.timeout(20000)});
    if (r.status === 401) throw new Error('Wrong password');
    if (!r.ok) throw new Error('Host answered ' + r.status);
    return r.json();
  };
  const info = await get('/api/info');
  if (info.app !== 'plainsong') throw new Error('This is not a Plainsong or Simple host');
  const data = await get('/api/library' + key), dirs = {};
  const tracks = data.tracks.map(r => {
    const url = `${base}/api/track/${encodeURIComponent(r.id)}${key}`, al = String(r.album || info.name);
    const dir = dirs[al] ||= {name: al, path: 'remote:' + base + '/' + al, dirs: [], tracks: [], count: 0};
    const meta = {title: String(r.title), artist: String(r.artist || ''), album: al, ext: String(r.ext || 'mp3').replace(/\W/g, '').toUpperCase()};
    const t = {remote: true, rid: r.id, folder: String(r.folder || '').replace(/^\/+|\/+$/g, ''), path: `remote:${base}/${r.id}`, name: meta.title, dir, murl: url, dur: r.duration || null, info: meta, meta: Promise.resolve(meta),
      getFile: async () => ({size: 0, slice: () => ({arrayBuffer: async () => new ArrayBuffer(0)})})};
    dir.tracks.push(t); dir.count++;
    return t;
  });
  const byId = new Map(tracks.map(t => [t.rid, t]));
  const groups = [...data.playlists.map(p => ({kind: 'playlists', name: String(p.name), list: p.ids.map(i => byId.get(i)).filter(Boolean)})),
    ...Object.values(dirs).map(d => ({kind: 'albums', name: d.name, list: d.tracks}))].filter(g => g.list.length);
  netDir = ''; netRemote = {name: String(info.name), tracks, groups};
}

let netJob = null;
// a few at a time; files that are already there are skipped by the native side
async function netDownload(list){
  if (netJob) return;
  const job = netJob = {stop: false}, used = new Map();
  const items = list.map(t => {
    const base = `${t.info.artist || 'Unknown'} - ${t.name}`.slice(0, 80), type = t.info.ext.toLowerCase(), key = `${base}.${type}`.toLowerCase();
    const n = (used.get(key) || 0) + 1; used.set(key, n);
    return {url: t.murl, name: n === 1 ? `${base}.${type}` : `${base} (${n}).${type}`};
  });
  let next = 0, done = 0, failed = 0, painted = 0;
  const worker = async () => {
    while (!job.stop && next < items.length){
      const item = items[next++];
      try{await window.native.shareDownload(item.url, item.name); done++}
      catch(e){console.warn('Download failed', e); failed++}
      if (Date.now() - painted > 200){painted = Date.now(); netErr = `Downloading ${done + failed} of ${items.length}…`; netStatus()}
    }
  };
  netErr = `Downloading 0 of ${items.length}…`; render();
  await Promise.all([worker(), worker(), worker()]);
  netJob = null;
  netErr = `${done} saved to Music/Simple${failed ? `, ${failed} failed` : ''}${job.stop ? ' (cancelled)' : ''}.`; render();
}
const netStatus = () => {const el = $('#netMsg'); if (el) el.textContent = netErr};

async function netChosen(){
  const all = lib ? lib.all : [], queued = new Set(queue.map(e => e.track).filter(t => t && !t.remote));
  const inDir = t => [...netSel.dirs].some(p => t.path.startsWith(p + '/'));
  const listed = new Set(playlists.filter(p => netSel.lists.has(p.name)).flatMap(p => p.paths));
  const list = netSel.all ? all : all.filter(t => listed.has(t.path) || netSel.tracks.has(t.path) || inDir(t) || (netSel.fav && favs.has(tkey(t))) || (netSel.queue && queued.has(t)));
  const srcFile = t => {const s = sources.find(x => t.path.startsWith(x.name + '/')); return s && s.path ? s.path + '/' + t.path.slice(s.name.length + 1) : null};
  const tracks = [], favPaths = [], queuePaths = [];
  for (const t of list){
    const path = srcFile(t); if (!path) continue;
    const m = await getMeta(t);
    tracks.push({path, title: m.title || t.name, artist: m.artist || '', album: m.album || album(t.dir), folder: t.dir.path, duration: t.dur || 0});
    if (favs.has(tkey(t))) favPaths.push(path);
    if (queued.has(t)) queuePaths.push(path);
  }
  const shared = playlists.filter(p => netSel.all || netSel.lists.has(p.name))
    .map(p => ({name: p.name, paths: playlistTracks(p).map(srcFile).filter(Boolean)}));
  if (netSel.all || netSel.fav) shared.push({name: 'Favorites', paths: favPaths});
  if (netSel.all || netSel.queue) shared.push({name: 'Queue', paths: queuePaths});
  return {tracks, playlists: shared};
}

// picture beside each thing that can be shared: its own cover, else up to four song covers, else the letter
async function netPaint(m){
  const byPath = new Map((lib ? lib.all : []).map(t => [t.path, t]));
  const songs = (kind, key) => {
    if (kind === 'tracks') return [byPath.get(key)];
    if (kind === 'dirs') return deep(lib.nodes[key]);
    if (kind === 'fav') return [...byPath.values()].filter(t => favs.has(tkey(t)));
    if (kind === 'queue') return queue.map(e => e.track).filter(t => t && !t.remote);
    return playlistTracks(playlists.find(p => p.name === key));
  };
  for (const el of m.querySelectorAll('[data-art]')){
    const {art, key} = el.dataset, node = art === 'dirs' && lib.nodes[key];
    let pics = [];
    if (node){
      let own = covers[akey(node)];
      if (!own && (node.coverFile || node.coverUrl)){try{own = covers[akey(node) + '#f'] ||= (node.coverUrl || URL.createObjectURL(await node.coverFile()))}catch(e){}}
      if (own) pics = [own];
    }
    if (!pics.length) for (const t of songs(art, key).slice(0, 12)){
      const meta = t && await getMeta(t);
      if (!el.isConnected) return; // the page was redrawn
      if (meta?.pic && !pics.includes(meta.pic)) pics.push(meta.pic);
      if (pics.length === 4) break;
    }
    if (!pics.length) continue;
    el.textContent = '';
    if (pics.length === 1) el.style.backgroundImage = `url("${pics[0]}")`;
    else {el.classList.add('mos', 'n' + pics.length); el.innerHTML = pics.map(u => `<div style="background-image:url('${u}')"></div>`).join('')}
  }
}

async function renderNet(m){
  const status = window.native ? await window.native.shareStatus() : null;
  if (view.kind !== 'net' || q) return;
  const tab = (id, label) => `<button class="${netTab === id ? 'on' : ''}" data-net="tab" data-v="${id}">${label}</button>`;
  let body = '';
  if (netTab === 'share'){
    if (!window.native) body = '<p class="meta">Sharing needs the desktop app.</p>';
    else if (status) body = `<p>Connect to one of these:</p>${status.urls.map(u => `<h2 class="net-url">${esc(u)}</h2>`).join('')}<button class="btn" data-net="stop">Stop sharing</button>`;
    else {
      const check = (kind, value, label, on) => `<label class="net-check"><input type="checkbox" data-kind="${kind}" value="${esc(value)}" ${on ? 'checked' : ''}> ${kind === 'all' ? '' : `<div class="cov sm" data-art="${kind}" data-key="${esc(value)}">${esc(((kind === 'dirs' ? label.split('/').pop() : label)[0] || '').toUpperCase())}</div>`}<span dir="auto">${esc(label)}</span></label>`;
      const find = netQ.toLowerCase();
      const dirs = netShow.has('Folders') && lib ? Object.values(lib.nodes).filter(n => n !== lib.root && n.path.toLowerCase().includes(find)) : [];
      const songs = netShow.has('Songs') && lib ? lib.all.filter(t => t.name.toLowerCase().includes(find)).slice(0, 200) : [];
      const chips = ['Playlists', 'Folders', 'Songs'].map(k => `<button class="${netShow.has(k) ? 'on' : ''}" aria-pressed="${netShow.has(k)}" data-net="show" data-v="${k}">${k}</button>`).join('');
      body = `<p><input type="password" id="netShare" placeholder="Password (empty = open to everyone)" value="${esc(netSaved('share'))}"></p>
      ${check('all', '', 'Whole library', netSel.all)}${netSel.all ? '' : `<div class="seg">${chips}</div><p><input type="search" id="netFind" placeholder="Find by name (Enter)" value="${esc(netQ)}"></p>`
        + (netShow.has('Playlists') ? check('fav', '', 'Favorites', netSel.fav) + check('queue', '', 'Current queue', netSel.queue) + playlists.map(p => check('lists', p.name, p.name, netSel.lists.has(p.name))).join('') : '')
        + dirs.map(n => check('dirs', n.path, n.path, netSel.dirs.has(n.path))).join('') + songs.map(t => check('tracks', t.path, t.name, netSel.tracks.has(t.path))).join('')
        + (netShow.has('Songs') && lib && lib.all.length > 200 ? '<p class="meta">Up to 200 songs are listed. Search to find others.</p>' : '')}
      <p><button class="btn" data-net="start" ${lib && !netBusy ? '' : 'disabled'}>${netBusy ? 'Preparing…' : 'Start sharing'}</button></p>`;
    }
  } else if (!netRemote){
    body = `<form id="netForm" class="net-card"><h2>Connect to a device</h2><p class="meta">Open Share on the other device, then type the address it shows.</p>
      <label>Host address<input id="netHost" placeholder="192.168.1.5 or 100.x.x.x" value="${esc(netSaved('host'))}" required></label>
      <label>Password<input type="password" id="netPass" placeholder="Only if the host set one" value="${esc(netSaved('pass'))}"></label>
      <button class="btn" ${netBusy ? 'disabled' : ''}>${netBusy ? 'Connecting…' : 'Connect'}</button></form>`;
  } else {
    const group = netOpen === null ? null : netRemote.groups[netOpen], find = netQ.toLowerCase();
    const browsing = !group && netKind === 'folders', prefix = netDir ? netDir + '/' : '';
    const within = d => t => t.folder === d || t.folder.startsWith(d + '/');
    const below = browsing && netDir ? netRemote.tracks.filter(within(netDir)) : netRemote.tracks;
    const subs = browsing && !find ? [...new Set(below.filter(t => t.folder && t.folder !== netDir).map(t => prefix + t.folder.slice(prefix.length).split('/')[0]))].sort() : [];
    const source = group ? group.list : browsing && !find ? below.filter(t => t.folder === netDir) : below;
    const list = source.filter(t => (t.name + ' ' + t.info.artist + ' ' + t.info.album).toLowerCase().includes(find));
    const listing = !group && !find && (netKind === 'albums' || netKind === 'playlists'), title = group ? group.name : browsing && netDir ? netDir.split('/').pop() : netRemote.name;
    // the header buttons act on a whole folder, subfolders included
    const all = browsing && !find ? below : list;
    netRemote.shown = list; 
    const letter = name => esc((name[0] || '').toUpperCase());
    const cards = netRemote.groups.map((g, i) => g.kind !== netKind ? '' : `<button class="ci" data-net="group" data-v="${i}"><div class="cov fill">${letter(g.name)}</div><b dir="auto">${esc(g.name)}</b><span>${g.list.length} tracks</span></button>`).join('');
    const rows = list.slice(0, 500).map((t, i) => `<div class="net-row net-song" data-net="play" data-v="${i}"><div class="cov sm">${letter(t.info.album)}</div><span dir="auto">${esc(t.name)}<small>${esc(t.info.artist || 'Unknown artist')}</small></span><small class="net-al" dir="auto">${esc(t.info.album)}</small><small class="net-d">${t.dur ? fmt(t.dur) : ''}</small>${window.native ? `<button class="btn sec sm" data-net="dl" data-v="${i}" title="Download" aria-label="Download ${esc(t.name)}">↓</button>` : ''}</div>`).join('');
    netRemote.all = all;
    const folderCards = subs.map(f => `<button class="ci" data-net="dir" data-v="${esc(f)}"><div class="cov fill">${letter(f.split('/').pop())}</div><b dir="auto">${esc(f.split('/').pop())}</b><span>${below.filter(within(f)).length} tracks</span></button>`).join('');
    const off = all.length ? '' : 'disabled';
    body = `<div class="head pl-head net-head"><div class="cov lg">${letter(title)}</div><div><p class="meta pl-top">${group || (browsing && netDir) ? '<button data-net="back">← Back</button>' : 'Connected · <button data-net="off">Disconnect</button>'}</p>
      <h1 dir="auto">${esc(title)}</h1><p class="meta" style="margin:0">${all.length} tracks</p><div class="acts"><button class="btn sm" data-net="playall" ${off}>▶ Play</button><button class="btn sec sm" data-net="shuffle" ${off}>Shuffle</button><button class="btn sec sm" data-net="enqueue" ${off}>Add to queue</button>${window.native ? `<button class="btn sec sm" data-net="dlall" ${off}>Download</button>` : ''}</div></div></div>
      <div class="net-bar">${group ? '' : `<div class="seg">${['albums', 'folders', 'playlists', 'songs'].map(k => `<button class="${netKind === k ? 'on' : ''}" data-net="kind" data-v="${k}">${k[0].toUpperCase() + k.slice(1)}</button>`).join('')}</div>`}
      <input type="search" id="netFind" placeholder="Search this host (Enter)" value="${esc(netQ)}"></div>
      ${folderCards ? `<div class="pl-grid net-folders">${folderCards}</div>` : ''}
      ${listing ? `<div class="pl-grid">${cards || '<p class="meta">Nothing here.</p>'}</div>` : rows || (folderCards ? '' : '<p class="meta">No songs found.</p>')}${!listing && list.length > 500 ? `<p class="meta">Showing 500 of ${list.length}. Search to find the rest.</p>` : ''}`;
  }
  m.innerHTML = `<div class="inner net wide">${netTab === 'connected' && netRemote ? '' : '<h1>Network</h1>'}<div class="seg">${tab('connected', 'Connected')}${tab('share', status ? 'Sharing (on)' : 'Share')}</div><p class="meta" id="netMsg" role="status">${esc(netErr)}</p>${netJob ? '<p><button class="btn sec sm" data-net="cancel">Cancel download</button></p>' : ''}${body}</div>`;
  netPaint(m);
  const find = $('#netFind'); if (find) find.onchange = () => {netQ = find.value; render()};
  const form = $('#netForm');
  if (form) form.onsubmit = async e => {
    e.preventDefault();
    const host = $('#netHost').value, pass = $('#netPass').value;
    netBusy = true; netErr = ''; render();
    try{await netConnect(host, pass); localStorage.setItem('simple.net.host', host); localStorage.setItem('simple.net.pass', pass)}
    catch(err){netErr = 'Could not connect: ' + err.message}
    netBusy = false; netQ = ''; netOpen = null; render();
  };
  m.querySelectorAll('input[data-kind]').forEach(c => c.onchange = () => {
    const k = c.dataset.kind;
    if (netSel[k] instanceof Set) netSel[k][c.checked ? 'add' : 'delete'](c.value); else {netSel[k] = c.checked; if (k === 'all') render()}
  });
  m.querySelector('.net').onclick = async e => {
    const el = e.target.closest('[data-net]'); if (!el) return;
    const act = el.dataset.net, v = el.dataset.v;
    if (act === 'tab'){netTab = v; netQ = ''; netErr = ''}
    else if (act === 'show'){
      netShow[netShow.has(v) ? 'delete' : 'add'](v); localStorage.setItem('simple.net.show', [...netShow].join(',') || 'none');
      const typed = $('#netShare').value; localStorage.setItem('simple.net.share', typed);
    }
    else if (act === 'cancel'){if (netJob) netJob.stop = true}
    else if (act === 'back'){if (netOpen !== null) netOpen = null; else netDir = netDir.split('/').slice(0, -1).join('/'); netQ = ''}
    else if (act === 'dir'){netDir = v; netQ = ''}
    else if (act === 'kind'){netKind = v; netDir = ''; netQ = ''}
    else if (act === 'playall') return play(netRemote.all[0], [...netRemote.all]);
    else if (act === 'shuffle'){const list = [...netRemote.all].sort(() => Math.random() - .5); return play(list[0], list)}
    else if (act === 'enqueue') return queueAdd([...netRemote.all], 'end');
    else if (act === 'group'){netOpen = +v; netQ = ''}
    else if (act === 'off'){netRemote = null; netOpen = null; netErr = ''}
    else if (act === 'play') return play(netRemote.shown[+v], netRemote.shown);
    else if (act === 'dl') return netDownload([netRemote.shown[+v]]);
    else if (act === 'dlall') return netDownload([...netRemote.all]);
    else if (act === 'stop') await window.native.shareStop();
    else if (act === 'start'){
      const password = $('#netShare').value;
      localStorage.setItem('simple.net.share', password);
      netBusy = true; netErr = ''; render();
      try{
        const chosen = await netChosen();
        if (!chosen.tracks.length) throw new Error('Nothing selected');
        await window.native.shareStart({...chosen, password});
      }catch(err){netErr = 'Could not share: ' + (err.message || err)}
      netBusy = false;
    }
    render();
  };
}
$('#netBtn').onclick = () => nav({kind: 'net'});
// a connected host's track is already a URL
const localUrl = Host.url;
Host.url = async t => t.remote ? t.murl : localUrl.call(Host, t);
