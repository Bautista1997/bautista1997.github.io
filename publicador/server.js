import express from 'express';
import multer from 'multer';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config, ROOT, redirectUri, apiToken, sessionToken, tokenFromPassword, sessionFromPassword, signFile, isPublicHttps, publicBase } from './lib/config.js';
import { db, NETWORKS, postStatus } from './lib/db.js';
import { instagram } from './lib/instagram.js';
import { youtube } from './lib/youtube.js';
import { tiktok } from './lib/tiktok.js';
import os from 'node:os';
import { buildXlsx } from './lib/xlsx.js';
import { makeThumb, probe } from './lib/video.js';

const nets = { instagram, tiktok, youtube };
const app = express();
app.set('trust proxy', 1);
app.use(express.json({ limit: '50mb' }));

// ---------------- Acceso con contraseña (solo en la nube) ----------------
const cookies = (req) => Object.fromEntries((req.headers.cookie || '').split(';').map(c => c.trim().split('=')).filter(x => x[0]).map(([k, ...v]) => [k, decodeURIComponent(v.join('='))]));
const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
const authed = (req) => !config.cloud || safeEq(cookies(req).pub_s, sessionToken) || safeEq((req.headers.authorization || '').replace(/^Bearer\s+/i, ''), apiToken);
const loginTries = new Map();
app.get('/login', (_req, res) => res.sendFile(path.join(ROOT, 'public', 'login.html')));
app.post('/api/login', (req, res) => {
  const ip = req.ip, now = Date.now(), t = (loginTries.get(ip) || []).filter(x => now - x < 10 * 60e3);
  if (t.length >= 8) return res.status(429).json({ error: 'Demasiados intentos. Esperá 10 minutos.' });
  if (!config.cloud || !safeEq(sessionFromPassword(String(req.body?.password || '')), sessionToken)) { t.push(now); loginTries.set(ip, t); return res.status(401).json({ error: 'Contraseña incorrecta' }); }
  loginTries.delete(ip);
  res.setHeader('Set-Cookie', `pub_s=${sessionToken}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${90 * 86400}${req.secure ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/logout', (_req, res) => { res.setHeader('Set-Cookie', 'pub_s=; Path=/; Max-Age=0'); res.json({ ok: true }); });
// Enlaces firmados: Instagram descarga fotos y portadas desde acá
app.get('/pub/:file', (req, res) => {
  const f = path.basename(req.params.file);
  if (!safeEq(String(req.query.k || ''), signFile(f))) return res.status(403).end();
  res.sendFile(path.join(config.mediaDir, f), (e) => e && res.status(404).end());
});
app.use((req, res, next) => {
  if (authed(req) || /^\/(logo\.(svg|png)|favicon\.ico)$/.test(req.path)) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'Tenés que iniciar sesión' });
  res.redirect('/login');
});

app.use(express.static(path.join(ROOT, 'public')));
app.use('/media', express.static(config.mediaDir));

// Miniaturas livianas (evitan cargar cientos de videos en pantalla)
const THUMBS = path.join(config.dataDir, 'thumbs');
fs.mkdirSync(THUMBS, { recursive: true });
app.get('/thumb/:file', async (req, res) => {
  const f = path.basename(req.params.file), src = path.join(config.mediaDir, f);
  if (!/^[\w.-]+$/.test(f) || !fs.existsSync(src)) return res.status(404).end();
  const out = path.join(THUMBS, f + '.jpg');
  try {
    if (!fs.existsSync(out)) {
      const isImage = /\.(jpe?g|png)$/i.test(f);
      await makeThumb(src, out, isImage);
      // De paso, guardar duración y tamaño del video en la biblioteca
      if (!isImage) {
        const it = db.library().find(x => x.file === f);
        if (it && !it.meta) { try { const i = await probe(src); db.updateLib(it.id, { meta: { dur: Math.round(i.duration), w: i.video?.width, h: i.video?.height } }); } catch {} }
      }
    }
    res.set('Cache-Control', 'public, max-age=604800').sendFile(out);
  } catch { res.redirect(`/media/${encodeURIComponent(f)}`); }
});

const upload = multer({
  storage: multer.diskStorage({
    destination: config.mediaDir,
    filename: (_r, f, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${path.extname(f.originalname).toLowerCase() || '.mp4'}`),
  }),
  limits: { fileSize: 4 * 1024 ** 3 },
});

const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const view = (p) => ({ ...p, status: postStatus(p) });
const bad = (res, msg, code = 400) => res.status(code).json({ error: msg });

// ---------------- Cuentas ----------------
app.get('/api/status', (_req, res) => {
  const accounts = Object.fromEntries(NETWORKS.map(n => {
    const a = db.account(n);
    return [n, { configured: nets[n].configured(), connected: !!a, username: a?.username || null, picture: a?.picture || null, expiresAt: a?.expiresAt || null, redirectUri: redirectUri(n) }];
  }));
  res.json({ accounts, tiktokMode: config.tt.mode, baseUrl: config.baseUrl, cloud: config.cloud, migratedTo: db.settings().migratedTo || null });
});

const pendingStates = new Map();
const lastVerifier = {};
app.get('/api/auth/:net/start', (req, res) => {
  const n = nets[req.params.net]; if (!n) return bad(res, 'Red desconocida');
  if (!n.configured()) return bad(res, 'Faltan las claves de esta red en el archivo .env');
  const state = crypto.randomBytes(8).toString('hex');
  const verifier = n.newVerifier ? n.newVerifier() : null;
  pendingStates.set(state, { net: req.params.net, verifier });
  lastVerifier[req.params.net] = verifier;
  res.redirect(n.authUrl(state, verifier));
});

