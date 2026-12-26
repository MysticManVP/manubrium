import { useEffect, useRef, useState } from 'react';
import { ask, getAbout, getNewSeasons, getRatings, getTrending, newBackdrop, newPoster, searchNew, useCanRequest } from '../lib/requests.js';
import { entryMemory } from '../lib/router.js';
import { notice } from '../lib/notice.js';
import { Img } from '../components/Img.jsx';
import { Problem } from '../components/Problem.jsx';
import { IconCheck, IconPlus, IconSearch } from '../components/Icons.jsx';
// drawings from Seerr (MIT License): https://github.com/seerr-team/seerr
import critics from '../assets/ratings/critics.svg';
import criticsBad from '../assets/ratings/critics-bad.svg';
import audience from '../assets/ratings/audience.svg';
import audienceBad from '../assets/ratings/audience-bad.svg';
import imdb from '../assets/ratings/imdb.svg';
import tmdb from '../assets/ratings/tmdb.svg';

const LABELS = { requested: 'Requested', processing: 'On its way', partial: 'Partly here', available: 'In your library', blocked: 'Not available' };
const TONES = { requested: 'chip-warn', processing: 'chip-warn', partial: 'chip-soft', available: 'chip-good', blocked: 'chip-outline' };
const DAYS = { theaters: 'In theaters', digital: 'Digital release', disc: 'Disc release', first: 'First aired', next: 'Next episode' };
const day = (d) =>
  `${DAYS[d.Kind] || ''} ${new Date(d.Day + 'T00:00:00Z').toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' })}`.trim();
const length = (a) =>
  a.Minutes
    ? [a.Minutes >= 60 && `${Math.floor(a.Minutes / 60)}h`, a.Minutes % 60 && `${a.Minutes % 60}m`].filter(Boolean).join(' ')
    : a.Seasons && `${a.Seasons} season${a.Seasons === 1 ? '' : 's'}`;
const keyOf = (t) => t.Type + t.Id;
/** Adds a page to what is already listed, without the repeats that shifting pages bring. */
const merge = (old, more) => {
  const have = new Set(old.map(keyOf));
  return [...old, ...more.filter((t) => !have.has(keyOf(t)))];
};

export function Requests() {
  const [mem] = useState(entryMemory);
  const [term, setTerm] = useState(mem.term || '');
  const [found, setFound] = useState(mem.found || null); // { q, items, page, pages } or { q, failed }
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreFailed, setMoreFailed] = useState(null);
  const end = useRef(null);
  const [attempt, setAttempt] = useState(0);
  const [open, setOpen] = useState(null);
  const can = useCanRequest();
  const q = term.trim().length < 2 ? '' : term.trim().slice(0, 100);
  const latest = useRef(q);
  latest.current = q;

  const get = (page, signal) => (q ? searchNew(q, page, signal) : getTrending(page, signal));
  useEffect(() => {
    mem.term = term;
  }, [mem, term]);
  useEffect(() => {
    mem.found = found?.items ? found : null;
  }, [mem, found]);

  useEffect(() => {
    if (found?.items && found.q === q) return; // came back to this page
    const ctrl = new AbortController();
    const t = setTimeout(
      () =>
        get(1, ctrl.signal)
          .then((r) => !ctrl.signal.aborted && setFound({ q, items: merge([], r.Results), page: r.Page, pages: r.TotalPages }))
          .catch((e) => !ctrl.signal.aborted && setFound({ q, failed: e.status ? e.message : 'Could not reach your server.' })),
      q ? 350 : 0,
    );
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [q, attempt]);

  // the server takes pages up to 500; five in a row with nothing new counts as the end
  const hasMore = !!found?.items && found.q === q && found.page < Math.min(found.pages, 500) && (found.dry || 0) < 5;
  const more = () => {
    const from = found.page;
    setLoadingMore(true);
    setMoreFailed(null);
    get(from + 1)
      .then((r) =>
        setFound((f) => {
          if (f?.q !== q || f.page !== from) return f;
          const items = merge(f.items, r.Results);
          return { ...f, items, page: from + 1, pages: r.TotalPages, dry: items.length > f.items.length ? 0 : (f.dry || 0) + 1 };
        }),
      )
      .catch((e) => latest.current === q && setMoreFailed(e.status ? e.message : 'Could not reach your server.'))
      .finally(() => setLoadingMore(false));
  };
  useEffect(() => setMoreFailed(null), [q]);
  // Watching starts over after every page, which reports right away if the end is still in reach.
  useEffect(() => {
    if (!hasMore || loadingMore || moreFailed) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && more(), {
      root: end.current.closest('.page-scroll'), // the margin only works against the element that scrolls
      rootMargin: '1200px',
    });
    io.observe(end.current);
    return () => io.disconnect();
  }, [hasMore, loadingMore, moreFailed, found?.page, q]);

  const done = (title, state) => {
    setFound((f) => (f?.items ? { ...f, items: f.items.map((t) => (keyOf(t) === keyOf(title) ? { ...t, State: state } : t)) } : f));
    setOpen(null);
  };

  const what = can.movies && !can.shows ? 'movies' : can.shows && !can.movies ? 'shows' : 'movies or shows';
  return (
    <div className="page search">
      <div className="library-head">
        <h1>Add {what}</h1>
      </div>
      <div className="search-box glass">
        <IconSearch />
        <input autoFocus maxLength={100} placeholder={`Search for ${what} to add…`} aria-label={`Search for ${what} to add`} value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      {found?.failed && (
        <Problem
          onRetry={() => {
            setFound(null);
            setAttempt((n) => n + 1);
          }}
        >
          {found.failed}
        </Problem>
      )}
      {found?.items && !found.items.length && <div className="empty">{found.q ? `No results for “${found.q}”.` : 'Nothing to show right now. Try searching.'}</div>}
      {(!found || found.items?.length > 0) && (
        <section className="row">
          <div className="row-head">
            <h2>{found ? (found.q ? 'Results' : 'Popular right now') : 'Loading…'}</h2>
          </div>
          <div className="grid">
            {found
              ? found.items.map((t) => <NewCard key={keyOf(t)} title={t} onClick={() => setOpen(t)} />)
              : Array.from({ length: 14 }, (_, i) => (
                  <div key={i} className="card card-poster skeleton">
                    <div className="card-media" />
                  </div>
                ))}
          </div>
          <div ref={end} />
          {hasMore && loadingMore && <div className="empty">Loading…</div>}
          {hasMore && moreFailed && <Problem onRetry={more}>{moreFailed}</Problem>}
        </section>
      )}
      {open && <Ask title={open} onClose={() => setOpen(null)} onDone={done} />}
    </div>
  );
}

