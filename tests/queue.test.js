const test = require('node:test');
const assert = require('node:assert/strict');
const {createQueueContext, createStorage, plain, flush} = require('./helpers');

function snapshot(c) {
  return plain(c.run(`({
    ids: queue.map(e => e.id),
    paths: queue.map(e => e.path),
    names: queue.map(e => e.name),
    unavailable: queue.map(e => !!e.unavailable),
    baseIds: base.map(e => e.id),
    pos: queuePos,
    cur: cur ? cur.path : null,
    curName: cur ? cur.name : null,
    src: au.src,
    paused: au.paused
  })`));
}

test('add, remove and clear queue entries', async () => {
  const c = createQueueContext();
  c.run(`setQueue([__tracks[0]], __tracks[0]); queueAdd([__tracks[1], __tracks[2]])`);
  let s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/one.mp3', 'Album/two.mp3', 'Album/three.mp3']);
  assert.equal(s.pos, 0);

  await flush();
  const idTwo = c.run('queue[1].id');
  c.run(`queueRemove(${JSON.stringify(idTwo)})`);
  s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/one.mp3', 'Album/three.mp3']);
  assert.equal(s.pos, 0);

  c.run('queueClear()');
  s = snapshot(c);
  assert.deepEqual(s.paths, []);
  assert.equal(s.pos, -1);
  assert.equal(s.cur, null);
  assert.equal(s.paused, true);
  assert.equal(s.src, '');

  const persisted = JSON.parse(c.storage.getItem('simple.queue.v1'));
  assert.deepEqual(persisted.entries, []);
});

test('Play Next inserts at the start of upcoming tracks and keeps order', () => {
  const c = createQueueContext();
  c.run(`setQueue([__tracks[0], __tracks[1]], __tracks[0])`);
  c.run(`queueAdd([__tracks[2]], 'next')`);
  assert.deepEqual(snapshot(c).paths, ['Album/one.mp3', 'Album/three.mp3', 'Album/two.mp3']);

  c.run(`queueAdd([__tracks[3], __tracks[1]], 'next')`);
  assert.deepEqual(snapshot(c).paths, [
    'Album/one.mp3', 'Album/four.mp3', 'Album/two.mp3', 'Album/three.mp3', 'Album/two.mp3'
  ]);
  assert.equal(snapshot(c).pos, 0);

  // With no active track, Play Next goes to the very beginning of the queue.
  c.run(`setQueue([__tracks[1], __tracks[2]], null); queueAdd([__tracks[0]], 'next')`);
  assert.deepEqual(snapshot(c).paths, ['Album/one.mp3', 'Album/two.mp3', 'Album/three.mp3']);
  assert.equal(snapshot(c).pos, -1);
});

test('reordering updates order and keeps the active entry tracked', () => {
  const c = createQueueContext();
  c.run(`setQueue([__tracks[0], __tracks[1], __tracks[2]], __tracks[1])`);
  assert.equal(snapshot(c).pos, 1);

  c.run('queueMove(2, 0)');
  let s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/three.mp3', 'Album/one.mp3', 'Album/two.mp3']);
  assert.equal(s.pos, 2);
  assert.equal(s.paths[s.pos], 'Album/two.mp3');
  assert.deepEqual(s.baseIds, s.ids);

  c.run('queueMove(2, 0)');
  s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/two.mp3', 'Album/three.mp3', 'Album/one.mp3']);
  assert.equal(s.pos, 0);
  assert.equal(s.paths[s.pos], 'Album/two.mp3');
  assert.equal(c.run('queueMove(0, 99)'), true);
  assert.equal(c.run('queueMove(-1, 0)'), false);
});

