const { app, BrowserWindow, ipcMain, dialog, shell, net, powerSaveBlocker, nativeImage, clipboard, Menu } = require('electron');
const { pathToFileURL } = require('url');
// registro de los manejadores IPC, para que el control remoto (web) use exactamente la misma lógica
const ipcHandlers = {};
{
  const handle = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (name, fn) => { ipcHandlers[name] = fn; return handle(name, fn); };
}
const path = require('path');
const fs = require('fs');
const fsp = require('fs/promises');
const { execFile, spawn } = require('child_process');
const { pipeline } = require('stream/promises');
const { Transform } = require('stream');
const { readGameId, readDiscInfo, idFromName, isDvdImage } = require('./lib/iso');
const { describeDisc, prepareSingleBin, ps2BinToIso, findKit, kitGameName, kitCover, parseCue } = require('./lib/ps1');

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

const defaultSettings = { libraryDir: 'D:\\Juegos Ps2', oplRoot: 'F:\\', oplManagerExe: '', downloadCovers: true, autoUpdate: true, popsKit: '', ps1Pack: [], ps1PackDir: '', badGames: [], queue: [] };

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 640,
    minHeight: 480,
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
const cleanRoots = new Set(); // pendrives formateados "en cero": no crearles carpetas solos
let relaunching = false;
app.whenReady().then(async () => {
  // con "Abrir siempre como administrador" activo, si la app partió normal (al actualizarse, desde el menú
  // Inicio o al prender el PC) se vuelve a abrir sola como administrador, sin aviso de Windows
  try { if (await elevateIfNeeded()) return; } catch (e) { log('WARN', 'auto-administrador', e); }
  log('INFO', `inicio v${APP_VERSION}${global.__appRoot !== global.__bundledRoot ? ' (actualización)' : ''}`);
  if (global.__updateLoadError) log('ERROR', 'la actualización no cargó, se usó la versión incluida', global.__updateLoadError);
  createWindow();
  try { startRemote(); } catch (e) { log('ERROR', 'remoto: inicio', e); }
  setTimeout(() => autoSetup().catch((e) => log('WARN', 'configuración automática', e)), 3000);
  setTimeout(autoUpdateTick, 6000);
  setInterval(autoUpdateTick, 10 * 60 * 1000);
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

const remoteLive = { progress: null };
const send = (channel, data) => {
  if (channel === 'transfer:progress') remoteLive.progress = data;
  if (win && !win.isDestroyed()) win.webContents.send(channel, data);
};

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
ipcMain.handle('settings:set', (_e, s) => {
  // la config del control remoto (clave, túnel) la maneja solo su tarjeta: que un guardado normal no la pise
  const { remote: _ignored, ...rest } = s || {};
  writeJson(settingsFile(), { ...rest, remote: readJson(settingsFile(), {}).remote });
  return true;
});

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
      if (/^opltransfer-.*\.cue$/i.test(e.name)) continue; // .cue temporal de la app
      const st = await fsp.stat(full);
      const display = folderName && depth > 0 ? `${folderName}` : cleanName(e.name);
      const isDisc = ext === '.cue' || ext === '.bin';
      const item = { path: full, file: e.name, name: display, size: st.size, ext, supported: GAME_EXT.includes(ext) || isDisc, folder: folderName || null, platform: 'ps2' };
      if (item.supported) {
        const key = `v2|${full}|${st.size}|${st.mtimeMs}`;
        if (!cache[key]) {
          if (isDisc) {
            const d = describeDisc(full);
            cache[key] = d.error
              ? { id: null, platform: null, discError: d.error }
              : { id: d.id, platform: d.platform === 'ps1' ? 'ps1' : d.platform === 'ps2' ? 'ps2cd' : null, discSize: d.size, dvd: false };
          } else {
            const info = readDiscInfo(full);
            const id = (info && info.id) || idFromName(e.name);
            cache[key] = { id, platform: info && info.platform === 'ps1' ? 'ps1iso' : 'ps2', dvd: isDvdImage(full, st.size) };
          }
        }
        const c = cache[key];
        Object.assign(item, { id: c.id, dvd: c.dvd, platform: c.platform || 'ps2' });
        if (c.discSize) item.size = c.discSize;
        if (isDisc && !c.platform) { item.supported = false; item.problem = c.discError || 'BIN sin datos de juego'; }
        if (c.platform === 'ps1iso') { item.supported = false; item.problem = 'PS1 en ISO: necesita BIN/CUE'; }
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
  // crea APPS, ART, CD, CFG... como OPL Manager (salvo que se haya formateado en cero a propósito)
  if (!cleanRoots.has(String(oplRoot).toUpperCase())) { try { await prepareUsb(oplRoot); } catch {} }
  const games = [];
  for (const sub of ['DVD', 'CD']) {
    const dir = path.join(oplRoot, sub);
    let files = [];
    try { files = await fsp.readdir(dir); } catch {}
    // restos de copias cortadas (nunca mientras se está copiando: ese .part es el juego en curso)
    for (const f of transferring ? [] : files.filter((x) => x.endsWith('.part'))) {
      try { await fsp.unlink(path.join(dir, f)); log('INFO', `borrado resto de copia cortada: ${sub}\\${f}`); } catch {}
    }
    for (const f of files) {
      if (!f.toLowerCase().endsWith('.iso')) continue;
      let size = 0;
      try { size = (await fsp.stat(path.join(dir, f))).size; } catch {}
      let id = idFromName(f);
      if (!id) id = readGameId(path.join(dir, f));
      const cover = id ? fs.existsSync(path.join(oplRoot, 'ART', `${id}_COV.jpg`)) || fs.existsSync(path.join(oplRoot, 'ART', `${id}_COV.png`)) : false;
      games.push({ file: f, dir: sub, id, size, cover, platform: 'ps2' });
    }
  }
  // PS1 (POPStarter): POPS/<ID>.<nombre>.VCD
  try {
    const pops = path.join(oplRoot, 'POPS');
    const files = await fsp.readdir(pops);
    for (const f of transferring ? [] : files.filter((x) => /\.VCD\.part$/i.test(x))) { try { await fsp.unlink(path.join(pops, f)); } catch {} }
    for (const f of files) {
      if (!/\.VCD$/i.test(f)) continue;
      const base = f.slice(0, -4);
      const id = idFromName(f);
      let size = 0;
      try { size = (await fsp.stat(path.join(pops, f))).size; } catch {}
      const cover = fs.existsSync(path.join(oplRoot, 'ART', `XX.${base}.ELF_COV.jpg`)) || fs.existsSync(path.join(oplRoot, 'ART', `XX.${base}.ELF_COV.png`));
      games.push({ file: f, dir: 'POPS', id, size, cover, platform: 'ps1' });
    }
  } catch {}
  shrinkUsbCovers(oplRoot);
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

// Carátula en el tamaño que usa OPL (140x200, JPG): las grandes (512x736) se comen la RAM de la PS2
const OPL_COVER_W = 140, OPL_COVER_H = 200;
function oplCoverJpeg(src) {
  const img = Buffer.isBuffer(src) ? nativeImage.createFromBuffer(src) : nativeImage.createFromPath(src);
  if (img.isEmpty()) return Buffer.isBuffer(src) ? src : fs.readFileSync(src);
  return img.resize({ width: OPL_COVER_W, height: OPL_COVER_H, quality: 'best' }).toJPEG(90);
}

// clave de carátula para un archivo puntual (mods y ports que comparten el ID del juego original)
function fileCoverKey(p) {
  let h = 5381;
  for (const ch of String(p).toLowerCase()) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return `f_${h.toString(16)}`;
}

async function downloadCover(id, oplRoot, filePath) {
  const artDir = path.join(oplRoot, 'ART');
  const dest = path.join(artDir, `${id}_COV.jpg`);
  const own = filePath && customCoverPath(fileCoverKey(filePath));
  const custom = own && fs.existsSync(own) ? own : customCoverPath(id);
  if (fs.existsSync(custom)) {
    // la carátula que puso el usuario manda, aunque ya haya otra en el pendrive
    await fsp.mkdir(artDir, { recursive: true });
    await fsp.writeFile(dest, oplCoverJpeg(custom));
    return 'ok';
  }
  if (fs.existsSync(dest)) return 'exists';
  await fsp.mkdir(artDir, { recursive: true });
  const res = await net.fetch(COVER_URL(id));
  if (!res.ok) return 'notfound';
  const buf = Buffer.from(await res.arrayBuffer());
  await fsp.writeFile(dest, oplCoverJpeg(buf));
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
  if (transferring) return { error: 'Ya hay una copia en curso (puede ser una lanzada desde el celular). Espera a que termine.' };
  cleanRoots.delete(String(oplRoot).toUpperCase()); // al pasar juegos sí se crean las carpetas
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

      const plat = it.platform || 'ps2';
      const isPs1 = plat === 'ps1';
      const sub = isPs1 ? 'POPS' : it.dvd ? 'DVD' : 'CD';
      const destDir = path.join(oplRoot, sub);
      await fsp.mkdir(destDir, { recursive: true });
      const ps1Base = isPs1 ? ps1BaseName(it.id, it.name) : null;
      const destName = isPs1 ? `${ps1Base}.VCD` : oplFileName(it.id, it.name);
      const dest = path.join(destDir, destName);
      const tmp = dest + '.part';
      let ps1Cleanup = null;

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
        let cover = null;
        if (isPs1) {
          // ---- PS1: BIN/CUE → VCD con cue2pops + lanzador de POPStarter ----
          const kit = findKit(readSettings().popsKit);
          if (!kit.ok) throw new Error('falta configurar el kit de POPStarter (⚙ Configuración)');
          await ensurePopsBase(oplRoot, kit);
          const disc = describeDisc(it.path);
          if (disc.error) throw new Error(disc.error);
          const prep = await prepareSingleBin(disc, path.join(app.getPath('temp'), `opl-ps1-${Date.now()}`), (f) => { copied = Math.round(f * it.size * 0.3); });
          ps1Cleanup = async () => {
            try { await fsp.unlink(prep.cuePath); } catch {}
            if (prep.merged) { try { await fsp.rm(path.dirname(prep.binPath), { recursive: true, force: true }); } catch {} }
          };
          const base = prep.merged ? it.size * 0.3 : 0;
          const expected = fs.statSync(prep.binPath).size + 0x100000;
          await runCue2pops(kit.cue2pops, prep.cuePath, tmp, (bytes) => { copied = Math.round(base + Math.min(1, bytes / expected) * (it.size - base)); });
          const written = (await fsp.stat(tmp)).size;
          if (written < expected - 0x100000) throw new Error(`conversión incompleta (${written} bytes)`);
          await fsp.rename(tmp, dest);
          await fsp.copyFile(kit.elf, path.join(destDir, `XX.${ps1Base}.ELF`));
          await addConfApp(oplRoot, ps1Title(it, kit), `mass:/POPS/XX.${ps1Base}.ELF`);
          cover = await ps1Cover(it.id, ps1Base, oplRoot, kit);
          log('INFO', `PS1 ${it.name} -> POPS\\${destName}`);
        } else if (plat === 'ps2cd') {
          // ---- PS2 en BIN/CUE: se pasa a ISO de 2048 bytes por sector ----
          const disc = describeDisc(it.path);
          if (disc.error) throw new Error(disc.error);
          await ps2BinToIso(disc, tmp, (f) => { copied = Math.round(f * it.size); }, () => cancelRequested);
          await fsp.rename(tmp, dest);
          log('INFO', `PS2 (bin) ${it.name} -> ${sub}\\${destName}`);
        } else {
          await pipeline(fs.createReadStream(it.path, { highWaterMark: 4 * 1024 * 1024 }), counter, fs.createWriteStream(tmp));
          const written = (await fsp.stat(tmp)).size;
          if (written !== it.size) throw new Error(`copia incompleta (${written} de ${it.size} bytes)`);
          await fsp.rename(tmp, dest);
          log('INFO', `copiado ${it.name} -> ${sub}\\${destName}`);
        }
        if (!isPs1 && opts.downloadCovers) {
          try { cover = await downloadCover(it.id, oplRoot, it.path); } catch { cover = 'error'; }
        }
        results.push({ name: it.name, status: 'ok', dest: `${sub}\\${destName}`, cover, platform: plat });
        if (!isPs1) { try { recordRequests([{ id: it.id, name: it.name }]); } catch (e) { log('ERROR', 'stats', e); } }
      } catch (err) {
        try { await fsp.unlink(tmp); } catch {}
        log('ERROR', `fallo copiando ${it.name}`, err);
        const msg = err.code === 'ENOSPC' ? 'se llenó el pendrive' : err.code === 'EIO' ? 'error de lectura/escritura (revisa el pendrive)' : err.message;
        results.push({ name: it.name, status: cancelRequested ? 'cancelado' : `error: ${msg}` });
      } finally {
        clearInterval(timer);
        if (ps1Cleanup) await ps1Cleanup();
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
  // aviso al celular: terminó la copia
  try {
    const ok = results.filter((r) => r.status === 'ok').length;
    const bad = results.filter((r) => r.status !== 'ok');
    const who = remoteJob.running && remoteJob.client ? ` · ${remoteJob.client}` : '';
    if (!bad.length) notifyPhone('✓ Juegos listos', `${ok} de ${results.length} copiados en ${oplRoot}${who}. Ya puedes sacar el pendrive.`, 'copia');
    else notifyPhone(`⚠ Copia terminada: ${ok} de ${results.length}`, `No se copió: ${bad.slice(0, 3).map((r) => cleanName(r.name)).join(', ')}${bad.length > 3 ? '…' : ''}${who}`, 'copia');
  } catch (err) { log('WARN', 'aviso fin de copia', err); }
  return { results };
});

ipcMain.handle('usb:delete', async (_e, oplRoot, game) => {
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Cancelar', 'Borrar'], defaultId: 0, cancelId: 0,
    message: `¿Borrar ${game.file} del pendrive?`, detail: 'Se elimina del pendrive con su carátula y configuración (tu copia en el PC no se toca).',
  });
  if (r.response !== 1) return false;
  await deleteUsbGame(oplRoot, game);
  return true;
});

