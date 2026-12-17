const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
// tamaños como los muestra Windows (1 GB = 1024³ bytes), así coincide con el Explorador
const gb = (b) => (b == null ? '—' : b >= 1024 ** 3 ? `${(b / 1024 ** 3).toFixed(2)} GB` : `${Math.round(b / 1024 ** 2)} MB`);

let settings = {};
let view = 'list';
let customCovers = {};
let psxCovers = {}; // carátulas de PS1 del kit
let ps1Ids = new Set();
const coverUrl = (id) => !id ? null : customCovers[id] ? customCovers[id] : psxCovers[id] ? psxCovers[id] : ps1Ids.has(id) ? null : `https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/${id.replace('_', '-').replace('.', '')}.jpg`;
const platLabel = (it) => !it.supported ? '' : it.platform === 'ps1' ? 'PS1' : it.platform === 'ps2cd' ? 'CD·bin' : it.dvd ? 'DVD' : 'CD';
let library = [];
let usb = { games: [] };
const selected = new Set();

function usbIds() { return new Set(usb.games.map((g) => g.id).filter(Boolean)); }

const badSet = () => new Set(settings.badGames || []);
let dupIds = new Map();   // "id|tamaño" → cuántos (copias reales del mismo juego)
let sharedIds = new Map(); // id → cuántos juegos distintos lo usan (mods, ports, emuladores)
// misma clave que usa la app para la carátula de un archivo puntual
function fileKey(p) {
  let h = 5381;
  for (const ch of String(p).toLowerCase()) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;
  return `f_${h.toString(16)}`;
}
const coverKeyOf = (it) => (it.id && (sharedIds.get(it.id) || 0) > 1 ? fileKey(it.path) : it.id);
const coverFor = (it) => customCovers[fileKey(it.path)] || coverUrl(it.id);
// ¿este juego ya está en el pendrive? Si varios comparten ID, también tiene que calzar el nombre
function onUsb(it) {
  if (!it.id || !usbIds().has(it.id)) return false;
  if ((sharedIds.get(it.id) || 0) < 2) return true;
  const mine = GameMatcher.norm(it.name).slice(0, 20);
  return usb.games.some((g) => g.id === it.id && GameMatcher.norm(g.file.replace(/^S[A-Z]{3}_\d{3}\.\d{2}\./, '').replace(/\.(iso|vcd)$/i, '')).startsWith(mine.slice(0, 12)));
}
let hot = new Map(); // id → { score, total, rank }
let stats = { games: [], missing: [] };
async function loadStats() {
  const r = await window.api.statsGet().catch(() => null);
  stats = r && Array.isArray(r.games) ? r : { games: [], missing: [] };
  hot = new Map(stats.games.map((g, i) => [g.key, { ...g, rank: i + 1 }]));
}
function status(item) {
  if (!item.supported) return { cls: 'bad', text: item.problem || `Convertir a ISO (${item.ext})`, pick: false };
  if (!item.id) return { cls: 'bad', text: 'Sin ID', pick: false };
  if (badSet().has(item.path)) return { cls: 'warnbad', text: '⚠ No funciona bien', pick: true };
  if (onUsb(item)) return { cls: 'ok', text: 'En el pendrive', pick: true };
  if ((dupIds.get(`${item.id}|${item.size}`) || 0) > 1) return { cls: 'dup', text: 'Repetido en el PC', pick: true };
  const h = hot.get(item.id);
  if (h && h.rank <= 10) return { cls: 'hot', text: `🔥 Top ${h.rank}`, pick: true };
  return { cls: '', text: '', pick: true };
}

function visibleItems() {
  const q = $('search').value.trim().toLowerCase();
  const f = $('filter').value;
  return library.filter((it) => {
    if (q && !(`${it.name} ${it.file} ${it.id || ''}`.toLowerCase().includes(q))) return false;
    const st = status(it);
    if (f === 'sel') return selected.has(it.path);
    if (f === 'new') return st.pick && st.cls !== 'ok';
    if (f === 'usb') return st.cls === 'ok';
    if (f === 'bad') return st.cls === 'bad' || st.cls === 'warnbad';
    if (f === 'hot') return (hot.get(it.id)?.score || 0) > 0;
    if (f === 'ps1') return it.platform === 'ps1';
    if (f === 'ps2') return it.platform !== 'ps1';
    return true;
  });
}

function renderLibrary() {
  const items = visibleItems();
  const so = $('sort').value;
  if (so === 'size') items.sort((a, b) => b.size - a.size);
  else if (so === 'sizeAsc') items.sort((a, b) => a.size - b.size);
  if (so === 'hot' || $('filter').value === 'hot') items.sort((a, b) => (hot.get(b.id)?.score || 0) - (hot.get(a.id)?.score || 0));
  $('libCount').textContent = `${items.length} de ${library.length} juegos · ${selected.size} marcados`;
  selButton();
  if (!items.length) { $('libList').innerHTML = `<div class="empty">${$('filter').value === 'sel' ? 'Todavía no marcas ningún juego.' : 'No hay juegos que coincidan.'}</div>`; return; }
  const grid = view === 'grid';
  $('libList').classList.toggle('grid', grid);
  $('libList').innerHTML = items.map((it) => {
    const st = status(it);
    const sel = selected.has(it.path);
    const url = coverFor(it);
    if (grid) {
      return `<div class="card-g ${sel ? 'sel' : ''} ${st.pick ? '' : 'disabled'}" data-path="${esc(it.path)}" title="${esc(it.file)}">
        <div class="img">
          <div class="ph">${esc(it.name)}</div>
          ${url ? `<img loading="lazy" src="${url}" alt="" />` : ''}
          <span class="chk">✓</span>
          ${st.text ? `<span class="badge ${st.cls}">${esc(st.text)}</span>` : ''}
        </div>
        <div class="t">${esc(it.name)}</div>
        <div class="m">${platLabel(it) ? platLabel(it) + ' · ' : ''}${gb(it.size)}${inPack(it) ? ' · 🎁' : ''}</div>
      </div>`;
    }
    const sub = it.folder || it.file !== `${it.name}${it.ext}` ? `<small>${esc(it.folder ? `${it.folder}\\${it.file}` : it.file)}</small>` : '';
    return `<div class="item ${sel ? 'sel' : ''} ${st.pick ? '' : 'disabled'}" data-path="${esc(it.path)}">
      <input type="checkbox" ${sel ? 'checked' : ''} ${st.pick ? '' : 'disabled'} tabindex="-1" />
      ${url ? `<img class="cover" loading="lazy" src="${url}" alt="" />` : `<span class="cover ph">?</span>`}
      <div class="name"><b>${esc(it.name)}</b>${sub}</div>
      <span class="mono">${esc(it.id || '')}</span>
      <span class="tag ${it.platform === 'ps1' ? 'ps1' : 'cd'}">${platLabel(it)}${inPack(it) ? ' 🎁' : ''}</span>
      <span class="mono right">${gb(it.size)}</span>
      ${st.text ? `<span class="tag ${st.cls}">${esc(st.text)}</span>` : '<span></span>'}
    </div>`;
  }).join('');
}

// botón "✓ Marcados (N)": muestra solo lo marcado; otro clic vuelve a todos
let prevFilter = 'all';
function selButton() {
  const b = $('onlySelBtn');
  b.textContent = `✓ Marcados (${selected.size})`;
  b.classList.toggle('on', $('filter').value === 'sel');
}
$('onlySelBtn').onclick = () => {
  if ($('filter').value === 'sel') $('filter').value = prevFilter === 'sel' ? 'all' : prevFilter;
  else { prevFilter = $('filter').value; $('filter').value = 'sel'; }
  renderLibrary();
};

function renderUsb() {
  $('fsType').textContent = usb.error ? 'No conectado' : (usb.fsType || 'Desconocido');
  const fat = /FAT32/i.test(usb.fsType || '');
  const missing = usb.missing || [];
  $('dirsState').textContent = usb.error ? '—' : missing.length ? `Faltan: ${missing.join(', ')}` : 'Listas ✓';
  $('dirsState').style.color = missing.length && !usb.error ? 'var(--warn)' : '';
  if (usb.fsType && !/FAT32|exFAT/i.test(usb.fsType)) setMsg(`El pendrive está en ${usb.fsType}. La PS2 con OPL necesita exFAT (o FAT32).`, true);
  const selItems = library.filter((i) => selected.has(i.path));
  const selBytes = selItems.reduce((s, i) => s + i.size, 0);
  if (usb.total) {
    const used = usb.total - usb.free;
    $('spaceBar').style.width = `${(used / usb.total) * 100}%`;
    $('selBar').style.left = `${(used / usb.total) * 100}%`;
    $('selBar').style.width = `${Math.min(selBytes, usb.free) / usb.total * 100}%`;
    $('spaceText').textContent = `Libre: ${gb(usb.free)} de ${gb(usb.total)}`;
    $('spaceBar').parentElement.classList.toggle('over', selBytes > usb.free);
  } else {
    $('spaceText').textContent = usb.error || '—';
  }
  $('selText').textContent = selBytes ? `Seleccionado: ${gb(selBytes)}` : '';

  const big = fat ? selItems.filter((i) => i.size > 4294967295).length : 0;
  const ps1Sel = selItems.filter((i) => i.platform === 'ps1').length;
  const badSel = selItems.filter((i) => badSet().has(i.path));
  if (badSel.length) setMsg(`⚠ Marcaste ${badSel.length} que no funciona${badSel.length > 1 ? 'n' : ''} bien: ${badSel.slice(0, 3).map((i) => Catalog.displayName(i.name)).join(', ')}${badSel.length > 3 ? '…' : ''}`, true);
  if (ps1Sel && !kitOk) setMsg(`Marcaste ${ps1Sel} de PS1: configura el kit de POPStarter en ⚙ para poder pasarlos.`, true);
  else if (ps1Sel && /exFAT/i.test(usb.fsType || '')) setMsg(`PS1 en exFAT: la memory card de la consola necesita los .IRX del kit.`);
  const n = selItems.length;
  $('transferBtn').textContent = `Pasar ${n} juego${n === 1 ? '' : 's'}${selBytes ? ` (${gb(selBytes)})` : ''}`;
  $('transferBtn').disabled = !n || !!usb.error || (usb.free != null && selBytes > usb.free);
  $('queueAddBtn').disabled = !n;
  $('confirmCopyBtn').disabled = !n;
  if (big) setMsg(`${big} juego(s) pesan más de 4 GB y el pendrive está en FAT32: se van a saltar. Formatea en exFAT para pasarlos.`, true);

  $('usbCount').textContent = usb.games.length ? `(${usb.games.length})` : '';
  $('usbList').innerHTML = usb.games.length
    ? usb.games.sort((a, b) => a.file.localeCompare(b.file)).map((g, i) => `
      <div class="usbItem" data-id="${esc(g.id || '')}" data-name="${esc(g.file.replace(/^S[A-Z]{3}_\d{3}\.\d{2}\./, '').replace(/\.(iso|vcd)$/i, ''))}" title="${esc(g.dir)}\\${esc(g.file)}">
        ${g.id ? `<img loading="lazy" src="${coverUrl(g.id)}" alt="" />` : '<span class="mini"></span>'}
        <span class="dot ${g.cover ? 'ok' : ''}" title="${g.cover ? 'Con carátula' : 'Sin carátula'}"></span>
        <span class="n">${esc(g.file.replace(/^S[A-Z]{3}_\d{3}\.\d{2}\./, '').replace(/\.(iso|vcd)$/i, ''))}</span>
        <button class="del" data-i="${i}" title="Borrar del pendrive">✕</button>
      </div>`).join('')
    : `<div class="empty">${usb.error ? esc(usb.error) : 'Sin juegos todavía'}</div>`;
}

