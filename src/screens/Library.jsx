import { useEffect, useRef, useState, useCallback } from 'react';
import { getItem, getItems, getFilterChoices } from '../api/client.js';
import { playbackSettled } from '../api/playback.js';
import { changedSince } from '../lib/cache.js';
import { entryMemory } from '../lib/router.js';
import { Card } from '../components/Card.jsx';
import { IconFilter, IconSort } from '../components/Icons.jsx';
import { Problem } from '../components/Problem.jsx';

const PAGE = 60;
const IMAGES = 'Primary,Thumb,Backdrop,Logo';
const SORTS = [
  { id: 'SortName', label: 'Name', order: 'Ascending' },
  { id: 'DateCreated', label: 'Date added', order: 'Descending' },
  { id: 'PremiereDate', label: 'Release date', order: 'Descending' },
  { id: 'CommunityRating', label: 'Rating', order: 'Descending' },
  { id: 'Random', label: 'Shuffle', order: 'Ascending' },
];

function typesFor(collectionType) {
  switch (collectionType) {
    case 'movies':
      return { includeItemTypes: 'Movie', recursive: true };
    case 'tvshows':
      return { includeItemTypes: 'Series', recursive: true };
    case 'boxsets':
      return { includeItemTypes: 'BoxSet', recursive: true };
    case 'musicvideos':
      return { includeItemTypes: 'MusicVideo', recursive: true };
    case 'music':
      return { includeItemTypes: 'MusicAlbum', recursive: true };
    default:
      return {};
  }
}

const NO_FILTERS = { genres: [], decades: [], rating: 0 };
const RATINGS = [0, 6, 7, 8, 9];

function Chips({ title, options, chosen, onToggle }) {
  if (!options.length) return null;
  return (
    <div className="filter-group">
      <h3>{title}</h3>
      <div className="presets">
        {options.map(([value, label]) => (
          <button key={value} className={chosen.includes(value) ? 'on' : ''} aria-pressed={chosen.includes(value)} onClick={() => onToggle(value)}>
            {label}
          </button>
        ))}
      </div>
    </div>
  );
}

