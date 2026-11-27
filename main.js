// Arranque: carga la versión más nueva disponible (actualización descargada o la incluida).
// Las actualizaciones viven en %APPDATA%\OPL Transfer\updates y nunca tocan archivos del programa.
const { app } = require('electron');
const path = require('path');
const fs = require('fs');

const bundledVersion = require('./package.json').version;

function newer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < 3; i++) { if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) > (pb[i] || 0); }
  return false;
}

let root = __dirname;
try {
  const dir = path.join(app.getPath('userData'), 'updates');
  const cur = JSON.parse(fs.readFileSync(path.join(dir, 'current.json'), 'utf8'));
  const candidate = path.join(dir, cur.file);
  if (newer(cur.version, bundledVersion) && fs.existsSync(path.join(candidate, 'app-main.js'))) root = candidate;
} catch {}

global.__appRoot = root;
global.__bundledRoot = __dirname;
try {
  require(path.join(root, 'app-main.js'));
} catch (err) {
  if (root === __dirname) throw err;
  // la actualización falló al cargar: volver a la versión incluida
  global.__appRoot = __dirname;
  global.__updateLoadError = String(err && err.stack || err);
  require(path.join(__dirname, 'app-main.js'));
}
