const { app, BrowserWindow, ipcMain, dialog, shell, net, powerSaveBlocker } = require('electron');
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { execFile, spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { readGameId, idFromName, isDvdImage } = require('./lib/iso');

const GAME_EXT = ['.iso'];
const UNSUPPORTED_EXT = ['.bin', '.cue', '.img', '.mdf', '.nrg', '.cso', '.zip', '.rar', '.7z'];
const OPL_DIRS = ['APPS', 'ART', 'CD', 'CFG', 'CHT', 'DVD', 'LNG', 'POPS', 'THM', 'VMC'];
const FAT32_LIMIT = 4 * 1024 * 1024 * 1024 - 1;
const COVER_URL = (id) =>
  `https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/${id.replace('_', '-').replace('.', '')}.jpg`;

const UPDATE_BASE = 'https://raw.githubusercontent.com/Richard282004/appps2/main/updates';
const crypto = require('crypto');
const ofs = require('original-fs'); // fs sin interceptar .asar
let pendingUpdate = null; // versión descargada lista para usar
const APP_VERSION = require('./package.json').version;

let win;
let cancelRequested = false;

const settingsFile = () => path.join(app.getPath('userData'), 'settings.json');
const cacheFile = () => path.join(app.getPath('userData'), 'idcache.json');

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2));
}

const defaultSettings = { libraryDir: 'D:\\Juegos Ps2', oplRoot: 'F:\\', oplManagerExe: '', downloadCovers: true, autoUpdate: true };

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    backgroundColor: '#111317',
    autoHideMenuBar: true,
    title: 'OPL Transfer',
    icon: path.join(__dirname, 'renderer', 'img', 'icon.png'),
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true },
  });
  win.loadFile(path.join(__dirname, 'renderer', 'index.html'));
}

// ---------- registro de eventos ----------
const logFile = () => path.join(app.getPath('userData'), 'logs', 'app.log');
function log(level, ...args) {
  try {
    const f = logFile();
    fs.mkdirSync(path.dirname(f), { recursive: true });
    if (fs.existsSync(f) && fs.statSync(f).size > 2 * 1024 * 1024) fs.renameSync(f, f + '.old');
    fs.appendFileSync(f, `[${new Date().toISOString()}] ${level} ${args.map((a) => (a instanceof Error ? a.stack : typeof a === 'string' ? a : JSON.stringify(a))).join(' ')}\n`);
  } catch {}
}
process.on('uncaughtException', (e) => log('ERROR', 'uncaught', e));
process.on('unhandledRejection', (e) => log('ERROR', 'unhandled', e));

// una sola ventana abierta a la vez
if (!app.requestSingleInstanceLock()) app.quit();
app.on('second-instance', () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });

let transferring = false;
app.whenReady().then(() => {
  log('INFO', `inicio v${APP_VERSION}${global.__appRoot !== global.__bundledRoot ? ' (actualización)' : ''}`);
  if (global.__updateLoadError) log('ERROR', 'la actualización no cargó, se usó la versión incluida', global.__updateLoadError);
  createWindow();
  win.on('close', (e) => {
    if (!transferring) return;
    const r = dialog.showMessageBoxSync(win, {
      type: 'warning', buttons: ['Seguir copiando', 'Cerrar igual'], defaultId: 0, cancelId: 0,
      message: 'Hay una copia en curso', detail: 'Si cierras ahora, el juego que se está copiando queda incompleto y se borra.',
    });
    if (r === 0) e.preventDefault(); else cancelRequested = true;
  });
});
app.on('window-all-closed', () => app.quit());

const send = (channel, data) => win && !win.isDestroyed() && win.webContents.send(channel, data);

