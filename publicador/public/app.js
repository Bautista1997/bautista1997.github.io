const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const NETS = { instagram: { label: 'Instagram', short: 'IG', color: 'var(--ig)' }, tiktok: { label: 'TikTok', short: 'TT', color: 'var(--tt)' }, youtube: { label: 'YouTube', short: 'YT', color: 'var(--yt)' } };
const STATUS = { pendiente: 'Pendiente', programada: 'Programada', publicando: 'Publicando', manual: 'Subir a TikTok', publicada: 'Publicada', parcial: 'Parcial', error: 'Error' };
const TSTATUS = { esperando: 'Esperando', publicando: 'Publicando…', manual: 'Falta subirlo', publicada: 'Publicada', error: 'Error' };
const tcolor = { esperando: 'var(--s-programada)', publicando: 'var(--s-publicando)', manual: 'var(--s-manual)', publicada: 'var(--s-publicada)', error: 'var(--s-error)' };
const nf = new Intl.NumberFormat('es-AR');
const fmt = (n) => nf.format(Math.round(n || 0));

let posts = [], status = null, calMonth = new Date(), filter = 'todas', anDays = 30, search = '';
const selected = new Set();

// ---------- Modo claro / oscuro ----------
$('#btnTema').addEventListener('click', () => {
  const root = document.documentElement;
  const dark = root.dataset.theme ? root.dataset.theme === 'dark' : matchMedia('(prefers-color-scheme: dark)').matches;
  root.dataset.theme = dark ? 'light' : 'dark';
  try { localStorage.setItem('tema', root.dataset.theme); } catch {}
});

// ---------- Apagar ----------
$('#btnOff').addEventListener('click', () => { $('#offErr').hidden = true; $('#dlgOff').showModal(); });
$('#offNo').addEventListener('click', () => $('#dlgOff').close());
$('#offYes').addEventListener('click', async () => {
  try {
    await api('/api/shutdown', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    $('#dlgOff').close(); $('#offScreen').hidden = false;
    setTimeout(() => window.close(), 1500);
  } catch (e) { $('#offErr').textContent = e.message; $('#offErr').hidden = false; }
});

// ---------- Gráficas (SVG hechas a mano) ----------
const NETCOLOR = { instagram: 'var(--ig)', tiktok: 'var(--tt)', youtube: 'var(--yt)' };
function niceMax(v) { if (v <= 0) return 1; const p = 10 ** Math.floor(Math.log10(v)); const n = v / p; return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 5 ? 5 : 10) * p; }
const short = (n) => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.0', '') + ' M' : n >= 1e3 ? (n / 1e3).toFixed(1).replace('.0', '') + ' k' : String(Math.round(n));
function lineChart(labels, series, { h = 220 } = {}) {
  const W = 680, L = 44, R = 12, T = 10, B = 26, iw = W - L - R, ih = h - T - B;
  const max = niceMax(Math.max(0, ...series.flatMap(s => s.values)));
  const x = (i) => L + (labels.length < 2 ? iw / 2 : i * iw / (labels.length - 1));
  const y = (v) => T + ih - v / max * ih;
  let g = '';
  for (let k = 0; k <= 4; k++) { const v = max * k / 4; g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end">${short(v)}</text>`; }
  const step = Math.max(1, Math.ceil(labels.length / 8));
  labels.forEach((l, i) => { if (i % step === 0 || (i === labels.length - 1 && i % step >= step / 2)) g += `<text x="${x(i)}" y="${h - 6}" text-anchor="middle">${esc(l)}</text>`; });
  for (const s of series) {
    const pts = s.values.map((v, i) => `${x(i).toFixed(1)},${y(v).toFixed(1)}`).join(' ');
    g += `<polygon points="${x(0)},${y(0)} ${pts} ${x(s.values.length - 1)},${y(0)}" style="fill:${s.color};opacity:.08"/>`;
    g += `<polyline points="${pts}" fill="none" style="stroke:${s.color}" stroke-width="2.2" stroke-linejoin="round" stroke-linecap="round"/>`;
    const li = s.values.length - 1;
    if (li >= 0) g += `<circle cx="${x(li)}" cy="${y(s.values[li])}" r="3.5" style="fill:${s.color}"/>`;
  }
  const legend = `<div class="legend-inline">${series.map(s => `<span><i style="background:${s.color}"></i>${esc(s.name)}</span>`).join('')}</div>`;
  return legend + `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Gráfica de líneas">${g}</svg>`;
}
function barChart(items, { h = 180 } = {}) {
  const W = 680, L = 44, R = 8, T = 18, B = 24, iw = W - L - R, ih = h - T - B;
  const max = niceMax(Math.max(0, ...items.map(i => i.value)));
  const best = Math.max(...items.map(i => i.value));
  const bw = iw / items.length;
  let g = '';
  for (let k = 0; k <= 3; k++) { const v = max * k / 3, yy = T + ih - v / max * ih; g += `<line class="grid" x1="${L}" x2="${W - R}" y1="${yy}" y2="${yy}"/><text x="${L - 6}" y="${yy + 4}" text-anchor="end">${short(v)}</text>`; }
  items.forEach((it, i) => {
    const bh = it.value / max * ih, xx = L + i * bw + bw * 0.15, yy = T + ih - bh;
    g += `<rect class="bar ${it.value && it.value === best ? 'best' : it.value ? 'has' : ''}" x="${xx}" y="${yy}" width="${bw * 0.7}" height="${Math.max(bh, it.value ? 2 : 0)}" rx="2"><title>${esc(it.label)}: ${fmt(it.value)}${it.extra ? ' · ' + esc(it.extra) : ''}</title></rect>`;
    if (it.value && it.value === best) g += `<text class="lbl" x="${xx + bw * 0.35}" y="${yy - 5}" text-anchor="middle">${short(it.value)}</text>`;
    if (it.showLabel !== false) g += `<text x="${xx + bw * 0.35}" y="${h - 6}" text-anchor="middle">${esc(it.label)}</text>`;
  });
  return `<svg viewBox="0 0 ${W} ${h}" role="img" aria-label="Gráfica de barras">${g}</svg>`;
}

// Indicador de actualización (gira mientras se traen datos)
let syncing = 0, syncTimer = null;
function syncStart() { syncing++; clearTimeout(syncTimer); document.getElementById('btnSync')?.classList.add('spin'); }
function syncEnd() { syncing = Math.max(0, syncing - 1); if (!syncing) syncTimer = setTimeout(() => document.getElementById('btnSync')?.classList.remove('spin'), 600); }
async function withSync(fn) { syncStart(); try { return await fn(); } finally { syncEnd(); } }

async function api(path, opts = {}) {
  const r = await fetch(path, opts);
  if (r.status === 401 && status?.cloud !== false && path !== '/api/login') { location.href = '/login'; throw new Error('Tenés que iniciar sesión'); }
  const b = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(b.error || r.statusText);
  return b;
}
function flash(msg, isErr = false) {
  const f = $('#flash'); f.textContent = msg; f.className = 'flash' + (isErr ? ' err' : ''); f.hidden = false;
  clearTimeout(flash.t); flash.t = setTimeout(() => (f.hidden = true), 7000);
}
const pill = (s) => `<span class="pill"><i class="st st-${s}"></i>${STATUS[s] || s}</span>`;
const netBadge = (n, t) => `<span class="net net-${n}" title="${NETS[n].label}: ${t ? TSTATUS[t.status] : ''}" style="${t ? `box-shadow:0 0 0 2px ${tcolor[t.status]}` : ''}">${NETS[n].short}</span>`;
const dateStr = (iso, o = { dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }) => iso ? new Intl.DateTimeFormat('es-AR', o).format(new Date(iso)) : 'Sin fecha';
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const toLocalInput = (iso) => { const d = new Date(iso); d.setMinutes(d.getMinutes() - d.getTimezoneOffset()); return d.toISOString().slice(0, 16); };
const firstLine = (p) => (p.caption || p.media?.originalName || '').split('\n')[0];

// ---------- Navegación ----------
function route() {
  const v = (location.hash || '#calendario').slice(1);
  document.querySelectorAll('[data-view]').forEach(s => (s.hidden = s.dataset.view !== v));
  document.querySelectorAll('#tabs a').forEach(a => a.classList.toggle('on', a.getAttribute('href') === '#' + v));
  if (v === 'analiticas') loadAnalytics();
  if (v === 'cuentas') renderAccounts();
  if (v === 'biblioteca') loadLib();
}
addEventListener('hashchange', route);

// ---------- Datos ----------
let postsSig = '';
async function loadPosts(force = true) {
  try {
    const next = await withSync(() => api('/api/posts')), sig = JSON.stringify(next);
    if (!force && sig === postsSig) return; // nada cambió: no se redibuja (evita parpadeos)
    postsSig = sig; posts = next; renderAll();
  }
  catch { if ($('#offScreen').hidden) flash('No me puedo comunicar con la app. Abrila de nuevo desde el ícono "Publicador" del escritorio.', true); }
}
function renderAll() { renderSummary(); renderCalendar(); renderList(); }

function counts() {
  const c = { pendiente: 0, programada: 0, manual: 0, publicada: 0, error: 0 };
  for (const p of posts) {
    if (p.status === 'parcial') c.error++;
    else if (p.status === 'publicando') c.programada++;
    else c[p.status]++;
  }
  return c;
}
function renderSummary() {
  const c = counts();
  const week = posts.filter(p => p.status === 'programada' && new Date(p.scheduledAt) - Date.now() < 7 * 864e5).length;
  $('#summary').innerHTML = (c.manual ? `<button class="stat alert" data-f="manual"><b>${c.manual}</b><span><i class="st st-manual"></i>Para subir a TikTok</span></button>` : '') + [
    ['programada', c.programada, 'Programadas'],
    ['pendiente', c.pendiente, 'Pendientes sin fecha'],
    ['publicada', c.publicada, 'Publicadas'],
    ['error', c.error, 'Con error'],
  ].map(([k, n, l]) => `<button class="stat" data-f="${k}"><b>${n}</b><span><i class="st st-${k}"></i>${l}</span></button>`).join('')
    + `<div class="stat" style="cursor:default"><b>${week}</b><span>Salen en los próximos 7 días</span></div>`;
  document.querySelectorAll('.stat[data-f]').forEach(b => b.onclick = () => { filter = b.dataset.f; location.hash = '#lista'; renderList(); });
}

// ---------- Calendario ----------
function chip(p) {
  const color = `var(--s-${p.status})`;
  const time = p.scheduledAt ? new Date(p.scheduledAt).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }) : '';
  const dots = Object.keys(p.targets).map(n => `<i style="background:${NETS[n].color}"></i>`).join('');
  return `<button class="chip" data-id="${esc(p.id)}" style="border-color:${color}" title="${esc(STATUS[p.status])} · ${esc(firstLine(p))}">${time ? `<time>${time}</time>` : ''}<span class="t">${esc(firstLine(p))}</span><span class="dots">${dots}</span></button>`;
}
function renderCalendar() {
  const y = calMonth.getFullYear(), m = calMonth.getMonth();
  const t = new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(calMonth);
  $('#calTitle').textContent = t.charAt(0).toUpperCase() + t.slice(1);
  const first = new Date(y, m, 1);
  const start = new Date(y, m, 1 - ((first.getDay() + 6) % 7));
  const byDay = {};
  for (const p of posts) if (p.scheduledAt) (byDay[ymd(new Date(p.scheduledAt))] ||= []).push(p);
  const today = ymd(new Date());
  let html = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map(d => `<div class="dow">${d}</div>`).join('');
  for (let i = 0; i < 42; i++) {
    const d = new Date(start); d.setDate(start.getDate() + i);
    if (i === 35 && d.getMonth() !== m) break;
    const k = ymd(d), list = (byDay[k] || []).sort((a, b) => a.scheduledAt < b.scheduledAt ? -1 : 1);
    const shown = list.slice(0, 4);
    html += `<div class="day${d.getMonth() !== m ? ' out' : ''}${k === today ? ' today' : ''}"><span class="n">${d.getDate()}</span>${shown.map(chip).join('')}${list.length > 4 ? `<button class="more" data-day="${k}">+${list.length - 4} más</button>` : ''}</div>`;
  }
  $('#cal').innerHTML = html;
  const nd = posts.filter(p => !p.scheduledAt);
  $('#nodateList').innerHTML = nd.length ? nd.map(chip).join('') : '<p class="muted small">No hay pendientes sin fecha.</p>';
}
$('#calPrev').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() - 1, 1); renderCalendar(); };
$('#calNext').onclick = () => { calMonth = new Date(calMonth.getFullYear(), calMonth.getMonth() + 1, 1); renderCalendar(); };
$('#calToday').onclick = () => { calMonth = new Date(); renderCalendar(); };
document.addEventListener('click', (e) => {
  if (e.target.closest('input, label, .sel')) return;
  const c = e.target.closest('.chip[data-id], tr[data-id]'); if (c) return openPost(c.dataset.id);
  const more = e.target.closest('.more'); if (more) { filter = 'todas'; location.hash = '#lista'; }
});

