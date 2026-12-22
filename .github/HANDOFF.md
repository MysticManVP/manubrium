# Handoff: Manubrium desktop

Where things stand, so work can continue on another machine. Last updated 2026-12-09.

## What it is

A Jellyfin desktop client: Electron 45 + React 19 + Vite 8. Needs Jellyfin server 10.9+.
Its sibling is the LG webOS TV app (`manubrium-tv`, a separate repo). They share no code.
`src/lib/lang.js` is identical in both. Each has its own API client and playback code.

## Get set up on a new machine

1. Install Node.js 22 and git.
2. Clone the `manubrium` repo from GitHub. A short path is best (see the NSIS note below), and keep
   it out of OneDrive: it can move `node_modules` files to the cloud, which makes builds hang.
3. Before the first commit, set the repo-local identity:
   ```
   git config user.name "Vijay"
   git config user.email "vijay@example.invalid"
   ```
4. Install and run:
   ```
   npm install
   npm run dev     # Vite + Electron with hot reload
   npm run web     # browser only, http://localhost:5173
   ```

This repo has no secret or personal files to copy over. Everything it needs is in git.

## Build and release

- `npm run dist` builds the Windows NSIS installer: `release/Manubrium-Setup-<version>.exe`.
  - If NSIS fails with "could not open file", the path is too long. Map the folder to a short
    drive letter with `subst X: <project dir>` and build from `X:\`.
- Mac `.dmg` files (arm64 + x64) come from GitHub Actions (`.github/workflows/mac.yml`), which runs
  on every push to `main` or by hand. Download the `Manubrium-mac` artifact from the run.
  - `npm run dist:mac` only works on a Mac. Builds get a free ad-hoc signature
    (`build/after-pack.cjs`) but aren't notarized: the first launch needs right-click → Open.
- Releases ship **Windows + both Mac dmgs** together. To release:
  ```
  npm run dist
  gh run download <run id> -n Manubrium-mac -D <empty folder>
  gh release create vX.Y.Z <exe> <arm64 dmg> <x64 dmg> --notes-file <notes.md>
  ```
  Use the v0.1.0 release notes as a template. They cover the SmartScreen warning and the macOS
  right-click → Open / `xattr -cr` step.
- `"publish": null` in `package.json` is deliberate: builds carry no auto-update feed.

## Current state (v0.1.0)

- Release `v0.1.0` on GitHub has `Manubrium-Setup-0.1.0.exe`, `Manubrium-0.1.0-arm64.dmg` and
  `Manubrium-0.1.0-x64.dmg`. All three are built from commit `0a7b654`. The `v0.1.0` tag itself
  points at the earlier commit `332e211`.
- The app used to be called **Lumen**. Every trace is gone: the folder, package name and appId
  (now `app.manubrium.jellyfin`) were all renamed. Don't add "Lumen" back.
- The appId change means installs from the very first 0.1.0 installer don't upgrade in place.
  Uninstall them (Settings → Uninstall) before installing the new build.
- The working tree is clean and in sync with `origin/main`. There are no TODO/FIXME markers in the
  code.

## Code map

| Area | Files |
| --- | --- |
| Electron main | `electron/main.cjs`: window, HEVC + audio-track flags, display-sleep blocker, cursor watcher, IPC |
| Read-ahead cache | `electron/streamCache.cjs`: `manubrium-stream://` link type that keeps an in-memory buffer ahead of the playhead (`streamBufferMB` setting) |
| Desktop extras | `electron/update.cjs` (new version check), `vault.cjs` (encrypted sign-ins, Windows only), `discord.cjs` (needs an application ID in `CLIENT_ID`), `downloads.cjs` (offline files) |
| Live connection | `src/lib/socket.js`, with `remote.js` (phone remote) and `together.js` (SyncPlay) on top; `activePlayer.js` is what they steer |
| Subtitles | `src/lib/subtitles.js`: JASSUB for ASS, libbitsub for PGS/VobSub, plain text otherwise |
| Going back | `src/lib/router.js` (per-entry memory, page transitions), `cache.js`, `components/Page.jsx` (scroll) |
| Uninstall | `electron/uninstall.cjs`: self-uninstall on Windows (NSIS) and macOS |
| Bridge | `electron/preload.cjs`: `window.manubrium` |
| Jellyfin API | `src/api/client.js` (several accounts), `playback.js`, `deviceProfile.js` |
| Screens | `src/screens/`: Auth, Home, Library, Details, Search, Settings, Player (largest, ~1000 lines) |
| Routing / settings | `src/lib/router.js` (hash routes), `src/lib/settings.js` (localStorage `manubrium.settings`) |

Playback order: Direct Play → Direct Stream → HLS transcode (hls.js). If decoding fails mid-play,
the player switches to a transcode at the same position on its own.

## Repo rules

The repo is public. Never commit tokens, names, emails, IPs or local paths.
Commit as `Vijay <vijay@example.invalid>`. No AI credit in commits, PRs or releases.
