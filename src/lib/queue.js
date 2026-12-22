// Titles lined up to play one after another (sent from a phone, or shared by a group).
// Without a queue, "next" is simply the next episode of the show.
let ids = [];

export const setQueue = (list) => (ids = [...list]);
export function addToQueue(list, afterId) {
  const at = afterId ? ids.indexOf(afterId) + 1 : 0;
  if (at) ids.splice(at, 0, ...list);
  else ids.push(...list);
}
export const queued = (id, step) => {
  const i = ids.indexOf(id);
  return i < 0 ? null : ids[i + step] || null;
};
