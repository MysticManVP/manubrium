// Lets the Jellyfin app on a phone (or any other client on your server) control this one.
import { TICKS } from '../api/playback.js';
import { activePlayer } from './activePlayer.js';
import { touch } from './cache.js';
import { notice } from './notice.js';
import { addToQueue, setQueue } from './queue.js';
import { back, navigate } from './router.js';
import { getSettings } from './settings.js';
import { onMessage } from './socket.js';
import { inGroup, playInGroup, togetherPause, togetherSeek, togetherUnpause } from './together.js';

const isId = (x) => typeof x === 'string' && /^[\w-]{1,64}$/.test(x);
const allowed = (fn) => (data) => getSettings().remoteControl && data && fn(data);

function play({ ItemIds = [], StartIndex, StartPositionTicks, PlayCommand, AudioStreamIndex, SubtitleStreamIndex, MediaSourceId }) {
  const ids = ItemIds.filter(isId);
  if (!ids.length) return;
  const p = activePlayer();
  if (p && PlayCommand === 'PlayNext') return addToQueue(ids, p.itemId);
  if (p && PlayCommand === 'PlayLast') return addToQueue(ids);
  const id = ids[StartIndex] || ids[0];
  if (inGroup()) return playInGroup(ids, ids.indexOf(id), StartPositionTicks || 0);
  setQueue(ids.length > 1 ? ids : []);
  if (p?.itemId === id) return p.seek((StartPositionTicks || 0) / TICKS), p.play();
  const q = new URLSearchParams();
  if (StartPositionTicks > 0) q.set('t', StartPositionTicks);
  if (AudioStreamIndex != null) q.set('a', AudioStreamIndex);
  if (SubtitleStreamIndex != null) q.set('s', SubtitleStreamIndex);
  if (isId(MediaSourceId)) q.set('ms', MediaSourceId);
  navigate(`/play/${id}${q.size ? `?${q}` : ''}`, { replace: !!p });
}

function playstate({ Command, SeekPositionTicks }) {
  const p = activePlayer();
  if (!p) return;
  const group = inGroup();
  const pause = () => (group ? togetherPause() : p.pause());
  const unpause = () => (group ? togetherUnpause() : p.play());
  const seek = (sec) => (group ? togetherSeek(sec) : p.seek(sec));
  switch (Command) {
    case 'Stop': return p.exit();
    case 'Pause': return pause();
    case 'Unpause': return unpause();
    case 'PlayPause': return p.video.paused ? unpause() : pause();
    case 'NextTrack': return p.next();
    case 'PreviousTrack': return p.previous();
    case 'Seek': return seek((SeekPositionTicks || 0) / TICKS);
    case 'Rewind': return seek(p.position() - getSettings().skipBackSec);
    case 'FastForward': return seek(p.position() + getSettings().skipForwardSec);
  }
}

function general({ Name, Arguments: a = {} }) {
  const v = activePlayer()?.video;
  const volume = (x) => {
    if (v && Number.isFinite(x)) v.volume = Math.max(0, Math.min(1, x));
  };
  switch (Name) {
    case 'SetVolume': return volume(Number(a.Volume) / 100);
    case 'VolumeUp': return volume(v?.volume + 0.05);
    case 'VolumeDown': return volume(v?.volume - 0.05);
    case 'Mute': case 'Unmute': case 'ToggleMute':
      if (v) v.muted = Name === 'ToggleMute' ? !v.muted : Name === 'Mute';
      return;
    case 'SetAudioStreamIndex': return activePlayer()?.pickAudio(Number(a.Index));
    case 'SetSubtitleStreamIndex': return activePlayer()?.pickSub(Number(a.Index));
    case 'DisplayMessage': return notice([a.Header, a.Text].filter(Boolean).join(': '), Number(a.TimeoutMs) || undefined);
    // the rest move around the app, which would interrupt a video
    case 'DisplayContent': return !v && isId(a.ItemId) && navigate(`/item/${a.ItemId}`);
    case 'GoHome': return !v && navigate('/');
    case 'GoToSettings': return !v && navigate('/settings');
    case 'GoToSearch': return !v && navigate('/search');
    case 'Back': return v ? activePlayer().exit() : back();
  }
}

export function startRemote() {
  onMessage('Play', allowed(play));
  onMessage('Playstate', allowed(playstate));
  onMessage('GeneralCommand', allowed(general));

  // Watched or changed on another device: refresh what is on screen, at most every few seconds.
  let timer = null;
  const refresh = () => {
    timer ??= setTimeout(() => {
      timer = null;
      window.dispatchEvent(new Event('manubrium:changed'));
    }, 3000);
  };
  onMessage('UserDataChanged', (d) => {
    touch(...(d?.UserDataList || []).map((u) => u.ItemId?.replace(/-/g, '')));
    refresh();
  });
  onMessage('LibraryChanged', refresh);
}
