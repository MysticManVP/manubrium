import { useLayoutEffect, useRef, useState } from 'react';
import { entryMemory } from '../lib/router.js';

/** The scrolling area of a browsing screen. Going back to it returns to where you were. */
export function Page({ children }) {
  const ref = useRef(null);
  const [mem] = useState(entryMemory);

  useLayoutEffect(() => {
    const el = ref.current;
    const target = mem.scroll || 0;
    let watch;
    const stop = () => {
      watch?.disconnect();
      watch = null;
    };
    const restore = () => {
      el.scrollTo({ top: target, behavior: 'instant' });
      if (Math.abs(el.scrollTop - target) < 2) stop();
    };
    if (target) {
      // content may still be growing to its old height; keep trying until it fits or you take over
      watch = new ResizeObserver(restore);
      watch.observe(el.firstElementChild || el);
      restore();
    }
    const giveUp = setTimeout(stop, 3000);
    const save = () => {
      if (!watch) mem.scroll = el.scrollTop;
    };
    el.addEventListener('scroll', save, { passive: true });
    ['wheel', 'pointerdown', 'keydown'].forEach((e) => el.addEventListener(e, stop, { passive: true }));
    return () => {
      clearTimeout(giveUp);
      stop();
      el.removeEventListener('scroll', save);
    };
  }, [mem]);

  return (
    <main className="page-scroll" ref={ref}>
      {children}
    </main>
  );
}
