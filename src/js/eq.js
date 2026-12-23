/* ============ 4f. EQUALIZER (Web Audio biquad filters) ============ */
const EQ_KEY = 'simple.eq.v1';
const EQ_MIN = -12, EQ_MAX = 12, EQ_SMOOTH_TIME = 0.02, EQ_BASS_FREQ = 100;
const EQ_BANDS = [
  {freq: 31, label: '31', type: 'lowshelf', q: 0.707},
  {freq: 62, label: '62', type: 'peaking', q: 1.4},
  {freq: 125, label: '125', type: 'peaking', q: 1.4},
  {freq: 250, label: '250', type: 'peaking', q: 1.4},
  {freq: 500, label: '500', type: 'peaking', q: 1.4},
  {freq: 1000, label: '1k', type: 'peaking', q: 1.4},
  {freq: 2000, label: '2k', type: 'peaking', q: 1.4},
  {freq: 4000, label: '4k', type: 'peaking', q: 1.4},
  {freq: 8000, label: '8k', type: 'peaking', q: 1.4},
  {freq: 16000, label: '16k', type: 'highshelf', q: 0.707}
];
const EQ_BUILTIN_ORDER = ['Flat', 'Bass Boost', 'Bass Reducer', 'Treble Boost', 'Treble Reducer', 'Vocal', 'Acoustic', 'Rock', 'Metal', 'Electronic', 'Classical'];
const EQ_BUILTIN_PRESETS = {
  'Flat':            {bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0},
  'Bass Boost':      {bands: [8, 6, 4, 1, 0, 0, 0, 0, 0, 0], preamp: -2},
  'Bass Reducer':    {bands: [-8, -6, -4, -1, 0, 0, 0, 0, 0, 0], preamp: 0},
  'Treble Boost':    {bands: [0, 0, 0, 0, 0, 1, 3, 5, 7, 8], preamp: -2},
  'Treble Reducer':  {bands: [0, 0, 0, 0, 0, -1, -3, -5, -7, -8], preamp: 0},
  'Vocal':           {bands: [-2, -1, 0, 2, 4, 4, 3, 1, 0, -1], preamp: -1},
  'Acoustic':        {bands: [3, 2, 1, 0, 2, 3, 3, 2, 1, 0], preamp: -1},
  'Rock':            {bands: [5, 4, 2, 0, -1, 0, 2, 4, 5, 4], preamp: -2},
  'Metal':           {bands: [6, 5, 3, 0, -2, -1, 1, 3, 5, 6], preamp: -2},
  'Electronic':      {bands: [6, 5, 2, 0, 1, 2, 1, 3, 5, 5], preamp: -2},
  'Classical':       {bands: [4, 3, 2, 0, 0, 0, -1, -2, -3, -2], preamp: -1}
};
const EQ_CUSTOM_LABEL = 'Custom';
let eqState = {bands: new Array(EQ_BANDS.length).fill(0), preamp: 0, bass: 0, preset: 'Flat'};
let eqCustomPresets = [];
let audioCtx = null, audioSource = null, preampNode = null, bassNode = null, limiterNode = null, eqFilters = [];
let eqGraphFailed = false, eqUnavailable = false;

const dbToGain = db => Math.pow(10, clampEqDb(db) / 20);
const clampEqDb = v => {const n = Number(v); return Number.isFinite(n) ? Math.max(EQ_MIN, Math.min(EQ_MAX, n)) : 0};
const filterGainDb = v => clampEqDb(v);
function formatEqDb(v){
  const n = Math.round(clampEqDb(v) * 10) / 10;
  const s = Number.isInteger(n) ? String(n) : n.toFixed(1);
  return (n > 0 ? '+' : '') + s + 'dB';
}
const eqAriaDb = v => formatEqDb(v).replace(/dB$/, ' dB');
const isBuiltInEqPreset = name => Object.prototype.hasOwnProperty.call(EQ_BUILTIN_PRESETS, name);
const findCustomEqPreset = name => eqCustomPresets.find(p => p.name === name) || null;
const isCustomEqPresetSelected = () => !!findCustomEqPreset(eqState.preset);

