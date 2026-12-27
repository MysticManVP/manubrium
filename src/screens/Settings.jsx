import { useEffect, useState } from 'react';
import { useSettings, updateSettings } from '../lib/settings.js';
import { useUpdate, checkForUpdate, downloadUpdate } from '../lib/update.js';
import { LANGS, SUB_MODES } from '../lib/lang.js';
import { detectCapabilities } from '../api/deviceProfile.js';
import { getAuth, CLIENT, signOutAll, getAccounts } from '../api/client.js';

const BITRATES = [
  [0, 'Unlimited (prefer Direct Play)'],
  [120_000_000, '120 Mbps'],
  [80_000_000, '80 Mbps'],
  [40_000_000, '40 Mbps'],
  [20_000_000, '20 Mbps'],
  [10_000_000, '10 Mbps'],
  [4_000_000, '4 Mbps'],
];

const SKIPS = [5, 10, 15, 20, 30, 45, 60];

function SkipSetting({ label, hint, value, onChange }) {
  return (
    <label className="setting">
      <div>
        <div>{label}</div>
        {hint && <div className="dim small">{hint}</div>}
      </div>
      <select className="select" value={value} onChange={(e) => onChange(Number(e.target.value))}>
        {SKIPS.map((n) => (
          <option key={n} value={n}>
            {n} seconds
          </option>
        ))}
      </select>
    </label>
  );
}

function Toggle({ label, hint, value, onChange }) {
  return (
    <label className="setting">
      <div>
        <div>{label}</div>
        {hint && <div className="dim small">{hint}</div>}
      </div>
      <button type="button" className={`switch ${value ? 'on' : ''}`} onClick={() => onChange(!value)} aria-pressed={value}>
        <span />
      </button>
    </label>
  );
}

const BUFFER_PRESETS = [128, 300, 512, 1024, 2048];

function BufferSetting({ value }) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const n = Math.round(Number(draft));
    if (!Number.isFinite(n) || n < 0) return setDraft(String(value));
    updateSettings({ streamBufferMB: n === 0 ? 0 : Math.max(16, Math.min(8192, n)) });
  };
  const desktop = !!window.manubrium?.isElectron;
  return (
    <div className="setting setting-col">
      <div className="setting-row">
        <div>
          <div>Stream buffer size</div>
          <div className="dim small">
            How much video to download ahead of what you're watching, held in memory. 0 lets the player decide.
            {!desktop && ' In the browser this only applies to transcoded streams.'}
          </div>
        </div>
        <div className="mb-input">
          <input
            type="number"
            min="0"
            max="8192"
            step="16"
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={commit}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <span>MB</span>
        </div>
      </div>
      <div className="presets">
        {BUFFER_PRESETS.map((p) => (
          <button key={p} className={value === p ? 'on' : ''} onClick={() => updateSettings({ streamBufferMB: p })}>
            {p >= 1024 ? `${p / 1024} GB` : `${p} MB`}
          </button>
        ))}
        <button className={value === 0 ? 'on' : ''} onClick={() => updateSettings({ streamBufferMB: 0 })}>
          Auto
        </button>
      </div>
    </div>
  );
}

