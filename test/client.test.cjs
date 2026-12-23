const { test } = require('node:test');
const assert = require('node:assert/strict');

// Just enough of a browser for src/api/client.js.
const store = new Map();
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
globalThis.window = globalThis;
globalThis.__APP_VERSION__ = 'test'; // filled in by the build

test("adding an account never sends the current one's token to the new server", async () => {
  const c = await import('../src/api/client.js');
  const seen = [];
  globalThis.fetch = async (url, { headers }) => {
    seen.push({ url: String(url), auth: headers.Authorization });
    return new Response(JSON.stringify({ AccessToken: 'NEW', User: { Id: 'u2', Name: 'B' }, Secret: 's', Authenticated: true, ServerName: 'S' }));
  };
  c.setAuth({ server: 'https://mine.example', userId: 'u1', token: 'MINE', deviceId: 'd1' });
  await c.request('/Users/Me');
  assert.match(seen.pop().auth, /Token="MINE"/, 'my own server gets it');

  const other = 'https://other.example';
  await c.getPublicInfo(other);
  await c.quickConnectEnabled(other);
  await c.quickConnectStart(other);
  await c.quickConnectApproved(other, 's');
  await c.login(other, 'b', 'pw');
  assert.ok(seen.length >= 5);
  for (const s of seen) {
    assert.ok(s.url.startsWith(other), s.url);
    assert.doesNotMatch(s.auth, /MINE/, s.url);
  }
});
