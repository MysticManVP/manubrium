import { useSyncExternalStore } from 'react';

const KEY = 'manubrium.settings';
const DEFAULTS = {
  maxBitrate: 0, // 0 = unlimited (always prefer direct play)
  mkvDirectPlay: true, // Chromium's demuxer handles Matroska fine
  allowHevc: true,
  allowAv1: true,
  autoplayNext: true,
  autoSkipIntro: false,
  skipBackSec: 10, // one press of the player's back button or left arrow
  skipForwardSec: 10,
  remoteControl: true, // let the Jellyfin app on a phone control this one
  discord: false, // show what you're watching on Discord
  checkUpdates: true, // ask GitHub whether there is a newer version
  subtitleSize: 100, // percent
  subtitleColor: 'white', // white | yellow | green | grey
  subtitleBox: 'soft', // none | soft | solid
  subtitleRaise: 0, // percent of the screen height above the usual place
  styledSubs: true, // ASS subtitles with their own fonts and positions
  streamBufferMB: 300, // read-ahead buffer; 0 = let the browser decide
  // audio/subtitle language (ISO 639-2; '' = whatever the file marks as default)
  audioLang: 'eng',
  subLang: 'eng',
  subMode: 'always', // always | smart | forced | off
};

let state = { ...DEFAULTS };
try {
  state = { ...DEFAULTS, ...JSON.parse(localStorage.getItem(KEY) || '{}') };
} catch {
  /* ignore */
}
const subs = new Set();

export const getSettings = () => state;
export function updateSettings(patch) {
  state = { ...state, ...patch };
  localStorage.setItem(KEY, JSON.stringify(state));
  subs.forEach((s) => s());
}
export function onSettings(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
export function useSettings() {
  return useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );
}