function setMsg(t, err = false) { $('msg').textContent = t; $('msg').classList.toggle('err', err); }
function toast(t, type = '') {
  const el = document.createElement('div');
  el.className = `toast ${type}`;
  el.textContent = t;
  $('toasts').appendChild(el);
  setTimeout(() => { el.style.transition = 'opacity .3s'; el.style.opacity = '0'; setTimeout(() => el.remove(), 300); }, 4500);
}
// carátula que no existe → se queda el texto de respaldo
document.addEventListener('error', (e) => {
  const img = e.target;
  if (img.tagName !== 'IMG' || img.closest('.brand')) return;
  if (img.classList.contains('cover')) { const ph = document.createElement('span'); ph.className = 'cover ph'; ph.textContent = '?'; img.replaceWith(ph); }
  else img.remove();
}, true);

async function loadAll() {
  $('libPath').textContent = settings.libraryDir;
  $('usbPath').textContent = settings.oplRoot;
  $('optCovers').checked = settings.downloadCovers !== false;
  $('libList').innerHTML = '<div class="empty">Leyendo juegos (la primera vez puede tardar un poco)…</div>';
  const packDir = settings.ps1PackDir;
  const [lib, u, pk] = await Promise.all([
    window.api.scanLibrary(settings.libraryDir),
    window.api.usbInfo(settings.oplRoot),
    packDir ? window.api.scanLibrary(packDir) : Promise.resolve(null),
  ]);
  usb = u.error ? { games: [], error: u.error } : u;
  if (lib.error) { library = []; $('libList').innerHTML = `<div class="empty">${esc(lib.error)}</div>`; }
  else {
    library = lib.items;
    // juegos de la carpeta del pack regalo: se suman a la biblioteca marcados como pack
    if (pk && pk.items) {
      const byPath = new Map(library.map((x) => [x.path, x]));
      for (const it of pk.items) {
        if (byPath.has(it.path)) byPath.get(it.path).fromPack = true;
        else { it.fromPack = true; library.push(it); }
      }
      library.sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
    }
    packError = pk && pk.error ? pk.error : null;
    dupIds = new Map(); sharedIds = new Map();
    for (const i of library) {
      if (!i.id) continue;
      const k = `${i.id}|${i.size}`;
      dupIds.set(k, (dupIds.get(k) || 0) + 1);
      if (dupIds.get(k) === 1) sharedIds.set(i.id, (sharedIds.get(i.id) || 0) + 1);
    }
    ps1Ids = new Set(library.filter((i) => i.platform === 'ps1' && i.id).map((i) => i.id));
    psxCovers = ps1Ids.size ? ((await window.api.kitCovers([...ps1Ids]).catch(() => null)) || {}) : {};
    renderLibrary();
  }
  for (const p of [...selected]) if (!library.some((i) => i.path === p)) selected.delete(p);
  renderUsb();
}

async function refreshUsb() {
  const u = await window.api.usbInfo(settings.oplRoot);
  usb = u.error ? { games: [], error: u.error } : u;
  renderUsb(); renderLibrary();
}

async function save() { await window.api.setSettings(settings); }

// ---------- eventos ----------
$('libList').addEventListener('click', (e) => {
  const row = e.target.closest('.item, .card-g');
  if (!row || row.classList.contains('disabled')) return;
  const p = row.dataset.path;
  selected.has(p) ? selected.delete(p) : selected.add(p);
  const on = selected.has(p);
  row.classList.toggle('sel', on);
  const cb = row.querySelector('input[type=checkbox]');
  if (cb) cb.checked = on;
  $('libCount').textContent = $('libCount').textContent.replace(/\d+ marcados/, `${selected.size} marcados`);
  selButton();
  renderUsb();
});
function setView(v) {
  view = v;
  document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.view === v));
  settings.view = v; save(); renderLibrary();
}
$('viewSeg').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) setView(b.dataset.view); });
$('search').addEventListener('input', renderLibrary);
$('filter').addEventListener('change', renderLibrary);
$('sort').addEventListener('change', renderLibrary);
document.addEventListener('keydown', (e) => {
  if (e.ctrlKey && e.key.toLowerCase() === 'f') { e.preventDefault(); $('search').focus(); $('search').select(); }
  if (e.key === 'Escape') { if (document.activeElement === $('search')) { $('search').value = ''; renderLibrary(); } $('drivesModal').classList.add('hidden'); $('settingsModal').classList.add('hidden'); if (!$('fmtCancel').disabled) $('formatModal').classList.add('hidden'); if (document.activeElement !== $('impText')) $('importModal').classList.add('hidden'); $('ordersModal').classList.add('hidden'); $('queueModal').classList.add('hidden'); $('rankModal').classList.add('hidden'); $('packModal').classList.add('hidden'); const z = document.querySelector('.zoom'); if (z) z.remove(); else $('catModal').classList.add('hidden'); }
});
$('selAll').onclick = () => { visibleItems().forEach((i) => status(i).pick && status(i).cls !== 'ok' && selected.add(i.path)); renderLibrary(); renderUsb(); };
$('selNone').onclick = () => { selected.clear(); renderLibrary(); renderUsb(); };
$('refreshBtn').onclick = loadAll;

$('libBtn').onclick = async () => {
  const d = await window.api.pickFolder(settings.libraryDir);
  if (d) { settings.libraryDir = d; await save(); loadAll(); }
};
async function setUsbRoot(d) {
  settings.oplRoot = /[\\/](DVD|CD)[\\/]?$/i.test(d) ? d.replace(/[\\/](DVD|CD)[\\/]?$/i, '\\') : d;
  await save(); return loadAll();
}
$('usbBtn').onclick = async () => {
  $('drivesModal').classList.remove('hidden');
  $('drivesList').innerHTML = '<div class="empty">Buscando unidades…</div>';
  const drives = await window.api.listDrives();
  $('drivesList').innerHTML = drives.length ? drives.map((d) => `
    <button class="drive" data-root="${esc(d.root)}">
      <b>${esc(d.root)} ${esc(d.label)}</b>
      ${d.hasOpl ? '<span class="tag ok">Tiene OPL</span>' : d.removable ? '<span class="tag cd">USB</span>' : '<span></span>'}
      <small>${esc(d.fsType || '?')} · ${gb(d.free)} libres de ${gb(d.size)}</small>
      ${d.fsType && !/FAT32|exFAT/i.test(d.fsType) ? '<small style="color:var(--warn)">La PS2 no lee este formato</small>' : '<span></span>'}
    </button>`).join('') : '<div class="empty">No encontré pendrives. Conecta uno o elige una carpeta.</div>';
};
$('drivesList').addEventListener('click', (e) => {
  const b = e.target.closest('.drive');
  if (!b) return;
  $('drivesModal').classList.add('hidden');
  setUsbRoot(b.dataset.root);
});
// ---------- formatear pendrive ----------
let fmtDisk = null;
function fmtUpdate() {
  $('fmtGo').disabled = !fmtDisk || !$('fmtLabel').value.trim();
}
async function openFormat() {
  fmtDisk = null;
  $('drivesModal').classList.add('hidden');
  $('formatModal').classList.remove('hidden');
  $('fmtWarn').classList.add('hidden');
  $('fmtMsg').textContent = '';
  $('fmtMsg').classList.remove('err');
  fmtUpdate();
  $('disksList').innerHTML = '<div class="empty">Buscando pendrives…</div>';
  const r = await window.api.listDisks();
  if (r.error) { $('disksList').innerHTML = `<div class="empty">${esc(r.error)}</div>`; return; }
  $('disksList').innerHTML = r.disks.length ? r.disks.map((d) => `
    <button class="drive" data-n="${d.number}">
      <b>${esc(d.name)} ${d.letters.length ? '(' + esc(d.letters.join(', ')) + ')' : ''}</b>
      <span class="tag cd">${gb(d.size)}</span>
      <small>Disco ${d.number} · ${esc(d.style)} · ${d.fs.length ? esc(d.fs.join(', ')) : 'sin formato'}${d.labels.filter(Boolean).length ? ' · ' + esc(d.labels.filter(Boolean).join(', ')) : ''}</small>
      <span></span>
    </button>`).join('') : '<div class="empty">No encontré pendrives USB conectados.</div>';
  $('disksList').onclick = (e) => {
    const b = e.target.closest('.drive');
    if (!b) return;
    fmtDisk = r.disks.find((d) => d.number === Number(b.dataset.n));
    document.querySelectorAll('#disksList .drive').forEach((x) => x.classList.toggle('on', x === b));
    $('fmtTarget').textContent = `${fmtDisk.name} (${gb(fmtDisk.size)}${fmtDisk.letters.length ? ', ' + fmtDisk.letters.join(', ') : ''})`;
    $('fmtWarn').classList.remove('hidden');
    fmtUpdate();
  };
}
$('drivesFormat').onclick = openFormat;
const fmtMode = () => (document.querySelector('input[name="fmtMode"]:checked') || {}).value || 'ps2';
$('fmtModes').addEventListener('change', () => document.querySelectorAll('.fmt-mode').forEach((l) => l.classList.toggle('on', l.querySelector('input').checked)));
$('fmtLabel').oninput = () => { $('fmtLabel').value = $('fmtLabel').value.replace(/[^A-Za-z0-9 _-]/g, ''); fmtUpdate(); };
$('fmtCancel').onclick = () => $('formatModal').classList.add('hidden');
$('fmtGo').onclick = async () => {
  $('fmtGo').disabled = true; $('fmtCancel').disabled = true;
  $('fmtMsg').classList.remove('err');
  $('fmtMsg').textContent = 'Formateando… (si Windows pide permiso, acéptalo)';
  const mode = fmtMode();
  const r = await window.api.formatDisk(fmtDisk.number, fmtDisk.size, $('fmtLabel').value, mode);
  $('fmtCancel').disabled = false;
  if (r.error) { $('fmtMsg').textContent = r.error; $('fmtMsg').classList.add('err'); fmtUpdate(); return; }
  $('formatModal').classList.add('hidden');
  if (mode === 'clean') { toast(`Pendrive ${r.root} formateado en cero (exFAT, sin carpetas)`, 'ok'); return; }
  toast(`Pendrive "${r.label}" listo en ${r.root} (exFAT + carpetas OPL)`, 'ok');
  await setUsbRoot(r.root);
};

