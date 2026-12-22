// What the browsing screens already know, so going back (or opening a title you just saw on a
// card) can draw at once and refresh behind the scenes. Memory only; gone when the app closes.
import { getAuth, onAuthChange } from '../api/client.js';

const MAX = 300;
const store = new Map(); // key -> { data, at }
const inflight = new Map(); // key -> Promise
const touched = new Map(); // item id -> when its watched/favorite state last changed here

let account = getAuth()?.key;
onAuthChange((a) => {
  if (a?.key === account) return;
  account = a?.key;
  store.clear();
  inflight.clear();
  touched.clear();
});

export const peek = (key) => store.get(key)?.data;
export function put(key, data) {
  store.delete(key); // re-insert, so the oldest entries are the first to go
  store.set(key, { data, at: Date.now() });
  if (store.size > MAX) store.delete(store.keys().next().value);
}

/** Runs `get`, remembering the result. Reuses one fetched within `maxAge` ms or still on its way. */
export function load(key, get, maxAge = 0) {
  const hit = store.get(key);
  if (hit && Date.now() - hit.at < maxAge) return Promise.resolve(hit.data);
  if (inflight.has(key)) return inflight.get(key);
  const owner = account;
  const p = get()
    .then((data) => {
      if (inflight.get(key) === p) put(key, data);
      return data;
    })
    .finally(() => {
      if (owner === account && inflight.get(key) === p) inflight.delete(key);
    });
  inflight.set(key, p);
  return p;
}

/** Marks items as changed: what is cached may still be drawn, but is fetched again. */
export function touch(...ids) {
  for (const id of ids) {
    if (!id) continue;
    touched.set(id, Date.now());
    const hit = store.get('item:' + id);
    if (hit) hit.at = 0;
    inflight.delete('item:' + id);
  }
}
export const changedSince = (id, time) => (touched.get(id) || 0) >= time;