// borrar un juego del pendrive sin dejar rastros: archivo, restos de copia, y su carátula / configuración / trucos
// de OPL. Esos últimos van por ID: si otro juego del pendrive usa el mismo ID (un mod del mismo juego), se dejan.
async function deleteUsbGame(oplRoot, game) {
  const dir = path.join(oplRoot, game.dir);
  await fsp.unlink(path.join(dir, game.file)).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  try { await fsp.unlink(path.join(dir, game.file + '.part')); } catch {}
  try { await fsp.unlink(path.join(dir, 'games.bin')); } catch {}
  if (game.dir === 'POPS') {
    // PS1: también su lanzador, su entrada en OPL, carátula y carpeta de partidas guardadas
    const base = game.file.replace(/\.VCD$/i, '');
    for (const f of [path.join(oplRoot, 'POPS', `XX.${base}.ELF`), path.join(oplRoot, 'ART', `XX.${base}.ELF_COV.jpg`), path.join(oplRoot, 'ART', `XX.${base}.ELF_COV.png`)]) {
      try { await fsp.unlink(f); } catch {}
    }
    try { await fsp.rm(path.join(oplRoot, 'POPS', base), { recursive: true, force: true }); } catch {}
    await removeConfApp(oplRoot, `mass:/POPS/XX.${base}.ELF`);
    log('INFO', `borrado del pendrive: POPS\\${game.file}`);
    return;
  }
  const id = game.id || (game.file.match(/^(S[A-Z]{3}_\d{3}\.\d{2})\./i) || [])[1];
  if (!id) return;
  const stillUsed = ['DVD', 'CD'].some((d) => {
    try { return fs.readdirSync(path.join(oplRoot, d)).some((f) => f.toUpperCase().startsWith(id.toUpperCase() + '.') && /\.iso$/i.test(f)); } catch { return false; }
  });
  if (stillUsed) { log('INFO', `borrado del pendrive: ${game.dir}\\${game.file} (carátula y config. se mantienen: otro juego usa ${id})`); return; }
  try {
    for (const f of await fsp.readdir(path.join(oplRoot, 'ART'))) if (f.toUpperCase().startsWith(id.toUpperCase() + '_')) await fsp.unlink(path.join(oplRoot, 'ART', f)).catch(() => {});
  } catch {}
  for (const f of [path.join(oplRoot, 'CFG', `${id}.cfg`), path.join(oplRoot, 'CHT', `${id}.cht`)]) { try { await fsp.unlink(f); } catch {} }
  log('INFO', `borrado del pendrive: ${game.dir}\\${game.file} + carátula/config de ${id}`);
}

