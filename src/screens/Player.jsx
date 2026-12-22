import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Hls from 'hls.js';
import { getItem, getMediaSegments, getNextEpisode, imageFor, authHeader } from '../api/client.js';
import {
  TICKS,
  getPlaybackInfo,
  resolveSource,
  reasonLabel,
  subtitleUrl,
  trickplayFor,
  reportStart,
  reportProgress,
  reportStopped,
  stopEncoding,
} from '../api/playback.js';
import { touch } from '../lib/cache.js';
import { getSettings, useSettings } from '../lib/settings.js';
import { pickTracks } from '../lib/lang.js';
import { navigate, back } from '../lib/router.js';
import { clock, endsAt, episodeLabel } from '../lib/format.js';
import { Img } from '../components/Img.jsx';
import {
  IconAudio, IconBack, IconExitFullscreen, IconForward, IconFullscreen, IconGauge, IconInfo,
  IconMute, IconPause, IconPlay, IconReplay, IconSkipNext, IconSubtitles, IconVolume, IconCheck, IconBolt,
} from '../components/Icons.jsx';

/** Enables one audio track inside the player itself (keeps direct play). Returns false if it can't. */
function switchAudioInPlace(v, d, idx) {
  const list = (d.source.MediaStreams || []).filter((s) => s.Type === 'Audio' && !s.IsExternal);
  const pos = list.findIndex((s) => s.Index === idx);
  const tracks = v.audioTracks;
  if (d.method === 'Transcode' || !tracks || tracks.length !== list.length || pos < 0) return false;
  for (let i = 0; i < tracks.length; i++) tracks[i].enabled = i === pos;
  return true;
}

const QUALITIES = [
  [0, 'Auto', 'Direct Play when possible'],
  [60_000_000, '60 Mbps', 'Transcode'],
  [20_000_000, '20 Mbps', 'Transcode'],
  [10_000_000, '10 Mbps', 'Transcode'],
  [4_000_000, '4 Mbps', 'Transcode'],
  [1_500_000, '1.5 Mbps', 'Transcode'],
];

function streamLabel(s) {
  return s.DisplayTitle || [s.Language, s.Codec?.toUpperCase()].filter(Boolean).join(' · ') || `Track ${s.Index}`;
}

