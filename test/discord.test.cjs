const { test } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Discord, activity } = require('../electron/discord.cjs');

test('describes what is playing', () => {
  const a = activity({ title: 'Show', subtitle: 'S1:E2', position: 60, duration: 600 }, 1_000_000);
  assert.deepEqual(a.timestamps, { start: 940_000, end: 1_540_000 });
  assert.equal(a.state, 'S1:E2');
  assert.equal(activity({ title: 'X', paused: true, position: 1, duration: 9 }).timestamps, undefined);
  assert.equal(activity({ title: 'X', position: 0, duration: 9 }).details.length, 2);
  assert.equal(activity(null), null);
});

test('handshakes, sets and clears the status', async () => {
  const name = `manubrium-test-${process.pid}`;
  const address = process.platform === 'win32' ? `\\\\?\\pipe\\${name}` : path.join(os.tmpdir(), name);
  const got = [];
  const srv = net.createServer((s) => {
    let buf = Buffer.alloc(0);
    s.on('error', () => {});
    s.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8 && buf.length >= 8 + buf.readInt32LE(4)) {
        const len = buf.readInt32LE(4);
        const msg = JSON.parse(buf.subarray(8, 8 + len));
        if (buf.readInt32LE(0) === 0) {
          const ready = Buffer.from('{"evt":"READY"}');
          const head = Buffer.alloc(8);
          head.writeInt32LE(1, 0);
          head.writeInt32LE(ready.length, 4);
          s.write(Buffer.concat([head, ready]));
        }
        got.push(msg);
        buf = buf.subarray(8 + len);
      }
    });
  });
  await new Promise((r) => srv.listen(address, r));
  // nothing answers on the first two pipes, as when Discord uses a later one
  const d = new Discord('123', (n) => (n === 2 ? address : `${address}-none-${n}`));
  d.set({ title: 'Movie', position: 0, duration: 100 });
  const until = async (n) => {
    for (let i = 0; i < 100 && got.length < n; i++) await new Promise((r) => setTimeout(r, 20));
  };
  await until(2);
  assert.equal(got[0].client_id, '123');
  assert.equal(got[1].args.activity.details, 'Movie');
  d.set(null);
  await until(3);
  assert.equal(got[2].args.activity, null);
  d.close();
  srv.close();
});