// ---------- borrar un juego del PC, definitivo y sin rastros en la app ----------
ipcMain.handle('library:delete', async (_e, item) => {
  if (!item || !item.path || !fs.existsSync(item.path)) return { error: 'El archivo ya no existe.' };
  const libDir = path.resolve(readSettings().libraryDir || '');
  if (!path.resolve(item.path).toLowerCase().startsWith(libDir.toLowerCase() + path.sep)) return { error: 'Solo se pueden borrar juegos de tu carpeta de juegos.' };
  // archivos del juego: el .iso, o el .cue con todos sus .bin
  let files = [item.path];
  if (/\.cue$/i.test(item.path)) {
    try { files = [item.path, ...parseCue(item.path).map((f) => f.path).filter((f) => fs.existsSync(f))]; } catch {}
  }
  const bytes = files.reduce((a, f) => { try { return a + fs.statSync(f).size; } catch { return a; } }, 0);
  const r = await dialog.showMessageBox(win, {
    type: 'warning', buttons: ['Cancelar', 'Eliminar definitivamente'], defaultId: 0, cancelId: 0,
    message: `¿Eliminar "${cleanName(item.name)}" del PC?`,
    detail: `Se borra${files.length > 1 ? `n ${files.length} archivos` : ''} (${(bytes / 1024 ** 3).toFixed(2)} GB) sin pasar por la papelera, junto con su carátula propia, sus marcas y su caché en la app. No se puede deshacer.\n\nLos demás juegos no se tocan, y las carátulas compartidas con otro juego del mismo ID se mantienen.`,
  });
  if (r.response !== 1) return { canceled: true };
  for (const f of files) await fsp.unlink(f).catch((e) => { if (e.code !== 'ENOENT') throw e; });
  // rastros en la app
  const low = item.path.toLowerCase();
  const cache = readJson(cacheFile(), {});
  let otherSameId = false;
  for (const [k, v] of Object.entries(cache)) {
    const kp = k.replace(/^v\d+\|/, '').split('|')[0].toLowerCase();
    if (kp === low) delete cache[k];
    else if (item.id && v && v.id === item.id && fs.existsSync(k.replace(/^v\d+\|/, '').split('|')[0])) otherSameId = true;
  }
  writeJson(cacheFile(), cache);
  try { fs.unlinkSync(customCoverPath(fileCoverKey(item.path))); } catch {}
  if (item.id && !otherSameId) {
    for (const f of [customCoverPath(item.id), path.join(coverCacheDir(), `${item.id}.jpg`), path.join(coverCacheDir(), `${item.id}.jpg.none`)]) { try { fs.unlinkSync(f); } catch {} }
  }
  const st = readSettings();
  writeJson(settingsFile(), {
    ...readJson(settingsFile(), {}),
    badGames: (st.badGames || []).filter((x) => x.toLowerCase() !== low),
    ps1Pack: (st.ps1Pack || []).filter((x) => x.toLowerCase() !== low),
  });
  log('INFO', `eliminado del PC: ${item.path} (${files.length} archivo(s))`);
  return { ok: true, files: files.length, bytes };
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

// raw.githubusercontent guarda en caché hasta 5 min (por eso una versión recién publicada no aparecía):
// primero se pregunta a la API de GitHub, que responde al instante; si falla, al raw
async function fetchLatestInfo() {
  try {
    const res = await net.fetch(`https://api.github.com/repos/Richard282004/appps2/contents/updates/latest.json?ref=main&t=${Date.now()}`,
      { cache: 'no-store', headers: { Accept: 'application/vnd.github.raw+json', 'User-Agent': 'OPL-Transfer' } });
    if (res.ok) return await res.json();
  } catch {}
  const res = await net.fetch(`${UPDATE_BASE}/latest.json?t=${Date.now()}`, { cache: 'no-store' });
  if (!res.ok) throw new Error(`No pude revisar actualizaciones (HTTP ${res.status})`);
  return res.json();
}
async function checkUpdate() {
  const info = await fetchLatestInfo();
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
ipcMain.handle('update:install', async () => {
  if (!pendingUpdate) return { error: 'No hay actualización descargada.' };
  await restartApp();
  return { ok: true };
});
ipcMain.handle('update:reset', async () => {
  try { ofs.rmSync(updatesDir(), { recursive: true, force: true }); } catch {}
  await restartApp();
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

// mode: 'ps2' = exFAT + carpetas de OPL · 'clean' = exFAT vacío, sin carpetas (formateo en cero)
ipcMain.handle('disks:format', async (_e, number, expectedSize, rawLabel, mode = 'ps2') => {
  if (transferring) return { error: 'Espera a que termine la copia.' };
  if (formatting) return { error: 'Ya se está formateando un pendrive.' };
  formatting = true;
  try {
    let r = await formatDisk(_e, number, expectedSize, rawLabel, mode);
    if (r.error && _e && _e.remote) {
      // desde el celular el pendrive tiene que quedar listo sí o sí: si el formateo falló y sigue en exFAT, se vacía
      log('WARN', `formateo remoto falló (${r.error}); probando vaciarlo`);
      const disk = (await listUsbDisks().catch(() => [])).find((d) => d.number === number);
      if (disk) {
        const q = await quickErase(disk, mode).catch((e) => ({ error: e.message }));
        if (q.ok) r = { ...q, note: `No se pudo formatear (${r.error}), así que se vació: quedó igual de listo para OPL.` };
        else r = { error: `${r.error} · Tampoco se pudo vaciar: ${q.error}` };
      }
    }
    if (!r.error) { r.mode = mode; if (r.root) { if (mode === 'clean') cleanRoots.add(r.root.toUpperCase()); else cleanRoots.delete(r.root.toUpperCase()); } }
    log(r.error ? 'ERROR' : 'INFO', `resultado formateo (${mode}): ${r.error || (r.erased ? 'vaciado ' : 'formateado ') + r.root}`);
    return r;
  } finally { formatting = false; }
});
async function formatDisk(_e, number, expectedSize, rawLabel, mode = 'ps2') {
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
      `select disk ${number}`, 'attributes disk clear readonly noerr', 'online disk noerr', 'clean', 'convert mbr', 'create partition primary',
      `format fs=exfat label="${label}" quick`, 'assign', 'exit',
    ].join('\r\n'));
    log('INFO', `formateando disco ${number} (${disk.name}, ${disk.size} bytes) como exFAT "${label}"`);

    // diskpart necesita permisos de administrador: Windows muestra el aviso UAC
    const inner = `/c diskpart /s "${script}" > "${out}" 2>&1`;
    const remote = !!(_e && _e.remote);
    try {
      if (await isAdmin()) {
        // la app ya corre como administrador: diskpart directo, sin aviso de Windows
        // diskpart directo (sin cmd /c: Node escapa las comillas de una forma que cmd no entiende)
        const runDp = () => new Promise((resolve, reject) => execFile('diskpart.exe', ['/s', script],
          { windowsHide: true, timeout: 5 * 60 * 1000, encoding: 'latin1', maxBuffer: 4 * 1024 * 1024 }, (err, so, se) => {
            try { fs.writeFileSync(out, `${so || ''}${se || ''}`, 'latin1'); } catch {}
            return err ? reject(err) : resolve();
          }));
        // a veces Windows responde "Error del Servicio de disco virtual" al primer intento (el pendrive recién
        // conectado o todavía montado): se espera un poco y se repite, hasta 3 veces
        for (let i = 1; ; i++) {
          try { await runDp(); break; } catch (err) {
            if (i >= 3) throw err;
            log('WARN', `diskpart falló (intento ${i}), reintentando`);
            await new Promise((r) => setTimeout(r, 3000));
          }
        }
      } else if (await formatTaskExists()) {
        // tarea de Windows ya autorizada: formatea como administrador sin mostrar ningún aviso
        const r = await runFormatTask(number, disk.size, label);
        if (!r.ok) throw new Error(r.error || 'El formateador no respondió.');
        fs.writeFileSync(out, r.log || '');
      } else if (remote) {
        // desde el celular nadie puede aceptar el aviso de Windows: si ya es exFAT, se vacía (mismo resultado para OPL)
        try { fs.unlinkSync(script); } catch {}
        return await quickErase(disk, mode);
      } else {
        await ps(`$p = Start-Process -FilePath cmd.exe -ArgumentList '${inner.replace(/'/g, "''")}' -Verb RunAs -WindowStyle Hidden -Wait -PassThru; exit $p.ExitCode`, 5 * 60 * 1000);
      }
    } catch (err) {
      if (/cancel/i.test(err.message)) return { error: 'Cancelaste el permiso de administrador. No se tocó el pendrive.' };
      if (/no es un pendrive|cambió|vencido/i.test(err.message)) return { error: err.message };
      // diskpart a veces devuelve código ≠ 0 aunque formatee: se valida abajo
      log('WARN', 'diskpart terminó con error', err);
    }
    let dpLog = '';
    try { dpLog = fs.readFileSync(out, 'latin1'); } catch {}
    try { fs.unlinkSync(script); fs.unlinkSync(out); } catch {}

    // comprobar el resultado
    let after = null;
    for (let i = 0; i < 30 && !after; i++) {
      await new Promise((r) => setTimeout(r, 1000));
      after = (await listUsbDisks()).find((d) => d.number === number && d.fs.some((f) => /exFAT/i.test(f)) && d.letters.length);
    }
    if (!after) {
      log('ERROR', 'formato no verificado', dpLog);
      const why = (dpLog.match(/(DiskPart ha encontrado un error[^\r\n]*|Error del servicio[^\r\n]*|DiskPart has encountered an error[^\r\n]*|Virtual Disk Service error[^\r\n]*|[^\r\n]*(acceso denegado|Access is denied|en uso|in use)[^\r\n]*)/i) || [])[0];
      return { error: `Windows no confirmó el formato${why ? ': ' + why.trim() : ''}.` };
    }
    const root = `${after.letters[0]}\\`;
    // comprobar que de verdad quedó vacío (si diskpart no corrió, el pendrive sigue igual con sus juegos)
    let left = [];
    try { left = (await fsp.readdir(root)).filter((n) => !/^(System Volume Information|\$RECYCLE\.BIN)$/i.test(n)); } catch {}
    const hasGames = left.some((n) => /^(DVD|CD|POPS)$/i.test(n) && (() => { try { return fs.readdirSync(path.join(root, n)).some((f) => /\.(iso|vcd)$/i.test(f)); } catch { return false; } })());
    if (hasGames || left.some((n) => /\.(iso|vcd|bin)$/i.test(n))) {
      log('ERROR', 'diskpart no borró el pendrive', dpLog);
      return { error: 'Windows no formateó el pendrive (siguen los juegos).' };
    }
    if (mode !== 'clean') for (const d of OPL_DIRS) await fsp.mkdir(path.join(root, d), { recursive: true });
    log('INFO', `pendrive listo en ${root}${mode === 'clean' ? ' (en cero, sin carpetas)' : ''}`);
    return { ok: true, root, label };
  } catch (err) {
    log('ERROR', 'disks:format', err);
    return { error: err.message };
  }
}

// vaciar un pendrive que ya está en exFAT (sin permisos de administrador): borra todo y deja las carpetas de OPL
async function quickErase(disk, mode = 'ps2') {
  const fsOk = disk.fs.length === 1 && /exFAT/i.test(disk.fs[0]) && disk.letters.length === 1;
  if (!fsOk) return { error: 'Este pendrive no está en exFAT y para formatearlo hace falta el permiso de administrador. En el PC: ⚙ → "Abrir siempre como administrador".' };
  const root = `${disk.letters[0]}\\`;
  log('INFO', `vaciando ${root} (exFAT, sin formatear)`);
  const failed = [];
  for (const name of await fsp.readdir(root)) {
    if (/^(System Volume Information|\$RECYCLE\.BIN)$/i.test(name)) continue;
    try { await fsp.rm(path.join(root, name), { recursive: true, force: true, maxRetries: 3, retryDelay: 500 }); }
    catch (e) { failed.push(`${name} (${e.code || e.message})`); }
  }
  if (failed.length) return { error: `No se pudo borrar: ${failed.slice(0, 3).join(', ')}${failed.length > 3 ? '…' : ''}. ¿Hay algo abierto del pendrive en el PC?` };
  if (mode !== 'clean') for (const d of OPL_DIRS) await fsp.mkdir(path.join(root, d), { recursive: true });
  return { ok: true, root, label: disk.labels[0] || '', erased: true };
}

// ---------- formateador autorizado (tarea de Windows) ----------
// Se instala una sola vez con permiso de administrador. El script vive en una carpeta que solo el
// administrador puede modificar y solo acepta discos USB (nunca el disco del sistema).
let formatting = false;
const FORMAT_TASK = 'OPL Transfer (formatear)';
const formatDir = () => path.join(process.env.ProgramData || 'C:\\ProgramData', 'OPL Transfer');
const formatScriptPath = () => path.join(formatDir(), 'formatear.ps1');
const formatReq = () => path.join(app.getPath('userData'), 'format-request.json');
const formatRes = () => path.join(app.getPath('userData'), 'format-result.json');
function formatScript() {
  return `# OPL Transfer formateador v3
$ErrorActionPreference = 'Stop'
$req = ${psq(formatReq())}
$res = ${psq(formatRes())}
$id = $null
function Done($o) { $o | ConvertTo-Json -Compress | Set-Content -Path $res -Encoding UTF8 }
try {
  $r = Get-Content -Path $req -Raw | ConvertFrom-Json
  Remove-Item -Path $req -Force
  $id = [string]$r.id
  $age = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds() - [int64]$r.t
  if ($age -gt 120000 -or $age -lt -60000) { throw 'Pedido vencido.' }
  $n = [int]$r.number
  $d = Get-Disk -Number $n
  if ($d.BusType -ne 'USB' -or $d.IsBoot -or $d.IsSystem) { throw 'Ese disco no es un pendrive USB.' }
  if ([int64]$d.Size -ne [int64]$r.size) { throw 'El disco cambió desde que lo elegiste.' }
  $label = ([string]$r.label -replace '[^A-Za-z0-9 _-]', '').Trim()
  if ($label.Length -gt 11) { $label = $label.Substring(0, 11) }
  if (-not $label) { $label = 'PS2' }
  $dp = Join-Path $env:TEMP ("opl-dp-" + $n + ".txt")
  @("select disk $n", 'attributes disk clear readonly noerr', 'online disk noerr', 'clean', 'convert mbr', 'create partition primary', "format fs=exfat label=""$label"" quick", 'assign', 'exit') | Set-Content -Path $dp -Encoding ASCII
  $log = ''
  for ($i = 1; $i -le 3; $i++) {
    $log = & diskpart.exe /s $dp 2>&1 | Out-String
    if ($LASTEXITCODE -eq 0) { break }
    Start-Sleep -Seconds 3
  }
  Remove-Item -Path $dp -Force -ErrorAction SilentlyContinue
  Done @{ id = $id; ok = $true; log = $log }
} catch { Done @{ id = $id; ok = $false; error = $_.Exception.Message } }
`;
}
function formatInstallBody() {
  const dir = formatDir();
  return [
    `New-Item -ItemType Directory -Force -Path ${psq(dir)} | Out-Null`,
    `Set-Content -Path ${psq(formatScriptPath())} -Encoding UTF8 -Value @'\r\n${formatScript().replace(/\n/g, '\r\n')}'@`,
    // solo administradores y SYSTEM pueden cambiar el script; los usuarios solo leerlo
    `& icacls.exe ${psq(dir)} /inheritance:r /grant:r '*S-1-5-32-544:(OI)(CI)F' '*S-1-5-18:(OI)(CI)F' '*S-1-5-32-545:(OI)(CI)RX' | Out-Null`,
    `$a = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument ${psq(`-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "${formatScriptPath()}"`)}`,
    `$p = New-ScheduledTaskPrincipal -UserId ${psq(`${process.env.USERDOMAIN}\\${process.env.USERNAME}`)} -LogonType Interactive -RunLevel Highest`,
    `$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit (New-TimeSpan -Minutes 10) -MultipleInstances IgnoreNew`,
    `Register-ScheduledTask -TaskName ${psq(FORMAT_TASK)} -Action $a -Principal $p -Settings $s -Force | Out-Null`,
  ].join('\r\n');
}
function formatTaskExists() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  return new Promise((resolve) => execFile('schtasks', ['/query', '/tn', FORMAT_TASK], { windowsHide: true }, (err) => resolve(!err)));
}
async function formatTaskUpToDate() {
  if (!(await formatTaskExists())) return false;
  try { return fs.readFileSync(formatScriptPath(), 'utf8').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').trim() === formatScript().trim(); } catch { return false; }
}
// con la app ya como administrador se instala sin ningún aviso
async function ensureFormatTask() {
  if (process.platform !== 'win32' || !(await isAdmin()) || (await formatTaskUpToDate())) return;
  const file = path.join(app.getPath('temp'), `opl-fmt-setup-${Date.now()}.ps1`);
  fs.writeFileSync(file, `$ErrorActionPreference='Stop'\r\n${formatInstallBody()}\r\n`, 'utf8');
  try {
    await new Promise((resolve, reject) => execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', file],
      { windowsHide: true, timeout: 60000 }, (err, _o, e) => (err ? reject(new Error((e || err.message).trim())) : resolve())));
    log('INFO', 'formateador autorizado instalado');
  } finally { try { fs.unlinkSync(file); } catch {} }
}
async function runFormatTask(number, size, label) {
  const id = crypto.randomBytes(8).toString('hex');
  try { fs.unlinkSync(formatRes()); } catch {}
  writeJson(formatReq(), { id, t: Date.now(), number, size, label });
  await new Promise((resolve, reject) => execFile('schtasks', ['/run', '/tn', FORMAT_TASK], { windowsHide: true }, (err) => (err ? reject(err) : resolve())));
  for (let i = 0; i < 300; i++) { // hasta 5 minutos
    await new Promise((r) => setTimeout(r, 1000));
    let r = null;
    try { r = JSON.parse(fs.readFileSync(formatRes(), 'utf8').replace(/^\uFEFF/, '')); } catch {}
    if (r && r.id === id) { try { fs.unlinkSync(formatRes()); } catch {} return r; }
  }
  try { fs.unlinkSync(formatReq()); } catch {}
  return { ok: false, error: 'El formateador no respondió a tiempo.' };
}

// ---------- importar lista del cliente (texto o foto) ----------
const IMG_EXT = ['.jpg', '.jpeg', '.png', '.bmp', '.webp', '.heic'];

function readTextFile(file) {
  const buf = fs.readFileSync(file);
  const utf8 = buf.toString('utf8');
  // archivos guardados en Windows a veces vienen en latin1
  return utf8.includes('�') ? buf.toString('latin1') : utf8.replace(/^﻿/, '');
}

ipcMain.handle('import:pick', async () => {
  const r = await dialog.showOpenDialog(win, {
    properties: ['openFile'],
    filters: [
      { name: 'Lista o foto', extensions: ['txt', 'csv', 'md', 'jpg', 'jpeg', 'png', 'bmp', 'webp'] },
      { name: 'Texto', extensions: ['txt', 'csv', 'md'] },
      { name: 'Imagen', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] },
    ],
  });
  if (r.canceled) return null;
  return loadImport(r.filePaths[0]);
});
ipcMain.handle('import:load', (_e, file) => loadImport(file));

