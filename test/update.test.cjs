const { test } = require('node:test');
const assert = require('node:assert/strict');
const { newer, download } = require('../electron/update.cjs');

test('compares versions by number', () => {
  assert.ok(newer('v0.1.1', '0.1.0'));
  assert.ok(newer('0.10.0', '0.9.9'));
  assert.ok(newer('1.0', '0.99.99'));
  for (const v of ['v0.1.0', '0.0.9', '', 'nonsense']) assert.ok(!newer(v, '0.1.0'), v);
});

test('picks the right installer and never leaves the releases page', () => {
  const base = 'https://github.com/MysticManVP/manubrium/releases/';
  const asset = (name) => ({ name, browser_download_url: `${base}download/v1/${name}` });
  const release = { html_url: `${base}tag/v1`, assets: ['Manubrium-1.0.0-arm64.dmg', 'Manubrium-1.0.0-x64.dmg', 'Manubrium-Setup-1.0.0.exe'].map(asset) };
  assert.match(download(release, 'win32', 'x64'), /Setup-1\.0\.0\.exe$/);
  assert.match(download(release, 'darwin', 'arm64'), /arm64\.dmg$/);
  assert.match(download(release, 'darwin', 'x64'), /x64\.dmg$/);
  assert.equal(download({ ...release, assets: [] }, 'win32', 'x64'), `${base}tag/v1`);
  assert.equal(download({ html_url: 'https://example.com/x', assets: [] }, 'win32', 'x64'), `${base}latest`);
});