// ---------- Lista ----------
function renderList() {
  const c = counts();
  const tabs = [['todas', 'Todas', posts.length], ['manual', 'Subir a TikTok', c.manual], ['programada', 'Programadas', c.programada], ['pendiente', 'Pendientes', c.pendiente], ['publicada', 'Publicadas', c.publicada], ['error', 'Con error', c.error]];
  $('#filters').innerHTML = tabs.map(([k, l, n]) => `<button data-k="${k}" class="${filter === k ? 'on' : ''}">${k !== 'todas' ? `<i class="st st-${k}"></i>` : ''}${l} <span class="muted">${n}</span></button>`).join('');
  document.querySelectorAll('#filters button').forEach(b => b.onclick = () => { filter = b.dataset.k; renderList(); });
  const match = (p) => filter === 'todas' || p.status === filter || (filter === 'error' && p.status === 'parcial') || (filter === 'programada' && p.status === 'publicando');
  const q = search.trim().toLowerCase();
  let list = posts.filter(p => match(p) && (!q || (p.caption + ' ' + (p.youtubeTitle || '')).toLowerCase().includes(q)));
  if (filter === 'publicada') list = list.slice().reverse();
  for (const id of [...selected]) if (!posts.some(p => p.id === id)) selected.delete(id);
  const allOn = list.length && list.every(p => selected.has(p.id));
  $('#list').innerHTML = `<thead><tr><th class="sel"><input type="checkbox" id="selAll" ${allOn ? 'checked' : ''} aria-label="Seleccionar todas"></th><th></th><th>Fecha</th><th>Texto</th><th>Redes</th><th>Estado</th><th class="num">Alcance</th></tr></thead><tbody>${
    list.length ? list.map(p => {
      const reach = Object.values(p.targets).reduce((s, t) => s + (t.metrics?.alcance || 0), 0);
      const isImg = p.media?.mime?.startsWith('image/');
      const thumb = `<img class="thumb" src="/thumb/${esc(p.media.file)}" alt="" loading="lazy" decoding="async">`;
      return `<tr data-id="${esc(p.id)}" class="${selected.has(p.id) ? 'picked' : ''}"><td class="sel"><input type="checkbox" data-sel="${esc(p.id)}" ${selected.has(p.id) ? 'checked' : ''} aria-label="Seleccionar"></td><td>${thumb}</td><td>${dateStr(p.scheduledAt)}</td><td><div class="cap">${esc(firstLine(p))}</div>${p.source === 'claude' ? '<span class="muted small">Enviada por Claude</span>' : ''}</td><td><div class="netstates">${Object.entries(p.targets).map(([n, t]) => netBadge(n, t)).join('')}</div></td><td>${pill(p.status)}</td><td class="num">${reach ? fmt(reach) : '—'}</td></tr>`;
    }).join('') : `<tr><td colspan="7" class="empty">${q ? 'No hay publicaciones con ese texto.' : 'No hay publicaciones acá.'}</td></tr>`
  }</tbody>`;
  $('#selAll').onchange = (e) => { list.forEach(p => e.target.checked ? selected.add(p.id) : selected.delete(p.id)); renderList(); };
  document.querySelectorAll('[data-sel]').forEach(c => c.onchange = () => { c.checked ? selected.add(c.dataset.sel) : selected.delete(c.dataset.sel); renderList(); });
  renderBulk();
}