// ---------- lista del cliente ----------
const imp = { rows: [], photo: false, hasMarks: false };
const pct = (x) => `${Math.round(x * 100)}%`;

function impOpen() {
  $('importModal').classList.remove('hidden');
  impShowStep(1);
  setTimeout(() => $('impText').focus(), 50);
}
function impShowStep(n) {
  $('impStep1').classList.toggle('hidden', n !== 1);
  $('impStep2').classList.toggle('hidden', n !== 2);
  $('impFoot').classList.toggle('hidden', n !== 2);
}
function impBuild(entries) {
  // entries: [{ t, marked }]
  imp.rows = [];
  for (const e of entries) {
    const r = GameMatcher.matchList(e.t, library)[0];
    if (!r) continue;
    r.marked = !!e.marked;
    imp.rows.push(r);
  }
  imp.hasMarks = imp.rows.some((r) => r.marked);
  const byPath = new Map(library.map((x) => [x.path, x]));
  for (const r of imp.rows) r.include = !!r.choice && (imp.hasMarks ? r.marked : true) && !(byPath.get(r.choice) && onUsb(byPath.get(r.choice)));
  $('impOnlyMarked').checked = imp.hasMarks;
  $('impOnlyMarked').parentElement.classList.toggle('hidden', !imp.photo);
  impRender();
  impShowStep(2);
}
function impRender() {
  const onlyMarked = imp.photo && $('impOnlyMarked').checked;
  const rows = imp.rows.map((r, i) => ({ r, i })).filter(({ r }) => !onlyMarked || r.marked);
  const ids = usbIds();
  const byPath = new Map(library.map((x) => [x.path, x]));
  const c = { sure: 0, check: 0, none: 0 };
  imp.rows.forEach((r) => { if (!onlyMarked || r.marked) c[r.choice ? r.level === 'none' ? 'check' : r.level : 'none']++; });
  const chosen = imp.rows.filter((r) => r.include && r.choice).length;
  $('impSum').innerHTML = `
    <span class="tag sure">${c.sure} encontrados</span>
    <span class="tag check">${c.check} para revisar</span>
    <span class="tag none">${c.none} no los tengo</span>
    ${imp.photo ? `<span class="tag ${imp.hasMarks ? 'have' : 'cd'}">${imp.hasMarks ? imp.rows.filter((r) => r.marked).length + ' marcados en la foto' : 'no vi marcas: elige tú cuáles'}</span>` : ''}`;
  $('impApply').textContent = `Marcar ${chosen} juego${chosen === 1 ? '' : 's'}`;
  $('impApply').disabled = !chosen;
  if (!$('impAll')) { const dl = document.createElement('datalist'); dl.id = 'impAll'; document.body.appendChild(dl); }
  $('impAll').innerHTML = library.filter((x) => x.supported && x.id).map((x) => `<option value="${esc(x.name)}"></option>`).join('');
  $('impList').innerHTML = rows.length ? rows.map(({ r, i }) => {
    const item = r.choice && byPath.get(r.choice);
    const level = !r.choice ? 'none' : r.level === 'none' ? 'check' : r.level;
    const tag = item && onUsb(item) ? '<span class="tag have">Ya en pendrive</span>'
      : `<span class="tag ${level}">${level === 'sure' ? 'Encontrado' : level === 'check' ? 'Revisar' : 'No lo tengo'}</span>`;
    return `<div class="impRow ${r.include ? '' : 'off'}" data-i="${i}">
      <input type="checkbox" class="inc" ${r.include ? 'checked' : ''} ${r.choice ? '' : 'disabled'} />
      <div class="orig" title="${esc(r.line)}">${r.marked ? '<b>● marcado</b>' : ''}${esc(r.line)}</div>
      <select class="${r.choice ? '' : 'none'}">
        <option value="">— no lo tengo / ignorar —</option>
        ${r.options.map((o) => `<option value="${esc(o.item.path)}" ${o.item.path === r.choice ? 'selected' : ''}>${esc(o.item.name)} · ${pct(o.score)}</option>`).join('')}
        ${r.choice && !r.options.some((o) => o.item.path === r.choice) && item ? `<option value="${esc(item.path)}" selected>${esc(item.name)}</option>` : ''}
        <option value="__other">Elegir otro juego…</option>
      </select>
      ${tag}
    </div>`;
  }).join('') : '<div class="empty">No encontré nombres de juegos en la lista.</div>';
}
$('impList').addEventListener('change', (e) => {
  const row = e.target.closest('.impRow');
  if (!row) return;
  const r = imp.rows[Number(row.dataset.i)];
  if (e.target.classList.contains('inc')) r.include = e.target.checked;
  if (e.target.tagName === 'SELECT') {
    let v = e.target.value;
    if (v === '__other') {
      // reemplazar el desplegable por un buscador con todos los juegos
      const cell = e.target;
      const input = document.createElement('input');
      input.setAttribute('list', 'impAll');
      input.placeholder = 'Escribe el nombre…';
      input.className = 'impOther';
      cell.replaceWith(input);
      input.focus();
      input.addEventListener('change', () => {
        const it = library.find((x) => x.name === input.value && x.supported && x.id);
        if (it) { r.choice = it.path; r.include = true; r.level = 'sure'; if (!r.options.some((o) => o.item.path === it.path)) r.options.unshift({ item: it, score: 1 }); }
        impRender();
      });
      input.addEventListener('blur', () => setTimeout(impRender, 150));
      return;
    }
    r.choice = v || null;
    r.include = !!v;
    if (v && r.level === 'none') r.level = 'check';
  }
  impRender();
});
$('impOnlyMarked').onchange = impRender;
async function impHandle(res) {
  if (!res) return;
  if (res.error) { toast(res.error, 'err'); return; }
  if (!library.length) { toast('Primero carga tu biblioteca de juegos.', 'err'); return; }
  if (res.type === 'text') {
    imp.photo = false;
    $('impText').value = res.text;
    $('impPhotoBox').classList.add('hidden');
    impBuild(GameMatcher.splitLines(res.text).map((t) => ({ t })));
    return;
  }
  imp.photo = true;
  $('impPhoto').src = res.preview;
  $('impPhotoBox').classList.remove('hidden');
  $('impList').innerHTML = '<div class="empty">Leyendo la foto…</div>';
  $('impSum').innerHTML = '';
  impShowStep(2);
  $('impFoot').classList.add('hidden');
  const o = await window.api.importOcr(res.path);
  if (o.error) { toast(o.error, 'err'); impShowStep(1); return; }
  impBuild(o.lines.flatMap((l) => GameMatcher.splitLines(l.t).map((t) => ({ t, marked: l.marked }))));
}
$('importBtn').onclick = impOpen;
$('impClose').onclick = () => $('importModal').classList.add('hidden');
$('impBack').onclick = () => impShowStep(1);
$('impFile').onclick = async () => impHandle(await window.api.importPick());
$('impGo').onclick = () => {
  const t = $('impText').value.trim();
  if (!t) { toast('Pega primero la lista del cliente', 'err'); return; }
  imp.photo = false;
  $('impPhotoBox').classList.add('hidden');
  impBuild(GameMatcher.splitLines(t).map((x) => ({ t: x })));
};
$('impText').addEventListener('keydown', (e) => { if (e.ctrlKey && e.key === 'Enter') $('impGo').click(); });
['dragenter', 'dragover'].forEach((ev) => $('impDrop').addEventListener(ev, (e) => { e.preventDefault(); $('impDrop').classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => $('impDrop').addEventListener(ev, () => $('impDrop').classList.remove('over')));
$('impDrop').addEventListener('drop', async (e) => {
  const f = e.dataTransfer.files[0];
  if (!f) return;
  e.preventDefault();
  const p = window.api.pathForFile(f);
  if (p) impHandle(await window.api.importLoad(p));
});
// imagen pegada con Ctrl+V (captura de WhatsApp)
$('impText').addEventListener('paste', async (e) => {
  const file = [...(e.clipboardData?.files || [])].find((f) => f.type.startsWith('image/'));
  if (!file) return;
  e.preventDefault();
  const p = window.api.pathForFile(file);
  if (p) impHandle(await window.api.importLoad(p));
  else toast('Guarda la imagen y súbela con "Subir .txt o foto…"', 'err');
});
$('impApply').onclick = () => {
  const miss = imp.rows.filter((r) => !r.choice).map((r) => r.line);
  if (miss.length) window.api.statsMissing(miss);
  let n = 0;
  for (const r of imp.rows) if (r.include && r.choice && !selected.has(r.choice)) { selected.add(r.choice); n++; }
  $('importModal').classList.add('hidden');
  $('filter').value = 'all';
  renderLibrary(); renderUsb();
  toast(`${n} juegos marcados desde la lista del cliente`, 'ok');
};
$('impCopyMissing').onclick = async () => {
  const miss = imp.rows.filter((r) => !r.choice).map((r) => `- ${r.line}`);
  if (!miss.length) { toast('Tienes todos los juegos de la lista 🎉', 'ok'); return; }
  await navigator.clipboard.writeText(`Estos juegos no los tengo:\n${miss.join('\n')}`);
  toast(`Copiados ${miss.length} juegos que no tienes (para responderle al cliente)`, 'ok');
};

// ---------- ranking ----------
let rankTab = 'have';
const ago = (d) => { const days = Math.floor((Date.now() - new Date(d)) / 864e5); return days <= 0 ? 'hoy' : days === 1 ? 'ayer' : `hace ${days} días`; };
async function rankOpen() {
  await loadStats();
  $('rankModal').classList.remove('hidden');
  rankRender();
}
function rankRender() {
  document.querySelectorAll('#rankTabs button').forEach((b) => b.classList.toggle('on', b.dataset.t === rankTab));
  const have = rankTab === 'have';
  $('rankTopBox').classList.toggle('hidden', !have);
  $('rankMark').classList.toggle('hidden', !have);
  $('rankCopy').classList.toggle('hidden', have);
  const list = have ? stats.games : stats.missing;
  $('rankHint').textContent = have
    ? 'Cada juego que pasas a un pendrive suma. Los pedidos recientes pesan más: un pedido de hace 2 meses vale la mitad, así el ranking sigue lo que piden ahora.'
    : 'Juegos que venían en listas de clientes y no encontraste en tu PC. Los más repetidos son los que te conviene descargar.';
  if (!list.length) {
    $('rankList').innerHTML = `<div class="empty">${have ? 'Todavía no hay datos. Se llena solo a medida que pasas juegos a pendrives.' : 'Nada por ahora. Se llena cuando importas listas de clientes con juegos que no tienes.'}</div>`;
    return;
  }
  const max = list[0].score || 1;
  const inLib = new Map(library.filter((x) => x.id).map((x) => [x.id, x]));
  $('rankList').innerHTML = `<div class="rk head"><span>#</span><span></span><span>Juego</span><span>Pedidos</span><span>Últ. 30 días</span><span>Último</span><span></span></div>` +
    list.slice(0, 200).map((g, i) => {
      const it = have ? inLib.get(g.key) : null;
      return `<div class="rk" data-k="${esc(g.key)}">
        <span class="pos">${i + 1}</span>
        ${have ? `<img class="cover" loading="lazy" src="${coverUrl(g.key)}" alt="" />` : '<span class="cover ph">?</span>'}
        <div><div class="n">${esc(g.name)}</div><div class="bar2"><div style="width:${Math.max(4, (g.score / max) * 100)}%"></div></div></div>
        <span>${g.total}</span>
        <span>${g.last30 ? '+' + g.last30 : '–'}</span>
        <small>${ago(g.last)}</small>
        ${have ? (it ? '<span></span>' : '<small title="Ya no está en tu PC">⚠</small>') : '<button class="del" data-a="forget" title="Quitar (ya lo descargué / no interesa)">✕</button>'}
      </div>`;
    }).join('');
}
$('rankBtn').onclick = rankOpen;
$('rankClose').onclick = () => $('rankModal').classList.add('hidden');
$('rankTabs').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { rankTab = b.dataset.t; rankRender(); } });
$('rankList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a=forget]');
  if (!b) return;
  await window.api.statsForgetMissing(b.closest('.rk').dataset.k);
  await loadStats(); rankRender();
});
$('rankMark').onclick = () => {
  const n = Math.max(1, Number($('rankTopN').value) || 20);
  const ids = new Set(stats.games.slice(0, n).map((g) => g.key));
  let c = 0;
  for (const it of library) if (ids.has(it.id) && status(it).pick && !onUsb(it) && !selected.has(it.path)) { selected.add(it.path); c++; ids.delete(it.id); }
  $('rankModal').classList.add('hidden');
  $('filter').value = 'all';
  renderLibrary(); renderUsb();
  toast(`${c} juegos del top ${n} marcados`, 'ok');
};
$('rankCopy').onclick = () => {
  if (!stats.missing.length) return;
  copyText(stats.missing.map((g, i) => `${i + 1}. ${g.name} (${g.total} ${g.total === 1 ? 'vez' : 'veces'})`).join('\n'), 'Lista copiada');
};
$('rankReset').onclick = async () => {
  if (!confirm('¿Borrar todo el ranking y empezar de cero? (los pedidos guardados no se borran)')) return;
  await window.api.statsReset(); await loadStats(); rankRender(); renderLibrary();
};

