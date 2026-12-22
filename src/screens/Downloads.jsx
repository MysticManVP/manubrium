import { useState } from 'react';
import { chooseFolder, offlinePoster, pauseDownload, removeDownload, resumeDownload, resumeTicks, showFolder, useDownloads } from '../lib/downloads.js';
import { episodeLabel, runtime } from '../lib/format.js';
import { navigate } from '../lib/router.js';
import { Img } from '../components/Img.jsx';
import { IconClose, IconPause, IconPlay } from '../components/Icons.jsx';

const gb = (b) => (b >= 1e9 ? `${(b / 1e9).toFixed(1)} GB` : `${Math.round(b / 1e6)} MB`);
const WORDS = { queued: 'Waiting its turn', waiting: 'Waiting for you to sign in', paused: 'Paused' };

function Item({ d }) {
  const [sure, setSure] = useState(false);
  const { item } = d;
  const episode = item.Type === 'Episode';
  const part = d.size ? Math.min(1, d.received / d.size) : 0;
  const done = d.status === 'done';
  const t = resumeTicks(d);
  const play = () => navigate(`/play/${d.itemId}${t ? `?t=${t}` : ''}`);
  return (
    <div className="download">
      <Img src={offlinePoster(d)} className="download-poster" fallback={<span>{item.Name}</span>} />
      <div className="download-body">
        <div className="episode-title">{episode ? item.SeriesName : item.Name}</div>
        <div className="dim small">
          {episode ? `${episodeLabel(item)} · ${item.Name}` : item.ProductionYear}
          {item.RunTimeTicks ? ` · ${runtime(item.RunTimeTicks)}` : ''} · {gb(d.size || d.received)}
        </div>
        {!done && (
          <>
            <div className="download-bar" role="progressbar" aria-valuenow={Math.round(part * 100)} aria-valuemin={0} aria-valuemax={100}>
              <div style={{ width: `${part * 100}%` }} />
            </div>
            <div className={`small ${d.status === 'error' ? 'error' : 'dim'}`}>{d.status === 'error' ? d.error : WORDS[d.status] || `${Math.round(part * 100)}% of ${gb(d.size)}`}</div>
          </>
        )}
        {done && d.progress?.played && <div className="dim small">Watched</div>}
      </div>
      <div className="download-actions">
        {done ? (
          <button className="btn btn-primary sm" onClick={play}>
            <IconPlay /> {t ? 'Resume' : 'Play'}
          </button>
        ) : ['queued', 'downloading'].includes(d.status) ? (
          <button className="icon-btn" onClick={() => pauseDownload(d.id)} aria-label="Pause download">
            <IconPause />
          </button>
        ) : (
          <button className="btn btn-glass sm" onClick={() => resumeDownload(d.id)}>
            {d.status === 'error' ? 'Try again' : 'Resume'}
          </button>
        )}
        {sure ? (
          <button className="btn btn-danger sm" autoFocus onBlur={() => setSure(false)} onClick={() => removeDownload(d.id)}>
            Delete?
          </button>
        ) : (
          <button className="icon-btn" onClick={() => setSure(true)} aria-label={`Delete the download of ${item.Name}`} title="Delete download">
            <IconClose />
          </button>
        )}
      </div>
    </div>
  );
}

export function Downloads() {
  const list = useDownloads();
  const place = (d) => `${d.item.SeriesName || d.item.Name}|${String(d.item.ParentIndexNumber ?? 0).padStart(4, '0')}|${String(d.item.IndexNumber ?? 0).padStart(5, '0')}`;
  const active = list.filter((d) => d.status !== 'done');
  const done = list.filter((d) => d.status === 'done').sort((a, b) => place(a).localeCompare(place(b)));
  const used = list.reduce((n, d) => n + d.received, 0);
  return (
    <div className="page settings">
      <div className="library-head" style={{ padding: 0, marginBottom: 0 }}>
        <div>
          <h1>Downloads</h1>
          <span className="dim">{list.length ? `${gb(used)} on this computer` : ''}</span>
        </div>
        <div className="toolbar">
          <button className="btn btn-glass sm" onClick={() => showFolder()}>
            Open folder
          </button>
          <button className="btn btn-glass sm" onClick={() => chooseFolder()} title="New downloads go there. Finished ones stay where they are.">
            Change folder
          </button>
        </div>
      </div>
      {!list.length && <div className="empty">Nothing downloaded yet. Open a movie or episode and choose Download to watch it without a connection.</div>}
      {[['In progress', active], ['Ready to watch', done]].map(([title, items]) =>
        items.length ? (
          <section key={title} className="panel glass">
            <h2>{title}</h2>
            {items.map((d) => (
              <Item key={d.id} d={d} />
            ))}
          </section>
        ) : null,
      )}
    </div>
  );
}