test('allows intentional duplicates and can dedupe explicitly', () => {
  const c = createQueueContext();
  c.run(`setQueue([__tracks[0]], __tracks[0]); queueAdd([__tracks[0]]); queueAdd([__tracks[0]])`);
  let s = snapshot(c);
  assert.equal(s.ids.length, 3);
  assert.deepEqual(s.paths, ['Album/one.mp3', 'Album/one.mp3', 'Album/one.mp3']);
  assert.equal(new Set(s.ids).size, 3);

  c.run(`queueAdd([__tracks[1]], {dedupe: true}); queueAdd([__tracks[1]], {dedupe: true})`);
  s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/one.mp3', 'Album/one.mp3', 'Album/one.mp3', 'Album/two.mp3']);

  const secondId = c.run('queue[1].id');
  c.run(`queueRemove(${JSON.stringify(secondId)})`);
  s = snapshot(c);
  assert.equal(s.ids.length, 3);
  assert.equal(new Set(s.ids).size, 3);
});

test('automatic advancement, skipping, previous and queue exhaustion', async () => {
  const c = createQueueContext();
  await c.run(`play(__tracks[0], [__tracks[0], __tracks[1]])`);
  let s = snapshot(c);
  assert.equal(s.cur, 'Album/one.mp3');
  assert.equal(s.pos, 0);
  assert.equal(s.paused, false);

  c.run('au.onended()');
  await flush();
  s = snapshot(c);
  assert.equal(s.cur, 'Album/two.mp3');
  assert.equal(s.pos, 1);

  // Last track ends with repeat off: stays on last track, no crash, no wrap.
  c.run('au.onended()');
  await flush();
  s = snapshot(c);
  assert.equal(s.cur, 'Album/two.mp3');
  assert.equal(s.pos, 1);
  assert.equal(c.run('step(1)'), false);

  // Previous returns to the earlier queued track.
  c.run('au.currentTime = 0; step(-1)');
  await flush();
  s = snapshot(c);
  assert.equal(s.cur, 'Album/one.mp3');
  assert.equal(s.pos, 0);

  // Previous button restarts after 3 seconds instead of changing track.
  await c.run('play(__tracks[1], [__tracks[0], __tracks[1]]); au.currentTime = 5; $("#prev").onclick()');
  await flush();
  assert.equal(c.run('au.currentTime'), 0);
  assert.equal(snapshot(c).cur, 'Album/two.mp3');

  // Repeat all wraps from the last track to the first.
  c.run('rep = 1; step(1)');
  await flush();
  s = snapshot(c);
  assert.equal(s.cur, 'Album/one.mp3');
  assert.equal(s.pos, 0);

  // Repeat one restarts the same track without reloading another track.
  await c.run('rep = 2; play(__tracks[1], [__tracks[0], __tracks[1]]); au.currentTime = 12; au.onended()');
  await flush();
  s = snapshot(c);
  assert.equal(s.cur, 'Album/two.mp3');
  assert.equal(c.run('au.currentTime'), 0);
  assert.equal(s.paused, false);

  // Empty queue is handled gracefully.
  c.run('queueClear()');
  assert.equal(c.run('step(1)'), false);
  assert.equal(c.run('step(-1)'), false);
  c.run('$("#play").onclick()');
  assert.equal(snapshot(c).cur, null);
});

test('duplicate queue entries each advance independently', async () => {
  const c = createQueueContext();
  await c.run(`play(__tracks[0], [__tracks[0], __tracks[0], __tracks[1]])`);
  assert.equal(snapshot(c).pos, 0);
  assert.equal(snapshot(c).cur, 'Album/one.mp3');

  c.run('au.onended()');
  await flush();
  let s = snapshot(c);
  assert.equal(s.pos, 1);
  assert.equal(s.cur, 'Album/one.mp3');

  c.run('au.onended()');
  await flush();
  s = snapshot(c);
  assert.equal(s.pos, 2);
  assert.equal(s.cur, 'Album/two.mp3');
});