// ---------- catálogo en imagen ----------
let catPages = [];
let catTheme = 'azul';
function catLoadOpts() {
  const c = settings.catalog || {};
  $('catTitle').value = c.title || 'Juegos PS2 disponibles';
  $('catSub').value = c.subtitle || '';
  $('catFoot').value = c.footer || '';
  $('catPer').value = String(c.perPage ?? 30);
  $('catCols').value = String(c.cols || 5);
  $('catSort').value = c.sort || 'name';
  $('catHot').checked = c.hotBadge !== false;
  $('catPs1').checked = !!c.ps1;
  catTheme = c.theme || 'azul';
  document.querySelectorAll('#catTheme button').forEach((b) => b.classList.toggle('on', b.dataset.t === catTheme));
}
function catOpts() {
  return {
    title: $('catTitle').value.trim(), subtitle: $('catSub').value.trim(), footer: $('catFoot').value.trim(),
    perPage: Number($('catPer').value), cols: Number($('catCols').value), sort: $('catSort').value,
    hotBadge: $('catHot').checked, theme: catTheme, ps1: $('catPs1').checked,
  };
}
function catGames(which, sort) {
  let src;
  if (which === 'usb') {
    const ids = usbIds();
    const byId = new Map(library.filter((x) => x.id).map((x) => [x.id, x]));
    src = [...ids].map((id) => byId.get(id) || { id, name: (usb.games.find((g) => g.id === id) || {}).file || id });
  } else {
    src = library.filter((x) => x.supported && x.id && (which !== 'sel' || selected.has(x.path)) && ($('catPs1').checked || x.platform !== 'ps1') && !badSet().has(x.path));
  }
  const seen = new Set();
  const games = [];
  for (const it of src) {
    const name = Catalog.displayName(it.name);
    // mods y ports comparten el ID del original: se repiten solo si también se llaman igual
    const dedupe = `${it.id}|${GameMatcher.norm(name)}`;
    if (seen.has(dedupe)) continue;
    seen.add(dedupe);
    const h = hot.get(it.id);
    const own = it.path && customCovers[fileKey(it.path)] ? fileKey(it.path) : it.id;
    games.push({ id: own, name, hot: !!h && h.rank <= 10, score: h ? h.score : 0 });
  }
  games.sort(sort === 'hot' ? (a, b) => b.score - a.score || a.name.localeCompare(b.name, 'es') : (a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  return games;
}
function catOpen() { catLoadOpts(); $('catModal').classList.remove('hidden'); }
$('catBtn').onclick = catOpen;
$('catBtnTop').onclick = catOpen;
$('catClose').onclick = () => $('catModal').classList.add('hidden');
$('catTheme').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  catTheme = b.dataset.t;
  document.querySelectorAll('#catTheme button').forEach((x) => x.classList.toggle('on', x === b));
});
window.api.onCoversMany((d) => { $('catMsg').textContent = `Bajando carátulas ${d.done}/${d.total}…`; });
$('catGo').onclick = async () => {
  const opt = catOpts();
  settings.catalog = opt; save();
  const games = catGames($('catWhich').value, opt.sort);
  if (!games.length) { toast('No hay juegos para el catálogo con esa opción', 'err'); return; }
  $('catGo').disabled = true;
  $('catMsg').classList.remove('err');
  $('catMsg').textContent = 'Preparando carátulas…';
  try {
    const covers = await window.api.coversMany(games.map((g) => g.id));
    $('catMsg').textContent = 'Dibujando…';
    await new Promise((r) => setTimeout(r, 20));
    catPages = await Catalog.renderPages(games, covers, opt);
    const noCover = games.filter((g) => !covers[g.id]).length;
    $('catMsg').textContent = noCover ? `${noCover} juegos sin carátula disponible (salen con su nombre).` : '';
    $('catInfo').textContent = `${games.length} juegos · ${catPages.length} imagen${catPages.length === 1 ? '' : 'es'}`;
    $('catBar').classList.remove('hidden');
    $('catPages').innerHTML = catPages.map((p, i) => `
      <div class="catPage" data-i="${i}">
        <img src="${p}" alt="Página ${i + 1}" />
        <div class="row">
          <button class="ghost" data-a="copy">📋 Copiar</button>
          <button class="ghost" data-a="save">💾 Guardar</button>
        </div>
      </div>`).join('');
  } catch (err) {
    $('catMsg').textContent = `No se pudo generar: ${err.message}`;
    $('catMsg').classList.add('err');
  } finally {
    $('catGo').disabled = false;
  }
};
$('catPages').addEventListener('click', async (e) => {
  const page = e.target.closest('.catPage');
  if (!page) return;
  const i = Number(page.dataset.i);
  const a = e.target.closest('button')?.dataset.a;
  const name = `Catalogo PS2${catPages.length > 1 ? ' ' + (i + 1) : ''}`;
  if (a === 'copy') { await window.api.imageCopy(catPages[i]); toast('Imagen copiada: pégala en WhatsApp o Facebook con Ctrl+V', 'ok'); return; }
  if (a === 'save') { if (await window.api.imageSave([catPages[i]], name)) toast('Imagen guardada', 'ok'); return; }
  if (e.target.tagName === 'IMG') {
    const z = document.createElement('div');
    z.className = 'zoom';
    z.innerHTML = `<img src="${catPages[i]}" alt="" />`;
    z.onclick = () => z.remove();
    document.body.appendChild(z);
  }
});
$('catSaveAll').onclick = async () => {
  if (!catPages.length) return;
  const r = await window.api.imageSave(catPages, 'Catalogo PS2');
  if (r) toast(catPages.length > 1 ? `${catPages.length} imágenes guardadas` : 'Imagen guardada', 'ok');
};