function eqPresetNameError(name, exclude){
  const n = String(name == null ? '' : name).trim();
  if (!n) return 'Enter a preset name.';
  if (n.length > 60) return 'Use 60 characters or fewer.';
  if (isBuiltInEqPreset(n) || n === EQ_CUSTOM_LABEL) return `"${n}" is reserved by a built-in preset.`;
  if (eqCustomPresets.some(p => p.name === n && p.name !== exclude)) return 'A preset with that name already exists.';
  return '';
}

function sanitizeEqBands(bands){
  if (!Array.isArray(bands) || bands.length !== EQ_BANDS.length) return null;
  if (!bands.every(v => Number.isFinite(Number(v)))) return null;
  return bands.map(clampEqDb);
}

function loadEqState(){
  try{
    const raw = localStorage.getItem(EQ_KEY);
    if (!raw) return;
    const data = JSON.parse(raw);
    if (!data || data.v !== 1) return;
    const bands = sanitizeEqBands(data.bands);
    if (bands) eqState.bands = bands;
    if (Number.isFinite(Number(data.preamp))) eqState.preamp = clampEqDb(data.preamp);
    if (Number.isFinite(Number(data.bass))) eqState.bass = clampEqDb(data.bass);
    if (Array.isArray(data.customPresets)){
      const seen = new Set();
      eqCustomPresets = [];
      for (const p of data.customPresets){
        if (!p || typeof p.name !== 'string') continue;
        const name = p.name.trim();
        if (eqPresetNameError(name, name) || seen.has(name)) continue;
        const pb = sanitizeEqBands(p.bands);
        if (!pb) continue;
        seen.add(name);
        const preset = {name, bands: pb, preamp: clampEqDb(p.preamp)};
        const pbass = Number.isFinite(Number(p.bass)) ? clampEqDb(p.bass) : 0;
        if (pbass !== 0) preset.bass = pbass;
        eqCustomPresets.push(preset);
      }
    }
    const name = typeof data.preset === 'string' ? data.preset : EQ_CUSTOM_LABEL;
    eqState.preset = name === EQ_CUSTOM_LABEL || isBuiltInEqPreset(name) || findCustomEqPreset(name) ? name : EQ_CUSTOM_LABEL;
  }catch(e){console.warn('Could not load equalizer settings', e)}
}

function persistEqState(){
  try{
    localStorage.setItem(EQ_KEY, JSON.stringify({
      v: 1, bands: eqState.bands.slice(), preamp: eqState.preamp, bass: eqState.bass, preset: eqState.preset,
      customPresets: eqCustomPresets.map(p => ({...p, bands: p.bands.slice()}))
    }));
  }catch(e){console.warn('Could not save equalizer settings', e)}
}

function getAudioContextCtor(){
  if (typeof globalThis === 'undefined') return null;
  return globalThis.AudioContext || globalThis.webkitAudioContext || null;
}

function resumeAudioContext(){
  if (!audioCtx || typeof audioCtx.resume !== 'function') return;
  if (audioCtx.state === 'suspended'){
    try{
      const p = audioCtx.resume();
      if (p && p.catch) p.catch(e => console.warn('Could not resume audio context', e));
    }catch(e){console.warn('Could not resume audio context', e)}
  }
}

function setEqParam(param, target, now, immediate){
  if (!param) return;
  if (immediate || typeof param.setTargetAtTime !== 'function'){param.value = target; return}
  try{
    if (typeof param.cancelAndHoldAtTime === 'function') param.cancelAndHoldAtTime(now);
    else if (typeof param.cancelScheduledValues === 'function') param.cancelScheduledValues(now);
  }catch(e){}
  try{param.setTargetAtTime(target, now, EQ_SMOOTH_TIME)}catch(e){param.value = target}
}