function loadImport(file) {
  const ext = path.extname(file).toLowerCase();
  if (IMG_EXT.includes(ext)) {
    const img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return { error: 'No pude abrir esa imagen (prueba con JPG o PNG).' };
    const { width, height } = img.getSize();
    const preview = img.resize(width > height ? { width: Math.min(width, 900) } : { height: Math.min(height, 900) }).toDataURL();
    return { type: 'image', path: file, preview, name: path.basename(file) };
  }
  try { return { type: 'text', text: readTextFile(file), name: path.basename(file) }; }
  catch (err) { return { error: err.message }; }
}

// OCR de Windows 10/11 (Windows.Media.Ocr) — sin instalar nada
const OCR_PS = `
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType = WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType = WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics, ContentType = WindowsRuntime]
$asTask = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object { $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation\`1' })[0]
function Await($op, $type) { $t = $asTask.MakeGenericMethod($type).Invoke($null, @($op)); $t.Wait(-1) | Out-Null; $t.Result }
$file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($env:OPL_OCR_FILE)) ([Windows.Storage.StorageFile])
$stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
$decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
$bitmap = Await ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
$engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
if ($null -eq $engine) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage([Windows.Globalization.Language]::new('en-US')) }
if ($null -eq $engine) { throw 'NO_OCR_LANG' }
$result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$lines = foreach ($l in $result.Lines) {
  $x1 = 1e9; $y1 = 1e9; $x2 = 0; $y2 = 0
  foreach ($w in $l.Words) { $r = $w.BoundingRect; if ($r.X -lt $x1) { $x1 = $r.X }; if ($r.Y -lt $y1) { $y1 = $r.Y }; if ($r.X + $r.Width -gt $x2) { $x2 = $r.X + $r.Width }; if ($r.Y + $r.Height -gt $y2) { $y2 = $r.Y + $r.Height } }
  [pscustomobject]@{ t = $l.Text; x = [int]$x1; y = [int]$y1; w = [int]($x2 - $x1); h = [int]($y2 - $y1) }
}
@($lines) | ConvertTo-Json -Compress
`;

// Busca marcas a mano (círculos, puntos, ticks) cerca de cada línea:
// tinta de color (lápiz azul/rojo) alrededor del texto y tinta oscura a los costados.
function detectMarks(img, lines) {
  if (!lines.length) return;
  const { width: W, height: H } = img.getSize();
  const bmp = img.toBitmap(); // BGRA
  // brillo típico del papel
  const sample = [];
  for (let i = 0; i < bmp.length; i += 4 * 97) sample.push((bmp[i] + bmp[i + 1] + bmp[i + 2]) / 3);
  sample.sort((a, b) => a - b);
  const paper = sample[Math.floor(sample.length * 0.7)] || 200;
  const darkT = paper * 0.62;

  function region(x0, y0, x1, y1, inner) {
    x0 = Math.max(0, Math.floor(x0)); y0 = Math.max(0, Math.floor(y0));
    x1 = Math.min(W, Math.ceil(x1)); y1 = Math.min(H, Math.ceil(y1));
    let n = 0, color = 0, dark = 0;
    for (let y = y0; y < y1; y += 2) {
      for (let x = x0; x < x1; x += 2) {
        if (inner && x >= inner[0] && x < inner[2] && y >= inner[1] && y < inner[3]) continue;
        const i = (y * W + x) * 4, b = bmp[i], g = bmp[i + 1], r = bmp[i + 2];
        const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
        n++;
        if (mx - mn > 55 && mn < paper * 0.85) color++;
        else if (mx < darkT) dark++;
      }
    }
    return n ? { color: color / n, dark: dark / n } : { color: 0, dark: 0 };
  }

  for (const l of lines) {
    const h = Math.max(l.h, 8);
    const inner = [l.x - 2, l.y - 2, l.x + l.w + 2, l.y + h + 2];
    const around = region(l.x - h * 1.2, l.y - h * 0.45, l.x + l.w + h * 1.2, l.y + h * 1.45, inner);
    const left = region(l.x - h * 2.5, l.y - h * 0.2, l.x - h * 0.25, l.y + h * 1.2);
    const right = region(l.x + l.w + h * 0.25, l.y - h * 0.2, l.x + l.w + h * 2.5, l.y + h * 1.2);
    l.ink = around.color * 3 + Math.max(left.dark, left.color * 2) + Math.max(right.dark, right.color * 2) * 0.6;
  }
  const inks = lines.map((l) => l.ink).sort((a, b) => a - b);
  const med = inks[Math.floor(inks.length / 2)];
  const thr = Math.max(0.035, med * 2.5);
  // solo cuenta como "marcadas" si es una parte de la lista, no todas
  const flagged = lines.filter((l) => l.ink > thr);
  if (flagged.length && flagged.length <= lines.length * 0.8) flagged.forEach((l) => { l.marked = true; });
}

ipcMain.handle('import:ocr', async (_e, file) => {
  if (process.platform !== 'win32') return { error: 'La lectura de fotos funciona solo en Windows.' };
  try {
    // el OCR de Windows acepta hasta ~2600 px por lado: achicar y pasar a PNG
    let img = nativeImage.createFromPath(file);
    if (img.isEmpty()) return { error: 'No pude abrir esa imagen.' };
    const { width, height } = img.getSize();
    const max = 2400;
    if (Math.max(width, height) > max) img = img.resize(width > height ? { width: max, quality: 'best' } : { height: max, quality: 'best' });
    const tmp = path.join(app.getPath('temp'), `opl-ocr-${Date.now()}.png`);
    fs.writeFileSync(tmp, img.toPNG());
    const raw = await new Promise((resolve, reject) => {
      execFile('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-Command', OCR_PS],
        { windowsHide: true, timeout: 60000, encoding: 'utf8', env: { ...process.env, OPL_OCR_FILE: tmp }, maxBuffer: 4 * 1024 * 1024 },
        (err, out, errOut) => (err ? reject(new Error((errOut || err.message).trim())) : resolve(out)));
    });
    try { fs.unlinkSync(tmp); } catch {}
    let lines = [];
    try { lines = JSON.parse(raw.trim() || '[]'); } catch {}
    if (!Array.isArray(lines)) lines = [lines];
    lines = lines.filter((l) => l && l.t);
    detectMarks(img, lines);
    log('INFO', `OCR: ${lines.length} líneas, ${lines.filter((l) => l.marked).length} con marca`);
    return { lines };
  } catch (err) {
    log('ERROR', 'OCR', err);
    if (/NO_OCR_LANG/.test(err.message)) return { error: 'Windows no tiene un idioma con OCR instalado. Agrega "Español" o "Inglés" en Configuración → Hora e idioma.' };
    return { error: 'No pude leer la foto. Prueba con una foto más nítida y derecha.' };
  }
});

// ---------- pedidos ----------
const ordersFile = () => path.join(app.getPath('userData'), 'pedidos.json');
ipcMain.handle('orders:list', () => readJson(ordersFile(), []));
ipcMain.handle('orders:save', (_e, order) => {
  const list = readJson(ordersFile(), []);
  const i = list.findIndex((o) => o.id === order.id);
  if (i >= 0) list[i] = order; else list.unshift(order);
  writeJson(ordersFile(), list.slice(0, 500));
  return true;
});
ipcMain.handle('orders:delete', (_e, id) => {
  writeJson(ordersFile(), readJson(ordersFile(), []).filter((o) => o.id !== id));
  return true;
});
ipcMain.handle('orders:export', async () => {
  const list = readJson(ordersFile(), []);
  const r = await dialog.showSaveDialog(win, { defaultPath: 'pedidos-opl.csv', filters: [{ name: 'CSV (Excel)', extensions: ['csv'] }] });
  if (r.canceled) return false;
  const q = (v) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows = [['Fecha', 'Cliente', 'Juegos', 'GB', 'Precio', 'Lista'].join(';')]
    .concat(list.map((o) => [new Date(o.date).toLocaleString('es-CL'), o.client, o.games.length, (o.bytes / 1e9).toFixed(2).replace('.', ','), o.price || '', o.games.map((g) => g.name).join(' | ')].map(q).join(';')));
  fs.writeFileSync(r.filePath, '\uFEFF' + rows.join('\r\n'));
  return true;
});

// ---------- ranking de juegos más pedidos ----------
// Cada juego pasado a un pendrive cuenta como pedido. El puntaje baja a la mitad cada 60 días,
// así el ranking sigue lo que piden ahora y no lo que pedían hace un año.
const statsFile = () => path.join(app.getPath('userData'), 'ranking.json');
const HALF_LIFE_DAYS = 60;
function loadStats() {
  const s = readJson(statsFile(), null);
  if (s) return s;
  // primera vez: partir con los pedidos ya guardados
  const st = { games: {}, missing: {} };
  for (const o of readJson(ordersFile(), [])) {
    for (const g of o.games || []) if (g.id) addEvent(st.games, g.id, { name: g.name }, o.date);
  }
  return st;
}
function addEvent(map, key, extra, date = new Date().toISOString()) {
  const e = map[key] || (map[key] = { ...extra, dates: [] });
  Object.assign(e, extra);
  e.dates.push(date);
  if (e.dates.length > 300) e.dates = e.dates.slice(-300);
}
function recordRequests(games) {
  const st = loadStats();
  for (const g of games) addEvent(st.games, g.id, { name: g.name });
  writeJson(statsFile(), st);
}
function summarize(map) {
  const now = Date.now(), DAY = 864e5;
  return Object.entries(map).map(([key, e]) => {
    const ages = e.dates.map((d) => (now - new Date(d).getTime()) / DAY);
    return {
      key, name: e.name || e.line, line: e.line, total: e.dates.length,
      last30: ages.filter((a) => a <= 30).length,
      last: e.dates[e.dates.length - 1],
      score: ages.reduce((a, age) => a + Math.pow(0.5, age / HALF_LIFE_DAYS), 0),
    };
  }).sort((a, b) => b.score - a.score);
}
ipcMain.handle('stats:get', () => {
  const st = loadStats();
  return { games: summarize(st.games), missing: summarize(st.missing) };
});
ipcMain.handle('stats:missing', (_e, lines) => {
  const st = loadStats();
  for (const line of lines) {
    const key = String(line).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
    if (key.length >= 3) addEvent(st.missing, key, { line });
  }
  writeJson(statsFile(), st);
  return true;
});
ipcMain.handle('stats:forgetMissing', (_e, key) => {
  const st = loadStats();
  delete st.missing[key];
  writeJson(statsFile(), st);
  return true;
});
ipcMain.handle('stats:reset', () => { writeJson(statsFile(), { games: {}, missing: {} }); return true; });

// ---------- catálogo en imagen ----------
// carátulas guardadas en %APPDATA%\OPL Transfer\covers para no bajarlas cada vez
const coverCacheDir = () => path.join(app.getPath('userData'), 'covers');
async function coverData(id) {
  if (fs.existsSync(customCoverPath(id))) return fs.readFileSync(customCoverPath(id));
  if (id.startsWith('f_')) return null; // carátula de archivo puntual: solo la propia
  const kc = kitCover(findKitCached(), id);
  if (kc) return fs.readFileSync(kc);
  const file = path.join(coverCacheDir(), `${id}.jpg`);
  const miss = file + '.none';
  if (fs.existsSync(file)) return fs.readFileSync(file);
  if (fs.existsSync(miss) && Date.now() - fs.statSync(miss).mtimeMs < 7 * 864e5) return null;
  try {
    const res = await net.fetch(COVER_URL(id));
    fs.mkdirSync(coverCacheDir(), { recursive: true });
    if (!res.ok) { fs.writeFileSync(miss, ''); return null; }
    const buf = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(file, buf);
    return buf;
  } catch { return null; }
}
ipcMain.handle('covers:many', async (_e, ids) => {
  const out = {};
  let i = 0;
  const queue = [...new Set(ids)];
  async function worker() {
    while (queue.length) {
      const id = queue.shift();
      const buf = await coverData(id);
      out[id] = buf ? `data:image/jpeg;base64,${buf.toString('base64')}` : null;
      send('covers:many-progress', { done: ++i, total: ids.length });
    }
  }
  await Promise.all(Array.from({ length: 6 }, worker));
  return out;
});
ipcMain.handle('image:copy', (_e, dataUrl) => {
  clipboard.writeImage(nativeImage.createFromDataURL(dataUrl));
  return true;
});
ipcMain.handle('image:save', async (_e, pages, baseName) => {
  if (pages.length === 1) {
    const r = await dialog.showSaveDialog(win, { defaultPath: `${baseName}.png`, filters: [{ name: 'Imagen PNG', extensions: ['png'] }] });
    if (r.canceled) return null;
    fs.writeFileSync(r.filePath, Buffer.from(pages[0].split(',')[1], 'base64'));
    shell.showItemInFolder(r.filePath);
    return r.filePath;
  }
  const r = await dialog.showOpenDialog(win, { title: 'Elige la carpeta donde guardar el catálogo', properties: ['openDirectory', 'createDirectory'] });
  if (r.canceled) return null;
  const dir = r.filePaths[0];
  let first;
  pages.forEach((p, i) => {
    const f = path.join(dir, `${baseName} ${String(i + 1).padStart(2, '0')}.png`);
    fs.writeFileSync(f, Buffer.from(p.split(',')[1], 'base64'));
    first = first || f;
  });
  shell.showItemInFolder(first);
  return dir;
});