// ---------- Edición en grupo ----------
function renderBulk() {
  $('#bulkbar').hidden = !selected.size;
  $('#bulkCount').textContent = `${selected.size} seleccionada${selected.size === 1 ? '' : 's'}`;
  const a = $('#bulkAction').value;
  $('#bulkDays').hidden = a !== 'shiftDays';
  $('#bulkTime').hidden = a !== 'setTime';
  $('#bulkNet').hidden = !(a === 'addNet' || a === 'removeNet');
}
$('#search').addEventListener('input', (e) => { search = e.target.value; renderList(); });
$('#bulkAction').addEventListener('change', () => { $('#bulkConfirm').innerHTML = ''; renderBulk(); });
$('#bulkClear').addEventListener('click', () => { selected.clear(); $('#bulkConfirm').innerHTML = ''; renderList(); });
async function runBulk() {
  const a = $('#bulkAction').value;
  const value = a === 'shiftDays' ? Number($('#bulkDays').value) : a === 'setTime' ? $('#bulkTime').value : $('#bulkNet').value;
  try {
    const r = await api('/api/posts/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids: [...selected], action: a, value }) });
    flash(`Listo: ${r.changed} modificada${r.changed === 1 ? '' : 's'}${r.skipped ? `, ${r.skipped} sin cambios (ya publicadas, sin fecha o en curso)` : ''}.`);
    if (a === 'delete') selected.clear();
    $('#bulkConfirm').innerHTML = '';
    await loadPosts();
  } catch (e) { flash(e.message, true); }
}
$('#bulkApply').addEventListener('click', () => {
  if ($('#bulkAction').value !== 'delete') return runBulk();
  $('#bulkConfirm').innerHTML = `<span class="confirm">¿Borrar ${selected.size}? <button class="btn danger" id="bulkYes">Sí, borrar</button><button class="btn ghost" id="bulkNo">No</button></span>`;
  $('#bulkYes').onclick = runBulk; $('#bulkNo').onclick = () => ($('#bulkConfirm').innerHTML = '');
});

// ---------- Detalle ----------
function openPost(id) {
  const p = posts.find(x => x.id === id); if (!p) return;
  const isImg = p.media?.mime?.startsWith('image/');
  const done = p.status === 'publicada' || p.status === 'manual';
  const busy = p.status === 'publicando';
  const hasErr = Object.values(p.targets).some(t => t.status === 'error');
  $('#postBody').innerHTML = `
    <div class="row" style="justify-content:space-between;align-items:center"><h2>${pill(p.status)}</h2><button class="btn ghost" id="pClose" aria-label="Cerrar">✕</button></div>
    ${isImg ? `<img class="preview" src="/media/${esc(p.media.file)}" alt="">` : `<video class="preview" src="/media/${esc(p.media.file)}" controls preload="metadata"></video>`}
    <pre class="capt">${esc(p.caption || '(sin texto)')}</pre>
    ${p.youtubeTitle ? `<div class="small"><b>Título YouTube:</b> ${esc(p.youtubeTitle)}</div>` : ''}
    ${Object.entries(p.targets).map(([n, t]) => `
      <div class="tgt"><div class="h">${netBadge(n)}<b>${NETS[n].label}</b><span class="pill" style="color:${tcolor[t.status]}">${TSTATUS[t.status]}</span>
      ${t.url && /^https:\/\//.test(t.url) ? `<a href="${esc(t.url)}" target="_blank" rel="noopener">Ver publicación ↗</a>` : ''}</div>
      ${t.error ? `<div class="err small">${esc(t.error)}</div>` : ''}
      ${t.note ? `<div class="muted small">${esc(t.note)}</div>` : ''}
      ${n === 'instagram' ? `<div class="muted small">${esc(igDescribe(p.instagram))}</div>` : ''}
      ${n === 'youtube' && p.coverImage ? `<div class="muted small">Portada en imagen: <img src="/media/${esc(p.coverImage.file)}" alt="" style="height:40px;vertical-align:middle;border-radius:4px"></div>` : ''}
      ${n === 'tiktok' && p.tiktok ? `<div class="muted small">Privacidad: ${esc(PRIV[p.tiktok.privacy] || p.tiktok.privacy)} · Comentarios: ${p.tiktok.allowComment ? 'sí' : 'no'} · Dúo: ${p.tiktok.allowDuet ? 'sí' : 'no'} · Stitch: ${p.tiktok.allowStitch ? 'sí' : 'no'}${p.tiktok.brandContent ? ' · Colaboración pagada' : p.tiktok.brandOrganic ? ' · Contenido promocional' : ''}</div>` : ''}
      ${t.status === 'manual' ? `<div class="manualbox">
        <div class="btns">
          <a class="btn" href="/media/${esc(p.media.file)}" download="${esc(p.media.originalName || p.media.file)}">⬇ Descargar video</a>
          <button class="btn" data-copy="1">Copiar texto</button>
          <a class="btn" href="https://www.tiktok.com/tiktokstudio/upload" target="_blank" rel="noopener">Abrir TikTok ↗</a>
        </div>
        <label for="mUrl-${n}" class="small">Cuando lo subas, pegá el link del video (opcional, sirve para ver sus estadísticas):</label>
        <div class="row"><div class="grow"><input id="mUrl-${n}" placeholder="https://www.tiktok.com/@…/video/…"></div><button class="btn primary" data-done="${n}">Ya lo subí</button></div>
      </div>` : ''}
      ${t.metrics ? `<div class="m"><span>Alcance <b>${fmt(t.metrics.alcance)}</b></span><span>Vistas <b>${fmt(t.metrics.vistas)}</b></span><span>Likes <b>${fmt(t.metrics.likes)}</b></span><span>Coment. <b>${fmt(t.metrics.comentarios)}</b></span><span>Compart. <b>${fmt(t.metrics.compartidos)}</b></span></div>` : ''}
      ${(t.history || []).length >= 2 ? `<div class="hist chart">${lineChart(t.history.map(h => new Date(h.at).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit' })), [{ name: 'Vistas', color: NETCOLOR[n], values: t.history.map(h => h.vistas || 0) }, { name: 'Interacciones', color: 'var(--muted)', values: t.history.map(h => h.interacciones || 0) }], { h: 160 })}</div>` : t.status === 'publicada' && t.metrics ? '<div class="muted small">La evolución se va a dibujar a medida que se actualicen las métricas.</div>' : ''}
      </div>`).join('')}
    <div id="editArea" hidden></div>
    ${!done && !busy ? `
      <div class="row">
        <div class="grow"><label for="pDate">Fecha y hora</label><input type="datetime-local" id="pDate" value="${p.scheduledAt ? toLocalInput(p.scheduledAt) : ''}"></div>
        <button class="btn" id="pSave">Guardar fecha</button>
      </div>` : ''}
    <div class="actions">
      ${!busy ? `<button class="btn danger" id="pDel">Borrar</button>` : ''}
      <button class="btn" id="pDup">Duplicar</button>
      ${!done && !busy ? `<button class="btn" id="pEdit">Editar</button>` : ''}
      ${!done && !busy ? `<button class="btn primary" id="pNow">${hasErr ? 'Reintentar ahora' : 'Publicar ahora'}</button>` : ''}
    </div>
    <div id="pConfirm"></div>`;
  const dlg = $('#dlgPost'); if (!dlg.open) dlg.showModal();
  $('#pClose').onclick = () => dlg.close();
  const act = async (fn, okMsg) => { try { await fn(); flash(okMsg); dlg.close(); await loadPosts(); } catch (e) { flash(e.message, true); } };
  $('#pSave')?.addEventListener('click', () => {
    const v = $('#pDate').value;
    act(() => api(`/api/posts/${p.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ scheduledAt: v ? new Date(v).toISOString() : null }) }), v ? `Programada para ${dateStr(new Date(v).toISOString())}` : 'Quedó pendiente, sin fecha');
  });
  $('#pNow')?.addEventListener('click', () => act(() => api(`/api/posts/${p.id}/publish-now`, { method: 'POST' }), 'Publicando… el estado se actualiza solo.'));
  $('#pDup').addEventListener('click', () => act(() => api(`/api/posts/${p.id}/duplicate`, { method: 'POST' }), 'Duplicada: quedó en Pendientes sin fecha, con el mismo video.'));
  $('#pEdit')?.addEventListener('click', () => {
    const area = $('#editArea'); area.hidden = false; $('#pEdit').hidden = true;
    area.innerHTML = `<div class="editbox panel">
      <h3>Editar publicación</h3>
      <label for="eCap">Texto</label><textarea id="eCap" rows="5"></textarea>
      <label for="eYt">Título para YouTube</label><input id="eYt" maxlength="100">
      <fieldset class="nets"><legend>Redes</legend>${Object.keys(NETS).map(n => `<label><input type="checkbox" name="eNet" value="${n}" ${p.targets[n] ? 'checked' : ''}> ${NETS[n].label}</label>`).join('')}</fieldset>
      <label for="eIgType">Instagram</label>
      <select id="eIgType"><option value="reel">Reel normal</option><option value="trial-auto">Reel de prueba · compartir si funciona bien</option><option value="trial-manual">Reel de prueba · compartir a mano</option></select>
      <label for="eIgCover">Portada: segundo del video <span class="muted">(vacío = la elige Instagram)</span></label><input id="eIgCover" type="number" min="0" step="0.1">
      <label for="eIgLoc">Ubicación (ID de lugar de Facebook)</label><input id="eIgLoc" inputmode="numeric">
      <div class="actions"><button class="btn ghost" id="eCancel">Cancelar</button><button class="btn primary" id="eSave">Guardar cambios</button></div>
    </div>`;
    $('#eCap').value = p.caption || ''; $('#eYt').value = p.youtubeTitle || '';
    const io = p.instagram || {};
    $('#eIgType').value = io.trial ? (io.graduation === 'MANUAL' ? 'trial-manual' : 'trial-auto') : 'reel';
    $('#eIgCover').value = Number.isFinite(io.coverSec) ? io.coverSec : ''; $('#eIgLoc').value = io.locationId || '';
    $('#eCancel').onclick = () => { area.hidden = true; $('#pEdit').hidden = false; };
    $('#eSave').onclick = () => {
      const networks = [...area.querySelectorAll('input[name=eNet]:checked')].map(c => c.value);
      if (!networks.length) return flash('Elegí al menos una red.', true);
      act(() => api(`/api/posts/${p.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ caption: $('#eCap').value, youtubeTitle: $('#eYt').value, networks,
        instagram: { ...(p.instagram || {}), trial: $('#eIgType').value !== 'reel', graduation: $('#eIgType').value === 'trial-manual' ? 'MANUAL' : 'SS_PERFORMANCE', coverSec: $('#eIgCover').value === '' ? null : Number($('#eIgCover').value), locationId: $('#eIgLoc').value.trim() || null } }) }), 'Cambios guardados');
    };
    $('#eCap').focus();
  });
  $('#postBody').querySelector('[data-copy]')?.addEventListener('click', async (e) => {
    try { await navigator.clipboard.writeText(p.caption || ''); e.target.textContent = 'Texto copiado ✓'; }
    catch { flash('No pude copiar. Seleccioná el texto de arriba y copialo con Ctrl+C.', true); }
  });
  $('#postBody').querySelectorAll('[data-done]').forEach(b => b.addEventListener('click', () => {
    const net = b.dataset.done;
    act(() => api(`/api/posts/${p.id}/manual-done`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ network: net, url: $('#mUrl-' + net).value }) }), 'Marcada como publicada en TikTok');
  }));
  $('#pDel')?.addEventListener('click', () => {
    $('#pConfirm').innerHTML = `<div class="confirm"><span>${done ? '¿Borrar de la app? (en las redes queda publicada)' : '¿Borrar esta publicación?'}</span><button class="btn danger" id="pDelYes">Sí, borrar</button><button class="btn ghost" id="pDelNo">No</button></div>`;
    $('#pDelNo').onclick = () => ($('#pConfirm').innerHTML = '');
    $('#pDelYes').onclick = () => act(() => api(`/api/posts/${p.id}`, { method: 'DELETE' }), 'Borrada');
  });
}

// ---------- Vista previa del contenido ----------
let prevUrl = null;
function setPreview(src, kind) {
  if (prevUrl) { URL.revokeObjectURL(prevUrl); prevUrl = null; }
  const v = $('#fPrevVid'), im = $('#fPrevImg');
  if (!src) { $('#fPreview').hidden = true; v.removeAttribute('src'); return; }
  if (src instanceof Blob) { prevUrl = URL.createObjectURL(src); src = prevUrl; }
  $('#fPreview').hidden = false;
  v.hidden = kind !== 'video'; im.hidden = kind === 'video';
  if (kind === 'video') { v.src = src; v.onloadedmetadata = () => { fileSec = v.duration; validateForm(); }; } else im.src = src;
}

// Revisa si se puede publicar y, si no, desactiva el botón y dice por qué
function validateForm() {
  const reasons = [];
  if (ttActive()) {
    if (!ttCreator) reasons.push('TikTok: no se pudo leer tu cuenta');
    else {
      if (!$('#ttPrivacy').value) reasons.push('TikTok: elegí quién puede ver el video');
      if ($('#ttDisclose').checked && !$('#ttYourBrand').checked && !$('#ttBranded').checked) reasons.push('TikTok: indicá a quién promociona el video');
      if (ttMaxSec && fileSec && fileSec > ttMaxSec) reasons.push(`TikTok: el video dura más de ${ttMaxSec} s`);
    }
    if ($('#fCaption').value.length > 2200) reasons.push('TikTok: el texto supera los 2200 caracteres');
  }
  $('#fSubmit').disabled = reasons.length > 0;
  $('#fHint').textContent = reasons.join(' · ');
  if (ttActive()) $('#ttTitleInfo').textContent = `El texto de arriba es el título del video en TikTok (${$('#fCaption').value.length} / 2200).`;
}
$('#fCaption').addEventListener('input', validateForm);

