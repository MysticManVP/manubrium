import { useEffect, useState } from 'react';
import { getResume, getNextUp, getLatest, getItems, imageFor } from '../api/client.js';
import { Row } from '../components/Row.jsx';
import { Img } from '../components/Img.jsx';
import { Problem } from '../components/Problem.jsx';
import { openItem, playItem } from '../components/Card.jsx';
import { IconInfo, IconPlay, IconStar } from '../components/Icons.jsx';
import { runtime } from '../lib/format.js';

function Hero({ items }) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || items.length < 2) return;
    const t = setTimeout(() => setI((x) => (x + 1) % items.length), 9000);
    return () => clearTimeout(t);
  }, [i, paused, items.length]);
  if (!items.length) return <div className="hero hero-empty" />;
  const item = items[i];
  const logo = imageFor(item, 'Logo', { width: 700 });

  return (
    <section className="hero" onMouseEnter={() => setPaused(true)} onMouseLeave={() => setPaused(false)}>
      {items.map((it, idx) => (
        <div key={it.Id} className={`hero-bg ${idx === i ? 'on' : ''}`}>
          <Img src={imageFor(it, 'Backdrop', { width: 1920 })} eager={idx === i || idx === (i + 1) % items.length} />
        </div>
      ))}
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
        {items.map((it, idx) => (
          <button key={it.Id} className={idx === i ? 'on' : ''} onClick={() => setI(idx)} aria-label={`Show ${it.Name}`} />
        ))}
      </div>
    </section>
  );
}

export function Home({ views, offline, onRetry }) {
  const [resume, setResume] = useState([]);
  const [nextUp, setNextUp] = useState([]);
  const [latest, setLatest] = useState({});
  const [hero, setHero] = useState([]);

  useEffect(() => {
    getResume().then((r) => setResume(r.Items || [])).catch(() => {});
    getNextUp().then((r) => setNextUp(r.Items || [])).catch(() => {});
    getItems({
      recursive: true,
      includeItemTypes: 'Movie,Series',
      sortBy: 'Random',
      limit: 8,
      imageTypes: 'Backdrop',
      enableImageTypes: 'Backdrop,Logo,Primary',
    })
      .then((r) => setHero(r.Items || []))
      .catch(() => {});
  }, []);

  useEffect(() => {
    views
      .filter((v) => ['movies', 'tvshows', 'homevideos', 'musicvideos'].includes(v.CollectionType))
      .forEach((v) =>
        getLatest(v.Id)
          .then((items) => setLatest((l) => ({ ...l, [v.Id]: items })))
          .catch(() => {}),
      );
  }, [views]);

  if (offline)
    return (
      <div className="page home" style={{ paddingTop: 'var(--topbar)' }}>
        <Problem onRetry={onRetry} />
      </div>
    );
  return (
    <div className="page home">
      <Hero items={hero} />
      <div className="rows">
        <Row title="Continue watching" items={resume} variant="thumb" />
        <Row title="Next up" items={nextUp} variant="thumb" />
        {views.map((v) => (latest[v.Id]?.length ? <Row key={v.Id} title={`Recently added in ${v.Name}`} items={latest[v.Id]} /> : null))}
      </div>
    </div>
  );
}
