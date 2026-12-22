// Read-ahead stream cache for direct play.
//
// The renderer plays `manubrium-stream://cache/?u=<server url>&mb=<size>`. Chromium sends
// normal HTTP Range requests to this handler; we answer them from an in-memory
// window that keeps downloading ahead of the playhead until it holds `mb` megabytes.
// This works like mpv's --cache / --demuxer-max-bytes, but for the Chromium player.

const os = require('os');

const MB = 1024 * 1024;
const CHUNK = 512 * 1024;
const MAX_WINDOWS = 2; // main playback window + one for container probes (e.g. moov at end)
// Exported so tests can shorten them.
const timing = {
  idle: 20_000, // how long a window nobody is reading is kept (e.g. to seek back into)
  stall: 15_000, // no bytes from the server for this long → reconnect
  retry: [500, 1000, 2000, 4000, 8000], // waits between reconnects; reset once bytes flow again
};

class Window {
  constructor(url, header, startPos, maxBytes) {
    this.url = url;
    this.header = header;
    this.max = maxBytes;
    this.backMax = Math.min(64 * MB, Math.floor(maxBytes / 4));
    this.chunks = []; // [{ start, buf }]
    this.winStart = startPos;
    this.winEnd = startPos;
    this.readPos = startPos;
    this.total = null;
    this.type = 'application/octet-stream';
    this.done = false;
    this.error = null;
    this.gone = null; // 'evicted' | 'closed' once destroyed
    this.readers = 0; // open responses; a paused player keeps its response open
    this.waiters = [];
    this.resume = null;
    this.lastUsed = Date.now();
    this.ctrl = new AbortController();
    this.ready = this._run(startPos);
    this.ready.catch(() => {});
  }

  _notify() {
    const w = this.waiters;
    this.waiters = [];
    w.forEach((r) => r());
  }

  _wake() {
    const r = this.resume;
    this.resume = null;
    r?.();
  }

  acquire() {
    this.readers++;
    this.lastUsed = Date.now();
    this._wake();
  }

  release() {
    this.readers--;
    this.lastUsed = Date.now();
  }

  _fetch(pos) {
    return fetch(this.url, { headers: { Range: `bytes=${pos}-`, Authorization: this.header }, signal: this.ctrl.signal });
  }

  async _run(pos) {
    const res = await this._fetch(pos);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    this.type = res.headers.get('content-type') || this.type;
    const cr = res.headers.get('content-range');
    const len = Number(res.headers.get('content-length')) || null;
    if (res.status === 206 && cr) {
      const m = /\/(\d+)/.exec(cr);
      this.total = m ? Number(m[1]) : len != null ? pos + len : null;
    } else {
      // Server ignored the range: the body starts at byte 0.
      this.winStart = this.winEnd = this.readPos = 0;
      this.total = len;
    }
    this._download(res.body.getReader());
  }

  /** Keeps the window filling, reconnecting where it left off when the connection drops. */
  async _download(reader) {
    let failures = 0;
    for (;;) {
      const from = this.winEnd;
      try {
        if (!reader) {
          const res = await this._fetch(from);
          // only a 206 continues at the byte we need
          if (res.status !== 206) {
            res.body?.cancel().catch(() => {});
            throw new Error(`HTTP ${res.status}`);
          }
          reader = res.body.getReader();
        }
        await this._pump(reader);
        if (this.gone) return;
        if (this.total != null && this.winEnd < this.total) throw new Error('connection closed early');
        this.done = true;
        this._notify();
        return;
      } catch (e) {
        reader?.cancel().catch(() => {});
        reader = null;
        if (this.gone) return;
        if (this.winEnd > from) failures = 0;
        if (failures >= timing.retry.length) {
          this.error = e;
          this._notify();
          return;
        }
        await new Promise((r) => setTimeout(r, timing.retry[failures++]));
        if (this.gone) return;
      }
    }
  }

  async _pump(reader) {
    for (;;) {
      // Pause when full, or when nobody is reading (after a seek elsewhere) so an abandoned
      // download doesn't compete with the one the player is waiting for.
      while (!this.gone && (this.readers === 0 || this.winEnd - this.readPos >= this.max)) {
        await new Promise((r) => (this.resume = r));
      }
      if (this.gone) return;
      let timer;
      const stalled = new Promise((_, rej) => {
        timer = setTimeout(() => rej(new Error('stalled')), timing.stall);
      });
      const { done, value } = await Promise.race([reader.read(), stalled]).finally(() => clearTimeout(timer));
      if (done || this.gone) return;
      this.chunks.push({ start: this.winEnd, buf: Buffer.from(value.buffer, value.byteOffset, value.byteLength) });
      this.winEnd += value.byteLength;
      this._trim();
      this._notify();
    }
  }

  _trim() {
    while (this.chunks.length > 1) {
      const c = this.chunks[0];
      if (c.start + c.buf.length >= this.readPos - this.backMax) break;
      this.chunks.shift();
      this.winStart = this.chunks[0].start;
    }
  }

  covers(pos) {
    return !this.error && !this.gone && pos >= this.winStart && pos <= this.winEnd + 2 * MB;
  }

