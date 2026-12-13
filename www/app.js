const $ = s => document.querySelector(s);
const app = $('#app');
const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const enc = encodeURIComponent;
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
};

let curSrc = store.get('src', 'jkanime');
let query = '';
let epReverse = store.get('epRev', false);
let epPage = 0;
let usedDpad = false;
const cache = {};
const homeCache = {};
const HOME_TTL = 5 * 60 * 1000;
let token = 0;

function syncTvMode() {
  document.body.classList.toggle('tv', usedDpad || window.innerWidth >= 900);
}
syncTvMode();
window.addEventListener('resize', syncTvMode);

const hasValidImg = u => {
  if (typeof u !== 'string') return false;
  try {
    const parsed = new URL(u.trim());
    return /^https?:$/.test(parsed.protocol) && parsed.pathname.length > 1;
  } catch (e) { return false; }
};

/* Filtra tarjetas con títulos genéricos/rotos antes de renderizar */
function cleanItems(list) {
  const seenUrls = new Set();
  const junkTitle = /^(detalles|ver|ver más|buscado recientemente:?|inicio|anime)$/i;
  return (list || []).filter(a => {
    if (!a || !a.url || seenUrls.has(a.url)) return false;
    const t = String(a.title || '').trim();
    if (!t || junkTitle.test(t)) return false;
    seenUrls.add(a.url);
    return true;
  });
}

/* Deduplica servidores por URL y limpia etiquetas repetidas solo a nivel UI */
function dedupeServers(raw) {
  const byUrl = new Set();
  const cleaned = [];
  for (const s of (raw || [])) {
    if (!s || !s.url) continue;
    const norm = String(s.url).trim();
    if (byUrl.has(norm)) continue;
    byUrl.add(norm);
    let label = String(s.name || '').replace(/\s+/g, ' ').trim();
    if (!label || /^(servidor|opcion|opción|video|embed|player|server)\s*\d*$/i.test(label)) {
      try {
        const host = new URL(norm).hostname.replace(/^(www|m|embed|player)\./i, '').split('.')[0];
        if (host) label = host.charAt(0).toUpperCase() + host.slice(1);
      } catch (e) {}
    }
    cleaned.push({ ...s, url: norm, name: label || 'Opción' });
  }
  const counts = {};
  for (const s of cleaned) counts[s.name] = (counts[s.name] || 0) + 1;
  const idxMap = {};
  const out = cleaned.map(s => {
    if (counts[s.name] > 1) {
      idxMap[s.name] = (idxMap[s.name] || 0) + 1;
      return { ...s, name: `${s.name} #${idxMap[s.name]}` };
    }
    return s;
  });
  if (raw && raw.diag) out.diag = raw.diag;
  return out;
}

const card = (src, a, badge) => {
  const ok = hasValidImg(a.cover);
  const initial = esc(String(a.title || 'A').trim().charAt(0).toUpperCase());
  const href = a.ep ? `#/watch/${src}/${enc(a.url)}/${a.ep}` : `#/anime/${src}/${enc(a.url)}`;
  return `<a class="card" href="${href}">
    ${badge ? `<div class="badge">${esc(badge)}</div>` : ''}
    <div class="poster">${ok ? `<img referrerpolicy="no-referrer" loading="lazy" src="${esc(a.cover)}" alt="" onerror="this.remove()">` : ''}<span>${initial}</span></div>
    <span class="ctitle">${esc(a.title)}</span></a>`;
};

const heroBanner = (src, a, tag) => {
  if (!a || !hasValidImg(a.cover)) return '';
  const href = a.ep ? `#/watch/${src}/${enc(a.url)}/${a.ep}` : `#/anime/${src}/${enc(a.url)}`;
  return `<section class="hero">
    <img class="hero-bg" referrerpolicy="no-referrer" src="${esc(a.cover)}" alt="" onerror="this.remove()">
    <div class="hero-shade"></div>
    <div class="hero-inner">
      <img class="hero-poster" referrerpolicy="no-referrer" src="${esc(a.cover)}" alt="" onerror="this.remove()">
      <div class="hero-info">
        <div class="hero-tag">${esc(tag)}</div>
        <h2 class="hero-title">${esc(a.title)}</h2>
        <a class="btn" id="heroBtn" href="${href}">▶ ${a.ep ? 'Continuar Ep. ' + a.ep : 'Ver ahora'}</a>
      </div>
    </div>
  </section>`;
};

