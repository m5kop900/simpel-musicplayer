/* ============ 1b. ELECTRON HOST ============
   preload.js exposes window.native; when it exists these functions replace the web ones. */
if (window.native){
  const N = window.native;
  const toUrl = p => N.toUrl ? N.toUrl(p) : 'file://' + (p[0] === '/' ? '' : '/') + encodeURI(p.replace(/\\/g, '/')).replace(/[#?]/g, c => '%' + c.charCodeAt(0).toString(16).toUpperCase());
  const fromNative = async root => {
    const rels = await N.scan(root), sep = root.includes('\\') ? '\\' : '/';
    const lib = newLib(root.split(/[\\/]/).filter(Boolean).pop() || root); lib.path = root;
    for (const rel of rels){
      const parts = rel.split('/'), u = toUrl(root + sep + parts.join(sep));
      if (COVER.test(parts.at(-1))){addCover(lib, parts, null); nodeFor(lib, parts.slice(0, -1)).coverUrl = u}
      else if (/\.lrc$/i.test(parts.at(-1))) addLrc(lib, parts, () => N.readText(root + sep + parts.join(sep)));
      else {const abs = root + sep + parts.join(sep); addTrack(lib, parts, async () => ({size: await N.size(abs), slice: (a, b) => ({arrayBuffer: () => N.read(abs, a, b)})})); lib.all.at(-1).murl = u}
    }
    finish(lib.root); return lib;
  };
  Object.assign(Host, {
    persist: true,
    async restore(){const out = []; for (const p of await N.sources()){try{out.push(await fromNative(p))}catch(e){}} return out},
    persistSources: ps => N.setSources(ps),
    reload: s => fromNative(s.path),
    async pick(){const r = await N.pickFolder(); return r ? fromNative(r) : null},
    async url(t){return t.murl},
    async saveRecent(l){if (l.path) await N.addRecent(l.name, l.path)},
    recents: () => N.recents(),
    openRecent: rec => fromNative(rec.path),
    async saveCover(k, b){await N.saveCover(k, await b.arrayBuffer(), b.name || '')},
    async allCovers(){const m = await N.allCovers(); return Object.fromEntries(Object.entries(m).map(([k, p]) => [k, toUrl(p)]))}
  });
}
