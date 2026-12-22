import { useEffect, useState } from 'react';
import { BrandMark } from '../components/BrandMark.jsx';
import { getPublicInfo, getPublicUsers, login, normalizeServer, buildUrl, beginLogin } from '../api/client.js';

const LAST_SERVER = 'manubrium.lastServer';

export function Auth({ onCancel }) {
  // a fresh Jellyfin device id for this sign-in (becomes the new account's id)
  useState(() => beginLogin());
  const [step, setStep] = useState('server');
  const [server, setServer] = useState(localStorage.getItem(LAST_SERVER) || '');
  const [info, setInfo] = useState(null);
  const [users, setUsers] = useState([]);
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
      setUsers(await getPublicUsers(url).catch(() => []));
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
