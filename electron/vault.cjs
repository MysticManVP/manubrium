// Keeps sign-in tokens encrypted for the current Windows user (DPAPI) instead of as plain text in
// the app's storage. Not used on macOS: these builds have no Developer ID, so every update would
// make the Keychain ask for a password.
const { app, safeStorage } = require('electron');
const fs = require('fs');
const path = require('path');

const file = () => path.join(app.getPath('userData'), 'signin.bin');
let tokens = {};
let usable = false;

/** Call once, after the app is ready and before the window opens. */
async function open() {
  if (process.platform !== 'win32') return;
  try {
    usable = await safeStorage.isAsyncEncryptionAvailable();
    if (!usable || !fs.existsSync(file())) return;
    const { result, shouldReEncrypt } = await safeStorage.decryptStringAsync(fs.readFileSync(file()));
    tokens = JSON.parse(result);
    if (shouldReEncrypt) await save(tokens);
  } catch (e) {
    console.warn('[manubrium] could not read saved sign-ins:', e.message);
    tokens = {};
  }
}

/** Resolves true once the tokens are safely on disk; only then may the caller drop its own copy. */
async function save(next) {
  if (!usable) return false;
  const clean = Object.fromEntries(Object.entries(next || {}).filter(([k, v]) => typeof k === 'string' && typeof v === 'string'));
  try {
    const sealed = await safeStorage.encryptStringAsync(JSON.stringify(clean));
    fs.writeFileSync(file() + '.tmp', sealed);
    fs.renameSync(file() + '.tmp', file()); // never leaves a half-written file behind
    tokens = clean;
    return true;
  } catch (e) {
    console.warn('[manubrium] could not save sign-ins:', e.message);
    return false;
  }
}

module.exports = { open, save, get: () => tokens };