// ---------- utilidades ----------
function cleanName(name) {
  return name
    .replace(/\.(iso|bin|cue|img|mdf|nrg|cso)$/i, '')
    .replace(/^S[CL][A-Z]{2}[_-]\d{3}\.?\d{2}\.?/i, '')
    .replace(/[\\/:*?"<>|]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function oplFileName(id, name) {
  const short = cleanName(name).replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').trim();
  const base = (short || cleanName(name)).slice(0, 32).trim() || id;
  return `${id}.${base}.iso`;
}

function driveLetter(p) {
  const m = path.parse(path.resolve(p)).root.match(/^([A-Za-z]):/);
  return m ? m[1].toUpperCase() : null;
}

function getFileSystem(root) {
  return new Promise((resolve) => {
    const letter = driveLetter(root);
    if (!letter || process.platform !== 'win32') return resolve(null);
    execFile('powershell.exe', ['-NoProfile', '-Command', `(Get-Volume -DriveLetter ${letter}).FileSystemType`],
      { windowsHide: true, timeout: 8000 }, (err, out) => resolve(err ? null : (out || '').trim() || null));
  });
}

async function freeSpace(root) {
  try {
    const s = await fsp.statfs(root);
    return { free: s.bavail * s.bsize, total: s.blocks * s.bsize };
  } catch { return { free: null, total: null }; }
}

// ---------- IPC ----------
ipcMain.handle('settings:get', () => ({ ...defaultSettings, ...readJson(settingsFile(), {}) }));
ipcMain.handle('settings:set', (_e, s) => { writeJson(settingsFile(), s); return true; });

ipcMain.handle('dialog:folder', async (_e, current) => {
  const r = await dialog.showOpenDialog(win, { properties: ['openDirectory'], defaultPath: current || undefined });
  return r.canceled ? null : r.filePaths[0];
});
ipcMain.handle('dialog:exe', async () => {
  const r = await dialog.showOpenDialog(win, { properties: ['openFile'], filters: [{ name: 'Programa', extensions: ['exe'] }] });
  return r.canceled ? null : r.filePaths[0];
});

ipcMain.handle('shell:open', (_e, p) => shell.openPath(p));

ipcMain.handle('library:scan', async (_e, libraryDir) => {
  if (!libraryDir || !fs.existsSync(libraryDir)) return { error: `No encuentro la carpeta: ${libraryDir}` };
  const cache = readJson(cacheFile(), {});
  const items = [];

  async function walk(dir, depth, folderName) {
    let entries;
    try { entries = await fsp.readdir(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const full = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (depth < 2) await walk(full, depth + 1, folderName || e.name);
        continue;
      }
      const ext = path.extname(e.name).toLowerCase();
      if (!GAME_EXT.includes(ext) && !UNSUPPORTED_EXT.includes(ext)) continue;
      if (ext === '.bin' && entries.some((x) => x.name.toLowerCase().endsWith('.cue'))) continue; // el .cue ya lo representa
      const st = await fsp.stat(full);
      const display = folderName && depth > 0 ? `${folderName}` : cleanName(e.name);
      const item = { path: full, file: e.name, name: display, size: st.size, ext, supported: GAME_EXT.includes(ext), folder: folderName || null };
      if (item.supported) {
        const key = `${full}|${st.size}|${st.mtimeMs}`;
        if (cache[key]) {
          Object.assign(item, cache[key]);
        } else {
          const id = readGameId(full) || idFromName(e.name);
          const dvd = isDvdImage(full, st.size);
          cache[key] = { id, dvd };
          Object.assign(item, { id, dvd });
        }
      }
      items.push(item);
    }
  }

  await walk(libraryDir, 0, null);
  writeJson(cacheFile(), cache);
  items.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  return { items };
});

ipcMain.handle('usb:info', async (_e, oplRoot) => {
  if (!oplRoot || !fs.existsSync(oplRoot)) return { error: `No encuentro el pendrive en ${oplRoot}` };
  try { await prepareUsb(oplRoot); } catch {} // crea APPS, ART, CD, CFG... como OPL Manager
  const games = [];
  for (const sub of ['DVD', 'CD']) {
    const dir = path.join(oplRoot, sub);
    let files = [];
    try { files = await fsp.readdir(dir); } catch {}
    for (const f of files) {
      if (!f.toLowerCase().endsWith('.iso')) continue;
      let size = 0;
      try { size = (await fsp.stat(path.join(dir, f))).size; } catch {}
      let id = idFromName(f);
      if (!id) id = readGameId(path.join(dir, f));
      const cover = id ? fs.existsSync(path.join(oplRoot, 'ART', `${id}_COV.jpg`)) || fs.existsSync(path.join(oplRoot, 'ART', `${id}_COV.png`)) : false;
      games.push({ file: f, dir: sub, id, size, cover });
    }
  }
  const fsType = await getFileSystem(oplRoot);
  const missing = OPL_DIRS.filter((d) => !fs.existsSync(path.join(oplRoot, d)));
  return { games, fsType, missing, ...(await freeSpace(oplRoot)) };
});

async function prepareUsb(oplRoot) {
  for (const d of OPL_DIRS) await fsp.mkdir(path.join(oplRoot, d), { recursive: true });
}
ipcMain.handle('usb:prepare', async (_e, oplRoot) => {
  try { await prepareUsb(oplRoot); return { ok: true }; } catch (err) { return { error: err.message }; }
});

ipcMain.handle('transfer:cancel', () => { cancelRequested = true; return true; });

async function downloadCover(id, oplRoot) {
  const artDir = path.join(oplRoot, 'ART');
  const dest = path.join(artDir, `${id}_COV.jpg`);
  if (fs.existsSync(dest)) return 'exists';
  await fsp.mkdir(artDir, { recursive: true });
  const res = await net.fetch(COVER_URL(id));
  if (!res.ok) return 'notfound';
  const buf = Buffer.from(await res.arrayBuffer());
  await fsp.writeFile(dest, buf);
  return 'ok';
}

ipcMain.handle('covers:download', async (_e, ids, oplRoot) => {
  const result = { ok: 0, exists: 0, notfound: 0, error: 0 };
  let n = 0;
  for (const id of ids) {
    n++;
    send('covers:progress', { id, n, total: ids.length });
    try { result[await downloadCover(id, oplRoot)]++; } catch { result.error++; }
  }
  return result;
});

ipcMain.handle('transfer:start', async (_e, items, oplRoot, opts = {}) => {
  cancelRequested = false;
  try { await prepareUsb(oplRoot); } catch {}
  const fsType = await getFileSystem(oplRoot);
  const isFat32 = fsType && /FAT32/i.test(fsType);
  const totalBytes = items.reduce((s, i) => s + i.size, 0);
  const { free } = await freeSpace(oplRoot);
  if (free !== null && totalBytes > free) {
    return { error: `No hay espacio suficiente: necesitas ${(totalBytes / 1e9).toFixed(2)} GB y quedan ${(free / 1e9).toFixed(2)} GB.` };
  }

  let doneBytes = 0;
  const results = [];
  transferring = true;
  const blocker = powerSaveBlocker.start('prevent-app-suspension');
  const tStart = Date.now();
  log('INFO', `transferencia: ${items.length} juegos, ${totalBytes} bytes a ${oplRoot}`);
  try {
    for (let idx = 0; idx < items.length; idx++) {
      const it = items[idx];
      if (cancelRequested) { results.push({ name: it.name, status: 'cancelado' }); continue; }
      if (!it.id) { results.push({ name: it.name, status: 'sin ID (no se pudo leer el ISO)' }); doneBytes += it.size; continue; }
      if (isFat32 && it.size > FAT32_LIMIT) { results.push({ name: it.name, status: 'pesa más de 4 GB y el pendrive es FAT32' }); doneBytes += it.size; continue; }

      const sub = it.dvd ? 'DVD' : 'CD';
      const destDir = path.join(oplRoot, sub);
      await fsp.mkdir(destDir, { recursive: true });
      const destName = oplFileName(it.id, it.name);
      const dest = path.join(destDir, destName);
      const tmp = dest + '.part';

      let copied = 0;
      const started = Date.now();
      const counter = new Transform({
        transform(chunk, _enc, cb) {
          copied += chunk.length;
          if (cancelRequested) return cb(new Error('cancelado'));
          cb(null, chunk);
        },
      });
      const timer = setInterval(() => {
        const secs = (Date.now() - started) / 1000;
        send('transfer:progress', {
          index: idx, count: items.length, name: it.name, dest: `${sub}\\${destName}`,
          copied, size: it.size, overall: (doneBytes + copied) / totalBytes, speed: secs > 0 ? copied / secs : 0,
          eta: (() => { const el = (Date.now() - tStart) / 1000; const done = doneBytes + copied; return done > 0 ? Math.round((totalBytes - done) * el / done) : null; })(),
        });
        if (win && !win.isDestroyed()) win.setProgressBar((doneBytes + copied) / totalBytes);
      }, 300);

      try {
        await pipeline(fs.createReadStream(it.path, { highWaterMark: 4 * 1024 * 1024 }), counter, fs.createWriteStream(tmp));
        const written = (await fsp.stat(tmp)).size;
        if (written !== it.size) throw new Error(`copia incompleta (${written} de ${it.size} bytes)`);
        await fsp.rename(tmp, dest);
        log('INFO', `copiado ${it.name} -> ${sub}\\${destName}`);
        let cover = null;
        if (opts.downloadCovers) {
          try { cover = await downloadCover(it.id, oplRoot); } catch { cover = 'error'; }
        }
        results.push({ name: it.name, status: 'ok', dest: `${sub}\\${destName}`, cover });
      } catch (err) {
        try { await fsp.unlink(tmp); } catch {}
        log('ERROR', `fallo copiando ${it.name}`, err);
        const msg = err.code === 'ENOSPC' ? 'se llenó el pendrive' : err.code === 'EIO' ? 'error de lectura/escritura (revisa el pendrive)' : err.message;
        results.push({ name: it.name, status: cancelRequested ? 'cancelado' : `error: ${msg}` });
      } finally {
        clearInterval(timer);
        doneBytes += it.size;
      }
    }
  } finally {
    transferring = false;
    powerSaveBlocker.stop(blocker);
    if (win && !win.isDestroyed()) { win.setProgressBar(-1); if (!win.isFocused()) win.flashFrame(true); }
  }

  // OPL regenera su lista si borramos la caché
  for (const sub of ['DVD', 'CD']) {
    try { await fsp.unlink(path.join(oplRoot, sub, 'games.bin')); } catch {}
  }
  send('transfer:progress', { overall: 1, done: true });
  return { results };
});

ipcMain.handle('usb:delete', async (_e, oplRoot, game) => {
  const file = path.join(oplRoot, game.dir, game.file);
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Cancelar', 'Borrar'], defaultId: 0, cancelId: 0,
    message: `¿Borrar ${game.file} del pendrive?`, detail: 'Se elimina el ISO del pendrive (tu copia en el PC no se toca).',
  });
  if (r.response !== 1) return false;
  await fsp.unlink(file);
  try { await fsp.unlink(path.join(oplRoot, game.dir, 'games.bin')); } catch {}
  return true;
});

