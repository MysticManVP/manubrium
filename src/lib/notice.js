import { useSyncExternalStore } from 'react';

// A short message at the bottom of any screen.
let state = null;
let timer = null;
const subs = new Set();
const set = (next) => {
  state = next;
  subs.forEach((s) => s());
};
export function notice(text, ms = 5000) {
  clearTimeout(timer);
  set(String(text).slice(0, 300));
  timer = setTimeout(() => set(null), Math.max(1500, Math.min(30_000, ms)));
}
export const useNotice = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );
