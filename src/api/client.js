// Thin Jellyfin REST client (targets Jellyfin 10.9+ routes).
export const CLIENT = { name: 'Manubrium', version: __APP_VERSION__ };

// ---------- accounts ----------
// Several accounts can be signed in at once (same or different servers). Each has its own
// Jellyfin DeviceId, so the server treats them as separate devices and signing one in never
// revokes another's session.
const LEGACY_AUTH_KEY = 'manubrium.auth';
const ACCOUNTS_KEY = 'manubrium.accounts';
const ACTIVE_KEY = 'manubrium.active';
const DEVICE_KEY = 'manubrium.deviceId';

const newDeviceId = () => crypto.randomUUID().replace(/-/g, '');
function baseDeviceId() {
  let id = localStorage.getItem(DEVICE_KEY);
  if (!id) {
    id = newDeviceId();
    localStorage.setItem(DEVICE_KEY, id);
  }
  return id;
}
const keyOf = (a) => a.server + '|' + a.userId;

export function deviceName() {
  return window.manubrium?.isElectron ? 'Manubrium Desktop' : 'Manubrium Web';
}

let accounts = [];
try {
  accounts = JSON.parse(localStorage.getItem(ACCOUNTS_KEY) || '[]');
  const legacy = JSON.parse(localStorage.getItem(LEGACY_AUTH_KEY) || 'null');
  if (legacy && !accounts.length) accounts = [{ ...legacy, deviceId: baseDeviceId(), key: keyOf(legacy) }];
} catch {
  accounts = [];
}
// On Windows the tokens live encrypted in the desktop app (electron/vault.cjs), not in localStorage.
let sealed = window.manubrium?.tokens?.() || {}; // account key -> token known to be stored there
accounts = accounts.map((a) => (a.token ? a : { ...a, token: sealed[a.key] })).filter((a) => a.token);
let auth = accounts.find((a) => a.key === localStorage.getItem(ACTIVE_KEY)) || accounts[0] || null;

const listeners = new Set();
const writeAccounts = () =>
  localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts.map((a) => (sealed[a.key] === a.token ? { ...a, token: undefined } : a))));
let sealing = Promise.resolve();
function seal() {
  const tokens = Object.fromEntries(accounts.map((a) => [a.key, a.token]));
  if (!window.manubrium?.saveTokens || JSON.stringify(tokens) === JSON.stringify(sealed)) return;
  sealing = sealing.then(async () => {
    // plain copies are dropped only after the encrypted ones are safely stored
    if (!(await window.manubrium.saveTokens(tokens).catch(() => false))) return;
    sealed = tokens;
    writeAccounts();
  });
}
function persist() {
  writeAccounts();
  seal();
  if (auth) localStorage.setItem(ACTIVE_KEY, auth.key);
  else localStorage.removeItem(ACTIVE_KEY);
  localStorage.removeItem(LEGACY_AUTH_KEY);
}
const emit = () => listeners.forEach((l) => l(auth));
persist();

export const getAuth = () => auth;
export const getAccounts = () => accounts;
export function onAuthChange(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}
/** Adds (or refreshes) an account and makes it the active one. */
export function setAuth(next) {
  if (!next) auth = null;
  else {
    next = { ...next, key: keyOf(next) };
    const i = accounts.findIndex((a) => a.key === next.key);
    accounts = i >= 0 ? accounts.map((a, j) => (j === i ? { ...a, ...next } : a)) : [...accounts, next];
    auth = accounts.find((a) => a.key === next.key);
  }
  persist();
  emit();
}
export function switchAccount(key) {
  const a = accounts.find((x) => x.key === key);
  if (!a || a.key === auth?.key) return;
  auth = a;
  persist();
  emit();
}
/** Updates fields of the active account without switching (e.g. a new avatar tag). */
export function updateActive(patch) {
  if (!auth) return;
  accounts = accounts.map((a) => (a.key === auth.key ? { ...a, ...patch } : a));
  auth = accounts.find((a) => a.key === auth.key);
  persist();
  emit();
}
function dropAccount(key) {
  accounts = accounts.filter((a) => a.key !== key);
  if (auth?.key === key) auth = accounts[0] || null;
  persist();
  emit();
}
/** Signs one account out on its server (revoking its token) and forgets it here. */
export async function removeAccount(key) {
  const a = accounts.find((x) => x.key === key);
  if (a) await request('/Sessions/Logout', { method: 'POST', server: a.server, token: a.token, device: a.deviceId }).catch(() => {});
  dropAccount(key);
}
/** Signs every account out (used by Uninstall). */
export async function signOutAll() {
  await Promise.all(accounts.map((a) => request('/Sessions/Logout', { method: 'POST', server: a.server, token: a.token, device: a.deviceId }).catch(() => {})));
}