app.get('/api/auth/:net/callback', async (req, res) => {
  const net = req.params.net;
  try {
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    const st = pendingStates.get(String(req.query.state));
    if (!st) throw new Error('El enlace de conexión venció. Volvé a tocar Conectar.');
    pendingStates.delete(String(req.query.state));
    await nets[net].exchangeCode(String(req.query.code), st.verifier);
    res.redirect(`/?conectado=${net}#cuentas`);
  } catch (e) {
    res.redirect(`/?error=${encodeURIComponent(`${net}: ${e.message}`)}#cuentas`);
  }
});

// Plan B: pegar la URL completa a la que te mandó la red después de autorizar
app.post('/api/auth/:net/paste', async (req, res) => {
  const net = req.params.net; if (!nets[net]) return bad(res, 'Red desconocida');
  try {
    let code = String(req.body.value || '').trim(), verifier = lastVerifier[net];
    if (code.startsWith('http')) {
      const u = new URL(code);
      code = u.searchParams.get('code') || '';
      const st = pendingStates.get(u.searchParams.get('state') || '');
      if (st) verifier = st.verifier;
    }
    if (!code) return bad(res, 'No encontré el código en lo que pegaste');
    res.json({ ok: true, account: await nets[net].exchangeCode(code, verifier) });
  } catch (e) { bad(res, e.message); }
});

app.post('/api/auth/instagram/token', async (req, res) => {
  try { res.json({ ok: true, account: await instagram.saveToken(String(req.body.token || '').trim(), undefined, req.body.igUserId) }); }
  catch (e) { bad(res, `Ese token no funcionó: ${e.message}`); }
});

app.delete('/api/auth/:net', (req, res) => { db.setAccount(req.params.net, null); res.json({ ok: true }); });

// TikTok (publicación directa): la persona elige la privacidad e interacciones en cada publicación, sin valores por defecto
const TT_PRIV = ['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY'];
const TT_OPTIONS_MSG = 'Para publicar en TikTok tenés que elegir quién puede ver el video (privacidad) y si se permiten comentarios, dúos y stitch.';
const needsTtOptions = (nets) => nets.includes('tiktok') && config.tt.mode === 'direct';
function cleanTt(o) {
  const t = { privacy: String(o.privacy || ''), allowComment: !!o.allowComment, allowDuet: !!o.allowDuet, allowStitch: !!o.allowStitch, brandOrganic: !!o.brandOrganic, brandContent: !!o.brandContent };
  if (!TT_PRIV.includes(t.privacy)) throw new Error(TT_OPTIONS_MSG);
  if (t.brandContent && t.privacy === 'SELF_ONLY') throw new Error('El contenido de marca no puede publicarse como "Solo yo".');
  return t;
}

function cleanIg(o) {
  const loc = String(o.locationId || '').trim();
  if (loc && !/^\d+$/.test(loc)) throw Object.assign(new Error('La ubicación tiene que ser el número de ID de un lugar de Facebook.'), { user: true });
  return { trial: !!o.trial, graduation: o.graduation === 'SS_PERFORMANCE' ? 'SS_PERFORMANCE' : 'MANUAL', shareToFeed: o.shareToFeed !== false,
    coverSec: o.coverSec === null || o.coverSec === undefined || o.coverSec === '' ? null : Math.max(0, Number(o.coverSec) || 0), locationId: loc || null };
}

// Preferencias (por ejemplo, opciones predeterminadas de Instagram)
app.get('/api/settings', (_req, res) => res.json(db.settings()));
app.put('/api/settings/instagram', (req, res) => {
  try { const d = cleanIg(req.body || {}); delete d.coverSec; res.json(db.setSettings({ igDefaults: d })); }
  catch (e) { bad(res, e.message); }
});

app.get('/api/tiktok/creator-info', async (_req, res) => {
  try { res.json(await tiktok.creatorInfo()); } catch (e) { bad(res, e.message); }
});

// ---------------- Publicaciones ----------------
app.get('/api/posts', (_req, res) => {
  res.json(db.posts().map(view).sort((a, b) => (a.scheduledAt || '9') < (b.scheduledAt || '9') ? -1 : 1));
});

function parseNetworks(v) {
  const list = (Array.isArray(v) ? v : String(v || '').split(',')).map(s => s.trim().toLowerCase()).filter(Boolean);
  const bad = list.filter(n => !NETWORKS.includes(n));
  if (bad.length) throw new Error(`Red desconocida: ${bad.join(', ')}`);
  if (!list.length) throw new Error('Elegí al menos una red');
  return [...new Set(list)];
}
function parseDate(v) {
  if (!v) return null;
  const d = new Date(v); if (isNaN(d)) throw new Error('Fecha inválida');
  return d.toISOString();
}

// Convierte links para compartir (Google Drive, Dropbox) en links de descarga directa
function directUrl(url) {
  const u = new URL(url);
  if (/(^|\.)drive\.google\.com$/.test(u.hostname)) {
    const id = u.pathname.match(/\/file\/d\/([^/]+)/)?.[1] || u.searchParams.get('id');
    if (id) return `https://drive.usercontent.google.com/download?id=${id}&export=download&confirm=t`;
  }
  if (/(^|\.)dropbox\.com$/.test(u.hostname)) { u.searchParams.set('dl', '1'); return u.toString(); }
  if (/(^|\.)(instagram|tiktok|youtube|facebook)\.com$|youtu\.be$/.test(u.hostname))
    throw new Error('Ese es un link de una red social: no se puede descargar el video desde ahí. Pasame el archivo, o un link de Google Drive o Dropbox.');
  return url;
}

