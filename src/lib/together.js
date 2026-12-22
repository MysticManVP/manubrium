// Watch together, using Jellyfin's SyncPlay: works with anyone on the server, in any app that has it.
//
// Nobody controls the others directly. Pause, play and seek are requests to the server, which sends
// everyone the same command with a moment to carry it out. Each app says when it is ready, and the
// server holds the group until all are.
import { useSyncExternalStore } from 'react';
import { getAuth, onAuthChange, request } from '../api/client.js';
import { TICKS } from '../api/playback.js';
import { activePlayer, onActivePlayer } from './activePlayer.js';
import { notice } from './notice.js';
import { setQueue } from './queue.js';
import { navigate } from './router.js';
import { onMessage } from './socket.js';

let state = { group: null, waiting: false, away: false }; // away: in the group, but not watching along
const subs = new Set();
const set = (patch) => {
  state = { ...state, ...patch };
  subs.forEach((s) => s());
};
export const useTogether = () =>
  useSyncExternalStore(
    (cb) => {
      subs.add(cb);
      return () => subs.delete(cb);
    },
    () => state,
  );
export const inGroup = () => !!state.group;

const post = (path, body) => request(`/SyncPlay/${path}`, { method: 'POST', body: body || {} });
const ask = (path, body) => post(path, body).catch(() => notice('The group did not get that. Check your connection.'));

// ---------- a shared clock ----------
// offset = server clock - this computer's clock, from the quickest of the last few round trips
let samples = [];
let clockTimer = null;
const offset = () => (samples.length ? samples.reduce((a, b) => (b.delay < a.delay ? b : a)).offset : 0);
export function clockSample(sent, received, replied, back) {
  return { offset: (received - sent + (replied - back)) / 2, delay: back - sent - (replied - received) };
}
async function measure() {
  const sent = Date.now();
  const r = await request('/GetUtcTime');
  samples.push(clockSample(sent, Date.parse(r.RequestReceptionTime), Date.parse(r.ResponseTransmissionTime), Date.now()));
  samples = samples.slice(-8);
  post('Ping', { Ping: Math.max(0, Math.round(samples.at(-1).delay / 2)) }).catch(() => {});
}
function startClock() {
  let n = 0;
  clearTimeout(clockTimer);
  const again = () => {
    clockTimer = setTimeout(() => measure().catch(() => {}).finally(() => state.group && again()), n++ < 4 ? 1000 : 60_000);
  };
  again();
  return measure();
}
const toLocal = (iso) => Date.parse(iso) - offset();
const serverNow = () => new Date(Date.now() + offset()).toISOString();

// ---------- the group's queue ----------
let queue = { items: [], index: -1, at: 0, startTicks: 0 };
const currentItem = () => queue.items[queue.index];
let joinedAt = 0;
let last = null; // last playback command
let timer = null;
let slowTimer = null;
let owesReady = false; // the server is waiting to hear that we can play

const matches = () => {
  const p = activePlayer();
  return p && currentItem()?.ItemId === p.itemId ? p : null;
};

function report(path, p) {
  owesReady = path === 'Buffering';
  post(path, {
    When: serverNow(),
    PositionTicks: Math.max(0, Math.round(p.position() * TICKS)),
    IsPlaying: !p.video.paused,
    PlaylistItemId: currentItem().PlaylistItemId,
  }).catch(() => {});
}

/** Where the group is right now, in seconds, if it is playing. */
export const expected = (cmd, now) => cmd.PositionTicks / TICKS + (now - cmd.at) / 1000;

function onQueue(q) {
  const at = Date.parse(q.LastUpdate);
  if (at <= queue.at) return;
  const before = currentItem()?.PlaylistItemId;
  queue = { items: q.Playlist || [], index: q.PlayingItemIndex, at, startTicks: q.StartPositionTicks || 0 };
  setQueue(queue.items.map((i) => i.ItemId));
  const now = currentItem();
  if (!now || (now.PlaylistItemId === before && q.Reason !== 'NewPlaylist')) return;
  if (q.Reason === 'NewPlaylist' && state.away) {
    // something new started: come along again
    set({ away: false });
    post('SetIgnoreWait', { IgnoreWait: false }).catch(() => {});
  }
  if (!state.away) open();
}

