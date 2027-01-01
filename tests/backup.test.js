const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), path = require('path'), vm = require('vm');

test('backup skips passwords and rejects a damaged file without writing', () => {
  const map = new Map([['simple.theme', 'dark'], ['simple.net.pass', 'x'], ['other', '1']]);
  const localStorage = { get length() { return map.size }, key: i => [...map.keys()][i], getItem: k => map.get(k) ?? null, setItem: (k, v) => map.set(k, String(v)) };
  const c = vm.createContext({ localStorage });
  vm.runInContext(fs.readFileSync(path.join(__dirname, '../src/js/backup.js'), 'utf8'), c);
  const saved = vm.runInContext('backupText()', c);
  assert.deepEqual(Object.keys(JSON.parse(saved).data), ['simple.theme']);
  c.bad = JSON.stringify({ app: 'simple', data: { 'simple.theme': 'light', 'simple.playlists': '{}' } });
  assert.throws(() => vm.runInContext('backupRestore(bad)', c));
  assert.equal(map.get('simple.theme'), 'dark');
});