async function downloadToMedia(url) {
  const r = await fetch(directUrl(url), { redirect: 'follow' });
  if (!r.ok) throw new Error(`No pude descargar el archivo (${r.status}). Si es de Google Drive, compartilo como "Cualquier persona con el enlace".`);
  const type = (r.headers.get('content-type') || '').split(';')[0].trim();
  const cd = r.headers.get('content-disposition') || '';
  const cdName = decodeURIComponent(cd.match(/filename\*=UTF-8''([^;]+)/i)?.[1] || cd.match(/filename="?([^";]+)"?/i)?.[1] || '');
  let ext = Object.entries(MIME).find(([, m]) => m === type)?.[0] || path.extname(cdName).toLowerCase() || path.extname(new URL(url).pathname).toLowerCase();
  if (!MIME[ext]) {
    if (type.startsWith('text/html')) throw new Error('El link abre una página web, no el video. Si es de Google Drive, compartilo como "Cualquier persona con el enlace".');
    if (!type.startsWith('video/') && !type.startsWith('image/') && type !== 'application/octet-stream') throw new Error(`El link no es un video ni una imagen (${type || 'tipo desconocido'}).`);
    ext = type.startsWith('image/') ? '.jpg' : '.mp4';
  }
  const file = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
  const buf = Buffer.from(await r.arrayBuffer());
  if (buf.length < 1000) throw new Error('El archivo descargado está vacío o el link no es público.');
  fs.writeFileSync(path.join(config.mediaDir, file), buf);
  return { file, originalName: cdName || path.basename(new URL(url).pathname) || file, mime: MIME[ext], size: buf.length };
}

app.post('/api/posts', upload.single('file'), async (req, res) => {
  try {
    const b = req.body;
    let media;
    let libraryId = null, coverImage = null;
    if (req.file) media = { file: req.file.filename, originalName: req.file.originalname, mime: MIME[path.extname(req.file.filename)] || req.file.mimetype, size: req.file.size };
    else if (b.libraryId) {
      const it = db.libItem(String(b.libraryId)); if (!it) return bad(res, 'Ese archivo ya no está en la biblioteca');
      media = { file: it.file, originalName: it.name, mime: it.mime, size: it.size }; libraryId = it.id;
    }
    else if (b.mediaUrl) media = await downloadToMedia(b.mediaUrl);
    else return bad(res, 'Falta el video o la imagen');
    if (b.coverId) {
      const c = db.libItem(String(b.coverId));
      if (!c || c.kind !== 'imagen') return bad(res, 'La portada tiene que ser una imagen de la biblioteca');
      coverImage = { file: c.file, mime: c.mime, libraryId: c.id };
    }
    let tiktokOpts = null;
    if (b.tiktok) {
      try { tiktokOpts = cleanTt(typeof b.tiktok === 'string' ? JSON.parse(b.tiktok) : b.tiktok); }
      catch (e) { return bad(res, e.message || 'Opciones de TikTok inválidas'); }
    }
    if (needsTtOptions(parseNetworks(b.networks)) && !tiktokOpts) return bad(res, TT_OPTIONS_MSG);
    // Opciones de Instagram: las del formulario, o las predeterminadas guardadas
    let igOpts = null;
    const nets = parseNetworks(b.networks);
    if (nets.includes('instagram')) {
      let o = db.settings().igDefaults || null;
      if (b.instagram) { try { o = JSON.parse(b.instagram); } catch { return bad(res, 'Opciones de Instagram inválidas'); } }
      if (o) igOpts = cleanIg(o);
      if (b.coverSec !== undefined && b.coverSec !== '') igOpts = { ...(igOpts || {}), coverSec: Number(b.coverSec) };
      if (b.igTrial !== undefined && b.igTrial !== '') igOpts = { ...(igOpts || {}), trial: b.igTrial === 'true' || b.igTrial === true };
    }
    const post = db.createPost({ libraryId, coverImage, instagram: igOpts, tiktok: tiktokOpts, caption: b.caption, youtubeTitle: b.youtubeTitle, networks: parseNetworks(b.networks), scheduledAt: parseDate(b.scheduledAt), media, source: b.source });
    if (post.scheduledAt && new Date(post.scheduledAt) <= new Date()) runPost(post);
    res.json(view(post));
  } catch (e) { if (req.file) fs.rm(req.file.path, { force: true }, () => {}); bad(res, e.message); }
});

app.patch('/api/posts/:id', (req, res) => {
  const p = db.post(req.params.id); if (!p) return bad(res, 'No existe', 404);
  if (Object.values(p.targets).some(t => t.status === 'publicando')) return bad(res, 'Se está publicando ahora mismo');
  try {
    const patch = {};
    if ('caption' in req.body) patch.caption = String(req.body.caption);
    if ('youtubeTitle' in req.body) patch.youtubeTitle = String(req.body.youtubeTitle);
    if ('scheduledAt' in req.body) patch.scheduledAt = parseDate(req.body.scheduledAt);
    if ('instagram' in req.body) patch.instagram = req.body.instagram ? cleanIg(req.body.instagram) : null;
    if ('coverId' in req.body) {
      if (!req.body.coverId) patch.coverImage = null;
      else { const c = db.libItem(String(req.body.coverId)); if (!c || c.kind !== 'imagen') return bad(res, 'La portada tiene que ser una imagen de la biblioteca'); patch.coverImage = { file: c.file, mime: c.mime, libraryId: c.id }; }
    }
    if ('tiktok' in req.body) patch.tiktok = req.body.tiktok ? cleanTt(req.body.tiktok) : null;
    if ('networks' in req.body) {
      const list = parseNetworks(req.body.networks);
      if (needsTtOptions(list) && !p.targets.tiktok && !(patch.tiktok || p.tiktok)) return bad(res, TT_OPTIONS_MSG);
      patch.targets = Object.fromEntries(list.map(n => [n, p.targets[n] || { status: 'esperando' }]));
    }
    const up = db.updatePost(p.id, patch);
    if (up.scheduledAt && new Date(up.scheduledAt) <= new Date()) runPost(up);
    res.json(view(up));
  } catch (e) { bad(res, e.message); }
});

