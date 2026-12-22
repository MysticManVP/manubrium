// The video player on screen, if any, as something other parts of the app can steer.
let current = null;
const subs = new Set();

/**
 * control: { itemId, video, position(), play(), pause(), seek(sec), next(), previous(), exit(),
 *            pickAudio(index), pickSub(index), setSpeed(x) }. Everything acts on this computer only.
 */
export function setActivePlayer(control) {
  current = control;
  subs.forEach((s) => s(control));
  return () => {
    if (current !== control) return;
    current = null;
    subs.forEach((s) => s(null));
  };
}
export const activePlayer = () => current;
export function onActivePlayer(fn) {
  subs.add(fn);
  return () => subs.delete(fn);
}
