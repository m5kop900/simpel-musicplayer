const test = require('node:test'), assert = require('node:assert'), fs = require('fs'), os = require('os'), path = require('path');
const { createServer, download } = require('../share-server.js');

test('password, range and download', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'share-')), file = path.join(dir, 'a.mp3');
  fs.writeFileSync(file, '0123456789');
  const s = createServer({ tracks: [{ path: file, title: 'a' }], password: 'p w' });
  await new Promise(r => s.listen(0, '127.0.0.1', r));
  t.after(() => { s.closeAllConnections(); s.close(); fs.rmSync(dir, { recursive: true, force: true }) });
  const base = `http://127.0.0.1:${s.address().port}/api`;
  assert.equal((await fetch(`${base}/library`)).status, 401);
  const r = await fetch(`${base}/track/0?key=p%20w`, { headers: { Range: 'bytes=2-4' } });
  assert.equal(r.status, 206); assert.equal(await r.text(), '234');
  const saved = await download(`${base}/track/0?key=p%20w`, '../x.mp3', path.join(dir, 'out'));
  assert.equal(path.dirname(saved), path.join(dir, 'out')); assert.equal(fs.readFileSync(saved, 'utf8'), '0123456789');
});
