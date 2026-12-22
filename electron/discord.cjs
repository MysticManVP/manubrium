// "Watching …" on your Discord profile (off unless switched on in Settings).
// Talks to the Discord app on this computer over its local pipe; no server or image address is sent.
const net = require('net');
const path = require('path');

// From https://discord.com/developers/applications ("Application ID", not a secret). Its name is
// what Discord shows. While this is empty the setting stays hidden.
const CLIENT_ID = '';

const HANDSHAKE = 0, FRAME = 1, CLOSE = 2, PING = 3, PONG = 4;
const pipe = (n) =>
  process.platform === 'win32'
    ? `\\\\?\\pipe\\discord-ipc-${n}`
    : path.join(process.env.XDG_RUNTIME_DIR || process.env.TMPDIR || '/tmp', `discord-ipc-${n}`);

function encode(op, data) {
  const body = Buffer.from(JSON.stringify(data));
  const head = Buffer.alloc(8);
  head.writeInt32LE(op, 0);
  head.writeInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/** What Discord shows for a video, or null for nothing. Times are in seconds. */
function activity(v, now = Date.now()) {
  if (!v || !v.title) return null;
  // Discord wants 2 to 128 characters
  const text = (s) => (s ? String(s).padEnd(2).slice(0, 128) : undefined);
  const out = { type: 3, details: text(v.title), state: text(v.paused ? 'Paused' : v.subtitle), instance: false };
  if (!v.paused && v.duration > 0) {
    const start = Math.round(now - (v.position * 1000) / (v.speed || 1));
    out.timestamps = { start, end: Math.round(start + (v.duration * 1000) / (v.speed || 1)) };
  }
  return out;
}

class Discord {
  constructor(clientId, pipeName = pipe) {
    this.clientId = clientId;
    this.pipe = pipeName;
    this.sock = null;
    this.ready = false;
    this.want = null;
    this.retryAt = 0;
    this.nonce = 0;
  }

  /** Shows a video (see activity()), or clears the status with null. */
  set(video) {
    this.want = video;
    if (this.ready) return this._send();
    // Discord may not be running: look again at most twice a minute
    if (video && !this.sock && Date.now() >= this.retryAt) this._connect(0);
  }

  _send() {
    this.sock.write(encode(FRAME, { cmd: 'SET_ACTIVITY', args: { pid: process.pid, activity: activity(this.want) }, nonce: String(++this.nonce) }));
  }

  _connect(n) {
    if (n > 9) return void (this.retryAt = Date.now() + 30_000);
    const sock = net.connect(this.pipe(n));
    this.sock = sock;
    let buf = Buffer.alloc(0);
    let opened = false;
    sock.on('connect', () => {
      opened = true;
      sock.write(encode(HANDSHAKE, { v: 1, client_id: this.clientId }));
    });
    sock.on('data', (d) => {
      buf = Buffer.concat([buf, d]);
      while (buf.length >= 8) {
        const len = buf.readInt32LE(4);
        if (len < 0 || len > 1e6) return sock.destroy();
        if (buf.length < 8 + len) return;
        const op = buf.readInt32LE(0);
        const raw = buf.subarray(8, 8 + len);
        buf = buf.subarray(8 + len);
        if (op === PING) sock.write(Buffer.concat([encode(PONG, 0).subarray(0, 4), Buffer.from(Int32Array.of(len).buffer), raw]));
        else if (op === CLOSE) return sock.destroy();
        else if (!this.ready) {
          this.ready = true;
          this._send();
        }
      }
    });
    sock.on('error', () => {});
    sock.on('close', () => {
      if (this.sock !== sock) return;
      this.sock = null;
      this.ready = false;
      if (!opened) this._connect(n + 1);
      else this.retryAt = Date.now() + 30_000;
    });
  }

  close() {
    this.want = null;
    const sock = this.sock;
    this.sock = null;
    this.ready = false;
    sock?.end();
  }
}

let shared = null;
module.exports = {
  Discord,
  activity,
  available: () => !!CLIENT_ID,
  set: (video) => {
    if (!CLIENT_ID) return;
    if (!video && !shared) return;
    shared ||= new Discord(CLIENT_ID);
    shared.set(video);
  },
};