function Menu({ title, items, onPick, onClose }) {
  return (
    <div className="pmenu glass" onMouseLeave={onClose}>
      <div className="pmenu-title">{title}</div>
      <div className="pmenu-list">
        {items.map((it) => (
          <button key={it.key} className={it.active ? 'on' : ''} onClick={() => onPick(it)}>
            <span className="pmenu-check">{it.active && <IconCheck />}</span>
            <span className="pmenu-label">
              {it.label}
              {it.hint && <small>{it.hint}</small>}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}

export function Player({ id, query }) {
  const settings = useSettings();
  const videoRef = useRef(null);
  const hlsRef = useRef(null);
  const subRef = useRef(null);
  const descRef = useRef(null);
  const startedRef = useRef(new Set());
  const hideTimer = useRef(null);
  const seekRef = useRef(null);
  const elRef = useRef(null); // the <video>, still reachable while unmounting (React clears videoRef first)
  const netRetries = useRef(0);
  const loadRef = useRef(null); // AbortController of the current load()
  const pendingRef = useRef(null); // where playback is about to start, until the video gets there

  const [item, setItem] = useState(null);
  const [desc, setDesc] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState('');
  const [audioIndex, setAudioIndex] = useState(null);
  const [subIndex, setSubIndex] = useState(-1);
  const [quality, setQuality] = useState(0);

  const [paused, setPaused] = useState(true);
  const [waiting, setWaiting] = useState(true);
  const [time, setTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [buffered, setBuffered] = useState(0);
  const [volume, setVolume] = useState(() => Number(localStorage.getItem('manubrium.volume') ?? 1));
  const [muted, setMuted] = useState(false);
  const [showUi, setShowUi] = useState(true);
  const [menu, setMenu] = useState(null);
  const [hover, setHover] = useState(null); // {x, t}
  const [scrub, setScrub] = useState(null);
  const [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  const [segments, setSegments] = useState([]);
  const [nextEp, setNextEp] = useState(null);
  const [stats, setStats] = useState(null);

  const flash = useCallback((msg) => {
    setToast(msg);
    clearTimeout(flash.t);
    flash.t = setTimeout(() => setToast(''), 2600);
  }, []);

  // ---------- reporting ----------
  const position = useCallback(() => pendingRef.current ?? elRef.current?.currentTime ?? 0, []);
  const report = useCallback(() => {
    const v = elRef.current;
    const d = descRef.current;
    if (!v || !d) return null;
    return {
      ItemId: id,
      MediaSourceId: d.mediaSourceId,
      PlaySessionId: d.playSessionId,
      PositionTicks: Math.round(position() * TICKS),
      IsPaused: v.paused,
      IsMuted: v.muted,
      VolumeLevel: Math.round(v.volume * 100),
      PlayMethod: d.method,
      AudioStreamIndex: d.audioIndex ?? undefined,
      SubtitleStreamIndex: d.subIndex ?? -1,
      CanSeek: true,
    };
  }, [id, position]);

  const teardown = useCallback((final) => {
    const d = descRef.current;
    const body = report();
    if (final && body) reportStopped(body);
    if (d?.method === 'Transcode') stopEncoding(d.playSessionId);
    if (final) window.manubrium?.clearCache?.();
    hlsRef.current?.destroy();
    hlsRef.current = null;
  }, [report]);

  // ---------- load / reload ----------
  const load = useCallback(
    async ({ startSec = 0, audio, sub, forceTranscode = false, maxBitrate = 0, keepItem, noCache = false, play } = {}) => {
      const v = elRef.current;
      // A newer load (or leaving the player) cancels this one.
      loadRef.current?.abort();
      const ctrl = new AbortController();
      loadRef.current = ctrl;
      const { signal } = ctrl;
      // switching tracks or quality while paused stays paused
      const autoplay = play ?? !(keepItem && descRef.current && v.paused);
      pendingRef.current = startSec;
      setWaiting(true);
      setError('');
      try {
        const it = keepItem || (await getItem(id));
        if (signal.aborted) return;
        if (!keepItem) {
          setItem(it);
          touch(it.Id, it.SeriesId);
        }
        const ask = (o) =>
          getPlaybackInfo(id, {
            startTicks: Math.round(startSec * TICKS),
            audioIndex: o.audio ?? undefined,
            subIndex: o.sub ?? undefined,
            mediaSourceId: descRef.current?.mediaSourceId || query.ms,
            forceTranscode: o.force || maxBitrate > 0,
            maxBitrate: maxBitrate || undefined,
          });
        let info = await ask({ audio, sub, force: forceTranscode });
        if (signal.aborted) return;
        if (info.ErrorCode) throw new Error(`Playback error: ${info.ErrorCode}`);
        let d = resolveSource(id, info, descRef.current?.mediaSourceId || query.ms);
        let pendingAudio = null;

        // First start: apply the language preferences from Settings.
        if (audio === undefined && sub === undefined) {
          const pick = pickTracks(d.source, getSettings());
          const audioChange = pick.audio != null && pick.audio !== (d.source.DefaultAudioStreamIndex ?? pick.audio);
          const subStream = (d.source.MediaStreams || []).find((s) => s.Index === pick.sub);
          const needsBurn = subStream?.DeliveryMethod === 'Encode';
          // The server may have picked an image subtitle on its own and be burning it in.
          const burned = d.method === 'Transcode' && /SubtitleMethod=Encode/i.test(d.source.TranscodingUrl || '');
          const unwantedBurn = burned && !needsBurn;
          const canSwitchInPlace = d.method !== 'Transcode' && 'audioTracks' in HTMLMediaElement.prototype;
          if (needsBurn || unwantedBurn || (audioChange && !canSwitchInPlace)) {
            // let the server prepare the stream with the right tracks (video still copied when possible)
            if (audioChange && d.method !== 'Transcode') forceTranscode = 'audio';
            info = await ask({ audio: pick.audio, sub: pick.sub, force: forceTranscode });
            if (signal.aborted) return;
            if (info.ErrorCode) throw new Error(`Playback error: ${info.ErrorCode}`);
            d = resolveSource(id, info, descRef.current?.mediaSourceId || query.ms);
          } else if (audioChange) {
            pendingAudio = pick.audio; // switched inside the player once the file opens
          }
          audio = pick.audio;
          sub = pick.sub;
        }
        const src = d.source;
        d.audioIndex = audio ?? src.DefaultAudioStreamIndex ?? null;
        const subDefault = src.DefaultSubtitleStreamIndex ?? -1;
        d.subIndex = sub ?? subDefault;
        d.burnSub = d.method === 'Transcode' && /SubtitleMethod=Encode/i.test(src.TranscodingUrl || '');
        d.forced = forceTranscode;

        teardown(false);
        // the old stream may have cleared this, or the viewer may have moved it, while we were asking
        startSec = pendingRef.current ??= startSec;
        descRef.current = d;
        setDesc(d);
        setAudioIndex(d.audioIndex);
        setSubIndex(d.subIndex);

        const bufferMB = getSettings().streamBufferMB;
        if (d.hls && Hls.isSupported()) {
          const hls = new Hls({
            startPosition: startSec,
            // hls.js fills to whichever is larger, so keep the seconds low and let the MB limit govern.
            maxBufferSize: bufferMB > 0 ? bufferMB * 1024 * 1024 : 60 * 1024 * 1024,
            maxBufferLength: 40,
            maxMaxBufferLength: bufferMB > 0 ? 1200 : 180,
            backBufferLength: 90,
            enableWorker: true,
            lowLatencyMode: false,
            startFragPrefetch: true,
          });
          hlsRef.current = hls;
          let recoveries = []; // times of recent recovery attempts
          let manifestReady = false;
          hls.on(Hls.Events.MANIFEST_PARSED, () => (manifestReady = true));
          hls.on(Hls.Events.ERROR, (_e, data) => {
            if (!data.fatal || signal.aborted) return;
            const now = Date.now();
            recoveries = recoveries.filter((t) => now - t < 60_000);
            const network = data.type === Hls.ErrorTypes.NETWORK_ERROR;
            if (recoveries.length >= (manifestReady ? 4 : 2) || (!network && data.type !== Hls.ErrorTypes.MEDIA_ERROR)) {
              hls.stopLoad();
              setError('Stream failed: ' + data.details);
              setWaiting(false);
              return;
            }
            recoveries.push(now);
            if (!network) return hls.recoverMediaError();
            setTimeout(() => {
              if (signal.aborted) return;
              // without a manifest there is nothing for startLoad() to resume
              if (manifestReady) hls.startLoad();
              else hls.loadSource(d.url);
            }, 1000 * recoveries.length);
          });
          hls.loadSource(d.url);
          hls.attachMedia(v);
        } else {
          d.proxied = !!window.manubrium?.isElectron && bufferMB > 0 && !noCache;
          v.src = d.proxied ? `manubrium-stream://cache/?u=${encodeURIComponent(d.url)}&mb=${bufferMB}` : d.url;
          const once = { once: true, signal };
          v.addEventListener(
            'loadedmetadata',
            () => {
              if (pendingRef.current) v.currentTime = pendingRef.current;
            },
            once,
          );
          if (pendingAudio != null) {
            const onTracks = () => {
              if (switchAudioInPlace(v, d, pendingAudio)) return;
              // the player couldn't switch tracks itself: have the server send the right audio
              load({ startSec: position() || startSec, audio: pendingAudio, sub: d.subIndex, forceTranscode: 'audio', keepItem: it, play: autoplay });
            };
            v.addEventListener('loadedmetadata', onTracks, once);
          }
        }
        if (autoplay) v.play().catch(() => {});

        if (!startedRef.current.has(d.playSessionId)) {
          startedRef.current.add(d.playSessionId);
          setTimeout(() => {
            if (descRef.current !== d || !elRef.current) return;
            const b = report();
            if (b) reportStart(b);
          }, 500);
        }
        return d;
      } catch (e) {
        if (signal.aborted) return;
        setError(e.message || String(e));
        setWaiting(false);
      }
    },
    [id, query.ms, report, position, teardown],
  );

  // initial load
  useEffect(() => {
    const v = videoRef.current;
    elRef.current = v;
    descRef.current = null;
    startedRef.current = new Set();
    setItem(null);
    setNextEp(null);
    setSegments([]);
    const start = query.t ? Number(query.t) / TICKS : 0;
    load({ startSec: start });
    getMediaSegments(id).then(setSegments);
    return () => {
      loadRef.current?.abort();
      teardown(true);
      elRef.current = null;
      v.removeAttribute('src');
      v.load();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  useEffect(() => {
    if (item) getNextEpisode(item).then(setNextEp).catch(() => {});
  }, [item]);

  // periodic progress reporting
  useEffect(() => {
    const t = setInterval(() => {
      const b = report();
      if (b && !b.IsPaused) reportProgress(b);
    }, 10000);
    return () => clearInterval(t);
  }, [report]);

  // keep the display awake + media session
  useEffect(() => {
    window.manubrium?.setPlaying?.(!paused);
  }, [paused]);
  useEffect(() => () => window.manubrium?.setPlaying?.(false), []);
  useEffect(() => {
    if (!item || !('mediaSession' in navigator)) return;
    const art = imageFor(item, 'Primary', { width: 512 });
    navigator.mediaSession.metadata = new MediaMetadata({
      title: item.Name,
      artist: item.SeriesName || '',
      artwork: art ? [{ src: art.url, sizes: '512x512' }] : [],
    });
  }, [item]);

  // ---------- subtitles (text tracks rendered by our own overlay) ----------
  useEffect(() => {
    const v = videoRef.current;
    if (!v || !desc) return;
    [...v.querySelectorAll('track')].forEach((t) => t.remove());
    subRef.current?.replaceChildren();
    const stream = desc.source.MediaStreams?.find((s) => s.Index === subIndex && s.Type === 'Subtitle');
    if (!stream || desc.burnSub || stream.DeliveryMethod === 'Encode') return;
    let alive = true;
    let blobUrl;
    const url = stream.DeliveryMethod === 'External' || stream.DeliveryMethod === 'Embed' || stream.IsTextSubtitleStream
      ? subtitleUrl(id, desc.mediaSourceId, stream.Index)
      : null;
    if (!url) return;
    fetch(url, { headers: { Authorization: authHeader() } })
      .then((r) => {
        if (!r.ok) throw new Error(r.status);
        return r.text();
      })
      .then((text) => {
        if (!alive) return;
        blobUrl = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
        const track = document.createElement('track');
        track.kind = 'subtitles';
        track.src = blobUrl;
        track.default = true;
        v.appendChild(track);
        track.track.mode = 'hidden';
        track.track.oncuechange = () => {
          const el = subRef.current;
          if (!el) return;
          const cues = [...(track.track.activeCues || [])];
          el.replaceChildren(
            ...cues.map((c) => {
              const line = document.createElement('div');
              line.className = 'cue';
              line.append(c.getCueAsHTML());
              return line;
            }),
          );
        };
      })
      .catch(() => flash('Could not load subtitles'));
    return () => {
      alive = false;
      if (blobUrl) URL.revokeObjectURL(blobUrl);
    };
  }, [desc, subIndex, id, flash]);

  // ---------- video events ----------
  useEffect(() => {
    const v = videoRef.current;
    const on = (ev, fn) => v.addEventListener(ev, fn);
    const off = (ev, fn) => v.removeEventListener(ev, fn);
    const h = {
      play: () => setPaused(false),
      pause: () => {
        setPaused(true);
        const b = report();
        if (b) reportProgress(b);
      },
      playing: () => {
        pendingRef.current = null;
        netRetries.current = 0;
        setWaiting(false);
      },
      waiting: () => setWaiting(true),
      seeking: () => setWaiting(true),
      seeked: () => setWaiting(false),
      canplay: () => {
        // paused reloads never fire "playing"; HLS can be ready before it has jumped to the start point
        if (Math.abs(v.currentTime - (pendingRef.current ?? 0)) < 5) pendingRef.current = null;
        setWaiting(false);
      },
      timeupdate: () => {
        setTime(v.currentTime);
        if (v.buffered.length) {
          for (let i = 0; i < v.buffered.length; i++) {
            if (v.buffered.start(i) <= v.currentTime + 0.5 && v.buffered.end(i) >= v.currentTime) {
              setBuffered(v.buffered.end(i));
              break;
            }
          }
        }
      },
      durationchange: () => setDuration(isFinite(v.duration) ? v.duration : 0),
      volumechange: () => {
        setVolume(v.volume);
        setMuted(v.muted);
        localStorage.setItem('manubrium.volume', String(v.volume));
      },
      error: () => {
        const d = descRef.current;
        if (!d || !v.error || v.error.code === 1 || !v.currentSrc) return;
        const pos = position();
        const network = v.error.code === 2;
        if (d.proxied) {
          // Cache layer failed → stream straight from the server, still direct play.
          flash('Read-ahead cache unavailable — streaming directly');
          load({ startSec: pos, audio: d.audioIndex, sub: d.subIndex, forceTranscode: d.forced, maxBitrate: quality, keepItem: item, noCache: true });
        } else if (network && !hlsRef.current) {
          // The connection dropped. The file itself is fine, so retry it rather than transcode.
          if (netRetries.current >= 5) return setError('The connection to the server was lost.');
          setWaiting(true);
          const { signal } = loadRef.current;
          setTimeout(
            () => !signal.aborted && load({ startSec: pos, audio: d.audioIndex, sub: d.subIndex, forceTranscode: d.forced, maxBitrate: quality, keepItem: item, noCache: true }),
            1000 * 2 ** netRetries.current++,
          );
        } else if (d.method !== 'Transcode') {
          // Direct play failed in the decoder → transparently fall back to a transcode.
          flash('Direct play failed — switching to transcode');
          load({ startSec: pos, audio: d.audioIndex, sub: d.subIndex, forceTranscode: true, keepItem: item });
        } else if (!hlsRef.current) {
          setError('This file could not be played.');
        }
      },
    };
    Object.entries(h).forEach(([k, fn]) => on(k, fn));
    v.volume = volume;
    return () => Object.entries(h).forEach(([k, fn]) => off(k, fn));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [report, load, position, item, flash, quality]);

  // ---------- duration fallback (some direct streams report Infinity) ----------
  const total = duration || (item?.RunTimeTicks ? item.RunTimeTicks / TICKS : 0);

  // ---------- controls autohide ----------
  const poke = useCallback(() => {
    setShowUi(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => {
      if (!videoRef.current?.paused) setShowUi(false);
    }, 2800);
  }, []);
  useEffect(() => {
    if (paused || menu) {
      setShowUi(true);
      clearTimeout(hideTimer.current);
    } else poke();
  }, [paused, menu, poke]);
  // Wake the controls on any pointer activity: document-level events, plus the desktop
  // app's cursor watcher for areas where the page receives no mouse events at all.
  useEffect(() => {
    const evs = ['pointermove', 'pointerdown', 'wheel', 'touchstart'];
    evs.forEach((e) => document.addEventListener(e, poke, { passive: true, capture: true }));
    window.manubrium?.watchCursor?.(true);
    const off = window.manubrium?.onCursorMove?.(poke);
    return () => {
      evs.forEach((e) => document.removeEventListener(e, poke, { capture: true }));
      window.manubrium?.watchCursor?.(false);
      off?.();
    };
  }, [poke]);

  // ---------- actions ----------
  const togglePlay = useCallback(() => {
    const v = videoRef.current;
    if (v.paused) v.play().catch(() => {});
    else v.pause();
  }, []);
  const seekTo = useCallback(
    (t) => {
      const v = videoRef.current;
      const to = Math.max(0, Math.min(t, (total || v.duration || Infinity) - 0.5));
      // still starting up: just move the start point
      if (pendingRef.current !== null) pendingRef.current = to;
      if (v.readyState > 0) v.currentTime = to;
      setTime(to);
    },
    [total],
  );
  const seekBy = useCallback((d) => seekTo(position() + d), [seekTo, position]);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    else document.documentElement.requestFullscreen().catch(() => {});
  }, []);
  useEffect(() => {
    const on = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', on);
    return () => document.removeEventListener('fullscreenchange', on);
  }, []);

  const exit = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen();
    if (history.length > 1) back();
    else navigate('/', { replace: true });
  }, []);

  const playNext = useCallback(() => {
    if (nextEp) navigate(`/play/${nextEp.Id}`, { replace: true });
  }, [nextEp]);

  const pickAudio = useCallback(
    (idx) => {
      setMenu(null);
      const v = videoRef.current;
      const d = descRef.current;
      if (!d || idx === d.audioIndex) return;
      if (switchAudioInPlace(v, d, idx)) {
        // In-place switch, no reload — keeps direct play.
        d.audioIndex = idx;
        setAudioIndex(idx);
        return;
      }
      // A direct stream always carries the file's default track, so ask the server for this one.
      load({ startSec: position(), audio: idx, sub: d.subIndex, forceTranscode: d.forced || (d.method !== 'Transcode' && 'audio'), maxBitrate: quality, keepItem: item });
    },
    [load, position, quality, item],
  );

  const pickSub = useCallback(
    (idx) => {
      setMenu(null);
      const d = descRef.current;
      if (!d) return;
      const stream = d.source.MediaStreams.find((s) => s.Index === idx);
      const needsBurn = stream && stream.DeliveryMethod === 'Encode';
      if (needsBurn || d.burnSub) {
        if (needsBurn) flash('Image subtitles need burn-in — transcoding');
        load({ startSec: position(), audio: d.audioIndex, sub: idx, forceTranscode: d.forced, maxBitrate: quality, keepItem: item });
        return;
      }
      d.subIndex = idx;
      setSubIndex(idx);
    },
    [load, position, quality, item, flash],
  );

  const pickQuality = useCallback(
    (bitrate) => {
      setMenu(null);
      setQuality(bitrate);
      const d = descRef.current;
      load({ startSec: position(), audio: d?.audioIndex, sub: d?.subIndex, maxBitrate: bitrate, keepItem: item });
    },
    [load, position, item],
  );

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e) => {
      if (e.target.tagName === 'INPUT') return;
      const v = videoRef.current;
      poke();
      switch (e.key) {
        case ' ':
        case 'k':
          e.preventDefault();
          togglePlay();
          break;
        case 'ArrowLeft':
        case 'j':
          seekBy(e.shiftKey ? -30 : -10);
          break;
        case 'ArrowRight':
        case 'l':
          seekBy(e.shiftKey ? 30 : 10);
          break;
        case 'ArrowUp':
          e.preventDefault();
          v.volume = Math.min(1, v.volume + 0.05);
          flash(`Volume ${Math.round(v.volume * 100)}%`);
          break;
        case 'ArrowDown':
          e.preventDefault();
          v.volume = Math.max(0, v.volume - 0.05);
          flash(`Volume ${Math.round(v.volume * 100)}%`);
          break;
        case 'f':
          toggleFullscreen();
          break;
        case 'm':
          v.muted = !v.muted;
          break;
        case 'n':
          playNext();
          break;
        case 'i':
          setMenu((m) => (m === 'info' ? null : 'info'));
          break;
        case 'Escape':
          if (menu) setMenu(null);
          else if (document.fullscreenElement) document.exitFullscreen();
          else exit();
          break;
        default:
          if (/^[0-9]$/.test(e.key) && total) seekTo((total * Number(e.key)) / 10);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [togglePlay, seekBy, seekTo, toggleFullscreen, exit, playNext, poke, flash, menu, total]);

  // ---------- media segments (skip intro) & up next ----------
  const activeSegment = useMemo(() => {
    const t = time * TICKS;
    return segments.find((s) => ['Intro', 'Recap', 'Preview'].includes(s.Type) && t >= s.StartTicks && t < s.EndTicks - 2 * TICKS);
  }, [segments, time]);
  const inOutro = useMemo(() => {
    const t = time * TICKS;
    return segments.some((s) => s.Type === 'Outro' && t >= s.StartTicks);
  }, [segments, time]);
  const skipSegment = useCallback(() => activeSegment && seekTo(activeSegment.EndTicks / TICKS), [activeSegment, seekTo]);
  useEffect(() => {
    if (activeSegment && settings.autoSkipIntro && activeSegment.Type === 'Intro') {
      skipSegment();
      flash('Skipped intro');
    }
  }, [activeSegment, settings.autoSkipIntro, skipSegment, flash]);

  const remaining = total - time;
  const showUpNext = !!nextEp && total > 120 && (inOutro || remaining < 30);
  useEffect(() => {
    const v = videoRef.current;
    const onEnd = () => {
      if (nextEp && getSettings().autoplayNext) playNext();
      else exit();
    };
    v.addEventListener('ended', onEnd);
    return () => v.removeEventListener('ended', onEnd);
  }, [nextEp, playNext, exit]);

  // ---------- stats overlay ----------
  useEffect(() => {
    if (menu !== 'info') return;
    const tick = async () => {
      const v = videoRef.current;
      if (!v) return;
      let end = v.currentTime;
      for (let i = 0; i < v.buffered.length; i++) if (v.buffered.start(i) <= end + 0.5 && v.buffered.end(i) > end) end = v.buffered.end(i);
      const ahead = end - v.currentTime;
      const q = v.getVideoPlaybackQuality?.();
      const c = descRef.current?.proxied ? await window.manubrium?.cacheStats?.() : null;
      const hls = hlsRef.current;
      let hlsBytes = null;
      if (hls && v.buffered.length) {
        // rough: seconds buffered ahead × stream bitrate
        const br = descRef.current?.source?.Bitrate || 0;
        hlsBytes = br ? (ahead * br) / 8 : null;
      }
      const toMB = (b) => (b / 1048576).toFixed(0);
      setStats({
        cache: c
          ? `${toMB(c.aheadBytes)} / ${toMB(c.maxBytes)} MB ahead${c.done ? ' (end of file)' : ''}`
          : hlsBytes != null
            ? `~${toMB(hlsBytes)} / ${getSettings().streamBufferMB || 60} MB`
            : descRef.current?.proxied === false && !hls
              ? 'Browser-managed'
              : null,
        res: `${v.videoWidth}×${v.videoHeight}`,
        dropped: q ? `${q.droppedVideoFrames} / ${q.totalVideoFrames}` : '—',
        ahead: ahead.toFixed(1) + 's',
      });
    };
    tick();
    const t = setInterval(tick, 1000);
    return () => clearInterval(t);
  }, [menu]);

  // ---------- seek bar ----------
  const trick = useMemo(() => (desc ? trickplayFor(item, desc.mediaSourceId) : null), [item, desc?.mediaSourceId]);
  const [sheetUrls, setSheetUrls] = useState({});
  useEffect(() => {
    setSheetUrls({});
    return () => trick?.dispose();
  }, [trick]);
  // Preview sheets load when pointed at (plus their neighbours), not all at startup.
  const hoverSheet =
    hover && trick
      ? Math.floor(Math.min(trick.ThumbnailCount - 1, Math.floor((hover.t * 1000) / trick.Interval)) / (trick.TileWidth * trick.TileHeight))
      : null;
  useEffect(() => {
    if (hoverSheet === null) return;
    let alive = true;
    for (const i of [hoverSheet, hoverSheet + 1, hoverSheet - 1]) {
      if (i < 0 || i >= trick.sheets) continue;
      trick
        .load(i)
        .then((u) => alive && setSheetUrls((s) => (s[i] === u ? s : { ...s, [i]: u })))
        .catch(() => {});
    }
    return () => {
      alive = false;
    };
  }, [trick, hoverSheet]);
  const posFromEvent = (e) => {
    const r = seekRef.current.getBoundingClientRect();
    const x = Math.max(0, Math.min(e.clientX - r.left, r.width));
    return { x, t: (x / r.width) * total, w: r.width };
  };
  const onSeekDown = (e) => {
    e.preventDefault();
    const p = posFromEvent(e);
    setScrub(p.t);
    const move = (ev) => {
      const q = posFromEvent(ev);
      setScrub(q.t);
      setHover(q);
    };
    const up = (ev) => {
      const q = posFromEvent(ev);
      seekTo(q.t);
      setScrub(null);
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
    };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
  };

  const shownTime = scrub ?? time;
  const pct = total ? (shownTime / total) * 100 : 0;
  const bufPct = total ? Math.min(100, (buffered / total) * 100) : 0;

  let thumb = null;
  if (hover && trick) {
    const idx = Math.min(trick.ThumbnailCount - 1, Math.floor((hover.t * 1000) / trick.Interval));
    const per = trick.TileWidth * trick.TileHeight;
    const within = idx % per;
    const scale = 220 / trick.Width;
    thumb = {
      url: sheetUrls[hoverSheet],
      w: trick.Width * scale,
      h: trick.Height * scale,
      bx: -(within % trick.TileWidth) * trick.Width * scale,
      by: -Math.floor(within / trick.TileWidth) * trick.Height * scale,
      bw: trick.Width * trick.TileWidth * scale,
      bh: trick.Height * trick.TileHeight * scale,
    };
  }

  // ---------- menus ----------
  const streams = desc?.source.MediaStreams || [];
  const audios = streams.filter((s) => s.Type === 'Audio');
  const subs = streams.filter((s) => s.Type === 'Subtitle');
  const video = streams.find((s) => s.Type === 'Video');
  const curAudio = audios.find((s) => s.Index === audioIndex);

  const methodBadge =
    desc &&
    (desc.method === 'Transcode' && desc.audioOnly ? (
      <span className="pbadge soft" title={desc.reasons.map(reasonLabel).join(', ')}>
        <IconBolt /> Direct video · audio converted
      </span>
    ) : desc.method === 'Transcode' ? (
      <span className="pbadge warn" title={desc.reasons.map(reasonLabel).join(', ')}>
        Transcoding
      </span>
    ) : (
      <span className="pbadge good">
        <IconBolt /> {desc.method === 'DirectPlay' ? 'Direct Play' : 'Direct Stream'}
      </span>
    ));

  const title = item?.Type === 'Episode' ? item.SeriesName : item?.Name;
  const subtitle = item?.Type === 'Episode' ? `${episodeLabel(item)} · ${item.Name}` : item?.ProductionYear;

  return (
    <div
      className={`player ${showUi ? '' : 'idle'}`}
      onMouseMove={poke}
    >
      <video
        ref={videoRef}
        className="player-video"
        preload="auto"
        playsInline
        onClick={() => (menu ? setMenu(null) : togglePlay())}
        onDoubleClick={toggleFullscreen}
      />
      <div
        ref={subRef}
        className={`subs ${showUi ? 'lifted' : ''}`}
        style={{ fontSize: `calc(clamp(18px, 2.6vw, 44px) * ${settings.subtitleSize / 100})` }}
      />

      {(waiting || !desc) && !error && (
        <div className="spinner-wrap">
          {!desc && item && <Img src={imageFor(item, 'Backdrop', { width: 1280 })} className="player-poster" eager />}
          <div className="spinner" />
        </div>
      )}
      {error && (
        <div className="player-error glass">
          <strong>Playback failed</strong>
          <p>{error}</p>
          <div className="actions">
            <button className="btn btn-primary" onClick={() => load({ startSec: position(), forceTranscode: true, keepItem: item || undefined, play: true })}>
              Try transcoding
            </button>
            <button className="btn btn-glass" onClick={exit}>
              Go back
            </button>
          </div>
        </div>
      )}
      {toast && <div className="ptoast glass">{toast}</div>}

      <div className="pui-top">
        <button className="icon-btn big" onClick={exit} aria-label="Back">
          <IconBack />
        </button>
        <div className="ptitle">
          <div className="ptitle-main">{title}</div>
          {subtitle && <div className="ptitle-sub">{subtitle}</div>}
        </div>
        {methodBadge}
      </div>

      {activeSegment && !settings.autoSkipIntro && (
        <button className="skip-btn glass" onClick={skipSegment}>
          Skip {activeSegment.Type.toLowerCase()} <IconSkipNext />
        </button>
      )}

      {showUpNext && (
        <div className="upnext glass">
          <Img src={imageFor(nextEp, 'Primary', { width: 400 })} className="upnext-img" />
          <div className="upnext-body">
            <div className="dim small">Up next{remaining > 0 ? ` · ${Math.ceil(remaining)}s` : ''}</div>
            <div className="upnext-title">
              {episodeLabel(nextEp)} · {nextEp.Name}
            </div>
            <button className="btn btn-primary sm" onClick={playNext}>
              <IconPlay /> Play now
            </button>
          </div>
        </div>
      )}

      <div className="pui-bottom">
        <div
          className="seek"
          ref={seekRef}
          onPointerDown={onSeekDown}
          onPointerMove={(e) => setHover(posFromEvent(e))}
          onPointerLeave={() => scrub === null && setHover(null)}
        >
          <div className="seek-track">
            <div className="seek-buf" style={{ width: `${bufPct}%` }} />
            <div className="seek-fill" style={{ width: `${pct}%` }} />
            {segments
              .filter((s) => ['Intro', 'Outro', 'Recap'].includes(s.Type) && total)
              .map((s) => (
                <div
                  key={s.Id}
                  className="seek-seg"
                  style={{ left: `${(s.StartTicks / TICKS / total) * 100}%`, width: `${((s.EndTicks - s.StartTicks) / TICKS / total) * 100}%` }}
                />
              ))}
          </div>
          <div className="seek-knob" style={{ left: `${pct}%` }} />
          {hover && (
            <div className="seek-hover" style={{ left: Math.max(thumb ? thumb.w / 2 : 30, Math.min(hover.x, (hover.w || 0) - (thumb ? thumb.w / 2 : 30))) }}>
              {thumb && (
                <div
                  className="seek-thumb"
                  style={{
                    width: thumb.w,
                    height: thumb.h,
                    backgroundImage: thumb.url ? `url("${thumb.url}")` : undefined,
                    backgroundPosition: `${thumb.bx}px ${thumb.by}px`,
                    backgroundSize: `${thumb.bw}px ${thumb.bh}px`,
                  }}
                />
              )}
              <span>{clock(hover.t)}</span>
            </div>
          )}
        </div>

        <div className="pcontrols">
          <div className="pgroup">
            <button className="icon-btn big" onClick={togglePlay} aria-label={paused ? 'Play' : 'Pause'}>
              {paused ? <IconPlay /> : <IconPause />}
            </button>
            <button className="icon-btn" onClick={() => seekBy(-10)} aria-label="Back 10 seconds">
              <IconReplay />
            </button>
            <button className="icon-btn" onClick={() => seekBy(10)} aria-label="Forward 10 seconds">
              <IconForward />
            </button>
            {nextEp && (
              <button className="icon-btn" onClick={playNext} aria-label="Next episode" title={`Next: ${nextEp.Name}`}>
                <IconSkipNext />
              </button>
            )}
            <div className="volume">
              <button className="icon-btn" onClick={() => (videoRef.current.muted = !videoRef.current.muted)} aria-label="Mute">
                {muted || volume === 0 ? <IconMute /> : <IconVolume />}
              </button>
              <input
                type="range"
                min="0"
                max="1"
                step="0.01"
                value={muted ? 0 : volume}
                style={{ '--v': `${(muted ? 0 : volume) * 100}%` }}
                onChange={(e) => {
                  videoRef.current.volume = Number(e.target.value);
                  videoRef.current.muted = false;
                }}
              />
            </div>
            <div className="ptime">
              {clock(shownTime)} <span className="dim">/ {clock(total)}</span>
            </div>
          </div>
          <div className="pgroup">
            {total > 0 && <span className="dim small ends">Ends {endsAt(total * TICKS, shownTime * TICKS)}</span>}
            <div className="pmenu-anchor">
              <button className={`icon-btn ${menu === 'subs' ? 'active' : ''}`} onClick={() => setMenu(menu === 'subs' ? null : 'subs')} aria-label="Subtitles" disabled={!subs.length}>
                <IconSubtitles />
              </button>
              {menu === 'subs' && (
                <Menu
                  title="Subtitles"
                  onClose={() => setMenu(null)}
                  onPick={(it) => pickSub(it.key)}
                  items={[
                    { key: -1, label: 'Off', active: subIndex === -1 },
                    ...subs.map((s) => ({
                      key: s.Index,
                      label: streamLabel(s),
                      hint: s.DeliveryMethod === 'Encode' ? 'Burn-in (transcode)' : s.IsExternal ? 'External' : undefined,
                      active: s.Index === subIndex,
                    })),
                  ]}
                />
              )}
            </div>
            <div className="pmenu-anchor">
              <button className={`icon-btn ${menu === 'audio' ? 'active' : ''}`} onClick={() => setMenu(menu === 'audio' ? null : 'audio')} aria-label="Audio" disabled={audios.length < 2}>
                <IconAudio />
              </button>
              {menu === 'audio' && (
                <Menu
                  title="Audio"
                  onClose={() => setMenu(null)}
                  onPick={(it) => pickAudio(it.key)}
                  items={audios.map((s) => ({ key: s.Index, label: streamLabel(s), active: s.Index === audioIndex }))}
                />
              )}
            </div>
            <div className="pmenu-anchor">
              <button className={`icon-btn ${menu === 'quality' ? 'active' : ''}`} onClick={() => setMenu(menu === 'quality' ? null : 'quality')} aria-label="Quality">
                <IconGauge />
              </button>
              {menu === 'quality' && (
                <Menu
                  title="Quality"
                  onClose={() => setMenu(null)}
                  onPick={(it) => pickQuality(it.key)}
                  items={QUALITIES.map(([b, l, h]) => ({ key: b, label: l, hint: h, active: quality === b }))}
                />
              )}
            </div>
            <button className={`icon-btn ${menu === 'info' ? 'active' : ''}`} onClick={() => setMenu(menu === 'info' ? null : 'info')} aria-label="Playback info">
              <IconInfo />
            </button>
            <button className="icon-btn" onClick={toggleFullscreen} aria-label="Fullscreen">
              {fullscreen ? <IconExitFullscreen /> : <IconFullscreen />}
            </button>
          </div>
        </div>
      </div>

      {menu === 'info' && desc && (
        <div className="pstats glass">
          <div className="pmenu-title">Playback info</div>
          <dl>
            <dt>Method</dt>
            <dd>{desc.method.replace(/([a-z])([A-Z])/g, '$1 $2')}</dd>
            {desc.reasons.length > 0 && (
              <>
                <dt>Reason</dt>
                <dd>{desc.reasons.map(reasonLabel).join(', ')}</dd>
              </>
            )}
            <dt>Container</dt>
            <dd>{desc.source.Container}</dd>
            {video && (
              <>
                <dt>Video</dt>
                <dd>
                  {video.Codec?.toUpperCase()} {video.Profile} · {video.Width}×{video.Height} · {video.VideoRangeType || video.VideoRange}
                  {video.BitRate ? ` · ${(video.BitRate / 1e6).toFixed(1)} Mbps` : ''}
                </dd>
              </>
            )}
            {curAudio && (
              <>
                <dt>Audio</dt>
                <dd>{streamLabel(curAudio)}</dd>
              </>
            )}
            {stats && (
              <>
                <dt>Rendering</dt>
                <dd>{stats.res}</dd>
                <dt>Dropped frames</dt>
                <dd>{stats.dropped}</dd>
                <dt>Buffer ahead</dt>
                <dd>{stats.ahead}</dd>
                {stats.cache && (
                  <>
                    <dt>Stream buffer</dt>
                    <dd>{stats.cache}</dd>
                  </>
                )}
              </>
            )}
          </dl>
        </div>
      )}
    </div>
  );
}