const errBox = e => `<p class="msg">⚠️ ${esc(e.message || e)}<br><br>Puede ser falta de internet, que la web cambió o que bloquea la app.<br><br><button class="btn" id="retryBtn">Reintentar</button></p>`;

/* ---- favoritos / historial ---- */
const favs = () => store.get('favs', []);
const isFav = (src, url) => favs().some(f => f.src === src && f.url === url);
function toggleFav(src, url) {
  let f = favs();
  if (isFav(src, url)) f = f.filter(x => !(x.src === src && x.url === url));
  else { const d = cache[src + url]; f.unshift({ src, url, title: d ? d.title : url, cover: d ? d.cover : '' }); }
  store.set('favs', f);
  route();
}

const seenKey = (s, u) => 'seen:' + s + '|' + u;
const seen = (s, u) => store.get(seenKey(s, u), []);
const recents = () => store.get('recent', []);
function markSeen(s, u, n, d) {
  const a = seen(s, u);
  if (!a.includes(n)) a.push(n);
  store.set(seenKey(s, u), a);
  store.set('last:' + s + '|' + u, n);
  let r = recents().filter(x => !(x.src === s && x.url === u));
  r.unshift({ src: s, url: u, ep: n, title: d ? d.title : u, cover: d ? d.cover : '' });
  store.set('recent', r.slice(0, 12));
}

/* ---- foco inicial en modo TV ---- */
function focusFirst(sel) {
  if (!document.body.classList.contains('tv')) return;
  const el = $(sel) || app.querySelector('a[href], button:not([disabled])');
  if (el) el.focus({ preventScroll: true });
}

/* ---- vistas ---- */
const GENRES = [
  { id: 'romance', name: 'Romance' },
  { id: 'accion', name: 'Acción / Lucha' },
  { id: 'comedia', name: 'Comedia' },
  { id: 'fantasia', name: 'Fantasía' }
];

async function viewHome() {
  const my = ++token;
  const chips = Object.values(SOURCES).map(s => `<button class="chip ${s.id === curSrc ? 'on' : ''}" data-s="${s.id}">${s.name}</button>`).join('');
  app.innerHTML = `<header class="topbar">
      <h1 class="brand">MI<span>ANIME</span></h1>
      <div class="chips">${chips}</div>
    </header>
    <form class="searchbar" id="sf">
      <input id="q" placeholder="Buscar anime…" value="${esc(query)}">
      ${query ? '<button type="button" class="btn sec" id="clr" title="Limpiar">✕</button>' : ''}
      <button class="btn" type="submit">Buscar</button>
    </form>
    <div id="content"><p class="msg">Cargando catálogo…</p></div>`;

  app.querySelectorAll('.chip').forEach(b => b.onclick = () => {
    curSrc = b.dataset.s;
    store.set('src', curSrc);
    viewHome();
  });
  $('#sf').onsubmit = e => { e.preventDefault(); query = $('#q').value.trim(); viewHome(); };
  const clr = $('#clr');
  if (clr) clr.onclick = () => { query = ''; viewHome(); };

  const src = SOURCES[curSrc];
  try {
    if (query) {
      const list = cleanItems(await src.search(query));
      if (my !== token) return;
      $('#content').innerHTML = `<div class="section-title">Resultados para "${esc(query)}"</div>
        <div class="grid">${list.length ? list.map(a => card(curSrc, a)).join('') : '<p class="msg">Sin resultados.</p>'}</div>`;
      focusFirst('#content .card');
    } else {
      let data = homeCache[curSrc];
      if (!data || Date.now() - data.ts > HOME_TTL) {
        const latestPromise = src.latest();
        const genrePromises = GENRES.map(async g => {
          try {
            const list = src.genre ? await src.genre(g.id) : await src.search(g.name);
            return { ...g, list: cleanItems(list).slice(0, 10) };
          } catch (e) { return { ...g, list: [] }; }
        });
        const latest = cleanItems(await latestPromise);
        const genresData = await Promise.all(genrePromises);
        data = { ts: Date.now(), latest, genresData };
        homeCache[curSrc] = data;
      }
      if (my !== token) return;

      const rec = recents().filter(r => r && r.title && !/^buscado recientemente:?$/i.test(r.title));
      const allCandidates = [
        ...rec.map(r => ({ src: r.src, item: r, tag: 'Seguir viendo' })),
        ...data.latest.map(a => ({ src: curSrc, item: a, tag: 'Destacado' })),
        ...data.genresData.flatMap(g => g.list.map(a => ({ src: curSrc, item: a, tag: g.name })))
      ];
      const feat = allCandidates.find(c => hasValidImg(c.item.cover));

      let html = '';
      if (feat) html += heroBanner(feat.src, feat.item, feat.tag);

      if (rec.length) {
        html += `<div class="section-title">Seguir viendo</div>`;
        html += `<div class="horizontal-grid">${rec.map(r => card(r.src, r, 'Ep. ' + r.ep)).join('')}</div>`;
      }
      if (data.latest.length) {
        html += `<div class="section-title">Últimos animes</div>`;
        html += `<div class="horizontal-grid">${data.latest.slice(0, 14).map(a => card(curSrc, a)).join('')}</div>`;
      }
      for (const g of data.genresData) {
        if (g.list.length > 0) {
          html += `<div class="section-title">${g.name}</div>`;
          html += `<div class="horizontal-grid">${g.list.map(a => card(curSrc, a)).join('')}</div>`;
        }
      }
      if (!html) html = '<p class="msg">No se encontraron animes en esta fuente. Probá cambiar de fuente arriba.</p>';
      $('#content').innerHTML = html;
      focusFirst('#heroBtn, #content .card');
    }
  } catch (e) {
    if (my === token) {
      $('#content').innerHTML = errBox(e);
      const rb = $('#retryBtn');
      if (rb) rb.onclick = () => { delete homeCache[curSrc]; viewHome(); };
    }
  }
}