ipcMain.handle('opl:launch', async (_e, exe) => {
  if (!exe || !fs.existsSync(exe)) return { error: 'Configura primero dónde está OPL Manager (.exe).' };
  spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) }).unref();
  return { ok: true };
});

// ---------- actualizaciones ----------
function newer(a, b) {
  const pa = a.split('.').map(Number), pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

async function checkUpdate() {
  const res = await net.fetch(`${UPDATE_BASE}/latest.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`No pude revisar actualizaciones (HTTP ${res.status})`);
  const info = await res.json();
  return { current: APP_VERSION, latest: info.version, notes: info.notes || '', available: newer(info.version, APP_VERSION), info };
}

const updatesDir = () => path.join(app.getPath('userData'), 'updates');

async function downloadUpdate(info) {
  const res = await net.fetch(`${UPDATE_BASE}/${info.file}?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`Descarga fallida (HTTP ${res.status})`);
  const buf = Buffer.from(await res.arrayBuffer());
  const hash = crypto.createHash('sha256').update(buf).digest('hex');
  if (!info.sha256 || hash !== info.sha256) throw new Error('El archivo descargado no pasó la verificación (sha256)');
  const dir = updatesDir();
  ofs.mkdirSync(dir, { recursive: true });
  const file = `app-${info.version}.asar`;
  ofs.writeFileSync(path.join(dir, file + '.tmp'), buf);
  ofs.renameSync(path.join(dir, file + '.tmp'), path.join(dir, file));
  ofs.writeFileSync(path.join(dir, 'current.json'), JSON.stringify({ version: info.version, file }));
  // limpiar versiones viejas
  for (const f of ofs.readdirSync(dir)) if (f.endsWith('.asar') && f !== file) try { ofs.unlinkSync(path.join(dir, f)); } catch {}
  pendingUpdate = info.version;
  log('INFO', `actualización ${info.version} descargada y verificada`);
  return true;
}

ipcMain.handle('update:check', async () => {
  try { return await checkUpdate(); } catch (err) { return { error: err.message, current: APP_VERSION }; }
});
ipcMain.handle('update:download', async () => {
  try {
    const c = await checkUpdate();
    if (!c.available) return { error: 'Ya tienes la última versión.' };
    await downloadUpdate(c.info);
    return { ok: true, version: c.latest };
  } catch (err) { return { error: err.message }; }
});
ipcMain.handle('update:install', () => {
  if (!pendingUpdate) return { error: 'No hay actualización descargada.' };
  app.relaunch();
  app.exit(0);
  return { ok: true };
});
ipcMain.handle('update:reset', () => {
  try { ofs.rmSync(updatesDir(), { recursive: true, force: true }); } catch {}
  app.relaunch();
  app.exit(0);
});
ipcMain.handle('update:status', () => ({
  version: APP_VERSION,
  fromUpdate: global.__appRoot && global.__appRoot !== global.__bundledRoot,
  loadError: global.__updateLoadError || null,
}));
ipcMain.handle('app:version', () => APP_VERSION);

ipcMain.handle('drives:list', () => new Promise((resolve) => {
  if (process.platform !== 'win32') return resolve([]);
  const cmd = "Get-Volume | Where-Object { $_.DriveLetter -and $_.DriveType -in 'Removable','Fixed' } | Select-Object DriveLetter,FileSystemLabel,FileSystemType,DriveType,Size,SizeRemaining | ConvertTo-Json -Compress";
  execFile('powershell.exe', ['-NoProfile', '-Command', cmd], { windowsHide: true, timeout: 10000 }, (err, out) => {
    if (err) { log('ERROR', 'drives:list', err); return resolve([]); }
    let v = []; try { v = JSON.parse(out || '[]'); } catch {}
    if (!Array.isArray(v)) v = [v];
    resolve(v.map((d) => {
      const root = `${d.DriveLetter}:\\`;
      return {
        root, label: d.FileSystemLabel || '', fsType: d.FileSystemType, removable: d.DriveType === 'Removable',
        size: d.Size, free: d.SizeRemaining, hasOpl: fs.existsSync(path.join(root, 'DVD')) || fs.existsSync(path.join(root, 'CD')),
      };
    }).filter((d) => d.removable || d.hasOpl));
  });
}));
ipcMain.handle('logs:open', () => shell.openPath(path.dirname(logFile())));

// ---------- formatear pendrive (diskpart) ----------
function ps(command, timeout = 15000) {
  return new Promise((resolve, reject) => {
    execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', command],
      { windowsHide: true, timeout, maxBuffer: 4 * 1024 * 1024 }, (err, out, errOut) => (err ? reject(new Error((errOut || err.message).trim())) : resolve(out)));
  });
}

