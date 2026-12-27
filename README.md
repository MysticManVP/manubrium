# Manubrium — a Jellyfin desktop client

Electron + React + Vite. Needs Jellyfin server 10.9 or newer.

## Run / build

```
npm install
npm run dev        # Vite + Electron with hot reload
npm run web        # browser only, at http://localhost:5173
npm test           # unit tests
npm run dist       # Windows installer in release/
```

> If `npm run dist` fails with an NSIS "could not open file" error, the project path is too long.
> Build from a shorter path (or `subst X: <project dir>` and build from `X:\`).

## Playback order

1. **Direct Play**: the original file, untouched (`/Videos/{id}/stream?static=true`)
2. **Direct Stream**: same static stream when only the container differs
3. **Transcode**: HLS via hls.js, used only when the server says the device can't decode the file

The device profile (`src/api/deviceProfile.js`) is built from what this Chromium build can actually
decode: H.264, HEVC (hardware), VP9, AV1, AAC/MP3/Opus/FLAC, plus MKV. If direct play fails in the
decoder, the player switches to a transcode at the same position on its own.

- Audio track switching keeps direct play (Electron's `AudioVideoTracks` feature is turned on)
- Subtitles are drawn by the app and keep direct play: ASS with its own fonts and positions (JASSUB),
  PGS and VobSub images (libbitsub; VobSub needs server 12+), everything else as plain text.
  If the app can't draw an image track, the server burns it in.
- Trickplay thumbnails on the seek bar, Skip Intro (media segments), Up Next, playback stats (`i`)

## Beyond playing

- **Downloads**: original files with their subtitles, in `Videos/Manubrium`. Progress is sent to the server when it's reachable again.
- **Watch together** (SyncPlay) with anyone on the server, in any app that supports it.
- **Remote control** from the Jellyfin app on a phone.
- **Watchlist** kept in your Jellyfin user preferences, so it follows your account.
- **Add movies or shows**: ask for new titles through Seerr, without putting Seerr on the internet. Needs the
  [Manubrium Requests](https://github.com/MysticManVP/jellyfin-plugin-manubrium-requests) plugin on the server;
  the button shows only for people who may request.
- **Quick Connect** sign-in, filters, cast pages, and tracks remembered per show.

## Player keys

`Space`/`K` play/pause · `←`/`→` skip back/forward (10s, or what you pick in Settings; Shift goes three times as far) · `↑`/`↓` volume · `F` fullscreen · `M` mute ·
`N` next episode · `PgUp`/`PgDn` chapters · `<`/`>` speed · `Z`/`X` subtitle timing · `I` stats · `0–9` jump to that tenth of the video · `Esc` back

## License

[GPL-3.0](LICENSE)
