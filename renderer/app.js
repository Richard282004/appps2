const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const gb = (b) => (b == null ? '—' : b >= 1e9 ? `${(b / 1e9).toFixed(2)} GB` : `${Math.round(b / 1e6)} MB`);

let settings = {};
let view = 'list';
const coverUrl = (id) => id ? `https://raw.githubusercontent.com/xlenore/ps2-covers/main/covers/default/${id.replace('_', '-').replace('.', '')}.jpg` : null;
let library = [];
let usb = { games: [] };
const selected = new Set();

function usbIds() { return new Set(usb.games.map((g) => g.id).filter(Boolean)); }

function status(item) {
  if (!item.supported) return { cls: 'bad', text: `Convertir a ISO (${item.ext})`, pick: false };
  if (!item.id) return { cls: 'bad', text: 'Sin ID', pick: false };
  if (usbIds().has(item.id)) return { cls: 'ok', text: 'En el pendrive', pick: true };
  return { cls: '', text: '', pick: true };
}

function visibleItems() {
  const q = $('search').value.trim().toLowerCase();
  const f = $('filter').value;
  return library.filter((it) => {
    if (q && !(`${it.name} ${it.file} ${it.id || ''}`.toLowerCase().includes(q))) return false;
    const st = status(it);
    if (f === 'new') return st.pick && st.cls !== 'ok';
    if (f === 'usb') return st.cls === 'ok';
    if (f === 'bad') return st.cls === 'bad';
    return true;
  });
}

