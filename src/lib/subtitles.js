// Draws the chosen subtitle track over the video, without the server touching the picture:
//   ASS/SSA        → JASSUB (libass), with the file's own fonts, positions and effects
//   PGS / VobSub   → libbitsub, the original Blu-ray/DVD images
//   everything else → plain text, shown in the app's own style
// Each renderer is loaded the first time it is needed.
import { authHeader, buildUrl, getAuth, request } from '../api/client.js';
import { subtitleUrl } from '../api/playback.js';

const codecOf = (s) => (s.Codec || '').toLowerCase();
const isAss = (s) => ['ass', 'ssa'].includes(codecOf(s));
export const isImage = (s) => ['pgssub', 'pgs', 'hdmv_pgs_subtitle', 'dvdsub', 'dvd_subtitle', 'vobsub'].includes(codecOf(s));
const isPgs = (s) => codecOf(s).includes('pgs');

/** The server's own address for a track or attachment, with sign-in. */
function deliveryUrl(path) {
  if (/^https?:/i.test(path)) return path;
  const url = new URL(getAuth().server + path);
  if (![...url.searchParams.keys()].some((k) => k.toLowerCase() === 'apikey')) url.searchParams.set('ApiKey', getAuth().token);
  url.searchParams.delete('api_key');
  return url.href;
}

async function fonts(source) {
  if (source.OfflineFonts) return source.OfflineFonts;
  const own = (source.MediaAttachments || [])
    .filter((a) => a.DeliveryUrl && (/font|opentype|truetype/i.test(a.MimeType || '') || /\.(ttf|otf|ttc|woff2?)$/i.test(a.FileName || '')))
    .map((a) => deliveryUrl(a.DeliveryUrl));
  // fonts the server's owner set up for scripts the file has none for (e.g. Chinese, Japanese)
  const extra = await request('/FallbackFont/Fonts').catch(() => null);
  return [...own, ...(extra || []).map((f) => buildUrl(`/FallbackFont/Fonts/${encodeURIComponent(f.Name)}`, { ApiKey: getAuth().token }))];
}

async function assRenderer({ video, stream, source, itemId, signal }) {
  const path = stream.OfflineAss || (/\.(ass|ssa)(\?|$)/i.test(stream.DeliveryUrl || '') ? deliveryUrl(stream.DeliveryUrl) : subtitleUrl(itemId, source.Id, stream.Index, 'ass'));
  const [{ default: JASSUB }, subContent, fontUrls] = await Promise.all([import('jassub'), getText(path, signal), fonts(source)]);
  if (signal.aborted) return null;
  const r = new JASSUB({ video, subContent, fonts: fontUrls });
  const dispose = () => r.destroy().catch(() => {});
  try {
    await Promise.race([r.ready, new Promise((_, no) => setTimeout(() => no(new Error('timed out')), 15_000))]);
  } catch (e) {
    dispose();
    throw e;
  }
  // It draws with each new video frame, and a paused video has none: draw the current one ourselves.
  const drawPaused = () => {
    if (!video.paused || video.readyState < 2 || !video.videoWidth) return;
    r.manualRender({ mediaTime: video.currentTime, width: video.videoWidth, height: video.videoHeight, expectedDisplayTime: performance.now() }, true).catch(() => {});
  };
  return {
    dispose,
    setDelay: (sec) => {
      r.timeOffset = -sec; // also called once at the start
      drawPaused();
    },
  };
}

async function imageRenderer({ video, stream, signal, scale }) {
  if (!stream.OfflineUrl && !stream.DeliveryUrl) throw new Error('no image track');
  const lib = await import('libbitsub');
  if (signal.aborted) return null;
  return new Promise((resolve, reject) => {
    const options = {
      video,
      subUrl: stream.OfflineUrl || deliveryUrl(stream.DeliveryUrl),
      displaySettings: { aspectMode: 'contain', scale },
      // resolves at once: a big Blu-ray track keeps arriving while the first lines already show
      onError: (e) => {
        r?.dispose();
        reject(e);
        fail?.(e);
      },
    };
    let fail;
    const r = isPgs(stream) ? new lib.PgsRenderer(options) : new lib.VobSubRenderer({ ...options, fileName: 'subtitle.mks' });
    resolve({
      dispose: () => r.dispose(),
      setDelay: (sec) => (r.timeOffset = -sec),
      setScale: (x) => r.setDisplaySettings({ scale: x }),
      onFail: (cb) => (fail = cb),
    });
  });
}

async function getText(url, signal) {
  // the sign-in goes to your own server only: a track can also be a link to somewhere else
  const own = new URL(url).origin === new URL(getAuth().server).origin;
  const res = await fetch(url, { headers: own ? { Authorization: authHeader() } : {}, signal });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.text();
}

async function textRenderer({ video, stream, source, itemId, signal, box }) {
  const text = await getText(stream.OfflineUrl || subtitleUrl(itemId, source.Id, stream.Index), signal);
  if (signal.aborted) return null;
  const blob = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
  const el = document.createElement('track');
  el.kind = 'subtitles';
  el.src = blob;
  el.default = true;
  video.appendChild(el);
  const { track } = el;
  track.mode = 'hidden';
  let applied = 0;
  let wanted = 0;
  const shift = () => {
    if (!track.cues || wanted === applied) return;
    const by = wanted - applied;
    applied = wanted;
    // move the edge that is out of the way first, so a cue never ends before it starts
    for (const c of [...track.cues]) {
      if (by > 0) (c.endTime += by), (c.startTime += by);
      else (c.startTime += by), (c.endTime += by);
    }
  };
  el.onload = shift;
  track.oncuechange = () =>
    box.replaceChildren(
      ...[...(track.activeCues || [])].map((c) => {
        const line = document.createElement('div');
        line.className = 'cue';
        line.append(c.getCueAsHTML());
        return line;
      }),
    );
  return {
    dispose: () => {
      track.oncuechange = null;
      el.remove();
      box.replaceChildren();
      URL.revokeObjectURL(blob);
    },
    setDelay: (sec) => {
      wanted = sec;
      shift();
    },
  };
}

/**
 * Starts drawing `stream`. Returns { setDelay(sec), setScale?(x), dispose() }.
 * onFail(kind): 'image' when only the server can show this track (by burning it in).
 */
export function attachSubtitles(opts) {
  const { stream, styled = true, onFail } = opts;
  const ctrl = new AbortController();
  const o = { ...opts, signal: ctrl.signal };
  let live = null;
  let delay = 0;
  let scale = opts.scale || 1;
  const use = (r) => {
    if (!r) return;
    if (ctrl.signal.aborted) return r.dispose();
    live = r;
    r.setDelay(delay);
    r.setScale?.(scale);
    r.onFail?.(() => {
      live = null;
      if (!ctrl.signal.aborted) onFail('image');
    });
  };
  const text = () => textRenderer(o).then(use, () => !ctrl.signal.aborted && onFail('text'));
  if (isImage(stream)) imageRenderer({ ...o, scale }).then(use, () => !ctrl.signal.aborted && onFail('image'));
  else if (isAss(stream) && styled && (!stream.OfflineUrl || stream.OfflineAss))
    assRenderer(o).then(use, (e) => {
      if (ctrl.signal.aborted) return;
      console.warn('[manubrium] styled subtitles unavailable, using plain text:', e?.message || e);
      text();
    });
  else text();
  return {
    setDelay: (sec) => {
      delay = sec;
      live?.setDelay(sec);
    },
    setScale: (x) => {
      scale = x;
      live?.setScale?.(x);
    },
    dispose: () => {
      ctrl.abort();
      live?.dispose();
      live = null;
    },
  };
}