// ---------- carátulas personalizadas ----------
const customCoverDir = () => path.join(app.getPath('userData'), 'covers-custom');
function customCoverPath(id) { return path.join(customCoverDir(), `${id}.jpg`); }

function customCoverList() {
  const out = {};
  let files = [];
  try { files = fs.readdirSync(customCoverDir()); } catch {}
  for (const f of files) {
    if (!f.endsWith('.jpg')) continue;
    const full = path.join(customCoverDir(), f);
    out[f.slice(0, -4)] = `${pathToFileURL(full).href}?v=${Math.round(fs.statSync(full).mtimeMs)}`;
  }
  return out;
}
ipcMain.handle('covers:custom', () => customCoverList());

// si el juego ya está en el pendrive, actualizar también su carátula ahí
function pushCoverToUsb(id) {
  const st = { ...defaultSettings, ...readJson(settingsFile(), {}) };
  const root = st.oplRoot;
  try {
    if (!root || !fs.existsSync(root)) return false;
    const onUsb = ['DVD', 'CD'].some((sub) => {
      try { return fs.readdirSync(path.join(root, sub)).some((f) => f.toUpperCase().startsWith(id.toUpperCase())); } catch { return false; }
    });
    if (!onUsb) return false;
    fs.mkdirSync(path.join(root, 'ART'), { recursive: true });
    fs.writeFileSync(path.join(root, 'ART', `${id}_COV.jpg`), oplCoverJpeg(customCoverPath(id)));
    return true;
  } catch (err) { log('ERROR', 'pushCoverToUsb', err); return false; }
}

function saveCustomCover(id, img) {
  if (!img || img.isEmpty()) return { error: 'Esa imagen no se pudo abrir.' };
  const { width, height } = img.getSize();
  // tamaño de carátula de PS2 que OPL carga sin problemas
  const target = height > 560 ? img.resize({ height: 560, quality: 'best' }) : img;
  if (width < 60 || height < 60) return { error: 'La imagen es muy chica.' };
  fs.mkdirSync(customCoverDir(), { recursive: true });
  fs.writeFileSync(customCoverPath(id), target.toJPEG(90));
  // la caché del catálogo ya no sirve para este juego
  try { fs.unlinkSync(path.join(coverCacheDir(), `${id}.jpg`)); } catch {}
  // una carátula de un archivo puntual no pisa la del ID en el pendrive (se usa al pasar ese archivo)
  const usbUpdated = id.startsWith('f_') ? false : pushCoverToUsb(id);
  log('INFO', `carátula personalizada para ${id}${usbUpdated ? ' (copiada al pendrive)' : ''}`);
  return { ok: true, usbUpdated };
}

ipcMain.handle('covers:setFromFile', async (_e, id, file) => {
  if (!file) {
    const r = await dialog.showOpenDialog(win, { title: 'Elige la carátula', properties: ['openFile'], filters: [{ name: 'Imagen', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] }] });
    if (r.canceled) return null;
    file = r.filePaths[0];
  }
  return saveCustomCover(id, nativeImage.createFromPath(file));
});

ipcMain.handle('game:menu', (e, game) => new Promise((resolve) => {
  const key = game.coverKey || game.id;
  const only = key !== game.id;
  const hasCustom = fs.existsSync(customCoverPath(key));
  const clipImg = clipboard.readImage();
  let clicked = false;
  const done = (r) => resolve(r);
  const click = (fn) => () => { clicked = true; fn(); };
  const menu = Menu.buildFromTemplate([
    { label: only ? `${game.name} (carátula solo para este archivo)` : game.name, enabled: false },
    { type: 'separator' },
    { label: 'Poner carátula desde archivo…', click: click(async () => {
      const r = await dialog.showOpenDialog(win, { title: `Carátula para ${game.name}`, properties: ['openFile'], filters: [{ name: 'Imagen', extensions: ['jpg', 'jpeg', 'png', 'bmp', 'webp'] }] });
      done(r.canceled ? null : { ...saveCustomCover(key, nativeImage.createFromPath(r.filePaths[0])), only });
    }) },
    { label: 'Pegar carátula copiada (imagen del portapapeles)', enabled: !clipImg.isEmpty(), click: click(() => done({ ...saveCustomCover(key, clipImg), only })) },
    { label: 'Buscar carátula en Google…', click: click(() => {
      shell.openExternal(`https://www.google.com/search?tbm=isch&q=${encodeURIComponent(`${game.name} ps2 cover`)}`);
      done({ info: 'Copia la imagen (click derecho → Copiar imagen) y vuelve a "Pegar carátula copiada".' });
    }) },
    { type: 'separator' },
    game.bad
      ? { label: '✓ Quitar marca "no funciona bien"', click: click(() => done({ bad: 'remove' })) }
      : { label: '⚠ Marcar que no funciona bien', click: click(() => done({ bad: 'add' })) },
    ...(game.platform === 'ps1' ? [
      { type: 'separator' },
      game.inPack
        ? { label: '🎁 Quitar del pack regalo PS1', click: click(() => done({ pack: 'remove' })) }
        : { label: '🎁 Agregar al pack regalo PS1', click: click(() => done({ pack: 'add' })) },
    ] : []),
    { type: 'separator' },
    { label: 'Quitar mi carátula (volver a la original)', enabled: hasCustom, click: click(() => {
      try { fs.unlinkSync(customCoverPath(key)); } catch {}
      done({ ok: true, removed: true });
    }) },
    ...(game.path ? [
      { type: 'separator' },
      { label: '🗑 Eliminar del PC (definitivo)…', click: click(() => done({ del: true })) },
    ] : []),
  ]);
  menu.popup({ window: win, callback: () => setTimeout(() => { if (!clicked) done(null); }, 250) });
}));

// ---------- PS1 (POPStarter) ----------
function readSettings() { return { ...defaultSettings, ...readJson(settingsFile(), {}) }; }