test('removing the currently playing track advances or stops safely', async () => {
  const c = createQueueContext();
  await c.run('play(__tracks[0], [__tracks[0], __tracks[1], __tracks[2]])');
  await flush();

  let id = c.run('queue[0].id');
  c.run(`queueRemoveEntry(${JSON.stringify(id)})`);
  await flush();
  let s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/two.mp3', 'Album/three.mp3']);
  assert.equal(s.cur, 'Album/two.mp3');
  assert.equal(s.pos, 0);
  assert.equal(s.paused, false);

  // Removing an upcoming track keeps the current track untouched.
  const upcomingId = c.run('queue[1].id');
  c.run(`queueRemoveEntry(${JSON.stringify(upcomingId)})`);
  await flush();
  s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/two.mp3']);
  assert.equal(s.cur, 'Album/two.mp3');
  assert.equal(s.pos, 0);

  // Removing the last remaining (active) track stops playback and leaves an empty queue.
  id = c.run('queue[0].id');
  c.run(`queueRemoveEntry(${JSON.stringify(id)})`);
  await flush();
  s = snapshot(c);
  assert.deepEqual(s.paths, []);
  assert.equal(s.pos, -1);
  assert.equal(s.cur, null);
  assert.equal(s.paused, true);

  // Removing the final track when earlier history remains stops playback cleanly.
  await c.run('play(__tracks[0], [__tracks[0], __tracks[1]])');
  await flush();
  await c.run('play(__tracks[1])');
  await flush();
  const lastId = c.run('queue[1].id');
  c.run(`queueRemoveEntry(${JSON.stringify(lastId)})`);
  await flush();
  s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/one.mp3']);
  assert.equal(s.pos, -1);
  assert.equal(s.cur, null);
  assert.equal(s.paused, true);
});

test('removing the active track skips unavailable upcoming entries', async () => {
  const c = createQueueContext();
  await c.run('play(__tracks[0], [__tracks[0], __tracks[1], __tracks[2]])');
  await flush();
  c.run('queue[1].track = null; queue[1].unavailable = true');
  const id = c.run('queue[0].id');
  c.run(`queueRemoveEntry(${JSON.stringify(id)})`);
  await flush();
  const s = snapshot(c);
  assert.deepEqual(s.paths, ['Album/two.mp3', 'Album/three.mp3']);
  assert.deepEqual(s.unavailable, [true, false]);
  assert.equal(s.cur, 'Album/three.mp3');
  assert.equal(s.pos, 1);
});

test('queue persistence, restoration and unavailable tracks', async () => {
  const storage = createStorage();
  const c1 = createQueueContext({storage});
  await c1.run('play(__tracks[0], [__tracks[0], __tracks[1], __tracks[2]])');
  await flush();
  c1.run('au.currentTime = 42.5; persistQueue()');
  const saved = JSON.parse(storage.getItem('simple.queue.v1'));
  assert.equal(saved.v, 1);
  assert.deepEqual(saved.entries.map(e => e.path), ['Album/one.mp3', 'Album/two.mp3', 'Album/three.mp3']);
  assert.equal(saved.pos, 0);
  assert.equal(saved.time, 42.5);
  assert.equal(saved.playing, true);

  // New session: the middle file was deleted from the library.
  const c2 = createQueueContext({storage});
  c2.run('lib = {all: [__tracks[0], __tracks[2]], nodes: {}, root: {}}');
  const restored = plain(c2.run('queueRestore()'));
  assert.equal(restored.time, 42.5);
  assert.equal(restored.pos, 0);
  let s = snapshot(c2);
  assert.deepEqual(s.paths, ['Album/one.mp3', 'Album/two.mp3', 'Album/three.mp3']);
  assert.deepEqual(s.unavailable, [false, true, false]);
  assert.equal(s.cur, 'Album/one.mp3');

  await c2.run(`restoreQueuePlayback(${JSON.stringify(restored)})`);
  await flush();
  s = snapshot(c2);
  assert.equal(s.cur, 'Album/one.mp3');
  assert.equal(s.src, 'blob:test/Album/one.mp3');
  assert.equal(c2.run('au.currentTime'), 42.5);
  assert.equal(s.paused, true); // never autoplays a restored session

  // Next skips the unavailable entry and continues with the next available track.
  c2.run('step(1)');
  await flush();
  s = snapshot(c2);
  assert.equal(s.cur, 'Album/three.mp3');
  assert.equal(s.pos, 2);

  // Corrupted JSON is ignored rather than crashing.
  storage.setItem('simple.queue.v1', '{not valid json');
  const c3 = createQueueContext({storage});
  c3.run('lib = {all: __tracks}');
  assert.equal(c3.run('queueRestore()'), null);

  // Malformed entries are filtered and positions are validated.
  storage.setItem('simple.queue.v1', JSON.stringify({
    v: 1,
    entries: [{path: 42}, null, {path: 'Album/one.mp3', name: 'Saved One', artist: 'Artist'}, {path: ''}],
    pos: 99,
    time: 3,
    playing: false
  }));
  const c4 = createQueueContext({storage});
  c4.run('lib = {all: __tracks}');
  const restored4 = plain(c4.run('queueRestore()'));
  s = snapshot(c4);
  assert.deepEqual(s.paths, ['Album/one.mp3']);
  assert.equal(s.names[0], 'Saved One');
  assert.equal(s.pos, -1);
  assert.equal(restored4.time, 3);
});