// DeviceId used while signing a new account in; it becomes that account's permanent id.
let pendingDevice = null;
export function beginLogin() {
  pendingDevice = accounts.length ? newDeviceId() : baseDeviceId();
}
export const deviceId = () => auth?.deviceId || baseDeviceId();

export function normalizeServer(input) {
  let url = input.trim();
  // default to HTTPS so a typed address never sends a password unencrypted
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  return url.replace(/\/+$/, '');
}

export function authHeader(token = auth?.token, device = deviceId()) {
  const parts = [
    `Client="${CLIENT.name}"`,
    `Device="${deviceName()}"`,
    `DeviceId="${device}"`,
    `Version="${CLIENT.version}"`,
  ];
  if (token) parts.push(`Token="${token}"`);
  return 'MediaBrowser ' + parts.join(', ');
}

export function buildUrl(path, query, server = auth?.server) {
  const url = new URL(server + path);
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null || v === '') continue;
      url.searchParams.set(k, Array.isArray(v) ? v.join(',') : String(v));
    }
  }
  return url.toString();
}

export async function request(path, { method = 'GET', query, body, server, token, signal, device } = {}) {
  const from = auth?.key; // the account this request belongs to, even if the user switches meanwhile
  const srv = server ?? auth?.server;
  // null, not undefined: undefined would make authHeader fall back to the active account's token,
  // and a server you are only signing in to must never see that
  const tok = token ?? (server ? null : auth?.token);
  // requests to a specific server without a token are sign-in steps: use the new account's device id
  const dev = device || (server && !token ? pendingDevice || deviceId() : deviceId());
  const res = await fetch(buildUrl(path, query, srv), {
    method,
    signal,
    headers: {
      Authorization: authHeader(tok, dev),
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (res.status === 401 && from && !server) {
    console.warn('[manubrium] 401 from', path, '- signing this account out');
    // this account's session was revoked: forget only this one, keep the others
    dropAccount(from);
    throw new Error('Session expired — please sign in again.');
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw Object.assign(new Error(text && text.length < 200 ? text : `${res.status} ${res.statusText}`), { status: res.status });
  }
  const text = await res.text();
  return text ? JSON.parse(text) : null;
}

const uid = () => auth?.userId;

export const ITEM_FIELDS = [
  'PrimaryImageAspectRatio',
  'Overview',
  'Genres',
  'ProductionYear',
  'OfficialRating',
  'CommunityRating',
  'CriticRating',
  'RunTimeTicks',
  'ChildCount',
  'MediaSourceCount',
  'Taglines',
];

// ---------- auth ----------
export const getPublicInfo = (server) => request('/System/Info/Public', { server });
export const getPublicUsers = (server) => request('/Users/Public', { server });

export async function login(server, username, password) {
  await finishLogin(server, await request('/Users/AuthenticateByName', { method: 'POST', server, body: { Username: username, Pw: password } }));
}

// Quick Connect: the server gives a code, you approve it on a device that is already signed in.
export const quickConnectEnabled = (server) => request('/QuickConnect/Enabled', { server }).then((r) => r === true).catch(() => false);
export const quickConnectStart = (server) => request('/QuickConnect/Initiate', { method: 'POST', server });
export const quickConnectApproved = (server, secret, signal) =>
  request('/QuickConnect/Connect', { server, query: { secret }, signal }).then((r) => !!r?.Authenticated);
export async function quickConnectLogin(server, secret) {
  await finishLogin(server, await request('/Users/AuthenticateWithQuickConnect', { method: 'POST', server, body: { Secret: secret } }));
}

async function finishLogin(server, res) {
  const info = await getPublicInfo(server).catch(() => ({}));
  setAuth({
    server,
    serverName: info.ServerName || server,
    token: res.AccessToken,
    userId: res.User.Id,
    userName: res.User.Name,
    userImageTag: res.User.PrimaryImageTag || null,
    deviceId: pendingDevice || baseDeviceId(),
  });
  pendingDevice = null;
}

/** Signs the current account out; the app switches to another signed-in account if there is one. */
export async function logout() {
  if (auth) await removeAccount(auth.key);
}

// ---------- browsing ----------
export const getViews = () => request('/UserViews', { query: { userId: uid() } });

export const getResume = (limit = 16) =>
  request('/UserItems/Resume', {
    query: { userId: uid(), limit, mediaTypes: 'Video', fields: ITEM_FIELDS, enableImageTypes: 'Primary,Backdrop,Thumb,Logo' },
  });

export const getNextUp = (limit = 16) =>
  request('/Shows/NextUp', {
    query: { userId: uid(), limit, fields: ITEM_FIELDS, enableResumable: false, enableRewatching: false },
  });

export const getLatest = (parentId, limit = 20) =>
  request('/Items/Latest', { query: { userId: uid(), parentId, limit, fields: ITEM_FIELDS } });

export const getItems = (query) =>
  request('/Items', { query: { userId: uid(), fields: ITEM_FIELDS, ...query } });

export const getItem = (id) => request(`/Items/${id}`, { query: { userId: uid() } });

export const getSimilar = (id, limit = 16) =>
  request(`/Items/${id}/Similar`, { query: { userId: uid(), limit, fields: ITEM_FIELDS } });

export const getSeasons = (seriesId) =>
  request(`/Shows/${seriesId}/Seasons`, { query: { userId: uid(), fields: ITEM_FIELDS } });

export const getEpisodes = (seriesId, seasonId) =>
  request(`/Shows/${seriesId}/Episodes`, {
    query: { userId: uid(), seasonId, fields: [...ITEM_FIELDS, 'MediaStreams'] },
  });

/** Ids of this episode and the ones after it. */
export const getEpisodesFrom = (item, limit = 50) =>
  request(`/Shows/${item.SeriesId}/Episodes`, { query: { userId: uid(), startItemId: item.Id, limit, enableImages: false, enableUserData: false } }).then((r) =>
    (r.Items || []).map((i) => i.Id),
  );

export async function getNextEpisode(item) {
  if (item.Type !== 'Episode' || !item.SeriesId) return null;
  const res = await request(`/Shows/${item.SeriesId}/Episodes`, {
    query: { userId: uid(), startItemId: item.Id, limit: 2, fields: ITEM_FIELDS },
  });
  return res.Items?.[1] || null;
}

export const search = (term, signal) =>
  request('/Items', {
    signal,
    query: {
      userId: uid(),
      searchTerm: term,
      recursive: true,
      limit: 48,
      includeItemTypes: 'Movie,Series,Episode,BoxSet',
      fields: ITEM_FIELDS,
    },
  });

export async function getMediaSegments(itemId) {
  try {
    const res = await request(`/MediaSegments/${itemId}`);
    return res?.Items || [];
  } catch {
    return [];
  }
}

// ---------- user data ----------
export const setPlayed = (id, played) =>
  request(`/UserPlayedItems/${id}`, { method: played ? 'POST' : 'DELETE', query: { userId: uid() } });

export const setFavorite = (id, fav) =>
  request(`/UserFavoriteItems/${id}`, { method: fav ? 'POST' : 'DELETE', query: { userId: uid() } });

/** Sets where a title resumes. 0 takes it out of Continue Watching without marking it watched. */
export const setResumePoint = (id, ticks) =>
  request(`/UserItems/${id}/UserData`, { method: 'POST', query: { userId: uid() }, body: { PlaybackPositionTicks: ticks } });

/** Genres and years that occur in a library. */
export const getFilterChoices = (parentId, includeItemTypes) => request('/Items/Filters', { query: { userId: uid(), parentId, includeItemTypes } });

// ---------- images ----------
const IMG_SOURCES = {
  Primary: (i) =>
    i.ImageTags?.Primary
      ? [i.Id, i.ImageTags.Primary]
      : i.SeriesPrimaryImageTag
        ? [i.SeriesId, i.SeriesPrimaryImageTag]
        : null,
  Backdrop: (i) =>
    i.BackdropImageTags?.length
      ? [i.Id, i.BackdropImageTags[0]]
      : i.ParentBackdropImageTags?.length
        ? [i.ParentBackdropItemId, i.ParentBackdropImageTags[0]]
        : null,
  Logo: (i) =>
    i.ImageTags?.Logo
      ? [i.Id, i.ImageTags.Logo]
      : i.ParentLogoImageTag
        ? [i.ParentLogoItemId, i.ParentLogoImageTag]
        : null,
  Thumb: (i) =>
    i.ImageTags?.Thumb
      ? [i.Id, i.ImageTags.Thumb]
      : i.ParentThumbImageTag
        ? [i.ParentThumbItemId, i.ParentThumbImageTag]
        : null,
};

export function imageFor(item, type = 'Primary', { width, height, quality = 90 } = {}) {
  if (!item) return null;
  const src = IMG_SOURCES[type]?.(item);
  if (!src) return null;
  const [id, tag] = src;
  const url = buildUrl(`/Items/${id}/Images/${type}`, {
    tag,
    fillWidth: width,
    fillHeight: height,
    quality,
  });
  const blurhash = item.ImageBlurHashes?.[type]?.[tag] || null;
  return { url, blurhash };
}

export function userImage(a = auth) {
  if (!a?.userImageTag) return null;
  return buildUrl(`/Users/${a.userId}/Images/Primary`, { tag: a.userImageTag, width: 96 }, a.server);
}

export function personImage(p, width = 240) {
  if (!p.PrimaryImageTag) return null;
  return {
    url: buildUrl(`/Items/${p.Id}/Images/Primary`, { tag: p.PrimaryImageTag, fillWidth: width, quality: 90 }),
    blurhash: p.ImageBlurHashes?.Primary?.[p.PrimaryImageTag] || null,
  };
}