function shortTitle(it) {
  // conservar el número de disco ("Final Fantasy VII CD2") para no confundir los discos
  const disc = String(it.name).match(/\b(?:disc|disco|cd)\s*(\d)\b/i);
  const t = cleanName(it.name).replace(/\s*[\(\[][^\)\]]*[\)\]]/g, '').replace(/[^\w .,'!&+-]/g, '').replace(/\s+/g, ' ').trim();
  return disc && !new RegExp(`CD\\s*${disc[1]}$`, 'i').test(t) ? `${t} CD${disc[1]}` : t;
}
// nombre del VCD/ELF: "SLUS_005.94.Crash Bandicoot" (corto para POPStarter)
function ps1BaseName(id, name) {
  const full = shortTitle({ name });
  const m = full.match(/ CD\d$/);
  const t = (m ? full.slice(0, -4).slice(0, 16).trim() + m[0] : full.slice(0, 20).trim()) || 'Juego';
  return `${id}.${t}`;
}
function ps1Title(it, kit) {
  const t = shortTitle(it) || kitGameName(kit, it.id) || it.id;
  return t.replace(/=/g, '-').slice(0, 40);
}

// archivos de POPStarter que van una sola vez en el pendrive
async function ensurePopsBase(root, kit) {
  const pops = path.join(root, 'POPS');
  await fsp.mkdir(pops, { recursive: true });
  const pak = path.join(pops, 'POPS_IOX.PAK');
  if (!fs.existsSync(pak) || fs.statSync(pak).size !== fs.statSync(kit.pak).size) await fsp.copyFile(kit.pak, pak);
  const elf = path.join(pops, 'POPSTARTER.ELF');
  if (!fs.existsSync(elf)) await fsp.copyFile(kit.elf, elf);
}

// conf_apps.cfg (raíz del pendrive): lista de apps que muestra OPL
async function addConfApp(root, title, target) {
  const f = path.join(root, 'conf_apps.cfg');
  let lines = [];
  try { lines = (await fsp.readFile(f, 'utf8')).split(/\r?\n/).filter(Boolean); } catch {}
  lines = lines.filter((l) => !l.endsWith(`=${target}`));
  let t = title, n = 2;
  while (lines.some((l) => l.startsWith(`${t}=`))) t = `${title} (${n++})`;
  lines.push(`${t}=${target}`);
  await fsp.writeFile(f, lines.join('\r\n') + '\r\n');
}
async function removeConfApp(root, target) {
  const f = path.join(root, 'conf_apps.cfg');
  try {
    const lines = (await fsp.readFile(f, 'utf8')).split(/\r?\n/).filter((l) => l && !l.endsWith(`=${target}`));
    await fsp.writeFile(f, lines.join('\r\n') + (lines.length ? '\r\n' : ''));
  } catch {}
}

// carátula de PS1: la propia del usuario o la del kit, con los dos nombres que usa OPL
async function ps1Cover(id, base, root, kit) {
  const src = fs.existsSync(customCoverPath(id)) ? customCoverPath(id) : kitCover(kit, id);
  if (!src) return 'notfound';
  const art = path.join(root, 'ART');
  await fsp.mkdir(art, { recursive: true });
  const jpg = oplCoverJpeg(src);
  await fsp.writeFile(path.join(art, `XX.${base}.ELF_COV.jpg`), jpg);
  await fsp.writeFile(path.join(art, `${id}_COV.jpg`), jpg);
  return 'ok';
}

let cue2popsChild = null;
function runCue2pops(exe, cue, out, onBytes) {
  return new Promise((resolve, reject) => {
    try { fs.unlinkSync(out); } catch {}
    const child = execFile(exe, [cue, out], { cwd: path.dirname(cue), windowsHide: true, timeout: 30 * 60 * 1000, maxBuffer: 8 << 20 },
      (err, stdout, stderr) => {
        clearInterval(t);
        cue2popsChild = null;
        if (cancelRequested) return reject(new Error('cancelado'));
        if (!fs.existsSync(out)) return reject(new Error(`cue2pops no generó el VCD ${String(stdout || stderr || (err && err.message) || '').trim().slice(-200)}`));
        resolve();
      });
    cue2popsChild = child;
    const t = setInterval(() => {
      if (cancelRequested) { try { child.kill(); } catch {} }
      try { onBytes(fs.statSync(out).size); } catch {}
    }, 400);
  });
}

ipcMain.handle('kit:status', (_e, dir) => {
  const k = findKit(dir || readSettings().popsKit);
  let covers = 0;
  try { covers = k.art ? fs.readdirSync(k.art).filter((f) => /_COV\.(jpg|png)$/i.test(f)).length : 0; } catch {}
  return { ok: k.ok, pak: !!k.pak, elf: !!k.elf, cue2pops: !!k.cue2pops, covers, names: !!k.ids };
});
ipcMain.handle('kit:pick', async () => {
  const r = await dialog.showOpenDialog(win, { title: 'Elige la carpeta de tu kit de POPStarter', properties: ['openDirectory'] });
  return r.canceled ? null : r.filePaths[0];
});
// carátulas de PS1 desde el kit, para mostrarlas en la app
ipcMain.handle('kit:covers', (_e, ids) => {
  const k = findKit(readSettings().popsKit);
  const out = {};
  for (const id of ids || []) {
    const f = kitCover(k, id);
    if (f) out[id] = pathToFileURL(f).href;
  }
  return out;
});

let kitCache = { dir: null, at: 0, kit: null };
function findKitCached() {
  const dir = readSettings().popsKit;
  if (kitCache.dir !== dir || Date.now() - kitCache.at > 60000) kitCache = { dir, at: Date.now(), kit: findKit(dir) };
  return kitCache.kit;
}

// carátulas grandes que ya estaban en el pendrive: se achican una vez a 140x200
let shrinking = false;
async function shrinkUsbCovers(root) {
  if (shrinking) return;
  shrinking = true;
  try {
    const art = path.join(root, 'ART');
    const files = (await fsp.readdir(art)).filter((f) => /_COV\.(jpg|jpeg|png)$/i.test(f));
    let n = 0;
    for (const f of files) {
      const full = path.join(art, f);
      const img = nativeImage.createFromPath(full);
      if (img.isEmpty()) continue;
      const { width, height } = img.getSize();
      if (width <= 200 && height <= 280) continue;
      const jpg = img.resize({ width: OPL_COVER_W, height: OPL_COVER_H, quality: 'best' }).toJPEG(90);
      const dest = full.replace(/\.(png|jpeg)$/i, '.jpg');
      await fsp.writeFile(dest, jpg);
      if (dest !== full) await fsp.unlink(full);
      n++;
    }
    if (n) log('INFO', `${n} carátulas del pendrive achicadas a ${OPL_COVER_W}x${OPL_COVER_H}`);
  } catch {} finally { shrinking = false; }
}

// ---------- abrir siempre como administrador (sin aviso de Windows) ----------
// Una tarea programada con "privilegios más altos" abre la app; el acceso directo del escritorio
// lanza esa tarea. Windows pide permiso una sola vez: al crear la tarea.
const ADMIN_TASK = 'OPL Transfer (administrador)';
let adminCache = null;
function isAdmin() {
  if (process.platform !== 'win32') return Promise.resolve(false);
  if (adminCache !== null) return Promise.resolve(adminCache);
  // "net session" falla si el servicio Servidor de Windows está apagado, aunque seas administrador:
  // se pregunta directo a Windows si este proceso tiene el token elevado
  return new Promise((resolve) => execFile('powershell.exe', ['-NoProfile', '-Command',
    '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)'],
  { windowsHide: true, timeout: 15000 }, (err, out) => resolve((adminCache = !err && /True/i.test(out || '')))));
}
// configuración automática al abrir:
// - como administrador: instala/actualiza el formateador sin avisos
// - sin modo administrador todavía: lo activa una sola vez (Windows pide permiso esa vez) y se reabre como administrador
async function autoSetup() {
  if (process.platform !== 'win32') return;
  if (await isAdmin()) { await ensureFormatTask(); return; }
  if (await taskExists()) return;
  const mark = path.join(app.getPath('userData'), 'admin-setup-asked.txt');
  if (fs.existsSync(mark)) return;
  fs.writeFileSync(mark, new Date().toISOString());
  log('INFO', 'activando modo administrador (una sola vez)');
  const r = await ipcHandlers['admin:enable']({});
  if (r && r.ok) await restartApp();
}

// ---------- actualización automática, sin preguntar ----------
// revisa al abrir y cada 30 min; descarga, espera a que no haya copias ni formateos y se reinicia sola
let idleTicks = 0, autoUpdating = false, pendingNotes = '';
async function autoUpdateTick() {
  if (autoUpdating || readSettings().autoUpdate === false) return;
  autoUpdating = true;
  try {
    if (!pendingUpdate) {
      const c = await checkUpdate();
      if (!c.available) { log('INFO', `buscar actualización: al día (última ${c.latest})`); return; }
      pendingNotes = c.notes || '';
      log('INFO', `actualización automática: ${c.latest}`);
      try { if (win && !win.isDestroyed()) win.webContents.send('update:auto', { phase: 'download', version: c.latest }); } catch {}
      await downloadUpdate(c.info);
    }
    // esperar a que no se esté pasando ni formateando nada (10 s seguidos libres, por las pausas entre pedidos de la cola)
    const busy = () => transferring || formatting || remoteJob.running;
    idleTicks = 0;
    while (idleTicks < 2) {
      await new Promise((r) => setTimeout(r, 5000));
      idleTicks = busy() ? 0 : idleTicks + 1;
    }
    // aviso grande con cuenta regresiva de 3 segundos, y se reinicia
    try { if (win && !win.isDestroyed()) win.webContents.send('update:auto', { phase: 'restart', version: pendingUpdate, notes: pendingNotes, seconds: 3 }); } catch {}
    log('INFO', `reiniciando para aplicar ${pendingUpdate}`);
    await new Promise((r) => setTimeout(r, 3600));
    if (busy()) { log('INFO', 'actualización pospuesta: empezó una copia'); try { win.webContents.send('update:auto', { phase: 'postponed' }); } catch {} return; }
    await restartApp();
  } catch (err) {
    log('WARN', 'actualización automática', err);
  } finally { autoUpdating = false; }
}

// reiniciar la app: por la tarea de administrador si existe (así sigue como administrador), si no, normal
async function restartApp() {
  // ya como administrador: reabrir directo hereda los permisos (la tarea de Windows ignora un segundo
  // arranque mientras la app actual, lanzada por esa misma tarea, sigue viva → la app se cerraba y no volvía)
  if (process.platform === 'win32' && (await isAdmin())) {
    relaunching = true;
    stopRemote();
    app.releaseSingleInstanceLock();
    log('INFO', 'reabriendo (ya como administrador)');
    app.relaunch();
    app.exit(0);
    return;
  }
  if (process.platform === 'win32' && (await taskExists())) {
    relaunching = true;
    stopRemote();
    app.releaseSingleInstanceLock();
    execFile('schtasks', ['/run', '/tn', ADMIN_TASK], { windowsHide: true }, (err) => {
      if (err) app.relaunch();
      setTimeout(() => app.exit(0), 300);
    });
    return;
  }
  app.relaunch();
  app.exit(0);
}
async function elevateIfNeeded() {
  if (process.platform !== 'win32' || (await isAdmin()) || !(await taskExists())) return false;
  // protección: si hace menos de 1 minuto ya se intentó, no volver a intentarlo (evita un ciclo)
  const mark = path.join(app.getPath('userData'), 'elevate-try.txt');
  try { if (Date.now() - fs.statSync(mark).mtimeMs < 60000) return false; } catch {}
  fs.writeFileSync(mark, String(Date.now()));
  log('INFO', 'abriendo de nuevo como administrador (tarea programada)');
  relaunching = true;
  app.releaseSingleInstanceLock();
  await new Promise((resolve) => execFile('schtasks', ['/run', '/tn', ADMIN_TASK], { windowsHide: true }, () => resolve()));
  setTimeout(() => app.exit(0), 300);
  return true;
}
function taskExists() {
  return new Promise((resolve) => execFile('schtasks', ['/query', '/tn', ADMIN_TASK], { windowsHide: true }, (err) => resolve(!err)));
}
const psq = (v) => `'${String(v).replace(/'/g, "''")}'`;
async function runElevatedScript(body) {
  const file = path.join(app.getPath('temp'), `opl-admin-${Date.now()}.ps1`);
  const done = file + '.ok';
  fs.writeFileSync(file, `$ErrorActionPreference='Stop'\r\ntry {\r\n${body}\r\nSet-Content -Path ${psq(done)} -Value ok\r\n} catch { Set-Content -Path ${psq(done)} -Value $_.Exception.Message }\r\n`, 'utf8');
  try {
    await ps(`Start-Process powershell.exe -Verb RunAs -Wait -WindowStyle Hidden -ArgumentList '-NoProfile','-ExecutionPolicy','Bypass','-File',${psq(`"${file}"`)}`, 120000);
  } catch (err) {
    if (/cancel/i.test(err.message)) throw new Error('Cancelaste el permiso de administrador.');
    throw err;
  } finally {
    try { fs.unlinkSync(file); } catch {}
  }
  let res = '';
  try { res = fs.readFileSync(done, 'utf8').trim(); fs.unlinkSync(done); } catch {}
  if (res !== 'ok') throw new Error(res || 'Windows no confirmó el cambio.');
}
// acceso directo en el escritorio (lo crea el usuario normal, no el administrador)
function makeShortcut(target, args) {
  const lnk = path.join(app.getPath('desktop'), 'OPL Transfer.lnk');
  const cmd = `$s=(New-Object -ComObject WScript.Shell).CreateShortcut(${psq(lnk)}); $s.TargetPath=${psq(target)}; $s.Arguments=${psq(args)}; ` +
    `$s.IconLocation=${psq(process.execPath + ',0')}; $s.WorkingDirectory=${psq(path.dirname(process.execPath))}; $s.WindowStyle=7; $s.Description='OPL Transfer'; $s.Save()`;
  return ps(cmd);
}

ipcMain.handle('admin:status', async () => ({ isAdmin: await isAdmin(), task: await taskExists(), formatter: await formatTaskExists(), platform: process.platform }));

ipcMain.handle('admin:enable', async () => {
  if (process.platform !== 'win32') return { error: 'Solo funciona en Windows.' };
  try {
    await runElevatedScript([
      `$a = New-ScheduledTaskAction -Execute ${psq(process.execPath)} -WorkingDirectory ${psq(path.dirname(process.execPath))}`,
      `$p = New-ScheduledTaskPrincipal -UserId ${psq(`${process.env.USERDOMAIN}\\${process.env.USERNAME}`)} -LogonType Interactive -RunLevel Highest`,
      `$s = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -ExecutionTimeLimit ([TimeSpan]::Zero) -MultipleInstances Parallel`,
      `Register-ScheduledTask -TaskName ${psq(ADMIN_TASK)} -Action $a -Principal $p -Settings $s -Force | Out-Null`,
      formatInstallBody(),
    ].join('\r\n'));
    await makeShortcut(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe'), `/run /tn "${ADMIN_TASK}"`);
    log('INFO', 'tarea de administrador creada');
    return { ok: true };
  } catch (err) {
    log('ERROR', 'admin:enable', err);
    return { error: err.message };
  }
});

ipcMain.handle('admin:disable', async () => {
  try {
    await runElevatedScript(`Unregister-ScheduledTask -TaskName ${psq(ADMIN_TASK)} -Confirm:$false`);
    await makeShortcut(process.execPath, '');
    return { ok: true };
  } catch (err) {
    return { error: err.message };
  }
});

ipcMain.handle('admin:relaunch', async () => {
  if (!(await taskExists())) return { error: 'Primero activa la opción.' };
  // soltar el candado de "una sola ventana" antes, para que la nueva (administrador) pueda abrir
  app.releaseSingleInstanceLock();
  execFile('schtasks', ['/run', '/tn', ADMIN_TASK], { windowsHide: true }, () => setTimeout(() => app.exit(0), 500));
  return { ok: true };
});

// ======================================================================================
// Control desde el celular: página web propia con clave, servida por la app
// ======================================================================================
const http = require('http');
const os = require('os');
let remoteServer = null, remoteBlocker = null;
// sesiones del celular guardadas en disco (solo el hash del token): sobreviven a los reinicios por actualización
const sessionsFile = () => path.join(app.getPath('userData'), 'remote-sessions.json');
const tokHash = (t) => crypto.createHash('sha256').update(t).digest('hex');
const remoteSessions = {
  _m: null,
  load() { if (!this._m) { const o = readJson(sessionsFile(), {}); this._m = new Map(Object.entries(o).filter(([, e]) => e > Date.now())); } return this._m; },
  save() { try { writeJson(sessionsFile(), Object.fromEntries(this.load())); } catch {} },
  get(t) { return this.load().get(tokHash(t)); },
  set(t, exp) { this.load().set(tokHash(t), exp); this.save(); },
  delete(t) { if (t && this.load().delete(tokHash(t))) this.save(); },
  clear() { this.load().clear(); this.save(); },
};
const loginFails = new Map();     // ip → { n, until }
const remoteJob = { running: false, results: null, error: null, client: '', items: [], startedAt: 0 };

function hashPass(pass, salt = crypto.randomBytes(16).toString('hex')) {
  return `${salt}:${crypto.scryptSync(String(pass), salt, 32).toString('hex')}`;
}
function checkPass(pass, stored) {
  if (!stored || !stored.includes(':')) return false;
  const [salt, hash] = stored.split(':');
  const got = crypto.scryptSync(String(pass), salt, 32);
  const want = Buffer.from(hash, 'hex');
  return got.length === want.length && crypto.timingSafeEqual(got, want);
}
function lanUrls(port) {
  const out = [];
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list || []) if (a.family === 'IPv4' && !a.internal) out.push(`http://${a.address}:${port}`);
  }
  return out;
}
function readBody(req, max = 1 << 20) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', (c) => { size += c.length; if (size > max) { reject(new Error('muy grande')); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { reject(e); } });
    req.on('error', reject);
  });
}
function sendJson(res, code, obj, headers = {}) {
  const body = Buffer.from(JSON.stringify(obj));
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers });
  res.end(body);
}
function cookieToken(req) {
  const m = String(req.headers.cookie || '').match(/(?:^|;\s*)opl_t=([a-f0-9]{64})/);
  return m ? m[1] : null;
}
function authed(req) {
  const t = cookieToken(req);
  const exp = t && remoteSessions.get(t);
  if (!exp || exp < Date.now()) { if (t) remoteSessions.delete(t); return false; }
  return true;
}
const call = (name, ...args) => ipcHandlers[name]({ remote: true }, ...args);
const notifyDesktop = () => { try { if (win && !win.isDestroyed()) win.webContents.send('remote:changed'); } catch {} };