function renderLibrary() {
  const items = visibleItems();
  const so = $('sort').value;
  if (so === 'size') items.sort((a, b) => b.size - a.size);
  else if (so === 'sizeAsc') items.sort((a, b) => a.size - b.size);
  $('libCount').textContent = `${items.length} de ${library.length} juegos · ${selected.size} marcados`;
  if (!items.length) { $('libList').innerHTML = '<div class="empty">No hay juegos que coincidan.</div>'; return; }
  const grid = view === 'grid';
  $('libList').classList.toggle('grid', grid);
  $('libList').innerHTML = items.map((it) => {
    const st = status(it);
    const sel = selected.has(it.path);
    const url = coverUrl(it.id);
    if (grid) {
      return `<div class="card-g ${sel ? 'sel' : ''} ${st.pick ? '' : 'disabled'}" data-path="${esc(it.path)}" title="${esc(it.file)}">
        <div class="img">
          <div class="ph">${esc(it.name)}</div>
          ${url ? `<img loading="lazy" src="${url}" alt="" />` : ''}
          <span class="chk">✓</span>
          ${st.text ? `<span class="badge ${st.cls}">${esc(st.text)}</span>` : ''}
        </div>
        <div class="t">${esc(it.name)}</div>
        <div class="m">${it.supported ? (it.dvd ? 'DVD' : 'CD') + ' · ' : ''}${gb(it.size)}</div>
      </div>`;
    }
    const sub = it.folder || it.file !== `${it.name}${it.ext}` ? `<small>${esc(it.folder ? `${it.folder}\\${it.file}` : it.file)}</small>` : '';
    return `<div class="item ${sel ? 'sel' : ''} ${st.pick ? '' : 'disabled'}" data-path="${esc(it.path)}">
      <input type="checkbox" ${sel ? 'checked' : ''} ${st.pick ? '' : 'disabled'} tabindex="-1" />
      ${url ? `<img class="cover" loading="lazy" src="${url}" alt="" />` : `<span class="cover ph">?</span>`}
      <div class="name"><b>${esc(it.name)}</b>${sub}</div>
      <span class="mono">${esc(it.id || '')}</span>
      <span class="tag cd">${it.supported ? (it.dvd ? 'DVD' : 'CD') : ''}</span>
      <span class="mono right">${gb(it.size)}</span>
      ${st.text ? `<span class="tag ${st.cls}">${esc(st.text)}</span>` : '<span></span>'}
    </div>`;
  }).join('');
}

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
  const n = selItems.length;
  $('transferBtn').textContent = `Pasar ${n} juego${n === 1 ? '' : 's'}${selBytes ? ` (${gb(selBytes)})` : ''}`;
  $('transferBtn').disabled = !n || !!usb.error || (usb.free != null && selBytes > usb.free);
  if (big) setMsg(`${big} juego(s) pesan más de 4 GB y el pendrive está en FAT32: se van a saltar. Formatea en exFAT para pasarlos.`, true);

  $('usbCount').textContent = usb.games.length ? `(${usb.games.length})` : '';
  $('usbList').innerHTML = usb.games.length
    ? usb.games.sort((a, b) => a.file.localeCompare(b.file)).map((g, i) => `
      <div class="usbItem" title="${esc(g.dir)}\\${esc(g.file)}">
        ${g.id ? `<img loading="lazy" src="${coverUrl(g.id)}" alt="" />` : '<span class="mini"></span>'}
        <span class="dot ${g.cover ? 'ok' : ''}" title="${g.cover ? 'Con carátula' : 'Sin carátula'}"></span>
        <span class="n">${esc(g.file.replace(/^S[A-Z]{3}_\d{3}\.\d{2}\./, '').replace(/\.iso$/i, ''))}</span>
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
  const [lib, u] = await Promise.all([window.api.scanLibrary(settings.libraryDir), window.api.usbInfo(settings.oplRoot)]);
  usb = u.error ? { games: [], error: u.error } : u;
  if (lib.error) { library = []; $('libList').innerHTML = `<div class="empty">${esc(lib.error)}</div>`; }
  else { library = lib.items; renderLibrary(); }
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
  if (e.key === 'Escape') { if (document.activeElement === $('search')) { $('search').value = ''; renderLibrary(); } $('drivesModal').classList.add('hidden'); $('settingsModal').classList.add('hidden'); if (!$('fmtCancel').disabled) $('formatModal').classList.add('hidden'); }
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
  $('fmtGo').disabled = !fmtDisk || $('fmtConfirm').value.trim().toUpperCase() !== 'BORRAR' || !$('fmtLabel').value.trim();
}
async function openFormat() {
  fmtDisk = null;
  $('drivesModal').classList.add('hidden');
  $('formatModal').classList.remove('hidden');
  $('fmtWarn').classList.add('hidden');
  $('fmtConfirm').value = '';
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
$('fmtConfirm').oninput = fmtUpdate;
$('fmtLabel').oninput = () => { $('fmtLabel').value = $('fmtLabel').value.replace(/[^A-Za-z0-9 _-]/g, ''); fmtUpdate(); };
$('fmtCancel').onclick = () => $('formatModal').classList.add('hidden');
$('fmtGo').onclick = async () => {
  $('fmtGo').disabled = true; $('fmtCancel').disabled = true;
  $('fmtMsg').classList.remove('err');
  $('fmtMsg').textContent = 'Acepta el aviso de Windows… formateando (puede tardar un poco).';
  const r = await window.api.formatDisk(fmtDisk.number, fmtDisk.size, $('fmtLabel').value);
  $('fmtCancel').disabled = false;
  if (r.error) { $('fmtMsg').textContent = r.error; $('fmtMsg').classList.add('err'); fmtUpdate(); return; }
  $('formatModal').classList.add('hidden');
  toast(`Pendrive "${r.label}" listo en ${r.root} (exFAT + carpetas OPL)`, 'ok');
  await setUsbRoot(r.root);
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
  $('pResults').innerHTML = '';
  $('cancelBtn').classList.remove('hidden');
  $('closeBtn').classList.add('hidden');
  const r = await window.api.startTransfer(items, settings.oplRoot, { downloadCovers: $('optCovers').checked });
  $('cancelBtn').classList.add('hidden');
  $('closeBtn').classList.remove('hidden');
  if (r.error) { $('pTitle').textContent = 'No se pudo copiar'; $('pResults').innerHTML = `<div class="bad">${esc(r.error)}</div>`; return; }
  const ok = r.results.filter((x) => x.status === 'ok').length;
  $('pTitle').textContent = `Listo: ${ok} de ${r.results.length} juegos copiados`;
  toast(`${ok} de ${r.results.length} juegos copiados al pendrive`, ok === r.results.length ? 'ok' : 'err');
  $('pResults').innerHTML = r.results.map((x) => x.status === 'ok'
    ? `<div class="ok">✓ ${esc(x.name)} → ${esc(x.dest)}${x.cover === 'notfound' ? ' (sin carátula disponible)' : ''}</div>`
    : `<div class="bad">✕ ${esc(x.name)}: ${esc(x.status)}</div>`).join('');
  r.results.forEach((x, i) => x.status === 'ok' && selected.delete(items[i].path));
};
window.api.onProgress((d) => {
  if (d.done) { $('pAll').style.width = '100%'; return; }
  $('pName').textContent = `${d.index + 1}/${d.count} · ${d.name} → ${d.dest}`;
  $('pFile').style.width = `${(d.copied / d.size) * 100}%`;
  $('pMeta').textContent = `${gb(d.copied)} de ${gb(d.size)} · ${(d.speed / 1e6).toFixed(1)} MB/s`;
  $('pAll').style.width = `${d.overall * 100}%`;
  const eta = d.eta == null ? '' : d.eta >= 60 ? ` · quedan ~${Math.round(d.eta / 60)} min` : ` · quedan ~${d.eta} s`;
  $('pAllMeta').textContent = `Total: ${Math.round(d.overall * 100)}%${eta}`;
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
  showBanner(`Nueva versión ${r.latest} disponible${r.notes ? ': ' + r.notes : ''}`, 'Actualizar');
  if (settings.autoUpdate !== false && !manual) doDownload();
}
$('updAction').onclick = async () => {
  if (updState === 'ready') window.api.installUpdate();
  else doDownload();
};
$('updClose').onclick = () => $('updBanner').classList.add('hidden');
$('settingsBtn').onclick = async () => {
  $('optAuto').checked = settings.autoUpdate !== false;
  $('verText').textContent = await window.api.version();
  $('setMsg').textContent = '';
  $('settingsModal').classList.remove('hidden');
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
  await loadAll();
  // si el pendrive guardado no está, buscar uno con OPL automáticamente
  if (usb.error) {
    const drives = await window.api.listDrives();
    const pick = drives.filter((d) => d.hasOpl);
    const cand = pick.length === 1 ? pick[0] : (!pick.length && drives.length === 1 ? drives[0] : null);
    if (cand) { await setUsbRoot(cand.root); toast(`Pendrive detectado en ${cand.root}`, 'ok'); }
  }
  checkUpdates(false);
})();
