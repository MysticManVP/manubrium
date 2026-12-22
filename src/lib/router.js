import { useEffect, useState } from 'react';
import { flushSync } from 'react-dom';

// Each history entry gets a key, so a screen can keep things (scroll position, filters, chosen
// season) for as long as you can go back to it.
const newKey = () => crypto.randomUUID();
const memory = new Map(); // entry key -> object owned by the screen shown there
const entryKey = () => {
  if (!history.state?.k) history.replaceState({ ...history.state, k: newKey() }, '');
  return history.state.k;
};
/** The current history entry's own notes. Empty for a page you just opened, filled when you go back. */
export function entryMemory() {
  const k = entryKey();
  if (!memory.has(k)) memory.set(k, {});
  if (memory.size > 60) memory.delete(memory.keys().next().value);
  return memory.get(k);
}

function parse() {
  const hash = location.hash.replace(/^#/, '') || '/';
  const [path, qs] = hash.split('?');
  const parts = path.split('/').filter(Boolean);
  return { name: parts[0] || 'home', id: parts[1] || null, query: Object.fromEntries(new URLSearchParams(qs || '')), key: hash, entry: entryKey() };
}

const reduced = matchMedia('(prefers-reduced-motion: reduce)');
const canAnimate = () => 'startViewTransition' in document && !reduced.matches && !document.hidden;
const onScreen = (el) => {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.bottom > 0 && r.right > 0 && r.top < innerHeight && r.left < innerWidth;
};
const pagePoster = () => document.querySelector('.details-poster');

let shown = null; // the route on screen
let heading = null; // entry key we are on, or already switching to (Back fires two events)
let listener = null;

/**
 * Swaps the screen, crossfading old into new. With a poster card involved, that card grows into the
 * title page's poster (or, going back, the poster returns to the card it came from).
 */
function show(apply, card) {
  const from = shown;
  const next = () => {
    apply?.();
    shown = parse();
    listener?.(shown);
  };
  const toPlayer = from?.name === 'play' || location.hash.startsWith('#/play/');
  if (!listener || !from || toPlayer || !canAnimate()) return next();

  const named = [];
  const name = (el, value) => {
    el.style.viewTransitionName = value;
    named.push(el);
  };
  // only one element may carry the name at a time
  if (card && onScreen(card)) {
    if (pagePoster()) name(pagePoster(), 'none');
    name(card, 'poster');
  }
  let late;
  const t = document.startViewTransition(() => {
    clearTimeout(late);
    if (card) card.style.viewTransitionName = 'none';
    flushSync(next);
    if (card) return;
    const m = memory.get(shown.entry)?.morph;
    if (from.name !== 'item' || m?.id !== from.id) return;
    const back = document.querySelectorAll(`[data-poster="${CSS.escape(m.id)}"]`)[m.nth];
    if (!back || !onScreen(back)) return;
    if (pagePoster()) name(pagePoster(), 'none');
    name(back, 'poster');
  });
  // if the graphics are too busy to start the animation, change the screen without it
  late = setTimeout(() => t.skipTransition(), 400);
  t.ready.catch(() => {}); // skipped, e.g. by a quick second click; the screen still changes
  t.finished.catch(() => {}).then(() => named.forEach((el) => (el.style.viewTransitionName = '')));
}

/** `card`: the poster element that was clicked, if any. */
export function navigate(path, { replace = false, card } = {}) {
  const target = '#' + path;
  if (!replace && shown && (location.hash || '#/') === target) return;
  if (card) {
    const same = [...document.querySelectorAll(`[data-poster="${CSS.escape(card.dataset.poster)}"]`)];
    entryMemory().morph = { id: card.dataset.poster, nth: same.indexOf(card) };
  }
  const go = () => {
    if (replace) history.replaceState({ k: newKey() }, '', target);
    else history.pushState({ k: newKey() }, '', target);
    heading = entryKey();
  };
  if (path.startsWith('/play/')) {
    go();
    show();
  } else show(go, card);
}
export const back = () => history.back();

export function useRoute() {
  const [route, setRoute] = useState(() => (shown = parse()));
  useEffect(() => {
    listener = setRoute;
    heading = entryKey();
    const on = () => {
      const k = entryKey();
      if (k === heading) return;
      heading = k;
      show();
    };
    window.addEventListener('popstate', on);
    window.addEventListener('hashchange', on);
    return () => {
      listener = null;
      window.removeEventListener('popstate', on);
      window.removeEventListener('hashchange', on);
    };
  }, []);
  return route;
}