const STATIC = {
  '/': ['remote.html', 'text/html; charset=utf-8'],
  '/match.js': ['match.js', 'application/javascript; charset=utf-8'],
  '/sw.js': ['sw.js', 'application/javascript; charset=utf-8'],
  '/manifest.json': ['manifest.json', 'application/manifest+json'],
  '/icon-180.png': ['icon-180.png', 'image/png'],
  '/icon-192.png': ['icon-192.png', 'image/png'],
  '/icon-512.png': ['icon-512.png', 'image/png'],
};

// ---------- avisos al celular (Web Push) ----------
const webpush = require('./lib/webpush');
const pushFile = () => path.join(app.getPath('userData'), 'push-subs.json');
function vapidKeys() {
  const st = readSettings();
  const r = st.remote || {};
  if (r.vapid && r.vapid.publicKey && r.vapid.jwk) return r.vapid;
  const vapid = webpush.generateVapid();
  writeJson(settingsFile(), { ...st, remote: { ...r, vapid } });
  return vapid;
}
async function notifyPhone(title, body, tag = 'opl') {
  const subs = readJson(pushFile(), []);
  if (!subs.length) return;
  const vapid = vapidKeys();
  const keep = [];
  for (const sub of subs) {
    try {
      const code = await webpush.send(net.fetch, sub, { title, body, tag }, vapid, 'https://github.com/Richard282004/appps2');
      if (code === 404 || code === 410) { log('INFO', 'aviso: celular dado de baja'); continue; }
      if (code >= 400) log('WARN', `aviso: respuesta ${code}`);
    } catch (err) { log('WARN', 'aviso al celular', err); }
    keep.push(sub);
  }
  if (keep.length !== subs.length) writeJson(pushFile(), keep);
}

