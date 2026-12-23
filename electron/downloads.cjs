// Offline downloads: the original file, its subtitles, fonts and poster, saved to a folder the user
// can see. One file downloads at a time; a stopped one carries on where it was.
//
// The page never handles file paths. It names a download by id, and plays it through
// manubrium-stream://offline/<id>/<part>.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { Readable } = require('stream');

const SPARE = 1024 ** 3; // always leave this much of the disk free
const RETRY_MS = [2000, 5000, 15_000, 30_000, 60_000];
const STALL_MS = 30_000;
const TYPES = { mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/quicktime', webm: 'video/webm', mkv: 'video/x-matroska', jpg: 'image/jpeg', vtt: 'text/vtt' };

/** A name that is safe as a file or folder on Windows and macOS. */
function safeName(s) {
  const clean = String(s || '')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 100)
    .replace(/[. ]+$/, '');
  return !clean || /^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(clean) ? `_${clean}` : clean;
}
// What a video may be saved as. The server names the type, and it must not be able to name a program.
const VIDEO = new Set(['mkv', 'mp4', 'm4v', 'mov', 'webm', 'avi', 'ts', 'm2ts', 'mts', 'mpg', 'mpeg', 'wmv', 'asf', 'flv', 'ogv', 'ogm', 'vob', '3gp', 'divx']);
const videoExt = (s) => (VIDEO.has(String(s || '').toLowerCase()) ? String(s).toLowerCase() : 'mkv');