function applyEqualizerToGraph(immediate = false){
  if (!audioCtx) return;
  const now = typeof audioCtx.currentTime === 'number' ? audioCtx.currentTime : 0;
  if (preampNode) setEqParam(preampNode.gain, dbToGain(eqState.preamp), now, immediate);
  if (bassNode) setEqParam(bassNode.gain, clampEqDb(eqState.bass), now, immediate);
  for (let i = 0; i < eqFilters.length; i++) setEqParam(eqFilters[i].gain, filterGainDb(eqState.bands[i]), now, immediate);
}

function ensureAudioGraph(){
  if (audioCtx){resumeAudioContext(); return audioCtx}
  if (eqGraphFailed) return null;
  const Ctor = getAudioContextCtor();
  if (!Ctor){eqGraphFailed = true; eqUnavailable = true; updateEqSupportUI(); return null}
  try{
    audioCtx = new Ctor();
    audioSource = audioCtx.createMediaElementSource(au);
    preampNode = audioCtx.createGain();
    preampNode.gain.value = dbToGain(eqState.preamp);
    bassNode = audioCtx.createBiquadFilter();
    bassNode.type = 'lowshelf';
    bassNode.frequency.value = EQ_BASS_FREQ;
    bassNode.Q.value = 0.707;
    bassNode.gain.value = clampEqDb(eqState.bass);
    eqFilters = EQ_BANDS.map((band, i) => {
      const f = audioCtx.createBiquadFilter();
      f.type = band.type;
      f.frequency.value = band.freq;
      f.Q.value = band.q;
      f.gain.value = filterGainDb(eqState.bands[i]);
      return f;
    });
    limiterNode = audioCtx.createDynamicsCompressor ? audioCtx.createDynamicsCompressor() : null;
    if (limiterNode){
      limiterNode.threshold.value = -1;
      limiterNode.knee.value = 0;
      limiterNode.ratio.value = 20;
      limiterNode.attack.value = 0.003;
      limiterNode.release.value = 0.25;
    }
    audioSource.connect(preampNode);
    preampNode.connect(bassNode);
    let prev = bassNode;
    for (const f of eqFilters){prev.connect(f); prev = f}
    if (limiterNode){prev.connect(limiterNode); limiterNode.connect(audioCtx.destination)}
    else prev.connect(audioCtx.destination);
    eqUnavailable = false;
    if (typeof localStorage !== 'undefined'){
      try{
        const outId = localStorage.getItem('simple.output') || '';
        if (outId && typeof audioCtx.setSinkId === 'function'){
          const p = audioCtx.setSinkId(outId);
          if (p && p.catch) p.catch(e => console.warn('Could not switch equalizer output', e));
        }
      }catch(e){}
    }
    resumeAudioContext();
    updateEqSupportUI();
    return audioCtx;
  }catch(e){
    console.warn('Could not initialize Web Audio equalizer', e);
    eqGraphFailed = true; eqUnavailable = true;
    try{if (audioSource && audioCtx && audioCtx.destination) audioSource.connect(audioCtx.destination)}catch(_){}
    audioCtx = null; audioSource = null; preampNode = null; bassNode = null; limiterNode = null; eqFilters = [];
    updateEqSupportUI();
    return null;
  }
}

async function applyEqualizerSinkId(id){
  if (!audioCtx || typeof audioCtx.setSinkId !== 'function') return;
  try{await audioCtx.setSinkId(id || '')}catch(e){console.warn('Could not switch equalizer output', e)}
}

function applyEqualizerBand(index, value, opts = {}){
  if (!Number.isInteger(index) || index < 0 || index >= EQ_BANDS.length) return false;
  const v = clampEqDb(value);
  eqState.bands[index] = v;
  if (opts.markCustom !== false) eqState.preset = EQ_CUSTOM_LABEL;
  if (audioCtx && eqFilters[index]){
    const now = typeof audioCtx.currentTime === 'number' ? audioCtx.currentTime : 0;
    setEqParam(eqFilters[index].gain, filterGainDb(v), now, opts.immediate === true);
  }
  if (opts.persist !== false) persistEqState();
  if (typeof document !== 'undefined') syncEqualizerUI();
  return v;
}