function open() {
  const now = currentItem();
  if (!now) return;
  // joining halfway: start near where the others are
  const fresh = last && last.PlaylistItemId === now.PlaylistItemId && last.emitted >= queue.at;
  const sec = fresh ? (last.Command === 'Unpause' ? expected(last, Date.now()) : last.PositionTicks / TICKS) : queue.startTicks / TICKS;
  const p = matches();
  owesReady = true;
  if (p) {
    p.pause();
    p.seek(sec);
    return whenReady(p);
  }
  const t = Math.max(0, Math.round(sec * TICKS));
  navigate(`/play/${now.ItemId}${t ? `?t=${t}` : ''}`, { replace: !!activePlayer() });
}

/** Tells the server once the picture for the current position is there. */
function whenReady(p) {
  const v = p.video;
  const check = () => {
    if (activePlayer() !== p || !owesReady) return off();
    if (v.readyState < 3 || v.seeking) return;
    off();
    report('Ready', p);
  };
  const off = () => ['canplay', 'seeked', 'playing'].forEach((e) => v.removeEventListener(e, check));
  ['canplay', 'seeked', 'playing'].forEach((e) => v.addEventListener(e, check));
  check();
}

function onCommand(raw) {
  const cmd = { ...raw, at: toLocal(raw.When), emitted: Date.parse(raw.EmittedAt), PositionTicks: Number(raw.PositionTicks) || 0 };
  if (!state.group || cmd.emitted < joinedAt) return;
  last = cmd;
  const p = matches();
  if (!p || state.away || cmd.PlaylistItemId !== currentItem()?.PlaylistItemId) return;
  clearTimeout(timer);
  p.setSpeed(1);
  const wait = cmd.at - Date.now();
  const soon = (fn) => (timer = setTimeout(() => activePlayer() === p && fn(), Math.max(0, wait)));
  const pos = cmd.PositionTicks / TICKS;
  if (cmd.Command === 'Unpause') {
    if (wait > 0) {
      if (Math.abs(p.position() - pos) > 0.4) p.seek(pos);
      soon(() => p.play());
    } else {
      const to = expected(cmd, Date.now());
      if (p.video.paused || Math.abs(p.position() - to) > 1) p.seek(to);
      p.play();
    }
  } else if (cmd.Command === 'Pause')
    soon(() => {
      p.pause();
      if (Math.abs(p.position() - pos) > 0.05) p.seek(pos);
    });
  else if (cmd.Command === 'Seek')
    soon(() => {
      p.pause();
      p.seek(pos);
      owesReady = true;
      whenReady(p);
    });
  else if (cmd.Command === 'Stop') soon(() => p.exit());
}

/** How to correct a drift of `diff` seconds (positive = we are behind): a new speed, or a jump. */
export function correction(diff) {
  const off = Math.abs(diff);
  if (off < 0.08) return { speed: 1 };
  if (off > 2.5) return { jump: true };
  return { speed: 1 + Math.max(-0.2, Math.min(0.2, diff)) };
}
setInterval(() => {
  const p = matches();
  if (!p || state.away || last?.Command !== 'Unpause' || last.at > Date.now() - 1500) return;
  const v = p.video;
  if (v.paused || v.seeking || v.readyState < 3) return;
  const to = expected(last, Date.now());
  const fix = correction(to - p.position());
  if (fix.jump) p.seek(to);
  else p.setSpeed(fix.speed);
}, 1000);

