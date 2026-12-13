/* ====== FUENTES (scrapers) ======
   Cada fuente implementa:
     latest()          -> [{title,url,cover}]
     search(q)         -> [{title,url,cover}]
     genre(g)          -> [{title,url,cover}]
     detail(url)       -> {title,cover,synopsis,episodes:[numeros]}
     episodeUrl(url,n) -> url del capítulo
     servers(epUrl)    -> [{name,url}]  (url de reproductor embebido)
   Para añadir otra web, copia una fuente y cámbiale los selectores. */

const UA = 'Mozilla/5.0 (Linux; Android 13; Pixel 7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36';

async function get(url, referer) {
  const headers = { 'User-Agent': UA, 'Accept-Language': 'es-ES,es;q=0.9' };
  if (referer) headers['Referer'] = referer;
  const r = await fetch(url, { headers });
  if (!r.ok) throw new Error('HTTP ' + r.status + ' en ' + url);
  return r.text();
}
const toDoc = h => new DOMParser().parseFromString(h, 'text/html');
const abs = (u, base) => { try { return new URL(u, base).href; } catch (e) { return u; } };
const unesc = s => s.replace(/\\u002F/gi, '/').replace(/\\\//g, '/').replace(/&amp;/g, '&');
const uniqBy = (arr, key) => { const s = new Set(); return arr.filter(x => !s.has(x[key]) && s.add(x[key])); };


/* ---- Extractor de enlace directo (para reproducir sin anuncios) ---- */
function unpackAll(html) {
  const out = [];
  const re = /eval\(function\(p,a,c,k,e,[dr]\)\{[\s\S]*?\}\('([\s\S]*?)',(\d+),(\d+),'([\s\S]*?)'\.split\('\|'\)/g;
  let m;
  while ((m = re.exec(html))) {
    try {
      let p = m[1].replace(/\\'/g, "'").replace(/\\\\/g, '\\');
      const a = +m[2]; let c = +m[3]; const k = m[4].split('|');
      const e = n => (n < a ? '' : e(parseInt(n / a))) + ((n = n % a) > 35 ? String.fromCharCode(n + 29) : n.toString(36));
      const d = {};
      while (c--) d[e(c)] = k[c] || e(c);
      out.push(p.replace(/\b\w+\b/g, w => (d[w] !== undefined ? d[w] : w)));
    } catch (e) {}
  }
  return out;
}
async function resolveDirect(url, referer) {
  if (/\.(m3u8|mp4)(\?|#|$)/i.test(url)) return { url };
  const html = await get(url, referer);
  const text = [html, ...unpackAll(html)].join('\n').replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
  const bad = /\.(jpg|jpeg|png|webp|gif|vtt|srt|ass|js|css)(\?|$)/i;
  const pats = [
    /["']?(?:file|src|source|hls\d?|url|video_url|contentUrl)["']?\s*[:=]\s*["'](https?:[^"'\s]+?\.m3u8[^"'\s]*)["']/i,
    /["']?(?:file|src|source|video_url|contentUrl|url)["']?\s*[:=]\s*["'](https?:[^"'\s]+?\.mp4[^"'\s]*)["']/i,
    /(https?:\/\/[^"'\s\\<>]+\.m3u8[^"'\s\\<>]*)/i,
    /<source[^>]+src=["']([^"']+)["']/i,
    /(https?:\/\/[^"'\s\\<>]+\.mp4[^"'\s\\<>]*)/i
  ];
  for (const p of pats) {
    const m = text.match(p);
    if (m) { const u = abs(m[1].replace(/&amp;/g, '&'), url); if (!bad.test(u)) return { url: u }; }
  }
  return null;
}

/* ---------- JKAnime ---------- */
const JK = {
  id: 'jkanime', name: 'JKAnime', base: 'https://jkanime.net',
  root(u) {                       // https://jkanime.net/slug/12/ -> https://jkanime.net/slug/
    const p = new URL(u).pathname.split('/').filter(Boolean);
    return this.base + '/' + p[0] + '/';
  },
  parseList(doc) {
    const items = [];
    const nodes = doc.querySelectorAll('.anime__item, .col-lg-4, .col-md-4, .col-lg-3, .col-md-3, .col-6, article');
    
    nodes.forEach(el => {
      const a = el.querySelector('a[href]');
      if (!a) return;
      const href = a.getAttribute('href');
      if (!href || href.includes('/buscar/') || href.includes('/genero/') || href.includes('/directorio/') || href.includes('/ajax/') || href.includes('discord') || href.includes('t.me')) return;

      const pic = el.querySelector('[data-setbg]');
      const img = el.querySelector('img');
      
      const imgUrl = (pic && pic.dataset && pic.dataset.setbg) || (img && (img.src || img.dataset.src)) || '';
      if (imgUrl.toLowerCase().includes('logo') || (img && img.alt && img.alt.toLowerCase().includes('logo'))) return;

      const titleEl = el.querySelector('h5, h3, h4, .title, span') || a;
      let title = titleEl ? titleEl.textContent.trim() : '';
      if (!title && img) title = img.alt || '';
      if (!title) {
        const h = el.querySelector('a');
        if (h) title = h.textContent.trim();
      }

      if (title && !title.toLowerCase().includes('logo') && title.length > 1) {
        items.push({
          title: title,
          url: JK.root(abs(href, JK.base)),
          cover: abs(imgUrl, JK.base)
        });
      }
    });

    return uniqBy(items, 'url');
  },
  async latest() { return this.parseList(toDoc(await get(this.base + '/'))); },
  async search(q) { return this.parseList(toDoc(await get(this.base + '/buscar/' + encodeURIComponent(q) + '/'))); },
  async genre(g) {
    try {
      return this.parseList(toDoc(await get(this.base + '/genero/' + g + '/')));
    } catch (e) { return []; }
  },
  async detail(url) {
    const html = await get(url);
    const d = toDoc(html);
    const meta = p => (d.querySelector('meta[property="' + p + '"]') || {}).content || '';
    const title = (d.querySelector('.anime__details__title h3') || d.querySelector('h1,h3') || {}).textContent || meta('og:title');
    const picEl = d.querySelector('.anime__details__pic');
    const cover = (picEl && picEl.dataset.setbg) || meta('og:image');
    const synEl = d.querySelector('.anime__details__text p');
    const synopsis = (synEl && synEl.textContent.trim()) || meta('og:description');
    let eps = [];
    // 1) endpoint ajax de episodios
    try {
      const idEl = d.querySelector('#guardar-anime');
      const id = idEl && idEl.dataset.anime;
      if (id) {
        let page = 1, last = 1;
        do {
          const j = JSON.parse(await get(this.base + '/ajax/episodes/' + id + '/' + page + '/', url));
          const arr = Array.isArray(j) ? j : (j.data || j.episodes || []);
          arr.forEach(e => { const n = parseInt(e.number ?? e.episode ?? e.id); if (n) eps.push(n); });
          last = parseInt(j.last_page || j.lastPage || 1) || 1;
          page++;
        } while (page <= last && page <= 40);
      }
    } catch (e) { /* cae al plan B */ }
    // 2) plan B: contar por texto / enlaces
    if (!eps.length) {
      let max = 0;
      const m = html.match(/Episodios[^0-9<]{0,25}(?:<[^>]+>\s*)*(\d+)/i);
      if (m) max = parseInt(m[1]);
      const re = new RegExp(url.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(\\d+)/?', 'g');
      let x; while ((x = re.exec(html))) max = Math.max(max, parseInt(x[1]));
      for (let i = 1; i <= max; i++) eps.push(i);
    }
    eps = [...new Set(eps)].sort((a, b) => a - b);
    return { title: title.trim(), cover: abs(cover, this.base), synopsis, episodes: eps };
  },
  episodeUrl(url, n) { return url.replace(/\/?$/, '/') + n + '/'; },
  resolve(u) { return resolveDirect(u, this.base + '/'); },
  async servers(epUrl) {
    const html = await get(epUrl, this.base + '/');
    const out = [];
    const add = (name, url) => {
      if (!url || !/^https?:/i.test(url) || out.some(o => o.url === url)) return;
      if (out.some(o => o.name === name)) name += ' (2)';
      out.push({ name, url });
    };
    let list = [];
    const m = html.match(/var servers\s*=\s*(\[[\s\S]*?\]);/);
    if (m) { try { list = JSON.parse(m[1]); } catch (e) {} }
    const names = list.map(s => s.server);
    // etiquetas reales de las pestañas del reproductor (Desu, Magi, ...)
    const pdoc = toDoc(html);
    const tabLabel = {};
    pdoc.querySelectorAll('[onclick*="video["], [data-video], [data-id]').forEach(t => {
      const oc = t.getAttribute('onclick') || '';
      const mm = oc.match(/video\[(\d+)\]/);
      const idx = mm ? mm[1] : (t.getAttribute('data-video') || null);
      const txt = (t.textContent || '').trim();
      if (idx !== null && txt && txt.length < 30 && !(idx in tabLabel)) tabLabel[idx] = txt;
    });
    const found = [];
    const reIdx = /video\[(\d+)\]\s*=/g; let q;
    while ((q = reIdx.exec(html))) found.push(+q[1]);
    const base0 = found.length ? Math.min(...found) : 1;        // los indices pueden empezar en 0 o en 1
    const nameOf = i => tabLabel[i] || names[i - base0] || ('Servidor ' + (i - base0 + 1));
    // 1) todos los video[n] = '<iframe src=...>'
    const snippets = [];
    const re = /video\[(\d+)\]\s*=\s*(['"])([\s\S]*?)\2\s*;/g;
    let x;
    while ((x = re.exec(html))) {
      snippets.push(x[0].slice(0, 260));
      const s = x[3].match(/src=\\?["']([^"'\\\s]+)/);
      if (s) add(nameOf(+x[1]), abs(unesc(s[1]), this.base));
    }
    // 2) "remote" en base64 -> si es una URL, es un embed directo
    list.forEach(sv => {
      try { const d = atob(sv.remote); if (/^https?:\/\//i.test(d)) add(sv.server, d); } catch (e) {}
    });
    // 3) cualquier iframe suelto
    if (!out.length) toDoc(html).querySelectorAll('iframe[src]').forEach((f, i) => add('Servidor ' + (i + 1), abs(f.getAttribute('src'), this.base)));
    out.diag = 'JKAnime\nservers=' + (m ? m[1].slice(0, 2500) : '(no encontrado)') +
      '\n\ntabs=' + JSON.stringify(tabLabel) + ' base0=' + base0 + '\n\nvideo[] (' + snippets.length + '):\n' + snippets.join('\n') + '\n\nencontrados: ' + out.map(o => o.name).join(', ');
    return out;
  }
};

/* ---------- AnimeAV1 ---------- */
const AV = {
  id: 'animeav1', name: 'AnimeAV1', base: 'https://animeav1.com',
  slugOf(href) {
    const p = new URL(abs(href, AV.base)).pathname.split('/').filter(Boolean);
    return p[0] === 'media' && p.length === 2 ? p[1] : null;
  },
  parseList(doc) {
    const out = [];
    doc.querySelectorAll('a[href*="/media/"]').forEach(a => {
      const slug = AV.slugOf(a.getAttribute('href'));
      if (!slug) return;
      // sube por el DOM hasta el contenedor de la tarjeta (que tenga imagen y un solo anime)
      let box = a, best = null;
      for (let i = 0; i < 6; i++) {
        box = box.parentElement;
        if (!box || box === doc.body) break;
        const slugs = new Set([...box.querySelectorAll('a[href*="/media/"]')].map(l => (new URL(abs(l.getAttribute('href'), AV.base)).pathname.split('/')[2])));
        if (slugs.size > 1) break;
        if (box.querySelector('img')) best = box;
      }
      if (!best) return;
      const imgs = [...best.querySelectorAll('img')];
      const img = imgs.find(i => /covers/.test(i.getAttribute('src') || '')) || imgs[0];
      const h = best.querySelector('h3,h2');
      const title = ((h && h.textContent) || (img.getAttribute('alt') || '').replace(/^(Portada|Póster) de /, '')).trim();
      if (!title) return;
      out.push({ title, url: AV.base + '/media/' + slug, cover: abs(img.getAttribute('src') || img.dataset.src || '', AV.base) });
    });
    return uniqBy(out, 'url');
  },
  async latest() { return this.parseList(toDoc(await get(this.base + '/catalogo'))); },
  async search(q) { return this.parseList(toDoc(await get(this.base + '/catalogo?search=' + encodeURIComponent(q)))); },
  async genre(g) {
    try {
      const qMap = { romance: 'romance', accion: 'accion', comedia: 'comedia', fantasia: 'fantasia' };
      return this.search(qMap[g] || g);
    } catch (e) { return []; }
  },
  async detail(url) {
    const html = await get(url);
    const d = toDoc(html);
    const meta = p => (d.querySelector('meta[property="' + p + '"]') || {}).content || '';
    const slug = new URL(url).pathname.split('/').filter(Boolean)[1];
    const nums = new Set();
    const re = new RegExp('/media/' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '/(\\d+)', 'g');
    let x; while ((x = re.exec(html))) nums.add(parseInt(x[1]));
    const poster = [...d.querySelectorAll('img')].find(i => /covers/.test(i.getAttribute('src') || ''));
    const descM = d.querySelector('meta[name="description"]');
    return {
      title: ((d.querySelector('h1') || {}).textContent || meta('og:title')).trim(),
      cover: abs((poster && poster.getAttribute('src')) || meta('og:image'), this.base),
      synopsis: meta('og:description') || (d.querySelector('h1') && d.querySelector('h1').parentElement.querySelector('p') || {}).textContent || (descM && descM.content) || '',
      episodes: [...nums].sort((a, b) => a - b)
    };
  },
  episodeUrl(url, n) { return url.replace(/\/$/, '') + '/' + n; },
  resolve(u) { return resolveDirect(u, this.base + '/'); },
  async servers(epUrl) {
    const html = await get(epUrl, this.base + '/');
    const out = [];
    const junk = u => /animeav1\.com|discord\.gg|google|gstatic|w3\.org|svelte|github|schema\.org|\.(jpg|jpeg|png|webp|avif|svg|css|ico|woff2?)(\?|$)/i.test(u);
    const add = (lang, name, url) => {
      url = unesc(String(url));
      if (!/^https?:/i.test(url) || junk(url) || out.some(o => o.url === url)) return;
      out.push({ name: (lang ? lang + ' · ' : '') + name, url });
    };
    // A) objetos {server:"..",url:".."} dentro del HTML/JS de la página
    const objRe = /\{[^{}]*\}/g; let m;
    while ((m = objRe.exec(html))) {
      const c = m[0]; if (c.length > 700) continue;
      const u = c.match(/["']?(?:url|link|src|embed)["']?\s*[:=]\s*["'](https?:[^"']+)["']/i);
      const n = c.match(/["']?(?:server|name|provider|label)["']?\s*[:=]\s*["']([^"']+)["']/i);
      if (u && n) {
        const back = html.slice(Math.max(0, m.index - 400), m.index);
        const l = [...back.matchAll(/\b(SUB|DUB|LAT)\b["']?\s*:/g)].pop();
        add(l ? l[1] : '', n[1], u[1]);
      }
    }
    // B) endpoint de datos de SvelteKit (__data.json, formato devalue)
    let usedB = false;
    if (!out.length) {
      try {
        usedB = true;
        const j = JSON.parse(await get(epUrl.replace(/\/$/, '') + '/__data.json', epUrl));
        const res = (arr, i, d) => {
          if (typeof i !== 'number' || i < 0 || d > 14) return null;
          const v = arr[i];
          if (v === null || typeof v !== 'object') return v;
          if (Array.isArray(v)) return v.map(k => res(arr, k, d + 1));
          const o = {}; for (const k in v) o[k] = res(arr, v[k], d + 1); return o;
        };
        const walk = (o, lang) => {
          if (Array.isArray(o)) return o.forEach(i => walk(i, lang));
          if (!o || typeof o !== 'object') return;
          const ks = Object.keys(o);
          const uk = ks.find(k => /^(url|link|src|embed)$/i.test(k) && typeof o[k] === 'string');
          const nk = ks.find(k => /^(server|name|provider|label)$/i.test(k) && typeof o[k] === 'string');
          if (uk && nk) add(lang, o[nk], o[uk]);
          ks.forEach(k => walk(o[k], /^(SUB|DUB|LAT)$/i.test(k) ? k.toUpperCase() : lang));
        };
        (j.nodes || []).forEach(n => { if (n && Array.isArray(n.data)) walk(res(n.data, 0, 0), ''); });
      } catch (e) {}
    }
    // C) último recurso: cualquier URL externa que parezca un reproductor
    if (!out.length) {
      const seenH = new Set();
      for (const mm of html.matchAll(/https?:(?:\\?\/){2}[^"'\s<>\\]+(?:\\u002F[^"'\s\\<>]*)*/g)) {
        const u = unesc(mm[0]);
        let host = ''; try { host = new URL(u).hostname.replace(/^www\./, ''); } catch (e) { continue; }
        if (junk(u) || seenH.status || seenH.has(u)) continue;
        seenH.add(u); add('', host, u);
      }
    }
    out.diag = 'AnimeAV1\nhtml=' + html.length + ' bytes\nencontrados=' + out.map(o => o.name + ' -> ' + o.url).join('\n') +
      '\nusedDataJson=' + usedB + '\n\ncontexto:\n' + (html.match(/.{0,300}(?:SUB|embeds).{0,500}/s) || ['(sin SUB/embeds)'])[0];
    return out;
  }
};

/* ---------- TioAnime ---------- */
// Lee un arreglo JS declarado en la página (var videos = [...]) contando corchetes; solo JSON.parse, nunca eval.
function jsArray(src, name) {
  const m = new RegExp('(?:var|let|const)\\s+' + name + '\\s*=\\s*\\[').exec(src);
  if (!m) return null;
  const start = m.index + m[0].length - 1;
  let depth = 0, str = null, esc = false;
  for (let j = start; j < src.length; j++) {
    const c = src[j];
    if (str) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === str) str = null; continue; }
    if (c === '"' || c === "'") { str = c; continue; }
    if (c === '[') depth++;
    else if (c === ']' && --depth === 0) {
      const txt = src.slice(start, j + 1);
      try { return JSON.parse(txt); } catch (e) {}
      try {                                  // tolerante: comillas simples y comas finales
        let out = '', k = 0;
        while (k < txt.length) {
          const q = txt[k];
          if (q === '"' || q === "'") {
            let s = '', n = k + 1;
            while (n < txt.length && txt[n] !== q) { if (txt[n] === '\\' && n + 1 < txt.length) { s += txt[n] + txt[n + 1]; n += 2; } else s += txt[n++]; }
            if (q === "'") s = s.replace(/\\'/g, "'").replace(/\\?"/g, '\\"');
            out += '"' + s + '"'; k = n + 1;
          } else { out += q; k++; }
        }
        return JSON.parse(out.replace(/,\s*([\]}])/g, '$1'));
      } catch (e) {}
      return null;
    }
  }
  return null;
}

const TIO = {
  id: 'tioanime', name: 'TioAnime', base: 'https://tioanime.com',
  GENRES: { romance: 'romance', accion: 'accion', comedia: 'comedia', fantasia: 'fantasia' },
  isOwn(u) { try { return new URL(u).hostname.replace(/^www\./, '') === 'tioanime.com'; } catch (e) { return false; } },
  animeSlug(href) {                         // /anime/<slug>
    const u = abs(href, TIO.base);
    if (!TIO.isOwn(u)) return null;
    const p = new URL(u).pathname.split('/').filter(Boolean);
    return p[0] === 'anime' && p.length === 2 ? p[1] : null;
  },
  epInfo(href) {                            // /ver/<slug>-<n>
    const u = abs(href, TIO.base);
    if (!TIO.isOwn(u)) return null;
    const p = new URL(u).pathname.split('/').filter(Boolean);
    if (p[0] !== 'ver' || p.length !== 2) return null;
    const m = p[1].match(/^(.+)-(\d+)$/);
    return m ? { slug: m[1], ep: +m[2] } : null;
  },
  keyOf(href) { const e = TIO.epInfo(href); return e ? e.slug : TIO.animeSlug(href); },
  box(a, doc) {                             // sube hasta la tarjeta que contiene solo este anime
    let box = a;
    for (let i = 0; i < 3; i++) {
      const up = box.parentElement;
      if (!up || up === doc.body) break;
      const keys = new Set([...up.querySelectorAll('a[href]')].map(l => TIO.keyOf(l.getAttribute('href'))).filter(Boolean));
      if (keys.size > 1) break;
      box = up;
    }
    return box;
  },
  coverOf(box) {
    const c = [];
    box.querySelectorAll('img').forEach(i => {
      ['data-src', 'data-original', 'data-lazy-src', 'src'].forEach(k => c.push(i.getAttribute(k)));
      const ss = i.getAttribute('srcset') || i.getAttribute('data-srcset');
      if (ss) c.push(ss.split(',')[0].trim().split(/\s+/)[0]);
    });
    const bg = box.querySelector('[data-setbg],[data-bg]');
    if (bg) c.push(bg.getAttribute('data-setbg') || bg.getAttribute('data-bg'));
    const ok = c.filter(x => x && !/^data:/i.test(x));
    const best = ok.find(x => /\/uploads\//i.test(x)) || ok.find(x => !/logo|placeholder|blank|loading|spinner|\.svg(\?|$)/i.test(x));
    return best ? abs(best.trim(), TIO.base) : '';
  },
  titleOf(box, a, ep) {
    const h = box.querySelector('h3,h2,h4,.title');
    let t = ((h && h.textContent) || a.getAttribute('title') || a.textContent || '').replace(/\s+/g, ' ').trim();
    const half = (t.length - 1) / 2;        // "Titulo 11 Titulo 11" -> "Titulo 11"
    if (Number.isInteger(half) && t[half] === ' ' && t.slice(0, half) === t.slice(half + 1)) t = t.slice(0, half);
    if (ep) t = t.replace(new RegExp('\\s+' + ep + '$'), '');
    return t;
  },
  parseAnimeCards(doc) {
    const out = [];
    doc.querySelectorAll('a[href*="/anime/"]').forEach(a => {
      const slug = TIO.animeSlug(a.getAttribute('href'));
      if (!slug) return;
      const box = TIO.box(a, doc);
      const title = TIO.titleOf(box, a, 0);
      if (!title || title.length > 160) return;
      out.push({ title, url: TIO.base + '/anime/' + slug, cover: TIO.coverOf(box) });
    });
    return uniqBy(out, 'url');
  },
  parseEpisodeCards(doc) {
    const out = [];
    doc.querySelectorAll('a[href*="/ver/"]').forEach(a => {
      const e = TIO.epInfo(a.getAttribute('href'));
      if (!e) return;
      const box = TIO.box(a, doc);
      const title = TIO.titleOf(box, a, e.ep);
      if (!title || title.length > 160) return;
      out.push({ title, url: TIO.base + '/anime/' + e.slug, cover: TIO.coverOf(box) });
    });
    return uniqBy(out, 'url');
  },
  async list(url) { return this.parseAnimeCards(toDoc(await get(url))); },
  pageUrl(url, n) { const u = new URL(url); u.searchParams.set('p', n); return u.href; },
  async latest() {
    const doc = toDoc(await get(this.base + '/'));
    const eps = this.parseEpisodeCards(doc);           // animes con episodio nuevo
    const added = this.parseAnimeCards(doc);           // animes recién agregados
    const cov = {};                                    // preferimos la portada vertical del anime
    added.forEach(x => { if (x.cover) cov[x.url] = x.cover; });
    eps.forEach(x => { if (x.cover && !cov[x.url]) cov[x.url] = x.cover; });
    return uniqBy([...eps, ...added], 'url').map(x => ({ title: x.title, url: x.url, cover: cov[x.url] || '' }));
  },
  async search(q) {
    const run = k => this.list(this.base + '/directorio?' + k + '=' + encodeURIComponent(q));
    let items = await run('q');
    if (items.length) return items;
    try {                                              // respaldo: el nombre real del campo de búsqueda del sitio
      const d = toDoc(await get(this.base + '/directorio'));
      const inp = [...d.querySelectorAll('input[name]')].find(i => /^(q|search|buscar|query|s|name|nombre|term)$/i.test(i.getAttribute('name')));
      const k = inp && inp.getAttribute('name');
      if (k && k !== 'q') items = await run(k);
    } catch (e) {}
    return items;
  },
  async genre(g) {
    const slug = this.GENRES[g] || g;
    let items = await this.list(this.base + '/directorio?genero=' + encodeURIComponent(slug));
    if (!items.length) items = await this.list(this.base + '/directorio?genero%5B%5D=' + encodeURIComponent(slug));   // formato antiguo
    return items;
  },
  async detail(url) {
    const slug = new URL(url).pathname.split('/').filter(Boolean)[1];
    const html = await get(url);
    const d = toDoc(html);
    const meta = p => (d.querySelector('meta[property="' + p + '"]') || d.querySelector('meta[name="' + p + '"]') || {}).content || '';
    const info = jsArray(html, 'anime_info');
    let eps = (jsArray(html, 'episodes') || [])
      .map(e => (e && typeof e === 'object') ? (Array.isArray(e) ? e[0] : (e.number ?? e.episode ?? e.id)) : e)
      .map(n => parseInt(n)).filter(n => n >= 1);
    if (!eps.length) {                                 // plan B: enlaces /ver/slug-N en el HTML
      const re = new RegExp('/ver/' + slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '-(\\d+)', 'g');
      let x; while ((x = re.exec(html))) eps.push(parseInt(x[1]));
    }
    eps = [...new Set(eps)].sort((a, b) => a - b);
    const posterEl = d.querySelector('img[src*="/uploads/portadas/"], img[data-src*="/uploads/portadas/"]') || d.querySelector('article figure img');
    let cover = posterEl && (posterEl.getAttribute('src') || posterEl.getAttribute('data-src'));
    if (!cover && info && /^\d+$/.test(String(info[0]))) cover = '/uploads/portadas/' + info[0] + '.jpg';
    if (!cover) cover = meta('og:image');
    const h1 = d.querySelector('h1.title') || d.querySelector('h1');
    const syn = d.querySelector('p.sinopsis');
    return {
      title: ((h1 && h1.textContent) || (info && info[1]) || meta('og:title')).replace(/\s*-\s*TioAnime\s*$/i, '').trim(),
      cover: abs(cover || '', this.base),
      synopsis: ((syn && syn.textContent) || meta('og:description') || meta('description') || '').replace(/\s+/g, ' ').trim(),
      episodes: eps
    };
  },
  episodeUrl(url, n) {
    const slug = new URL(url).pathname.split('/').filter(Boolean)[1];
    return this.base + '/ver/' + slug + '-' + n;
  },
  resolve(u) { return resolveDirect(u, this.base + '/'); },
  async servers(epUrl) {
    const html = await get(epUrl, this.base + '/');
    const doc = toDoc(html);
    const out = [];
    const add = (name, url) => {
      url = unesc(String(url || '')).trim();
      const f = url.match(/src=["']([^"']+)["']/i);    // por si viene como <iframe src="...">
      if (f) url = f[1];
      if (url.startsWith('//')) url = 'https:' + url;
      if (!/^https?:\/\//i.test(url) || out.some(o => o.url === url)) return;
      out.push({ name: String(name || '').trim(), url });
    };
    // 1) lista oficial de reproductores: var videos = [["Okru","https://...",0,0], ...]
    const vids = jsArray(html, 'videos');
    (vids || []).forEach(v => {
      if (Array.isArray(v)) add(v[0], v[1]);
      else if (v && typeof v === 'object') add(v.server || v.name, v.url || v.src || v.code);
    });
    // 2) iframes sueltos en la página
    if (!out.length) {
      const adHost = /google|doubleclick|facebook|twitter|disqus|recaptcha|histats/i;
      doc.querySelectorAll('iframe[src], iframe[data-src]').forEach((f, i) => {
        const u = abs(f.getAttribute('src') || f.getAttribute('data-src'), this.base);
        if (!adHost.test(u)) add('', u);
      });
    }
    // 3) tabla de descargas: solo Mega se puede abrir embebido
    const rows = [...doc.querySelectorAll('#downloads table tr, table tr')];
    if (!out.some(o => /mega/i.test(o.name))) {
      for (const tr of rows) {
        const a = tr.querySelector('a[href*="mega.nz"]');
        if (!a) continue;
        const h = a.getAttribute('href');
        const old = h.match(/mega\.nz\/#!([^\s"']+)/i), nw = h.match(/mega\.nz\/file\/([^#\s"']+)#([^\s"']+)/i);
        if (old) add('Mega', 'https://mega.nz/embed#!' + old[1]);
        else if (nw) add('Mega', 'https://mega.nz/embed/' + nw[1] + '#' + nw[2]);
        break;
      }
    }
    out.diag = 'TioAnime\nhtml=' + html.length + ' bytes\nvideos=' + (vids ? JSON.stringify(vids).slice(0, 1500) : '(no encontrado)') +
      '\nfilas de descarga=' + rows.length + '\nencontrados=' + out.map(o => o.name + ' -> ' + o.url).join('\n') +
      '\n\ncontexto:\n' + ((html.match(/[\s\S]{0,200}(?:var videos|videos\s*=)[\s\S]{0,300}/) || ['(sin "var videos")'])[0]);
    return out;
  }
};

const SOURCES = { jkanime: JK, animeav1: AV, tioanime: TIO };
if (typeof module !== 'undefined') module.exports = { JK, AV, TIO };