// ---------- Opciones de TikTok (pautas de TikTok para publicación directa) ----------
const PRIV = { PUBLIC_TO_EVERYONE: 'Todos', MUTUAL_FOLLOW_FRIENDS: 'Amigos (seguidores que seguís)', FOLLOWER_OF_CREATOR: 'Seguidores', SELF_ONLY: 'Solo yo' };
const TT_MUSIC = 'https://www.tiktok.com/legal/page/global/music-usage-confirmation/en';
const TT_BC = 'https://www.tiktok.com/legal/page/global/bc-policy/en';
let ttCreator = null, ttMaxSec = null, fileSec = null;
const ttActive = () => !$('#ttBox').hidden;
async function syncTikTokBox() {
  const want = !!document.querySelector('input[name=net][value=tiktok]:checked') && status?.tiktokMode === 'direct' && status?.accounts?.tiktok?.connected;
  $('#ttBox').hidden = !want;
  if (!want) return validateForm();
  if (!ttCreator) {
    $('#ttName').textContent = 'Cargando…';
    try { ttCreator = await api('/api/tiktok/creator-info'); }
    catch (e) { $('#ttName').textContent = '—'; $('#ttInfo').textContent = `TikTok no permite publicar ahora: ${e.message}. Probá de nuevo más tarde.`; return validateForm(); }
    $('#ttName').textContent = ttCreator.creator_nickname || ttCreator.creator_username || 'tu cuenta';
    if (ttCreator.creator_avatar_url && /^https:\/\//.test(ttCreator.creator_avatar_url)) { $('#ttAvatar').src = ttCreator.creator_avatar_url; $('#ttAvatar').hidden = false; }
    ttMaxSec = ttCreator.max_video_post_duration_sec || null;
    const sel = $('#ttPrivacy');
    sel.innerHTML = '<option value="" selected disabled>Elegí una opción</option>' + (ttCreator.privacy_level_options || []).map(o => `<option value="${esc(o)}">${esc(PRIV[o] || o)}</option>`).join('');
    for (const [id, off] of [['ttComment', ttCreator.comment_disabled], ['ttDuet', ttCreator.duet_disabled], ['ttStitch', ttCreator.stitch_disabled]]) {
      $('#' + id).checked = false; $('#' + id).disabled = !!off;
      $('#' + id).parentElement.title = off ? 'Desactivado en la configuración de tu cuenta de TikTok' : '';
    }
  }
  $('#ttInfo').textContent = ttMaxSec ? `TikTok acepta videos de hasta ${Math.floor(ttMaxSec / 60)} min${ttMaxSec % 60 ? ' ' + (ttMaxSec % 60) + ' s' : ''}.` : '';
  updateDisclosure();
}
function updateDisclosure() {
  const on = $('#ttDisclose').checked, yb = $('#ttYourBrand').checked, bc = $('#ttBranded').checked;
  $('#ttDiscloseBox').hidden = !on;
  // El contenido de marca no puede ser privado
  const selfOpt = $('#ttPrivacy').querySelector('option[value=SELF_ONLY]');
  if (selfOpt) { selfOpt.disabled = on && bc; selfOpt.textContent = on && bc ? 'Solo yo (no disponible para contenido de marca)' : PRIV.SELF_ONLY; if (on && bc && $('#ttPrivacy').value === 'SELF_ONLY') $('#ttPrivacy').value = ''; }
  let msg = '';
  if (on && !yb && !bc) msg = 'Tenés que indicar si el video promociona tu marca, a un tercero o a ambos.';
  else if (on && bc) msg = 'Tu video se etiquetará como "Colaboración pagada".';
  else if (on && yb) msg = 'Tu video se etiquetará como "Contenido promocional".';
  $('#ttDiscMsg').textContent = msg;
  $('#ttConsent').innerHTML = on && bc
    ? `Al publicar, aceptás la <a href="${TT_BC}" target="_blank" rel="noopener">Política de contenido de marca</a> y la <a href="${TT_MUSIC}" target="_blank" rel="noopener">Confirmación de uso de música</a> de TikTok.`
    : `Al publicar, aceptás la <a href="${TT_MUSIC}" target="_blank" rel="noopener">Confirmación de uso de música</a> de TikTok.`;
  validateForm();
}
document.querySelectorAll('input[name=net]').forEach(c => c.addEventListener('change', syncTikTokBox));
['ttDisclose', 'ttYourBrand', 'ttBranded'].forEach(id => $('#' + id).addEventListener('change', updateDisclosure));
$('#ttPrivacy').addEventListener('change', updateDisclosure);

// ---------- Opciones de Instagram (reel de prueba, portada, ubicación) ----------
let coverTouched = false, coverUrl = null;
function igDescribe(o) {
  if (!o) return 'Reel normal';
  return [o.trial ? `Reel de prueba (${o.graduation === 'SS_PERFORMANCE' ? 'se comparte con seguidores si funciona bien' : 'compartir a mano'})` : (o.shareToFeed === false ? 'Reel (fuera de la grilla)' : 'Reel normal'),
    Number.isFinite(o.coverSec) ? `portada en el segundo ${String(o.coverSec).replace('.', ',')}` : '', o.locationId ? `ubicación ${o.locationId}` : ''].filter(Boolean).join(' · ');
}
function syncIgBox() {
  const f = $('#fFile').files[0];
  const isVideo = chosenLib ? chosenLib.kind === 'video' : (!f || f.type.startsWith('video/'));
  const want = !!document.querySelector('input[name=net][value=instagram]:checked') && isVideo;
  $('#igBox').hidden = !want;
  const trial = $('#igType').value === 'trial';
  $('#igTrialBox').hidden = !trial; $('#igFeedRow').hidden = trial;
}
function fillIg(o) {
  o = o || {};
  $('#igType').value = o.trial ? 'trial' : 'reel';
  $('#igGrad').value = o.graduation === 'MANUAL' ? 'MANUAL' : 'SS_PERFORMANCE';
  $('#igFeed').checked = o.shareToFeed !== false;
  $('#igLoc').value = o.locationId || '';
  $('#igSaveDef').checked = false;
  syncIgBox();
}
$('#igType').addEventListener('change', syncIgBox);
document.querySelectorAll('input[name=net]').forEach(c => c.addEventListener('change', syncIgBox));
$('#fFile').addEventListener('change', () => {
  if ($('#fFile').files[0]) chosenLib = null;
  const f = $('#fFile').files[0]; coverTouched = false;
  if (coverUrl) URL.revokeObjectURL(coverUrl); coverUrl = null;
  const v = $('#igCoverVid'), r = $('#igCover');
  if (f && f.type.startsWith('video/')) {
    coverUrl = URL.createObjectURL(f); v.src = coverUrl;
    v.onloadedmetadata = () => { r.max = Math.max(0, v.duration - 0.1).toFixed(1); r.value = 0; r.disabled = false; v.currentTime = 0.1; $('#igCoverTxt').textContent = 'Mové el control para elegir la portada (por defecto, la que elija Instagram).'; };
  } else { v.removeAttribute('src'); r.disabled = true; $('#igCoverTxt').textContent = 'Elegí un video para ver los cuadros.'; }
  syncIgBox();
});
$('#igCover').addEventListener('input', (e) => { coverTouched = true; const t = Number(e.target.value); $('#igCoverVid').currentTime = t; $('#igCoverTxt').textContent = `Portada: segundo ${t.toFixed(1).replace('.', ',')}`; });
function igFromForm() {
  return { trial: $('#igType').value === 'trial', graduation: $('#igGrad').value, shareToFeed: $('#igFeed').checked,
    coverSec: coverTouched ? Number($('#igCover').value) : null, locationId: $('#igLoc').value.trim() || null };
}

// ---------- Biblioteca ----------
let lib = [], libFilter = 'todos', libSearch = '', chosenLib = null, folders = [], curFolder = 'all';
const libSel = [];
const mb = (b) => (b / 1048576).toFixed(b > 104857600 ? 0 : 1).replace('.', ',') + ' MB';
let libSig = '';
async function loadLib(force = true) {
  try { const r = await withSync(() => api('/api/library')); const sig = JSON.stringify(r); if (!force && sig === libSig) return; libSig = sig; lib = r.items; folders = r.folders; if (curFolder !== 'all' && curFolder !== 'none' && !folders.some(f => f.id === curFolder)) curFolder = 'all'; $('#libInbox').textContent = r.carpeta; renderLib(); } catch (e) { flash(e.message, true); }
}
function libCard(it, mode) {
  const media = `<img class="media${it.kind === 'imagen' ? ' img' : ''}" src="/thumb/${esc(it.file)}" alt="" loading="lazy" decoding="async">`;
  const metaTxt = it.meta ? `· ${it.meta.dur} s · ${it.meta.w}×${it.meta.h}` : '';
  if (mode === 'pick') return `<div class="lib-card"><button type="button" class="pick" data-pick="${esc(it.id)}">${media}<div class="body"><div class="name">${esc(it.name)}</div><div class="meta">${mb(it.size)} ${metaTxt}</div></div></button></div>`;
  const on = libSel.includes(it.id);
  return `<div class="lib-card ${on ? 'picked' : ''}" draggable="true" data-drag="${esc(it.id)}">
    ${media}<input type="checkbox" class="sel" data-lsel="${esc(it.id)}" ${on ? 'checked' : ''} aria-label="Seleccionar">
    ${it.usos ? `<span class="badge">Usado ${it.usos}×</span>` : ''}
    <div class="body"><div class="name" title="${esc(it.name)}">${esc(it.name)}</div>${curFolder === 'all' && it.folderName ? `<div class="fchip">📁 ${esc(it.folderName)}</div>` : ''}
      <div class="meta">${it.kind === 'imagen' ? 'Imagen' : 'Video'} · ${mb(it.size)} ${metaTxt}<br>${dateStr(it.addedAt, { dateStyle: 'medium' })}${it.source === 'claude' ? ' · por Claude' : it.source === 'carpeta' ? ' · carpeta' : ''}</div>
      <div class="acts">${it.kind === 'video' ? `<button class="btn primary" data-lprog="${esc(it.id)}">Programar</button>` : ''}<button class="btn danger" data-ldel="${esc(it.id)}">Borrar</button></div>
      <div data-lconf="${esc(it.id)}"></div>
    </div></div>`;
}
function hookDurations(root) {
  root.querySelectorAll('video[data-dur]').forEach(v => v.addEventListener('loadedmetadata', () => {
    const t = root.querySelector(`[data-durtxt="${v.dataset.dur}"]`); if (t && isFinite(v.duration)) t.textContent = `· ${Math.round(v.duration)} s · ${v.videoWidth}×${v.videoHeight}`;
  }, { once: true }));
}
function renderFolders() {
  const none = lib.filter(i => !i.folderId).length;
  const rows = [['all', 'Toda la biblioteca', lib.length], ['none', 'Sin carpeta', none], ...folders.slice().sort((a, b) => a.name.localeCompare(b.name, 'es', { numeric: true })).map(f => [f.id, '📁 ' + f.name, f.count])];
  $('#libFolders').innerHTML = rows.map(([id, name, n]) => `<button class="folder ${curFolder === id ? 'on' : ''}" data-folder="${esc(id)}"><span>${esc(name)}</span><span class="muted small">${n}</span></button>`).join('');
  document.querySelectorAll('[data-folder]').forEach(b => {
    b.onclick = () => { curFolder = b.dataset.folder; libSel.length = 0; renderLib(); };
    if (b.dataset.folder === 'all') return;
    b.addEventListener('dragover', (e) => { e.preventDefault(); b.classList.add('dropover'); });
    b.addEventListener('dragleave', () => b.classList.remove('dropover'));
    b.addEventListener('drop', async (e) => {
      e.preventDefault(); b.classList.remove('dropover');
      const ids = JSON.parse(e.dataTransfer.getData('text/plain') || '[]'); if (!ids.length) return;
      await moveTo(ids, b.dataset.folder === 'none' ? null : b.dataset.folder);
    });
  });
  // Encabezado de la carpeta actual (renombrar / borrar)
  const f = folders.find(x => x.id === curFolder);
  $('#folderHead').innerHTML = f
    ? `<h2>📁 ${esc(f.name)}</h2><button class="btn ghost" id="fRen">Renombrar</button><button class="btn ghost danger" id="fDel">Borrar carpeta</button><span id="fConf"></span>`
    : `<h2>${curFolder === 'none' ? 'Sin carpeta' : 'Toda la biblioteca'}</h2>`;
  $('#fRen')?.addEventListener('click', () => {
    $('#fConf').innerHTML = `<span class="mini"><input id="fNewName" maxlength="80" aria-label="Nuevo nombre"> <button class="btn primary" id="fRenOk">Guardar</button></span>`;
    $('#fNewName').value = f.name; $('#fNewName').focus();
    $('#fRenOk').onclick = async () => { try { await api(`/api/folders/${f.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#fNewName').value }) }); loadLib(); } catch (e) { flash(e.message, true); } };
  });
  $('#fDel')?.addEventListener('click', () => {
    $('#fConf').innerHTML = `<span class="confirm">Los archivos quedan "sin carpeta", no se borran. ¿Borrar la carpeta? <button class="btn danger" id="fDelYes">Sí</button><button class="btn ghost" id="fDelNo">No</button></span>`;
    $('#fDelNo').onclick = () => ($('#fConf').innerHTML = '');
    $('#fDelYes').onclick = async () => { await api(`/api/folders/${f.id}`, { method: 'DELETE' }); curFolder = 'all'; flash('Carpeta borrada'); loadLib(); };
  });
  $('#libMoveTo').innerHTML = '<option value="">Mover a…</option><option value="__none">Sin carpeta</option>' + folders.map(x => `<option value="${esc(x.id)}">📁 ${esc(x.name)}</option>`).join('');
}
async function moveTo(ids, folderId) {
  try { const r = await api('/api/library/move', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, folderId }) }); flash(`${r.moved} archivo${r.moved === 1 ? '' : 's'} movido${r.moved === 1 ? '' : 's'}.`); libSel.length = 0; loadLib(); }
  catch (e) { flash(e.message, true); }
}
$('#libMove').addEventListener('click', () => {
  const v = $('#libMoveTo').value; if (!v) return flash('Elegí a qué carpeta moverlos.', true);
  moveTo([...libSel], v === '__none' ? null : v);
});
$('#newFolderForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  try { const f = await api('/api/folders', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: $('#newFolderName').value }) }); $('#newFolderName').value = ''; curFolder = f.id; loadLib(); }
  catch (er) { flash(er.message, true); }
});

function renderLib() {
  renderFolders();
  const inFolder = (i) => curFolder === 'all' || (curFolder === 'none' ? !i.folderId : i.folderId === curFolder);
  const scope = lib.filter(inFolder);
  const c = { todos: scope.length, video: scope.filter(i => i.kind === 'video').length, imagen: scope.filter(i => i.kind === 'imagen').length, sinusar: scope.filter(i => !i.usos).length };
  $('#libFilters').innerHTML = [['todos', 'Todo'], ['video', 'Videos'], ['imagen', 'Imágenes / portadas'], ['sinusar', 'Sin usar']].map(([k, l]) => `<button data-lf="${k}" class="${libFilter === k ? 'on' : ''}">${l} <span class="muted">${c[k]}</span></button>`).join('');
  document.querySelectorAll('[data-lf]').forEach(b => b.onclick = () => { libFilter = b.dataset.lf; renderLib(); });
  const q = libSearch.trim().toLowerCase();
  const list = scope.filter(i => (libFilter === 'todos' || (libFilter === 'sinusar' ? !i.usos : i.kind === libFilter)) && (!q || i.name.toLowerCase().includes(q)));
  for (let i = libSel.length - 1; i >= 0; i--) if (!lib.some(x => x.id === libSel[i])) libSel.splice(i, 1);
  $('#libGrid').innerHTML = list.length ? list.map(i => libCard(i)).join('') : `<p class="empty">${lib.length ? (scope.length ? 'No hay archivos con ese filtro.' : 'Esta carpeta está vacía. Arrastrá archivos acá o movelos desde otra carpeta.') : 'La biblioteca está vacía. Arrastrá videos o imágenes, o pedile a Claude que suba los que hizo.'}</p>`;
  hookDurations($('#libGrid'));
  document.querySelectorAll('[data-drag]').forEach(card => card.addEventListener('dragstart', (e) => {
    const id = card.dataset.drag; const ids = libSel.includes(id) ? [...libSel] : [id];
    e.dataTransfer.setData('text/plain', JSON.stringify(ids)); e.dataTransfer.effectAllowed = 'move';
  }));
  document.querySelectorAll('[data-lsel]').forEach(cb => cb.onchange = () => {
    const i = libSel.indexOf(cb.dataset.lsel);
    if (cb.checked && i < 0) libSel.push(cb.dataset.lsel); if (!cb.checked && i >= 0) libSel.splice(i, 1);
    renderLib();
  });
  document.querySelectorAll('[data-lprog]').forEach(b => b.onclick = () => openNewPost(lib.find(x => x.id === b.dataset.lprog)));
  document.querySelectorAll('[data-ldel]').forEach(b => b.onclick = () => {
    const it = lib.find(x => x.id === b.dataset.ldel); const box = document.querySelector(`[data-lconf="${it.id}"]`);
    box.innerHTML = `<div class="confirm small">${it.usos ? 'Las publicaciones que lo usan lo conservan. ' : ''}¿Borrar? <button class="btn danger">Sí</button><button class="btn ghost">No</button></div>`;
    const [yes, no] = box.querySelectorAll('button');
    no.onclick = () => (box.innerHTML = '');
    yes.onclick = async () => { try { await api(`/api/library/${it.id}`, { method: 'DELETE' }); flash('Borrado de la biblioteca'); loadLib(); } catch (e) { flash(e.message, true); } };
  });
  $('#libBar').hidden = !libSel.length;
  const nv = libSel.filter(id => lib.find(x => x.id === id)?.kind === 'video').length;
  $('#libCount').textContent = `${libSel.length} seleccionado${libSel.length === 1 ? '' : 's'}`;
  $('#libSchedule').hidden = !nv;
}
$('#libSearch').addEventListener('input', (e) => { libSearch = e.target.value; renderLib(); });
$('#libClear').addEventListener('click', () => { libSel.length = 0; $('#libConfirm').innerHTML = ''; renderLib(); });
$('#libDelSel').addEventListener('click', () => {
  $('#libConfirm').innerHTML = `<span class="confirm">¿Borrar ${libSel.length} de la biblioteca? <button class="btn danger" id="libDelYes">Sí</button><button class="btn ghost" id="libDelNo">No</button></span>`;
  $('#libDelNo').onclick = () => ($('#libConfirm').innerHTML = '');
  $('#libDelYes').onclick = async () => {
    for (const id of [...libSel]) await api(`/api/library/${id}`, { method: 'DELETE' }).catch(() => {});
    libSel.length = 0; $('#libConfirm').innerHTML = ''; flash('Archivos borrados de la biblioteca'); loadLib();
  };
});
function uploadToLib(files) {
  files = [...files].filter(f => /^(video|image)\//.test(f.type)); if (!files.length) return flash('Solo se pueden agregar videos e imágenes (JPG o PNG).', true);
  const fd = new FormData(); files.forEach(f => fd.append('files', f));
  if (curFolder !== 'all' && curFolder !== 'none') fd.append('folderId', curFolder);
  const xhr = new XMLHttpRequest(); xhr.open('POST', '/api/library');
  $('#libProg').hidden = false; $('#libProg').value = 0;
  xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) $('#libProg').value = ev.loaded / ev.total * 100; };
  xhr.onload = () => { $('#libProg').hidden = true; if (xhr.status >= 400) return flash('No se pudieron guardar los archivos.', true); flash(`${files.length} archivo${files.length === 1 ? '' : 's'} guardado${files.length === 1 ? '' : 's'} en la biblioteca, en calidad original.`); loadLib(); };
  xhr.onerror = () => { $('#libProg').hidden = true; flash('Se cortó la conexión con la app.', true); };
  xhr.send(fd);
}
$('#libFiles').addEventListener('change', (e) => { uploadToLib(e.target.files); e.target.value = ''; });
const libDrop = $('#libDrop');
libDrop.addEventListener('dragover', (e) => { e.preventDefault(); libDrop.classList.add('over'); });
libDrop.addEventListener('dragleave', () => libDrop.classList.remove('over'));
libDrop.addEventListener('drop', (e) => { e.preventDefault(); libDrop.classList.remove('over'); if (e.dataTransfer.files.length) uploadToLib(e.dataTransfer.files); });
setInterval(() => { if (!document.hidden && location.hash === '#biblioteca' && !libSel.length) loadLib(false); }, 10000);

// Portadas en imagen (para YouTube)
async function fillCoverSelect(sel) {
  if (!lib.length) { try { lib = (await api('/api/library')).items; } catch {} }
  const imgs = lib.filter(i => i.kind === 'imagen');
  sel.innerHTML = '<option value="">Sin portada en imagen</option>' + imgs.map(i => `<option value="${esc(i.id)}">${esc(i.name)}</option>`).join('');
}

// Elegir un video de la biblioteca para la publicación
function setLibChoice(it) {
  chosenLib = it; $('#fFile').value = ''; $('#fFile').required = false;
  setPreview(it.url, it.kind);
  $('#dropText').textContent = `📚 ${it.name} · ${mb(it.size)} (de la biblioteca)`;
  fileSec = null; coverTouched = false;
  const v = $('#igCoverVid'), r = $('#igCover');
  if (it.kind === 'video') {
    v.src = it.url;
    v.onloadedmetadata = () => { fileSec = v.duration; r.max = Math.max(0, v.duration - 0.1).toFixed(1); r.value = 0; r.disabled = false; v.currentTime = 0.1; $('#dropText').textContent += ` · ${Math.round(v.duration)} s`; $('#igCoverTxt').textContent = 'Mové el control para elegir la portada (por defecto, la que elija Instagram).'; };
  } else { v.removeAttribute('src'); r.disabled = true; }
  syncIgBox();
}
$('#fFromLib').addEventListener('click', async () => {
  await loadLib();
  const vids = lib.filter(i => i.kind === 'video');
  const groups = [...new Set(vids.map(i => i.folderName || ''))].sort((a, b) => (a === '') - (b === '') || a.localeCompare(b, 'es', { numeric: true }));
  $('#pickGrid').innerHTML = vids.length ? groups.map(g => `<h3 style="grid-column:1/-1;margin:6px 0 0">${g ? '📁 ' + esc(g) : 'Sin carpeta'}</h3>` + vids.filter(i => (i.folderName || '') === g).map(i => libCard(i, 'pick')).join('')).join('') : '<p class="empty">No hay videos en la biblioteca todavía.</p>';
  hookDurations($('#pickGrid'));
  $('#pickGrid').querySelectorAll('[data-pick]').forEach(b => b.onclick = () => { setLibChoice(lib.find(x => x.id === b.dataset.pick)); $('#dlgPick').close(); });
  $('#dlgPick').showModal();
});
$('#pickClose').addEventListener('click', () => $('#dlgPick').close());

// Programar varios desde la biblioteca
$('#libSchedule').addEventListener('click', async () => {
  const vids = libSel.filter(id => lib.find(x => x.id === id)?.kind === 'video');
  $('#schedN').textContent = `${vids.length} video${vids.length === 1 ? '' : 's'}`;
  $('#sErr').hidden = true; $('#sCaption').value = '';
  const d = new Date(Date.now() + 864e5); d.setHours(19, 0, 0, 0); $('#sStart').value = toLocalInput(d.toISOString());
  try { $('#sTrial').checked = !!(await api('/api/settings')).igDefaults?.trial; } catch {}
  await fillCoverSelect($('#sCover'));
  $('#sTtPrivacy').value = ''; ['sTtComment', 'sTtDuet', 'sTtStitch'].forEach(id => ($('#' + id).checked = false)); $('#sTtDisc').value = 'no';
  $('#dlgSched').showModal(); syncSchedTikTok();
});
let sTtCreator = null;
async function syncSchedTikTok() {
  const want = !!document.querySelector('input[name=sNet][value=tiktok]:checked') && status?.tiktokMode === 'direct' && status?.accounts?.tiktok?.connected;
  $('#sTtBox').hidden = !want; if (!want) return;
  try { sTtCreator = await api('/api/tiktok/creator-info'); } catch (e) { $('#sTtName').textContent = `— (${e.message})`; sTtCreator = null; return; }
  $('#sTtName').textContent = sTtCreator.creator_nickname || sTtCreator.creator_username || 'tu cuenta';
  const cur = $('#sTtPrivacy').value;
  $('#sTtPrivacy').innerHTML = '<option value="" disabled>Elegí una opción</option>' + (sTtCreator.privacy_level_options || []).map(o => `<option value="${esc(o)}">${esc(PRIV[o] || o)}</option>`).join('');
  $('#sTtPrivacy').value = cur || '';
  for (const [id, off] of [['sTtComment', sTtCreator.comment_disabled], ['sTtDuet', sTtCreator.duet_disabled], ['sTtStitch', sTtCreator.stitch_disabled]]) { $('#' + id).disabled = !!off; if (off) $('#' + id).checked = false; }
  syncSchedConsent();
}
function syncSchedConsent() {
  const d = $('#sTtDisc').value, bc = d === 'bc' || d === 'both';
  const self = $('#sTtPrivacy').querySelector('option[value=SELF_ONLY]');
  if (self) { self.disabled = bc; if (bc && $('#sTtPrivacy').value === 'SELF_ONLY') $('#sTtPrivacy').value = ''; }
  $('#sTtConsent').innerHTML = bc
    ? `Al publicar, aceptás la <a href="${TT_BC}" target="_blank" rel="noopener">Política de contenido de marca</a> y la <a href="${TT_MUSIC}" target="_blank" rel="noopener">Confirmación de uso de música</a> de TikTok.`
    : `Al publicar, aceptás la <a href="${TT_MUSIC}" target="_blank" rel="noopener">Confirmación de uso de música</a> de TikTok.`;
}
document.querySelectorAll('input[name=sNet]').forEach(c => c.addEventListener('change', syncSchedTikTok));
$('#sTtDisc').addEventListener('change', syncSchedConsent);
$('#sCancel').addEventListener('click', () => $('#dlgSched').close());
$('#formSched').addEventListener('submit', async (e) => {
  e.preventDefault();
  const err = (m) => { $('#sErr').textContent = m; $('#sErr').hidden = false; };
  const nets = [...document.querySelectorAll('input[name=sNet]:checked')].map(c => c.value); if (!nets.length) return err('Elegí al menos una red.');
  if (!$('#sStart').value) return err('Poné la fecha de la primera publicación.');
  const start = new Date($('#sStart').value).getTime(), every = Math.max(0, Number($('#sEvery').value) || 0) * 864e5;
  const vids = libSel.filter(id => lib.find(x => x.id === id)?.kind === 'video');
  let igBase = {}; try { igBase = (await api('/api/settings')).igDefaults || {}; } catch {}
  let ttOpts = null;
  if (!$('#sTtBox').hidden) {
    if (!sTtCreator) return err('TikTok: no se pudo leer tu cuenta. Revisá la conexión en Cuentas.');
    if (!$('#sTtPrivacy').value) return err('TikTok: elegí quién puede ver estos videos.');
    const d = $('#sTtDisc').value;
    ttOpts = { privacy: $('#sTtPrivacy').value, allowComment: $('#sTtComment').checked, allowDuet: $('#sTtDuet').checked, allowStitch: $('#sTtStitch').checked, brandOrganic: d === 'yb' || d === 'both', brandContent: d === 'bc' || d === 'both' };
  }
  $('#sSubmit').disabled = true; let ok = 0;
  for (const [i, id] of vids.entries()) {
    const fd = new FormData();
    fd.append('libraryId', id); fd.append('caption', $('#sCaption').value); fd.append('networks', nets.join(','));
    fd.append('scheduledAt', new Date(start + i * every).toISOString());
    if (nets.includes('instagram')) fd.append('instagram', JSON.stringify({ ...igBase, trial: $('#sTrial').checked }));
    if ($('#sCover').value) fd.append('coverId', $('#sCover').value);
    if (ttOpts) fd.append('tiktok', JSON.stringify(ttOpts));
    try { await api('/api/posts', { method: 'POST', body: fd }); ok++; } catch (e2) { err(e2.message); }
  }
  $('#sSubmit').disabled = false;
  if (ok) { $('#dlgSched').close(); libSel.length = 0; flash(`${ok} publicaci${ok === 1 ? 'ón programada' : 'ones programadas'}.${ttOpts ? ' Cuando se publiquen, TikTok puede tardar unos minutos en procesar cada video.' : ''}`); await loadPosts(); loadLib(); }
});

// ---------- Nueva publicación ----------
const dlgNew = $('#dlgNew');
$('#btnNueva').onclick = () => openNewPost(null);
function openNewPost(libItem) {
  chosenLib = null; $('#fFile').required = true; setPreview(null); $('#fHint').textContent = ''; $('#fSubmit').disabled = false;
  $('#formNew').reset(); $('#fErr').hidden = true; $('#fProg').hidden = true; $('#dropText').textContent = 'Arrastrá el video acá o tocá para elegirlo';
  const d = new Date(Date.now() + 3600e3); d.setMinutes(0, 0, 0); $('#fDate').value = toLocalInput(d.toISOString());
  if (status) document.querySelectorAll('input[name=net]').forEach(c => (c.checked = status.accounts[c.value].connected || !Object.values(status.accounts).some(a => a.connected)));
  ttCreator = null; fileSec = null; $('#ttDisclose').checked = false; $('#ttYourBrand').checked = false; $('#ttBranded').checked = false;
  coverTouched = false; $('#igCoverVid').removeAttribute('src'); $('#igCover').disabled = true; $('#igCoverTxt').textContent = 'Elegí un video para ver los cuadros.';
  fillIg(null); api('/api/settings').then(st => fillIg(st.igDefaults)).catch(() => {});
  fillCoverSelect($('#fCover'));
  dlgNew.showModal(); syncTikTokBox();
  if (libItem) setLibChoice(libItem);
}
$('#fCancel').onclick = () => dlgNew.close();
$('#fNoDate').onchange = (e) => ($('#fDate').disabled = e.target.checked);
$('#fFile').onchange = (e) => {
  const f = e.target.files[0]; fileSec = null; if (!f) { setPreview(null); return validateForm(); }
  setPreview(f, f.type.startsWith('video/') ? 'video' : 'imagen');
  $('#dropText').textContent = `${f.name} · ${(f.size / 1048576).toFixed(1)} MB`;
  if (f.type.startsWith('video/')) {
    const v = document.createElement('video'); v.preload = 'metadata';
    v.onloadedmetadata = () => { fileSec = v.duration; $('#dropText').textContent += ` · ${Math.round(v.duration)} s`; URL.revokeObjectURL(v.src); validateForm(); };
    v.src = URL.createObjectURL(f);
  }
};
const drop = $('#drop');
drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('over'); });
drop.addEventListener('dragleave', () => drop.classList.remove('over'));
drop.addEventListener('drop', (e) => { e.preventDefault(); drop.classList.remove('over'); if (e.dataTransfer.files[0]) { $('#fFile').files = e.dataTransfer.files; $('#fFile').dispatchEvent(new Event('change')); } });
$('#formNew').addEventListener('submit', (e) => {
  e.preventDefault();
  const err = (m) => { $('#fErr').textContent = m; $('#fErr').hidden = false; };
  const file = $('#fFile').files[0]; if (!file && !chosenLib) return err('Elegí un video o imagen (o uno de la biblioteca).');
  const nets = [...document.querySelectorAll('input[name=net]:checked')].map(c => c.value); if (!nets.length) return err('Elegí al menos una red.');
  const noDate = $('#fNoDate').checked, dv = $('#fDate').value;
  if (!noDate && !dv) return err('Poné fecha y hora, o marcá "Dejar pendiente".');
  if (!noDate && new Date(dv) < new Date(Date.now() - 60e3)) return err('Esa fecha ya pasó. Si querés que salga ya, poné la hora actual.');
  let tt = null;
  if (ttActive()) {
    if (!ttCreator) return err('No pude leer tu cuenta de TikTok. Revisá la conexión en Cuentas.');
    if (!$('#ttPrivacy').value) return err('TikTok: elegí quién puede ver el video.');
    if (ttMaxSec && fileSec && fileSec > ttMaxSec) return err(`TikTok: el video dura ${Math.round(fileSec)} s y tu cuenta permite hasta ${ttMaxSec} s.`);
    const on = $('#ttDisclose').checked;
    if (on && !$('#ttYourBrand').checked && !$('#ttBranded').checked) return err('TikTok: indicá si el video promociona tu marca, a un tercero o a ambos.');
    tt = { privacy: $('#ttPrivacy').value, allowComment: $('#ttComment').checked, allowDuet: $('#ttDuet').checked, allowStitch: $('#ttStitch').checked, brandOrganic: on && $('#ttYourBrand').checked, brandContent: on && $('#ttBranded').checked };
  }
  const fd = new FormData();
  if (chosenLib) fd.append('libraryId', chosenLib.id); else fd.append('file', file);
  fd.append('caption', $('#fCaption').value); fd.append('networks', nets.join(','));
  if ($('#fCover').value) fd.append('coverId', $('#fCover').value);
  if (tt) fd.append('tiktok', JSON.stringify(tt));
  if (!$('#igBox').hidden) {
    const ig = igFromForm();
    if (ig.locationId && !/^\d+$/.test(ig.locationId)) return err('Instagram: la ubicación tiene que ser un número (ID de lugar de Facebook).');
    fd.append('instagram', JSON.stringify(ig));
    if ($('#igSaveDef').checked) api('/api/settings/instagram', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(ig) }).catch(e => flash(e.message, true));
  }
  fd.append('youtubeTitle', $('#fYt').value);
  if (!noDate) fd.append('scheduledAt', new Date(dv).toISOString());
  const xhr = new XMLHttpRequest(); xhr.open('POST', '/api/posts');
  $('#fProg').hidden = false; $('#fSubmit').disabled = true;
  xhr.upload.onprogress = (ev) => { if (ev.lengthComputable) $('#fProg').value = ev.loaded / ev.total * 100; };
  xhr.onload = async () => {
    $('#fSubmit').disabled = false;
    if (xhr.status >= 400) { let m = 'No se pudo guardar'; try { m = JSON.parse(xhr.responseText).error; } catch {} return err(m); }
    dlgNew.close(); flash((noDate ? 'Guardada como pendiente.' : `Programada para ${dateStr(new Date(dv).toISOString())}.`) + (tt ? ' Cuando se publique, TikTok puede tardar unos minutos en procesar el video y mostrarlo en tu perfil.' : '')); await loadPosts();
  };
  xhr.onerror = () => { $('#fSubmit').disabled = false; err('Se cortó la conexión con la app.'); };
  xhr.send(fd);
});

// ---------- Análisis ----------
async function loadAnalytics() {
  document.querySelectorAll('#anDays button').forEach(b => b.classList.toggle('on', +b.dataset.d === anDays));
  let a; try { a = await withSync(() => api(`/api/analytics?days=${anDays}`)); } catch (e) { return flash(e.message, true); }
  const nets = Object.keys(NETS);
  const active = nets.filter(n => a.porRed[n].publicaciones);
  const best = active.slice().sort((x, y) => a.porRed[y].alcancePromedio - a.porRed[x].alcancePromedio)[0];
  const totalReach = nets.reduce((s, n) => s + a.porRed[n].alcance, 0);
  $('#anVerdict').textContent = !active.length ? `Todavía no hay publicaciones en los últimos ${anDays} días. Cuando salgan, acá vas a ver qué red rinde más.`
    : !totalReach ? 'Hay publicaciones, pero todavía sin métricas. Tocá "Actualizar métricas".'
    : `${NETS[best].label} es la que mejor está funcionando: ${fmt(a.porRed[best].alcancePromedio)} de alcance promedio por publicación.`;
  $('#anCards').innerHTML = nets.map(n => {
    const r = a.porRed[n];
    return `<div class="ncard" style="border-top-color:${NETS[n].color}"><h3>${netBadge(n)} ${NETS[n].label}</h3><dl>
      <dt>Publicaciones</dt><dd>${r.publicaciones}</dd><dt>Alcance total</dt><dd>${fmt(r.alcance)}</dd><dt>Vistas</dt><dd>${fmt(r.vistas)}</dd>
      <dt>Interacciones</dt><dd>${fmt(r.interacciones)}</dd><dt>Alcance promedio</dt><dd>${fmt(r.alcancePromedio)}</dd><dt>Engagement</dt><dd>${r.engagement.toLocaleString('es-AR')} %</dd></dl></div>`;
  }).join('');
  const bars = (key, suffix = '') => {
    const max = Math.max(1, ...nets.map(n => a.porRed[n][key]));
    return nets.map(n => `<div class="bar"><span>${NETS[n].label}</span><div class="track"><div class="fill" style="width:${a.porRed[n][key] / max * 100}%;background:${NETS[n].color}"></div></div><span class="v">${key === 'engagement' ? a.porRed[n][key].toLocaleString('es-AR') : fmt(a.porRed[n][key])}${suffix}</span></div>`).join('');
  };
  $('#anBars').innerHTML = bars('alcancePromedio');
  $('#anEng').innerHTML = bars('engagement', ' %');
  $('#btnExcel').href = `/api/export.xlsx?days=${anDays}`;
  const hasData = a.serie.some(d => nets.some(n => d[n]));
  $('#anLine').innerHTML = hasData
    ? lineChart(a.serie.map(d => d.fecha.slice(8, 10) + '/' + d.fecha.slice(5, 7)), nets.map(n => ({ name: NETS[n].label, color: NETCOLOR[n], values: a.serie.map(d => d[n]) })))
    : '<p class="chart-empty">Todavía no hay alcance medido en este período. Tocá "Actualizar métricas" después de publicar.</p>';
  const anyH = a.horas.some(h => h.publicaciones);
  $('#anHours').innerHTML = anyH ? barChart(a.horas.map(h => ({ label: String(h.hora), value: h.promedio, extra: `${h.publicaciones} publicaciones`, showLabel: h.hora % 3 === 0 }))) : '<p class="chart-empty">Se completa cuando tengas publicaciones con métricas.</p>';
  const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
  $('#anWeek').innerHTML = anyH ? barChart([1, 2, 3, 4, 5, 6, 0].map(d => ({ label: DIAS[d], value: a.dias[d].promedio, extra: `${a.dias[d].publicaciones} publicaciones` }))) : '<p class="chart-empty">Se completa cuando tengas publicaciones con métricas.</p>';
  const bestH = a.horas.filter(h => h.publicaciones).sort((x, y) => y.promedio - x.promedio)[0];
  if (bestH && totalReach) $('#anVerdict').textContent += ` Tu mejor horario hasta ahora: alrededor de las ${bestH.hora}:00.`;
  const last = a.top.map(t => t.metricsAt).filter(Boolean).sort().pop();
  $('#anUpdated').textContent = last ? `Métricas al ${dateStr(last)}` : '';
  $('#anTop').innerHTML = `<thead><tr><th>Red</th><th>Publicación</th><th>Fecha</th><th class="num">Alcance</th><th class="num">Vistas</th><th class="num">Likes</th><th class="num">Coment.</th><th class="num">Compart.</th></tr></thead><tbody>${
    a.top.length ? a.top.map(t => `<tr data-id="${esc(t.id)}"><td>${netBadge(t.net)}</td><td><div class="cap">${esc(t.caption)}</div></td><td>${dateStr(t.publishedAt, { dateStyle: 'medium' })}</td><td class="num">${fmt(t.alcance)}</td><td class="num">${fmt(t.vistas)}</td><td class="num">${fmt(t.likes)}</td><td class="num">${fmt(t.comentarios)}</td><td class="num">${fmt(t.compartidos)}</td></tr>`).join('')
    : `<tr><td colspan="8" class="empty">Sin publicaciones en este período.</td></tr>`}</tbody>`;
}
document.querySelectorAll('#anDays button').forEach(b => b.onclick = () => { anDays = +b.dataset.d; loadAnalytics(); });
$('#btnMetrics').onclick = async (e) => {
  e.target.disabled = true; e.target.textContent = 'Actualizando…';
  try { const r = await api('/api/metrics/refresh', { method: 'POST' }); flash(`Métricas actualizadas (${r.ok} publicaciones${r.fail ? `, ${r.fail} con error` : ''}).`, !!r.fail && !r.ok); await loadPosts(); await loadAnalytics(); }
  catch (er) { flash(er.message, true); }
  e.target.disabled = false; e.target.textContent = 'Actualizar métricas';
};

// ---------- Cuentas ----------
const HELP = {
  instagram: 'Tu Instagram tiene que ser cuenta profesional (Creador o Empresa).',
  tiktok: 'Mientras TikTok no audite tu app de desarrollador, los videos salen como privados. Con TIKTOK_MODE=inbox te llegan a la bandeja para publicarlos con un toque.',
  youtube: 'Mientras Google no audite tu proyecto, YouTube puede dejar los videos como privados. Pedir la auditoría es gratis.',
};
async function loadStatus() {
  try { status = await api('/api/status'); } catch { return; }
  $('#btnLogout').hidden = !status.cloud; $('#btnOff').hidden = !!status.cloud;
  renderMigBanner();
}
async function renderAccounts() {
  await loadStatus(); if (!status) return;
  renderCloudPanel();
  $('#accounts').innerHTML = Object.keys(NETS).map(n => {
    const a = status.accounts[n];
    const head = `<header>${a.picture && /^https:\/\//.test(a.picture) ? `<img src="${esc(a.picture)}" alt="">` : `<span class="net net-${n}">${NETS[n].short}</span>`}<div><b>${NETS[n].label}</b><div class="small ${a.connected ? '' : 'muted'}">${a.connected ? `Conectada${a.username ? ' · ' + esc(a.username) : ''}` : 'No conectada'}</div></div></header>`;
    const exp = a.connected && n === 'instagram' ? `<div class="muted small">${a.expiresAt ? `El acceso vence el ${dateStr(new Date(a.expiresAt).toISOString(), { dateStyle: 'medium' })}.` : 'El acceso no vence.'}</div>` : '';
    if (a.connected) return `<div class="acc">${head}${exp}<p class="muted small">${HELP[n]}</p><div><button class="btn danger" data-disc="${n}">Desconectar</button></div></div>`;
    const igToken = n === 'instagram' ? `<label for="igTok">Pegá el token de acceso que te dio Meta</label><input id="igTok" placeholder="EAA… o IGAA…"><label for="igId">ID de la cuenta de Instagram <span class="muted">(solo si te lo pide)</span></label><div class="mini"><input id="igId" placeholder="1784…"><button class="btn" id="igTokBtn">Guardar</button></div>` : '';
    const oauth = a.configured
      ? `<a class="btn primary" href="/api/auth/${n}/start" style="text-align:center;text-decoration:none">Conectar ${NETS[n].label}</a>
         <details><summary>¿No volvió a la app después de autorizar?</summary>
           <span class="small muted">Copiá la dirección completa de la página a la que te llevó y pegala acá:</span>
           <div class="mini"><input id="paste-${n}" placeholder="https://…?code=…"><button class="btn" data-paste="${n}">Conectar</button></div>
           <span class="small muted">Dirección de redirección para registrar en ${NETS[n].label}: <code>${esc(a.redirectUri)}</code></span>
         </details>`
      : n === 'instagram' ? '' : `<p class="small">Faltan las claves de ${NETS[n].label} en el archivo <code>.env</code>. Los pasos están en <code>LEEME.md</code>.</p>`;
    return `<div class="acc">${head}<p class="muted small">${HELP[n]}</p>${igToken}${oauth}</div>`;
  }).join('');
  document.querySelectorAll('[data-disc]').forEach(b => b.onclick = async () => { await api(`/api/auth/${b.dataset.disc}`, { method: 'DELETE' }); flash('Desconectada'); renderAccounts(); });
  document.querySelectorAll('[data-paste]').forEach(b => b.onclick = async () => {
    try { await api(`/api/auth/${b.dataset.paste}/paste`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ value: $('#paste-' + b.dataset.paste).value }) }); flash('Cuenta conectada'); renderAccounts(); }
    catch (e) { flash(e.message, true); }
  });
  $('#igTokBtn')?.addEventListener('click', async () => {
    try { await api('/api/auth/instagram/token', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: $('#igTok').value, igUserId: $('#igId').value }) }); flash('Instagram conectado'); renderAccounts(); }
    catch (e) { flash(e.message, true); }
  });
}