  async read(pos, maxLen) {
    this.lastUsed = Date.now();
    for (;;) {
      if (this.gone) throw new Error(this.gone);
      if (pos < this.winStart) throw new Error('evicted');
      if (pos < this.winEnd) break; // buffered bytes are good even if the connection has failed
      if (this.error) throw this.error;
      if (this.done || (this.total != null && pos >= this.total)) return null;
      await new Promise((r) => this.waiters.push(r));
    }
    // find chunk (binary search)
    let lo = 0;
    let hi = this.chunks.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.chunks[mid].start <= pos) lo = mid;
      else hi = mid - 1;
    }
    const c = this.chunks[lo];
    const off = pos - c.start;
    const out = c.buf.subarray(off, Math.min(c.buf.length, off + maxLen));
    this.readPos = pos + out.length;
    this._wake();
    this._trim();
    return out;
  }

  /** 'evicted': a reader may carry on in a new window. 'closed': playback is over. */
  destroy(reason = 'evicted') {
    this.gone = reason;
    this.ctrl.abort();
    this.chunks = [];
    this._wake();
    this._notify();
  }

  stats() {
    return {
      aheadBytes: Math.max(0, this.winEnd - this.readPos),
      heldBytes: this.winEnd - this.winStart,
      maxBytes: this.max,
      done: this.done,
    };
  }
}

const windows = new Map(); // url -> Window[]

// Only servers the user is signed in to may be read, each with its own sign-in. The token travels in
// a header, so it doesn't end up in the address (and from there in server logs).
const allowed = new Map(); // origin -> Authorization header
function allow(server, header) {
  const { protocol, origin } = new URL(server);
  if (!/^https?:$/.test(protocol)) throw new Error('Not a web address');
  allowed.set(origin, String(header));
}

function pickWindow(url, pos, maxBytes) {
  let list = windows.get(url);
  if (!list) windows.set(url, (list = []));
  let w = list.find((x) => x.covers(pos));
  if (w && w.max !== maxBytes) {
    w.max = maxBytes;
    w._wake();
  }
  if (!w) {
    w = new Window(url, allowed.get(new URL(url).origin), pos, maxBytes);
    // make room: windows nobody is reading go first, then the least recently used
    list.sort((a, b) => !!b.readers - !!a.readers || b.lastUsed - a.lastUsed);
    while (list.length >= MAX_WINDOWS) list.pop().destroy();
    list.push(w);
    // a window that never connected must not answer the next attempt
    w.ready.catch(() => {
      const i = list.indexOf(w);
      if (i >= 0) list.splice(i, 1);
    });
  }
  w.lastUsed = Date.now();
  return w;
}

function sweep() {
  const now = Date.now();
  for (const [url, list] of windows) {
    for (const w of [...list]) {
      if (w.readers === 0 && now - w.lastUsed > timing.idle) {
        w.destroy();
        list.splice(list.indexOf(w), 1);
      }
    }
    if (!list.length) windows.delete(url);
  }
}
setInterval(sweep, 5000).unref?.();

async function handle(request) {
  const u = new URL(request.url);
  const target = u.searchParams.get('u');
  if (!URL.canParse(target) || !allowed.has(new URL(target).origin)) return new Response('Not allowed', { status: 403 });
  // never more than a quarter of this computer's memory
  const maxBytes = Math.min(Math.max(16, Math.min(8192, Number(u.searchParams.get('mb')) || 256)) * MB, Math.floor(os.totalmem() / 4));
  const range = /bytes=(\d+)-(\d*)/.exec(request.headers.get('range') || '');
  const start = range ? Number(range[1]) : 0;

  let w = pickWindow(target, start, maxBytes);
  w.acquire();
  let open = true;
  const finish = () => {
    if (open) w.release();
    open = false;
  };
  try {
    await w.ready;
  } catch (e) {
    finish();
    return new Response(String(e.message || e), { status: 502 });
  }
  const total = w.total;
  const end = range && range[2] ? Math.min(Number(range[2]), total - 1) : total != null ? total - 1 : null;
  if (total != null && start >= total) {
    finish();
    return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${total}` } });
  }

  let pos = start;
  const body = new ReadableStream(
    {
      async pull(controller) {
        const close = () => {
          finish();
          controller.close();
        };
        try {
          if (end != null && pos > end) return close();
          const want = end != null ? Math.min(CHUNK, end - pos + 1) : CHUNK;
          let buf;
          try {
            buf = await w.read(pos, want);
          } catch (e) {
            if (e.message !== 'evicted' || !open) throw e;
            w.release();
            w = pickWindow(target, pos, maxBytes);
            w.acquire();
            await w.ready;
            buf = await w.read(pos, want);
          }
          if (!open) return;
          if (!buf || !buf.length) return close();
          pos += buf.length;
          controller.enqueue(new Uint8Array(buf));
        } catch (e) {
          if (!open) return;
          finish();
          controller.error(e);
        }
      },
      // the player dropped this response (seek, or leaving playback)
      cancel: finish,
    },
    { highWaterMark: 0 },
  );

  // media only: this must not be a way to load pages or scripts
  const type = /^(video|audio)\//i.test(w.type) ? w.type : 'application/octet-stream';
  const headers = { 'Content-Type': type, 'X-Content-Type-Options': 'nosniff', 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-store' };
  if (end != null) headers['Content-Length'] = String(end - start + 1);
  if (range && total != null) {
    headers['Content-Range'] = `bytes ${start}-${end}/${total}`;
    return new Response(body, { status: 206, headers });
  }
  return new Response(body, { status: 200, headers });
}

function stats() {
  let best = null;
  for (const list of windows.values()) for (const w of list) if (!best || w.lastUsed > best.lastUsed) best = w;
  return best ? best.stats() : null;
}

function clearAll() {
  for (const list of windows.values()) list.forEach((w) => w.destroy('closed'));
  windows.clear();
}

module.exports = { allow, handle, stats, clearAll, sweep, timing };
