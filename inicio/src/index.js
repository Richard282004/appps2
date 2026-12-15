// Inicio · todas mis páginas en un solo lugar (Cloudflare Worker + Durable Object)
import { DurableObject } from 'cloudflare:workers';
import { PAGE, ICON_B64 } from './page.js';

const enc = new TextEncoder();
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const rand = (n = 32) => hex(crypto.getRandomValues(new Uint8Array(n)));
const json = (obj, status = 200, headers = {}) =>
  new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });

async function pbkdf2(password, salt) {
  const key = await crypto.subtle.importKey('raw', enc.encode(String(password)), 'PBKDF2', false, ['deriveBits']);
  return hex(await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: enc.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256));
}
function sameStr(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let r = 0;
  for (let i = 0; i < a.length; i++) r |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return r === 0;
}
const cookieOf = (req) => (String(req.headers.get('Cookie') || '').match(/(?:^|;\s*)ini=([a-f0-9]{64})/) || [])[1];
const cleanUrl = (u) => {
  try { const x = new URL(String(u).trim()); return /^https?:$/.test(x.protocol) ? x.href : null; } catch { return null; }
};

export default {
  async fetch(request, env) {
    const stub = env.STORE.get(env.STORE.idFromName('main'));
    return stub.fetch(request);
  },
};

export class Store extends DurableObject {
  async cfg() {
    if (!this._cfg) this._cfg = (await this.ctx.storage.get('cfg')) || { pages: [], sessions: {}, opl: null };
    return this._cfg;
  }
  async save() { await this.ctx.storage.put('cfg', this._cfg); }

  async authed(req) {
    const c = await this.cfg();
    const t = cookieOf(req);
    const exp = t && c.sessions[t];
    return !!exp && exp > Date.now();
  }