test('queue row markup shows artwork, metadata, active and next indicators', () => {
  const c = createQueueContext();
  c.run(`__tracks[0].info = {artist: 'Artist One'}; __tracks[1].dur = 65; setQueue([__tracks[0], __tracks[1]], __tracks[0])`);
  const active = c.run('queueRowHtml(queue[0], 0, queue[0].id, queue[1].id)');
  assert.match(active, /class="q-row active"/);
  assert.match(active, /Playing/);
  assert.match(active, /One/);
  assert.match(active, /Artist One/);
  assert.match(active, /3:00/);
  assert.match(active, /data-qremove=/);
  assert.match(active, /class="cov sm q-cov"/);
  assert.match(active, /q-drag/);
  assert.doesNotMatch(active, /Next/);

  const next = c.run('queueRowHtml(queue[1], 1, queue[0].id, queue[1].id)');
  assert.match(next, /class="q-row next"/);
  assert.match(next, /Next/);
  assert.match(next, /1:05/);

  const unavailable = c.run('queueRowHtml({id: "x", path: "Gone/missing.mp3", name: "Gone", duration: 0, track: null, unavailable: true}, 2, queue[0].id, null)');
  assert.match(unavailable, /unavailable/);
  assert.match(unavailable, /Unavailable/);
  assert.match(unavailable, />!<\/div>/);
});

test('unavailable URLs are marked and playback advances or stops safely', async () => {
  const c = createQueueContext();
  const originalUrl = c.ctx.Host.url;
  c.ctx.Host.url = async t => {
    if (t.path === 'Album/two.mp3') throw new Error('missing file');
    return originalUrl(t);
  };
  await c.run('play(__tracks[0], [__tracks[0], __tracks[1], __tracks[2], __tracks[3]])');
  await flush();
  c.run('step(1)');
  await flush();
  let s = snapshot(c);
  assert.deepEqual(s.unavailable, [false, true, false, false]);
  assert.equal(s.cur, 'Album/three.mp3');
  assert.equal(s.pos, 2);
  assert.equal(s.paused, false);

  // Stepping onto another failing track stops cleanly instead of leaving a broken active state.
  c.ctx.Host.url = async () => { throw new Error('offline') };
  c.run('step(1)');
  await flush();
  s = snapshot(c);
  assert.equal(s.cur, null);
  assert.equal(s.pos, -1);
  assert.equal(s.paused, true);
  assert.deepEqual(s.unavailable, [false, true, false, true]);
});

