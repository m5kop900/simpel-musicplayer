/* ============ 8. BACKUP: settings, playlists, favorites and equalizer as one file ============ */
// passwords stay here; the queue and output device only make sense on this computer
const backupKey = k => k.startsWith('simple.') && !/^simple\.(net\.(pass|share|host)|queue\.|output)/.test(k);
let backupMsg = '';

function backupText(){
  const data = {};
  for (let i = 0; i < localStorage.length; i++){const k = localStorage.key(i); if (backupKey(k)) data[k] = localStorage.getItem(k)}
  return JSON.stringify({app: 'simple', version: 1, data}, null, 2);
}
// checks the whole file before writing anything
function backupRestore(text){
  const file = JSON.parse(text);
  if (file?.app !== 'simple' || !file.data || typeof file.data !== 'object') throw new Error('This is not a Simple settings file');
  const entries = Object.entries(file.data).filter(([k, v]) => backupKey(k) && typeof v === 'string');
  for (const [k, v] of entries) if (/^simple\.(favs|playlists|names|firstSeen)$/.test(k)){
    const x = JSON.parse(v);
    if (x === null || typeof x !== 'object' || (/favs|playlists/.test(k) && !Array.isArray(x)) || (k === 'simple.playlists' && !x.every(p => p && typeof p.name === 'string' && Array.isArray(p.paths))))
      throw new Error('The file is damaged');
  }
  for (const [k, v] of entries) localStorage.setItem(k, v);
  return entries.length;
}
function backupSection(){
  const s = document.createElement('section');
  s.innerHTML = `${lab('Backup')}<p class="meta">Settings, playlists, favorites and equalizer. Music files and passwords are not included.</p>
    <p class="acts"><button class="btn sec sm" data-backup="export">Export settings</button> <button class="btn sec sm" data-backup="import">Import settings</button></p>
    <p class="meta" role="status">${esc(backupMsg)}</p><input type="file" accept=".json,application/json" hidden>`;
  const pick = s.querySelector('input');
  s.onclick = async e => {
    const act = e.target.closest('[data-backup]')?.dataset.backup;
    if (act === 'import') return pick.click();
    if (act !== 'export') return;
    const name = `simple-settings-${new Date().toISOString().slice(0, 10)}.json`;
    try{
      if (window.native) backupMsg = 'Saved to ' + await window.native.saveSettings(name, backupText());
      else {
        const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([backupText()], {type: 'application/json'})); a.download = name; a.click();
        backupMsg = 'Downloaded ' + name;
      }
    }catch(err){backupMsg = 'Could not export: ' + (err.message || err)}
    render();
  };
  pick.onchange = async () => {
    const f = pick.files[0]; if (!f) return;
    try{backupRestore(await f.text()); location.reload()}
    catch(err){backupMsg = 'Could not import: ' + err.message; render()}
  };
  return s;
}