function setEqualizerPreamp(value, opts = {}){
  const v = clampEqDb(value);
  eqState.preamp = v;
  if (opts.markCustom !== false) eqState.preset = EQ_CUSTOM_LABEL;
  if (audioCtx && preampNode){
    const now = typeof audioCtx.currentTime === 'number' ? audioCtx.currentTime : 0;
    setEqParam(preampNode.gain, dbToGain(v), now, opts.immediate === true);
  }
  if (opts.persist !== false) persistEqState();
  if (typeof document !== 'undefined') syncEqualizerUI();
  return v;
}

function applyEqualizerBass(value, opts = {}){
  const v = clampEqDb(value);
  eqState.bass = v;
  if (opts.markCustom !== false) eqState.preset = EQ_CUSTOM_LABEL;
  if (audioCtx && bassNode){
    const now = typeof audioCtx.currentTime === 'number' ? audioCtx.currentTime : 0;
    setEqParam(bassNode.gain, v, now, opts.immediate === true);
  }
  if (opts.persist !== false) persistEqState();
  if (typeof document !== 'undefined') syncEqualizerUI();
  return v;
}

function applyEqualizerPreset(name){
  if (name === EQ_CUSTOM_LABEL){
    eqState.preset = EQ_CUSTOM_LABEL;
    persistEqState();
    if (typeof document !== 'undefined') syncEqualizerUI();
    return true;
  }
  let values = null;
  if (isBuiltInEqPreset(name)) values = EQ_BUILTIN_PRESETS[name];
  else {const custom = findCustomEqPreset(name); if (custom) values = custom}
  if (!values) return false;
  eqState.bands = Array.from({length: EQ_BANDS.length}, (_, i) => clampEqDb(values.bands[i] ?? 0));
  eqState.preamp = clampEqDb(values.preamp ?? 0);
  eqState.bass = clampEqDb(values.bass ?? 0);
  eqState.preset = name;
  applyEqualizerToGraph(false);
  persistEqState();
  if (typeof document !== 'undefined') syncEqualizerUI();
  return true;
}

function resetEqualizer(){
  eqState.bands = new Array(EQ_BANDS.length).fill(0);
  eqState.preamp = 0;
  eqState.bass = 0;
  eqState.preset = 'Flat';
  applyEqualizerToGraph(false);
  persistEqState();
  if (typeof document !== 'undefined') syncEqualizerUI();
}

function saveCustomEqPreset(name){
  const clean = typeof name === 'string' ? name.trim() : '';
  const error = eqPresetNameError(clean, null);
  if (error) return {ok: false, error};
  const preset = {name: clean, bands: eqState.bands.map(clampEqDb), preamp: clampEqDb(eqState.preamp)};
  if (eqState.bass !== 0) preset.bass = clampEqDb(eqState.bass);
  eqCustomPresets.push(preset);
  eqState.preset = clean;
  persistEqState();
  if (typeof document !== 'undefined'){refreshEqualizerPresetSelect(); syncEqualizerUI()}
  return {ok: true, preset};
}

function renameCustomEqPreset(oldName, newName){
  const i = eqCustomPresets.findIndex(p => p.name === oldName);
  if (i < 0) return {ok: false, error: 'Preset not found.'};
  const clean = typeof newName === 'string' ? newName.trim() : '';
  const error = eqPresetNameError(clean, oldName);
  if (error) return {ok: false, error};
  if (clean === oldName) return {ok: true, preset: eqCustomPresets[i]};
  eqCustomPresets[i] = {...eqCustomPresets[i], name: clean};
  if (eqState.preset === oldName) eqState.preset = clean;
  persistEqState();
  if (typeof document !== 'undefined'){refreshEqualizerPresetSelect(); syncEqualizerUI()}
  return {ok: true, preset: eqCustomPresets[i]};
}

