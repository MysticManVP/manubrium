import { memo } from 'react';
import { Img } from './Img.jsx';
import { getEpisodesFrom, getItem, imageFor } from '../api/client.js';
import { navigate } from '../lib/router.js';
import { inGroup, playInGroup } from '../lib/together.js';
import { put, load } from '../lib/cache.js';
import { episodeLabel, progressOf } from '../lib/format.js';
import { IconCheck, IconClose, IconPlay } from './Icons.jsx';

let hoverTimer;
let warming = 0;
/** Fetches a title's page data once the pointer has rested on it, so opening it is immediate. */
function warm(item) {
  clearTimeout(hoverTimer);
  if (!['Movie', 'Series', 'Episode', 'BoxSet'].includes(item.Type)) return;
  hoverTimer = setTimeout(() => {
    if (warming >= 2) return;
    warming++;
    load('item:' + item.Id, () => getItem(item.Id), 60_000)
      .catch(() => {})
      .finally(() => warming--);
  }, 120);
}
const cool = () => clearTimeout(hoverTimer);

/** `card`: the poster element clicked, which then grows into the title page's poster. */
export function openItem(item, card) {
  cool();
  // enough to draw the page while its full data loads
  put('card:' + item.Id, item);
  if (item.Type === 'CollectionFolder' || item.Type === 'UserView') navigate(`/library/${item.Id}`);
  else if (item.Type === 'Season') navigate(`/item/${item.SeriesId}?season=${item.Id}`);
  else navigate(`/item/${item.Id}`, { card });
}

/** In a group, an episode brings the ones after it along, so the group can move on by itself. */
async function groupPlay(item, ticks) {
  let ids = [item.Id];
  if (item.Type === 'Episode' && item.SeriesId) ids = await getEpisodesFrom(item).then((l) => (l.length ? l : ids)).catch(() => ids);
  playInGroup(ids, 0, ticks);
}

export function playItem(item, fromStart = false) {
  const t = !fromStart && item.UserData?.PlaybackPositionTicks ? item.UserData.PlaybackPositionTicks : 0;
  if (inGroup()) return groupPlay(item, t);
  navigate(`/play/${item.Id}${t ? `?t=${t}` : ''}`);
}

/** Poster art: episodes and seasons always use their show's poster. */
export function posterFor(item, width) {
  if ((item.Type === 'Episode' || item.Type === 'Season') && item.SeriesId && item.SeriesPrimaryImageTag) {
    return imageFor({ Id: item.SeriesId, ImageTags: { Primary: item.SeriesPrimaryImageTag }, ImageBlurHashes: item.ImageBlurHashes }, 'Primary', { width });
  }
  return imageFor(item, 'Primary', { width });
}

/** variant: 'poster' (2:3) | 'thumb' (16:9) | 'square' */
export const Card = memo(function Card({ item, variant = 'poster', showTitle = true, onClick, onRemove }) {
  const isThumb = variant === 'thumb';
  const img = isThumb
    ? imageFor(item, 'Thumb', { width: 560 }) ||
      (item.Type === 'Episode' ? imageFor(item, 'Primary', { width: 560 }) : null) ||
      imageFor(item, 'Backdrop', { width: 560 })
    : posterFor(item, variant === 'square' ? 360 : 300);
  const progress = progressOf(item);
  const played = item.UserData?.Played;
  const unplayed = item.UserData?.UnplayedItemCount;

  const isChild = item.Type === 'Episode' || item.Type === 'Season';
  const title = isChild ? item.SeriesName || item.Name : item.Name;
  const sub =
    item.Type === 'Episode'
      ? `${episodeLabel(item)} · ${item.Name}`
      : item.Type === 'Season'
        ? item.Name
        : item.ProductionYear || (item.Type === 'Series' && item.Status === 'Continuing' ? 'Ongoing' : '');

  return (
    <button className={`card card-${variant}`} title={item.Name}
      onClick={onClick || ((e) => openItem(item, isThumb ? undefined : e.currentTarget.firstElementChild))}
      onPointerEnter={() => warm(item)}
      onPointerLeave={cool}
      onFocus={() => warm(item)}
      onBlur={cool}
      onKeyDown={onRemove && ((e) => e.key === 'Delete' && onRemove(item))}
    >
      <div className="card-media" data-poster={isThumb ? undefined : item.Id}>
        <Img src={img} alt={item.Name} fallback={<span className="card-fallback">{item.Name}</span>} />
        <div className="card-shine" />
        {isThumb && (
          <div className="card-play" onClick={(e) => { e.stopPropagation(); playItem(item); }}>
            <IconPlay />
          </div>
        )}
        {onRemove && (
          <div className="card-remove" title="Remove from this row (Delete)" onClick={(e) => { e.stopPropagation(); onRemove(item); }}>
            <IconClose />
          </div>
        )}
        {played && <span className="badge-corner"><IconCheck /></span>}
        {!played && unplayed > 0 && <span className="badge-corner count">{unplayed > 99 ? '99+' : unplayed}</span>}
        {progress > 0 && progress < 100 && (
          <div className="card-progress"><div style={{ width: `${progress}%` }} /></div>
        )}
      </div>
      {showTitle && (
        <div className="card-text">
          <div className="card-title">{title}</div>
          {sub && <div className="card-sub">{sub}</div>}
        </div>
      )}
    </button>
  );
});
