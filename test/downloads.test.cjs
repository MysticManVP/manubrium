const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { Downloads, safeName, downloadRoot } = require('../electron/downloads.cjs');
Downloads.fast = true;

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'manubrium-dl-'));
const servers = [];
after(() => {
  servers.forEach((s) => (s.closeAllConnections(), s.close()));
  fs.rmSync(tmp, { recursive: true, force: true });
});
const SIZE = 6 * 1024 * 1024;
const FILE = Buffer.from(Uint8Array.from({ length: SIZE }, (_, i) => (i * 7 + (i >> 9)) & 255));

async function setup(hook) {
  const seen = [];
  const srv = http.createServer((q, r) => {
    const from = Number(/bytes=(\d+)/.exec(q.headers.range || '')?.[1] || 0);
    seen.push({ url: q.url, from, auth: q.headers.authorization, ifRange: q.headers['if-range'] });
    if (hook?.(q, r, from, seen.length)) return;
    if (!q.url.endsWith('/Download')) return r.writeHead(q.url.includes('missing') ? 404 : 200).end('extra');
    r.writeHead(from ? 206 : 200, { 'content-length': SIZE - from, 'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT', ...(from ? { 'content-range': `bytes ${from}-${SIZE - 1}/${SIZE}` } : {}) });
    r.end(FILE.subarray(from));
  });
  servers.push(srv);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const home = fs.mkdtempSync(path.join(tmp, 'x'));
  const server = `http://127.0.0.1:${srv.address().port}`;
  const make = () => new Downloads({ store: path.join(home, 'list.json'), folder: () => path.join(home, 'Videos'), changed: () => {} });
  const dl = make();
  const job = { account: 'a', server, item: { Id: 'm1', Name: 'Movie' }, source: {}, container: 'mkv', title: 'Movie: Part/2?', group: 'Show', extras: [{ part: 'poster', path: '/p.jpg', ext: 'jpg' }, { part: 'sub-3', path: '/missing', ext: 'vtt' }, { part: '../evil', path: '/x', ext: 'x' }] };
  return { dl, make, job, server, seen, home };
}
const until = async (fn) => {
  for (let i = 0; i < 400; i++) {
    if (fn()) return;
    await new Promise((r) => setTimeout(r, 10));
  }
  assert.fail('timed out');
};
const partial = (r, from, bytes) => {
  r.writeHead(from ? 206 : 200, { 'content-length': SIZE - from, 'last-modified': 'Mon, 01 Jan 2024 00:00:00 GMT', ...(from ? { 'content-range': `bytes ${from}-${SIZE - 1}/${SIZE}` } : {}) });
  r.write(FILE.subarray(from, from + bytes));
};

test('safe names', () => {
  assert.equal(safeName('A: B/C\\D?'), 'A B C D');
  assert.equal(safeName('..'), '_');
  assert.equal(safeName('CON'), '_CON');
  assert.equal(safeName('ends. '), 'ends');
});

test('downloads, serves ranges and deletes only its own files', async () => {
  const { dl, job, server, seen, home } = await setup();
  const id = dl.add(job);
  assert.equal(dl.get(id).status, 'waiting');
  dl.signIn('a', server, 'secret');
  await until(() => dl.get(id).status === 'done');
  assert.ok(seen.every((s) => s.auth === 'secret'));
  assert.deepEqual(dl.list()[0].parts.sort(), ['poster', 'video']);
  assert.ok(!JSON.stringify(dl.list()).includes(home.replaceAll('\\', '\\\\')), 'paths must stay out of the page');
  const res = dl.serve(new Request(`manubrium-stream://offline/${id}/video`, { headers: { range: 'bytes=1000-1999' } }));
  assert.equal(res.status, 206);
  assert.deepEqual(Buffer.from(await res.arrayBuffer()), FILE.subarray(1000, 2000));
  for (const bad of [`${id}/../../list.json`, `${id}/constructor`, 'nope/video']) assert.equal(dl.serve(new Request(`manubrium-stream://offline/${bad}`)).status, 404);
  const { dir } = dl.get(id);
  fs.writeFileSync(path.join(dir, 'mine.txt'), 'keep');
  await dl.remove(id);
  assert.deepEqual(fs.readdirSync(dir), ['mine.txt']);
});