function deleteCustomEqPreset(name){
  const i = eqCustomPresets.findIndex(p => p.name === name);
  if (i < 0) return {ok: false, error: 'Preset not found.'};
  const [preset] = eqCustomPresets.splice(i, 1);
  if (eqState.preset === name) eqState.preset = EQ_CUSTOM_LABEL;
  persistEqState();
  if (typeof document !== 'undefined'){refreshEqualizerPresetSelect(); syncEqualizerUI()}
  return {ok: true, preset};
}

/* ---- UI ---- */
function eqPresetOptionsHtml(){
  let html = EQ_BUILTIN_ORDER.map(n => `<option value="${esc(n)}">${esc(n)}</option>`).join('');
  html += `<option value="${EQ_CUSTOM_LABEL}">${EQ_CUSTOM_LABEL}</option>`;
  if (eqCustomPresets.length) html += `<optgroup label="Saved presets">${eqCustomPresets.map(p => `<option value="${esc(p.name)}">${esc(p.name)}</option>`).join('')}</optgroup>`;
  return html;
}

function refreshEqualizerPresetSelect(){
  if (typeof document === 'undefined') return;
  const sel = document.getElementById('eqPreset');
  if (!sel) return;
  sel.innerHTML = eqPresetOptionsHtml();
  sel.value = eqState.preset;
  if (!sel.value) sel.value = EQ_CUSTOM_LABEL;
}

function updateEqSupportUI(){
  if (typeof document === 'undefined') return;
  const notice = document.getElementById('eqUnsupported');
  if (notice) notice.hidden = !eqUnavailable;
  if (eqUnavailable){
    document.querySelectorAll('.eq-slider, #eqPreamp, #eqBass, #eqReset').forEach(el => {el.disabled = true});
  }
}

function syncEqualizerUI(){
  if (typeof document === 'undefined') return;
  const sel = document.getElementById('eqPreset');
  if (sel){
    sel.value = eqState.preset;
    if (!sel.value) sel.value = EQ_CUSTOM_LABEL;
  }
  const pre = document.getElementById('eqPreamp'), preVal = document.getElementById('eqPreampVal');
  if (pre){pre.value = eqState.preamp; pre.setAttribute('aria-valuetext', eqAriaDb(eqState.preamp))}
  if (preVal) preVal.textContent = formatEqDb(eqState.preamp);
  const bass = document.getElementById('eqBass'), bassVal = document.getElementById('eqBassVal');
  if (bass){bass.value = eqState.bass; bass.setAttribute('aria-valuetext', eqAriaDb(eqState.bass))}
  if (bassVal) bassVal.textContent = formatEqDb(eqState.bass);
  document.querySelectorAll('.eq-slider').forEach(el => {
    const i = +el.dataset.eqBand;
    if (!Number.isInteger(i) || i < 0 || i >= EQ_BANDS.length) return;
    const v = eqState.bands[i];
    el.value = v; el.setAttribute('aria-valuetext', eqAriaDb(v)); el.title = `${EQ_BANDS[i].freq} Hz (${eqAriaDb(v)})`;
    const out = document.getElementById(`eqVal${i}`); if (out) out.textContent = formatEqDb(v);
  });
  const custom = isCustomEqPresetSelected();
  const rename = document.getElementById('eqRename'), del = document.getElementById('eqDelete');
  if (rename){rename.disabled = !custom; rename.setAttribute('aria-disabled', String(!custom))}
  if (del){del.disabled = !custom; del.setAttribute('aria-disabled', String(!custom))}
  updateEqSupportUI();
}

function uniqueEqPresetName(){
  const base = 'My preset';
  if (!eqPresetNameError(base, null)) return base;
  for (let i = 2; i < 1000; i++){
    const n = `${base} ${i}`;
    if (!eqPresetNameError(n, null)) return n;
  }
  return base;
}

