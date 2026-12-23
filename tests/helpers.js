const fs = require('fs');
const path = require('path');
const vm = require('vm');

const SRC = path.join(__dirname, '..', 'src', 'js');

function createStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: k => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => { map.set(k, String(v)); },
    removeItem: k => { map.delete(k); },
    clear: () => map.clear(),
    dump: () => Object.fromEntries(map)
  };
}

function makeClassList() {
  const set = new Set();
  return {
    add: (...c) => c.forEach(x => set.add(x)),
    remove: (...c) => c.forEach(x => set.delete(x)),
    toggle: (c, force) => {
      const on = force === undefined ? !set.has(c) : !!force;
      on ? set.add(c) : set.delete(c);
      return on;
    },
    contains: c => set.has(c)
  };
}

function makeElement(id = '') {
  const attrs = new Map();
  const el = {
    id,
    dataset: {},
    style: {setProperty() {}, removeProperty() {}},
    classList: makeClassList(),
    innerHTML: '',
    textContent: '',
    value: '',
    title: '',
    hidden: false,
    disabled: false,
    open: false,
    attributes: attrs,
    addEventListener() {},
    removeEventListener() {},
    setAttribute(k, v) { attrs.set(k, String(v)); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    removeAttribute(k) { attrs.delete(k); },
    querySelector() { return null; },
    querySelectorAll() { return []; },
    closest() { return null; },
    focus() {},
    select() {},
    click() {},
    showModal() { this.open = true; },
    close() { this.open = false; },
    getBoundingClientRect() { return {top: 0, left: 0, bottom: 0, right: 0, width: 0, height: 0}; }
  };
  return el;
}

function makeAudioElement() {
  const el = makeElement('au');
  const handlers = new Map();
  let src = '';
  Object.assign(el, {
    paused: true,
    ended: false,
    volume: 1,
    muted: false,
    currentTime: 0,
    duration: 120,
    readyState: 1,
    error: null,
    playCalls: 0,
    pauseCalls: 0,
    addEventListener(ev, fn, opts) {
      if (!handlers.has(ev)) handlers.set(ev, []);
      handlers.get(ev).push({fn, once: !!(opts && opts.once)});
    },
    removeEventListener(ev, fn) {
      const list = handlers.get(ev) || [];
      handlers.set(ev, list.filter(h => h.fn !== fn));
    },
    dispatch(ev) {
      const list = (handlers.get(ev) || []).slice();
      for (const h of list) {
        if (h.once) this.removeEventListener(ev, h.fn);
        h.fn({type: ev});
      }
    },
    play() {
      this.playCalls++;
      this.paused = false;
      this.ended = false;
      if (typeof this.onplay === 'function') this.onplay();
      return Promise.resolve();
    },
    pause() {
      this.pauseCalls++;
      const wasPaused = this.paused;
      this.paused = true;
      if (!wasPaused && typeof this.onpause === 'function') this.onpause();
    },
    load() {},
    removeAttribute(k) { if (k === 'src') this.src = ''; }
  });
  Object.defineProperty(el, 'src', {
    get() { return src; },
    set(v) { src = String(v); this.currentTime = 0; this.ended = false; }
  });
  return el;
}

function makeTrack(p, name, dur = 200) {
  const parts = p.split('/');
  return {
    path: p,
    name: name || parts.pop().replace(/\.[^.]+$/, ''),
    dir: {path: p.split('/').slice(0, -1).join('/') || 'Root', name: p.split('/')[0] || 'Root'},
    dur,
    meta: null
  };
}

function loadScript(ctx, file) {
  const code = fs.readFileSync(path.join(SRC, file), 'utf8');
  vm.runInContext(code, ctx, {filename: file});
}

function plain(v) {
  return JSON.parse(JSON.stringify(v));
}

function flush() {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function createQueueContext(options = {}) {
  const storage = options.storage || createStorage();
  const elements = new Map();
  const element = sel => {
    if (!elements.has(sel)) elements.set(sel, sel === '#au' ? makeAudioElement() : makeElement(sel));
    return elements.get(sel);
  };
  const document = {
    hidden: false,
    body: makeElement('body'),
    documentElement: makeElement('html'),
    querySelector(sel) { return element(sel); },
    querySelectorAll() { return []; },
    getElementById(id) { return element('#' + id); },
    addEventListener() {},
    removeEventListener() {}
  };
  const context = {
    console,
    document,
    localStorage: storage,
    URL: {
      createObjectURL: () => 'blob:test',
      revokeObjectURL() {}
    },
    CSS: {escape: s => String(s).replace(/["\\]/g, '\\$&')},
    alert() {},
    addEventListener() {},
    removeEventListener() {},
    setTimeout,
    clearTimeout,
    Host: {url: async t => 'blob:test/' + t.path},
    syncNowArtist() {},
    syncCurrentFavorite() {},
    paintCovers() {},
    renderCard() {},
    session() {},
    renderLyrics() {},
    getMeta: async t => (t.info ||= {})
  };
  context.globalThis = context;
  const ctx = vm.createContext(context);
  loadScript(ctx, 'state.js');
  loadScript(ctx, 'player.js');
  loadScript(ctx, 'queue.js');
  const tracks = options.tracks || [
    makeTrack('Album/one.mp3', 'One', 180),
    makeTrack('Album/two.mp3', 'Two', 200),
    makeTrack('Album/three.mp3', 'Three', 220),
    makeTrack('Album/four.mp3', 'Four', 240)
  ];
  context.__tracks = tracks;
  context.__storage = storage;
  ctx.__tracks = tracks;
  ctx.__storage = storage;
  ctx.__elements = elements;
  const run = code => vm.runInContext(code, ctx);
  return {ctx, run, storage, tracks, elements, au: element('#au'), document};
}

function createEqualizerContext(options = {}) {
  const storage = options.storage || createStorage();
  const auHandlers = new Map();
  const au = {
    addEventListener(ev, fn) {
      if (!auHandlers.has(ev)) auHandlers.set(ev, []);
      auHandlers.get(ev).push(fn);
    },
    removeEventListener() {},
    dispatch(ev) { (auHandlers.get(ev) || []).slice().forEach(fn => fn({type: ev})); }
  };
  const context = {
    console,
    localStorage: storage,
    au,
    esc: options.esc || (s => String(s).replace(/[&<>"']/g, ch => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[ch]))),
    CSS: {escape: s => String(s).replace(/["\\]/g, '\\$&')}
  };
  if (options.audioContext !== undefined) context.AudioContext = options.audioContext;
  else context.AudioContext = options.FakeAudioContext || FakeAudioContext;
  if (options.document !== undefined) context.document = options.document;
  context.globalThis = context;
  const ctx = vm.createContext(context);
  loadScript(ctx, 'eq.js');
  const run = code => vm.runInContext(code, ctx);
  return {ctx, run, storage, au};
}

class FakeParam {
  constructor(value = 0) {
    this.value = value;
    this.calls = [];
  }
  setTargetAtTime(target, start, tc) {
    this.calls.push({type: 'setTargetAtTime', target, start, tc});
    this.value = target;
  }
  cancelAndHoldAtTime(t) {
    this.calls.push({type: 'cancelAndHoldAtTime', t});
  }
  cancelScheduledValues(t) {
    this.calls.push({type: 'cancelScheduledValues', t});
  }
  setValueAtTime(value, t) {
    this.calls.push({type: 'setValueAtTime', value, t});
    this.value = value;
  }
}

class FakeNode {
  constructor(context) {
    this.context = context;
    this.connections = [];
  }
  connect(dest) {
    this.connections.push(dest);
    return dest;
  }
  disconnect() {}
}

class FakeGainNode extends FakeNode {
  constructor(context) {
    super(context);
    this.gain = new FakeParam(1);
  }
}

class FakeBiquadFilterNode extends FakeNode {
  constructor(context) {
    super(context);
    this.type = 'lowpass';
    this.frequency = new FakeParam(350);
    this.Q = new FakeParam(1);
    this.gain = new FakeParam(0);
  }
}

class FakeDynamicsCompressorNode extends FakeNode {
  constructor(context) {
    super(context);
    this.threshold = new FakeParam(-24);
    this.knee = new FakeParam(30);
    this.ratio = new FakeParam(12);
    this.attack = new FakeParam(0.003);
    this.release = new FakeParam(0.25);
  }
}

class FakeAudioContext {
  static instances = [];
  constructor() {
    FakeAudioContext.instances.push(this);
    this.state = 'suspended';
    this.currentTime = 0;
    this.destination = {isDestination: true};
    this.sources = [];
    this.resumeCalls = 0;
    this.sinkIds = [];
  }
  createMediaElementSource(el) {
    const node = new FakeNode(this);
    node.mediaElement = el;
    this.sources.push(node);
    return node;
  }
  createGain() { return new FakeGainNode(this); }
  createBiquadFilter() { return new FakeBiquadFilterNode(this); }
  createDynamicsCompressor() { return new FakeDynamicsCompressorNode(this); }
  resume() {
    this.resumeCalls++;
    this.state = 'running';
    return Promise.resolve();
  }
  setSinkId(id) {
    this.sinkIds.push(id);
    this.sinkId = id;
    return Promise.resolve();
  }
}

module.exports = {
  SRC,
  createStorage,
  createQueueContext,
  createEqualizerContext,
  makeTrack,
  plain,
  flush,
  FakeAudioContext,
  FakeParam
};