test('media errors skip the failed track and ignored transient errors leave playback alone', async () => {
  const c = createQueueContext();
  await c.run('play(__tracks[0], [__tracks[0], __tracks[1]])');
  await flush();

  // Error code 1 (aborted load) is ignored.
  c.run('au.error = {code: 1}; au.dispatch("error")');
  assert.equal(snapshot(c).cur, 'Album/one.mp3');

  c.run('au.error = {code: 2}; au.dispatch("error")');
  await flush();
  let s = snapshot(c);
  assert.deepEqual(s.unavailable, [true, false]);
  assert.equal(s.cur, 'Album/two.mp3');
  assert.equal(s.pos, 1);
  assert.equal(s.paused, false);

  c.run('au.error = {code: 4}; au.dispatch("error")');
  await flush();
  s = snapshot(c);
  assert.deepEqual(s.unavailable, [true, true]);
  assert.equal(s.cur, null);
  assert.equal(s.pos, -1);
  assert.equal(s.paused, true);
});

test('library resync reconnects restored tracks and marks removed files unavailable', async () => {
  const c = createQueueContext();
  await c.run('play(__tracks[0], [__tracks[0], __tracks[1]])');
  await flush();
  c.run('__tracks[1].name = "Two Renamed"');
  c.run('queueResyncLibrary(new Map([["Album/one.mp3", __tracks[0]], ["Album/two.mp3", __tracks[1]]]))');
  let s = snapshot(c);
  assert.deepEqual(s.unavailable, [false, false]);
  assert.equal(s.names[1], 'Two Renamed');
  c.run('queueResyncLibrary(new Map([["Album/one.mp3", __tracks[0]]]))');
  s = snapshot(c);
  assert.deepEqual(s.unavailable, [false, true]);
  // The currently playing track stays current even if it disappears from the library.
  assert.equal(s.cur, 'Album/one.mp3');
  assert.equal(s.pos, 0);
});

function makeTestRow(id) {
  const badges = {innerHTML: ''};
  const elapsed = {textContent: ''};
  const bar = {style: {}};
  const attrs = new Map();
  const cls = new Set();
  return {
    dataset: {qid: id},
    classList: {
      add: (...c) => c.forEach(x => cls.add(x)),
      remove: (...c) => c.forEach(x => cls.delete(x)),
      toggle: (c, force) => { const on = force === undefined ? !cls.has(c) : !!force; on ? cls.add(c) : cls.delete(c); return on; },
      contains: c => cls.has(c)
    },
    querySelector(sel) {
      if (sel === '.q-badges') return badges;
      if (sel === '.q-elapsed') return elapsed;
      if (sel === '.q-prog i') return bar;
      return null;
    },
    setAttribute(k, v) { attrs.set(k, String(v)); },
    removeAttribute(k) { attrs.delete(k); },
    getAttribute(k) { return attrs.has(k) ? attrs.get(k) : null; },
    _badges: badges,
    _elapsed: elapsed,
    _bar: bar
  };
}

function attachQueuePanel(c) {
  const meta = {textContent: ''};
  const clear = {disabled: true};
  const rows = [];
  const panel = {
    querySelector(sel) {
      if (sel === '.q-meta') return meta;
      if (sel === '[data-qclear]') return clear;
      return null;
    },
    querySelectorAll(sel) { return sel === '.q-row' ? rows : []; }
  };
  const baseQuery = c.document.querySelector;
  c.document.querySelector = function(sel) {
    if (sel === '.q-view' && c.run("view.kind === 'queue' && !q")) return panel;
    return baseQuery.call(c.document, sel);
  };
  return {meta, clear, rows, addRow: id => { const row = makeTestRow(id); rows.push(row); return row; }};
}