// ---------- carátulas propias: click derecho o arrastrar una imagen sobre el juego ----------
async function afterCoverChange(r, name) {
  if (!r) return;
  if (r.error) { toast(r.error, 'err'); return; }
  if (r.info) { toast(r.info); return; }
  if (r.pack) return;
  customCovers = await window.api.coversCustom();
  renderLibrary();
  await refreshUsb();
  toast(r.removed ? `Volvió la carátula original de ${name}` : `Carátula de ${name} guardada${r.only ? ' (solo para este juego)' : ''}${r.usbUpdated ? ' y actualizada en el pendrive' : ''}`, 'ok');
}
function gameFromEl(el) {
  const row = el.closest('.item, .card-g, .usbItem');
  if (!row) return null;
  if (row.classList.contains('usbItem')) return row.dataset.id ? { id: row.dataset.id, name: row.dataset.name } : null;
  const it = library.find((x) => x.path === row.dataset.path);
  return it && it.id ? { id: it.id, name: it.name, platform: it.platform, path: it.path, coverKey: coverKeyOf(it), inPack: packSet().has(it.path), bad: badSet().has(it.path) } : null;
}
for (const box of ['libList', 'usbList']) {
  $(box).addEventListener('contextmenu', async (e) => {
    const g = gameFromEl(e.target);
    if (!g) return;
    e.preventDefault();
    const r = await window.api.gameMenu(g);
    if (r && r.del) {
      const it = library.find((x) => x.path === g.path);
      const res = await window.api.libraryDelete({ path: g.path, name: g.name, id: g.id });
      if (!res || res.canceled) return;
      if (res.error) { toast(res.error, 'err'); return; }
      library = library.filter((x) => x.path !== g.path);
      selected.delete(g.path);
      settings.badGames = (settings.badGames || []).filter((x) => x !== g.path);
      settings.ps1Pack = (settings.ps1Pack || []).filter((x) => x !== g.path);
      renderLibrary(); renderUsb(); if (typeof packButton === 'function') packButton();
      toast(`🗑 ${it ? Catalog.displayName(it.name) : g.name} eliminado del PC (${(res.bytes / 1024 ** 3).toFixed(2)} GB liberados)`, 'ok');
      return;
    }
    if (r && r.bad) {
      const set = badSet();
      r.bad === 'add' ? set.add(g.path) : set.delete(g.path);
      settings.badGames = [...set]; await save();
      renderLibrary(); renderUsb();
      toast(r.bad === 'add' ? `⚠ ${g.name} marcado como que no funciona bien` : `${g.name} ya no está marcado como problemático`, r.bad === 'add' ? '' : 'ok');
      return;
    }
    if (r && r.pack) {
      const set = packSet();
      r.pack === 'add' ? set.add(g.path) : set.delete(g.path);
      settings.ps1Pack = [...set]; await save();
      renderLibrary(); packButton();
      toast(r.pack === 'add' ? `🎁 ${g.name} agregado al pack regalo` : `${g.name} quitado del pack regalo`, 'ok');
      return;
    }
    afterCoverChange(r, g.name);
  });
  $(box).addEventListener('dragover', (e) => { if (gameFromEl(e.target) && e.dataTransfer.types.includes('Files')) { e.preventDefault(); e.target.closest('.item, .card-g, .usbItem').classList.add('dropcov'); } });
  $(box).addEventListener('dragleave', (e) => e.target.closest?.('.dropcov')?.classList.remove('dropcov'));
  $(box).addEventListener('drop', async (e) => {
    const g = gameFromEl(e.target);
    const f = e.dataTransfer.files[0];
    document.querySelectorAll('.dropcov').forEach((x) => x.classList.remove('dropcov'));
    if (!g || !f) return;
    e.preventDefault();
    if (!/^image\//.test(f.type)) { toast('Arrastra una imagen (JPG o PNG)', 'err'); return; }
    const key = g.coverKey || g.id;
    afterCoverChange({ ...(await window.api.coverSetFromFile(key, window.api.pathForFile(f))), only: key !== g.id }, g.name);
  });
}

// ---------- cola de pendrives ----------
let qDrives = [];
let queueRunning = false;
const queue = () => settings.queue || (settings.queue = []);
function queueButton() {
  const n = queue().filter((j) => j.status === 'pendiente').length;
  $('queueBtn').textContent = `📋 Cola (${n})`;
}
function makeOrder(list, client) {
  return {
    id: `p${Date.now()}${Math.random().toString(36).slice(2, 6)}`, date: new Date().toISOString(), client: client || 'Sin nombre',
    games: list.map((g) => ({ name: Catalog.displayName(g.name), id: g.id, size: g.size, platform: g.platform })), bytes: list.reduce((a, g) => a + g.size, 0),
  };
}
$('queueAddBtn').onclick = async () => {
  const items = library.filter((i) => selected.has(i.path));
  if (!items.length) return;
  const n = queue().length + 1;
  queue().push({ id: `q${Date.now()}`, client: `Pedido ${n}`, paths: items.map((i) => i.path), bytes: items.reduce((a, i) => a + i.size, 0), count: items.length, target: '', status: 'pendiente' });
  await save();
  selected.clear(); renderLibrary(); renderUsb(); queueButton();
  toast(`➕ ${items.length} juegos agregados a la cola como "Pedido ${n}". Ponle el nombre del cliente en 📋 Cola.`, 'ok');
};
async function queueOpen() {
  $('queueModal').classList.remove('hidden');
  queueRender();
  qDrives = await window.api.listDrives();
  queueRender();
}
function queueRender() {
  const jobs = queue();
  const opts = (sel) => `<option value="">— elegir pendrive —</option>` + qDrives.map((d) =>
    `<option value="${esc(d.root)}" ${d.root === sel ? 'selected' : ''}>${esc(d.root)} ${esc(d.label)} · ${gb(d.free)} libres</option>`).join('') +
    (sel && !qDrives.some((d) => d.root === sel) ? `<option value="${esc(sel)}" selected>${esc(sel)} (no conectado)</option>` : '');
  const tag = (st) => st === 'listo' ? 'sure' : st === 'pendiente' ? 'cd' : st === 'copiando' ? 'have' : 'none';
  $('queueList').innerHTML = jobs.length ? jobs.map((j, i) => `
    <div class="qrow" data-i="${i}">
      <div><input class="qclient" value="${esc(j.client)}" aria-label="Cliente" ${j.status !== 'pendiente' ? 'disabled' : ''} />
        <small>${j.paths.map((p) => { const it = library.find((x) => x.path === p); return esc(it ? Catalog.displayName(it.name) : '(ya no está en el PC)'); }).join(', ')}</small></div>
      <span>${j.count} juegos<br><small>${gb(j.bytes)}</small></span>
      <select class="qtarget" aria-label="Pendrive" ${j.status !== 'pendiente' ? 'disabled' : ''}>${opts(j.target)}</select>
      <span class="tag ${tag(j.status)}">${esc(j.status)}</span>
      <button class="del" data-a="del" title="Quitar de la cola" ${queueRunning ? 'disabled' : ''}>✕</button>
    </div>`).join('') : '<div class="empty">La cola está vacía. Marca juegos y pincha "➕ Agregar a la cola".</div>';
  $('queueRun').disabled = queueRunning || !jobs.some((j) => j.status === 'pendiente');
}
$('queueBtn').onclick = queueOpen;
$('queueClose').onclick = () => $('queueModal').classList.add('hidden');
$('queueDrives').onclick = async () => { qDrives = await window.api.listDrives(); queueRender(); };
$('queueClear').onclick = async () => { settings.queue = queue().filter((j) => j.status === 'pendiente'); await save(); queueRender(); queueButton(); };
$('queueList').addEventListener('change', async (e) => {
  const row = e.target.closest('.qrow');
  if (!row) return;
  const j = queue()[Number(row.dataset.i)];
  if (e.target.classList.contains('qclient')) j.client = e.target.value.trim() || j.client;
  if (e.target.classList.contains('qtarget')) j.target = e.target.value;
  await save();
});
$('queueList').addEventListener('click', async (e) => {
  const b = e.target.closest('[data-a=del]');
  if (!b || queueRunning) return;
  queue().splice(Number(b.closest('.qrow').dataset.i), 1);
  await save(); queueRender(); queueButton();
});
$('queueRun').onclick = async () => {
  const jobs = queue().filter((j) => j.status === 'pendiente');
  const sinDestino = jobs.filter((j) => !j.target);
  if (sinDestino.length) { toast(`Falta elegir el pendrive de: ${sinDestino.map((j) => j.client).join(', ')}`, 'err'); return; }
  // espacio por pendrive
  qDrives = await window.api.listDrives();
  const need = {};
  for (const j of jobs) need[j.target] = (need[j.target] || 0) + j.bytes;
  for (const [root, bytes] of Object.entries(need)) {
    const d = qDrives.find((x) => x.root === root);
    if (!d) { toast(`El pendrive ${root} no está conectado`, 'err'); queueRender(); return; }
    if (d.free != null && bytes > d.free) { toast(`No cabe en ${root}: necesita ${gb(bytes)} y tiene ${gb(d.free)} libres`, 'err'); return; }
  }
  queueRunning = true;
  $('queueModal').classList.add('hidden');
  $('overlay').classList.remove('hidden');
  $('orderBox').classList.add('hidden');
  $('cancelBtn').classList.remove('hidden');
  $('closeBtn').classList.add('hidden');
  const summary = [];
  for (let k = 0; k < jobs.length; k++) {
    const j = jobs[k];
    const items = j.paths.map((p) => library.find((x) => x.path === p)).filter(Boolean);
    j.status = 'copiando'; await save();
    $('pTitle').textContent = `Pedido ${k + 1} de ${jobs.length} · ${j.client} → ${j.target}`;
    $('pResults').innerHTML = items.map((g, i) => `<div class="pending">${i + 1}. ${esc(Catalog.displayName(g.name))}</div>`).join('');
    const r = await window.api.startTransfer(items, j.target, { downloadCovers: $('optCovers').checked });
    if (r.error) { j.status = 'error'; j.note = r.error; summary.push(`<div class="bad">✕ ${esc(j.client)}: ${esc(r.error)}</div>`); await save(); continue; }
    const done = items.filter((_, i) => r.results[i] && r.results[i].status === 'ok');
    const cancelled = r.results.some((x) => x.status === 'cancelado');
    if (done.length) await window.api.ordersSave({ ...makeOrder(done, j.client), usb: j.target });
    j.status = cancelled ? 'cancelado' : done.length === items.length ? 'listo' : 'con errores';
    summary.push(`<div class="${j.status === 'listo' ? 'ok' : 'bad'}">${j.status === 'listo' ? '✓' : '✕'} ${esc(j.client)} → ${esc(j.target)}: ${done.length} de ${items.length} juegos</div>`);
    await save();
    if (cancelled) break;
  }
  queueRunning = false;
  $('cancelBtn').classList.add('hidden');
  $('closeBtn').classList.remove('hidden');
  $('pTitle').textContent = 'Cola terminada';
  $('pResults').innerHTML = summary.join('') + '<div class="pending">Cada pedido quedó guardado en 🧾 Pedidos.</div>';
  queueButton(); loadStats(); refreshUsb();
};

$('drivesClose').onclick = () => $('drivesModal').classList.add('hidden');
$('drivesOther').onclick = async () => {
  $('drivesModal').classList.add('hidden');
  const d = await window.api.pickFolder(settings.oplRoot);
  if (!d) return;
  // si eligen la carpeta DVD o CD, subir a la raíz
  settings.oplRoot = /[\\/](DVD|CD)[\\/]?$/i.test(d) ? d.replace(/[\\/](DVD|CD)[\\/]?$/i, '\\') : d;
  await save(); loadAll();
};
$('optCovers').onchange = async () => { settings.downloadCovers = $('optCovers').checked; await save(); };
$('oplExeBtn').onclick = async () => {
  const exe = await window.api.pickExe();
  if (exe) { settings.oplManagerExe = exe; await save(); setMsg('Ruta de OPL Manager guardada.'); }
};
$('oplBtn').onclick = async () => {
  const r = await window.api.launchOpl(settings.oplManagerExe);
  setMsg(r.error || `OPL Manager abierto. Apunta su ruta a ${settings.oplRoot}`, !!r.error);
};

$('usbList').addEventListener('click', async (e) => {
  const b = e.target.closest('.del');
  if (!b) return;
  const g = usb.games[Number(b.dataset.i)];
  if (await window.api.usbDelete(settings.oplRoot, g)) refreshUsb();
});

$('coversBtn').onclick = async () => {
  const ids = [...new Set(usb.games.filter((g) => g.id && !g.cover).map((g) => g.id))];
  if (!ids.length) { setMsg('Todos los juegos del pendrive ya tienen carátula.'); return; }
  $('coversBtn').disabled = true;
  const r = await window.api.downloadCovers(ids, settings.oplRoot);
  $('coversBtn').disabled = false;
  toast(`Carátulas: ${r.ok} descargadas, ${r.notfound} no encontradas`, 'ok');
  setMsg(`Carátulas: ${r.ok} descargadas, ${r.notfound} no encontradas${r.error ? `, ${r.error} con error` : ''}.`);
  refreshUsb();
};
window.api.onCoverProgress((d) => setMsg(`Descargando carátulas ${d.n}/${d.total}…`));

// ---------- transferencia ----------
$('transferBtn').onclick = async () => {
  const items = library.filter((i) => selected.has(i.path));
  $('overlay').classList.remove('hidden');
  $('pTitle').textContent = 'Copiando…';
  // la lista ya es la oficial: se puede copiar el resumen y mostrárselo al cliente mientras se copia
  const orderOf = (list) => ({
    id: `p${Date.now()}`, date: new Date().toISOString(), usb: settings.oplRoot,
    games: list.map((g) => ({ name: Catalog.displayName(g.name), id: g.id, size: g.size, platform: g.platform })), bytes: list.reduce((a, g) => a + g.size, 0),
  });
  lastOrder = orderOf(items);
  $('pResults').innerHTML = `<div class="pending">Van al pendrive (${items.length}):</div>` +
    items.map((g, i) => `<div class="pending">${i + 1}. ${esc(Catalog.displayName(g.name))}</div>`).join('');
  $('orderBox').classList.remove('hidden');
  $('ordHint').classList.remove('hidden');
  $('ordClient').value = ''; $('ordPrice').value = '';
  $('ordSave').disabled = true; $('ordSave').textContent = 'Guardar pedido (al terminar)';
  $('cancelBtn').classList.remove('hidden');
  $('closeBtn').classList.add('hidden');
  const r = await window.api.startTransfer(items, settings.oplRoot, { downloadCovers: $('optCovers').checked });
  $('cancelBtn').classList.add('hidden');
  $('closeBtn').classList.remove('hidden');
  $('ordHint').classList.add('hidden');
  if (r.error) { $('orderBox').classList.add('hidden'); $('pTitle').textContent = 'No se pudo copiar'; $('pResults').innerHTML = `<div class="bad">${esc(r.error)}</div>`; return; }
  const ok = r.results.filter((x) => x.status === 'ok').length;
  $('pTitle').textContent = `Listo: ${ok} de ${r.results.length} juegos copiados`;
  toast(`${ok} de ${r.results.length} juegos copiados al pendrive`, ok === r.results.length ? 'ok' : 'err');
  $('pResults').innerHTML = r.results.map((x) => x.status === 'ok'
    ? `<div class="ok">✓ ${esc(x.name)} → ${esc(x.dest)}${x.cover === 'notfound' ? ' (sin carátula disponible)' : ''}</div>`
    : `<div class="bad">✕ ${esc(x.name)}: ${esc(x.status)}</div>`).join('');
  r.results.forEach((x, i) => x.status === 'ok' && selected.delete(items[i].path));
  const done = items.filter((_, i) => r.results[i] && r.results[i].status === 'ok');
  // al terminar, el pedido queda con lo que de verdad se copió (cliente y precio se mantienen)
  lastOrder = done.length ? orderOf(done) : null;
  $('orderBox').classList.toggle('hidden', !lastOrder);
  loadStats();
  $('ordSave').disabled = false; $('ordSave').textContent = 'Guardar pedido';
};

// ---------- pedidos y mensajes para WhatsApp ----------
let lastOrder = null;
const fmtDate = (d) => new Date(d).toLocaleDateString('es-CL', { day: '2-digit', month: '2-digit', year: 'numeric' });
const money = (v) => { const n = Number(String(v || '').replace(/[^\d]/g, '')); return n ? '$' + n.toLocaleString('es-CL') : ''; };
function waMessage({ client, games, bytes, price, date }) {
  const ps2 = games.filter((g) => g.platform !== 'ps1');
  const ps1 = games.filter((g) => g.platform === 'ps1');
  const lines = [`🎮 *Juegos PS2${client ? ' – ' + client : ''}*`, `📅 ${fmtDate(date || Date.now())}`, '', `*${ps2.length} juego${ps2.length === 1 ? '' : 's'}:*`];
  ps2.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).forEach((g, i) => lines.push(`${i + 1}. ${g.name}`));
  if (ps1.length) {
    lines.push('', `🎁 *De regalo, ${ps1.length} de PS1:*`);
    ps1.slice().sort((a, b) => a.name.localeCompare(b.name, 'es')).forEach((g, i) => lines.push(`${i + 1}. ${g.name}`));
  }
  lines.push('', `💾 Total: ${gb(bytes)}`);
  if (money(price)) lines.push(`💰 Valor: ${money(price)}`);
  return lines.join('\n');
}
async function copyText(t, msg) { await navigator.clipboard.writeText(t); toast(msg, 'ok'); }
// antes de pasar: copiar lo marcado para que el cliente confirme
$('confirmCopyBtn').onclick = () => {
  const list = library.filter((i) => selected.has(i.path));
  if (!list.length) return;
  const games = list.map((g) => ({ name: Catalog.displayName(g.name), size: g.size, platform: g.platform }));
  const msg = waMessage({ games, bytes: games.reduce((a, g) => a + g.size, 0) }) + '\n\n¿Está bien la lista? Confírmame y te los paso 👍';
  copyText(msg, `Lista de ${games.length} juegos copiada: pégala en WhatsApp para que la confirme`);
};
$('ordCopy').onclick = () => lastOrder && copyText(waMessage({ ...lastOrder, client: $('ordClient').value.trim(), price: $('ordPrice').value }), 'Resumen copiado: pégalo en WhatsApp');
$('ordSave').onclick = async () => {
  if (!lastOrder) return;
  await window.api.ordersSave({ ...lastOrder, client: $('ordClient').value.trim() || 'Sin nombre', price: $('ordPrice').value.trim() });
  $('ordSave').disabled = true; $('ordSave').textContent = 'Guardado ✓';
  toast('Pedido guardado', 'ok');
};
$('usbCopyBtn').onclick = () => {
  if (!usb.games.length) { toast('El pendrive no tiene juegos', 'err'); return; }
  const games = usb.games.map((g) => ({ name: g.file.replace(/^S[A-Z]{3}_\d{3}\.\d{2}\./, '').replace(/\.(iso|vcd)$/i, ''), size: g.size || 0, platform: g.platform }));
  copyText(waMessage({ games, bytes: games.reduce((a, g) => a + g.size, 0) }), `Lista de ${games.length} juegos copiada`);
};