async function listUsbDisks() {
  if (process.platform !== 'win32') return [];
  const cmd = `
$out = foreach ($d in Get-Disk | Where-Object { $_.BusType -eq 'USB' -and -not $_.IsBoot -and -not $_.IsSystem }) {
  $vols = @(Get-Partition -DiskNumber $d.Number -ErrorAction SilentlyContinue | Get-Volume -ErrorAction SilentlyContinue | Where-Object DriveLetter)
  [pscustomobject]@{ Number=$d.Number; Name=$d.FriendlyName; Size=$d.Size; Style="$($d.PartitionStyle)";
    Letters=@($vols | ForEach-Object { "$($_.DriveLetter):" }); Labels=@($vols | ForEach-Object { $_.FileSystemLabel }); Fs=@($vols | ForEach-Object { $_.FileSystemType }) }
}
@($out) | ConvertTo-Json -Depth 3 -Compress`;
  const raw = (await ps(cmd)).trim();
  if (!raw) return [];
  let v = JSON.parse(raw);
  if (!Array.isArray(v)) v = [v];
  return v.map((d) => ({
    number: d.Number, name: d.Name, size: d.Size, style: d.Style,
    letters: [].concat(d.Letters || []), labels: [].concat(d.Labels || []), fs: [].concat(d.Fs || []),
  }));
}