export function Library({ id }) {
  const [mem] = useState(entryMemory); // everything below, kept for when you come back
  const was = mem.library;
  const [lib, setLib] = useState(was?.lib || null);
  const [items, setItems] = useState(was?.items || []);
  const [total, setTotal] = useState(was?.total ?? null);
  const [sort, setSort] = useState(was?.sort || SORTS[0]);
  const [filter, setFilter] = useState(was?.filter || 'all');
  const [order, setOrder] = useState(was?.order || SORTS[0].order);
  const [more, setMore] = useState(was?.more || NO_FILTERS);
  const [open, setOpen] = useState(false);
  const [choices, setChoices] = useState(null); // genres and years found in this library
  const loading = useRef(false);
  const sentinel = useRef(null);
  const gen = useRef(0);
  const shuffled = useRef(was?.shuffled || null); // Shuffle: the whole id order, fetched once so pages never repeat or skip
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (was) return;
    getItem(id).then(setLib).catch(() => setLib({ Name: 'Library' }));
  }, [id]);

  const query = useCallback(
    (start) => ({
      parentId: id,
      startIndex: start,
      limit: PAGE,
      sortBy: sort.id === 'SortName' ? 'SortName' : `${sort.id},SortName`,
      sortOrder: order,
      genres: more.genres.join('|'),
      years: more.decades.flatMap((d) => Array.from({ length: 10 }, (_, i) => d + i)),
      minCommunityRating: more.rating || undefined,
      filters: filter === 'unplayed' ? 'IsUnplayed' : filter === 'favorites' ? 'IsFavorite' : filter === 'resumable' ? 'IsResumable' : undefined,
      enableImageTypes: IMAGES,
      ...typesFor(lib?.CollectionType),
    }),
    [id, sort, order, filter, more, lib?.CollectionType],
  );

  const loadMore = useCallback(async (retry) => {
    if (loading.current || !lib || (failed && retry !== true)) return;
    if (total !== null && items.length >= total) return;
    loading.current = true;
    const g = gen.current;
    try {
      let page, count;
      if (sort.id === 'Random') {
        if (!shuffled.current) {
          const all = await getItems({ ...query(0), limit: undefined, fields: undefined, enableImages: false, enableUserData: false });
          if (g !== gen.current) return;
          shuffled.current = (all.Items || []).map((i) => i.Id);
        }
        const ids = shuffled.current.slice(items.length, items.length + PAGE);
        const res = ids.length ? await getItems({ ids, enableImageTypes: IMAGES }) : {};
        const byId = new Map((res.Items || []).map((i) => [i.Id, i]));
        page = ids.map((i) => byId.get(i)).filter(Boolean);
        if (g === gen.current) shuffled.current = shuffled.current.filter((i) => !ids.includes(i) || byId.has(i));
        count = shuffled.current.length;
      } else {
        const res = await getItems(query(items.length));
        page = res.Items || [];
        count = res.TotalRecordCount ?? 0;
      }
      if (g !== gen.current) return;
      setFailed(false);
      setItems((prev) => [...prev, ...page]);
      setTotal(count);
    } catch {
      if (g === gen.current) setFailed(true);
    } finally {
      if (g === gen.current) loading.current = false;
    }
  }, [lib, items.length, total, query, sort.id, failed]);

  // reset when library/sort/filter changes
  const shownQuery = useRef(was ? query : null);
  useEffect(() => {
    if (shownQuery.current === query) return; // came back to it as it was
    shownQuery.current = query;
    gen.current++;
    loading.current = false;
    setItems([]);
    setTotal(null);
    setFailed(false);
    shuffled.current = null;
  }, [query]);

  useEffect(() => {
    if (total !== null) mem.library = { lib, items, total, sort, order, more, filter, shuffled: shuffled.current, at: mem.library?.at ?? Date.now() };
  }, [mem, lib, items, total, sort, order, more, filter]);

  useEffect(() => {
    if (!open || choices || !lib) return;
    getFilterChoices(id, typesFor(lib.CollectionType).includeItemTypes)
      .then((r) => setChoices({ genres: r.Genres || [], decades: [...new Set((r.Years || []).filter((y) => y > 1800).map((y) => y - (y % 10)))].sort((a, b) => b - a) }))
      .catch(() => setChoices({ genres: [], decades: [], failed: true }));
  }, [open, choices, lib, id]);
  const toggle = (kind, value) => setMore((m) => ({ ...m, [kind]: m[kind].includes(value) ? m[kind].filter((x) => x !== value) : [...m[kind], value] }));
  const active = more.genres.length + more.decades.length + (more.rating ? 1 : 0);

  // Back from a title: refresh the badges of anything watched or changed in the meantime.
  useEffect(() => {
    if (!was) return;
    let alive = true;
    playbackSettled().then(async () => {
      const ids = was.items.map((i) => i.Id).filter((i) => changedSince(i, was.at));
      if (!alive || !ids.length) return;
      const res = await getItems({ ids: ids.slice(0, PAGE), enableImageTypes: IMAGES }).catch(() => null);
      if (!alive || !res) return;
      const byId = new Map(res.Items.map((i) => [i.Id, i]));
      setItems((l) => l.map((i) => byId.get(i.Id) || i));
      if (mem.library) mem.library.at = Date.now();
    });
    return () => {
      alive = false;
    };
  }, []);

  useEffect(() => {
    if (lib && total === null && items.length === 0) loadMore();
  }, [lib, total, items.length, loadMore]);

  useEffect(() => {
    const el = sentinel.current;
    if (!el) return;
    const io = new IntersectionObserver((e) => e[0].isIntersecting && loadMore(), {
      root: el.closest('.page-scroll'), // the margin only works against the element that scrolls
      rootMargin: '1200px',
    });
    io.observe(el);
    return () => io.disconnect();
  }, [loadMore]);

  const square = lib?.CollectionType === 'music';

  return (
    <div className="page library">
      <div className="library-head">
        <div>
          <h1>{lib?.Name || ' '}</h1>
          <span className="dim">{total != null ? `${total.toLocaleString()} items` : failed ? '' : 'Loading…'}</span>
        </div>
        <div className="toolbar">
          <div className="segmented">
            {['all', 'unplayed', 'resumable', 'favorites'].map((f) => (
              <button key={f} className={filter === f ? 'on' : ''} onClick={() => setFilter(f)}>
                {f === 'all' ? 'All' : f === 'unplayed' ? 'Unwatched' : f === 'resumable' ? 'In progress' : 'Favorites'}
              </button>
            ))}
          </div>
          <select className="select" value={sort.id} aria-label="Sort by" onChange={(e) => {
            const s = SORTS.find((x) => x.id === e.target.value);
            setSort(s);
            setOrder(s.order);
          }}>
            {SORTS.map((s) => (
              <option key={s.id} value={s.id}>
                {s.label}
              </option>
            ))}
          </select>
          {sort.id !== 'Random' && (
            <button className="icon-btn" onClick={() => setOrder(order === 'Ascending' ? 'Descending' : 'Ascending')} title={order === 'Ascending' ? 'Lowest first' : 'Highest first'} aria-label="Reverse the order">
              <IconSort />
            </button>
          )}
          <button className={`btn btn-glass sm ${active ? 'filtering' : ''}`} aria-expanded={open} onClick={() => setOpen(!open)}>
            <IconFilter /> Filters{active ? ` · ${active}` : ''}
          </button>
        </div>
      </div>
      {open && (
        <div className="filters">
          {!choices && <div className="dim">Loading…</div>}
          {choices?.failed && <div className="dim">Could not load the genres and years.</div>}
          {choices && (
            <>
              <Chips title="Genre" options={choices.genres.map((g) => [g, g])} chosen={more.genres} onToggle={(g) => toggle('genres', g)} />
              <Chips title="Years" options={choices.decades.map((d) => [d, `${d}s`])} chosen={more.decades} onToggle={(d) => toggle('decades', d)} />
              <Chips title="Rating" options={RATINGS.map((r) => [r, r ? `${r}+` : 'Any'])} chosen={[more.rating]} onToggle={(r) => setMore((m) => ({ ...m, rating: r }))} />
            </>
          )}
          {active > 0 && (
            <button className="link" onClick={() => setMore(NO_FILTERS)}>
              Clear filters
            </button>
          )}
        </div>
      )}
      <div className={`grid ${square ? 'grid-square' : ''}`}>
        {items.map((it) => (
          <Card key={it.Id} item={it} variant={square ? 'square' : 'poster'} />
        ))}
        {total === null && !failed &&
          Array.from({ length: 18 }).map((_, i) => (
            <div key={i} className="card card-poster skeleton">
              <div className="card-media" />
            </div>
          ))}
      </div>
      {failed && <Problem onRetry={() => loadMore(true)} />}
      {total === 0 && <div className="empty">{active || filter !== 'all' ? 'Nothing matches these filters.' : 'Nothing here yet.'}</div>}
      <div ref={sentinel} style={{ height: 1 }} />
    </div>
  );
}