function viewFav() {
  const f = favs();
  app.innerHTML = `<header class="topbar"><h1 class="brand">FAVO<span>RITOS</span></h1></header>
    <div class="grid">${f.length ? f.map(a => card(a.src, a)).join('') : '<p class="msg">Aún no tienes favoritos. Guardalos con ♥ desde la ficha de un anime.</p>'}</div>`;
  focusFirst('#app .card');
}

async function getDetail(src, url) {
  const k = src + url;
  if (!cache[k]) cache[k] = await SOURCES[src].detail(url);
  return cache[k];
}

async function viewAnime(src, url) {
  const my = ++token;
  app.innerHTML = '<p class="msg">Cargando ficha…</p>';
  try {
    const d = await getDetail(src, url);
    if (my !== token) return;
    const s = seen(src, url), last = store.get('last:' + src + '|' + url, 0);
    const ordered = epReverse ? [...d.episodes].reverse() : [...d.episodes];
    const resumeEp = last || d.episodes[0];
    const pageSize = 50;
    const totalPages = Math.max(1, Math.ceil(ordered.length / pageSize));
    if (epPage >= totalPages) epPage = 0;
    const slice = ordered.slice(epPage * pageSize, (epPage + 1) * pageSize);

    const rangeTabs = totalPages > 1
      ? `<div class="chips" id="epRanges">${Array.from({ length: totalPages }, (_, idx) => {
          const chunk = ordered.slice(idx * pageSize, (idx + 1) * pageSize);
          return `<button class="chip ${idx === epPage ? 'on' : ''}" data-p="${idx}">${chunk[0]}–${chunk[chunk.length - 1]}</button>`;
        }).join('')}</div>`
      : '';

    const coverOk = hasValidImg(d.cover);
    app.innerHTML = `<div class="row">
        <button class="btn sec sm" id="backBtn">← Volver</button>
      </div>
      <section class="det-hero">
        ${coverOk ? `<img class="det-bg" referrerpolicy="no-referrer" src="${esc(d.cover)}" alt="" onerror="this.remove()">` : ''}
        <div class="det-shade"></div>
        <div class="det">
          ${coverOk ? `<img referrerpolicy="no-referrer" src="${esc(d.cover)}" alt="" onerror="this.remove()">` : ''}
          <div>
            <h2>${esc(d.title)}</h2>
            <div class="row">
              ${resumeEp ? `<a class="btn" id="playMain" href="#/watch/${src}/${enc(url)}/${resumeEp}">▶ ${last ? 'Seguir Ep. ' + last : 'Ver Ep. ' + resumeEp}</a>` : ''}
              <button class="btn sec" id="favBtn">${isFav(src, url) ? '♥ En favoritos' : '♡ Favorito'}</button>
            </div>
            <div class="syn">${esc(d.synopsis || 'Sin sinopsis disponible.')}</div>
          </div>
        </div>
      </section>
      <div class="eps-head">
        <div class="section-title" style="margin:0">Episodios (${d.episodes.length})</div>
        <button class="btn sec sm" id="ordBtn">${epReverse ? '↓ Recientes primero' : '↑ Desde el 1'}</button>
      </div>
      ${rangeTabs}
      <div class="eps">${slice.map(n => `<a class="ep ${s.includes(n) ? 'seen' : ''} ${n === last ? 'last' : ''}" href="#/watch/${src}/${enc(url)}/${n}">${n}</a>`).join('') || '<p class="msg">No se encontraron episodios.</p>'}</div>`;

    $('#backBtn').onclick = () => history.back();
    $('#favBtn').onclick = () => toggleFav(src, url);
    $('#ordBtn').onclick = () => { epReverse = !epReverse; epPage = 0; store.set('epRev', epReverse); viewAnime(src, url); };
    app.querySelectorAll('#epRanges .chip').forEach(b => b.onclick = () => { epPage = +b.dataset.p; viewAnime(src, url); });
    focusFirst('#playMain, .ep.last, .ep');
  } catch (e) {
    if (my === token) {
      app.innerHTML = `<button class="btn sec" id="backBtn">← Volver</button>` + errBox(e);
      $('#backBtn').onclick = () => history.back();
      const rb = $('#retryBtn'); if (rb) rb.onclick = () => route();
    }
  }
}

