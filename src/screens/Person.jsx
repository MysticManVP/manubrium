import { useEffect, useState } from 'react';
import { getItem, getItems, personImage } from '../api/client.js';
import { peek, put } from '../lib/cache.js';
import { Card } from '../components/Card.jsx';
import { Img } from '../components/Img.jsx';
import { Problem } from '../components/Problem.jsx';

const GROUPS = [
  ['Movies', 'Movie'],
  ['Shows', 'Series'],
];

/** Everything in your libraries with this actor, director or writer. */
export function Person({ id }) {
  const [person, setPerson] = useState(() => peek('item:' + id) || null);
  const [items, setItems] = useState(() => peek('person:' + id) || null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    let alive = true;
    setFailed(false);
    getItem(id)
      .then((p) => {
        put('item:' + id, p);
        if (alive) setPerson(p);
      })
      .catch(() => {});
    getItems({ personIds: id, recursive: true, includeItemTypes: 'Movie,Series', sortBy: 'PremiereDate,SortName', sortOrder: 'Descending' })
      .then((r) => {
        put('person:' + id, r.Items || []);
        if (alive) setItems(r.Items || []);
      })
      .catch(() => alive && !peek('person:' + id) && setFailed(true));
    return () => {
      alive = false;
    };
  }, [id, attempt]);

  const born = person?.PremiereDate && new Date(person.PremiereDate);
  const died = person?.EndDate && new Date(person.EndDate);
  const day = (d) => d.toLocaleDateString([], { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });
  return (
    <div className="page library">
      <div className="person-head">
        <Img
          src={person && personImage({ Id: id, PrimaryImageTag: person.ImageTags?.Primary, ImageBlurHashes: person.ImageBlurHashes }, 400)}
          className="person-photo"
          eager
          fallback={<span>{person?.Name?.[0]}</span>}
        />
        <div>
          <h1>{person?.Name || ' '}</h1>
          {born && (
            <div className="dim">
              Born {day(born)}
              {person.ProductionLocations?.[0] && ` in ${person.ProductionLocations[0]}`}
              {died && ` · Died ${day(died)}`}
            </div>
          )}
          {person?.Overview && <p className="overview person-bio">{person.Overview}</p>}
        </div>
      </div>
      {failed && <Problem onRetry={() => setAttempt((n) => n + 1)} />}
      {items?.length === 0 && <div className="empty">Nothing else in your libraries.</div>}
      {GROUPS.map(([title, type]) => {
        const list = (items || []).filter((i) => i.Type === type);
        return list.length ? (
          <section key={type} className="row" style={{ marginBottom: 30 }}>
            <div className="row-head">
              <h2>{title}</h2>
            </div>
            <div className="grid">
              {list.map((i) => (
                <Card key={i.Id} item={i} />
              ))}
            </div>
          </section>
        ) : null;
      })}
    </div>
  );
}
