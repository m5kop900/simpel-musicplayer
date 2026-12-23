const test = require('node:test');
const assert = require('node:assert/strict');
const {createEqualizerContext, createStorage, FakeAudioContext, plain} = require('./helpers');

function eqState(c) {
  return plain(c.run('getEqualizerState()'));
}

test('equalizer builds a 10-band Web Audio graph wired to the audio element', () => {
  const c = createEqualizerContext();
  const ctx = c.run('ensureAudioGraph()');
  assert.ok(ctx);
  assert.equal(c.run('getEqualizerGraph().context === ensureAudioGraph()'), true);
  assert.equal(FakeAudioContext.instances.length, 1);
  const ac = FakeAudioContext.instances[0];
  assert.equal(ac.resumeCalls, 1);
  assert.equal(ac.sources.length, 1);
  assert.equal(ac.sources[0].mediaElement, c.au);
  assert.deepEqual(plain(c.run(`getEqualizerGraph().filters.map(f => ({type: f.type, freq: f.frequency.value, q: f.Q.value, gain: f.gain.value}))`)), [
    {type: 'lowshelf', freq: 31, q: 0.707, gain: 0},
    {type: 'peaking', freq: 62, q: 1.4, gain: 0},
    {type: 'peaking', freq: 125, q: 1.4, gain: 0},
    {type: 'peaking', freq: 250, q: 1.4, gain: 0},
    {type: 'peaking', freq: 500, q: 1.4, gain: 0},
    {type: 'peaking', freq: 1000, q: 1.4, gain: 0},
    {type: 'peaking', freq: 2000, q: 1.4, gain: 0},
    {type: 'peaking', freq: 4000, q: 1.4, gain: 0},
    {type: 'peaking', freq: 8000, q: 1.4, gain: 0},
    {type: 'highshelf', freq: 16000, q: 0.707, gain: 0}
  ]);
  assert.equal(c.run('getEqualizerGraph().preamp.gain.value'), 1);
  assert.deepEqual(plain(c.run(`(() => {const b = getEqualizerGraph().bass; return {type: b.type, freq: b.frequency.value, q: b.Q.value, gain: b.gain.value}})()`)), {
    type: 'lowshelf', freq: 100, q: 0.707, gain: 0
  });
  const limiter = c.run(`(() => {const l = getEqualizerGraph().limiter; return {threshold: l.threshold.value, knee: l.knee.value, ratio: l.ratio.value, attack: l.attack.value, release: l.release.value}})()`);
  assert.deepEqual(plain(limiter), {threshold: -1, knee: 0, ratio: 20, attack: 0.003, release: 0.25});
  // source -> preamp -> bass shelf -> 10 bands -> limiter -> destination
  assert.equal(c.run('getEqualizerGraph().source.connections[0] === getEqualizerGraph().preamp'), true);
  assert.equal(c.run('getEqualizerGraph().preamp.connections[0] === getEqualizerGraph().bass'), true);
  assert.equal(c.run('getEqualizerGraph().bass.connections[0] === getEqualizerGraph().filters[0]'), true);
  for (let i = 0; i < 9; i++) {
    assert.equal(c.run(`getEqualizerGraph().filters[${i}].connections[0] === getEqualizerGraph().filters[${i + 1}]`), true);
  }
  assert.equal(c.run('getEqualizerGraph().filters[9].connections[0] === getEqualizerGraph().limiter'), true);
  assert.equal(c.run('getEqualizerGraph().limiter.connections[0] === getEqualizerGraph().context.destination'), true);
});