function askEqPresetName(title, initial, exclude){
  const dialog = document.getElementById('eqPresetDialog');
  const form = document.getElementById('eqPresetForm');
  const input = document.getElementById('eqPresetInput');
  const err = document.getElementById('eqPresetErr');
  const cancel = document.getElementById('eqPresetCancel');
  const titleEl = document.getElementById('eqPresetDialogTitle');
  if (!dialog || !form || !input || !cancel) return Promise.resolve(null);
  titleEl.textContent = title;
  input.value = initial || '';
  input.removeAttribute('aria-invalid');
  err.textContent = ''; err.hidden = true;
  return new Promise(resolve => {
    let result = null;
    const finish = value => {result = value; if (dialog.open) dialog.close()};
    const showErr = msg => {err.textContent = msg; err.hidden = false; input.setAttribute('aria-invalid', 'true'); input.focus()};
    const submit = e => {
      e.preventDefault();
      const msg = eqPresetNameError(input.value, exclude);
      if (msg){showErr(msg); return}
      finish(input.value.trim());
    };
    const onInput = () => {err.textContent = ''; err.hidden = true; input.removeAttribute('aria-invalid')};
    const cancelClick = () => finish(null);
    const cancelKey = e => {e.preventDefault(); finish(null)};
    const closed = () => {
      form.removeEventListener('submit', submit); cancel.removeEventListener('click', cancelClick);
      input.removeEventListener('input', onInput); dialog.removeEventListener('cancel', cancelKey);
      resolve(result);
    };
    form.addEventListener('submit', submit); cancel.addEventListener('click', cancelClick);
    input.addEventListener('input', onInput); dialog.addEventListener('cancel', cancelKey);
    dialog.addEventListener('close', closed, {once: true});
    dialog.showModal(); input.focus(); input.select();
  });
}

function bindEqualizerUI(root){
  root.querySelectorAll('.eq-slider').forEach(el => {
    el.addEventListener('input', () => {applyEqualizerBand(+el.dataset.eqBand, +el.value)});
  });
  const pre = root.querySelector('#eqPreamp');
  if (pre) pre.addEventListener('input', () => setEqualizerPreamp(+pre.value));
  const bass = root.querySelector('#eqBass');
  if (bass) bass.addEventListener('input', () => applyEqualizerBass(+bass.value));
  const sel = root.querySelector('#eqPreset');
  if (sel) sel.addEventListener('change', () => {
    if (!applyEqualizerPreset(sel.value)){console.warn('Unknown equalizer preset', sel.value); syncEqualizerUI()}
  });
  const reset = root.querySelector('#eqReset');
  if (reset) reset.addEventListener('click', () => resetEqualizer());
  const save = root.querySelector('#eqSave');
  if (save) save.addEventListener('click', async () => {
    const name = await askEqPresetName('Save preset', uniqueEqPresetName(), null);
    if (!name) return;
    const res = saveCustomEqPreset(name);
    if (!res.ok) console.warn('Could not save preset:', res.error);
  });
  const rename = root.querySelector('#eqRename');
  if (rename) rename.addEventListener('click', async () => {
    const oldName = eqState.preset;
    if (!isCustomEqPresetSelected()) return;
    const name = await askEqPresetName('Rename preset', oldName, oldName);
    if (!name || name === oldName) return;
    const res = renameCustomEqPreset(oldName, name);
    if (!res.ok) console.warn('Could not rename preset:', res.error);
  });
  const del = root.querySelector('#eqDelete');
  if (del) del.addEventListener('click', () => {
    if (!isCustomEqPresetSelected()) return;
    const res = deleteCustomEqPreset(eqState.preset);
    if (!res.ok) console.warn('Could not delete preset:', res.error);
  });
}