test('carries on after a drop, a pause and a restart', async () => {
  let hold = true;
  const s = await setup((q, r, from, n) => {
    if (!q.url.endsWith('/Download')) return false;
    if (from === 0) return partial(r, 0, 2e6), setTimeout(() => r.destroy(), 100), true; // drops
    if (hold) return partial(r, from, 1e6), true; // goes quiet
    return false;
  });
  s.dl.signIn('a', s.server, 'x');
  const id = s.dl.add(s.job);
  await until(() => s.dl.get(id).received >= 3e6);
  s.dl.pause(id);
  await until(() => !s.dl.running);
  hold = false;
  const again = s.make(); // as after restarting the app
  assert.equal(again.get(id).status, 'paused');
  again.signIn('a', s.server, 'x');
  again.resume(id);
  await until(() => again.get(id).status === 'done');
  const d = again.get(id);
  assert.ok(fs.readFileSync(path.join(d.dir, d.file)).equals(FILE));
  assert.equal(s.seen.at(-1).from, 3e6);
  assert.ok(s.seen.at(-1).ifRange);
});

test('the server cannot name a program, and its tokens are not saved', async () => {
  const { dl, make, job, home } = await setup();
  for (const [i, bad] of ['exe', 'lnk', 'HTA', '', null, 'a/b'].entries()) assert.match(dl.get(dl.add({ ...job, item: { Id: `x${i}` }, container: bad })).file, /\.mkv$/);
  assert.match(dl.get(dl.add({ ...job, item: { Id: 'y' }, container: 'MP4' })).file, /\.mp4$/);
  const source = { Id: 's', MediaStreams: [{ DeliveryUrl: '/a.vtt?ApiKey=SECRET&x=1' }, { DeliveryUrl: '/b.vtt?x=1&api_key=SECRET' }], TranscodingUrl: '/m.m3u8?api_key=SECRET' };
  const id = dl.add({ ...job, item: { Id: 'z' }, source });
  assert.deepEqual(dl.get(id).source, { Id: 's', MediaStreams: [{ DeliveryUrl: '/a.vtt?x=1' }, { DeliveryUrl: '/b.vtt?x=1' }], TranscodingUrl: '/m.m3u8' });
  const file = path.join(home, 'list.json');
  assert.ok(!fs.readFileSync(file, 'utf8').includes('SECRET'));
  // lists saved by older versions are cleaned when they are opened
  const old = JSON.parse(fs.readFileSync(file, 'utf8'));
  old.items[0].source = source;
  fs.writeFileSync(file, JSON.stringify(old));
  const again = make();
  again.save();
  assert.ok(!fs.readFileSync(file, 'utf8').includes('SECRET'));
});

test('downloads never go inside the program folder', () => {
  const at = (...p) => path.join(tmp, ...p);
  assert.equal(downloadRoot(at('films'), at('Manubrium')), at('films', 'Manubrium'));
  assert.equal(downloadRoot(at('films', 'Manubrium'), null), at('films', 'Manubrium'));
  assert.equal(downloadRoot(at(), at('Manubrium')), at('Manubrium Downloads'));
  assert.equal(downloadRoot(at('Manubrium'), at('Manubrium')), at('Manubrium Downloads'));
  assert.equal(downloadRoot(at('Manubrium', 'sub'), at('Manubrium')), at('Manubrium Downloads'));
  assert.equal(downloadRoot(at('Manubrium2'), at('Manubrium')), at('Manubrium2', 'Manubrium'));
});

test('says why it stopped', async () => {
  const { dl, job, server } = await setup((q, r) => q.url.endsWith('/Download') && (r.writeHead(403).end(), true));
  dl.signIn('a', server, 'x');
  const id = dl.add(job);
  await until(() => dl.get(id).status === 'error');
  assert.match(dl.get(id).error, /allowed/);
});