test('queue panel updates live for active, next, play/pause, ended, repeat and progress', async () => {
  const c = createQueueContext();
  await c.run("play(__tracks[0], [__tracks[0], __tracks[1]])");
  await flush();

  const panel = attachQueuePanel(c);
  const id0 = c.run('queue[0].id');
  const id1 = c.run('queue[1].id');
  const row0 = panel.addRow(id0), row1 = panel.addRow(id1);
  c.run("view = {kind: 'queue'}; q = ''");
  c.ctx.syncLyrics = () => {};
  c.run('updateQueuePlaybackUI()');

  assert.equal(row0.classList.contains('active'), true);
  assert.equal(row0.classList.contains('next'), false);
  assert.equal(row1.classList.contains('next'), true);
  assert.match(row0._badges.innerHTML, /Playing/);
  assert.doesNotMatch(row0._badges.innerHTML, /Paused|Ended/);
  assert.match(row1._badges.innerHTML, /Next/);
  assert.match(panel.meta.textContent, /2 tracks/);
  assert.match(panel.meta.textContent, /1 up next/);
  assert.equal(panel.clear.disabled, false);
  assert.equal(row0.getAttribute('aria-current'), 'true');
  assert.equal(row1.getAttribute('aria-current'), null);

  // Progress updates live through timeupdate paints.
  c.run('au.duration = 200; au.currentTime = 50; updateQueueProgressUI()');
  assert.equal(row0._bar.style.transform, 'scaleX(0.2500)');
  assert.equal(row0._elapsed.textContent, '0:50');
  assert.equal(row1._bar.style.transform, 'scaleX(0)');
  c.run('au.currentTime = 100; au.dispatch("timeupdate")');
  assert.equal(row0._bar.style.transform, 'scaleX(0.5000)');
  assert.equal(row0._elapsed.textContent, '1:40');

  // Pausing and resuming flips the live state without rebuilding rows.
  c.run('au.pause()');
  assert.equal(row0.classList.contains('active'), true);
  assert.equal(row0.classList.contains('paused'), true);
  assert.match(row0._badges.innerHTML, /Paused/);
  assert.doesNotMatch(row0._badges.innerHTML, /Playing/);
  c.run('startPlayback()');
  assert.equal(row0.classList.contains('paused'), false);
  assert.match(row0._badges.innerHTML, /Playing/);

  // Advancing to the next track moves the active highlight and updates the header.
  c.run('au.onended()');
  await flush();
  assert.equal(row0.classList.contains('active'), false);
  assert.equal(row1.classList.contains('active'), true);
  assert.equal(row1.classList.contains('next'), false);
  assert.match(row1._badges.innerHTML, /Playing/);
  assert.match(panel.meta.textContent, /0 up next/);

  // Repeat all makes the first track the live "Next" indicator.
  c.run('$("#rep").onclick()');
  assert.equal(row0.classList.contains('next'), true);
  assert.match(row0._badges.innerHTML, /Next/);

  // At the end with repeat off the last track remains current but shows ended state.
  c.run('rep = 0; au.ended = true; au.paused = true; au.onended()');
  await flush();
  assert.equal(row1.classList.contains('active'), true);
  assert.equal(row1.classList.contains('ended'), true);
  assert.match(row1._badges.innerHTML, /Ended/);
  assert.doesNotMatch(row1._badges.innerHTML, /Playing|Paused/);
  assert.equal(row1._bar.style.transform, 'scaleX(1.0000)');
});

test('queue badge and title update immediately on track and queue mutations', () => {
  const c = createQueueContext();
  const badge = c.document.getElementById('qCount');
  const btn = c.document.getElementById('queueBtn');

  c.run('setQueue([__tracks[0], __tracks[1]], __tracks[0])');
  assert.equal(badge.hidden, false);
  assert.equal(badge.textContent, '2');
  assert.match(btn.title, /2/);

  c.run('queueAdd([__tracks[2]])');
  assert.equal(badge.textContent, '3');
  assert.match(btn.title, /3/);

  c.run('queueClear()');
  assert.equal(badge.hidden, true);
  assert.equal(badge.textContent, '0');
  assert.equal(btn.title, 'Queue');
});
