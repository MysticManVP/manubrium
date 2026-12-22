// One live connection to the Jellyfin server for the active account. It carries remote control,
// watch-together and "something changed" messages, and comes back by itself after a drop.
import { deviceId, getAuth, onAuthChange, request } from '../api/client.js';
import { getSettings, onSettings } from './settings.js';

const COMMANDS = [
  'VolumeUp', 'VolumeDown', 'Mute', 'Unmute', 'ToggleMute', 'SetVolume', 'SetAudioStreamIndex', 'SetSubtitleStreamIndex',
  'DisplayMessage', 'DisplayContent', 'GoHome', 'GoToSettings', 'GoToSearch', 'Back', 'PlayState', 'PlayNext', 'Play',
];
const handlers = new Map(); // message type -> Set of functions
let ws = null;
let key = null; // account the connection belongs to
let retry = 0;
let retryTimer = null;
let alive = null;

/** Listens for a message type; 'open' and 'close' tell about the connection itself. */
export function onMessage(type, fn) {
  if (!handlers.has(type)) handlers.set(type, new Set());
  handlers.get(type).add(fn);
  return () => handlers.get(type).delete(fn);
}
const emit = (type, data) => handlers.get(type)?.forEach((fn) => fn(data));

/** Tells the server what this app can do; being controllable is up to the user's setting. */
const announce = () =>
  request('/Sessions/Capabilities/Full', {
    method: 'POST',
    body: { PlayableMediaTypes: ['Video'], SupportedCommands: getSettings().remoteControl ? COMMANDS : [], SupportsMediaControl: getSettings().remoteControl, SupportsPersistentIdentifier: true },
  }).catch(() => {});

function drop() {
  clearTimeout(retryTimer);
  clearInterval(alive);
  const old = ws;
  ws = null;
  old?.close();
}

function connect() {
  drop();
  const a = getAuth();
  key = a?.key ?? null;
  if (!a) return;
  const url = new URL(a.server.replace(/^http/i, 'ws') + '/socket');
  url.searchParams.set('ApiKey', a.token);
  url.searchParams.set('deviceId', deviceId());
  const sock = new WebSocket(url);
  ws = sock;
  sock.onopen = async () => {
    if (ws !== sock) return;
    retry = 0;
    await announce();
    if (ws === sock) emit('open');
  };
  sock.onmessage = (e) => {
    if (ws !== sock) return;
    let msg;
    try {
      msg = JSON.parse(e.data);
    } catch {
      return;
    }
    if (msg.MessageType === 'ForceKeepAlive') {
      const ping = () => sock.readyState === 1 && sock.send('{"MessageType":"KeepAlive"}');
      clearInterval(alive);
      alive = setInterval(ping, Math.max(5, Number(msg.Data) || 60) * 500);
      return ping();
    }
    emit(msg.MessageType, msg.Data);
  };
  sock.onclose = () => {
    if (ws !== sock) return;
    ws = null;
    clearInterval(alive);
    emit('close');
    retryTimer = setTimeout(connect, Math.min(60_000, 2000 * 2 ** retry++));
  };
}

let started = false;
export function startSocket() {
  if (started) return;
  started = true;
  connect();
  onAuthChange((a) => (a?.key ?? null) !== key && connect());
  // back online: don't sit out a long wait
  window.addEventListener('online', () => {
    retry = 0;
    if (!ws) connect();
  });
  let allowed = getSettings().remoteControl;
  onSettings(() => {
    if (getSettings().remoteControl === allowed) return;
    allowed = getSettings().remoteControl;
    if (ws?.readyState === 1) announce();
  });
}