app.post('/api/posts/:id/publish-now', (req, res) => {
  const p = db.post(req.params.id); if (!p) return bad(res, 'No existe', 404);
  for (const [n, t] of Object.entries(p.targets)) if (t.status === 'error') db.updateTarget(p.id, n, { status: 'esperando', error: null });
  db.updatePost(p.id, { scheduledAt: p.scheduledAt && new Date(p.scheduledAt) < new Date() ? p.scheduledAt : new Date().toISOString() });
  runPost(db.post(p.id));
  res.json(view(db.post(p.id)));
});

// ---------------- Biblioteca ----------------
const MEDIA_RE = /\.(mp4|mov|m4v|webm|jpe?g|png)$/i;
const INBOX = path.join(ROOT, 'biblioteca-entrada');
fs.mkdirSync(INBOX, { recursive: true });

// Copia un archivo de esta computadora a la biblioteca, sin tocar su calidad
async function importLocalFile(src, source, move = false, folderId = null) {
  const ext = path.extname(src).toLowerCase();
  if (!MIME[ext]) throw new Error(`Formato no admitido: ${path.basename(src)} (solo MP4, MOV, M4V, WEBM, JPG, PNG)`);
  const file = `${Date.now()}-${crypto.randomBytes(3).toString('hex')}${ext}`;
  const dest = path.join(config.mediaDir, file);
  if (move) { try { fs.renameSync(src, dest); } catch { await fs.promises.copyFile(src, dest); fs.rmSync(src, { force: true }); } }
  else await fs.promises.copyFile(src, dest);
  return db.addLib({ file, originalName: path.basename(src), mime: MIME[ext], size: fs.statSync(dest).size }, source, folderId);
}

// Carpeta por ID o por nombre (la crea si no existe)
function resolveFolder(b) {
  if (b.folderId) { if (!db.folder(String(b.folderId))) throw new Error('Esa carpeta no existe'); return String(b.folderId); }
  if (b.folderName && String(b.folderName).trim()) return db.addFolder(b.folderName).id;
  return null;
}

const libView = (it) => ({ ...it, folderName: it.folderId ? db.folder(it.folderId)?.name || null : null, url: `/media/${it.file}`, usos: db.posts().filter(p => p.media?.file === it.file || p.coverImage?.file === it.file).length });
app.get('/api/library', (_req, res) => res.json({ items: db.library().map(libView), carpeta: INBOX, folders: db.folders().map(f => ({ ...f, count: db.library().filter(i => i.folderId === f.id).length })) }));

app.post('/api/library', upload.array('files', 200), (req, res) => {
  let folderId = null; try { folderId = resolveFolder(req.body || {}); } catch (e) { return bad(res, e.message); }
  const items = (req.files || []).map(f => db.addLib({ file: f.filename, originalName: f.originalname, mime: MIME[path.extname(f.filename)] || f.mimetype, size: f.size }, req.body.source || 'app', folderId));
  res.json({ items: items.map(libView) });
});

// Carpetas
app.get('/api/folders', (_req, res) => res.json(db.folders()));
app.post('/api/folders', (req, res) => { try { res.json(db.addFolder(req.body?.name)); } catch (e) { bad(res, e.message); } });
app.patch('/api/folders/:id', (req, res) => { try { const f = db.renameFolder(req.params.id, req.body?.name); f ? res.json(f) : bad(res, 'No existe', 404); } catch (e) { bad(res, e.message); } });
app.delete('/api/folders/:id', (req, res) => db.deleteFolder(req.params.id) ? res.json({ ok: true }) : bad(res, 'No existe', 404));
app.post('/api/library/move', (req, res) => {
  try { const folderId = resolveFolder(req.body || {}); res.json({ moved: db.moveToFolder((req.body?.ids || []).map(String), folderId) }); }
  catch (e) { bad(res, e.message); }
});

// Importar desde una ruta local (archivo o carpeta) o desde un link
app.post('/api/library/import', async (req, res) => {
  const { path: p, url, source = 'claude' } = req.body || {};
  const done = [], errores = [];
  try {
    const folderId = resolveFolder(req.body || {});
    if (url) done.push(db.addLib(await downloadToMedia(url), source, folderId));
    else if (p) {
      if (!fs.existsSync(p)) return bad(res, `No existe: ${p}`);
      const st = fs.statSync(p);
      const files = st.isDirectory() ? fs.readdirSync(p).filter(f => MEDIA_RE.test(f)).sort((a, b) => a.localeCompare(b, 'es', { numeric: true })).map(f => path.join(p, f)) : [p];
      for (const f of files) { try { done.push(await importLocalFile(f, source, false, folderId)); } catch (e) { errores.push({ archivo: f, error: e.message }); } }
    } else return bad(res, 'Pasame una ruta (archivo o carpeta) o un link');
    res.json({ items: done.map(libView), errores });
  } catch (e) { bad(res, e.message); }
});

app.patch('/api/library/:id', (req, res) => {
  const it = db.libItem(req.params.id); if (!it) return bad(res, 'No existe', 404);
  const patch = {};
  if ('name' in req.body) patch.name = String(req.body.name).slice(0, 200);
  if ('notes' in req.body) patch.notes = String(req.body.notes).slice(0, 2000);
  if ('folderId' in req.body || 'folderName' in req.body) { try { patch.folderId = resolveFolder(req.body); } catch (e) { return bad(res, e.message); } }
  res.json(libView(db.updateLib(it.id, patch)));
});