onActivePlayer((p) => {
  clearTimeout(timer);
  clearTimeout(slowTimer);
  if (!state.group) return;
  if (!p) {
    // left the player (and nothing new is opening): the others carry on without waiting for us
    setTimeout(() => {
      if (activePlayer() || !state.group || state.away) return;
      set({ away: true });
      post('SetIgnoreWait', { IgnoreWait: true }).catch(() => {});
    }, 500);
    return;
  }
  if (!matches()) return;
  owesReady = true;
  whenReady(p);
  // a stall of more than a second holds the group until we have caught up
  const v = p.video;
  v.addEventListener('waiting', () => {
    clearTimeout(slowTimer);
    slowTimer = setTimeout(() => {
      if (activePlayer() !== p || v.readyState >= 3 || owesReady || !state.group) return;
      report('Buffering', p);
      whenReady(p);
    }, 1000);
  });
  v.addEventListener('playing', () => clearTimeout(slowTimer));
});

// ---------- joining and leaving ----------
function reset() {
  clearTimeout(clockTimer);
  clearTimeout(timer);
  samples = [];
  last = null;
  queue = { items: [], index: -1, at: 0, startTicks: 0 };
  setQueue([]);
  activePlayer()?.setSpeed(1);
  set({ group: null, waiting: false, away: false });
}

function onUpdate(u) {
  const d = u?.Data;
  const people = (fn) => state.group && set({ group: { ...state.group, Participants: fn(state.group.Participants || []) } });
  switch (u?.Type) {
    case 'GroupJoined':
      joinedAt = Date.parse(d.LastUpdatedAt) || 0;
      set({ group: d, away: false });
      startClock().catch(() => {});
      break;
    case 'GroupUpdate':
      return set({ group: d });
    case 'PlayQueue':
      return onQueue(d);
    case 'StateUpdate':
      return set({ waiting: d.State === 'Waiting' });
    case 'UserJoined':
      people((l) => [...l.filter((x) => x !== d), d]);
      return notice(`${d} joined`);
    case 'UserLeft':
      people((l) => l.filter((x) => x !== d));
      return notice(`${d} left`);
    case 'GroupLeft':
    case 'NotInGroup':
      return state.group && reset();
    case 'GroupDoesNotExist':
      reset();
      return notice('That group has ended.');
    case 'CreateGroupDenied':
    case 'JoinGroupDenied':
      return notice("Your account isn't allowed to do that. The server's owner can turn on SyncPlay for you.");
    case 'LibraryAccessDenied':
      return notice("Someone in the group can't open that title.");
  }
}

export const listGroups = () => request('/SyncPlay/List');
export const createGroup = () => post('New', { GroupName: `${getAuth().userName}'s group` });
export const joinGroup = (GroupId) => post('Join', { GroupId });
export async function leaveGroup() {
  await post('Leave').catch(() => {});
  reset();
}
/** Back to what the group is watching. */
export async function rejoin() {
  await post('SetIgnoreWait', { IgnoreWait: false });
  set({ away: false });
  open();
}

// ---------- what the player and Play buttons call while in a group ----------
export const playInGroup = (ids, index = 0, startTicks = 0) => ask('SetNewQueue', { PlayingQueue: ids, PlayingItemPosition: Math.max(0, index), StartPositionTicks: startTicks });
export const togetherPause = () => {
  activePlayer()?.pause(); // your own picture stops at once
  return ask('Pause');
};
export const togetherUnpause = () => ask('Unpause');
export const togetherSeek = (sec) => ask('Seek', { PositionTicks: Math.max(0, Math.round(sec * TICKS)) });
/** Moves the group on. The server ignores repeats, so everyone may send this when a video ends. */
export const togetherNext = () => ask('NextItem', { PlaylistItemId: currentItem()?.PlaylistItemId });

export function startTogether() {
  onMessage('SyncPlayGroupUpdate', onUpdate);
  onMessage('SyncPlayCommand', onCommand);
  // after a dropped connection the server has taken us out of the group
  onMessage('open', () => state.group && joinGroup(state.group.GroupId).catch(() => reset()));
  let key = getAuth()?.key;
  onAuthChange((a) => {
    if (a?.key === key) return;
    key = a?.key;
    if (state.group) reset();
  });
}