ipcMain.handle('disks:list', async () => {
  try { return { disks: await listUsbDisks() }; } catch (err) { log('ERROR', 'disks:list', err); return { error: err.message }; }
});

ipcMain.handle('disks:format', async (_e, number, expectedSize, rawLabel) => {
  if (transferring) return { error: 'Espera a que termine la copia.' };
  const label = String(rawLabel || 'PS2').replace(/[^A-Za-z0-9 _-]/g, '').trim().slice(0, 11) || 'PS2';
  try {
    // volver a comprobar que sigue siendo el mismo pendrive USB (nunca discos del sistema)
    const disk = (await listUsbDisks()).find((d) => d.number === number);
    if (!disk) return { error: 'Ese disco ya no está conectado o no es un pendrive USB.' };
    if (disk.size !== expectedSize) return { error: 'El disco cambió desde que lo elegiste. Vuelve a abrir la lista.' };

    const tmp = app.getPath('temp');
    const script = path.join(tmp, `opl-format-${Date.now()}.txt`);
    const out = path.join(tmp, `opl-format-${Date.now()}.log`);
    fs.writeFileSync(script, [
      `select disk ${number}`, 'clean', 'convert mbr', 'create partition primary',
      `format fs=exfat label="${label}" quick`, 'assign', 'exit',
    ].join('\r\n'));
    log('INFO', `formateando disco ${number} (${disk.name}, ${disk.size} bytes) como exFAT "${label}"`);

    // diskpart necesita permisos de administrador: Windows muestra el aviso UAC
    const inner = `/c diskpart /s "${script}" > "${out}" 2>&1`;
    try {
      await ps(`$p = Start-Process -FilePath cmd.exe -ArgumentList '${inner.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`, 5 * 60 * 1000);
    } catch (err) {
      if (/cancel/i.test(err.message)) return { error: 'Cancelaste el permiso de administrador. No se tocó el pendrive.' };
      // diskpart a veces devuelve código ≠ 0 aunque formatee: se valida abajo
      log('WARN', 'diskpart terminó con error', err);
    }
    let dpLog = '';
    try { dpLog = fs.readFileSync(out, 'latin1'); } catch {}
    try { fs.unlinkSync(script); fs.unlinkSync(out); } catch {}

    // comprobar el resultado
    let after = null;
    for (let i = 0; i < 10 && !after; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      after = (await listUsbDisks()).find((d) => d.number === number && d.fs.some((f) => /exFAT/i.test(f)) && d.letters.length);
    }
    if (!after) {
      log('ERROR', 'formato no verificado', dpLog);
      return { error: 'Windows no confirmó el formato. Desconecta y vuelve a conectar el pendrive y revisa el registro de errores.' };
    }
    const root = `${after.letters[0]}\\`;
    for (const d of OPL_DIRS) await fsp.mkdir(path.join(root, d), { recursive: true });
    log('INFO', `pendrive listo en ${root}`);
    return { ok: true, root, label };
  } catch (err) {
    log('ERROR', 'disks:format', err);
    return { error: err.message };
  }
});
