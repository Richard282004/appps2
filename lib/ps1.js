// Soporte de juegos en BIN/CUE: PS1 (POPStarter) y PS2 en formato CD.
const fs = require('fs');
const fsp = require('fs/promises');
const path = require('path');
const { readDiscInfo, idFromName } = require('./iso');

const SECTOR = 2352;

function msfToFrames(msf) {
  const [m, s, f] = msf.split(':').map(Number);
  return (m * 60 + s) * 75 + f;
}
function framesToMsf(fr) {
  const m = Math.floor(fr / 4500), s = Math.floor((fr % 4500) / 75), f = fr % 75;
  return [m, s, f].map((x) => String(x).padStart(2, '0')).join(':');
}

// Lee un .cue → [{ file, path, tracks: [{ num, mode, pregap, indexes: [{ n, frames }] }] }]
function parseCue(cuePath) {
  const dir = path.dirname(cuePath);
  const text = fs.readFileSync(cuePath, 'latin1');
  const files = [];
  let cur = null, track = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    let m;
    if ((m = line.match(/^FILE\s+"?(.+?)"?\s+(BINARY|MOTOROLA|WAVE|MP3|AIFF)\s*$/i))) {
      let file = m[1];
      let full = path.join(dir, file);
      // a veces el .cue apunta a un nombre distinto al real: buscar ignorando mayúsculas
      if (!fs.existsSync(full)) {
        const hit = fs.readdirSync(dir).find((x) => x.toLowerCase() === path.basename(file).toLowerCase());
        if (hit) full = path.join(dir, hit);
      }
      cur = { file, path: full, tracks: [] };
      files.push(cur);
    } else if ((m = line.match(/^TRACK\s+(\d+)\s+(\S+)/i)) && cur) {
      track = { num: Number(m[1]), mode: m[2].toUpperCase(), indexes: [], pregap: 0 };
      cur.tracks.push(track);
    } else if ((m = line.match(/^INDEX\s+(\d+)\s+(\d+:\d+:\d+)/i)) && track) {
      track.indexes.push({ n: Number(m[1]), frames: msfToFrames(m[2]) });
    } else if ((m = line.match(/^PREGAP\s+(\d+:\d+:\d+)/i)) && track) {
      track.pregap = msfToFrames(m[1]);
    }
  }
  return files;
}

// Describe un juego bin/cue: archivos, tamaño, ID y plataforma
function describeDisc(filePath) {
  const ext = path.extname(filePath).toLowerCase();
  let files;
  if (ext === '.cue') {
    files = parseCue(filePath);
    if (!files.length) return { error: 'El .cue no apunta a ningún .bin' };
    const missing = files.filter((f) => !fs.existsSync(f.path));
    if (missing.length) return { error: `Falta ${path.basename(missing[0].file)}` };
  } else {
    // .bin suelto: una sola pista de datos
    files = [{ file: path.basename(filePath), path: filePath, tracks: [{ num: 1, mode: 'MODE2/2352', indexes: [{ n: 1, frames: 0 }], pregap: 0 }] }];
  }
  const size = files.reduce((a, f) => a + fs.statSync(f.path).size, 0);
  const info = readDiscInfo(files[0].path) || {};
  const id = info.id || idFromName(path.basename(filePath));
  return { files, size, id, platform: info.platform || null, dataOffset: info.dataOffset, sectorSize: info.sectorSize };
}

// Arma un .cue de un solo .bin (une las pistas si vienen separadas). Devuelve rutas a usar con cue2pops.
async function prepareSingleBin(disc, tmpDir, onProgress) {
  const { files } = disc;
  await fsp.mkdir(tmpDir, { recursive: true });
  let binPath, offsets = [0];
  if (files.length === 1) {
    binPath = files[0].path;
  } else {
    binPath = path.join(tmpDir, 'disc.bin');
    const out = fs.createWriteStream(binPath);
    let done = 0;
    const total = disc.size;
    for (let i = 0; i < files.length; i++) {
      if (i > 0) offsets.push(offsets[i - 1] + fs.statSync(files[i - 1].path).size / SECTOR);
      await new Promise((res, rej) => {
        const r = fs.createReadStream(files[i].path, { highWaterMark: 4 << 20 });
        r.on('data', (c) => { done += c.length; if (onProgress) onProgress(done / total); });
        r.on('error', rej);
        r.on('end', res);
        r.pipe(out, { end: false });
      });
    }
    await new Promise((res) => out.end(res));
  }
  const binName = path.basename(binPath);
  const lines = [`FILE "${binName}" BINARY`];
  files.forEach((f, i) => {
    for (const t of f.tracks) {
      lines.push(`  TRACK ${String(t.num).padStart(2, '0')} ${t.mode}`);
      if (t.pregap) lines.push(`    PREGAP ${framesToMsf(t.pregap)}`);
      for (const ix of t.indexes) lines.push(`    INDEX ${String(ix.n).padStart(2, '0')} ${framesToMsf(ix.frames + Math.round(offsets[i]))}`);
    }
  });
  // cue2pops lee el .bin desde la carpeta del .cue: el .cue temporal va junto al .bin
  // (así no se copian cientos de MB cuando el juego ya viene en un solo .bin)
  const cuePath = path.join(path.dirname(binPath), `opltransfer-${process.pid}-${Date.now()}.cue`);
  await fsp.writeFile(cuePath, lines.join('\r\n') + '\r\n');
  return { cuePath, binPath, merged: files.length > 1 };
}