let orders = [];
async function ordersOpen() {
  orders = await window.api.ordersList();
  $('ordSearch').value = '';
  $('ordersModal').classList.remove('hidden');
  ordersRender();
}
function ordersRender() {
  const q = GameMatcher.norm($('ordSearch').value);
  const list = orders.filter((o) => !q || GameMatcher.norm(`${o.client} ${o.games.map((g) => g.name).join(' ')}`).includes(q));
  const now = new Date();
  const month = orders.filter((o) => { const d = new Date(o.date); return d.getMonth() === now.getMonth() && d.getFullYear() === now.getFullYear(); });
  const sum = (arr) => arr.reduce((a, o) => a + (Number(String(o.price || '').replace(/[^\d]/g, '')) || 0), 0);
  $('ordStats').innerHTML = `
    <span class="tag have">${orders.length} pedidos en total</span>
    <span class="tag sure">${month.length} este mes${sum(month) ? ' · ' + money(sum(month)) : ''}</span>
    ${sum(orders) ? `<span class="tag cd">Total vendido: ${money(sum(orders))}</span>` : ''}`;
  $('ordList').innerHTML = list.length ? list.map((o) => `
    <div class="ord" data-id="${esc(o.id)}">
      <b>${esc(o.client)}${o.price ? ` · ${esc(money(o.price) || o.price)}` : ''}</b>
      <div class="acts">
        <button class="ghost" data-a="copy">Copiar mensaje</button>
        <button class="ghost" data-a="mark">Volver a marcar</button>
        <button class="del" data-a="del" title="Borrar pedido">✕</button>
      </div>
      <small>${fmtDate(o.date)} · ${o.games.length} juegos · ${gb(o.bytes)}</small>
      <div class="games" title="${esc(o.games.map((g) => g.name).join(', '))}">${esc(o.games.map((g) => g.name).join(', '))}</div>
    </div>`).join('') : `<div class="empty">${orders.length ? 'Ningún pedido coincide.' : 'Todavía no hay pedidos. Se guardan al terminar de pasar juegos.'}</div>`;
}
$('ordersBtn').onclick = ordersOpen;
$('ordClose').onclick = () => $('ordersModal').classList.add('hidden');
$('ordSearch').oninput = ordersRender;
$('ordExport').onclick = async () => { if (await window.api.ordersExport()) toast('Pedidos exportados (se abre en Excel)', 'ok'); };
$('ordList').addEventListener('click', async (e) => {
  const b = e.target.closest('button[data-a]');
  if (!b) return;
  const o = orders.find((x) => x.id === b.closest('.ord').dataset.id);
  if (b.dataset.a === 'copy') copyText(waMessage(o), 'Mensaje copiado');
  if (b.dataset.a === 'mark') {
    let n = 0, miss = 0;
    for (const g of o.games) {
      const it = library.find((x) => x.id === g.id);
      if (it) { selected.add(it.path); n++; } else miss++;
    }
    $('ordersModal').classList.add('hidden');
    renderLibrary(); renderUsb();
    toast(`${n} juegos marcados del pedido de ${o.client}${miss ? ` (${miss} ya no están en tu PC)` : ''}`, miss ? 'err' : 'ok');
  }
  if (b.dataset.a === 'del' && confirm(`¿Borrar el pedido de ${o.client}?`)) {
    await window.api.ordersDelete(o.id);
    orders = orders.filter((x) => x.id !== o.id);
    ordersRender();
  }
});
window.api.onProgress((d) => {
  if (d.done) { $('pAll').style.width = '100%'; return; }
  $('pName').textContent = `${d.index + 1}/${d.count} · ${d.name} → ${d.dest}`;
  $('pFile').style.width = `${(d.copied / d.size) * 100}%`;
  $('pMeta').textContent = `${gb(d.copied)} de ${gb(d.size)} · ${(d.speed / 1e6).toFixed(1)} MB/s`;
  $('pAll').style.width = `${d.overall * 100}%`;
  const eta = d.eta == null ? '' : d.eta >= 60 ? ` · quedan ~${Math.round(d.eta / 60)} min` : ` · quedan ~${d.eta} s`;
  $('pAllMeta').textContent = `Total: ${Math.round(d.overall * 100)}%${eta}`;
});
// copia lanzada desde el celular: mostrarla también aquí, con el mismo progreso y el botón cancelar
window.api.onRemoteTransfer((d) => {
  if (d.phase === 'start') {
    $('overlay').classList.remove('hidden');
    $('pTitle').textContent = `📱 Copiando desde el celular${d.client ? ' · ' + d.client : ''} → ${d.target}`;
    $('pName').textContent = ''; $('pFile').style.width = '0'; $('pAll').style.width = '0'; $('pMeta').textContent = ''; $('pAllMeta').textContent = '';
    $('pResults').innerHTML = `<div class="pending">Van al pendrive (${d.items.length}):</div>` +
      d.items.map((g, i) => `<div class="pending">${i + 1}. ${esc(g.name)}</div>`).join('');
    $('orderBox').classList.add('hidden');
    $('cancelBtn').classList.remove('hidden');
    $('closeBtn').classList.add('hidden');
    return;
  }
  $('cancelBtn').classList.add('hidden');
  $('closeBtn').classList.remove('hidden');
  if (d.error) { $('pTitle').textContent = '📱 No se pudo copiar'; $('pResults').innerHTML = `<div class="bad">${esc(d.error)}</div>`; return; }
  const ok = d.results.filter((x) => x.status === 'ok').length;
  $('pTitle').textContent = `📱 Listo: ${ok} de ${d.results.length} juegos copiados desde el celular`;
  $('pResults').innerHTML = d.results.map((x) => x.status === 'ok'
    ? `<div class="ok">✓ ${esc(x.name)} → ${esc(x.dest)}</div>`
    : `<div class="bad">✕ ${esc(x.name)}: ${esc(x.status)}</div>`).join('') + '<div class="pending">El pedido quedó guardado en 🧾 Pedidos.</div>';
  refreshUsb(); loadStats();
});
$('cancelBtn').onclick = () => { window.api.cancelTransfer(); $('pTitle').textContent = 'Cancelando…'; };
$('closeBtn').onclick = () => { $('overlay').classList.add('hidden'); refreshUsb(); };

