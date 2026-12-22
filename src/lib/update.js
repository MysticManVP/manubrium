import { useSyncExternalStore } from 'react';
import { getSettings } from './settings.js';

// { status: 'idle' | 'checking' | 'current' | 'available' | 'failed', latest }
let state = { status: 'idle' };
const subs = new Set();
const set = (next) => {
  state = next;
  subs.forEach((s) => s());
};

export async function checkForUpdate() {
  if (!window.manubrium?.checkUpdate || state.status === 'checking') return;
  const before = state;
  set({ ...state, status: 'checking' });
  try {
    const r = await window.manubrium.checkUpdate();
    set({ status: r.available ? 'available' : 'current', latest: r.latest });
  } catch {
    // a failed re-check doesn't hide an update we already know about
    set(before.status === 'available' ? before : { status: 'failed' });
  }
}
export const downloadUpdate = () => window.manubrium?.downloadUpdate?.();

export const useUpdate = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );

// Shortly after launch, then twice a day for people who leave the app open.
const auto = () => getSettings().checkUpdates && checkForUpdate();
if (window.manubrium?.checkUpdate) {
  setTimeout(auto, 4000);
  setInterval(auto, 12 * 3600_000);
}