// PS2 en BIN: extraer los 2048 bytes de datos de cada sector de la pista 1 → ISO que OPL lee
async function ps2BinToIso(disc, dest, onProgress, isCancelled) {
  const first = disc.files[0];
  const t1 = first.tracks[0];
  const next = first.tracks[1];
  const binSize = fs.statSync(first.path).size;
  const sectors = next && next.indexes.length ? next.indexes[0].frames : Math.floor(binSize / SECTOR);
  const off = disc.dataOffset ?? (t1.mode.startsWith('MODE1') ? 16 : 24);
  const fd = await fsp.open(first.path, 'r');
  const out = await fsp.open(dest, 'w');
  try {
    const CH = 512;
    const buf = Buffer.alloc(CH * SECTOR);
    const obuf = Buffer.alloc(CH * 2048);
    for (let s = 0; s < sectors; s += CH) {
      if (isCancelled && isCancelled()) throw new Error('cancelado');
      const n = Math.min(CH, sectors - s);
      const { bytesRead } = await fd.read(buf, 0, n * SECTOR, s * SECTOR);
      const got = Math.floor(bytesRead / SECTOR);
      for (let i = 0; i < got; i++) buf.copy(obuf, i * 2048, i * SECTOR + off, i * SECTOR + off + 2048);
      await out.write(obuf, 0, got * 2048);
      if (onProgress) onProgress((s + n) / sectors, (s + n) * SECTOR);
      if (got < n) break;
    }
  } finally {
    await fd.close();
    await out.close();
  }
}

// Busca dentro de la carpeta del kit los archivos de POPStarter
function findKit(dir) {
  const found = {};
  function walk(d, depth) {
    let ents = [];
    try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const full = path.join(d, e.name);
      const up = e.name.toUpperCase();
      if (e.isDirectory()) {
        if (up === 'ARTE' || up === 'ART') found.art = found.art || full;
        if (up === 'PSXGAMESIDS') found.ids = found.ids || full;
        if (depth < 4) walk(full, depth + 1);
        continue;
      }
      if (up === 'POPS_IOX.PAK') found.pak = found.pak || full;
      else if (/^CUE2POPS.*\.EXE$/.test(up)) found.cue2pops = found.cue2pops || full;
      else if (/^POPSTARTER.*\.ELF$/.test(up)) {
        // preferir la versión más nueva (r13 / 2019)
        if (!found.elf || /2019|R13/.test(up)) found.elf = full;
      }
    }
  }
  if (dir && fs.existsSync(dir)) walk(dir, 0);
  found.ok = !!(found.pak && found.elf && found.cue2pops);
  return found;
}

// Nombre del juego según la base del kit (SCUS_941.03 → SCUS-94103.ini)
function kitGameName(kit, id) {
  if (!kit || !kit.ids || !id) return null;
  const f = path.join(kit.ids, `${id.replace('_', '-').replace('.', '')}.ini`);
  try {
    const m = fs.readFileSync(f, 'utf8').match(/GAMENAME\s*=\s*(.+)/i);
    return m ? m[1].trim() : null;
  } catch { return null; }
}
function kitCover(kit, id) {
  if (!kit || !kit.art || !id) return null;
  for (const ext of ['jpg', 'png']) {
    const f = path.join(kit.art, `${id}_COV.${ext}`);
    if (fs.existsSync(f)) return f;
  }
  return null;
}

module.exports = { parseCue, describeDisc, prepareSingleBin, ps2BinToIso, findKit, kitGameName, kitCover, msfToFrames, framesToMsf };