app.delete('/api/library/:id', (req, res) => {
  const it = db.libItem(req.params.id); if (!it) return bad(res, 'No existe', 404);
  db.deleteLib(it.id); res.json({ ok: true });
});

// Carpeta de entrada: lo que se guarde ahí se importa solo (cuando el archivo terminó de copiarse)
const inboxSeen = new Map();
async function scanInbox() {
  // Archivos sueltos van "sin carpeta"; los de una subcarpeta van a la carpeta con ese nombre
  const entries = [];
  let top = []; try { top = fs.readdirSync(INBOX, { withFileTypes: true }); } catch { return; }
  for (const d of top) {
    if (d.isFile() && MEDIA_RE.test(d.name)) entries.push({ full: path.join(INBOX, d.name), folder: null });
    else if (d.isDirectory()) {
      let inner = []; try { inner = fs.readdirSync(path.join(INBOX, d.name)); } catch { continue; }
      for (const f of inner) if (MEDIA_RE.test(f)) entries.push({ full: path.join(INBOX, d.name, f), folder: d.name });
    }
  }
  for (const { full, folder } of entries) {
    let size; try { size = fs.statSync(full).size; } catch { continue; }
    if (inboxSeen.get(full) !== size || size === 0) { inboxSeen.set(full, size); continue; } // todavía se está copiando
    inboxSeen.delete(full);
    try {
      const folderId = folder ? db.addFolder(folder).id : null;
      await importLocalFile(full, 'carpeta', true, folderId);
      console.log(`Biblioteca: importado ${path.basename(full)}${folder ? ` en "${folder}"` : ''}`);
    } catch (e) { console.error(`Biblioteca: no pude importar ${full}: ${e.message}`); }
  }
}

// Edición en grupo
app.post('/api/posts/bulk', (req, res) => {
  const { ids = [], action, value } = req.body || {};
  let changed = 0, skipped = 0;
  for (const id of ids) {
    const p = db.post(id); if (!p) continue;
    const st = postStatus(p);
    const locked = st === 'publicando' || st === 'publicada' || st === 'manual';
    try {
      if (action === 'delete') { if (st === 'publicando') { skipped++; continue; } db.deletePost(id); changed++; continue; }
      if (locked) { skipped++; continue; }
      if (action === 'shiftDays') {
        if (!p.scheduledAt) { skipped++; continue; }
        db.updatePost(id, { scheduledAt: new Date(new Date(p.scheduledAt).getTime() + Number(value) * 864e5).toISOString() });
      } else if (action === 'setTime') {
        const [h, m] = String(value).split(':').map(Number); if (isNaN(h)) throw new Error('Hora inválida');
        const d = p.scheduledAt ? new Date(p.scheduledAt) : new Date(Date.now() + 864e5); d.setHours(h, m || 0, 0, 0);
        db.updatePost(id, { scheduledAt: d.toISOString() });
      } else if (action === 'clearDate') {
        db.updatePost(id, { scheduledAt: null });
      } else if (action === 'addNet' || action === 'removeNet') {
        if (!NETWORKS.includes(value)) throw new Error('Red desconocida');
        const targets = { ...p.targets };
        if (action === 'addNet' && value === 'tiktok' && needsTtOptions(['tiktok']) && !p.tiktok) { skipped++; continue; }
        if (action === 'addNet') targets[value] ||= { status: 'esperando' };
        else { if (Object.keys(targets).length === 1) { skipped++; continue; } delete targets[value]; }
        db.updatePost(id, { targets });
      } else if (action === 'publishNow') {
        for (const [n, t] of Object.entries(p.targets)) if (t.status === 'error') db.updateTarget(id, n, { status: 'esperando', error: null });
        db.updatePost(id, { scheduledAt: new Date().toISOString() }); runPost(db.post(id));
      } else throw new Error('Acción desconocida');
      changed++;
    } catch (e) { return bad(res, e.message); }
  }
  res.json({ changed, skipped });
});

app.post('/api/posts/:id/duplicate', (req, res) => {
  const p = db.post(req.params.id); if (!p) return bad(res, 'No existe', 404);
  const copy = db.createPost({ libraryId: p.libraryId, coverImage: p.coverImage, instagram: p.instagram, caption: p.caption, youtubeTitle: p.youtubeTitle, networks: Object.keys(p.targets), scheduledAt: null, media: { ...p.media }, source: 'app', tiktok: p.tiktok });
  res.json(view(copy));
});

