// Read-ahead cache tests against a local fake server. Run with `npm test`.
const { test, after } = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const cache = require('../electron/streamCache.cjs');

Object.assign(cache.timing, { idle: 300, stall: 500, retry: [50, 100, 200] });

const MB = 1024 * 1024;
const byteAt = (i) => (i * 31 + (i >> 8)) & 255;
const servers = [];
after(() => {
  cache.clearAll();
  servers.forEach((s) => (s.closeAllConnections(), s.close()));
});

/** Serves `size` patterned bytes. `opts.hook(req, res, start, n)` may answer the nth request itself. */
async function serve(size, opts = {}) {
  const body = Buffer.alloc(size);
  for (let i = 0; i < size; i++) body[i] = byteAt(i);
  const state = { requests: 0, sent: 0, starts: [] };
  const srv = http.createServer((req, res) => {
    const start = Number(/bytes=(\d+)/.exec(req.headers.range || '')?.[1] || 0);
    state.requests++;
    state.auth = req.headers.authorization;
    state.starts.push(start);
    if (opts.hook?.(req, res, start, state.requests, body)) return;
    res.writeHead(206, { 'content-range': `bytes ${start}-${size - 1}/${size}`, 'content-length': size - start, 'content-type': 'video/mp4' });
    res.end(body.subarray(start));
  });
  servers.push(srv);
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  state.port = srv.address().port;
  cache.allow(`http://127.0.0.1:${state.port}`, 'secret');
  state.url = `manubrium-stream://cache/?mb=${opts.mb || 16}&u=${encodeURIComponent(`http://127.0.0.1:${srv.address().port}/v.mp4`)}`;
  return state;
}
const open = async (s, from = 0) => {
  const res = await cache.handle(new Request(s.url, { headers: { range: `bytes=${from}-` } }));
  return { res, reader: res.body?.getReader() };
};
async function readAll(reader, from, max = Infinity) {
  let pos = from;
  while (pos - from < max) {
    const { done, value } = await reader.read();
    if (done) break;
    for (let i = 0; i < value.length; i += 997) assert.equal(value[i], byteAt(pos + i), `byte ${pos + i}`);
    pos += value.length;
  }
  return pos;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const partial = (res, body, start, bytes) => {
  res.writeHead(206, { 'content-range': `bytes ${start}-${body.length - 1}/${body.length}`, 'content-length': body.length - start });
  res.write(body.subarray(start, start + bytes));
};

test('reads only servers it was told about', async () => {
  for (const u of ['http://127.0.0.1:1/x', 'file:///etc/passwd', 'nonsense', '']) {
    const res = await cache.handle(new Request(`manubrium-stream://cache/?u=${encodeURIComponent(u)}`));
    assert.equal(res.status, 403, u);
  }
  assert.throws(() => cache.allow('file:///c:/', 'x'));
});

test('delivers the whole file intact', { concurrency: true }, async () => {
  const s = await serve(20 * MB);
  const { reader } = await open(s);
  assert.equal(await readAll(reader, 0), 20 * MB);
  assert.equal(s.auth, 'secret');
});

test('all timing cases', { concurrency: true }, async (t) => {
  await Promise.all([
    t.test('a pause longer than the idle limit keeps the buffer', async () => {
      const s = await serve(60 * MB);
      const { reader } = await open(s);
      const pos = await readAll(reader, 0, MB);
      await sleep(600);
      cache.sweep();
      assert.equal(await readAll(reader, pos), 60 * MB);
      assert.equal(s.requests, 1);
    }),
    t.test('reconnects where it left off after a drop', async () => {
      const s = await serve(8 * MB, {
        hook: (_q, res, start, n, body) => {
          if (n === 2) return res.writeHead(503).end(), true;
          if (n !== 1) return false;
          partial(res, body, start, 3 * MB);
          setTimeout(() => res.destroy(), 300);
          return true;
        },
      });
      const { reader } = await open(s);
      assert.equal(await readAll(reader, 0), 8 * MB);
      assert.equal(s.requests, 3);
      assert.ok(s.starts[2] > 0);
    }),
    t.test('recovers when the server goes silent', async () => {
      const s = await serve(4 * MB, { hook: (_q, res, start, n, body) => n === 1 && (partial(res, body, start, MB), true) });
      const { reader } = await open(s);
      assert.equal(await readAll(reader, 0), 4 * MB);
      assert.equal(s.requests, 2);
    }),
    t.test('a failed connection is not remembered', async () => {
      const s = await serve(MB, { hook: (_q, res, _s, n) => n === 1 && (res.writeHead(500).end(), true) });
      assert.equal((await open(s)).res.status, 502);
      const { res, reader } = await open(s);
      assert.equal(res.status, 206);
      assert.equal(await readAll(reader, 0), MB);
    }),
  ]);
});

test('an abandoned download stops, and its data is reused when seeking back', async () => {
  let sent = 0;
  const size = 40 * MB;
  const s = await serve(size, {
    mb: 32,
    hook: (_q, res, start, n, body) => {
      if (n !== 1) return false;
      partial(res, body, start, 0);
      const t = setInterval(() => {
        if (res.destroyed) return clearInterval(t);
        if (res.write(body.subarray(start + sent, start + sent + 256 * 1024))) sent += 256 * 1024;
        else sent += 256 * 1024;
        if (start + sent >= size) clearInterval(t), res.end();
      }, 10);
      return true;
    },
  });
  const a = await open(s);
  await readAll(a.reader, 0, MB);
  await a.reader.cancel();
  await sleep(100);
  const held = cache.stats().heldBytes;
  await sleep(400);
  assert.ok(cache.stats().heldBytes - held <= 256 * 1024, 'kept downloading with no reader');
  const b = await open(s, 0);
  await readAll(b.reader, 0, 2 * MB);
  assert.equal(s.requests, 1);
  await b.reader.cancel();
  await sleep(400);
  cache.sweep();
  assert.equal(cache.stats(), null, 'an idle window nobody reads should be freed');
});

test('closing playback ends a waiting read without reconnecting', async () => {
  const s = await serve(4 * MB, { hook: (_q, res, start, _n, body) => (partial(res, body, start, 1000), true) });
  const { reader } = await open(s);
  await readAll(reader, 0, 1000);
  const pending = reader.read();
  await sleep(50);
  cache.clearAll();
  await assert.rejects(pending);
  await sleep(700);
  assert.equal(s.requests, 1);
});