// ---------- configuración y actualizaciones ----------
let updState = null; // 'available' | 'ready'
function showBanner(text, action) {
  $('updText').textContent = text;
  $('updAction').textContent = action;
  $('updBanner').classList.remove('hidden');
}
async function doDownload() {
  showBanner('Descargando actualización…', '…');
  $('updAction').disabled = true;
  const r = await window.api.downloadUpdate();
  $('updAction').disabled = false;
  if (r.error) { showBanner(`No se pudo actualizar: ${r.error}`, 'Reintentar'); updState = 'available'; return false; }
  updState = 'ready';
  showBanner(`Versión ${r.version} lista. Reinicia para aplicarla.`, 'Reiniciar ahora');
  return true;
}
async function checkUpdates(manual = false) {
  const r = await window.api.checkUpdate();
  if (r.error) { if (manual) $('setMsg').textContent = r.error; return; }
  if (!r.available) { if (manual) $('setMsg').textContent = `Estás al día (versión ${r.current}).`; return; }
  if (manual) $('setMsg').textContent = `Hay una versión nueva: ${r.latest}`;
  updState = 'available';
  // con la actualización automática activa, la app se actualiza y reinicia sola (sin preguntar)
  if (settings.autoUpdate !== false && !manual) return;
  showBanner(`Nueva versión ${r.latest} disponible${r.notes ? ': ' + r.notes : ''}`, 'Actualizar');
}
$('updAction').onclick = async () => {
  if (updState === 'ready') window.api.installUpdate();
  else doDownload();
};
let updTimer = null;
window.api.onAutoUpdate((d) => {
  if (d.phase === 'download') { showBanner(`Descargando la versión ${d.version}…`, '…'); $('updAction').disabled = true; return; }
  if (d.phase === 'postponed') { clearInterval(updTimer); $('updOverlay').classList.add('hidden'); return; }
  // aviso grande: "Actualización disponible" con cuenta regresiva y se cierra y abre sola
  $('updBanner').classList.add('hidden');
  $('updVer').textContent = `Versión ${d.version}`;
  $('updNotes').textContent = d.notes || '';
  let n = d.seconds || 3;
  const paint = () => { $('updCount').textContent = n; $('updCount2').textContent = n; const sp = $('updCount'); sp.style.animation = 'none'; void sp.offsetWidth; sp.style.animation = ''; };
  paint();
  $('updOverlay').classList.remove('hidden');
  clearInterval(updTimer);
  updTimer = setInterval(() => { n = Math.max(0, n - 1); paint(); if (!n) clearInterval(updTimer); }, 1000);
});
$('updClose').onclick = () => $('updBanner').classList.add('hidden');
$('settingsBtn').onclick = async () => {
  $('optAuto').checked = settings.autoUpdate !== false;
  setPage('pGeneral');
  { const v = await window.api.version(); $('verText').textContent = v; $('verText2').textContent = v; }
  $('setMsg').textContent = '';
  kitRender();
  adminRender();
  remoteRender();
  $('settingsModal').classList.remove('hidden');
};
async function kitRender() {
  $('kitPath').textContent = settings.popsKit || 'Sin configurar';
  if (!settings.popsKit) { $('kitState').textContent = 'Elige la carpeta de tu kit (la que trae Requeridos, Dependencias y Arte).'; return; }
  const k = await window.api.kitStatus(settings.popsKit);
  kitOk = k.ok;
  $('kitState').innerHTML = k.ok
    ? `<span style="color:var(--ok)">✓ Listo</span> · ${k.covers} carátulas${k.names ? ' · base de nombres' : ''}`
    : `<span style="color:var(--bad)">Falta: ${[!k.pak && 'POPS_IOX.PAK', !k.elf && 'POPSTARTER.ELF', !k.cue2pops && 'CUE2POPS.EXE'].filter(Boolean).join(', ')}</span>`;
}
$('kitBtn').onclick = async () => {
  const d = await window.api.kitPick();
  if (!d) return;
  settings.popsKit = d; await save();
  await kitRender();
  if (kitOk) { toast('Kit de POPStarter listo para PS1', 'ok'); loadAll(); }
};

// ---------- abrir siempre como administrador ----------
let admTask = false;
async function adminRender() {
  const st = await window.api.adminStatus().catch(() => null);
  if (!st || st.platform !== 'win32') { $('admState').textContent = 'Solo en Windows'; $('admBtn').disabled = true; return; }
  admTask = st.task;
  $('admState').innerHTML = (st.isAdmin ? '<span style="color:var(--ok)">● La app está corriendo como administrador</span>' : '<span style="color:var(--warn)">● La app está corriendo sin permisos de administrador</span>') +
    `<br><small style="color:var(--muted)">${st.task ? '✓ Acceso directo listo' : 'Modo administrador apagado'} · ${st.formatter ? '✓ Formateador sin avisos listo' : 'Formateador sin avisos: se instala solo al abrir como administrador'}</small>`;
  $('admBtn').textContent = st.task ? 'Desactivar' : 'Activar';
  $('admNowRow').classList.toggle('hidden', !st.task || st.isAdmin);
  $('navAdmDot').className = 'dot ' + (st.isAdmin ? 'ok' : 'warn');
}
$('admBtn').onclick = async () => {
  $('admBtn').disabled = true;
  $('setMsg').textContent = admTask ? 'Quitando… (acepta el aviso de Windows)' : 'Acepta el aviso de Windows (es la única vez)…';
  const r = admTask ? await window.api.adminDisable() : await window.api.adminEnable();
  $('admBtn').disabled = false;
  $('setMsg').textContent = r.error ? r.error : admTask ? 'Listo: la app vuelve a abrir normal.' : 'Listo: el acceso directo del escritorio "OPL Transfer" ahora abre como administrador sin preguntar.';
  await adminRender();
};
$('admNow').onclick = async () => { const r = await window.api.adminRelaunch(); if (r && r.error) $('setMsg').textContent = r.error; };

// ---------- configuración: secciones ----------
function setPage(id) {
  document.querySelectorAll('#setNav button[data-p]').forEach((b) => b.classList.toggle('on', b.dataset.p === id));
  document.querySelectorAll('.set-page').forEach((p) => p.classList.toggle('hidden', p.id !== id));
  $('setMsg').textContent = '';
}
$('setNav').addEventListener('click', (e) => { const b = e.target.closest('button[data-p]'); if (b) setPage(b.dataset.p); });

