// Complete self-uninstall.
//
// Removes, after the app has exited:
//   • the installed program (runs the NSIS uninstaller silently → files, Start-menu/desktop
//     shortcuts and the "Apps & features" entry), or the portable .exe itself
//   • all app data: %APPDATA%\Manubrium (settings, sign-in, cookies, caches, local storage)
//   • the install folder, if nothing else is in it. Files that aren't the app's (downloads) are kept.
// The renderer signs the device out of its Jellyfin servers once run() has succeeded, in the
// EXIT_MS before the app closes.

const { app } = require('electron');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');

const EXIT_MS = 4000; // the cleanup scripts wait up to 30 s for the app to exit

// ---------- macOS ----------
// Removes Manubrium.app and everything it stored under ~/Library, after the app exits.
function macInfo() {
  // .../Manubrium.app/Contents/MacOS/Manubrium -> .../Manubrium.app
  const bundle = path.resolve(process.execPath, '..', '..', '..');
  const lib = path.join(os.homedir(), 'Library');
  const id = 'app.manubrium.jellyfin'; // appId from package.json
  const data = [
    app.getPath('userData'), // ~/Library/Application Support/Manubrium
    path.join(lib, 'Caches', app.getName()),
    path.join(lib, 'Caches', id),
    path.join(lib, 'Caches', `${id}.ShipIt`),
    path.join(lib, 'Preferences', `${id}.plist`),
    path.join(lib, 'Saved Application State', `${id}.savedState`),
    path.join(lib, 'Logs', app.getName()),
    path.join(lib, 'HTTPStorages', id),
    path.join(lib, 'WebKit', id),
  ];
  return {
    supported: app.isPackaged && bundle.endsWith('.app'),
    mode: 'mac',
    bundle,
    data,
    userData: app.getPath('userData'),
  };
}

async function runMac() {
  const i = macInfo();
  if (!i.supported) throw new Error('Uninstall is only available in the packaged app.');
  // POSIX single-quoted literal; an apostrophe becomes '"'"' (close, quoted ', reopen)
  const sq = (s) => "'" + String(s).split("'").join(`'"'"'`) + "'";
  const script = path.join(os.tmpdir(), `manubrium-uninstall-${Date.now()}.sh`);
  const lines = [
    '#!/bin/sh',
    `pid=${process.pid}`,
    // wait (up to 30 s) for the app to exit
    'n=0; while kill -0 "$pid" 2>/dev/null && [ $n -lt 60 ]; do sleep 0.5; n=$((n+1)); done',
    'sleep 1',
    ...i.data.map((p) => `rm -rf ${sq(p)}`),
    `rm -rf ${sq(i.bundle)}`,
    'rm -f "$0"',
  ];
  fs.writeFileSync(script, lines.join('\n') + '\n', { mode: 0o700 });
  // On macOS a detached child survives the app quitting.
  const child = spawn('/bin/sh', [script], { detached: true, stdio: 'ignore' });
  child.unref();
  setTimeout(() => app.exit(0), EXIT_MS);
  return true;
}

function info() {
  if (process.platform === 'darwin') return macInfo();
  const installDir = path.dirname(process.execPath);
  const uninstaller = path.join(installDir, `Uninstall ${app.getName()}.exe`);
  const installed = fs.existsSync(uninstaller);
  // an installed copy can inherit this variable from another app that started it
  const portableExe = (!installed && process.env.PORTABLE_EXECUTABLE_FILE) || null;
  return {
    supported: app.isPackaged && process.platform === 'win32' && (installed || !!portableExe),
    mode: portableExe ? 'portable' : installed ? 'installed' : 'dev',
    installDir: installed ? installDir : null,
    portableExe,
    uninstaller: installed ? uninstaller : null,
    userData: app.getPath('userData'),
  };
}

const q = (s) => `'${String(s).replace(/['\u2018-\u201b]/g, '$&$&')}'`; // PowerShell single-quoted literal; it takes curly quotes for quotes too

async function run() {
  if (process.platform === 'darwin') return runMac();
  const i = info();
  if (!i.supported) throw new Error('Uninstall is only available in the installed or portable app.');

  const script = path.join(os.tmpdir(), `manubrium-uninstall-${Date.now()}.ps1`);
  const lines = [
    `$ErrorActionPreference = 'SilentlyContinue'`,
    `$appPid = ${process.pid}`,
    // wait for Manubrium (and its helper processes) to exit
    `try { Wait-Process -Id $appPid -Timeout 30 } catch {}`,
    `$deadline = (Get-Date).AddSeconds(20)`,
    `while ((Get-Process -Name ${q(path.parse(process.execPath).name)} -ErrorAction SilentlyContinue) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 300 }`,
    `Start-Sleep -Milliseconds 500`,
  ];
  if (i.uninstaller) {
    lines.push(
      `if (Test-Path ${q(i.uninstaller)}) { Start-Process -FilePath ${q(i.uninstaller)} -ArgumentList '/S' -Wait }`,
      // the NSIS uninstaller re-launches itself from %TEMP%; give it time to finish
      `$deadline = (Get-Date).AddSeconds(60)`,
      `while ((Test-Path ${q(path.join(i.installDir, path.basename(process.execPath)))}) -and (Get-Date) -lt $deadline) { Start-Sleep -Milliseconds 500 }`,
      // only when empty: the folder can hold downloads or anything else the user put there
      `try { [IO.Directory]::Delete(${q(i.installDir)}) } catch {}`,
    );
  }
  if (i.portableExe) {
    lines.push(`for ($n = 0; $n -lt 20 -and (Test-Path ${q(i.portableExe)}); $n++) { Remove-Item -LiteralPath ${q(i.portableExe)} -Force; Start-Sleep -Milliseconds 500 }`);
  }
  lines.push(
    `for ($n = 0; $n -lt 20 -and (Test-Path ${q(i.userData)}); $n++) { Remove-Item -LiteralPath ${q(i.userData)} -Recurse -Force; Start-Sleep -Milliseconds 500 }`,
    `Remove-Item -LiteralPath $PSCommandPath -Force`,
  );
  // Windows PowerShell reads a script without a BOM as ANSI, which garbles paths like C:\Users\José
  fs.writeFileSync(script, '\ufeff' + lines.join('\r\n'), 'utf8');

  // Children of the app are torn down with it (the portable launcher and Windows job
  // objects kill the whole tree), so the cleanup process is created through WMI,
  // which starts it outside our process tree. We wait for that hand-off to succeed.
  const cleanupCmd = `powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${script}"`;
  const launcher = `$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = ${q(cleanupCmd)} }; exit [int]$r.ReturnValue`;
  const code = await new Promise((resolve) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', launcher], {
      stdio: 'ignore',
      windowsHide: true,
    });
    child.on('exit', (c) => resolve(c));
    child.on('error', () => resolve(-1));
    setTimeout(() => resolve(-2), 15000);
  });
  if (code !== 0) {
    fs.rmSync(script, { force: true });
    throw new Error(`Could not start the uninstaller (code ${code}).`);
  }
  setTimeout(() => app.exit(0), EXIT_MS);
  return true;
}

module.exports = { info, run, q };
