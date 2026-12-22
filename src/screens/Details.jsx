import { useEffect, useRef, useState } from 'react';
import { getItem, getSeasons, getEpisodes, getSimilar, getItems, imageFor, personImage, setPlayed, setFavorite, getNextUp, request, getAuth } from '../api/client.js';
import { getPlaybackInfo, resolveSource, reasonLabel, playbackSettled } from '../api/playback.js';
import { Problem } from '../components/Problem.jsx';
import { Img } from '../components/Img.jsx';
import { Row } from '../components/Row.jsx';
import { Card, openItem, playItem, posterFor } from '../components/Card.jsx';
import { canDownload, download, useDownloads } from '../lib/downloads.js';
import { useWatchlist, setWatchlisted } from '../lib/watchlist.js';
import { IconBookmark, IconCheck, IconHeart, IconPlay, IconStar, IconBolt, IconDownload, IconReplay } from '../components/Icons.jsx';
import { runtime, endsAt, mediaBadges, progressOf, episodeLabel } from '../lib/format.js';
import { navigate, entryMemory } from '../lib/router.js';
import { peek, put, load, touch } from '../lib/cache.js';

function PlayMethod({ item }) {
  const [state, setState] = useState(null);
  useEffect(() => {
    if (!item.MediaSources?.length) return;
    let alive = true;
    getPlaybackInfo(item.Id)
      .then((info) => {
        if (!alive) return;
        const r = resolveSource(item.Id, info);
        setState(r);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [item.Id, !!item.MediaSources?.length]);
  if (!state) return null;
  if (state.method === 'DirectPlay')
    return (
      <span className="chip chip-good" title="Plays the original file with no server processing">
        <IconBolt /> Direct Play
      </span>
    );
  if (state.method === 'DirectStream')
    return (
      <span className="chip chip-good" title="Original streams, no re-encoding">
        <IconBolt /> Direct Stream
      </span>
    );
  if (state.audioOnly)
    return (
      <span className="chip chip-soft" title={`Video is sent untouched; audio is converted (${state.reasons.map(reasonLabel).join(', ')})`}>
        <IconBolt /> Direct video · audio converted
      </span>
    );
  return (
    <span className="chip chip-warn" title={state.reasons.map(reasonLabel).join(', ')}>
      Transcode{state.reasons[0] ? ` · ${reasonLabel(state.reasons[0])}` : ''}
    </span>
  );
}

function EpisodeList({ series, seasonId: initialSeason, watchedAt }) {
  const [mem] = useState(entryMemory);
  const [seasons, setSeasons] = useState(() => peek('seasons:' + series.Id) || []);
  const [season, setSeasonState] = useState(mem.season || initialSeason);
  const setSeason = (id) => {
    mem.season = id; // so going back lands on the same one
    setSeasonState(id);
  };
  const [episodes, setEpisodes] = useState(() => peek('episodes:' + season) || null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    playbackSettled().then(() => getSeasons(series.Id)).then((r) => {
      if (!alive) return;
      const list = r.Items || [];
      put('seasons:' + series.Id, list);
      setSeasons(list);
      if (season && list.find((s) => s.Id === season)) return; // refreshed, or already chosen
      if (!initialSeason || !list.find((s) => s.Id === initialSeason)) {
        const firstUnwatched = list.find((s) => !s.UserData?.Played && s.IndexNumber > 0) || list.find((s) => s.IndexNumber > 0) || list[0];
        setSeason(firstUnwatched?.Id);
      }
    }).catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [series.Id, attempt, watchedAt]);

  const shown = useRef(episodes ? season : null); // season the current list belongs to
  useEffect(() => {
    if (!season) return;
    let alive = true; // a slower answer for a season you've left must not replace this one
    setFailed(false);
    if (shown.current !== season) {
      const known = peek('episodes:' + season);
      setEpisodes(known || null);
      shown.current = known ? season : null;
    }
    playbackSettled()
      .then(() => getEpisodes(series.Id, season))
      .then((r) => {
        if (!alive) return;
        shown.current = season;
        put('episodes:' + season, r.Items || []);
        setEpisodes(r.Items || []);
      })
      .catch(() => alive && setFailed(true));
    return () => {
      alive = false;
    };
  }, [season, series.Id, attempt, watchedAt]);

  const have = useDownloads();
  const missing = (episodes || []).filter((e) => e.LocationType !== 'Virtual' && !have.some((d) => d.itemId === e.Id));
  const [adding, setAdding] = useState(false);
  const [problem, setProblem] = useState('');
  const downloadSeason = async () => {
    setAdding(true);
    setProblem('');
    let failed = 0;
    let why = '';
    for (const e of missing) await download(e.Id).catch((x) => (failed++, (why = x.message)));
    if (failed) setProblem(`${failed} of ${missing.length} could not be downloaded. ${why}`);
    setAdding(false);
  };

  return (
    <section className="episodes">
      {problem && <div className="error" role="alert" style={{ marginBottom: 10 }}>{problem}</div>}
      <div className="season-tabs">
        {seasons.map((s) => (
          <button key={s.Id} className={s.Id === season ? 'on' : ''} onClick={() => setSeason(s.Id)}>
            {s.Name}
            {s.UserData?.Played && <IconCheck />}
          </button>
        ))}
        {canDownload && episodes?.length > 0 && missing.length > 0 && (
          <button className="season-download" disabled={adding} onClick={downloadSeason}>
            <IconDownload /> {adding ? 'Adding…' : 'Download season'}
          </button>
        )}
      </div>
      <div className="episode-list">
        {failed && <Problem onRetry={() => { setFailed(false); setAttempt((n) => n + 1); }} />}
        {episodes === null && !failed && Array.from({ length: 4 }).map((_, i) => <div key={i} className="episode skeleton" />)}
        {episodes?.map((ep) => {
          const p = progressOf(ep);
          return (
            <div
              key={ep.Id}
              className="episode"
              role="button"
              tabIndex={0}
              aria-label={`Play ${episodeLabel(ep)}, ${ep.Name}`}
              onClick={() => playItem(ep)}
              onKeyDown={(e) => {
                if (e.target !== e.currentTarget || (e.key !== 'Enter' && e.key !== ' ')) return;
                e.preventDefault();
                playItem(ep);
              }}
            >
              <div className="episode-thumb">
                <Img src={imageFor(ep, 'Primary', { width: 480 })} fallback={<span>{episodeLabel(ep)}</span>} />
                <div className="episode-play">
                  <IconPlay />
                </div>
                {p > 0 && p < 100 && (
                  <div className="card-progress">
                    <div style={{ width: `${p}%` }} />
                  </div>
                )}
                {ep.UserData?.Played && (
                  <span className="badge-corner">
                    <IconCheck />
                  </span>
                )}
              </div>
              <div className="episode-info">
                <div className="episode-title">
                  <span className="dim">{ep.IndexNumber}.</span> {ep.Name}
                </div>
                <div className="episode-meta dim">
                  {runtime(ep.RunTimeTicks)}
                  {ep.PremiereDate && ` · ${new Date(ep.PremiereDate).toLocaleDateString()}`}
                </div>
                {ep.Overview && <p className="episode-overview">{ep.Overview}</p>}
              </div>
              <button
                className="icon-btn subtle"
                title="Details"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/item/${ep.Id}`);
                }}
              >
                ⋯
              </button>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function Details({ id, query }) {
  // Draw at once from what we have: the full page if seen before, or else the card that was clicked.
  const [card] = useState(() => peek('card:' + id));
  const [item, setItemState] = useState(() => peek('item:' + id) || card || null);
  const setItem = (next) =>
    setItemState((old) => {
      const it = typeof next === 'function' ? next(old) : next;
      if (it?.MediaSources || it?.People) put('item:' + id, it);
      return it;
    });
  const [similar, setSimilar] = useState(() => peek('similar:' + id) || []);
  const [children, setChildren] = useState(() => peek('children:' + id) || null);
  const [nextUp, setNextUpItem] = useState(() => peek('nextup:' + id) || null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [note, setNote] = useState('');
  const [watchedAt, setWatchedAt] = useState(0); // bumps when the show is marked (un)watched

  useEffect(() => {
    let alive = true;
    setError('');
    // keeps the answer for the next visit
    const show = (key, set) => (r) => {
      const value = key === 'nextup:' ? r.Items?.[0] || null : r.Items || [];
      put(key + id, value);
      if (alive) set(value);
    };
    playbackSettled()
      .then(() => load('item:' + id, () => getItem(id), 60_000))
      .then((it) => {
        if (!alive) return;
        setItemState(it);
        if (['Movie', 'Series'].includes(it.Type)) getSimilar(id).then(show('similar:', setSimilar)).catch(() => {});
        if (it.Type === 'Series')
          request('/Shows/NextUp', { query: { userId: getAuth().userId, seriesId: id, limit: 1, enableRewatching: true } })
            .then(show('nextup:', setNextUpItem))
            .catch(() => {});
        if (it.IsFolder && it.Type !== 'Series') getItems({ parentId: id, sortBy: 'SortName' }).then(show('children:', setChildren)).catch(() => {});
      })
      .catch((e) => alive && !peek('item:' + id) && setError(e.message));
    return () => {
      alive = false;
    };
  }, [id, attempt]);

  const listed = useWatchlist().includes(id);
  const copy = useDownloads().find((d) => d.itemId === id);
  if (error)
    return (
      <div className="page" style={{ paddingTop: 'var(--topbar)' }}>
        <Problem onRetry={() => setAttempt((n) => n + 1)}>Could not load this title. ({error})</Problem>
      </div>
    );
  if (!item) return <div className="page details loading"><div className="details-bg" /></div>;

  const backdrop = imageFor(item, 'Backdrop', { width: 1920 });
  const logo = imageFor(item, 'Logo', { width: 800 });
  // Episodes use the show's poster so the 2:3 frame isn't a cropped still.
  const poster =
    item.Type === 'Episode' && item.SeriesPrimaryImageTag
      ? imageFor({ Id: item.SeriesId, ImageTags: { Primary: item.SeriesPrimaryImageTag }, ImageBlurHashes: item.ImageBlurHashes }, 'Primary', { width: 500 })
      : imageFor(item, 'Primary', { width: 500 });
  const ud = item.UserData || {};
  const resumeTicks = ud.PlaybackPositionTicks || 0;
  const playable = !item.IsFolder && item.MediaType === 'Video';
  const people = (item.People || []).filter((p) => ['Actor', 'Director', 'GuestStar'].includes(p.Type)).slice(0, 24);
  const directors = (item.People || []).filter((p) => p.Type === 'Director');
  const badges = playable ? mediaBadges(item) : [];

  const toggle = async (kind) => {
    const next = kind === 'played' ? !ud.Played : !ud.IsFavorite;
    setNote('');
    let res;
    try {
      res = await (kind === 'played' ? setPlayed(item.Id, next) : setFavorite(item.Id, next));
    } catch {
      setNote('That change was not saved. Check your connection and try again.');
      return;
    }
    touch(item.Id, item.SeriesId);
    if (kind === 'played') setWatchedAt((n) => n + 1);
    setItem((it) => ({ ...it, UserData: { ...it.UserData, ...(res || {}), [kind === 'played' ? 'Played' : 'IsFavorite']: next } }));
  };

  return (
    <div className="page details">
      <div className="details-bg">
        <Img src={backdrop || poster} eager />
        <div className="details-shade" />
      </div>
      <div className="details-main">
        <div className="details-poster">
          <Img src={poster} under={card && posterFor(card, 300)?.url} eager fallback={<span>{item.Name}</span>} />
        </div>
        <div className="details-body">
          {item.Type === 'Episode' && (
            <div className="eyebrow">
              <button className="eyebrow-series" onClick={() => navigate(`/item/${item.SeriesId}?season=${item.SeasonId}`)}>
                {item.SeriesName}
              </button>
              <span className="eyebrow-ep">
                {item.ParentIndexNumber != null && <>Season {item.ParentIndexNumber}</>}
                {item.ParentIndexNumber != null && item.IndexNumber != null && <i />}
                {item.IndexNumber != null && <>Episode {item.IndexNumber}</>}
              </span>
            </div>
          )}
          {logo && item.Type !== 'Episode' ? <Img src={logo} className="details-logo" eager /> : <h1 className="details-title">{item.Name}</h1>}
          {item.Taglines?.[0] && <div className="tagline">{item.Taglines[0]}</div>}
          <div className="meta">
            {item.ProductionYear && <span>{item.ProductionYear}</span>}
            {item.OfficialRating && <span className="chip">{item.OfficialRating}</span>}
            {item.RunTimeTicks && <span>{runtime(item.RunTimeTicks)}</span>}
            {item.RunTimeTicks && playable && <span className="dim">Ends at {endsAt(item.RunTimeTicks, resumeTicks)}</span>}
            {item.CommunityRating && (
              <span className="rating">
                <IconStar /> {item.CommunityRating.toFixed(1)}
              </span>
            )}
            {item.CriticRating && <span className="dim">🍅 {item.CriticRating}%</span>}
            {item.Type === 'Series' && item.ChildCount && <span className="dim">{item.ChildCount} seasons</span>}
          </div>
          {(badges.length > 0 || playable) && (
            <div className="meta badges">
              {badges.map((b) => (
                <span key={b} className="chip chip-outline">
                  {b}
                </span>
              ))}
              {playable && <PlayMethod item={item} />}
            </div>
          )}
          <div className="actions">
            {playable && (
              <button className="btn btn-primary" onClick={() => playItem(item)}>
                <IconPlay /> {resumeTicks ? `Resume ${Math.round(progressOf(item))}%` : 'Play'}
              </button>
            )}
            {playable && resumeTicks > 0 && (
              <button className="btn btn-glass" onClick={() => playItem(item, true)}>
                <IconReplay /> From start
              </button>
            )}
            {item.Type === 'Series' && nextUp && (
              <button className="btn btn-primary" onClick={() => playItem(nextUp)}>
                <IconPlay /> {progressOf(nextUp) ? 'Resume' : 'Play'} {episodeLabel(nextUp)}
              </button>
            )}
            <button className={`btn btn-glass round ${ud.Played ? 'on' : ''}`} onClick={() => toggle('played')} title={ud.Played ? 'Mark unwatched' : 'Mark watched'}>
              <IconCheck />
            </button>
            <button className={`btn btn-glass round ${ud.IsFavorite ? 'on fav' : ''}`} onClick={() => toggle('fav')} title="Favorite">
              <IconHeart />
            </button>
            {canDownload && playable && item.CanDownload !== false && (
              <button
                className={`btn btn-glass round ${copy ? 'on' : ''}`}
                onClick={() => {
                  if (copy) return navigate('/downloads');
                  setNote('');
                  download(id).catch((e) => setNote(e.message));
                }}
                title={!copy ? 'Download' : copy.status === 'done' ? 'Downloaded' : `Downloading ${copy.size ? Math.round((copy.received / copy.size) * 100) : 0}%`}
              >
                {copy && copy.status !== 'done' ? <span className="small">{copy.size ? Math.round((copy.received / copy.size) * 100) : 0}%</span> : <IconDownload />}
              </button>
            )}
            {['Movie', 'Series'].includes(item.Type) && (
              <button
                className={`btn btn-glass round ${listed ? 'on listed' : ''}`}
                aria-pressed={listed}
                onClick={() => {
                  setNote('');
                  setWatchlisted(id, !listed).catch(() => setNote('Your watchlist was not saved. Check your connection and try again.'));
                }}
                title={listed ? 'Remove from watchlist' : 'Add to watchlist'}
              >
                <IconBookmark />
              </button>
            )}
          </div>
          {note && <div className="error" role="alert" style={{ marginTop: 12 }}>{note}</div>}
          {item.Overview && <p className="overview">{item.Overview}</p>}
          <div className="facts">
            {item.Genres?.length > 0 && (
              <div>
                <span className="dim">Genres</span> {item.Genres.join(', ')}
              </div>
            )}
            {directors.length > 0 && (
              <div>
                <span className="dim">Director</span>{' '}
                {directors.map((p, i) => (
                  <span key={p.Id}>
                    {i > 0 && ', '}
                    <button className="fact-link" onClick={() => navigate(`/person/${p.Id}`)}>{p.Name}</button>
                  </span>
                ))}
              </div>
            )}
            {item.Studios?.length > 0 && (
              <div>
                <span className="dim">Studio</span> {item.Studios.map((s) => s.Name).join(', ')}
              </div>
            )}
          </div>
        </div>
      </div>

      <div className="rows details-rows">
        {item.Type === 'Series' && <EpisodeList series={item} seasonId={query.season} watchedAt={watchedAt} />}
        {children && children.length > 0 && (
          <section className="row">
            <div className="row-head">
              <h2>Items</h2>
            </div>
            <div className="grid">
              {children.map((c) => (
                <Card key={c.Id} item={c} />
              ))}
            </div>
          </section>
        )}
        {people.length > 0 && (
          <Row title="Cast & crew">
            {people.map((p) => (
              <button key={p.Id + p.Type} className="person" onClick={() => navigate(`/person/${p.Id}`)}>
                <Img src={personImage(p)} className="person-img" fallback={<span>{p.Name[0]}</span>} />
                <div className="person-name">{p.Name}</div>
                <div className="person-role dim">{p.Role || p.Type}</div>
              </button>
            ))}
          </Row>
        )}
        <Row title="More like this" items={similar} />
      </div>
    </div>
  );
}