// TikTok subido a mano: guardar el link para marcarlo publicado y leer sus métricas
app.post('/api/posts/:id/manual-done', (req, res) => {
  const p = db.post(req.params.id); if (!p) return bad(res, 'No existe', 404);
  const net = String(req.body.network || 'tiktok');
  if (!p.targets[net]) return bad(res, 'Esa red no está en la publicación');
  const url = String(req.body.url || '').trim();
  if (url && !/^https:\/\//.test(url)) return bad(res, 'Pegá el link completo del video (empieza con https://)');
  const vid = url.match(/\/video\/(\d+)/)?.[1] || null;
  db.updateTarget(p.id, net, { status: 'publicada', publishedAt: new Date().toISOString(), url: url || undefined, videoId: vid, remoteId: vid || 'manual', error: null, note: url ? 'Subido a mano.' : 'Subido a mano (sin link: no se pueden leer sus estadísticas).' });
  res.json(view(db.post(p.id)));
});

app.delete('/api/posts/:id', (req, res) => {
  const p = db.post(req.params.id); if (!p) return bad(res, 'No existe', 404);
  if (Object.values(p.targets).some(t => t.status === 'publicando')) return bad(res, 'Se está publicando ahora mismo');
  db.deletePost(p.id); res.json({ ok: true });
});

// ---------------- Publicador automático ----------------
const running = new Set();
async function runPost(p) {
  if (migrated()) return;
  for (const [net, t] of Object.entries(p.targets)) {
    if (t.status !== 'esperando') continue;
    // Modo manual de TikTok: la app prepara todo y vos lo subís desde TikTok
    if (net === 'tiktok' && config.tt.mode === 'manual') {
      db.updateTarget(p.id, net, { status: 'manual', error: null, note: 'Listo para subir a TikTok: descargá el video, copiá el texto y subilo. Después pegá el link acá.' });
      continue;
    }
    const key = `${p.id}:${net}`; if (running.has(key)) continue;
    running.add(key);
    db.updateTarget(p.id, net, { status: 'publicando', startedAt: new Date().toISOString() });
    (async () => {
      try {
        if (!db.account(net)) throw new Error(`${({ instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' })[net]} no está conectado. Conectalo en Cuentas y tocá Reintentar.`);
        const r = await nets[net].publish(db.post(p.id), path.join(config.mediaDir, p.media.file));
        db.updateTarget(p.id, net, { status: 'publicada', publishedAt: new Date().toISOString(), error: null, ...r });
        console.log(`✔ ${net}: publicada ${p.id}`);
      } catch (e) {
        db.updateTarget(p.id, net, { status: 'error', error: e.message });
        console.error(`✘ ${net}: ${p.id}: ${e.message}`);
      } finally { running.delete(key); }
    })();
  }
}

const migrated = () => !!db.settings().migratedTo;
function tick() {
  if (migrated()) return; // la que publica ahora es la de la nube
  const now = new Date();
  for (const p of db.posts()) if (p.scheduledAt && new Date(p.scheduledAt) <= now) runPost(p);
}

// Si la app se cerró en medio de una publicación, se marca para reintentar
for (const p of db.posts()) for (const [n, t] of Object.entries(p.targets))
  if (t.status === 'publicando') db.updateTarget(p.id, n, { status: 'error', error: 'La app se cerró mientras publicaba. Revisá la red y tocá Reintentar.' });

// ---------------- Métricas y análisis ----------------
async function refreshMetrics() {
  let ok = 0, fail = 0;
  if (migrated()) return { ok, fail, mudada: true };
  for (const p of db.posts()) for (const [net, t] of Object.entries(p.targets)) {
    if (t.status !== 'publicada' || !t.remoteId || !db.account(net)) continue;
    try {
      const m = await nets[net].metrics(t.remoteId, t);
      if (m) {
        const at = new Date().toISOString();
        const history = [...(t.history || []), { at, ...m }].slice(-300);
        db.updateTarget(p.id, net, { metrics: m, metricsAt: at, url: t.url, history }); ok++;
      }
    } catch (e) { fail++; console.error(`métricas ${net} ${p.id}: ${e.message}`); }
  }
  return { ok, fail };
}
app.post('/api/metrics/refresh', async (_req, res) => res.json(await refreshMetrics()));

app.get('/api/analytics', (req, res) => {
  const days = Math.min(365, Number(req.query.days) || 30);
  const since = Date.now() - days * 864e5;
  const per = Object.fromEntries(NETWORKS.map(n => [n, { publicaciones: 0, alcance: 0, vistas: 0, interacciones: 0, likes: 0, comentarios: 0, compartidos: 0, guardados: 0 }]));
  const items = [];
  for (const p of db.posts()) for (const [net, t] of Object.entries(p.targets)) {
    if (t.status !== 'publicada' || new Date(t.publishedAt).getTime() < since) continue;
    per[net].publicaciones++;
    if (t.metrics) for (const k of Object.keys(t.metrics)) per[net][k] += t.metrics[k] || 0;
    items.push({ id: p.id, net, caption: p.caption.split('\n')[0].slice(0, 90), publishedAt: t.publishedAt, url: t.url, ...(t.metrics || {}), metricsAt: t.metricsAt });
  }
  for (const v of Object.values(per)) {
    v.alcancePromedio = v.publicaciones ? Math.round(v.alcance / v.publicaciones) : 0;
    v.engagement = v.alcance ? +(v.interacciones / v.alcance * 100).toFixed(2) : 0;
  }
  items.sort((a, b) => (b.alcance || 0) - (a.alcance || 0));
  // Alcance por día de publicación, por red
  const dayKey = (iso) => new Date(iso).toLocaleDateString('sv');
  const serie = {};
  for (let i = days - 1; i >= 0; i--) serie[dayKey(Date.now() - i * 864e5)] = Object.fromEntries(NETWORKS.map(n => [n, 0]));
  for (const it of items) { const k = dayKey(it.publishedAt); if (serie[k]) serie[k][it.net] += it.alcance || 0; }
  // Mejores horarios: alcance promedio según la hora de publicación
  const horas = Array.from({ length: 24 }, (_, h) => ({ hora: h, publicaciones: 0, alcance: 0 }));
  const dias = Array.from({ length: 7 }, (_, d) => ({ dia: d, publicaciones: 0, alcance: 0 }));
  for (const it of items) { if (!it.metricsAt) continue; const d = new Date(it.publishedAt); horas[d.getHours()].publicaciones++; horas[d.getHours()].alcance += it.alcance || 0; dias[d.getDay()].publicaciones++; dias[d.getDay()].alcance += it.alcance || 0; }
  for (const h of [...horas, ...dias]) h.promedio = h.publicaciones ? Math.round(h.alcance / h.publicaciones) : 0;
  res.json({ days, porRed: per, top: items.slice(0, 15), serie: Object.entries(serie).map(([fecha, v]) => ({ fecha, ...v })), horas, dias });
});

// Exportar a Excel
app.get('/api/export.xlsx', (req, res) => {
  const days = Math.min(3650, Number(req.query.days) || 30);
  const since = Date.now() - days * 864e5;
  const NAME = { instagram: 'Instagram', tiktok: 'TikTok', youtube: 'YouTube' };
  const fecha = (iso) => iso ? new Date(iso).toLocaleString('es-AR', { dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23' }) : '';
  const rows = [['Fecha publicación', 'Red', 'Texto', 'Título YouTube', 'Estado', 'Alcance', 'Vistas', 'Likes', 'Comentarios', 'Compartidos', 'Guardados', 'Interacciones', 'Engagement %', 'Link', 'Métricas al']];
  const per = {};
  const hist = [['Publicación', 'Red', 'Fecha medición', 'Alcance', 'Vistas', 'Likes', 'Comentarios', 'Compartidos', 'Interacciones']];
  for (const p of db.posts()) for (const [net, t] of Object.entries(p.targets)) {
    const when = t.publishedAt || p.scheduledAt;
    if (when && new Date(when).getTime() < since) continue;
    const m = t.metrics || {};
    rows.push([fecha(when), NAME[net], p.caption.replace(/\s+/g, ' ').slice(0, 300), p.youtubeTitle || '', t.status, m.alcance ?? '', m.vistas ?? '', m.likes ?? '', m.comentarios ?? '', m.compartidos ?? '', m.guardados ?? '', m.interacciones ?? '', m.alcance ? +(m.interacciones / m.alcance * 100).toFixed(2) : '', t.url || '', fecha(t.metricsAt)]);
    if (t.status === 'publicada') {
      const r = per[net] ||= { n: 0, alcance: 0, vistas: 0, interacciones: 0 };
      r.n++; r.alcance += m.alcance || 0; r.vistas += m.vistas || 0; r.interacciones += m.interacciones || 0;
    }
    for (const h of t.history || []) hist.push([p.caption.split('\n')[0].slice(0, 80), NAME[net], fecha(h.at), h.alcance, h.vistas, h.likes, h.comentarios, h.compartidos, h.interacciones]);
  }
  const resumen = [['Red', 'Publicaciones', 'Alcance total', 'Alcance promedio', 'Vistas', 'Interacciones', 'Engagement %'],
    ...Object.entries(per).map(([n, r]) => [NAME[n], r.n, r.alcance, r.n ? Math.round(r.alcance / r.n) : 0, r.vistas, r.interacciones, r.alcance ? +(r.interacciones / r.alcance * 100).toFixed(2) : 0])];
  const buf = buildXlsx([
    { name: 'Publicaciones', rows, widths: [16, 11, 60, 30, 12, 10, 10, 8, 12, 12, 10, 13, 13, 45, 16] },
    { name: 'Resumen por red', rows: resumen, widths: [12, 14, 14, 16, 10, 14, 13] },
    { name: 'Historial', rows: hist, widths: [50, 11, 16, 10, 10, 8, 12, 12, 13] },
  ]);
  const name = `publicador-metricas-${new Date().toLocaleDateString('sv')}.xlsx`;
  res.set({ 'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', 'Content-Disposition': `attachment; filename="${name}"` });
  res.send(buf);
});

// Direcciones de este Publicador en la red de casa (para el celular servidor)
const lanUrls = () => { try { return Object.values(os.networkInterfaces()).flat().filter(i => i && i.family === 'IPv4' && !i.internal).map(i => `http://${i.address}:${config.port}`); } catch { return []; } };
app.get('/api/cloud-info', (_req, res) => res.json({ cloud: config.cloud, url: publicBase() || config.baseUrl, publica: publicBase() || null, red: config.host === '0.0.0.0' ? lanUrls() : [], clave: apiToken }));

// ---------------- Mudanza a la nube ----------------
const ENV_KEYS = ['IG_APP_ID', 'IG_APP_SECRET', 'YT_CLIENT_ID', 'YT_CLIENT_SECRET', 'TIKTOK_CLIENT_KEY', 'TIKTOK_CLIENT_SECRET', 'TIKTOK_MODE', 'TIKTOK_REDIRECT_URI', 'TIKTOK_PKCE'];
const FILE_RE = /^[\w.-]+$/;
// (en la nube) ¿ya tengo este archivo?
app.get('/api/migrate/has', (req, res) => {
  const f = String(req.query.file || ''); if (!FILE_RE.test(f)) return bad(res, 'Nombre inválido');
  try { res.json({ ok: fs.statSync(path.join(config.mediaDir, f)).size === Number(req.query.size) }); } catch { res.json({ ok: false }); }
});
// (en la nube) recibir un archivo tal cual
app.put('/api/migrate/media/:file', (req, res) => {
  const f = req.params.file; if (!FILE_RE.test(f)) return bad(res, 'Nombre inválido');
  const tmp = path.join(config.mediaDir, f + '.part');
  const out = fs.createWriteStream(tmp);
  req.pipe(out);
  out.on('finish', () => { fs.renameSync(tmp, path.join(config.mediaDir, f)); res.json({ ok: true }); });
  out.on('error', (e) => bad(res, e.message));
});
// (en la nube) recibir publicaciones, cuentas, biblioteca y claves; después reinicia
app.post('/api/migrate/state', (req, res) => {
  const { db: next, env } = req.body || {};
  if (!next?.posts) return bad(res, 'Faltan los datos');
  delete next.settings?.migratedTo;
  db.replaceState(next);
  if (env) {
    const envPath = path.join(ROOT, '.env');
    let txt = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    for (const k of ENV_KEYS) if (env[k] !== undefined) {
      const line = `${k}=${env[k]}`;
      txt = new RegExp(`^${k}=.*$`, 'm').test(txt) ? txt.replace(new RegExp(`^${k}=.*$`, 'm'), line) : txt + (txt.endsWith('\n') || !txt ? '' : '\n') + line + '\n';
    }
    fs.writeFileSync(envPath, txt);
  }
  res.json({ ok: true, publicaciones: next.posts.length });
  console.log('Mudanza recibida: reiniciando para tomar la configuración.');
  setTimeout(() => process.exit(0), 500); // el servicio la vuelve a arrancar solo
});

// (en tu compu) mandar todo a la nube
let migration = { running: false };
app.get('/api/migrate/status', (_req, res) => res.json(migration));
app.post('/api/migrate/push', async (req, res) => {
  if (migration.running) return bad(res, 'Ya hay una mudanza en curso');
  let url = String(req.body?.url || '').trim().replace(/\/+$/, '');
  const lan = /^http:\/\/(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)[\d.]+(:\d+)?$/.test(url); // celular en la red de casa
  if (!/^https:\/\//.test(url) && !lan && !process.env.PUBLICADOR_PRUEBAS) return bad(res, 'La dirección tiene que empezar con https:// (nube) o ser la del celular en tu red, por ejemplo http://192.168.0.20:3000');
  const auth = { Authorization: `Bearer ${tokenFromPassword(String(req.body?.password || ''))}` };
  try {
    const r = await fetch(url + '/api/cloud-info', { headers: auth });
    if (r.status === 401) return bad(res, 'La contraseña de la nube no es correcta');
    if (!r.ok) return bad(res, `La nube respondió ${r.status}`);
  } catch (e) { return bad(res, `No me pude conectar con ${url}: ${e.message}`); }
  // Desde ya, esta compu deja de publicar (para que no salga todo dos veces)
  db.setSettings({ migratedTo: url });
  const files = fs.readdirSync(config.mediaDir).filter(f => FILE_RE.test(f) && !f.endsWith('.part'));
  const total = files.reduce((s, f) => s + fs.statSync(path.join(config.mediaDir, f)).size, 0);
  migration = { running: true, url, files: files.length, done: 0, bytes: 0, total, error: null, finished: false };
  res.json({ ok: true, files: files.length, total });
  (async () => {
    try {
      for (const f of files) {
        const full = path.join(config.mediaDir, f), size = fs.statSync(full).size;
        const has = await (await fetch(`${url}/api/migrate/has?file=${encodeURIComponent(f)}&size=${size}`, { headers: auth })).json();
        if (!has.ok) {
          for (let intento = 1; ; intento++) {
            try {
              const r = await fetch(`${url}/api/migrate/media/${encodeURIComponent(f)}`, { method: 'PUT', headers: { ...auth, 'Content-Type': 'application/octet-stream', 'Content-Length': String(size) }, body: fs.createReadStream(full), duplex: 'half' });
              if (!r.ok) throw new Error(`respuesta ${r.status}`);
              break;
            } catch (e) { if (intento >= 3) throw new Error(`No pude subir ${f}: ${e.message}`); await new Promise(r => setTimeout(r, 3000)); }
          }
        }
        migration.done++; migration.bytes += size;
      }
      const dump = db.dump(); delete dump.settings.migratedTo;
      const env = Object.fromEntries(ENV_KEYS.filter(k => process.env[k] !== undefined).map(k => [k, process.env[k]]));
      const r = await fetch(url + '/api/migrate/state', { method: 'POST', headers: { ...auth, 'Content-Type': 'application/json' }, body: JSON.stringify({ db: dump, env }) });
      if (!r.ok) throw new Error(`No pude mandar las publicaciones (${r.status})`);
      migration.finished = true;
      console.log('Mudanza terminada: esta compu ya no publica.');
    } catch (e) { migration.error = e.message; console.error('Mudanza:', e.message); }
    finally { migration.running = false; }
  })();
});
// Volver a publicar desde esta compu (por si algo salió mal)
app.post('/api/migrate/undo', (_req, res) => { db.setSettings({ migratedTo: null }); res.json({ ok: true }); });

// Apagar la app (desde el botón de la ventana)
app.post('/api/shutdown', (req, res) => {
  if (config.cloud) return bad(res, 'En la nube la app queda siempre prendida.');
  if (running.size && !req.body?.force) return res.status(409).json({ error: `Se está publicando ${running.size} video(s) ahora mismo. Esperá a que termine.` });
  res.json({ ok: true });
  console.log('Publicador apagado desde la app.');
  setTimeout(() => process.exit(0), 300);
});

// ---------------- Arranque ----------------
const httpServer = app.listen(config.port, config.host, async () => {
  console.log(`\n  Publicador listo → ${config.cloud ? config.baseUrl : 'http://localhost:' + config.port}\n`);
  setInterval(tick, 30_000); tick();
  setInterval(() => scanInbox().catch(() => {}), 5000);
  if (!migrated()) instagram.maybeRefresh().catch(e => console.error('Token de Instagram:', e.message));
  setInterval(() => { if (!migrated()) instagram.maybeRefresh().catch(() => {}); }, 12 * 3600e3);
  setInterval(() => refreshMetrics().catch(() => {}), 6 * 3600e3);
});
httpServer.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.log('Publicador ya estaba abierto.'); process.exit(0); }
  throw e;
});
