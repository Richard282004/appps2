// Dibuja el catálogo de juegos como imágenes (PNG) listas para Facebook / WhatsApp.
(function (root) {
  const W = 1080;
  const PAD = 48;

  // "God of War II (Europe) (Es,Fr,De)" → "God of War II"
  function displayName(name) {
    return String(name)
      .replace(/\.(iso|bin|cue)$/i, '')
      .replace(/^S[CL][A-Z]{2}[_-]\d{3}\.?\d{2}\.?/i, '')
      .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')
      .replace(/\b(ntsc|pal|esp|eng|usa|europe|v\d+(\.\d+)*|iso)\b/gi, ' ')
      .replace(/[_]+/g, ' ')
      .replace(/\s+-\s*$/, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function loadImg(src) {
    return new Promise((res) => {
      if (!src) return res(null);
      const i = new Image();
      i.onload = () => res(i);
      i.onerror = () => res(null);
      i.src = src;
    });
  }

  function rr(ctx, x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }

  function wrap(ctx, text, maxW, maxLines) {
    const words = text.split(' ');
    const lines = [];
    let cur = '';
    for (const w of words) {
      const t = cur ? `${cur} ${w}` : w;
      if (ctx.measureText(t).width <= maxW) cur = t;
      else { if (cur) lines.push(cur); cur = w; }
    }
    if (cur) lines.push(cur);
    if (lines.length > maxLines) {
      lines.length = maxLines;
      let last = lines[maxLines - 1];
      while (ctx.measureText(last + '…').width > maxW && last.length > 1) last = last.slice(0, -1);
      lines[maxLines - 1] = last.trim() + '…';
    }
    return lines;
  }

  function background(ctx, h, theme) {
    const g = ctx.createLinearGradient(0, 0, W, h);
    g.addColorStop(0, theme.bg1);
    g.addColorStop(1, theme.bg2);
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, h);
    const glow = ctx.createRadialGradient(W * 0.85, 0, 10, W * 0.85, 0, 700);
    glow.addColorStop(0, theme.glow);
    glow.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, Math.min(h, 900));
  }

  const THEMES = {
    azul: { bg1: '#0b1022', bg2: '#151b38', glow: 'rgba(61,123,253,.35)', accent: '#5b8cff', text: '#ffffff', muted: '#a8b3cf', card: '#1c2342' },
    negro: { bg1: '#0a0a0b', bg2: '#17171a', glow: 'rgba(255,255,255,.10)', accent: '#e5e5e5', text: '#ffffff', muted: '#9a9aa2', card: '#222226' },
    rojo: { bg1: '#1a0708', bg2: '#2b0d10', glow: 'rgba(229,83,75,.35)', accent: '#ff6b5e', text: '#ffffff', muted: '#d7aaa6', card: '#3a1316' },
    verde: { bg1: '#06150e', bg2: '#0d2419', glow: 'rgba(47,182,124,.35)', accent: '#3fd08f', text: '#ffffff', muted: '#a6cdb9', card: '#123224' },
  };

  async function renderPages(games, covers, opt) {
    const theme = THEMES[opt.theme] || THEMES.azul;
    const cols = opt.cols;
    const gap = 20;
    const cw = Math.floor((W - PAD * 2 - gap * (cols - 1)) / cols);
    const ch = Math.round(cw * 1.4);
    const nameH = 54;
    const rowH = ch + nameH + gap;
    const per = opt.perPage > 0 ? opt.perPage : games.length;
    const pages = [];
    const total = Math.max(1, Math.ceil(games.length / per));
    const imgs = {};
    await Promise.all(games.map(async (g) => { imgs[g.id] = await loadImg(covers[g.id]); }));

    for (let p = 0; p < total; p++) {
      const slice = games.slice(p * per, p * per + per);
      const rows = Math.ceil(slice.length / cols);
      const headH = opt.subtitle ? 210 : 170;
      const footH = 96;
      const H = headH + rows * rowH + footH;
      const c = document.createElement('canvas');
      c.width = W; c.height = H;
      const ctx = c.getContext('2d');
      background(ctx, H, theme);

      // encabezado
      ctx.textBaseline = 'alphabetic';
      ctx.fillStyle = theme.accent;
      ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
      ctx.fillText((opt.kicker || 'CATÁLOGO PS2').toUpperCase(), PAD, 72);
      ctx.fillStyle = theme.text;
      ctx.font = '800 54px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(wrap(ctx, opt.title || 'Juegos disponibles', W - PAD * 2 - 220, 1)[0], PAD, 132);
      if (opt.subtitle) {
        ctx.fillStyle = theme.muted;
        ctx.font = '400 26px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(wrap(ctx, opt.subtitle, W - PAD * 2, 1)[0], PAD, 176);
      }
      // contador
      const badge = `${games.length} juegos`;
      ctx.font = '700 24px "Segoe UI", system-ui, sans-serif';
      const bw = ctx.measureText(badge).width + 36;
      ctx.fillStyle = theme.accent;
      rr(ctx, W - PAD - bw, 52, bw, 46, 23); ctx.fill();
      ctx.fillStyle = theme.bg1;
      ctx.fillText(badge, W - PAD - bw + 18, 84);

      // grilla
      slice.forEach((g, i) => {
        const x = PAD + (i % cols) * (cw + gap);
        const y = headH + Math.floor(i / cols) * rowH;
        ctx.save();
        ctx.shadowColor = 'rgba(0,0,0,.45)'; ctx.shadowBlur = 18; ctx.shadowOffsetY = 8;
        ctx.fillStyle = theme.card;
        rr(ctx, x, y, cw, ch, 12); ctx.fill();
        ctx.restore();
        ctx.save();
        rr(ctx, x, y, cw, ch, 12); ctx.clip();
        const img = imgs[g.id];
        if (img) {
          // recortar tipo "cover" para llenar la caja
          const s = Math.max(cw / img.width, ch / img.height);
          const iw = img.width * s, ih = img.height * s;
          ctx.drawImage(img, x + (cw - iw) / 2, y + (ch - ih) / 2, iw, ih);
        } else {
          const gg = ctx.createLinearGradient(x, y, x + cw, y + ch);
          gg.addColorStop(0, theme.card); gg.addColorStop(1, theme.bg2);
          ctx.fillStyle = gg; ctx.fillRect(x, y, cw, ch);
          ctx.fillStyle = theme.text;
          ctx.font = `700 ${Math.round(cw / 8)}px "Segoe UI", system-ui, sans-serif`;
          const ls = wrap(ctx, g.name, cw - 24, 4);
          const lh = Math.round(cw / 6.5);
          ls.forEach((l, k) => { const tw = ctx.measureText(l).width; ctx.fillText(l, x + (cw - tw) / 2, y + ch / 2 - ((ls.length - 1) * lh) / 2 + k * lh + lh / 3); });
        }
        ctx.restore();
        if (opt.hotBadge && g.hot) {
          ctx.font = '700 17px "Segoe UI", system-ui, sans-serif';
          const t = '🔥 Más pedido';
          const tw = ctx.measureText(t).width + 18;
          ctx.fillStyle = 'rgba(0,0,0,.72)';
          rr(ctx, x + 8, y + ch - 38, tw, 30, 15); ctx.fill();
          ctx.fillStyle = '#ffb36b';
          ctx.fillText(t, x + 17, y + ch - 17);
        }
        ctx.fillStyle = theme.text;
        ctx.font = '600 19px "Segoe UI", system-ui, sans-serif';
        wrap(ctx, g.name, cw, 2).forEach((l, k) => ctx.fillText(l, x, y + ch + 26 + k * 23));
      });

      // pie
      ctx.fillStyle = 'rgba(255,255,255,.08)';
      ctx.fillRect(PAD, H - footH + 14, W - PAD * 2, 1);
      ctx.fillStyle = theme.muted;
      ctx.font = '500 22px "Segoe UI", system-ui, sans-serif';
      ctx.fillText(wrap(ctx, opt.footer || '', W - PAD * 2 - 160, 1)[0] || '', PAD, H - 34);
      if (total > 1) {
        const pg = `${p + 1} / ${total}`;
        ctx.font = '700 22px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(pg, W - PAD - ctx.measureText(pg).width, H - 34);
      }
      pages.push(c.toDataURL('image/png'));
    }
    return pages;
  }

  root.Catalog = { renderPages, displayName, THEMES };
})(window);
