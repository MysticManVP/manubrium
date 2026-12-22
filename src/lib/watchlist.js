// "Watch later" list. Kept in the user's own preferences on the Jellyfin server, so it follows the
// account to every computer running Manubrium. (A Jellyfin playlist would split shows into episodes.)
import { useSyncExternalStore } from 'react';
import { getAuth, onAuthChange, request } from '../api/client.js';

const PREFS = '/DisplayPreferences/manubrium-watchlist';
const KEY = 'watchlist';
const EMPTY = [];

let account = null;
let ids = null; // newest first; null = not loaded yet
const subs = new Set();
const set = (next) => {
  ids = next;
  subs.forEach((s) => s());
};
const query = () => ({ userId: getAuth().userId, client: 'manubrium' });
const parse = (prefs) => {
  try {
    const list = JSON.parse(prefs?.CustomPrefs?.[KEY] || '[]');
    return Array.isArray(list) ? list.filter((x) => typeof x === 'string') : [];
  } catch {
    return [];
  }
};

export async function loadWatchlist() {
  const key = getAuth()?.key;
  if (!key) return;
  const list = parse(await request(PREFS, { query: query() }));
  if (getAuth()?.key !== key) return;
  account = key;
  set(list);
}
onAuthChange((a) => {
  if (a?.key === account) return;
  account = null;
  set(null);
});

let queue = Promise.resolve(); // one change at a time
/** Adds or removes a title. Rejects, and puts the list back, if the server didn't take it. */
export function setWatchlisted(id, on) {
  const before = ids;
  set(on ? [id, ...(ids || []).filter((x) => x !== id)] : (ids || []).filter((x) => x !== id));
  const change = queue.then(async () => {
    // start from what the server has now: another computer may have changed it
    const prefs = await request(PREFS, { query: query() });
    const rest = parse(prefs).filter((x) => x !== id);
    const list = on ? [id, ...rest] : rest;
    await request(PREFS, { method: 'POST', query: query(), body: { ...prefs, CustomPrefs: { ...prefs.CustomPrefs, [KEY]: JSON.stringify(list) } } });
    set(list);
  });
  queue = change.catch(() => {});
  return change.catch((e) => {
    set(before);
    throw e;
  });
}

export const useWatchlist = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => ids,
  ) || EMPTY;