async function handleRemote(req, res) {
  const url = new URL(req.url, 'http://x');
  const p = url.pathname;
  let ip = req.socket.remoteAddress || '';
  // por el túnel todo llega desde 127.0.0.1: la IP real del celular viene en la cabecera de Cloudflare
  if (/^(::ffff:)?127\.0\.0\.1$|^::1$/.test(ip) && req.headers['cf-connecting-ip']) ip = String(req.headers['cf-connecting-ip']);
  try {
    if (req.method === 'GET' && STATIC[p]) {
      const [file, type] = STATIC[p];
      res.writeHead(200, { 'Content-Type': type, 'Cache-Control': 'no-store', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer' });
      return res.end(fs.readFileSync(path.join(__dirname, 'renderer', file)));
    }
    if (p === '/api/login' && req.method === 'POST') {
      const f = loginFails.get(ip);
      if (f && f.lockedUntil > Date.now()) return sendJson(res, 429, { error: 'Demasiados intentos. Espera unos minutos.' });
      const { password } = await readBody(req, 4096);
      if (!checkPass(password, readSettings().remote?.passHash)) {
        const n = (f && f.until > Date.now() ? f.n : 0) + 1; // intentos fallidos en los últimos 15 min
        loginFails.set(ip, { n: n >= 5 ? 0 : n, until: Date.now() + 15 * 60000, lockedUntil: n >= 5 ? Date.now() + 10 * 60000 : 0 });
        log('WARN', `remoto: clave incorrecta desde ${ip}`);
        return sendJson(res, 401, { error: 'Clave incorrecta' });
      }
      loginFails.delete(ip);
      const token = crypto.randomBytes(32).toString('hex');
      remoteSessions.set(token, Date.now() + 7 * 864e5);
      log('INFO', `remoto: sesión iniciada desde ${ip}`);
      return sendJson(res, 200, { ok: true }, { 'Set-Cookie': `opl_t=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=604800` });
    }
    if (!p.startsWith('/api/')) { res.writeHead(404); return res.end(); }
    if (!authed(req)) return sendJson(res, 401, { error: 'login' });
    if (req.method === 'POST' && req.headers['x-opl'] !== '1') return sendJson(res, 403, { error: 'origen' });

    const st = readSettings();
    if (p === '/api/logout') { remoteSessions.delete(cookieToken(req)); return sendJson(res, 200, { ok: true }, { 'Set-Cookie': 'opl_t=; Path=/; Max-Age=0' }); }
    if (p === '/api/state') {
      const usb = await call('usb:info', st.oplRoot);
      return sendJson(res, 200, { oplRoot: st.oplRoot, libraryDir: st.libraryDir, usb, transferring, job: { running: remoteJob.running, client: remoteJob.client, count: remoteJob.items.length } });
    }
    if (p === '/api/library') {
      const lib = await call('library:scan', st.libraryDir);
      if (lib.error) return sendJson(res, 200, lib);
      const custom = new Set(Object.keys(customCoverList()));
      const bad = new Set(st.badGames || []);
      const items = lib.items.map((it) => ({
        path: it.path, name: it.name, id: it.id, size: it.size, platform: it.platform, dvd: it.dvd, supported: it.supported, problem: it.problem,
        bad: bad.has(it.path), cover: it.id ? (custom.has(fileCoverKey(it.path)) ? fileCoverKey(it.path) : it.id) : null,
      }));
      return sendJson(res, 200, { items });
    }
    if (p.startsWith('/api/cover/')) {
      const key = decodeURIComponent(p.slice(11));
      if (!/^(f_[0-9a-f]+|S[A-Z]{3}_\d{3}\.\d{2})$/i.test(key)) { res.writeHead(404); return res.end(); }
      const buf = await coverData(key);
      if (!buf) { res.writeHead(404); return res.end(); }
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, max-age=86400' });
      return res.end(oplCoverJpeg(buf));
    }
    if (p === '/api/drives') return sendJson(res, 200, { drives: await call('drives:list') });
    if (p === '/api/usb' && req.method === 'POST') {
      const { root } = await readBody(req);
      const drives = await call('drives:list');
      if (!drives.some((d) => d.root === root)) return sendJson(res, 400, { error: 'Ese pendrive no está conectado' });
      writeJson(settingsFile(), { ...st, oplRoot: root });
      notifyDesktop();
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/disks') return sendJson(res, 200, await call('disks:list'));
    if (p === '/api/push/key') return sendJson(res, 200, { key: vapidKeys().publicKey });
    if (p === '/api/push/subscribe' && req.method === 'POST') {
      const { subscription: sub } = await readBody(req, 8192);
      if (!sub || !/^https:\/\//.test(sub.endpoint || '') || !sub.keys || !sub.keys.p256dh || !sub.keys.auth) return sendJson(res, 400, { error: 'suscripción inválida' });
      const subs = readJson(pushFile(), []).filter((x) => x.endpoint !== sub.endpoint);
      subs.push({ endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth }, at: Date.now() });
      writeJson(pushFile(), subs.slice(-5));
      log('INFO', 'aviso: celular suscrito');
      notifyPhone('🔔 Avisos activados', 'Te voy a avisar aquí cuando termine de pasar los juegos.', 'test');
      return sendJson(res, 200, { ok: true });
    }
    if (p === '/api/log') {
      let txt = '';
      try { txt = fs.readFileSync(logFile(), 'utf8'); } catch {}
      return sendJson(res, 200, { lines: txt.trim().split('\n').slice(-40).map((l) => l.slice(0, 400)) });
    }
    if (p === '/api/format' && req.method === 'POST') {
      const { number, size, label, mode } = await readBody(req);
      const r = await call('disks:format', Number(number), Number(size), String(label || 'PS2'), mode === 'clean' ? 'clean' : 'ps2');
      if (r.ok && r.mode !== 'clean') { writeJson(settingsFile(), { ...readSettings(), oplRoot: r.root }); notifyDesktop(); }
      return sendJson(res, 200, r);
    }
    if (p === '/api/transfer' && req.method === 'POST') {
      if (transferring || remoteJob.running) return sendJson(res, 409, { error: 'Ya hay una copia en curso' });
      const { paths, client } = await readBody(req);
      const lib = await call('library:scan', st.libraryDir);
      const wanted = new Set(paths || []);
      const items = (lib.items || []).filter((i) => wanted.has(i.path) && i.supported && i.id);
      if (!items.length) return sendJson(res, 400, { error: 'No hay juegos válidos marcados' });
      Object.assign(remoteJob, { running: true, results: null, error: null, client: String(client || '').slice(0, 60), items, startedAt: Date.now() });
      remoteLive.progress = null;
      const toDesktop = (d) => { try { if (win && !win.isDestroyed()) win.webContents.send('remote:transfer', d); } catch {} };
      // la ventana del PC muestra la misma copia que se lanzó desde el celular
      toDesktop({ phase: 'start', client: remoteJob.client, target: st.oplRoot, items: items.map((i) => ({ name: cleanName(i.name), path: i.path })) });
      call('transfer:start', items, st.oplRoot, { downloadCovers: st.downloadCovers !== false }).then(async (r) => {
        remoteJob.running = false;
        toDesktop({ phase: 'end', error: r.error || null, results: r.results || null });
        if (r.error) { remoteJob.error = r.error; return; }
        remoteJob.results = r.results;
        const done = items.filter((_, i) => r.results[i] && r.results[i].status === 'ok');
        if (done.length) {
          await call('orders:save', {
            id: `p${Date.now()}`, date: new Date().toISOString(), usb: st.oplRoot, client: remoteJob.client || 'Sin nombre (celular)',
            games: done.map((g) => ({ name: cleanName(g.name), id: g.id, size: g.size, platform: g.platform })), bytes: done.reduce((a, g) => a + g.size, 0),
          });
        }
        notifyDesktop();
      }).catch((e) => { remoteJob.running = false; remoteJob.error = e.message; log('ERROR', 'remoto: copia', e); });
      log('INFO', `remoto: copia iniciada (${items.length} juegos) → ${st.oplRoot}`);
      return sendJson(res, 200, { ok: true, count: items.length });
    }
    if (p === '/api/progress') {
      return sendJson(res, 200, {
        running: remoteJob.running || transferring, progress: remoteLive.progress, results: remoteJob.results, error: remoteJob.error,
        client: remoteJob.client, items: remoteJob.items.map((i) => ({ name: cleanName(i.name), size: i.size, platform: i.platform })),
      });
    }
    if (p === '/api/cancel' && req.method === 'POST') { await call('transfer:cancel'); return sendJson(res, 200, { ok: true }); }
    if (p === '/api/usb-delete' && req.method === 'POST') {
      const { file, dir } = await readBody(req);
      if (!['DVD', 'CD', 'POPS'].includes(dir) || /[\\/]/.test(file || '')) return sendJson(res, 400, { error: 'archivo inválido' });
      const target = path.join(st.oplRoot, dir, file);
      if (!fs.existsSync(target)) return sendJson(res, 404, { error: 'no existe' });
      await deleteUsbGame(st.oplRoot, { dir, file });
      notifyDesktop();
      return sendJson(res, 200, { ok: true });
    }
    return sendJson(res, 404, { error: 'no existe' });
  } catch (err) {
    log('ERROR', 'remoto', err);
    return sendJson(res, 500, { error: 'Error en el PC: ' + err.message });
  }
}

function startRemote() {
  const st = readSettings();
  const r = st.remote || {};
  stopRemote();
  if (!r.enabled || !r.passHash) { killTunnel(); return { ok: false }; }
  const port = Number(r.port) || 8765;
  remoteServer = http.createServer((req, res) => { handleRemote(req, res); });
  let tries = 0;
  remoteServer.on('error', (e) => {
    // al reabrir como administrador, la ventana anterior puede seguir cerrándose con el puerto tomado
    if (e.code === 'EADDRINUSE' && tries++ < 10) { setTimeout(() => remoteServer && remoteServer.listen(port, '0.0.0.0'), 1500); return; }
    log('ERROR', 'remoto: servidor', e); remoteServer = null;
  });
  remoteServer.listen(port, '0.0.0.0');
  if (r.keepAwake !== false) remoteBlocker = powerSaveBlocker.start('prevent-app-suspension');
  log('INFO', `remoto: escuchando en el puerto ${port}`);
  if (r.tunnel) startTunnel(port); else killTunnel();
  return { ok: true, port };
}
// el túnel NO se corta al cerrar o reiniciar la app (así el link no cambia con las actualizaciones);
// solo se corta al desactivarlo en ⚙
function stopRemote() {
  if (remoteServer) { try { remoteServer.close(); } catch {} remoteServer = null; }
  if (remoteBlocker !== null) { try { powerSaveBlocker.stop(remoteBlocker); } catch {} remoteBlocker = null; }
}

// ---- túnel de Cloudflare (acceso desde internet, sin abrir puertos del router) ----
let tunnelUrl = '', tunnelState = 'apagado';
const cloudflaredPath = () => path.join(app.getPath('userData'), 'bin', 'cloudflared.exe');
async function ensureCloudflared() {
  const f = cloudflaredPath();
  if (fs.existsSync(f) && fs.statSync(f).size > 5e6) return f;
  tunnelState = 'descargando cloudflared…';
  const res = await net.fetch('https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe');
  if (!res.ok) throw new Error(`No pude descargar cloudflared (HTTP ${res.status})`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f + '.tmp', Buffer.from(await res.arrayBuffer()));
  fs.renameSync(f + '.tmp', f);
  return f;
}
const tunnelFile = () => path.join(app.getPath('userData'), 'tunnel.json');
const tunnelLog = () => path.join(app.getPath('userData'), 'cloudflared.log');
let tunnelWatch = null, tunnelStarting = false, tunnelDetail = '';
// última línea de error de cloudflared, en palabras simples
function tunnelError() {
  let txt = '';
  try { txt = fs.readFileSync(tunnelLog(), 'utf8'); } catch { return 'cloudflared no arrancó (¿lo bloqueó el antivirus?)'; }
  const errs = txt.split(/\r?\n/).filter((l) => /\b(ERR|error|failed)\b/i.test(l));
  const last = (errs[errs.length - 1] || '').replace(/^\S+\s+(ERR|INF|WRN)\s+/, '').slice(0, 220);
  if (/429|Too Many Requests/i.test(last)) return 'Cloudflare dice que hay muchos intentos seguidos: se reintenta solo en unos minutos.';
  if (/no such host|dial tcp|timeout|i\/o timeout/i.test(last)) return 'Sin conexión a Cloudflare (revisa internet o el firewall).';
  return last || (txt.trim() ? 'cloudflared no entregó el link' : 'cloudflared no arrancó (¿lo bloqueó el antivirus?)');
}
function pidAlive(pid) { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } }
function isCloudflared(pid) {
  return new Promise((resolve) => execFile('tasklist', ['/FI', `PID eq ${Number(pid)}`, '/FO', 'CSV', '/NH'], { windowsHide: true },
    (err, out) => resolve(!err && /cloudflared/i.test(out || ''))));
}
function pushTunnel() { try { if (win && !win.isDestroyed()) win.webContents.send('remote:tunnel', tunnelUrl); } catch {} reportHub(); }
// avisar el link actual a la página Inicio (si está conectada), así siempre se entra desde ahí aunque cambie
let hubState = '';
async function reportHub() {
  const r = readSettings().remote || {};
  if (!r.hubUrl || !r.hubToken) { hubState = ''; return; }
  if (!tunnelUrl) { hubState = 'esperando el link del túnel…'; return; }
  try {
    const res = await net.fetch(`${r.hubUrl.replace(/\/+$/, '')}/api/opl`, {
      method: 'POST', headers: { Authorization: `Bearer ${r.hubToken}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: tunnelUrl, version: APP_VERSION }),
    });
    hubState = res.ok ? `✓ conectada (link enviado ${new Date().toLocaleTimeString('es-CL', { hour: '2-digit', minute: '2-digit' })})` : res.status === 401 ? '✕ el código no es válido' : `✕ error ${res.status}`;
  } catch (err) { hubState = '✕ no se pudo conectar: ' + err.message; }
  if (!/^✓/.test(hubState)) log('WARN', `página Inicio: ${hubState}`);
}
setInterval(reportHub, 30 * 60 * 1000);
async function startTunnel(port) {
  if (process.platform !== 'win32') { tunnelState = 'solo en Windows'; return; }
  if (tunnelStarting) return;
  tunnelStarting = true;
  try {
    // ¿quedó uno andando de antes (reinicio por actualización)? se reutiliza: mismo link
    const old = readJson(tunnelFile(), {});
    if (old.pid && old.port === port && old.url && pidAlive(old.pid) && (await isCloudflared(old.pid))) {
      tunnelUrl = old.url; tunnelState = 'activo';
      log('INFO', `remoto: túnel reutilizado ${tunnelUrl}`);
    } else {
      if (old.pid && pidAlive(old.pid) && (await isCloudflared(old.pid))) { try { process.kill(old.pid); } catch {} }
      const exe = await ensureCloudflared();
      tunnelState = 'conectando…'; tunnelUrl = ''; tunnelDetail = '';
      const fd = fs.openSync(tunnelLog(), 'w');
      const proc = spawn(exe, ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', `http://127.0.0.1:${port}`], { detached: true, stdio: ['ignore', fd, fd], windowsHide: true });
      proc.unref();
      fs.closeSync(fd);
      writeJson(tunnelFile(), { pid: proc.pid, port, url: '' });
      for (let i = 0; i < 90 && !tunnelUrl; i++) {
        await new Promise((r) => setTimeout(r, 1000));
        let txt = '';
        try { txt = fs.readFileSync(tunnelLog(), 'utf8'); } catch {}
        const m = txt.match(/https:\/\/[a-z0-9-]+\.trycloudflare\.com/);
        if (m) tunnelUrl = m[0];
        if (!pidAlive(proc.pid)) break;
      }
      if (!tunnelUrl) {
        tunnelState = 'no se pudo conectar (se reintenta solo)';
        tunnelDetail = tunnelError();
        log('WARN', `remoto: túnel sin link: ${tunnelDetail}`);
      }
      else { tunnelState = 'activo'; writeJson(tunnelFile(), { pid: proc.pid, port, url: tunnelUrl }); log('INFO', `remoto: túnel ${tunnelUrl}`); }
    }
    pushTunnel();
  } catch (err) {
    tunnelState = 'error: ' + err.message;
    log('ERROR', 'remoto: túnel', err);
  } finally {
    tunnelStarting = false;
  }
  // vigilante: si el túnel se cae, se levanta otro solo
  if (!tunnelWatch) tunnelWatch = setInterval(() => {
    const r = readSettings().remote || {};
    if (!r.enabled || !r.tunnel) return;
    const t = readJson(tunnelFile(), {});
    if (!tunnelStarting && (!t.pid || !pidAlive(t.pid) || !tunnelUrl)) { log('WARN', 'remoto: túnel caído, reconectando'); startTunnel(Number(r.port) || 8765); }
  }, 60000);
}
function killTunnel() {
  if (tunnelWatch) { clearInterval(tunnelWatch); tunnelWatch = null; }
  const t = readJson(tunnelFile(), {});
  if (t.pid && pidAlive(t.pid)) {
    if (process.platform === 'win32') execFile('taskkill', ['/PID', String(t.pid), '/F'], { windowsHide: true }, () => {});
    else { try { process.kill(t.pid); } catch {} }
  }
  try { fs.unlinkSync(tunnelFile()); } catch {}
  tunnelUrl = ''; tunnelState = 'apagado';
}
app.on('will-quit', () => stopRemote());

ipcMain.handle('remote:status', () => {
  const r = readSettings().remote || {};
  const port = Number(r.port) || 8765;
  return { hubUrl: r.hubUrl || '', hubLinked: !!(r.hubUrl && r.hubToken), hubState, enabled: !!r.enabled, hasPass: !!r.passHash, port, running: !!remoteServer, urls: lanUrls(port), tunnel: !!r.tunnel, tunnelUrl, tunnelState, tunnelDetail, keepAwake: r.keepAwake !== false, startWithWindows: !!r.startWithWindows };
});
ipcMain.handle('remote:retry', async () => {
  const r = readSettings().remote || {};
  if (!r.enabled || !r.tunnel) return { ok: false };
  killTunnel();
  await startTunnel(Number(r.port) || 8765);
  return { ok: true, url: tunnelUrl };
});
ipcMain.handle('remote:set', async (_e, opts) => {
  const st = readSettings();
  const r = { ...(st.remote || {}) };
  if (opts.password) {
    if (!/^\d{6,12}$/.test(String(opts.password))) return { error: 'La clave debe ser solo números, de 6 a 12 dígitos.' };
    r.passHash = hashPass(opts.password);
    remoteSessions.clear(); // cambia la clave: se cierran las sesiones abiertas
  }
  for (const k of ['enabled', 'tunnel', 'keepAwake']) if (k in opts) r[k] = !!opts[k];
  if ('hubUrl' in opts) {
    let u = String(opts.hubUrl || '').trim();
    if (u && !/^https:\/\//i.test(u)) u = 'https://' + u.replace(/^http:\/\//i, '');
    try { r.hubUrl = u ? new URL(u).origin : ''; } catch { return { error: 'El link de Inicio no es válido.' }; }
    r.hubToken = String(opts.hubToken || '').trim();
    if (r.hubUrl && !/^[a-f0-9]{48}$/.test(r.hubToken)) return { error: 'El código debe ser el que te dio Inicio (48 letras y números).' };
    writeJson(settingsFile(), { ...st, remote: r });
    await reportHub();
    return { ok: true, hubState };
  }
  if ('port' in opts) r.port = Math.min(65000, Math.max(1024, Number(opts.port) || 8765));
  if (r.enabled && !r.passHash) return { error: 'Primero pon una clave.' };
  if ('startWithWindows' in opts) {
    r.startWithWindows = !!opts.startWithWindows;
    const useTask = await taskExists();
    app.setLoginItemSettings(useTask
      ? { openAtLogin: r.startWithWindows, path: path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'schtasks.exe'), args: ['/run', '/tn', ADMIN_TASK] }
      : { openAtLogin: r.startWithWindows, path: process.execPath, args: [] });
  }
  writeJson(settingsFile(), { ...st, remote: r });
  startRemote();
  return { ok: true };
});
