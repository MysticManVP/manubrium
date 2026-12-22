import { useEffect, useState } from 'react';
import { search } from '../api/client.js';
import { Card } from '../components/Card.jsx';
import { Problem } from '../components/Problem.jsx';
import { IconSearch } from '../components/Icons.jsx';

export function Search() {
  const [term, setTerm] = useState(sessionStorage.getItem('manubrium.search') || '');
  const [found, setFound] = useState(null); // { term, items } or { term, failed }
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    sessionStorage.setItem('manubrium.search', term);
    if (term.trim().length < 2) {
      setFound(null);
      return;
    }
    const ctrl = new AbortController();
    const t = setTimeout(() => {
      search(term.trim(), ctrl.signal)
        .then((r) => !ctrl.signal.aborted && setFound({ term, items: r.Items || [] }))
        .catch(() => !ctrl.signal.aborted && setFound({ term, failed: true }));
    }, 220);
    return () => {
      clearTimeout(t);
      ctrl.abort();
    };
  }, [term, attempt]);
  const results = found?.items;

  const groups = results
    ? [
        ['Movies', results.filter((i) => i.Type === 'Movie'), 'poster'],
        ['Shows', results.filter((i) => i.Type === 'Series'), 'poster'],
        ['Collections', results.filter((i) => i.Type === 'BoxSet'), 'poster'],
        ['Episodes', results.filter((i) => i.Type === 'Episode'), 'thumb'],
      ].filter(([, list]) => list.length)
    : [];

  return (
    <div className="page search">
      <div className="search-box glass">
        <IconSearch />
        <input autoFocus placeholder="Search movies, shows, episodes…" value={term} onChange={(e) => setTerm(e.target.value)} />
      </div>
      {found?.failed && <Problem onRetry={() => setAttempt((n) => n + 1)} />}
      {results && !groups.length && <div className="empty">No results for “{found.term}”.</div>}
      {groups.map(([title, list, variant]) => (
        <section key={title} className="row">
          <div className="row-head">
            <h2>{title}</h2>
          </div>
          <div className={`grid ${variant === 'thumb' ? 'grid-thumb' : ''}`}>
            {list.map((i) => (
              <Card key={i.Id} item={i} variant={variant} />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}