function NewCard({ title, onClick }) {
  return (
    <button className="card card-poster" title={title.Name} onClick={onClick}>
      <div className="card-media">
        <Img src={newPoster(title.Poster)} alt={title.Name} fallback={<span className="card-fallback">{title.Name}</span>} />
        <div className="card-shine" />
        {LABELS[title.State] && <span className="new-state">{LABELS[title.State]}</span>}
      </div>
      <div className="card-text">
        <div className="card-title">{title.Name}</div>
        <div className="card-sub">{[title.Type === 'tv' ? 'Show' : 'Movie', title.Year].filter(Boolean).join(' · ')}</div>
      </div>
    </button>
  );
}

function Ask({ title, onClose, onDone }) {
  const tv = title.Type === 'tv';
  const [seasons, setSeasons] = useState(null);
  const [picked, setPicked] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [about, setAbout] = useState(null);
  const [scores, setScores] = useState(null); // { a, r } once both answers are in, so they appear together
  const box = useRef(null);
  const closed = useRef(false);

  useEffect(() => {
    const before = document.activeElement;
    closed.current = false;
    box.current?.focus();
    return () => {
      closed.current = true;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (e) => e.key === 'Escape' && !busy && onClose();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [busy, onClose]);
  useEffect(() => {
    let alive = true;
    const a = getAbout(title.Type, title.Id);
    a.then((x) => alive && setAbout(x));
    Promise.all([a, getRatings(title.Type, title.Id)]).then(([x, r]) => alive && setScores({ a: x || {}, r: r || {} }));
    return () => {
      alive = false;
    };
  }, [title.Type, title.Id]);
  useEffect(() => {
    if (!tv || title.State === 'blocked') return;
    let alive = true;
    setError(null);
    getNewSeasons(title.Id)
      .then((list) => {
        if (!alive) return;
        setSeasons(list);
        const free = list.filter((s) => s.State === 'none').map((s) => s.Number);
        setPicked(free.length === 1 ? free : []);
      })
      .catch((e) => alive && setError(e.message));
    return () => {
      alive = false;
    };
  }, [tv, title.Id, title.State, attempt]);

  const free = (seasons || []).filter((s) => s.State === 'none').map((s) => s.Number);
  const open = title.State !== 'blocked' && (tv ? !seasons || free.length > 0 : title.State === 'none');
  const toggle = (n) => setPicked((p) => (p.includes(n) ? p.filter((x) => x !== n) : [...p, n]));

  const send = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await ask(title.Type, title.Id, tv ? [...picked].sort((a, b) => a - b) : undefined);
      notice(r.Approved ? `${title.Name} is on its way.` : `${title.Name} was requested. It's waiting for approval.`);
      onDone(title, ['partial', 'available'].includes(title.State) ? title.State : r.Approved ? 'processing' : 'requested');
    } catch (e) {
      if (closed.current) return;
      if (e.status === 409) {
        notice(e.message);
        onDone(title, title.State === 'none' ? 'requested' : title.State);
      } else {
        setError(e.message);
        setBusy(false);
      }
    }
  };

  return (
    <div className="modal-backdrop" onClick={() => !busy && onClose()}>
      <div className="modal glass ask" role="dialog" aria-modal="true" aria-label={title.Name} tabIndex={-1} ref={box} onClick={(e) => e.stopPropagation()}>
        <div className="ask-scroll">
          <div className="ask-art">
            <Img className="ask-blur" src={newPoster(title.Poster)} eager />
            {newBackdrop(about?.Backdrop) && <Img className="ask-wide" src={newBackdrop(about.Backdrop)} eager />}
          </div>
          <div className="ask-top">
            <Img className="ask-poster" src={newPoster(title.Poster)} eager fallback={title.Name} />
            <div className="ask-title">
              <h2>{title.Name}</h2>
              <div className="meta">
                <span>{[tv ? 'Show' : 'Movie', title.Year].filter(Boolean).join(' · ')}</span>
                {LABELS[title.State] && <span className={`chip ${TONES[title.State]}`}>{LABELS[title.State]}</span>}
              </div>
            </div>
          </div>
          <div className="ask-body">
            <Scores scores={scores} />
            {about && (
              <div className="ask-chips">
                {[about.Rated, length(about), ...about.Genres].filter(Boolean).map((x) => (
                  <span key={x} className="chip">{x}</span>
                ))}
              </div>
            )}
            <p className="muted ask-overview">{title.Overview || 'No description.'}</p>
            {about && <p className="dim ask-facts">{[about.Status, ...about.Dates.map(day)].filter(Boolean).join(' · ')}</p>}
            {tv && title.State !== 'blocked' && (
              <>
                {!seasons && !error && <p className="dim">Loading seasons…</p>}
                {seasons && !seasons.length && <p className="dim">No seasons are out yet.</p>}
                {seasons?.length > 0 && (
                  <>
                    <div className="ask-list">
                      <b>Seasons</b>
                      {free.length > 1 && (
                        <button className="link" disabled={busy} onClick={() => setPicked(picked.length === free.length ? [] : free)}>
                          {picked.length === free.length ? 'Clear all' : 'Select all'}
                        </button>
                      )}
                    </div>
                    <div className="ask-seasons">
                      {seasons.map((s) => {
                        const on = picked.includes(s.Number);
                        return (
                          <button key={s.Number} className={`ask-season ${on ? 'on' : ''}`} aria-pressed={on} disabled={busy || s.State !== 'none'} onClick={() => toggle(s.Number)}>
                            <span className="ask-tick">{on && <IconCheck />}</span>
                            <span>{s.Name}</span>
                            <span className="dim small">{LABELS[s.State] || `${s.Episodes} episode${s.Episodes === 1 ? '' : 's'}`}</span>
                          </button>
                        );
                      })}
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
        <div className="ask-foot">
          {error && <p className="error" role="alert">{error}</p>}
          <div className="actions modal-actions">
            <button className="btn btn-ghost sm" onClick={onClose} disabled={busy}>
              {open ? 'Cancel' : 'Close'}
            </button>
            {tv && !seasons && error ? (
              <button className="btn btn-glass sm" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
            ) : (
              open && (
                <button className="btn btn-primary sm" onClick={send} disabled={busy || (tv && !picked.length)}>
                  <IconPlus /> {busy ? 'Requesting…' : tv && picked.length > 1 ? `Request ${picked.length} seasons` : 'Request'}
                </button>
              )
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** The row keeps its height while the scores are on their way, so nothing jumps. */
function Scores({ scores }) {
  if (!scores) return <div className="ask-scores" />;
  const { a, r } = scores;
  const list = [
    r.Critics != null && ['Rotten Tomatoes critics', r.CriticsFresh ? critics : criticsBad, `${r.Critics}%`],
    r.Audience != null && ['Rotten Tomatoes audience', r.AudienceFresh ? audience : audienceBad, `${r.Audience}%`],
    r.Imdb != null && ['IMDb', imdb, r.Imdb.toFixed(1)],
    a.Tmdb != null && ['TMDB', tmdb, `${a.Tmdb}%`],
  ].filter(Boolean);
  if (!list.length) return null;
  return (
    <div className="ask-scores">
      {list.map(([name, icon, text]) => (
        <span key={name} title={name}>
          <img src={icon} alt={name} draggable={false} />
          {text}
        </span>
      ))}
    </div>
  );
}