test('bands and preamp update the live graph smoothly in the correct units', () => {
  const c = createEqualizerContext();
  c.run('ensureAudioGraph()');
  FakeAudioContext.instances.at(-1).currentTime = 2;
  assert.equal(c.run('applyEqualizerBand(0, 6)'), 6);
  assert.equal(c.run('applyEqualizerBand(5, -4.5)'), -4.5);
  const band0 = c.run('getEqualizerGraph().filters[0].gain');
  assert.equal(band0.value, 6, 'biquad gain must be in dB, not linear gain');
  assert.ok(band0.calls.some(call => call.type === 'cancelAndHoldAtTime' && call.t === 2));
  assert.ok(band0.calls.some(call => call.type === 'setTargetAtTime' && call.target === 6 && call.start === 2 && call.tc === 0.02));
  assert.equal(c.run('getEqualizerGraph().filters[5].gain.value'), -4.5);

  assert.equal(c.run('setEqualizerPreamp(6)'), 6);
  assert.equal(c.run('getEqualizerGraph().preamp.gain.value'), Math.pow(10, 6 / 20));
  assert.ok(c.run('getEqualizerGraph().preamp.gain.calls.some(call => call.type === "setTargetAtTime" && call.target === Math.pow(10, 6/20) && call.tc === 0.02)'));

  // Out-of-range values are clamped to ±12 dB; non-finite values fall back to 0.
  assert.equal(c.run('applyEqualizerBand(1, 40)'), 12);
  assert.equal(c.run('applyEqualizerBand(2, -99)'), -12);
  assert.equal(c.run('applyEqualizerBand(3, "nonsense")'), 0);
  assert.equal(c.run('setEqualizerPreamp(50)'), 12);
  assert.equal(c.run('applyEqualizerBand(99, 3)'), false);
  assert.equal(c.run('applyEqualizerBand(1.5, 3)'), false);

  // Changes are persisted immediately.
  const saved = JSON.parse(c.storage.getItem('simple.eq.v1'));
  assert.equal(saved.v, 1);
  assert.deepEqual(saved.bands, [6, 12, -12, 0, 0, -4.5, 0, 0, 0, 0]);
  assert.equal(saved.preamp, 12);
  assert.equal(saved.preset, 'Custom');
});

