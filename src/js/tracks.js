/* ============ 3c. TRACK LIST: columns, artist links, row artwork ============ */
let showCovers = localStorage.getItem('simple.trackCovers') !== '0';
document.body.classList.toggle('nocov', !showCovers);

const norm = s => s.normalize('NFKC').toLowerCase().replace(/[\s._-]+/g, '');
const artistNames = m => (m.artist || m.albumartist || '').split(/\s*[,;]\s*|\s+(?:feat\.?|ft\.)\s+/i).filter(Boolean);
// the folder named after the artist: first above the track, then anywhere in the library, else the track's own folder
function artistDir(t, name){
  const k = norm(name), parts = t.dir.path.split('/');
  if (!lib || !k) return t.dir;
  const above = parts.map((_, i) => lib.nodes[parts.slice(0, i + 1).join('/')]).filter(Boolean);
  const is = n => norm(n.name) === k || norm(album(n)) === k;
  return above.find(is) || Object.values(lib.nodes).find(n => n !== lib.root && is(n)) || above.find(n => norm(n.name).includes(k)) || t.dir;
}
function artistHtml(t){
  if (!t.info) return '&nbsp;';
  const names = artistNames(t.info);
  return names.length ? names.map(a => `<button class="artist-link" dir="auto" data-go="${esc(artistDir(t, a).path)}" title="Open artist folder">${esc(a)}</button>`).join(', ') : 'Unknown artist';
}
const albumName = t => (t.info && t.info.album) || album(t.dir);
function syncNowArtist(){
  const t = cur; if (!t) return;
  const paint = () => {if (cur === t) $('#pFolder').innerHTML = artistHtml(t)};
  paint(); getMeta(t).then(paint);
}

const CLOCK = '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>';
function trackRow(t, i){
  const favorite = favs.has(tkey(t));
  return `<div class="row trk ${t === cur ? 'playing' : ''}" data-i="${i}" data-p="${esc(t.path)}"><span class="n"><em>${String(i + 1).padStart(2, '0')}</em><i class="eq"><b></b><b></b><b></b><b></b></i></span><div class="cov sm tc">${esc((album(t.dir)[0] || '').toUpperCase())}</div><span class="t"><span class="nm" dir="auto">${esc(t.name)}</span><span class="sub">${artistHtml(t)}</span></span><span class="al"><button class="album-link" dir="auto" data-go="${esc(t.dir.path)}" title="Open album">${esc(albumName(t))}</button></span><button class="heart ${favorite ? 'on' : ''}" data-fav="${i}" title="${favorite ? 'Remove from Favorites' : 'Add to Favorites'}" aria-label="${favorite ? 'Remove from Favorites' : 'Add to Favorites'}" aria-pressed="${favorite}">${HEART}</button><button class="qbtn" type="button" data-qmenu="${i}" title="Queue options" aria-label="Queue options for ${esc(t.name)}"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h11M4 12h11M4 17h7M17 15v6M14 18h6"/></svg></button><span class="d" data-d="${esc(t.path)}">${fmt(t.dur)}</span></div>`;
}
const trackList = list => list.length ? `<div class="trk-head"><span>#</span><span class="tc"></span><span>Title</span><span class="al">Album</span><span></span><span></span><span title="Duration">${CLOCK}</span></div>${list.map(trackRow).join('')}` : '';

// shrink artwork before showing it in a row, so long lists do not hold full-size images in memory
function shrink(url){
  return new Promise(res => {
    const img = new Image();
    img.onload = () => {
      try{
        const c = document.createElement('canvas'), k = 96 / Math.min(img.width, img.height);
        c.width = c.height = 96;
        c.getContext('2d').drawImage(img, (96 - img.width * k) / 2, (96 - img.height * k) / 2, img.width * k, img.height * k);
        c.toBlob(b => res(b ? URL.createObjectURL(b) : url));
      }catch(e){res(url)}
    };
    img.onerror = () => res(null);
    img.src = url;
  });
}
const folderArt = new Map();
async function rowArt(t){
  const m = await getMeta(t);
  if (m.pic) return t.thumb ||= shrink(m.pic);
  const n = t.dir;
  let u = covers[akey(n)] || n.coverUrl;
  if (!u && n.coverFile){try{u = covers[akey(n) + '#f'] ||= URL.createObjectURL(await n.coverFile())}catch(e){}}
  if (!u) return null;
  if (!folderArt.has(u)) folderArt.set(u, shrink(u));
  return folderArt.get(u);
}
async function fillRow(row){
  const t = shown[+row.dataset.i];
  if (!t || t.path !== row.dataset.p) return;
  try{await getMeta(t)}catch(e){return}
  if (!row.isConnected) return;
  row.querySelector('.sub').innerHTML = artistHtml(t);
  row.querySelector('.al button').textContent = albumName(t);
  if (!showCovers) return;
  const u = await rowArt(t), box = row.querySelector('.tc');
  if (u && row.isConnected){box.style.backgroundImage = `url("${u}")`; box.textContent = ''}
}
// tags and artwork are only read for rows near the visible area
let rowWatch;
function hydrateRows(){
  if (rowWatch) rowWatch.disconnect();
  rowWatch = new IntersectionObserver(entries => entries.forEach(e => {if (e.isIntersecting){rowWatch.unobserve(e.target); fillRow(e.target)}}), {root: $('#main'), rootMargin: '300px'});
  document.querySelectorAll('.row.trk').forEach(r => rowWatch.observe(r));
}
