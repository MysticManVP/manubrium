import { useSyncExternalStore } from 'react';
import { getAuth, onAuthChange, request } from '../api/client.js';

// Asking for new movies and shows. The app only ever talks to the Jellyfin server; the
// "Manubrium Requests" plugin there passes the request on to Seerr:
// https://github.com/MysticManVP/jellyfin-plugin-manubrium-requests
const BASE = '/Manubrium/Requests';
const NONE = { movies: false, shows: false };

let allowed = NONE;
const subs = new Set();
const set = (next) => {
  allowed = next;
  subs.forEach((s) => s());
};

/** Asks the server what this account may request. Servers without the plugin answer 404: nothing. */
async function check() {
  const key = getAuth()?.key;
  if (!key) return set(NONE);
  const r = await request(`${BASE}/Status`).catch(() => null);
  if (getAuth()?.key === key) set(r ? { movies: r.Movies === true, shows: r.Shows === true } : NONE);
}

export function startRequests() {
  let key = getAuth()?.key;
  onAuthChange((a) => {
    if (a?.key === key) return;
    key = a?.key;
    set(NONE);
    check();
  });
  // picks up a plugin or permission that was added while the app was open
  window.addEventListener('focus', () => Date.now() - last > 60_000 && recheck());
  let last = 0;
  const recheck = () => {
    last = Date.now();
    check();
  };
  recheck();
}

export const useCanRequest = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => allowed,
  );

export const getTrending = (page, signal) => request(`${BASE}/Trending`, { query: { page }, signal });
export const searchNew = (query, page, signal) => request(`${BASE}/Search`, { query: { query, page }, signal });
export const getNewSeasons = (id) => request(`${BASE}/Shows/${id}/Seasons`);
// What Seerr knows about a title. Older plugins answer 404: then there is just less to show.
const about = (type, id, more = '') => request(`${BASE}/${type === 'tv' ? 'Shows' : 'Movies'}/${id}${more}`).catch(() => null);
export const getAbout = (type, id) => about(type, id);
export const getRatings = (type, id) => about(type, id, '/Ratings');
export const ask = (type, id, seasons) => request(BASE, { method: 'POST', body: { Type: type, Id: id, Seasons: seasons } });

/** Pictures come from TMDB's picture server. Anything that isn't a plain picture name is ignored. */
const picture = (path, size) => (/^\/[\w-]+\.(jpg|png|webp)$/.test(path || '') ? { url: `https://image.tmdb.org/t/p/${size}${path}` } : null);
export const newPoster = (path) => picture(path, 'w342');
export const newBackdrop = (path) => picture(path, 'w1280');
