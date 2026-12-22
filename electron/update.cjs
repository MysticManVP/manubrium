// "Is there a newer version?" Reads the latest GitHub release and offers its download.
// Nothing is installed automatically: the builds aren't signed, so the app could not verify them.
const LATEST = 'https://api.github.com/repos/MysticManVP/manubrium/releases/latest';
const DOWNLOADS = 'https://github.com/MysticManVP/manubrium/releases/';

/** Is version `a` newer than `b`? ("v1.10.0" > "1.9.3") */
function newer(a, b) {
  const parts = (v) => String(v).replace(/^v/i, '').split('-')[0].split('.').map((n) => parseInt(n, 10) || 0);
  const [x, y] = [parts(a), parts(b)];
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0);
  return false;
}

/** The installer for this computer, or the release page if there isn't one. */
function download(release, platform, arch) {
  const wanted = platform === 'win32' ? /^Manubrium-Setup-.*\.exe$/ : platform === 'darwin' ? new RegExp(`-${arch}\\.dmg$`) : null;
  const url = (wanted && release.assets?.find((a) => wanted.test(a.name))?.browser_download_url) || release.html_url;
  return typeof url === 'string' && url.startsWith(DOWNLOADS) ? url : DOWNLOADS + 'latest';
}

let found = null; // download link of the newer version

async function check(current) {
  const res = await fetch(LATEST, {
    headers: { Accept: 'application/vnd.github+json', 'User-Agent': 'Manubrium' },
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) throw new Error(`GitHub answered ${res.status}`);
  const release = await res.json();
  const available = newer(release.tag_name, current);
  // Electron reports x64 for the Intel build even when an Apple Silicon Mac runs it
  const { app } = require('electron');
  found = available ? download(release, process.platform, app.runningUnderARM64Translation ? 'arm64' : process.arch) : null;
  return { current, latest: String(release.tag_name).replace(/^v/i, ''), available };
}

module.exports = { check, link: () => found, newer, download };