/** A copy of what the server said, without the sign-in tokens it puts in its links. */
const withoutKeys = (v) =>
  JSON.parse(JSON.stringify(v ?? null), (_k, x) => (typeof x === 'string' ? x.replace(/([?&])api_?key=[^&#\s]*&?/gi, '$1').replace(/[?&]$/, '') : x));

const inside = (dir, parent) => {
  const rel = path.relative(parent, dir);
  return !rel || (rel !== '..' && !rel.startsWith(`..${path.sep}`) && !path.isAbsolute(rel));
};
/**
 * The folder for downloads inside the one the user chose: one of its own, so deleting a download never touches
 * anything else there. Never inside the program's folder (appDir), which updates and uninstalling clean up.
 */
function downloadRoot(chosen, appDir) {
  const root = path.basename(chosen) === 'Manubrium' ? chosen : path.join(chosen, 'Manubrium');
  return appDir && inside(root, appDir) ? path.join(path.dirname(appDir), 'Manubrium Downloads') : root;
}

const extOf = (s, fallback) => (/^[a-z0-9]{1,5}$/i.test(s || '') ? s.toLowerCase() : fallback);

class Downloads {
  /** store: path of the list file. folder(): where new downloads go. changed(list): called on every change. */
  constructor({ store, folder, changed }) {
    this.store = store;
    this.folder = folder;
    this.changed = changed;
    this.auth = new Map(); // account key -> Authorization header, only while the app runs
    this.running = null; // { id, ctrl }
    this.lastTell = 0;
    this.items = [];
    this.root = null; // folder chosen by the user
    try {
      const saved = JSON.parse(fs.readFileSync(store, 'utf8'));
      this.items = (saved.items || []).map((d) => ({ ...d, item: withoutKeys(d.item), source: withoutKeys(d.source) }));
      this.root = saved.root || null;
    } catch {
      /* first start */
    }
    for (const d of this.items) if (d.status === 'downloading') d.status = 'queued';
  }

  save() {
    fs.mkdirSync(path.dirname(this.store), { recursive: true });
    fs.writeFileSync(this.store + '.tmp', JSON.stringify({ root: this.root, items: this.items }));
    fs.renameSync(this.store + '.tmp', this.store);
  }

  /** What the page may see: everything but the paths. */
  list() {
    return this.items.map(({ dir, file, parts, urls, ...d }) => ({ ...d, parts: Object.keys(parts || {}) }));
  }

  tell(now = true) {
    if (!now && Date.now() - this.lastTell < 500) return;
    this.lastTell = Date.now();
    this.changed(this.list());
  }

  get(id) {
    return this.items.find((d) => d.id === id);
  }

  signIn(account, server, header) {
    this.auth.set(account, { origin: new URL(server).origin, header: String(header) });
    for (const d of this.items) if (d.account === account && d.status === 'waiting') d.status = 'queued';
    this.next();
  }

  /**
   * job: { account, server, item, source, size, container, title, group, extras: [{ part, path, ext }] }
   * `path`s are on the job's own server.
   */
  add(job) {
    const base = new URL(job.server);
    const itemId = String(job.item?.Id || '');
    if (!/^https?:$/.test(base.protocol) || !/^[\w-]{1,64}$/.test(itemId)) throw new Error('Not something that can be downloaded');
    const id = crypto.createHash('sha256').update(`${job.account}|${itemId}`).digest('hex').slice(0, 24);
    if (this.get(id)) return id;
    const name = safeName(job.title);
    const dir = path.join(this.root || this.folder(), ...(job.group ? [safeName(job.group)] : []), `${name} [${id.slice(0, 6)}]`);
    const prefix = job.server.replace(/\/+$/, '');
    this.items.push({
      id,
      account: String(job.account),
      itemId,
      item: withoutKeys(job.item),
      source: withoutKeys(job.source),
      size: Number(job.size) || 0,
      received: 0,
      status: 'queued',
      addedAt: Date.now(),
      dir,
      file: `${name}.${videoExt(job.container)}`,
      parts: {},
      urls: {
        video: `${prefix}/Items/${itemId}/Download`,
        extras: (job.extras || [])
          .filter((x) => /^[\w-]{1,40}$/.test(x.part) && typeof x.path === 'string' && x.path.startsWith('/'))
          .slice(0, 200)
          .map((x) => ({ part: x.part, url: prefix + x.path, file: `${x.part}.${extOf(x.ext, 'bin')}` })),
      },
    });
    this.save();
    this.tell();
    this.next();
    return id;
  }

  pause(id) {
    const d = this.get(id);
    if (!d || d.status === 'done') return;
    d.status = 'paused';
    if (this.running?.id === id) this.running.ctrl.abort();
    this.save();
    this.tell();
  }

  resume(id) {
    const d = this.get(id);
    if (!d || d.status === 'done' || d.status === 'downloading') return;
    d.status = 'queued';
    delete d.error;
    this.save();
    this.tell();
    this.next();
  }

  async remove(id) {
    const d = this.get(id);
    if (!d) return;
    this.pause(id);
    if (this.running?.id === id) await this.running.done;
    // only the files this app wrote, then the folders if that leaves them empty
    for (const f of [d.file, `${d.file}.part`, ...d.urls.extras.map((x) => x.file)]) fs.rmSync(path.join(d.dir, f), { force: true });
    for (const dir of [d.dir, path.dirname(d.dir)]) {
      if (dir === (this.root || this.folder())) break;
      try {
        fs.rmdirSync(dir);
      } catch {
        break;
      }
    }
    this.items = this.items.filter((x) => x !== d);
    this.save();
    this.tell();
  }

  /** Where the viewer got to. `synced`: the server has it too. */
  progress(id, { ticks, played, at, synced }) {
    const d = this.get(id);
    if (!d) return;
    if (synced) {
      if (d.progress?.at === at) d.progress.dirty = false;
    } else d.progress = { ticks: Math.max(0, Math.round(Number(ticks) || 0)), played: !!played, at: Date.now(), dirty: true };
    this.save();
    this.tell();
  }

  next() {
    if (this.running) return;
    const d = this.items.find((x) => x.status === 'queued');
    if (!d) return;
    if (!this.auth.has(d.account)) {
      d.status = 'waiting'; // until that account is signed in
      this.tell();
      return this.next();
    }
    const ctrl = new AbortController();
    const run = { id: d.id, ctrl };
    this.running = run;
    d.status = 'downloading';
    this.tell();
    run.done = this._run(d, ctrl.signal)
      .then(() => {
        d.status = 'done';
      })
      .catch((e) => {
        if (ctrl.signal.aborted) return;
        d.status = 'error';
        d.error = e.message;
      })
      .finally(() => {
        this.running = null;
        this.save();
        this.tell();
        this.next();
      });
  }

  _fetch(d, url, headers, signal) {
    const { origin, header } = this.auth.get(d.account);
    if (new URL(url).origin !== origin) throw new Error('Wrong server');
    return fetch(url, { headers: { ...headers, Authorization: header }, signal });
  }

  async _run(d, signal) {
    fs.mkdirSync(d.dir, { recursive: true });
    for (const x of d.urls.extras) {
      if (d.parts[x.part]) continue;
      // a missing poster or subtitle doesn't stop the download
      try {
        const res = await this._fetch(d, x.url, {}, signal);
        if (!res.ok) continue;
        fs.writeFileSync(path.join(d.dir, x.file), Buffer.from(await res.arrayBuffer()));
        d.parts[x.part] = x.file;
      } catch (e) {
        if (signal.aborted) throw e;
      }
    }
    const full = path.join(d.dir, d.file);
    const part = `${full}.part`;
    for (let failures = 0; ; ) {
      const from = fs.existsSync(part) ? fs.statSync(part).size : 0;
      try {
        await this._video(d, part, from, signal);
        break;
      } catch (e) {
        if (signal.aborted || e.fatal) throw e;
        if (fs.existsSync(part) && fs.statSync(part).size > from) failures = 0;
        if (failures >= RETRY_MS.length) throw new Error('The connection to the server was lost.');
        await new Promise((r) => {
          const t = setTimeout(r, Downloads.fast ? 20 : RETRY_MS[failures++]);
          signal.addEventListener('abort', () => (clearTimeout(t), r()), { once: true });
        });
        if (signal.aborted) throw e;
      }
    }
    fs.renameSync(part, full);
    d.parts.video = d.file;
  }

  async _video(d, part, from, signal) {
    const stop = (message) => Object.assign(new Error(message), { fatal: true });
    // stamp: which version of the file the first bytes came from
    const res = await this._fetch(d, d.urls.video, from ? { Range: `bytes=${from}-`, ...(d.stamp ? { 'If-Range': d.stamp } : {}) } : {}, signal);
    if (res.status === 401 || res.status === 403) throw stop("Your account isn't allowed to download from this server.");
    if (res.status === 404) throw stop('This title is no longer on the server.');
    if (res.status === 416 && d.size && from === d.size) return res.body?.cancel();
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const resumed = res.status === 206;
    const start = resumed ? Number(/bytes (\d+)-/.exec(res.headers.get('content-range') || '')?.[1]) : 0;
    if (resumed && start !== from) throw new Error('Unexpected answer');
    const length = Number(res.headers.get('content-length')) || 0;
    if (length) d.size = start + length;
    const etag = res.headers.get('etag');
    d.stamp = (etag && !etag.startsWith('W/') && etag) || res.headers.get('last-modified') || undefined;
    const { bavail, bsize } = fs.statfsSync(d.dir);
    if (d.size - start > bavail * bsize - SPARE) throw stop('Not enough free disk space.');
    d.received = start;
    this.save();

    const out = await fs.promises.open(part, resumed ? 'a' : 'w');
    const reader = res.body.getReader();
    try {
      for (;;) {
        let timer;
        const stall = new Promise((_, no) => (timer = setTimeout(() => no(new Error('stalled')), STALL_MS)));
        const { done, value } = await Promise.race([reader.read(), stall]).finally(() => clearTimeout(timer));
        if (done) break;
        try {
          await out.write(value);
        } catch (e) {
          throw stop(e.code === 'ENOSPC' ? 'The disk is full.' : `Could not write to the disk (${e.code || e.message}).`);
        }
        d.received += value.byteLength;
        this.tell(false);
      }
    } finally {
      reader.cancel().catch(() => {});
      await out.close();
    }
    if (d.size && d.received < d.size) throw new Error('connection closed early');
    d.size = d.received;
  }

  /** Answers manubrium-stream://offline/<id>/<part>, with ranges so seeking works. */
  serve(request) {
    const [, id, part] = new URL(request.url).pathname.split('/');
    const d = this.get(id);
    const name = d && Object.hasOwn(d.parts, part) ? d.parts[part] : null;
    const file = name && path.join(d.dir, name);
    if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 });
    const { size } = fs.statSync(file);
    const m = /bytes=(\d+)-(\d*)/.exec(request.headers.get('range') || '');
    const start = m ? Number(m[1]) : 0;
    const end = m && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
    const headers = {
      'Content-Type': TYPES[path.extname(name).slice(1)] || 'application/octet-stream',
      'X-Content-Type-Options': 'nosniff',
      'Accept-Ranges': 'bytes',
      'Access-Control-Allow-Origin': '*',
    };
    if (size && start >= size) return new Response(null, { status: 416, headers: { ...headers, 'Content-Range': `bytes */${size}` } });
    headers['Content-Length'] = String(size ? end - start + 1 : 0);
    if (m) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    const body = size ? Readable.toWeb(fs.createReadStream(file, { start, end, highWaterMark: 512 * 1024 })) : null;
    return new Response(body, { status: m ? 206 : 200, headers });
  }
}

module.exports = { Downloads, safeName, downloadRoot };
