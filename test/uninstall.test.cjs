const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');

// uninstall.cjs asks for electron, which plain node doesn't have
const load = Module._load;
Module._load = (name, ...rest) => (name === 'electron' ? { app: {} } : load(name, ...rest));
const { q } = require('../electron/uninstall.cjs');
Module._load = load;

test('no path can end its quotes in the cleanup script', () => {
  assert.equal(q("Bob's"), "'Bob''s'");
  for (const c of ['\u2018', '\u2019', '\u201a', '\u201b']) assert.equal(q(`a${c}b`), `'a${c}${c}b'`);
});

test('uninstalling never empties the install folder', () => {
  assert.doesNotMatch(fs.readFileSync(`${__dirname}/../electron/uninstall.cjs`, 'utf8'), /Remove-Item[^\n]*installDir[^\n]*-Recurse/);
  const nsh = fs.readFileSync(`${__dirname}/../build/installer.nsh`, 'utf8');
  assert.match(nsh, /!macro customRemoveFiles/);
  assert.doesNotMatch(nsh, /RMDir \/r "?\$INSTDIR"?\s*$/m);
});
