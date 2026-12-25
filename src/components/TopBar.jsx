import { useEffect, useRef, useState } from 'react';
import { BrandMark } from './BrandMark.jsx';
import { navigate } from '../lib/router.js';
import { getAuth, getAccounts, switchAccount, logout, userImage } from '../api/client.js';
import { useUpdate, downloadUpdate } from '../lib/update.js';
import { canDownload, useDownloads } from '../lib/downloads.js';
import { useCanRequest } from '../lib/requests.js';
import { Together } from './Together.jsx';
import { IconDownload, IconHome, IconSearch, IconSettings, IconLogout, IconCheck, IconPlus } from './Icons.jsx';

export function TopBar({ route, views }) {
  const [scrolled, setScrolled] = useState(false);
  const [menu, setMenu] = useState(false);
  const wrapRef = useRef(null);
  // close the account menu on a click anywhere else, or on Escape
  useEffect(() => {
    if (!menu) return;
    const onDown = (e) => wrapRef.current && !wrapRef.current.contains(e.target) && setMenu(false);
    const onKey = (e) => e.key === 'Escape' && setMenu(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menu]);
  useEffect(() => {
    const el = document.querySelector('.page-scroll');
    if (!el) return;
    const on = () => setScrolled(el.scrollTop > 24);
    on();
    el.addEventListener('scroll', on, { passive: true });
    return () => el.removeEventListener('scroll', on);
  }, [route.entry]);

  const update = useUpdate();
  const downloading = useDownloads().filter((d) => ['queued', 'downloading'].includes(d.status)).length;
  const can = useCanRequest();
  const auth = getAuth();
  const avatar = userImage(auth);
  const isActive = (name, id) => route.name === name && (!id || route.id === id);

  return (
    <>
    <div className={`topbar-bg ${scrolled ? 'scrolled' : ''}`} aria-hidden="true" />
    <header className={`topbar ${scrolled ? 'scrolled' : ''} ${window.manubrium?.isElectron ? 'electron' : ''}`}>
      <div className="brand" onClick={() => navigate('/')}>
        <BrandMark size={26} />
        <span>Manubrium</span>
      </div>
      <nav className="nav">
        <button className={`nav-pill ${isActive('home') ? 'active' : ''}`} onClick={() => navigate('/')}>
          <IconHome /> Home
        </button>
        {views.filter((v) => ['movies', 'tvshows', 'boxsets', 'homevideos', 'musicvideos', undefined].includes(v.CollectionType)).map((v) => (
          <button key={v.Id} className={`nav-pill ${isActive('library', v.Id) ? 'active' : ''}`} onClick={() => navigate(`/library/${v.Id}`)}>
            {v.Name}
          </button>
        ))}
      </nav>
      <div className="topbar-actions">
        {update.status === 'available' && (
          <button className="update-pill" onClick={downloadUpdate} title={`Download Manubrium ${update.latest}`}>
            <IconDownload /> Update
          </button>
        )}
        {(can.movies || can.shows) && (
          <button className={`add-pill ${isActive('request') ? 'active' : ''}`} onClick={() => navigate('/request')} aria-label="Add movies or shows" title="Add movies or shows">
            <IconPlus /> <span>Add<span className="add-more"> movies or shows</span></span>
          </button>
        )}
        {canDownload && (
          <button className={`icon-btn ${isActive('downloads') ? 'active' : ''}`} onClick={() => navigate('/downloads')} aria-label="Downloads" title="Downloads">
            <IconDownload />
            {downloading > 0 && <span className="dot-count">{downloading}</span>}
          </button>
        )}
        <Together />
        <button className={`icon-btn ${isActive('search') ? 'active' : ''}`} onClick={() => navigate('/search')} aria-label="Search"><IconSearch /></button>
        <button className={`icon-btn ${isActive('settings') ? 'active' : ''}`} onClick={() => navigate('/settings')} aria-label="Settings"><IconSettings /></button>
        <div className="avatar-wrap" ref={wrapRef}>
          <button className="avatar" onClick={() => setMenu((m) => !m)} aria-label="Accounts" title="Switch account">
            {avatar ? <img src={avatar} alt="" /> : <span>{auth.userName?.[0]?.toUpperCase()}</span>}
          </button>
          {menu && (
            <div className="menu account-menu">
              <div className="menu-title">Accounts</div>
              {getAccounts().map((a) => {
                const img = userImage(a);
                const current = a.key === auth.key;
                return (
                  <button
                    key={a.key}
                    className={`account-row ${current ? 'current' : ''}`}
                    onClick={() => {
                      setMenu(false);
                      switchAccount(a.key);
                    }}
                    title={current ? 'Signed in' : `Switch to ${a.userName}`}
                  >
                    <span className="account-avatar">{img ? <img src={img} alt="" /> : a.userName?.[0]?.toUpperCase()}</span>
                    <span className="account-text">
                      <strong>{a.userName}</strong>
                      <span>{a.serverName}</span>
                    </span>
                    {current && <IconCheck className="account-check" />}
                  </button>
                );
              })}
              <div className="menu-sep" />
              <button
                onClick={() => {
                  setMenu(false);
                  window.dispatchEvent(new Event('manubrium:add-account'));
                }}
              >
                <IconPlus /> Add account
              </button>
              <button
                className="danger"
                onClick={() => {
                  setMenu(false);
                  logout();
                }}
              >
                <IconLogout /> Sign out of {auth.userName}
              </button>
            </div>
          )}
        </div>
      </div>
    </header>
    </>
  );
}
