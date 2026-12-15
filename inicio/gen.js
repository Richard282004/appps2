// Genera src/page.js a partir de page.html e icon.b64 (correr después de editar la página: node gen.js)
const fs = require('fs');
const html = fs.readFileSync(__dirname + '/page.html', 'utf8');
const icon = fs.readFileSync(__dirname + '/icon.b64', 'utf8').trim();
fs.writeFileSync(__dirname + '/src/page.js', `// generado por gen.js — no editar a mano\nexport const PAGE = ${JSON.stringify(html)};\nexport const ICON_B64 = ${JSON.stringify(icon)};\n`);
console.log('src/page.js listo');
