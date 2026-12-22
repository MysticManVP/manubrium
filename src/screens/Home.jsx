import { useEffect, useRef, useState } from 'react';
import { setResumePoint, getResume, getNextUp, getLatest, getItems, imageFor } from '../api/client.js';
import { playbackSettled } from '../api/playback.js';
import { useWatchlist } from '../lib/watchlist.js';
import { peek, put, load, touch } from '../lib/cache.js';
import { Row, RowSkeleton } from '../components/Row.jsx';
import { Img } from '../components/Img.jsx';
import { Problem } from '../components/Problem.jsx';
import { openItem, playItem } from '../components/Card.jsx';
import { IconInfo, IconPause, IconPlay, IconStar } from '../components/Icons.jsx';
import { useDownloads } from '../lib/downloads.js';
import { navigate } from '../lib/router.js';
import { runtime } from '../lib/format.js';

const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const backdropOf = (item) => imageFor(item, 'Backdrop', { width: 1920 });

function Hero({ items }) {
  // which slide, and whether you stopped it, survive leaving and coming back
  const [{ i, prev }, setSlide] = useState(() => ({ i: peek('hero:index') || 0, prev: null }));
  const [hovered, setHovered] = useState(false);
  const [stopped, setStopped] = useState(() => peek('hero:stopped') ?? reducedMotion.matches);
  const wanted = useRef(null);

  /** Changes slide once its picture is ready, so it never fades in half loaded. */
  const goTo = async (idx) => {
    if (idx === i) return;
    wanted.current = idx;
    const url = backdropOf(items[idx])?.url;
    if (url) {
      const pic = new Image();
      pic.src = url;
      await Promise.race([pic.decode().catch(() => {}), new Promise((r) => setTimeout(r, 4000))]);
    }
    if (wanted.current !== idx) return; // another was picked meanwhile, or we left
    put('hero:index', idx);
    setSlide((s) => ({ i: idx, prev: s.i }));
  };
  useEffect(() => () => (wanted.current = null), []);
  if (!items.length) return <div className="hero hero-empty" />;
  const item = items[i] || items[0];
  const next = (i + 1) % items.length;
  const running = !stopped && !hovered;
  const logo = imageFor(item, 'Logo', { width: 700 });

  return (
    <section className="hero" onMouseEnter={() => setHovered(true)} onMouseLeave={() => setHovered(false)}>
      {items.map((it, idx) =>
        // only the slide on show, the one fading out and the one coming up
        [i, prev, next].includes(idx) ? (
          <div key={it.Id} className={`hero-bg ${idx === i ? 'on' : ''}`}>
            <Img src={backdropOf(it)} eager />
          </div>
        ) : null,
      )}
      <div className="hero-shade" />
      <div className="hero-content" key={item.Id}>
        {logo ? <Img src={logo} className="hero-logo" eager /> : <h1 className="hero-title">{item.Name}</h1>}
        <div className="meta">
          {item.ProductionYear && <span>{item.ProductionYear}</span>}
          {item.OfficialRating && <span className="chip">{item.OfficialRating}</span>}
          {item.RunTimeTicks && item.Type === 'Movie' && <span>{runtime(item.RunTimeTicks)}</span>}
          {item.CommunityRating && (
            <span className="rating">
              <IconStar /> {item.CommunityRating.toFixed(1)}
            </span>
          )}
          {item.Genres?.slice(0, 3).map((g) => (
            <span key={g} className="dim">
              {g}
            </span>
          ))}
        </div>
        {item.Overview && <p className="hero-overview">{item.Overview}</p>}
        <div className="actions">
          <button className="btn btn-primary" onClick={() => (item.Type === 'Series' ? openItem(item) : playItem(item))}>
            <IconPlay /> Play
          </button>
          <button className="btn btn-glass" onClick={() => openItem(item)}>
            <IconInfo /> More info
          </button>
        </div>
      </div>
      <div className="hero-dots">
        {items.length > 1 && (
          <button
            className="hero-toggle"
            onClick={() => {
              put('hero:stopped', !stopped);
              setStopped(!stopped);
            }}
            aria-label={stopped ? 'Play slideshow' : 'Pause slideshow'}
          >
            {stopped ? <IconPlay /> : <IconPause />}
          </button>
        )}
        {items.map((it, idx) => (
          <button key={it.Id} className={`hero-dot ${idx === i ? 'on' : ''}`} onClick={() => goTo(idx)} aria-label={`Show ${it.Name}`} aria-current={idx === i}>
            {/* the filling bar is also the timer */}
            <span>
              {idx === i && !stopped && items.length > 1 && (
                <i style={{ animationPlayState: running ? 'running' : 'paused' }} onAnimationEnd={() => goTo(next)} />
              )}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

const hasLatest = (v) => ['movies', 'tvshows', 'homevideos', 'musicvideos'].includes(v.CollectionType);

export function Home({ views, offline, onRetry }) {
  // null = not known yet
  const [resume, setResume] = useState(() => peek('home:resume') || null);
  const [nextUp, setNextUp] = useState(() => peek('home:nextup') || null);
  const [removed, setRemoved] = useState(null); // { item, failed } last taken out of Continue watching
  const ready = useDownloads().filter((d) => d.status === 'done').length;
  const listIds = useWatchlist();
  const [listed, setListed] = useState(() => peek('home:watchlist') || []);
  const [latest, setLatest] = useState(() => peek('home:latest') || {});
  const [hero, setHero] = useState(() => peek('home:hero') || []);

  useEffect(() => {
    let alive = true;
    const fill = (key, get, set) =>
      get()
        .then((r) => {
          put(key, r.Items || []);
          if (alive) set(r.Items || []);
        })
        .catch(() => alive && set((old) => old || []));
    const progress = () =>
      playbackSettled().then(() => {
        if (!alive) return;
        fill('home:resume', getResume, setResume);
        fill('home:nextup', getNextUp, setNextUp);
      });
    progress();
    window.addEventListener('manubrium:changed', progress); // watched on another device
    // the same banner for a while, so coming back to Home feels like the same place
    load(
      'home:hero',
      () =>
        getItems({
          recursive: true,
          includeItemTypes: 'Movie,Series',
          sortBy: 'Random',
          limit: 8,
          imageTypes: 'Backdrop',
          enableImageTypes: 'Backdrop,Logo,Primary',
        }).then((r) => {
          put('hero:index', 0);
          return r.Items || [];
        }),
      30 * 60_000,
    )
      .then((items) => alive && setHero(items))
      .catch(() => {});
    return () => {
      alive = false;
      window.removeEventListener('manubrium:changed', progress);
    };
  }, []);

  useEffect(() => {
    views
      .filter(hasLatest)
      .forEach((v) =>
        getLatest(v.Id)
          .catch(() => peek('home:latest')?.[v.Id] || [])
          .then((items) => {
            put('home:latest', { ...peek('home:latest'), [v.Id]: items });
            setLatest((l) => ({ ...l, [v.Id]: items }));
          }),
      );
  }, [views]);

  // the watchlist holds ids; look up the titles, keeping its order
  const listKey = listIds.join();
  useEffect(() => {
    if (!listKey) return setListed([]);
    let alive = true;
    const order = listKey.split(',').slice(0, 60);
    getItems({ ids: order })
      .then((r) => {
        const byId = new Map((r.Items || []).map((i) => [i.Id, i]));
        const items = order.map((i) => byId.get(i)).filter(Boolean);
        put('home:watchlist', items);
        if (alive) setListed(items);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [listKey]);

  const showResume = (items) => {
    put('home:resume', items);
    setResume(items);
  };
  const remove = async (item) => {
    const before = resume;
    showResume(resume.filter((i) => i.Id !== item.Id));
    setRemoved({ item, before });
    try {
      await setResumePoint(item.Id, 0);
      touch(item.Id);
    } catch {
      showResume(before);
      setRemoved({ failed: true });
    }
  };
  const undo = async () => {
    const { item, before } = removed;
    setRemoved(null);
    showResume(before);
    try {
      await setResumePoint(item.Id, item.UserData?.PlaybackPositionTicks || 0);
      touch(item.Id);
    } catch {
      showResume(before.filter((i) => i.Id !== item.Id));
      setRemoved({ failed: true });
    }
  };
  useEffect(() => {
    if (!removed) return;
    const t = setTimeout(() => setRemoved(null), 7000);
    return () => clearTimeout(t);
  }, [removed]);

  if (offline)
    return (
      <div className="page home" style={{ paddingTop: 'var(--topbar)' }}>
        <Problem onRetry={onRetry} />
        {ready > 0 && (
          <div className="empty" style={{ paddingTop: 0 }}>
            <button className="btn btn-primary" onClick={() => navigate('/downloads')}>
              Watch your downloads ({ready})
            </button>
          </div>
        )}
      </div>
    );
  return (
    <div className="page home">
      <Hero key={hero[0]?.Id} items={hero} />
      <div className="rows">
        {resume && nextUp ? (
          <>
            <Row title="Continue watching" items={resume} variant="thumb" onRemove={remove} />
            <Row title="Next up" items={nextUp} variant="thumb" />
          </>
        ) : (
          <RowSkeleton variant="thumb" />
        )}
        <Row title="Watchlist" items={listed} />
        {views.filter(hasLatest).map((v) =>
          latest[v.Id] ? <Row key={v.Id} title={`Recently added in ${v.Name}`} items={latest[v.Id]} /> : <RowSkeleton key={v.Id} />,
        )}
      </div>
      {removed && (
        <div className="snack glass" role="status">
          {removed.failed ? (
            'That change was not saved. Check your connection.'
          ) : (
            <>
              Removed from Continue watching
              <button onClick={undo}>Undo</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
