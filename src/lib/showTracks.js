// Remembers the audio and subtitle tracks you pick by hand, per show, for its other episodes.
import { getAuth } from '../api/client.js';

const KEY = 'manubrium.showTracks';
const MAX = 400;
const read = () => {
  try {
    return JSON.parse(localStorage.getItem(KEY)) || {};
  } catch {
    return {};
  }
};
const idOf = (seriesId) => `${getAuth()?.key}|${seriesId}`;
const describe = (s) => ({ lang: (s.Language || '').toLowerCase(), title: (s.Title || '').toLowerCase(), forced: !!s.IsForced });

/** kind: 'audio' | 'sub'. `stream` undefined means subtitles off. */
export function rememberTrack(item, kind, stream) {
  if (item?.Type !== 'Episode' || !item.SeriesId) return;
  const all = read();
  const id = idOf(item.SeriesId);
  const entry = { ...all[id], [kind]: stream ? describe(stream) : 'off' };
  delete all[id]; // re-insert as the newest
  all[id] = entry;
  const keys = Object.keys(all);
  if (keys.length > MAX) delete all[keys[0]];
  localStorage.setItem(KEY, JSON.stringify(all));
}

/** Best match for a remembered track: same language, then same title, then same forced flag. */
export function findTrack(streams, want) {
  let best = null;
  let bestScore = 0;
  for (const s of streams) {
    const d = describe(s);
    if (d.lang !== want.lang) continue;
    const score = 1 + (d.title === want.title ? 4 : 0) + (d.forced === want.forced ? 2 : 0);
    if (score > bestScore) [best, bestScore] = [s, score];
  }
  return best;
}

/** Replaces the settings' choice with what was picked for this show, where this episode has it. */
export function forShow(item, source, pick) {
  const saved = item?.SeriesId && read()[idOf(item.SeriesId)];
  if (!saved) return pick;
  const streams = source.MediaStreams || [];
  const out = { ...pick };
  if (saved.audio && saved.audio !== 'off') out.audio = findTrack(streams.filter((s) => s.Type === 'Audio' && !s.IsExternal), saved.audio)?.Index ?? pick.audio;
  if (saved.sub === 'off') out.sub = -1;
  else if (saved.sub) out.sub = findTrack(streams.filter((s) => s.Type === 'Subtitle'), saved.sub)?.Index ?? pick.sub;
  return out;
}