async function viewWatch(src, url, n) {
  const my = ++token;
  app.innerHTML = '<p class="msg">Cargando reproductor…</p>';
  try {
    const S = SOURCES[src];
    const d = await getDetail(src, url);
    const rawServers = await S.servers(S.episodeUrl(url, n));
    if (my !== token) return;
    const servers = dedupeServers(rawServers);
    markSeen(src, url, n, d);
    const i = d.episodes.indexOf(n);
    const prev = d.episodes[i - 1], next = d.episodes[i + 1];
    const pref = store.get('pref', '');
    let idx = Math.max(0, servers.findIndex(s => s.name === pref));

    app.innerHTML = `<div class="watch-head">
        <button class="btn sec sm" id="backBtn">← ${esc(d.title).slice(0, 32)}</button>
        <span class="ep-pill">Episodio ${n}</span>
      </div>
      <div class="player" id="pl" tabindex="0">
        <button class="fsx" id="fsx">Salir ✕</button>
        <div class="vosd" id="vosd">
          <div class="vosd-top"><span id="vosdState">▶ Episodio ${n}</span><span id="vosdTime">00:00 / 00:00</span></div>
          <div class="vosd-bar"><div class="vosd-fill" id="vosdFill"></div></div>
        </div>
        ${servers.length ? '' : '<p class="msg">No se encontraron servidores.</p>'}
      </div>
      <div class="row" id="pctrl">
        <button class="btn" id="fsPlayBtn">▶ Ver en pantalla completa</button>
        <button class="btn sec" id="playBtn">⏯ Play / Pausa</button>
        <button class="btn sec" id="fs">⛶ Pantalla completa</button>
        ${prev ? `<a class="btn sec" href="#/watch/${src}/${enc(url)}/${prev}">◀ Anterior</a>` : ''}
        ${next ? `<a class="btn sec" href="#/watch/${src}/${enc(url)}/${next}">Siguiente ▶</a>` : ''}
      </div>
      <div class="srv-label">Servidores disponibles (${servers.length})</div>
      <div class="row" id="srv">${servers.map((s, k) => `<button class="chip" data-k="${k}">${esc(s.name)}</button>`).join('')}</div>
      <div class="row">
        <button class="btn sec sm" id="advBtn">⚙ Opciones avanzadas</button>
      </div>
      <div class="adv-panel" id="advPanel">
        <div class="row">
          <button class="btn sec sm" id="tgS"></button>
          <button class="btn sec sm" id="tgD"></button>
          <button class="btn sec sm" id="dg">🛠 Diagnóstico</button>
        </div>
        <textarea id="dgbox" readonly style="display:none;width:100%;height:200px;margin-top:8px;background:#0a0b10;color:#ccc;border:1px solid rgba(255,255,255,.1);border-radius:8px;font-size:11px;padding:8px"></textarea>
      </div>`;

    $('#backBtn').onclick = () => history.back();
    $('#advBtn').onclick = () => $('#advPanel').classList.toggle('open');
    const pl = $('#pl');
    let hudTimer = null;

    const fmt = sec => {
      if (!isFinite(sec) || sec < 0) return '00:00';
      const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
      return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
    };
    const updateHud = vid => {
      if (!vid) return;
      const pct = vid.duration ? Math.min(100, (vid.currentTime / vid.duration) * 100) : 0;
      const fill = $('#vosdFill'), tm = $('#vosdTime'), st = $('#vosdState');
      if (fill) fill.style.width = pct + '%';
      if (tm) tm.textContent = fmt(vid.currentTime) + ' / ' + fmt(vid.duration);
      if (st) st.textContent = (vid.paused ? '⏸ Pausado' : '▶ Reproduciendo') + ' · Ep. ' + n;
    };
    const flashHud = keepOpen => {
      clearTimeout(hudTimer);
      pl.classList.add('hud-on');
      const vid = pl.querySelector('video');
      if (vid) updateHud(vid);
      if (!keepOpen) hudTimer = setTimeout(() => pl.classList.remove('hud-on'), 2500);
    };
    window.__flashHud = flashHud;

    const syncVidControls = () => {
      const vid = pl.querySelector('video');
      const inFs = pl.classList.contains('fs');
      pl.classList.toggle('has-vid', !!vid);
      if (vid) vid.controls = !inFs;
    };

    const triggerPlay = refocusId => {
      const vid = pl.querySelector('video');
      if (vid) {
        if (vid.paused) { vid.play().catch(() => {}); flashHud(false); }
        else { vid.pause(); flashHud(true); }
        return;
      }
      const r = pl.getBoundingClientRect();
      const xr = (r.left + r.width / 2) / window.innerWidth;
      const yr = (r.top + r.height / 2) / window.innerHeight;
      if (window.TvBridge && window.TvBridge.tap) {
        window.TvBridge.tap(xr, yr, refocusId || '');
      } else {
        const f = pl.querySelector('iframe');
        if (f) f.focus();
      }
    };

    const enterFs = autoPlay => {
      pl.classList.add('fs');
      syncVidControls();
      if (window.TvBridge && window.TvBridge.setFullscreen) window.TvBridge.setFullscreen(true);
      if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
      const vid = pl.querySelector('video');
      if (vid) {
        if (autoPlay && vid.paused) vid.play().catch(() => {});
        flashHud(false);
      } else {
        if (!document.body.classList.contains('tv')) flashHud(false);
        if (autoPlay) setTimeout(() => { if (pl.classList.contains('fs')) triggerPlay(''); }, 260);
      }
    };

    const exitFs = () => {
      const curPl = $('#pl');
      if (curPl && curPl.classList.contains('fs')) {
        clearTimeout(hudTimer);
        curPl.classList.remove('fs', 'hud-on');
        syncVidControls();
        if (window.TvBridge && window.TvBridge.setFullscreen) window.TvBridge.setFullscreen(false);
        if (document.activeElement && document.activeElement.blur) document.activeElement.blur();
        window.focus();
        const btn = $('#fsPlayBtn') || $('#fs');
        if (btn) btn.focus({ preventScroll: true });
        return true;
      }
      return false;
    };

    window.__triggerPlay = triggerPlay;
    window.__exitFs = exitFs;
    $('#fsPlayBtn').onclick = () => enterFs(true);
    $('#playBtn').onclick = () => triggerPlay(pl.classList.contains('fs') ? '' : 'playBtn');
    $('#fs').onclick = () => enterFs(false);
    $('#fsx').onclick = exitFs;
    pl.onclick = e => {
      if (e.target === $('#fsx')) return;
      if (pl.classList.contains('fs')) {
        if (pl.querySelector('video')) {
          if (pl.classList.contains('hud-on')) pl.classList.remove('hud-on');
          else flashHud(false);
        } else if (!document.body.classList.contains('tv')) {
          flashHud(false);
        }
      } else if (e.target === pl) {
        enterFs(true);
      }
    };
    let ptok = 0;
    const clearPl = () => { pl.querySelectorAll('iframe,video,.pmsg').forEach(f => f.remove()); pl.classList.remove('has-vid'); };
    const say = t => { clearPl(); const el = document.createElement('div'); el.className = 'pmsg'; el.style.cssText = 'color:#aaa;padding:16px;font-size:14px'; el.textContent = t; pl.appendChild(el); };
    const showFrame = u => {
      clearPl();
      const f = document.createElement('iframe');
      f.src = u;
      f.allow = 'autoplay; fullscreen; encrypted-media; picture-in-picture';
      f.allowFullscreen = true;
      f.referrerPolicy = 'no-referrer';
      if (store.get('shield2', false)) f.setAttribute('sandbox', 'allow-scripts allow-same-origin allow-forms allow-presentation');
      pl.appendChild(f);
      syncVidControls();
    };
    const showVideo = (u, onFail) => {
      clearPl();
      const v = document.createElement('video');
      v.controls = !pl.classList.contains('fs');
      v.autoplay = true;
      v.playsInline = true;
      v.onerror = onFail;
      v.ontimeupdate = () => { if (pl.classList.contains('hud-on')) updateHud(v); };
      v.onplay = () => { if (pl.classList.contains('fs')) flashHud(false); };
      v.onpause = () => { if (pl.classList.contains('fs')) flashHud(true); };
      v.src = u;
      pl.appendChild(v);
      syncVidControls();
    };
    const play = async k => {
      if (!servers[k]) return;
      const myP = ++ptok;
      const sv = servers[k];
      $('#srv').querySelectorAll('.chip').forEach(c => c.classList.toggle('on', +c.dataset.k === k));
      store.set('pref', sv.name);
      if (/\.(m3u8|mp4)(\?|#|$)/i.test(sv.url)) { showVideo(sv.url, () => showFrame(sv.url)); return; }
      if (store.get('direct', true)) {
        say('Cargando video…');
        try {
          const r = await Promise.race([S.resolve(sv.url), new Promise(res => setTimeout(() => res(null), 8000))]);
          if (myP !== ptok) return;
          if (r && r.url) { showVideo(r.url, () => { if (myP === ptok) showFrame(sv.url); }); return; }
        } catch (e) { if (myP !== ptok) return; }
      }
      showFrame(sv.url);
    };
    const refreshToggles = () => {
      $('#tgS').textContent = '🧱 Sandbox: ' + (store.get('shield2', false) ? 'ON' : 'OFF');
      $('#tgD').textContent = '⚡ Enlace directo: ' + (store.get('direct', true) ? 'ON' : 'OFF');
    };
    let cur = 0;
    $('#tgS').onclick = () => { store.set('shield2', !store.get('shield2', false)); refreshToggles(); play(cur); };
    $('#tgD').onclick = () => { store.set('direct', !store.get('direct', true)); refreshToggles(); play(cur); };
    refreshToggles();
    $('#dg').onclick = () => {
      const box = $('#dgbox');
      box.style.display = 'block';
      box.value = (servers.diag || 'sin datos') + '\n\nURL: ' + S.episodeUrl(url, n);
      box.focus(); box.select();
      try { document.execCommand('copy'); } catch (e) {}
    };
    $('#srv').querySelectorAll('.chip').forEach(c => c.onclick = () => { cur = +c.dataset.k; play(cur); });
    cur = idx; play(idx);
    focusFirst('#fsPlayBtn');
  } catch (e) {
    if (my === token) {
      app.innerHTML = `<button class="btn sec" id="backBtn">← Volver</button>` + errBox(e);
      $('#backBtn').onclick = () => history.back();
      const rb = $('#retryBtn'); if (rb) rb.onclick = () => route();
    }
  }
}

/* ---- Navegación espacial con control remoto (Xiaomi TV Box / Android TV) ---- */
function getFocusables() {
  return [...document.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), [tabindex="0"]')]
    .filter(el => el.offsetParent !== null && !el.closest('.hide'));
}

function moveFocus(dir) {
  const list = getFocusables();
  if (!list.length) return;
  const cur = document.activeElement;
  if (!cur || !list.includes(cur)) {
    const first = app.querySelector('a[href], button:not([disabled])') || list[0];
    first.focus({ preventScroll: true });
    first.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
    return;
  }

  const row = cur.closest('.horizontal-grid, .chips');
  if (row && (dir === 'left' || dir === 'right')) {
    const rowItems = [...row.querySelectorAll('a[href], button:not([disabled])')].filter(el => el.offsetParent !== null);
    const idx = rowItems.indexOf(cur);
    const target = dir === 'right' ? rowItems[idx + 1] : rowItems[idx - 1];
    if (target) {
      target.focus({ preventScroll: true });
      target.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
      return;
    }
  }

  const r = cur.getBoundingClientRect();
  const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
  let best = null, bestScore = Infinity;

  for (const el of list) {
    if (el === cur) continue;
    const b = el.getBoundingClientRect();
    if (!b.width || !b.height) continue;
    const ex = b.left + b.width / 2, ey = b.top + b.height / 2;
    const dx = ex - cx, dy = ey - cy;

    let primary = 0, perp = 0;
    if (dir === 'right') { if (dx <= 4) continue; primary = dx; perp = Math.abs(dy); }
    else if (dir === 'left') { if (dx >= -4) continue; primary = -dx; perp = Math.abs(dy); }
    else if (dir === 'down') { if (dy <= 4) continue; primary = dy; perp = Math.abs(dx); }
    else if (dir === 'up') { if (dy >= -4) continue; primary = -dy; perp = Math.abs(dx); }

    const weight = (dir === 'left' || dir === 'right') ? 3.5 : 2.5;
    const score = primary + perp * weight;
    if (score < bestScore) { bestScore = score; best = el; }
  }

  if (best) {
    best.focus({ preventScroll: true });
    best.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'nearest' });
  }
}

