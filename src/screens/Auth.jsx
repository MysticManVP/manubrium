import { useEffect, useState } from 'react';
import { BrandMark } from '../components/BrandMark.jsx';
import { getPublicInfo, getPublicUsers, login, normalizeServer, buildUrl, beginLogin, quickConnectEnabled, quickConnectStart, quickConnectApproved, quickConnectLogin } from '../api/client.js';

const LAST_SERVER = 'manubrium.lastServer';

/** Shows a code to approve elsewhere, and signs in once it has been. */
function QuickConnect({ server, onBack }) {
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const ctrl = new AbortController();
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    setCode('');
    setError('');
    (async () => {
      const { Code, Secret } = await quickConnectStart(server);
      if (ctrl.signal.aborted) return;
      setCode(Code);
      let misses = 0;
      while (!ctrl.signal.aborted) {
        await wait(2500);
        if (ctrl.signal.aborted) return;
        let approved = false;
        try {
          approved = await quickConnectApproved(server, Secret, ctrl.signal);
          misses = 0;
        } catch (e) {
          if (e.status === 404) throw new Error('That code has expired.');
          if (++misses >= 5) throw new Error('Could not reach the server.');
        }
        if (approved && !ctrl.signal.aborted) return await quickConnectLogin(server, Secret);
      }
    })().catch((e) => !ctrl.signal.aborted && setError(e.status ? `Quick Connect did not work (${e.message}).` : e.message));
    return () => ctrl.abort();
  }, [server, attempt]);

  return (
    <div className="auth-form fade-in">
      <p className="muted">
        In a Jellyfin app where you're signed in, open your user menu, choose <strong>Quick Connect</strong> and enter this code:
      </p>
      <div className="qc-code" aria-live="polite">{error ? '' : code || '······'}</div>
      {error ? (
        <>
          <div className="error">{error}</div>
          <button type="button" className="btn btn-primary btn-block" onClick={() => setAttempt((n) => n + 1)}>
            Get a new code
          </button>
        </>
      ) : (
        <p className="dim small" style={{ textAlign: 'center' }}>Waiting for approval…</p>
      )}
      <button type="button" className="btn btn-ghost btn-block" onClick={onBack}>
        Use a password instead
      </button>
    </div>
  );
}

export function Auth({ onCancel }) {
  // a fresh Jellyfin device id for this sign-in (becomes the new account's id)
  useState(() => beginLogin());
  const [step, setStep] = useState('server');
  const [server, setServer] = useState(localStorage.getItem(LAST_SERVER) || '');
  const [info, setInfo] = useState(null);
  const [users, setUsers] = useState([]);
  const [quick, setQuick] = useState(false); // does the server offer Quick Connect?
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function connect(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      const url = normalizeServer(server);
      const i = await getPublicInfo(url);
      setInfo({ ...i, url });
      localStorage.setItem(LAST_SERVER, url);
      const [people, quick] = await Promise.all([getPublicUsers(url).catch(() => []), quickConnectEnabled(url)]);
      setUsers(people);
      setQuick(quick);
      setStep('login');
    } catch {
      setError(
        /^https?:\/\//i.test(server.trim())
          ? 'Could not reach a Jellyfin server at that address.'
          : 'Could not reach a Jellyfin server there over https. If yours has no https (common on a home network), type http:// in front of the address.',
      );
    } finally {
      setBusy(false);
    }
  }

  async function signIn(e) {
    e?.preventDefault();
    setBusy(true);
    setError('');
    try {
      await login(info.url, username, password);
    } catch (err) {
      setError(
        err.status === 401
          ? 'Wrong username or password.'
          : err.status
            ? `The server refused the sign-in (${err.message}).`
            : 'Could not reach the server. Check your connection and try again.',
      );
      setBusy(false);
    }
  }

  useEffect(() => setError(''), [step]);

  return (
    <div className="auth">
      <div className="auth-bg" />
      <div className="auth-card glass">
        <div className="auth-brand">
          <BrandMark size={46} className="big" />
          <h1>Manubrium</h1>
        </div>
        {onCancel && <p className="auth-adding">Add an account</p>}
        {step === 'server' && (
          <form onSubmit={connect} className="auth-form fade-in">
            <p className="muted">Connect to your Jellyfin server</p>
            <input autoFocus className="field" placeholder="https://jellyfin.example.com" value={server} onChange={(e) => setServer(e.target.value)} />
            {error && <div className="error">{error}</div>}
            <button className="btn btn-primary btn-block" disabled={!server || busy}>
              {busy ? 'Connecting…' : 'Connect'}
            </button>
          </form>
        )}
        {step === 'quick' && <QuickConnect server={info.url} onBack={() => setStep('login')} />}
        {step === 'login' && (
          <form onSubmit={signIn} className="auth-form fade-in">
            <p className="muted">
              Sign in to <strong>{info.ServerName}</strong> <span className="dim">· {info.Version}</span>
            </p>
            {users.length > 0 && (
              <div className="user-grid">
                {users.map((u) => (
                  <button
                    type="button"
                    key={u.Id}
                    className={`user-tile ${username === u.Name ? 'active' : ''}`}
                    onClick={() => {
                      setUsername(u.Name);
                      setPassword('');
                    }}
                  >
                    <span className="user-avatar">
                      {u.PrimaryImageTag ? (
                        <img src={buildUrl(`/Users/${u.Id}/Images/Primary`, { tag: u.PrimaryImageTag, width: 120 }, info.url)} alt="" />
                      ) : (
                        u.Name[0].toUpperCase()
                      )}
                    </span>
                    <span>{u.Name}</span>
                  </button>
                ))}
              </div>
            )}
            <input className="field" placeholder="Username" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus={!users.length} />
            <input className="field" type="password" placeholder="Password" value={password} onChange={(e) => setPassword(e.target.value)} />
            {error && <div className="error">{error}</div>}
            <button className="btn btn-primary btn-block" disabled={!username || busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
            {quick && (
              <button type="button" className="btn btn-glass btn-block" onClick={() => setStep('quick')}>
                Sign in with a code
              </button>
            )}
            <button type="button" className="btn btn-ghost btn-block" onClick={() => setStep('server')}>
              Change server
            </button>
          </form>
        )}
        {onCancel && (
          <button type="button" className="btn btn-ghost btn-block auth-cancel" onClick={onCancel}>
            Cancel
          </button>
        )}
      </div>
    </div>
  );
}
