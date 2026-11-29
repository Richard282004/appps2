// Lee el ID de un juego de PS2 desde el SYSTEM.CNF dentro del ISO (ISO9660).
const fs = require('fs');

const ID_RE = /(S[CL][A-Z]{2})[_-](\d{3})\.?(\d{2})/i;

function normalizeId(m) {
  return `${m[1].toUpperCase()}_${m[2]}.${m[3]}`;
}

function idFromName(name) {
  const m = name.match(ID_RE);
  return m ? normalizeId(m) : null;
}

function readAt(fd, pos, len) {
  const buf = Buffer.alloc(len);
  const n = fs.readSync(fd, buf, 0, len, pos);
  return buf.subarray(0, n);
}

// Detecta el formato de sector: ISO normal (2048) o imagen raw (2352, modo 1 o 2)
function detectLayout(fd) {
  const layouts = [
    { size: 2048, offset: 0 },
    { size: 2352, offset: 16 },
    { size: 2352, offset: 24 },
  ];
  for (const l of layouts) {
    const pvd = readAt(fd, 16 * l.size + l.offset, 8);
    if (pvd.length >= 6 && pvd[0] === 1 && pvd.toString('ascii', 1, 6) === 'CD001') return l;
  }
  return null;
}

function readSectors(fd, layout, lba, length) {
  if (layout.size === 2048) return readAt(fd, lba * 2048, length);
  const out = Buffer.alloc(length);
  let done = 0;
  let sector = lba;
  while (done < length) {
    const chunk = readAt(fd, sector * layout.size + layout.offset, Math.min(2048, length - done));
    chunk.copy(out, done);
    done += chunk.length;
    if (chunk.length === 0) break;
    sector++;
  }
  return out.subarray(0, done);
}

function readGameId(filePath) {
  const r = readDiscInfo(filePath);
  return r ? r.id : null;
}

// Lee SYSTEM.CNF: ID del juego y si es de PS1 (BOOT =) o PS2 (BOOT2 =)
function readDiscInfo(filePath) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    const layout = detectLayout(fd);
    if (!layout) return null;
    const pvd = readSectors(fd, layout, 16, 2048);
    const root = pvd.subarray(156, 156 + 34);
    const rootLba = root.readUInt32LE(2);
    const rootLen = root.readUInt32LE(10);
    const dir = readSectors(fd, layout, rootLba, Math.min(rootLen, 64 * 2048));

    let i = 0;
    while (i < dir.length) {
      const recLen = dir[i];
      if (recLen === 0) {
        i = (Math.floor(i / 2048) + 1) * 2048; // siguiente sector
        continue;
      }
      const nameLen = dir[i + 32];
      const name = dir.toString('ascii', i + 33, i + 33 + nameLen).toUpperCase();
      if (name.startsWith('SYSTEM.CNF')) {
        const lba = dir.readUInt32LE(i + 2);
        const len = dir.readUInt32LE(i + 10);
        const cnf = readSectors(fd, layout, lba, Math.min(len, 4096)).toString('ascii');
        const m = cnf.match(ID_RE);
        const platform = /BOOT2\s*=/i.test(cnf) ? 'ps2' : /BOOT\s*=/i.test(cnf) ? 'ps1' : null;
        return { id: m ? normalizeId(m) : null, platform, sectorSize: layout.size, dataOffset: layout.offset };
      }
      i += recLen;
    }
    return null;
  } catch {
    return null;
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
}

// Los DVD de PS2 traen descriptores UDF (BEA01/NSR02); los CD son ISO9660 puro
function isDvdImage(filePath, size) {
  let fd;
  try {
    fd = fs.openSync(filePath, 'r');
    for (let s = 16; s < 32; s++) {
      const tag = readAt(fd, s * 2048 + 1, 5).toString('ascii');
      if (tag === 'BEA01' || tag === 'NSR02' || tag === 'NSR03') return true;
    }
  } catch {} finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
  }
  return size > 750 * 1024 * 1024;
}

module.exports = { readGameId, readDiscInfo, idFromName, isDvdImage, ID_RE };