  async fetch(req) {
    const url = new URL(req.url);
    const p = url.pathname;
    const ip = req.headers.get('CF-Connecting-IP') || '';
    const c = await this.cfg();
    const sec = { 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer', 'X-Content-Type-Options': 'nosniff' };

    if (req.method === 'GET' && p === '/') return new Response(PAGE, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', ...sec } });
    if (p === '/icon.png') return new Response(Uint8Array.from(atob(ICON_B64), (ch) => ch.charCodeAt(0)), { headers: { 'Content-Type': 'image/png', 'Cache-Control': 'public, max-age=604800' } });
    if (p === '/manifest.json') return json({ name: 'Inicio', short_name: 'Inicio', start_url: '/', display: 'standalone', background_color: '#111317', theme_color: '#111317', icons: [{ src: '/icon.png', sizes: '180x180', type: 'image/png' }] });

    // la app OPL Transfer del PC avisa su link nuevo (con su código, sin sesión)
    if (p === '/api/opl' && req.method === 'POST') {
      const auth = (req.headers.get('Authorization') || '').replace(/^Bearer\s+/i, '');
      if (!c.oplToken || !sameStr(auth, c.oplToken)) return json({ error: 'código inválido' }, 401);
      const body = await req.json().catch(() => ({}));
      const link = cleanUrl(body.url);
      if (!link || !link.startsWith('https://')) return json({ error: 'link inválido' }, 400);
      c.opl = { url: link, at: Date.now(), version: String(body.version || '').slice(0, 20) };
      await this.save();
      return json({ ok: true });
    }

    if (p === '/api/me') return json({ setup: !c.passHash, authed: await this.authed(req) });

    if (req.method === 'POST' && req.headers.get('X-Ini') !== '1') return json({ error: 'origen' }, 403);

    if (p === '/api/setup' && req.method === 'POST') {
      if (c.passHash) return json({ error: 'La clave ya existe' }, 400);
      const { password } = await req.json().catch(() => ({}));
      if (!/^\d{6,12}$/.test(String(password || ''))) return json({ error: 'La clave debe ser de 6 a 12 números.' }, 400);
      c.salt = rand(16); c.passHash = await pbkdf2(password, c.salt);
      return this.newSession(c);
    }
    if (p === '/api/login' && req.method === 'POST') {
      c.fails = c.fails || {};
      const f = c.fails[ip];
      if (f && f.lock > Date.now()) return json({ error: 'Demasiados intentos. Espera 10 minutos.' }, 429);
      const { password } = await req.json().catch(() => ({}));
      if (!c.passHash || !sameStr(await pbkdf2(password || '', c.salt), c.passHash)) {
        const n = (f && f.until > Date.now() ? f.n : 0) + 1;
        c.fails[ip] = { n: n >= 5 ? 0 : n, until: Date.now() + 15 * 60000, lock: n >= 5 ? Date.now() + 10 * 60000 : 0 };
        await this.save();
        return json({ error: 'Clave incorrecta' }, 401);
      }
      delete c.fails[ip];
      return this.newSession(c);
    }

    if (!(await this.authed(req))) return json({ error: 'login' }, 401);

    if (p === '/api/logout' && req.method === 'POST') {
      delete c.sessions[cookieOf(req)]; await this.save();
      return json({ ok: true }, 200, { 'Set-Cookie': 'ini=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict' });
    }
    if (p === '/api/data') return json({ pages: c.pages, opl: c.opl, hasToken: !!c.oplToken });
    if (p === '/api/pages' && req.method === 'POST') {
      const { pages } = await req.json().catch(() => ({}));
      if (!Array.isArray(pages) || pages.length > 200) return json({ error: 'lista inválida' }, 400);
      const out = [];
      for (const x of pages) {
        const link = cleanUrl(x && x.url);
        if (!link) return json({ error: `Link inválido: ${String(x && x.url).slice(0, 60)}` }, 400);
        out.push({
          id: /^[a-z0-9]{6,32}$/.test(x.id || '') ? x.id : rand(6),
          name: String(x.name || new URL(link).hostname).slice(0, 40),
          url: link,
          icon: x.icon ? cleanUrl(x.icon) || '' : '',
          group: String(x.group || '').slice(0, 30),
        });
      }
      c.pages = out; await this.save();
      return json({ ok: true, pages: out });
    }
    if (p === '/api/token' && req.method === 'POST') {
      c.oplToken = rand(24); await this.save();
      return json({ token: c.oplToken });
    }
    if (p === '/api/password' && req.method === 'POST') {
      const { current, password } = await req.json().catch(() => ({}));
      if (!sameStr(await pbkdf2(current || '', c.salt), c.passHash)) return json({ error: 'La clave actual no es correcta' }, 401);
      if (!/^\d{6,12}$/.test(String(password || ''))) return json({ error: 'La clave nueva debe ser de 6 a 12 números.' }, 400);
      c.salt = rand(16); c.passHash = await pbkdf2(password, c.salt);
      c.sessions = {};
      return this.newSession(c);
    }
    if (p === '/api/icon') return this.icon(url.searchParams.get('u'));
    return json({ error: 'no existe' }, 404);
  }

  async newSession(c) {
    const t = rand(32);
    const now = Date.now();
    for (const [k, e] of Object.entries(c.sessions || {})) if (e < now) delete c.sessions[k];
    c.sessions = c.sessions || {};
    c.sessions[t] = now + 30 * 864e5;
    await this.save();
    return json({ ok: true }, 200, { 'Set-Cookie': `ini=${t}; Path=/; Max-Age=2592000; Secure; HttpOnly; SameSite=Strict` });
  }

  // ícono de una página: apple-touch-icon o favicon de su HTML, si no /favicon.ico
  async icon(u) {
    const link = cleanUrl(u);
    if (!link) return new Response('', { status: 404 });
    const cache = caches.default;
    const key = new Request(`https://icon.cache/${encodeURIComponent(new URL(link).origin)}`);
    const hit = await cache.match(key);
    if (hit) return hit;
    const origin = new URL(link).origin;
    const tries = [];
    try {
      const html = await (await fetch(link, { redirect: 'follow', cf: { cacheTtl: 3600 } })).text();
      const tags = html.slice(0, 200000).match(/<link[^>]+>/gi) || [];
      const pick = (re) => { for (const t of tags) if (re.test(t)) { const h = (t.match(/href=["']?([^"' >]+)/i) || [])[1]; if (h) return new URL(h, link).href; } return null; };
      const a = pick(/rel=["']?apple-touch-icon/i); if (a) tries.push(a);
      const b = pick(/rel=["']?(shortcut )?icon/i); if (b) tries.push(b);
    } catch {}
    tries.push(`${origin}/favicon.ico`);
    for (const t of tries) {
      try {
        if (t.startsWith('data:')) continue;
        const r = await fetch(t, { redirect: 'follow' });
        const type = r.headers.get('Content-Type') || '';
        if (r.ok && /image|icon|octet/.test(type)) {
          const buf = await r.arrayBuffer();
          if (buf.byteLength < 30 || buf.byteLength > 1024 * 1024) continue;
          const out = new Response(buf, { headers: { 'Content-Type': /image/.test(type) ? type : 'image/x-icon', 'Cache-Control': 'public, max-age=86400' } });
          await cache.put(key, out.clone());
          return out;
        }
      } catch {}
    }
    return new Response('', { status: 404 });
  }
}