function renderEqualizer(m){
  const bandsHtml = EQ_BANDS.map((b, i) => {
    const v = eqState.bands[i];
    return `<div class="eq-band">
      <output class="eq-db" id="eqVal${i}" for="eqBand${i}">${esc(formatEqDb(v))}</output>
      <div class="eq-slider-wrap"><input type="range" id="eqBand${i}" class="eq-slider" data-eq-band="${i}" min="${EQ_MIN}" max="${EQ_MAX}" step="0.5" value="${v}" aria-label="${b.freq} Hz" aria-valuetext="${esc(eqAriaDb(v))}" title="${b.freq} Hz" autocomplete="off"></div>
      <label class="eq-freq" for="eqBand${i}" title="${b.freq} Hz">${esc(b.label)}</label>
    </div>`;
  }).join('');
  m.innerHTML = `<div class="inner eq-view">
    <div class="eq-head">
      <div><h1>Equalizer</h1><p class="meta">Ten-band graphic equalizer with bass control, applied to every track.</p></div>
      <button class="btn sec sm" id="eqReset" type="button">Reset to flat</button>
    </div>
    <section class="eq-panel" aria-label="Equalizer controls">
      <div class="eq-toolbar">
        <label class="eq-preset-label" for="eqPreset"><span>Preset</span><select id="eqPreset" class="pick eq-preset-select" aria-label="Equalizer preset">${eqPresetOptionsHtml()}</select></label>
        <div class="eq-preset-actions">
          <button class="btn sec sm" id="eqSave" type="button">Save as…</button>
          <button class="btn sec sm" id="eqRename" type="button">Rename</button>
          <button class="btn sec sm" id="eqDelete" type="button">Delete</button>
        </div>
      </div>
      <div class="eq-tone">
        <div class="eq-preamp-row">
          <label for="eqPreamp">Preamp</label>
          <input type="range" id="eqPreamp" class="eq-preamp" min="${EQ_MIN}" max="${EQ_MAX}" step="0.5" value="${eqState.preamp}" aria-valuetext="${esc(eqAriaDb(eqState.preamp))}">
          <output id="eqPreampVal" for="eqPreamp">${esc(formatEqDb(eqState.preamp))}</output>
        </div>
        <div class="eq-preamp-row eq-bass-row">
          <label for="eqBass">Bass</label>
          <input type="range" id="eqBass" class="eq-bass" min="${EQ_MIN}" max="${EQ_MAX}" step="0.5" value="${eqState.bass}" aria-valuetext="${esc(eqAriaDb(eqState.bass))}" title="Bass low shelf (${EQ_BASS_FREQ} Hz)">
          <output id="eqBassVal" for="eqBass">${esc(formatEqDb(eqState.bass))}</output>
        </div>
      </div>
      <div class="eq-bands" role="group" aria-label="Frequency bands in hertz">${bandsHtml}</div>
      <p class="meta hint eq-hint">Bands: ${EQ_BANDS.map(b => b.freq >= 1000 ? (b.freq / 1000) + ' kHz' : b.freq + ' Hz').join(', ')}. Bass is a low shelf at ${EQ_BASS_FREQ} Hz. Drag sliders or use arrow keys; changes apply immediately.</p>
      <p class="meta hint eq-unsupported" id="eqUnsupported" hidden>Web Audio is not available here, so equalizer processing is disabled.</p>
    </section>
  </div>`;
  bindEqualizerUI(m);
  syncEqualizerUI();
}

/* ---- introspection helpers (used by tests and diagnostics) ---- */
function getEqualizerGraph(){
  return {context: audioCtx, source: audioSource, preamp: preampNode, bass: bassNode, filters: eqFilters, limiter: limiterNode, unavailable: eqUnavailable, failed: eqGraphFailed};
}
function getEqualizerState(){
  return {
    bands: eqState.bands.slice(), preamp: eqState.preamp, bass: eqState.bass, preset: eqState.preset,
    customPresets: eqCustomPresets.map(p => ({...p, bands: p.bands.slice()}))
  };
}

/* ---- boot ---- */
loadEqState();
eqUnavailable = !getAudioContextCtor();
if (typeof au !== 'undefined' && au && au.addEventListener){
  au.addEventListener('play', () => {const ctx = ensureAudioGraph(); if (ctx) resumeAudioContext()});
}
if (typeof document !== 'undefined' && document.addEventListener){
  const unlockAudio = () => {const ctx = ensureAudioGraph(); if (ctx) resumeAudioContext()};
  document.addEventListener('pointerdown', unlockAudio, {capture: true, passive: true});
  document.addEventListener('keydown', unlockAudio, {capture: true});
}