function UninstallPanel() {
  const [info, setInfo] = useState(null);
  const [confirming, setConfirming] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    window.manubrium?.uninstallInfo?.().then(setInfo).catch(() => {});
  }, []);

  const run = async () => {
    setBusy(true);
    setError('');
    try {
      // Throws if the uninstaller can't start, in which case you stay signed in.
      await window.manubrium.uninstall();
      // The app closes in a few seconds and its data is deleted after that. Meanwhile, sign this
      // device out of the Jellyfin servers so no session is left behind.
      await signOutAll();
    } catch (e) {
      setError(e.message || String(e));
      setBusy(false);
    }
  };

  const supported = !!info?.supported;
  return (
    <section className="panel glass danger-panel">
      <h2>Uninstall</h2>
      <div className="setting">
        <div>
          <div>Uninstall Manubrium</div>
          <div className="dim small">
            {supported
              ? 'Signs this device out of your server, then removes the app, its shortcuts, and every setting, sign-in and cached file it saved.'
              : window.manubrium?.isElectron
                ? 'Only available in the installed or portable app.'
                : 'Only available in the desktop app.'}
          </div>
        </div>
        <button className="btn btn-danger sm" disabled={!supported} onClick={() => setConfirming(true)}>
          Uninstall…
        </button>
      </div>

      {confirming && (
        <div className="modal-backdrop" onClick={() => !busy && setConfirming(false)}>
          <div className="modal glass" onClick={(e) => e.stopPropagation()}>
            <h2>Uninstall Manubrium completely?</h2>
            <p className="muted">This will:</p>
            <ul className="modal-list">
              <li>{getAccounts().length > 1 ? `Sign all ${getAccounts().length} accounts out of their servers` : `Sign this device out of ${getAuth()?.serverName || 'your server'}`}</li>
              <li>{info?.mode === 'portable' ? 'Delete the Manubrium portable .exe' : info?.mode === 'mac' ? 'Remove Manubrium.app from your Mac' : 'Remove the app, its shortcuts and its Apps & features entry'}</li>
              <li>Delete all settings, sign-ins, cache and playback data</li>
            </ul>
            <p className="dim small">Downloaded movies and episodes stay in their folder. Your Jellyfin server and its media are not touched. This can't be undone.</p>
            {error && <div className="error">{error}</div>}
            <div className="actions modal-actions">
              <button className="btn btn-glass sm" disabled={busy} onClick={() => setConfirming(false)}>
                Cancel
              </button>
              <button className="btn btn-danger sm" disabled={busy} onClick={run}>
                {busy ? 'Uninstalling…' : 'Uninstall'}
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}

function DiscordToggle({ value }) {
  const [available, setAvailable] = useState(false);
  useEffect(() => {
    window.manubrium?.discordAvailable?.().then(setAvailable).catch(() => {});
  }, []);
  if (!available) return null;
  return <Toggle label="Show what I'm watching on Discord" hint="Shares the title and how far along you are with anyone who can see your Discord profile." value={value} onChange={(v) => updateSettings({ discord: v })} />;
}

function UpdatePanel({ auto }) {
  const { status, latest } = useUpdate();
  if (!window.manubrium?.checkUpdate) return null;
  const text = {
    idle: `You have version ${CLIENT.version}.`,
    checking: 'Checking…',
    current: `You have the newest version (${CLIENT.version}).`,
    available: `Version ${latest} is out. You have ${CLIENT.version}.`,
    failed: 'Could not check for updates. Try again later.',
  }[status];
  return (
    <section className="panel glass">
      <h2>Updates</h2>
      <div className="setting">
        <div>
          <div aria-live="polite">{text}</div>
          {status === 'available' && <div className="dim small">Downloads the installer in your browser. Close Manubrium, then run it.</div>}
        </div>
        {status === 'available' ? (
          <button className="btn btn-primary sm" onClick={downloadUpdate}>
            Download update
          </button>
        ) : (
          <button className="btn btn-glass sm" disabled={status === 'checking'} onClick={checkForUpdate}>
            Check for updates
          </button>
        )}
      </div>
      <Toggle label="Check automatically" hint="Asks GitHub for the latest version number. Nothing about you or your server is sent." value={auto} onChange={(v) => updateSettings({ checkUpdates: v })} />
    </section>
  );
}

export function Settings() {
  const s = useSettings();
  const caps = detectCapabilities();
  const auth = getAuth();

  return (
    <div className="page settings">
      <h1>Settings</h1>

      <section className="panel glass">
        <h2>Languages</h2>
        <label className="setting">
          <div>
            <div>Audio language</div>
            <div className="dim small">Picked automatically when a video starts, if the file has it.</div>
          </div>
          <select className="select" value={s.audioLang} onChange={(e) => updateSettings({ audioLang: e.target.value })}>
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <div>Subtitle language</div>
          <select className="select" value={s.subLang} onChange={(e) => updateSettings({ subLang: e.target.value })}>
            {LANGS.map((l) => (
              <option key={l.code} value={l.code}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className="setting">
          <div>
            <div>Subtitles</div>
            <div className="dim small">If there are none in your language, subtitles stay off.</div>
          </div>
          <select className="select" value={s.subMode} onChange={(e) => updateSettings({ subMode: e.target.value })}>
            {SUB_MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.name}
              </option>
            ))}
          </select>
        </label>
      </section>

      <section className="panel glass">
        <h2>Playback</h2>
        <label className="setting">
          <div>
            <div>Maximum streaming quality</div>
            <div className="dim small">Anything above this limit gets transcoded by the server.</div>
          </div>
          <select className="select" value={s.maxBitrate} onChange={(e) => updateSettings({ maxBitrate: Number(e.target.value) })}>
            {BITRATES.map(([v, l]) => (
              <option key={v} value={v}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <BufferSetting value={s.streamBufferMB} />
        <SkipSetting label="Skip back" hint="How far the back button and the left arrow key go. With Shift, three times as far." value={s.skipBackSec} onChange={(v) => updateSettings({ skipBackSec: v })} />
        <SkipSetting label="Skip forward" hint="The same, for the forward button and the right arrow key." value={s.skipForwardSec} onChange={(v) => updateSettings({ skipForwardSec: v })} />
        <Toggle label="Direct play MKV files" hint="Plays Matroska files untouched instead of remuxing." value={s.mkvDirectPlay} onChange={(v) => updateSettings({ mkvDirectPlay: v })} />
        <Toggle label="Allow HEVC (H.265)" hint={caps.hevc ? 'Hardware decoding detected.' : 'Not supported by this device.'} value={s.allowHevc && caps.hevc} onChange={(v) => updateSettings({ allowHevc: v })} />
        <Toggle label="Allow AV1" hint={caps.av1 ? 'Decoder available.' : 'Not supported by this device.'} value={s.allowAv1 && caps.av1} onChange={(v) => updateSettings({ allowAv1: v })} />
        <Toggle label="Autoplay next episode" value={s.autoplayNext} onChange={(v) => updateSettings({ autoplayNext: v })} />
        <Toggle label="Allow control from other devices" hint="Use the Jellyfin app on your phone as a remote: pick Manubrium from its cast menu." value={s.remoteControl} onChange={(v) => updateSettings({ remoteControl: v })} />
        <DiscordToggle value={s.discord} />
        <Toggle label="Skip intros automatically" hint="Uses the server's media segments (Jellyfin 10.10+)." value={s.autoSkipIntro} onChange={(v) => updateSettings({ autoSkipIntro: v })} />
      </section>

      <section className="panel glass">
        <h2>Subtitle style</h2>
        <div className={`sub-preview subs-look color-${s.subtitleColor} box-${s.subtitleBox}`} aria-hidden="true">
          <div className="cue" style={{ fontSize: `${(22 * s.subtitleSize) / 100}px` }}>This is how subtitles will look.</div>
        </div>
        <label className="setting">
          <div>Size</div>
          <div className="range-wrap">
            <input type="range" min="60" max="180" step="10" value={s.subtitleSize} onChange={(e) => updateSettings({ subtitleSize: Number(e.target.value) })} />
            <span className="dim">{s.subtitleSize}%</span>
          </div>
        </label>
        <label className="setting">
          <div>Color</div>
          <select className="select" value={s.subtitleColor} onChange={(e) => updateSettings({ subtitleColor: e.target.value })}>
            <option value="white">White</option>
            <option value="yellow">Yellow</option>
            <option value="green">Green</option>
            <option value="grey">Grey</option>
          </select>
        </label>
        <label className="setting">
          <div>Background</div>
          <select className="select" value={s.subtitleBox} onChange={(e) => updateSettings({ subtitleBox: e.target.value })}>
            <option value="none">None</option>
            <option value="soft">Soft</option>
            <option value="solid">Solid black</option>
          </select>
        </label>
        <label className="setting">
          <div>Raise from the bottom</div>
          <div className="range-wrap">
            <input type="range" min="0" max="30" step="1" value={s.subtitleRaise} onChange={(e) => updateSettings({ subtitleRaise: Number(e.target.value) })} />
            <span className="dim">{s.subtitleRaise}%</span>
          </div>
        </label>
        <Toggle label="Use the video's own styling" hint="Shows ASS subtitles (common in anime) with their original fonts, colors and positions. The style above applies to the rest." value={s.styledSubs} onChange={(v) => updateSettings({ styledSubs: v })} />
      </section>

      <section className="panel glass">
        <h2>Decoder support</h2>
        <p className="dim small">What this device can direct play. Formats not listed are transcoded by the server.</p>
        <div className="caps">
          {Object.entries(caps).map(([k, v]) => (
            <span key={k} className={`chip ${v ? 'chip-good' : 'chip-off'}`}>
              {k.toUpperCase()}
            </span>
          ))}
        </div>
      </section>

      <UpdatePanel auto={s.checkUpdates} />

      <UninstallPanel />

      <section className="panel glass">
        <h2>About</h2>
        <div className="dim small">
          {CLIENT.name} {CLIENT.version} · Signed in as {auth.userName} on {auth.serverName} ({auth.server})
        </div>
      </section>
    </div>
  );
}
