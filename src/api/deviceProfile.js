// Builds a Jellyfin DeviceProfile from what this Chromium build can actually
// decode, so the server hands us the original file whenever possible.
import { getSettings } from '../lib/settings.js';

let cached = null;

export function detectCapabilities() {
  if (cached) return cached;
  const v = document.createElement('video');
  const can = (type) => {
    const r = v.canPlayType(type);
    if (r === 'probably' || r === 'maybe') return true;
    return !!window.MediaSource?.isTypeSupported?.(type);
  };
  cached = {
    h264: can('video/mp4; codecs="avc1.640033"'),
    hevc: can('video/mp4; codecs="hvc1.1.6.L153.B0"') || can('video/mp4; codecs="hev1.1.6.L153.B0"'),
    hevc10: can('video/mp4; codecs="hvc1.2.4.L153.B0"'),
    vp8: can('video/webm; codecs="vp8"'),
    vp9: can('video/webm; codecs="vp09.00.10.08"') || can('video/webm; codecs="vp9"'),
    av1: can('video/mp4; codecs="av01.0.15M.10"') || can('video/mp4; codecs="av01.0.08M.08"'),
    aac: can('audio/mp4; codecs="mp4a.40.2"'),
    mp3: can('audio/mpeg') || can('audio/mp4; codecs="mp3"'),
    opus: can('audio/webm; codecs="opus"') || can('audio/mp4; codecs="opus"'),
    flac: can('audio/flac') || can('audio/mp4; codecs="flac"'),
    vorbis: can('audio/webm; codecs="vorbis"'),
    alac: can('audio/mp4; codecs="alac"'),
    ac3: can('audio/mp4; codecs="ac-3"'),
    eac3: can('audio/mp4; codecs="ec-3"'),
    mkv: can('video/x-matroska') || can('video/mkv'),
  };
  return cached;
}

