import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Card } from './Card.jsx';
import { entryMemory } from '../lib/router.js';
import { IconBack, IconNext } from './Icons.jsx';

/** Holds a row's place while it loads, so rows below don't jump. */
export function RowSkeleton({ variant = 'poster' }) {
  return (
    <section className="row" aria-hidden="true">
      <div className="row-head">
        <h2>&nbsp;</h2>
      </div>
      <div className={`row-scroll row-${variant}`} style={{ overflow: 'hidden' }}>
        {Array.from({ length: 10 }).map((_, i) => (
          <div key={i} className={`card card-${variant} skeleton`}>
            <div className="card-media" />
            <div className="card-text">
              <div className="card-title">&nbsp;</div>
              <div className="card-sub">&nbsp;</div>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}

export function Row({ title, items, variant = 'poster', action, children, onRemove }) {
  const ref = useRef(null);
  const [edges, setEdges] = useState({ start: true, end: false });
  const [mem] = useState(() => (entryMemory().rows ??= {})); // sideways scroll, kept for going back

  const update = () => {
    const el = ref.current;
    if (!el) return;
    const start = el.scrollLeft < 8;
    const end = el.scrollLeft + el.clientWidth >= el.scrollWidth - 8;
    setEdges((e) => (e.start === start && e.end === end ? e : { start, end }));
  };
  const has = !!children || !!items?.length;
  useLayoutEffect(() => {
    if (has && mem[title]) ref.current.scrollTo({ left: mem[title], behavior: 'instant' });
  }, [has]);
  useEffect(update, [items]);

  if (!children && (!items || !items.length)) return null;
  const scroll = (dir) => {
    const el = ref.current;
    el.scrollBy({ left: dir * el.clientWidth * 0.85, behavior: 'smooth' });
  };

  return (
    <section className="row">
      <div className="row-head">
        <h2>{title}</h2>
        {action}
      </div>
      <div className="row-wrap">
        {!edges.start && <button className="row-arrow left" onClick={() => scroll(-1)} aria-label="Scroll left"><IconBack /></button>}
        <div className={`row-scroll row-${variant}`} ref={ref} onScroll={() => {
            mem[title] = ref.current.scrollLeft;
            update();
          }}>
          {children || items.map((it) => <Card key={it.Id} item={it} variant={variant} onRemove={onRemove} />)}
        </div>
        {!edges.end && <button className="row-arrow right" onClick={() => scroll(1)} aria-label="Scroll right"><IconNext /></button>}
      </div>
    </section>
  );
}