// ---------- control desde el celular ----------
async function remoteRender() {
  const r = await window.api.remoteStatus().catch(() => null);
  if (!r) return;
  $('remOn').checked = r.enabled; $('remTunnel').checked = r.tunnel; $('remAwake').checked = r.keepAwake; $('remBoot').checked = r.startWithWindows;
  $('remState').innerHTML = !r.hasPass ? 'Primero guarda una clave' : r.running ? `<span style="color:var(--ok)">● Activa</span> en el puerto ${r.port}` : 'Apagada';
  $('remLan').textContent = r.running ? (r.urls[0] || 'sin red') : '—';
  $('remUrl').textContent = r.running && r.tunnel ? (r.tunnelUrl || r.tunnelState) : '—';
  $('remDetail').textContent = r.running && r.tunnel && !r.tunnelUrl && r.tunnelDetail ? r.tunnelDetail : '';
  $('remRetry').classList.toggle('hidden', !(r.running && r.tunnel));
  $('navCelDot').className = 'dot ' + (r.running ? (r.tunnel && !r.tunnelUrl ? 'warn' : 'ok') : '');
  $('hubState').textContent = r.hubLinked ? `${r.hubUrl} · ${r.hubState || 'conectada'}` : 'Conéctala para que tu link siempre esté actualizado en Inicio.';
  $('hubBtn').textContent = r.hubLinked ? 'Cambiar' : 'Conectar';
  if (!$('hubUrl').value) $('hubUrl').value = r.hubUrl;
}
async function remoteSet(o) {
  const r = await window.api.remoteSet(o);
  if (r.error) { $('setMsg').textContent = r.error; }
  await remoteRender();
  if (o.tunnel) setTimeout(remoteRender, 4000), setTimeout(remoteRender, 12000);
}
$('remPass').oninput = () => { $('remPass').value = $('remPass').value.replace(/\D/g, '').slice(0, 12); };
$('remPassBtn').onclick = async () => {
  const p = $('remPass').value;
  if (!/^\d{6,12}$/.test(p)) { $('setMsg').textContent = 'La clave debe ser solo números, de 6 a 12 dígitos (para el teclado numérico del celular).'; return; }
  await remoteSet({ password: p }); $('remPass').value = ''; $('setMsg').textContent = 'Clave guardada.';
};
$('remOn').onchange = () => remoteSet({ enabled: $('remOn').checked });
$('remTunnel').onchange = () => remoteSet({ tunnel: $('remTunnel').checked });
$('remAwake').onchange = () => remoteSet({ keepAwake: $('remAwake').checked });
$('remBoot').onchange = () => remoteSet({ startWithWindows: $('remBoot').checked });
$('remCopy').onclick = () => { const t = $('remUrl').textContent; if (t.startsWith('http')) { navigator.clipboard.writeText(t); toast('Link copiado', 'ok'); } };
$('remCopyLan').onclick = () => { const l = $('remLan').textContent; if (l.startsWith('http')) { navigator.clipboard.writeText(l); toast('Link de la WiFi copiado', 'ok'); } };
$('hubBtn').onclick = () => $('hubForm').classList.toggle('hidden');
$('hubSave').onclick = async () => {
  const r = await window.api.remoteSet({ hubUrl: $('hubUrl').value, hubToken: $('hubToken').value });
  if (r.error) { $('setMsg').textContent = r.error; return; }
  $('setMsg').textContent = r.hubState && r.hubState.startsWith('✓') ? 'Inicio conectada: tu link ya aparece ahí.' : (r.hubState || 'Guardado');
  $('hubToken').value = ''; $('hubForm').classList.add('hidden'); remoteRender();
};
$('hubOff').onclick = async () => { await window.api.remoteSet({ hubUrl: '', hubToken: '' }); $('hubUrl').value = ''; $('hubForm').classList.add('hidden'); remoteRender(); };
$('remRetry').onclick = async () => { $('remUrl').textContent = 'reconectando…'; $('remDetail').textContent = ''; await window.api.remoteRetry(); remoteRender(); setTimeout(remoteRender, 5000); setTimeout(remoteRender, 15000); };
window.api.onRemoteTunnel(() => { if (!$('settingsModal').classList.contains('hidden')) remoteRender(); });
window.api.onRemoteChanged(async () => {
  // el celular cambió el pendrive o terminó una copia: refrescar con la config nueva
  const fresh = await window.api.getSettings();
  settings.oplRoot = fresh.oplRoot;
  if (typeof loadAll === 'function') loadAll();
});

// ---------- pack regalo PS1 ----------
let kitOk = false;
function packSet() { return new Set(settings.ps1Pack || []); }
function inPack(x) { return x.fromPack || packSet().has(x.path); }
let packError = null;
function packItems() { const set = packSet(); return library.filter((x) => x.fromPack || set.has(x.path)); }
function packButton() {
  const n = packItems().length;
  $('packBtn').textContent = `🎁 Pack regalo PS1${n ? ` (${n})` : ''}`;
}
const PACK_SUGGEST = ['Crash Team Racing', 'Spyro Year of the Dragon', 'Rayman', 'Metal Gear Solid', 'Resident Evil 2', 'Silent Hill', 'Final Fantasy VII',
  'Castlevania Symphony of the Night', 'Tekken 3', 'Gran Turismo 2', 'Winning Eleven 2002', 'Tony Hawk Pro Skater 2', 'Yu-Gi-Oh Forbidden Memories',
  'Harry Potter Piedra Filosofal', 'Medal of Honor', 'Driver', 'Tomb Raider II', 'Twisted Metal 2', 'MediEvil', 'Digimon World'];
function packRender() {
  const items = packItems();
  const bytes = items.reduce((a, x) => a + x.size, 0);
  $('packDir').textContent = settings.ps1PackDir || 'Sin carpeta elegida';
  $('packDirClear').classList.toggle('hidden', !settings.ps1PackDir);
  $('packSum').innerHTML = `<span class="tag ps1">${items.length} juegos</span><span class="tag cd">${gb(bytes)}</span>${kitOk ? '' : '<span class="tag none">Configura el kit en ⚙ para poder pasarlos</span>'}${packError ? `<span class="tag none">${esc(packError)}</span>` : ''}`;
  $('packList').innerHTML = items.length ? items.map((x) => `
    <div class="pk" data-path="${esc(x.path)}">
      ${coverFor(x) ? `<img class="cover" src="${coverFor(x)}" alt="" />` : '<span class="cover ph">?</span>'}
      <span>${esc(Catalog.displayName(x.name))}</span><small>${gb(x.size)}</small>
      ${x.fromPack ? '<small title="Está en la carpeta del pack: para sacarlo, sácalo de la carpeta">📁</small>' : '<button class="del" title="Quitar del pack">✕</button>'}
    </div>`).join('') : '<div class="empty">El pack está vacío. Elige la carpeta donde tienes los juegos de regalo, o haz click derecho → "Agregar al pack" sobre un juego de PS1.</div>';
}
$('packBtn').onclick = () => { packRender(); $('packModal').classList.remove('hidden'); };
$('packDirBtn').onclick = async () => {
  const d = await window.api.pickFolder(settings.ps1PackDir || settings.libraryDir);
  if (!d) return;
  settings.ps1PackDir = d; await save();
  $('packList').innerHTML = '<div class="empty">Leyendo juegos de la carpeta…</div>';
  await loadAll(); packRender(); packButton();
  const n = library.filter((x) => x.fromPack).length;
  toast(n ? `🎁 ${n} juegos de regalo encontrados en la carpeta` : 'No encontré juegos en esa carpeta (BIN/CUE o ISO)', n ? 'ok' : 'err');
};
$('packDirClear').onclick = async () => { settings.ps1PackDir = ''; await save(); await loadAll(); packRender(); packButton(); };
$('packClose').onclick = () => $('packModal').classList.add('hidden');
$('packList').addEventListener('click', async (e) => {
  const b = e.target.closest('.del');
  if (!b) return;
  const set = packSet(); set.delete(b.closest('.pk').dataset.path);
  settings.ps1Pack = [...set]; await save(); packRender(); packButton(); renderLibrary();
});
$('packSuggest').onclick = async () => {
  const ps1 = library.filter((x) => x.platform === 'ps1' && x.supported);
  if (!ps1.length) { toast('No encontré juegos de PS1 (BIN/CUE) en tu biblioteca', 'err'); return; }
  const set = packSet();
  let n = 0;
  const miss = [];
  for (const r of GameMatcher.matchList(PACK_SUGGEST.join('\n'), ps1)) {
    if (r.choice && r.level !== 'none') { if (!set.has(r.choice)) n++; set.add(r.choice); } else miss.push(r.line);
  }
  settings.ps1Pack = [...set]; await save(); packRender(); packButton(); renderLibrary();
  toast(`${n} juegos agregados al pack${miss.length ? `. No tienes: ${miss.join(', ')}` : ''}`, miss.length ? '' : 'ok');
};
$('packClear').onclick = async () => { if (!confirm('¿Vaciar el pack regalo?')) return; settings.ps1Pack = []; await save(); packRender(); packButton(); renderLibrary(); };
$('packMark').onclick = () => {
  const ids = usbIds();
  let n = 0;
  for (const x of packItems()) if (!ids.has(x.id) && !selected.has(x.path)) { selected.add(x.path); n++; }
  $('packModal').classList.add('hidden');
  renderLibrary(); renderUsb();
  toast(n ? `🎁 ${n} juegos de PS1 marcados de regalo` : 'Los juegos del pack ya están en el pendrive o marcados', n ? 'ok' : '');
};
$('settingsClose').onclick = () => $('settingsModal').classList.add('hidden');
$('optAuto').onchange = async () => { settings.autoUpdate = $('optAuto').checked; await save(); };
$('checkUpdBtn').onclick = () => { $('setMsg').textContent = 'Buscando…'; checkUpdates(true); };
$('logsBtn').onclick = () => window.api.openLogs();
$('resetUpdBtn').onclick = () => { if (confirm('¿Volver a la versión que venía con la app? Se reinicia.')) window.api.resetUpdates(); };
$('oplExeBtn2').onclick = () => $('oplExeBtn').click();

(async () => {
  settings = await window.api.getSettings();
  view = settings.view || 'list';
  document.querySelectorAll('#viewSeg button').forEach((b) => b.classList.toggle('on', b.dataset.view === view));
  const us = await window.api.updateStatus();
  if (us.loadError) toast('La actualización no cargó bien, se usó la versión original.', 'err');
  await loadStats();
  customCovers = (await window.api.coversCustom().catch(() => null)) || {};
  if (settings.popsKit) kitOk = !!(await window.api.kitStatus(settings.popsKit).catch(() => ({}))).ok;
  await loadAll();
  for (const j of queue()) if (j.status === 'copiando') j.status = 'pendiente'; // se cerró la app copiando
  packButton();
  queueButton();
  // si el pendrive guardado no está, buscar uno con OPL automáticamente
  if (usb.error) {
    const drives = await window.api.listDrives();
    const pick = drives.filter((d) => d.hasOpl);
    const cand = pick.length === 1 ? pick[0] : (!pick.length && drives.length === 1 ? drives[0] : null);
    if (cand) { await setUsbRoot(cand.root); toast(`Pendrive detectado en ${cand.root}`, 'ok'); }
  }
  checkUpdates(false);
})();
