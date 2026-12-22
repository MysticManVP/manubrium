// Playback negotiation: Direct Play → Direct Stream → Transcode (HLS).
import { request, buildUrl, getAuth, deviceId, authHeader } from './client.js';
import { buildDeviceProfile } from './deviceProfile.js';
import { touch } from '../lib/cache.js';
import { getSettings } from '../lib/settings.js';

export const TICKS = 10_000_000;

/**
 * forceTranscode: false | 'audio' (re-route the audio, video may still be copied untouched)
 *                 | true (re-encode: the decoder rejected the original streams)
 */
export async function getPlaybackInfo(itemId, opts = {}) {
  const { startTicks = 0, audioIndex, subIndex, mediaSourceId, forceTranscode = false, maxBitrate, burnImages } = opts;
  const s = getSettings();
  const bitrate = maxBitrate || s.maxBitrate || 400_000_000;
  return request(`/Items/${itemId}/PlaybackInfo`, {
    method: 'POST',
    query: { userId: getAuth().userId },
    body: {
      UserId: getAuth().userId,
      DeviceProfile: buildDeviceProfile({ burnImages }),
      StartTimeTicks: startTicks,
      AudioStreamIndex: audioIndex,
      SubtitleStreamIndex: subIndex,
      MediaSourceId: mediaSourceId,
      MaxStreamingBitrate: bitrate,
      EnableDirectPlay: !forceTranscode,
      EnableDirectStream: !forceTranscode,
      EnableTranscoding: true,
      AllowVideoStreamCopy: forceTranscode !== true,
      AllowAudioStreamCopy: forceTranscode !== true,
      AutoOpenLiveStream: true,
    },
  });
}

function reasons(url) {
  try {
    const r = new URL(url, 'http://x').searchParams.get('TranscodeReasons');
    return r ? r.split(',') : [];
  } catch {
    return [];
  }
}

const REASON_LABELS = {
  ContainerNotSupported: 'Container not supported',
  VideoCodecNotSupported: 'Video codec not supported',
  AudioCodecNotSupported: 'Audio codec not supported',
  SubtitleCodecNotSupported: 'Subtitles need burn-in',
  AudioIsExternal: 'External audio track',
  SecondaryAudioNotSupported: 'Secondary audio track',
  VideoProfileNotSupported: 'Video profile not supported',
  VideoLevelNotSupported: 'Video level not supported',
  VideoBitDepthNotSupported: 'Video bit depth not supported',
  VideoRangeTypeNotSupported: 'HDR format not supported',
  AudioChannelsNotSupported: 'Too many audio channels',
  ContainerBitrateExceedsLimit: 'Bitrate over limit',
  VideoBitrateNotSupported: 'Bitrate over limit',
  AudioBitrateNotSupported: 'Audio bitrate over limit',
  DirectPlayError: 'Direct play failed',
};
export const reasonLabel = (r) => REASON_LABELS[r] || r.replace(/([a-z])([A-Z])/g, '$1 $2');

/** Picks the best way to play a media source and returns a ready-to-use descriptor. */
export function resolveSource(itemId, info, mediaSourceId) {
  const source = info.MediaSources.find((m) => m.Id === mediaSourceId) || info.MediaSources[0];
  const { server, token } = getAuth();
  const base = {
    source,
    playSessionId: info.PlaySessionId,
    mediaSourceId: source.Id,
  };

  if (source.SupportsDirectPlay || source.SupportsDirectStream) {
    const container = (source.Container || 'mp4').split(',')[0];
    const url = buildUrl(`/Videos/${itemId}/stream.${container}`, {
      static: true,
      mediaSourceId: source.Id,
      deviceId: deviceId(),
      ApiKey: token,
      PlaySessionId: info.PlaySessionId,
      Tag: source.ETag,
      LiveStreamId: source.LiveStreamId,
    });
    return { ...base, url, method: source.SupportsDirectPlay ? 'DirectPlay' : 'DirectStream', hls: false, reasons: [] };
  }

  if (source.TranscodingUrl) {
    const rs = reasons(source.TranscodingUrl);
    return {
      ...base,
      url: server + source.TranscodingUrl,
      method: 'Transcode',
      hls: source.TranscodingSubProtocol === 'hls' || source.TranscodingUrl.includes('.m3u8'),
      reasons: rs,
      // Only audio needs converting → the server copies the video stream untouched.
      audioOnly: rs.length > 0 && rs.every((r) => r.startsWith('Audio') || r === 'ContainerNotSupported'),
    };
  }
  throw new Error('The server could not find a way to play this item.');
}

export function subtitleUrl(itemId, mediaSourceId, index, format = 'vtt') {
  return buildUrl(`/Videos/${itemId}/${mediaSourceId}/Subtitles/${index}/0/Stream.${format}`, { ApiKey: getAuth().token });
}

export function trickplayFor(item, mediaSourceId) {
  const tp = item?.Trickplay?.[mediaSourceId] || (item?.Trickplay && Object.values(item.Trickplay)[0]);
  if (!tp) return null;
  const widths = Object.keys(tp).map(Number).sort((a, b) => a - b);
  const width = widths.find((w) => w >= 320) || widths[widths.length - 1];
  const info = tp[width];
  if (!info) return null;
  const msId = mediaSourceId || item.Id;
  const sheets = Math.ceil(info.ThumbnailCount / (info.TileWidth * info.TileHeight));
  const cache = new Map(); // sheet index -> Promise<objectURL>
  // Sheets are fetched with the Authorization header (works whether or not the
  // server still accepts legacy api_key query params) and kept as blob URLs.
  const load = (index) => {
    if (!cache.has(index)) {
      const url = buildUrl(`/Videos/${item.Id}/Trickplay/${width}/${index}.jpg`, { mediaSourceId: msId });
      cache.set(
        index,
        fetch(url, { headers: { Authorization: authHeader() } })
          .then((r) => {
            if (!r.ok) throw new Error(r.status);
            return r.blob();
          })
          .then((b) => URL.createObjectURL(b))
          .catch((e) => {
            cache.delete(index);
            throw e;
          }),
      );
    }
    return cache.get(index);
  };
  return {
    ...info,
    sheets,
    load,
    dispose: () => cache.forEach((p) => p.then((u) => URL.revokeObjectURL(u)).catch(() => {})),
  };
}

// ---------- reporting ----------
export const reportStart = (body) => request('/Sessions/Playing', { method: 'POST', body }).catch(() => {});
export const reportProgress = (body) => request('/Sessions/Playing/Progress', { method: 'POST', body }).catch(() => {});
let stopping = Promise.resolve();
export const reportStopped = (body) => {
  const done = request('/Sessions/Playing/Stopped', { method: 'POST', body })
    .catch(() => {})
    .then(() => touch(body.ItemId));
  stopping = Promise.race([done, new Promise((r) => setTimeout(r, 3000))]);
  return done;
};
/** Resolves once the server knows where the last video was left, so progress can be refreshed. */
export const playbackSettled = () => stopping;
export const stopEncoding = (playSessionId) =>
  request('/Videos/ActiveEncodings', {
    method: 'DELETE',
    query: { deviceId: deviceId(), playSessionId },
  }).catch(() => {});