window.addEventListener('keydown', e => {
  const key = e.key;
  const code = e.keyCode;
  const isUp = key === 'ArrowUp' || code === 19;
  const isDown = key === 'ArrowDown' || code === 20;
  const isLeft = key === 'ArrowLeft' || code === 21;
  const isRight = key === 'ArrowRight' || code === 22;
  const isBack = key === 'Escape' || key === 'Backspace' || code === 4;
  const isOk = key === 'Enter' || code === 23 || code === 66;

  if (isUp || isDown || isLeft || isRight) { usedDpad = true; syncTvMode(); }

  const active = document.activeElement;
  const typing = active && (active.tagName === 'INPUT' || active.tagName === 'TEXTAREA');

  const pl = $('#pl');
  if (pl && pl.classList.contains('fs')) {
    const vid = pl.querySelector('video');
    if (isBack) { e.preventDefault(); if (window.__exitFs) window.__exitFs(); return; }
    if (vid && isLeft) { e.preventDefault(); vid.currentTime = Math.max(0, vid.currentTime - 10); if (window.__flashHud) window.__flashHud(false); return; }
    if (vid && isRight) { e.preventDefault(); vid.currentTime = Math.min(vid.duration || 1e9, vid.currentTime + 10); if (window.__flashHud) window.__flashHud(false); return; }
    if (isOk && active !== $('#fsx')) { e.preventDefault(); if (window.__triggerPlay) window.__triggerPlay(''); return; }
    return;
  }

  if (pl && active === pl && isOk) {
    e.preventDefault();
    const fp = $('#fsPlayBtn');
    if (fp) fp.click();
    return;
  }

  if (typing) {
    if (isUp) { e.preventDefault(); moveFocus('up'); }
    else if (isDown) { e.preventDefault(); moveFocus('down'); }
    return;
  }

  if (isUp) { e.preventDefault(); moveFocus('up'); }
  else if (isDown) { e.preventDefault(); moveFocus('down'); }
  else if (isLeft) { e.preventDefault(); moveFocus('left'); }
  else if (isRight) { e.preventDefault(); moveFocus('right'); }
});

/* ---- router por hash ---- */
function route() {
  const p = location.hash.replace(/^#\/?/, '').split('/');
  const isWatch = p[0] === 'watch';
  if (!isWatch && window.TvBridge && window.TvBridge.setFullscreen) window.TvBridge.setFullscreen(false);
  document.body.classList.toggle('watch-mode', isWatch);
  const nav = $('#nav');
  nav.classList.toggle('hide', isWatch);
  nav.querySelectorAll('a').forEach(a => a.classList.toggle('on', a.dataset.t === (p[0] === 'fav' ? 'fav' : 'home')));
  window.scrollTo(0, 0);
  if (p[0] === 'anime') { epPage = 0; viewAnime(p[1], decodeURIComponent(p[2])); }
  else if (isWatch) viewWatch(p[1], decodeURIComponent(p[2]), parseInt(p[3]));
  else if (p[0] === 'fav') viewFav();
  else viewHome();
}
window.addEventListener('hashchange', route);
route();