test('all 12 required presets exist, apply correctly and reset returns to flat', () => {
  const c = createEqualizerContext();
  c.run('ensureAudioGraph()');
  const ac = FakeAudioContext.instances.at(-1);
  const expected = ['Flat', 'Bass Boost', 'Bass Reducer', 'Treble Boost', 'Treble Reducer', 'Vocal', 'Acoustic', 'Rock', 'Metal', 'Electronic', 'Classical', 'Custom'];
  const names = plain(c.run('EQ_BUILTIN_ORDER.concat([EQ_CUSTOM_LABEL])'));
  assert.deepEqual(names, expected);

  for (const name of expected.slice(0, 11)) {
    assert.equal(c.run(`applyEqualizerPreset(${JSON.stringify(name)})`), true);
    const s = eqState(c);
    assert.equal(s.preset, name);
    assert.equal(s.bands.length, 10);
    assert.ok(s.bands.every(v => v >= -12 && v <= 12));
    assert.ok(s.preamp >= -12 && s.preamp <= 12);
    assert.equal(s.bass, 0);
    assert.deepEqual(plain(c.run('getEqualizerGraph().filters.map(f => f.gain.value)')), s.bands, 'graph gains must match preset values in dB');
    assert.equal(c.run('getEqualizerGraph().preamp.gain.value'), Math.pow(10, s.preamp / 20));
    assert.equal(c.run('getEqualizerGraph().bass.gain.value'), 0);
  }

  assert.equal(c.run('applyEqualizerPreset("Bass Boost")'), true);
  let s = eqState(c);
  assert.deepEqual(s.bands, [8, 6, 4, 1, 0, 0, 0, 0, 0, 0]);
  assert.equal(s.preamp, -2);
  // Switching presets during playback must use smooth parameter changes, never reset the graph.
  const callsBefore = ac.sources.length;
  assert.ok(c.run('getEqualizerGraph().filters[0].gain.calls.some(call => call.type === "setTargetAtTime")'));
  assert.equal(ac.sources.length, callsBefore);

  // Unknown names are rejected without changing the active preset.
  assert.equal(c.run('applyEqualizerPreset("Does Not Exist")'), false);
  assert.equal(eqState(c).preset, 'Bass Boost');

  c.run('resetEqualizer()');
  s = eqState(c);
  assert.equal(s.preset, 'Flat');
  assert.deepEqual(s.bands, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(s.preamp, 0);
  assert.equal(c.run('getEqualizerGraph().preamp.gain.value'), 1);
  assert.deepEqual(plain(c.run('getEqualizerGraph().filters.map(f => f.gain.value)')), [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);

  // Editing a band marks the preset as Custom.
  c.run('applyEqualizerPreset("Rock")');
  c.run('applyEqualizerBand(4, 3.5)');
  s = eqState(c);
  assert.equal(s.preset, 'Custom');
  assert.equal(s.bands[4], 3.5);
});

test('bass control is a smoothed low shelf saved, recalled by presets and reset', () => {
  const storage = createStorage();
  const c = createEqualizerContext({storage});
  c.run('ensureAudioGraph()');
  const ac = FakeAudioContext.instances.at(-1);
  ac.currentTime = 2;

  assert.equal(c.run('applyEqualizerBass(5)'), 5);
  assert.equal(eqState(c).bass, 5);
  assert.equal(eqState(c).preset, 'Custom');
  const bass = c.run('getEqualizerGraph().bass.gain');
  assert.equal(bass.value, 5, 'bass shelf gain must be in dB');
  assert.ok(bass.calls.some(call => call.type === 'cancelAndHoldAtTime' && call.t === 2));
  assert.ok(bass.calls.some(call => call.type === 'setTargetAtTime' && call.target === 5 && call.start === 2 && call.tc === 0.02));
  assert.equal(JSON.parse(storage.getItem('simple.eq.v1')).bass, 5);

  // Values clamp to ±12 dB; non-finite values fall back to 0.
  assert.equal(c.run('applyEqualizerBass(40)'), 12);
  assert.equal(c.run('applyEqualizerBass(-99)'), -12);
  assert.equal(c.run('applyEqualizerBass("nonsense")'), 0);
  assert.equal(c.run('getEqualizerGraph().bass.gain.value'), 0);

  // Presets reset bass to 0; Reset to flat also clears bass.
  c.run('applyEqualizerBass(4); applyEqualizerPreset("Rock")');
  assert.equal(eqState(c).bass, 0);
  assert.equal(c.run('getEqualizerGraph().bass.gain.value'), 0);
  c.run('applyEqualizerBass(-3); resetEqualizer()');
  assert.equal(eqState(c).bass, 0);
  assert.equal(eqState(c).preset, 'Flat');
  assert.equal(c.run('getEqualizerGraph().bass.gain.value'), 0);

  // Custom presets capture non-zero bass and restore it in a fresh session.
  c.run('applyEqualizerBass(3.5); applyEqualizerBand(1, 2); saveCustomEqPreset("Warm Bass")');
  const saved = JSON.parse(storage.getItem('simple.eq.v1'));
  assert.equal(saved.bass, 3.5);
  assert.equal(saved.customPresets.find(p => p.name === 'Warm Bass').bass, 3.5);
  c.run('applyEqualizerBass(-2); applyEqualizerPreset("Warm Bass")');
  assert.equal(eqState(c).bass, 3.5);
  assert.equal(eqState(c).preset, 'Warm Bass');

  const c2 = createEqualizerContext({storage});
  c2.run('ensureAudioGraph()');
  assert.equal(eqState(c2).bass, 3.5);
  assert.equal(c2.run('getEqualizerGraph().bass.gain.value'), 3.5);
  c2.run('applyEqualizerPreset("Warm Bass")');
  assert.equal(eqState(c2).bass, 3.5);

  // Older saved data without bass loads as flat; out-of-range bass clamps.
  const oldStorage = createStorage();
  oldStorage.setItem('simple.eq.v1', JSON.stringify({v: 1, bands: [1, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0, preset: 'Custom'}));
  assert.equal(eqState(createEqualizerContext({storage: oldStorage})).bass, 0);
  const loudStorage = createStorage();
  loudStorage.setItem('simple.eq.v1', JSON.stringify({v: 1, bands: Array(10).fill(0), preamp: 0, bass: 99, preset: 'Custom'}));
  assert.equal(eqState(createEqualizerContext({storage: loudStorage})).bass, 12);
});

test('custom presets can be saved, renamed, deleted and restored with validation', () => {
  const storage = createStorage();
  const c = createEqualizerContext({storage});
  c.run('applyEqualizerBand(0, 5); applyEqualizerBand(9, -3); setEqualizerPreamp(-2)');

  assert.equal(c.run('saveCustomEqPreset("")').ok, false);
  assert.equal(c.run('saveCustomEqPreset("   ")').ok, false);
  assert.equal(c.run('saveCustomEqPreset("x".repeat(61))').ok, false);
  assert.equal(c.run('saveCustomEqPreset("Flat")').ok, false);
  assert.equal(c.run('saveCustomEqPreset("Custom")').ok, false);

  let res = plain(c.run('saveCustomEqPreset("  My Curve  ")'));
  assert.equal(res.ok, true);
  assert.equal(res.preset.name, 'My Curve');
  assert.equal(eqState(c).preset, 'My Curve');
  assert.deepEqual(res.preset.bands, [5, 0, 0, 0, 0, 0, 0, 0, 0, -3]);
  assert.equal(res.preset.preamp, -2);

  // Duplicate names are rejected.
  assert.equal(c.run('saveCustomEqPreset("My Curve")').ok, false);
  // The saved snapshot is independent of later slider edits.
  c.run('applyEqualizerBand(0, -4)');
  assert.equal(c.run('applyEqualizerPreset("My Curve")'), true);
  assert.equal(eqState(c).bands[0], 5);
  assert.equal(eqState(c).preset, 'My Curve');

  // Renaming validates and updates the selection.
  assert.equal(c.run('renameCustomEqPreset("Missing", "Other")').ok, false);
  assert.equal(c.run('renameCustomEqPreset("My Curve", "Flat")').ok, false);
  res = plain(c.run('renameCustomEqPreset("My Curve", "Club")'));
  assert.equal(res.ok, true);
  assert.equal(eqState(c).preset, 'Club');
  assert.equal(c.run('renameCustomEqPreset("Missing", "Other")').ok, false);

  // Saved to localStorage and restored in a fresh session, including custom list and active selection.
  const saved = JSON.parse(storage.getItem('simple.eq.v1'));
  assert.equal(saved.preset, 'Club');
  assert.deepEqual(saved.customPresets, [{name: 'Club', bands: [5, 0, 0, 0, 0, 0, 0, 0, 0, -3], preamp: -2}]);

  const c2 = createEqualizerContext({storage});
  let s2 = eqState(c2);
  assert.equal(s2.preset, 'Club');
  assert.deepEqual(s2.bands, [5, 0, 0, 0, 0, 0, 0, 0, 0, -3]);
  assert.equal(s2.preamp, -2);
  assert.deepEqual(s2.customPresets.map(p => p.name), ['Club']);
  assert.equal(c2.run('applyEqualizerPreset("Club")'), true);

  // Apply a built-in, then delete the custom preset: current values stay, selection falls back to Custom.
  c2.run('applyEqualizerPreset("Club"); deleteCustomEqPreset("Club")');
  s2 = eqState(c2);
  assert.equal(s2.preset, 'Custom');
  assert.deepEqual(s2.customPresets, []);
  assert.equal(c2.run('applyEqualizerPreset("Club")'), false);
  assert.equal(c2.run('deleteCustomEqPreset("Club")').ok, false);
});

test('saved equalizer settings and corrupted storage are handled defensively', () => {
  const storage = createStorage();
  storage.setItem('simple.eq.v1', JSON.stringify({
    v: 1,
    bands: [20, -20, 1, 2, 3, 4, 5, 6, 7, 'bad'],
    preamp: 99,
    preset: 'Custom',
    customPresets: [
      {name: 'Valid', bands: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], preamp: -15},
      {name: 'Flat', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0},
      {name: 'Valid', bands: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0], preamp: 0},
      {name: 'Bad bands', bands: [1, 2], preamp: 0},
      null
    ]
  }));
  const c = createEqualizerContext({storage});
  const s = eqState(c);
  // Invalid band array causes the entire band list to be ignored (stays flat); preamp is clamped.
  assert.deepEqual(s.bands, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(s.preamp, 12);
  assert.equal(s.preset, 'Custom');
  assert.deepEqual(s.customPresets, [{name: 'Valid', bands: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], preamp: -12}]);

  storage.setItem('simple.eq.v1', '{broken json');
  const c2 = createEqualizerContext({storage});
  assert.deepEqual(eqState(c2).bands, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(eqState(c2).preset, 'Flat');

  storage.setItem('simple.eq.v1', JSON.stringify({v: 99, bands: [5, 5, 5, 5, 5, 5, 5, 5, 5, 5]}));
  const c3 = createEqualizerContext({storage});
  assert.deepEqual(eqState(c3).bands, [0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
});

test('audio unlock on user gesture, play event and missing Web Audio support', () => {
  const listeners = new Map();
  const document = {
    addEventListener(ev, fn) { if (!listeners.has(ev)) listeners.set(ev, []); listeners.get(ev).push(fn); },
    removeEventListener() {},
    getElementById() { return null; },
    querySelectorAll() { return []; }
  };
  const c = createEqualizerContext({document});
  const before = FakeAudioContext.instances.length;
  // First user gesture creates and resumes the context before playback starts.
  (listeners.get('pointerdown') || []).forEach(fn => fn({}));
  assert.equal(FakeAudioContext.instances.length, before + 1);
  assert.equal(FakeAudioContext.instances.at(-1).resumeCalls, 1);
  // A subsequent play event reuses the same context.
  c.au.dispatch('play');
  assert.equal(FakeAudioContext.instances.length, before + 1);
  assert.ok(FakeAudioContext.instances.at(-1).resumeCalls >= 1);

  // Without AudioContext, the module degrades safely and keeps settings functional.
  const c2 = createEqualizerContext({audioContext: null});
  c2.ctx.AudioContext = undefined;
  assert.equal(c2.run('ensureAudioGraph()'), null);
  assert.equal(c2.run('getEqualizerGraph().unavailable'), true);
  assert.equal(c2.run('getEqualizerGraph().failed'), true);
  assert.equal(c2.run('applyEqualizerBand(0, 4)'), 4);
  assert.equal(c2.run('applyEqualizerPreset("Vocal")'), true);
  assert.equal(eqState(c2).preset, 'Vocal');
});

test('output device selection is forwarded to the AudioContext', async () => {
  const storage = createStorage();
  storage.setItem('simple.output', 'device-2');
  const c = createEqualizerContext({storage});
  c.run('ensureAudioGraph()');
  const ac = FakeAudioContext.instances.at(-1);
  await Promise.resolve();
  assert.equal(ac.sinkIds.at(-1), 'device-2');
  await c.run('applyEqualizerSinkId("")');
  assert.equal(ac.sinkIds.at(-1), '');
});

test('equalizer UI renders accessible controls and all preset options', () => {
  const elements = new Map();
  const getEl = id => {
    if (!elements.has(id)) elements.set(id, {
      id, value: '', innerHTML: '', textContent: '', hidden: false, disabled: false,
      dataset: {}, attrs: new Map(),
      setAttribute(k, v) { this.attrs.set(k, String(v)); },
      getAttribute(k) { return this.attrs.get(k) || null; },
      addEventListener() {}, removeEventListener() {}
    });
    return elements.get(id);
  };
  const document = {
    addEventListener() {},
    removeEventListener() {},
    getElementById: getEl,
    querySelectorAll() { return []; }
  };
  const c = createEqualizerContext({document});
  const root = {
    innerHTML: '',
    querySelectorAll() { return []; },
    querySelector() { return null; }
  };
  c.ctx.__root = root;
  c.run('renderEqualizer(__root)');
  const html = root.innerHTML;
  assert.match(html, /Ten-band graphic equalizer/);
  assert.match(html, /id="eqReset"/);
  assert.match(html, /id="eqPreset"/);
  assert.equal((html.match(/class="eq-slider"/g) || []).length, 10);
  assert.equal((html.match(/type="range"/g) || []).length, 12, '10 bands plus preamp plus bass');
  assert.match(html, /min="-12" max="12" step="0.5"/);
  assert.match(html, /data-eq-band="0"/);
  assert.match(html, /data-eq-band="9"/);
  assert.match(html, /aria-label="31 Hz"/);
  assert.match(html, /aria-label="16000 Hz"/);
  assert.match(html, /aria-valuetext="0 dB"/);
  // 11 built-ins + Custom = 12 preset choices.
  const selectHtml = html.match(/<select[^>]*id="eqPreset"[\s\S]*?<\/select>/)[0];
  assert.equal((selectHtml.match(/<option /g) || []).length, 12);
  for (const name of ['Flat', 'Bass Boost', 'Bass Reducer', 'Treble Boost', 'Treble Reducer', 'Vocal', 'Acoustic', 'Rock', 'Metal', 'Electronic', 'Classical', 'Custom']) {
    assert.ok(selectHtml.includes(`>${name}</option>`), `missing preset option ${name}`);
  }
  assert.match(html, /id="eqPreamp"/);
  assert.match(html, /id="eqBass"/);
  assert.match(html, /<label for="eqBass">Bass<\/label>/);
  assert.match(html, /id="eqBassVal"/);
  assert.match(html, /Bass is a low shelf at 100 Hz/);
  assert.match(html, /id="eqSave"/);
  assert.match(html, /id="eqRename"/);
  assert.match(html, /id="eqDelete"/);
});
