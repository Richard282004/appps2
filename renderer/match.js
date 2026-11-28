// Busca en la biblioteca los juegos que vienen en una lista de texto (mensajes de clientes, OCR de fotos).
(function (root) {
  const ROMAN = { i: '1', ii: '2', iii: '3', iv: '4', v: '5', vi: '6', vii: '7', viii: '8', ix: '9', x: '10' };
  // abreviaturas típicas de clientes → nombre como suele estar en la biblioteca
  const ALIASES = {
    gow: 'god of war', pes: 'pro evolution soccer pes', nfs: 'need for speed nfs', re: 'resident evil re',
    mk: 'mortal kombat mk', sw: 'star wars', dbz: 'dragon ball z dbz', gt: 'gran turismo gt', cod: 'call of duty cod',
    mgs: 'metal gear solid mgs', ff: 'final fantasy', dmc: 'devil may cry dmc', gh: 'guitar hero', moh: 'medal of honor moh',
    pop: 'prince of persia', sh: 'silent hill', tc: 'tom clancy tc', wwe: 'wwe smackdown', we: 'winning eleven we',
    sa: 'san andreas', vc: 'vice city', lcs: 'liberty city stories', vcs: 'vice city stories', tlotr: 'lord of the rings',
    mw: 'most wanted mw', ug: 'underground', ps2: '', play: '', juego: '', juegos: '',
  };
  const STOP = new Set(['the', 'of', 'el', 'la', 'los', 'las', 'de', 'del', 'y', 'and', 'a', 'en', 'iso', 'ntsc', 'pal', 'esp', 'espanol', 'latino', 'europe', 'usa', 'version', 'v1', 'v2']);

  function norm(s) {
    return String(s || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/\.(iso|bin|cue)$/i, '')
      .replace(/^s[cl][a-z]{2}[_-]\d{3}\.?\d{2}\.?/i, '')
      .replace(/[\(\[][^\)\]]*[\)\]]/g, ' ')
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();
  }

  function tokens(s, expand) {
    const out = [];
    // "gta4", "pes2014", "mgs3" → separar letras y números
    const raw = norm(s).split(' ').flatMap((t) => { const m = t.match(/^([a-z]{2,})(\d+)$/); return m ? [m[1], m[2]] : [t]; });
    for (let t of raw) {
      if (!t) continue;
      if (ROMAN[t]) t = ROMAN[t];
      if (expand && ALIASES[t] !== undefined) { out.push(...ALIASES[t].split(' ').filter(Boolean)); continue; }
      out.push(t);
    }
    return out;
  }

  function bigrams(s) {
    const b = new Map();
    const x = ` ${s} `;
    for (let i = 0; i < x.length - 1; i++) { const g = x.slice(i, i + 2); b.set(g, (b.get(g) || 0) + 1); }
    return b;
  }
  function dice(a, b) {
    if (!a || !b) return 0;
    const A = bigrams(a), B = bigrams(b);
    let inter = 0, total = 0;
    for (const [g, n] of A) { inter += Math.min(n, B.get(g) || 0); total += n; }
    for (const n of B.values()) total += n;
    return total ? (2 * inter) / total : 0;
  }
  // palabra parecida (tolera faltas: "batlefront" ~ "battlefront")
  function wordSim(a, b) {
    if (a === b) return 1;
    if (/^\d+$/.test(a) || /^\d+$/.test(b)) return 0;
    if (a.length >= 4 && (b.startsWith(a) || a.startsWith(b))) return 0.85;
    return dice(a, b) >= 0.7 ? 0.8 : 0;
  }

  function prepare(item) {
    const t = tokens(item.name, true).concat(tokens(item.file, true));
    const words = [...new Set(t.filter((w) => !STOP.has(w)))];
    return { item, words, nums: words.filter((w) => /^\d+$/.test(w)), flat: norm(item.name) };
  }

  function score(q, c) {
    if (!q.words.length) return 0;
    let hit = 0;
    for (const w of q.words) {
      let best = 0;
      for (const cw of c.words) { const s = wordSim(w, cw); if (s > best) best = s; if (best === 1) break; }
      hit += best;
    }
    const coverage = hit / q.words.length;                 // cuánto de lo que pidió está en el nombre
    const precision = Math.min(1, hit / Math.max(c.words.length, 1)); // cuánto del nombre explica lo pedido
    let s = coverage * 0.75 + precision * 0.15 + dice(q.flat, c.flat) * 0.1;
    // números: "GTA 3" no es "GTA 4"; "PES 2013" no es "PES 2014"
    if (q.nums.length) {
      const ok = q.nums.every((n) => c.nums.includes(n));
      s *= ok ? 1.05 : 0.55;
    } else if (c.nums.some((n) => n !== '1' && n.length < 4)) {
      s *= 0.92; // pidió "God of War" → preferir el 1 antes que el 2
    }
    return Math.min(1, s);
  }

  // Separa un mensaje en posibles nombres de juegos
  function splitLines(text) {
    return String(text || '')
      .replace(/\r/g, '')
      .split(/\n|;|•|·|\|/)
      .flatMap((l) => (l.split(',').length > 2 ? l.split(',') : [l]))
      .map((l) => l
        .replace(/^\s*(\d{1,3}\s*[\.\)\-:]|[-*–>✅✔️☑️🎮]+)\s*/u, '')
        .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, '')
        .replace(/\s+/g, ' ')
        .trim())
      .filter((l) => l.length >= 2 && /[a-z0-9]/i.test(l) && !isChatter(l));
  }

  // saludos y frases del mensaje que no son juegos ("hola, quiero estos porfa:")
  const CHAT = new Set(('hola buenas buenos dias tardes noches holi wena weena quiero quisiera necesito me puedes podrias poner pasar cargar ' +
    'estos estas los las juegos juego lista porfa porfavor por favor gracias saludos amigo hermano bro oye tienes tiene hay ' +
    'para mi play ps2 playstation 2 el la de y que q tambien ademas o con un una esos esas ok vale dale si no cuanto sale precio pendrive usb gb').split(' '));
  function isChatter(l) {
    if (/:\s*$/.test(l) && l.split(' ').length > 2) return true;
    const w = norm(l).split(' ').filter(Boolean);
    return w.length > 0 && w.every((x) => CHAT.has(x));
  }

  function matchList(text, library) {
    const cands = library.filter((i) => i.supported && i.id).map(prepare);
    return splitLines(text).map((line) => {
      const qw = [...new Set(tokens(line, true).filter((w) => !STOP.has(w)))];
      const q = { words: qw, nums: qw.filter((w) => /^\d+$/.test(w)), flat: norm(line) };
      const ranked = cands.map((c) => ({ item: c.item, score: score(q, c) }))
        .filter((r) => r.score > 0.25)
        .sort((a, b) => b.score - a.score)
        .slice(0, 6);
      const best = ranked[0];
      let level = !best ? 'none' : best.score >= 0.72 ? 'sure' : best.score >= 0.45 ? 'check' : 'none';
      // dos candidatos casi empatados ("call of duty") → que lo revise una persona
      if (level === 'sure' && ranked[1] && best.score - ranked[1].score < 0.06) level = 'check';
      return { line, options: ranked, choice: level === 'none' ? null : best.item.path, level };
    });
  }

  const api = { matchList, splitLines, norm };
  if (typeof module !== 'undefined') module.exports = api; else root.GameMatcher = api;
})(typeof window !== 'undefined' ? window : globalThis);
