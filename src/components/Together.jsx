import { useEffect, useRef, useState } from 'react';
import { createGroup, joinGroup, leaveGroup, listGroups, rejoin, useTogether } from '../lib/together.js';
import { IconPlus, IconUsers } from './Icons.jsx';

/** Top bar button: start, join or leave a group that watches in sync. */
export function Together() {
  const { group, away } = useTogether();
  const [open, setOpen] = useState(false);
  const [groups, setGroups] = useState(null);
  const [error, setError] = useState('');
  const wrap = useRef(null);

  useEffect(() => {
    if (!open) return;
    const close = (e) => (e.type === 'keydown' ? e.key === 'Escape' : !wrap.current?.contains(e.target)) && setOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', close);
    let alive = true;
    setGroups(null);
    setError('');
    const refresh = () =>
      listGroups()
        .then((g) => alive && setGroups(g || []))
        .catch((e) => alive && setError(e.status === 403 ? "Your account isn't allowed to use SyncPlay. The server's owner can turn it on." : 'Could not load the groups.'));
    refresh();
    const t = setInterval(refresh, 5000);
    return () => {
      alive = false;
      clearInterval(t);
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', close);
    };
  }, [open]);

  const run = (fn) => () => {
    setError('');
    fn().catch(() => setError('That did not work. Try again.'));
  };
  return (
    <div className="avatar-wrap" ref={wrap}>
      <button className={`icon-btn ${group ? 'active in-group' : ''}`} onClick={() => setOpen(!open)} aria-label="Watch together" aria-expanded={open} title="Watch together">
        <IconUsers />
      </button>
      {open && (
        <div className="menu together-menu">
          <div className="menu-title">Watch together</div>
          {error && <div className="error together-note">{error}</div>}
          {group ? (
            <>
              <div className="together-note">
                <strong>{group.GroupName}</strong>
                <div className="dim small">{(group.Participants || []).join(', ')}</div>
                <p className="dim small">Press Play on anything and it starts for everyone.</p>
              </div>
              {away && <button onClick={run(rejoin)}>Return to the video</button>}
              <button className="danger" onClick={run(leaveGroup)}>
                Leave group
              </button>
            </>
          ) : (
            <>
              {!error && !groups && <div className="dim together-note">Looking for groups…</div>}
              {groups?.length === 0 && <div className="dim small together-note">No groups yet. Start one, then others on your server can join from here or from Jellyfin's own apps.</div>}
              {groups?.map((g) => (
                <button key={g.GroupId} onClick={run(() => joinGroup(g.GroupId))}>
                  <span className="account-text">
                    <strong>{g.GroupName}</strong>
                    <span>{(g.Participants || []).join(', ')}</span>
                  </span>
                </button>
              ))}
              <div className="menu-sep" />
              <button onClick={run(createGroup)}>
                <IconPlus /> Start a group
              </button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