// ---------- Nube: mudanza y conexión con Claude ----------
function renderMigBanner() {
  const b = $('#migBanner');
  if (!status?.migratedTo) { b.hidden = true; return; }
  b.hidden = false;
  b.innerHTML = `<b>Este Publicador se mudó a la nube.</b> Acá ya no se publica nada. <a href="${esc(status.migratedTo)}" target="_blank" rel="noopener">Abrir el de la nube ↗</a><button class="btn ghost" id="migUndo">Volver a publicar desde esta compu</button>`;
  $('#migUndo').onclick = () => {
    b.querySelector('#migUndo').outerHTML = `<span class="confirm">Si la nube sigue funcionando, todo saldría dos veces. ¿Seguro? <button class="btn danger" id="migUndoYes">Sí</button></span>`;
    $('#migUndoYes').onclick = async () => { await api('/api/migrate/undo', { method: 'POST' }); await loadStatus(); renderMigBanner(); flash('Esta compu vuelve a publicar.'); };
  };
}
async function renderCloudPanel() {
  const box = $('#cloudPanel');
  if (status.cloud) {
    const info = await api('/api/cloud-info').catch(() => null); if (!info) return;
    const urlClaude = (info.red && info.red[0]) || info.url;
    const cfg = JSON.stringify({ command: 'node', args: ['D:\\app\\publicador\\mcp-server.js'], env: { PUBLICADOR_URL: urlClaude, PUBLICADOR_CLAVE: info.clave } }, null, 2);
    const dirs = [info.red?.length ? `<b>En tu red de casa:</b> ${info.red.map(esc).join(' · ')}` : '', info.publica ? `<b>Desde internet:</b> <a href="${esc(info.publica)}" target="_blank" rel="noopener">${esc(info.publica)}</a> <span class="muted">(si el celular se reinicia, esta dirección cambia)</span>` : ''].filter(Boolean).join('<br>');
    box.innerHTML = `${dirs ? `<h3>Direcciones de este Publicador</h3><p class="small">${dirs}</p>` : ''}<h3>Conectar Claude con este Publicador</h3>
      <p class="small">En tu compu, en el archivo de configuración de Claude Desktop, la entrada <code>"publicador"</code> tiene que quedar así (cambiá la ruta si tu carpeta está en otro lado):</p>
      <div class="codebox" id="cfgBox"></div>
      <div><button class="btn" id="cfgCopy">Copiar</button></div>
      <p class="small muted">La clave es como una contraseña: no la compartas.</p>`;
    $('#cfgBox').textContent = '"publicador": ' + cfg;
    $('#cfgCopy').onclick = async (e) => { try { await navigator.clipboard.writeText('"publicador": ' + cfg); e.target.textContent = 'Copiado ✓'; } catch { flash('Seleccioná el texto y copialo con Ctrl+C.', true); } };
    return;
  }
  box.innerHTML = `<h3>Mudar a la nube</h3>
    <p class="small">Copia todo (videos, biblioteca, publicaciones programadas, cuentas conectadas y claves) a tu Publicador en la nube. Desde que empieza, <b>esta compu deja de publicar</b> para que nada salga dos veces.</p>
    <div class="row"><input id="migUrl" placeholder="https://…sslip.io" aria-label="Dirección de la nube"><input id="migPw" type="password" placeholder="Contraseña de la nube" aria-label="Contraseña de la nube"></div>
    <div class="row"><button class="btn primary" id="migGo">Mudar ahora</button><span id="migMsg" class="small"></span></div>
    <progress id="migProg" max="100" value="0" hidden></progress>`;
  $('#migGo').onclick = async () => {
    try {
      await api('/api/migrate/push', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url: $('#migUrl').value, password: $('#migPw').value }) });
      $('#migGo').disabled = true; pollMigration();
    } catch (e) { $('#migMsg').textContent = e.message; }
  };
  const st = await api('/api/migrate/status').catch(() => ({}));
  if (st.running) { $('#migGo').disabled = true; pollMigration(); }
}
async function pollMigration() {
  const st = await api('/api/migrate/status').catch(() => null); if (!st) return;
  const p = $('#migProg'); p.hidden = false; p.value = st.total ? st.bytes / st.total * 100 : 0;
  $('#migMsg').textContent = st.error ? `Se cortó: ${st.error}. Tocá "Mudar ahora" para seguir (no repite lo que ya subió).`
    : st.finished ? '¡Listo! Todo quedó en la nube. Ya podés apagar esta compu.'
    : `Subiendo videos: ${st.done} de ${st.files} (${(st.bytes / 1073741824).toFixed(2).replace('.', ',')} de ${(st.total / 1073741824).toFixed(2).replace('.', ',')} GB)…`;
  if (st.error) $('#migGo').disabled = false;
  if (st.finished) { await loadStatus(); renderMigBanner(); }
  if (st.running) setTimeout(pollMigration, 1500);
}
$('#btnSync').addEventListener('click', () => { loadPosts(true); if (location.hash === '#biblioteca') loadLib(true); if (location.hash === '#analiticas') loadAnalytics(); });
$('#btnLogout').addEventListener('click', async () => { await api('/api/logout', { method: 'POST' }); location.href = '/login'; });

// ---------- Inicio ----------
(function init() {
  const q = new URLSearchParams(location.search);
  if (q.get('conectado')) flash(`${NETS[q.get('conectado')]?.label || 'Cuenta'} conectada.`);
  if (q.get('error')) flash(q.get('error'), true);
  if (q.toString()) history.replaceState(null, '', '/' + location.hash);
  route(); loadStatus(); loadPosts();
  setInterval(() => { if (!document.hidden && !$('#dlgPost').open) loadPosts(false); }, 15000);
})();