/** burnImages: have the server draw Blu-ray/DVD subtitles into the picture (the app couldn't). */
export function buildDeviceProfile({ burnImages = false } = {}) {
  const c = detectCapabilities();
  const s = getSettings();
  const hevc = c.hevc && s.allowHevc;
  const av1 = c.av1 && s.allowAv1;

  const videoCodecs = ['h264', hevc && 'hevc', c.vp9 && 'vp9', av1 && 'av1', c.vp8 && 'vp8'].filter(Boolean);
  const audioCodecs = [
    'aac',
    c.mp3 && 'mp3',
    c.opus && 'opus',
    c.flac && 'flac',
    c.vorbis && 'vorbis',
    c.alac && 'alac',
    c.ac3 && 'ac3',
    c.eac3 && 'eac3',
    'pcm_s16le',
    'pcm_s24le',
  ].filter(Boolean);
  const mp4Video = videoCodecs.filter((x) => x !== 'vp8');
  const webmVideo = videoCodecs.filter((x) => ['vp8', 'vp9', 'av1'].includes(x));
  const webmAudio = audioCodecs.filter((x) => ['opus', 'vorbis'].includes(x));

  const directPlay = [
    { Container: 'mp4,m4v,mov', Type: 'Video', VideoCodec: mp4Video.join(','), AudioCodec: audioCodecs.join(',') },
    { Container: 'webm', Type: 'Video', VideoCodec: webmVideo.join(','), AudioCodec: webmAudio.join(',') },
  ];
  if (s.mkvDirectPlay || c.mkv) {
    directPlay.push({ Container: 'mkv', Type: 'Video', VideoCodec: videoCodecs.join(','), AudioCodec: audioCodecs.join(',') });
  }
  directPlay.push(
    { Container: 'mp3', Type: 'Audio' },
    { Container: 'aac,m4a,m4b', Type: 'Audio', AudioCodec: 'aac' },
    { Container: 'flac', Type: 'Audio' },
    { Container: 'webm,ogg,opus', Type: 'Audio', AudioCodec: 'opus,vorbis' },
  );

  const transcodeVideo = ['h264', hevc && 'hevc', av1 && 'av1'].filter(Boolean).join(',');
  const transcodeAudio = ['aac', c.mp3 && 'mp3', c.opus && 'opus', c.flac && 'flac', c.ac3 && 'ac3', c.eac3 && 'eac3']
    .filter(Boolean)
    .join(',');

  const hdrRanges = 'SDR|HDR10|HDR10Plus|HLG|DOVIWithHDR10|DOVIWithHLG|DOVIWithSDR';

  const maxBitrate = s.maxBitrate || 400_000_000;

  return {
    Name: 'Manubrium',
    MaxStreamingBitrate: maxBitrate,
    MaxStaticBitrate: maxBitrate,
    MusicStreamingTranscodingBitrate: 384000,
    DirectPlayProfiles: directPlay,
    TranscodingProfiles: [
      {
        Container: 'mp4',
        Type: 'Video',
        Protocol: 'hls',
        Context: 'Streaming',
        VideoCodec: transcodeVideo,
        AudioCodec: transcodeAudio,
        MaxAudioChannels: '6',
        MinSegments: 1,
        BreakOnNonKeyFrames: true,
      },
      {
        Container: 'ts',
        Type: 'Video',
        Protocol: 'hls',
        Context: 'Streaming',
        VideoCodec: 'h264',
        AudioCodec: 'aac,mp3',
        MaxAudioChannels: '6',
        MinSegments: 1,
        BreakOnNonKeyFrames: true,
      },
      { Container: 'mp3', Type: 'Audio', AudioCodec: 'mp3', Context: 'Streaming', Protocol: 'http' },
    ],
    ContainerProfiles: [],
    CodecProfiles: [
      {
        Type: 'Video',
        Codec: 'h264',
        Conditions: [
          { Condition: 'EqualsAny', Property: 'VideoProfile', Value: 'high|main|baseline|constrained baseline', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'VideoLevel', Value: '52', IsRequired: false },
          { Condition: 'LessThanEqual', Property: 'VideoBitDepth', Value: '8', IsRequired: false },
          { Condition: 'EqualsAny', Property: 'VideoRangeType', Value: 'SDR', IsRequired: false },
        ],
      },
      {
        Type: 'Video',
        Codec: 'hevc',
        Conditions: [
          { Condition: 'EqualsAny', Property: 'VideoProfile', Value: c.hevc10 ? 'main|main 10' : 'main', IsRequired: false },
          { Condition: 'EqualsAny', Property: 'VideoRangeType', Value: hdrRanges, IsRequired: false },
        ],
      },
      {
        Type: 'Video',
        Codec: 'av1',
        Conditions: [{ Condition: 'EqualsAny', Property: 'VideoRangeType', Value: hdrRanges, IsRequired: false }],
      },
      {
        Type: 'Video',
        Codec: 'vp9',
        Conditions: [{ Condition: 'EqualsAny', Property: 'VideoRangeType', Value: 'SDR|HDR10|HLG', IsRequired: false }],
      },
    ],
    SubtitleProfiles: [
      ...['vtt', 'webvtt', 'srt', 'subrip', 'ass', 'ssa', 'mov_text', 'ttml', 'sub', 'smi'].map((Format) => ({
        Format,
        Method: 'External',
      })),
      // drawn by the app; servers that can't hand them over fall through to Encode
      ...(burnImages ? [] : [{ Format: 'pgssub', Method: 'External' }, { Format: 'vobsub', Container: 'mks', Method: 'External' }]),
      ...['pgssub', 'pgs', 'dvdsub', 'dvbsub', 'vobsub'].map((Format) => ({ Format, Method: 'Encode' })),
    ],
    ResponseProfiles: [{ Type: 'Video', Container: 'm4v', MimeType: 'video/mp4' }],
  };
}
