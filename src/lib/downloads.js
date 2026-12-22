// Offline downloads as the page sees them (the files are kept by electron/downloads.cjs).
import { useSyncExternalStore } from 'react';
import { authHeader, getAccounts, getAuth, getItem, getMediaSegments, onAuthChange, request } from '../api/client.js';
import { getPlaybackInfo, playbackSettled, TICKS } from '../api/playback.js';
import { touch } from './cache.js';
import { onMessage } from './socket.js';

const app = window.manubrium?.downloads;
export const canDownload = !!app;

let all = [];
let mine = [];
const subs = new Set();
const set = (list) => {
  all = list;
  mine = all.filter((d) => d.account === getAuth()?.key);
  subs.forEach((s) => s());
};
const subscribe = (cb) => {
  subs.add(cb);
  return () => subs.delete(cb);
};
/** This account's downloads. */
export const useDownloads = () => useSyncExternalStore(subscribe, () => mine);
export const offlineCopy = (itemId) => mine.find((d) => d.itemId === itemId && d.status === 'done') || null;
export const { pause: pauseDownload, resume: resumeDownload, remove: removeDownload, showFolder, chooseFolder } = app || {};

const offlineUrl = (d, part) => `manubrium-stream://offline/${d.id}/${part}`;
export const offlinePoster = (d) => (d.parts.includes('poster') ? { url: offlineUrl(d, 'poster') } : null);

const isAss = (s) => /^(ass|ssa)$/i.test(s.Codec || '');

/** Downloads a movie or episode. Throws with a reason if it could not be played offline. */
export async function download(itemId) {
  const [item, info, segments] = await Promise.all([getItem(itemId), getPlaybackInfo(itemId), getMediaSegments(itemId)]);
  const source = info.MediaSources?.find((m) => m.Id === itemId) || info.MediaSources?.[0];
  if (!source) throw new Error('The server has no file for this title.');
  if (!source.SupportsDirectPlay)
    throw new Error("This file only plays here after the server converts it (often because of DTS or TrueHD sound), so a downloaded copy wouldn't work.");
  const auth = getAuth();
  const extras = [];
  const base = `/Videos/${itemId}/${source.Id}/Subtitles`;
  for (const s of (source.MediaStreams || []).filter((x) => x.Type === 'Subtitle' && x.DeliveryMethod === 'External')) {
    const text = s.IsTextSubtitleStream;
    // images come in the form the server offered; text always as VTT, plus the styled original
    if (!text && s.DeliveryUrl?.startsWith('/')) extras.push({ part: `sub-${s.Index}`, path: s.DeliveryUrl.replace(/([?&])(api_?key)=[^&]*/gi, '$1'), ext: 'sup' });
    if (text) extras.push({ part: `sub-${s.Index}`, path: `${base}/${s.Index}/0/Stream.vtt`, ext: 'vtt' });
    if (text && isAss(s)) extras.push({ part: `ass-${s.Index}`, path: `${base}/${s.Index}/0/Stream.ass`, ext: 'ass' });
  }
  for (const a of (source.MediaAttachments || []).filter((x) => /font|opentype|truetype/i.test(x.MimeType || '')))
    extras.push({ part: `font-${a.Index}`, path: `/Videos/${itemId}/${source.Id}/Attachments/${a.Index}`, ext: 'font' });
  const poster = item.Type === 'Episode' && item.SeriesPrimaryImageTag ? item.SeriesId : item.Id;
  extras.push({ part: 'poster', path: `/Items/${poster}/Images/Primary?fillWidth=400&quality=90&format=Jpg`, ext: 'jpg' });
  const n = (x) => String(x ?? 0).padStart(2, '0');
  const episode = item.Type === 'Episode';
  await app.add({
    account: auth.key,
    server: auth.server,
    item: { ...item, segments },
    source,
    size: source.Size,
    container: (source.Container || 'mkv').split(',')[0],
    title: episode ? `S${n(item.ParentIndexNumber)}E${n(item.IndexNumber)} ${item.Name}` : `${item.Name}${item.ProductionYear ? ` (${item.ProductionYear})` : ''}`,
    group: episode ? item.SeriesName : null,
    extras,
  });
}

/** What the player needs to play a downloaded copy, in the shape resolveSource() returns. */
export function offlineSource(d) {
  const has = (part) => d.parts.includes(part);
  const source = {
    ...d.source,
    MediaStreams: (d.source.MediaStreams || [])
      .filter((s) => s.Type !== 'Subtitle' || has(`sub-${s.Index}`))
      .map((s) => (s.Type === 'Subtitle' ? { ...s, OfflineUrl: offlineUrl(d, `sub-${s.Index}`), OfflineAss: has(`ass-${s.Index}`) ? offlineUrl(d, `ass-${s.Index}`) : undefined } : s)),
    OfflineFonts: d.parts.filter((p) => p.startsWith('font-')).map((p) => offlineUrl(d, p)),
  };
  return { source, mediaSourceId: source.Id, playSessionId: crypto.randomUUID().replace(/-/g, ''), url: offlineUrl(d, 'video'), method: 'DirectPlay', hls: false, reasons: [], offline: d.id };
}

/** The next downloaded episode, for watching a show without a connection. */
export function nextOffline(item) {
  const place = (i) => (i.ParentIndexNumber || 0) * 10_000 + (i.IndexNumber || 0);
  if (item.Type !== 'Episode') return null;
  return (
    mine
      .filter((d) => d.status === 'done' && d.item.SeriesId === item.SeriesId && place(d.item) > place(item))
      .map((d) => d.item)
      .sort((a, b) => place(a) - place(b))[0] || null
  );
}

/** Position to start a downloaded title from, in ticks. */
export const resumeTicks = (d) => (d.progress ? (d.progress.played ? 0 : d.progress.ticks) : d.item.UserData?.PlaybackPositionTicks || 0);

/** Remembers where you are on this computer; the server hears about it when it can be reached. */
export function saveOfflineProgress(id, seconds, total) {
  if (!(seconds > 0)) return;
  const played = total > 0 && seconds / total > 0.9;
  app.progress(id, { ticks: played ? 0 : seconds * TICKS, played });
}

let syncing = false;
export async function syncOfflineProgress() {
  if (syncing) return;
  syncing = true;
  try {
    await playbackSettled();
    for (const d of mine.filter((x) => x.progress?.dirty)) {
      const { ticks, played, at } = d.progress;
      const query = { userId: getAuth().userId };
      const now = await request(`/UserItems/${d.itemId}/UserData`, { query }).catch((e) => {
        if (e.status === 404) return null; // no longer on the server
        throw e;
      });
      // watched somewhere else since: that is the newer truth
      if (now && !(Date.parse(now.LastPlayedDate) > at))
        await request(`/UserItems/${d.itemId}/UserData`, { method: 'POST', query, body: { PlaybackPositionTicks: ticks, LastPlayedDate: new Date(at).toISOString(), ...(played ? { Played: true } : {}) } });
      app.progress(d.id, { at, synced: true });
      touch(d.itemId);
    }
  } catch {
    /* still offline: next time */
  } finally {
    syncing = false;
  }
}

export function startDownloads() {
  if (!app) return;
  app.onChange(set);
  app.list().then(set);
  const signIn = () => {
    set(all);
    getAccounts().forEach((a) => app.signIn(a.key, a.server, authHeader(a.token, a.deviceId)));
  };
  signIn();
  onAuthChange(signIn);
  onMessage('open', syncOfflineProgress);
}
