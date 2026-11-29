// Instagram API con "Instagram Login" (cuenta profesional: Creador o Empresa). No necesita página de Facebook.
import fs from 'node:fs';
import path from 'node:path';
import { config, redirectUri, pubUrl, isPublicHttps } from './config.js';
import { db } from './db.js';
import { req, form, sleep } from './http.js';
import { igCompatible, igNormalize } from './video.js';

// Dos tipos de token: IGAA… (Instagram Login, graph.instagram.com) o EAA… (inicio de sesión unificado / Facebook, graph.facebook.com)
const hostFor = (token) => token.startsWith('IG') ? 'https://graph.instagram.com/v23.0' : 'https://graph.facebook.com/v23.0';
const acc = () => { const a = db.account('instagram'); if (!a) throw new Error('Instagram no está conectado'); return { ...a, G: a.host || hostFor(a.accessToken) }; };
const SCOPES = 'instagram_business_basic,instagram_business_content_publish,instagram_business_manage_insights';

// Opciones del reel: prueba (solo no seguidores), portada (cuadro del video), ubicación
function reelParams(post, token) {
  const o = post.instagram || {};
  const p = { media_type: 'REELS', upload_type: 'resumable', caption: post.caption, access_token: token };
  if (o.trial) p.trial_params = JSON.stringify({ graduation_strategy: o.graduation === 'SS_PERFORMANCE' ? 'SS_PERFORMANCE' : 'MANUAL' });
  else p.share_to_feed = o.shareToFeed === false ? 'false' : 'true';
  // Portada en imagen: solo si la app está en internet (Instagram la descarga desde un enlace)
  if (post.coverImage?.file && isPublicHttps()) p.cover_url = pubUrl(post.coverImage.file);
  else if (Number.isFinite(o.coverSec) && o.coverSec >= 0) p.thumb_offset = String(Math.round(o.coverSec * 1000));
  if (o.locationId) p.location_id = String(o.locationId);
  return p;
}

// Sube el archivo directo a Instagram (subida reanudable) y publica
async function attemptResumable(post, a, G, file, note) {
  const { body: c } = await req(`${G}/${a.userId}/media`, { method: 'POST', body: form(reelParams(post, a.accessToken)) });
  const size = fs.statSync(file).size;
  try {
    await req(c.uri || `https://rupload.facebook.com/ig-api-upload/v23.0/${c.id}`, {
      method: 'POST',
      headers: { Authorization: `OAuth ${a.accessToken}`, offset: '0', file_size: String(size), 'Content-Type': 'application/octet-stream' },
      body: fs.readFileSync(file),
    });
  } catch (e) { e.message += await diagnose(G, a, c.id); throw e; }
  return finishPublish(G, a, c.id, note);
}

// Espera a que Instagram procese el contenedor y lo publica
async function finishPublish(G, a, containerId, note) {
  for (let i = 0; i < 72; i++) {
    const { body: s } = await req(`${G}/${containerId}?${form({ fields: 'status_code,status', access_token: a.accessToken })}`);
    if (s.status_code === 'FINISHED') break;
    if (s.status_code === 'ERROR' || s.status_code === 'EXPIRED') throw new Error(`Instagram no pudo procesar el video: ${s.status || s.status_code}${await diagnose(G, a, null)}`);
    if (i === 71) throw new Error('Instagram tardó demasiado en procesar el video');
    await sleep(5000);
  }
  const { body: pub } = await req(`${G}/${a.userId}/media_publish`, { method: 'POST', body: form({ creation_id: containerId, access_token: a.accessToken }) });
  const { body: info } = await req(`${G}/${pub.id}?${form({ fields: 'permalink', access_token: a.accessToken })}`);
  return { remoteId: pub.id, url: info.permalink, note: note || undefined };
}

// Enlace temporal para que Instagram descargue el video cuando la app corre en la compu.
// Prueba varios servicios de archivos temporales (se borran solos en pocas horas).
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) Publicador/1.0';
async function fileBlob(file) { return fs.openAsBlob ? await fs.openAsBlob(file, { type: 'video/mp4' }) : new Blob([fs.readFileSync(file)], { type: 'video/mp4' }); }
async function tempLink(file) {
  const name = path.basename(file).replace(/[^\w.-]/g, '_');
  const tries = [
    async () => { // Litterbox (1 hora)
      const fd = new FormData(); fd.append('reqtype', 'fileupload'); fd.append('time', '1h'); fd.append('fileToUpload', await fileBlob(file), name);
      const r = await fetch('https://litterbox.catbox.moe/resources/internals/api.php', { method: 'POST', body: fd, headers: { 'User-Agent': UA } });
      const t = (await r.text()).trim(); if (!r.ok || !/^https:\/\//.test(t)) throw new Error(`litterbox ${r.status}: ${t.slice(0, 80)}`); return t;
    },
    async () => { // tmpfiles.org (1 hora)
      const fd = new FormData(); fd.append('file', await fileBlob(file), name);
      const r = await fetch('https://tmpfiles.org/api/v1/upload', { method: 'POST', body: fd, headers: { 'User-Agent': UA } });
      const j = await r.json().catch(() => ({})); const u = j?.data?.url;
      if (!r.ok || !u) throw new Error(`tmpfiles ${r.status}`); return u.replace('://tmpfiles.org/', '://tmpfiles.org/dl/').replace(/^http:/, 'https:');
    },
    async () => { // uguu.se (3 horas)
      const fd = new FormData(); fd.append('files[]', await fileBlob(file), name);
      const r = await fetch('https://uguu.se/upload', { method: 'POST', body: fd, headers: { 'User-Agent': UA } });
      const j = await r.json().catch(() => ({})); const u = j?.files?.[0]?.url;
      if (!r.ok || !u) throw new Error(`uguu ${r.status}`); return u;
    },
  ];
  const errs = [];
  for (const t of tries) { try { return await t(); } catch (e) { errs.push(e.message); } }
  throw new Error('No se pudo crear el enlace temporal: ' + errs.join(' / '));
}

// Le pregunta a Instagram por qué falló y cuánto cupo diario queda (para mostrarlo en el error)
async function diagnose(G, a, containerId) {
  const out = [];
  if (containerId) {
    try { const { body } = await req(`${G}/${containerId}?${form({ fields: 'status_code,status', access_token: a.accessToken })}`); out.push(`estado en Instagram: ${body.status_code}${body.status ? ' – ' + body.status : ''}`); } catch {}
  }
  try {
    const { body } = await req(`${G}/${a.userId}/content_publishing_limit?${form({ fields: 'quota_usage,config', access_token: a.accessToken })}`);
    const d = body.data?.[0]; if (d) out.push(`publicaciones usadas hoy: ${d.quota_usage} de ${d.config?.quota_total ?? '?'}`);
  } catch {}
  return out.length ? ` [${out.join('; ')}]` : '';
}

export const instagram = {
  configured: () => !!(config.ig.appId && config.ig.appSecret),

  authUrl(state) {
    const u = new URL('https://www.instagram.com/oauth/authorize');
    u.search = form({ client_id: config.ig.appId, redirect_uri: redirectUri('instagram'), response_type: 'code', scope: SCOPES, state, enable_fb_login: 0, force_authentication: 1 });
    return u.toString();
  },

  async exchangeCode(code) {
    const { body: short } = await req('https://api.instagram.com/oauth/access_token', {
      method: 'POST',
      body: form({ client_id: config.ig.appId, client_secret: config.ig.appSecret, grant_type: 'authorization_code', redirect_uri: redirectUri('instagram'), code: code.replace(/#_$/, '') }),
    });
    const { body: long } = await req(`https://graph.instagram.com/access_token?${form({ grant_type: 'ig_exchange_token', client_secret: config.ig.appSecret, access_token: short.access_token })}`);
    return this.saveToken(long.access_token, long.expires_in);
  },

  // Token pegado a mano (el botón "Generar token" del panel de Meta)
  async saveToken(token, expiresIn = 60 * 24 * 3600, igUserId = '') {
    const G = hostFor(token);
    let info;
    if (G.includes('graph.instagram.com')) {
      const { body: me } = await req(`${G}/me?${form({ fields: 'user_id,username,profile_picture_url', access_token: token })}`);
      info = { userId: me.user_id || me.id, username: me.username, picture: me.profile_picture_url, expiresAt: Date.now() + expiresIn * 1000 };
    } else {
      // Token de Facebook / usuario del sistema: buscar la cuenta de Instagram vinculada
      let id = String(igUserId || '').trim();
      if (!id) {
        const { body } = await req(`${G}/me/accounts?${form({ fields: 'name,instagram_business_account', limit: 100, access_token: token })}`);
        id = body.data?.find(p => p.instagram_business_account)?.instagram_business_account?.id;
      }
      if (!id) throw new Error('El token es válido pero no encontré una cuenta de Instagram vinculada. Pegá también el ID de la cuenta de Instagram (el número que aparece en el panel de Meta).');
      const { body: ig } = await req(`${G}/${id}?${form({ fields: 'id,username,profile_picture_url', access_token: token })}`);
      // Comprobar si el token vence (los de usuario del sistema no vencen)
      let expiresAt = null;
      try {
        const { body: dbg } = await req(`${G}/debug_token?${form({ input_token: token, access_token: token })}`);
        if (dbg.data?.expires_at) expiresAt = dbg.data.expires_at * 1000;
      } catch {}
      info = { userId: ig.id, username: ig.username, picture: ig.profile_picture_url, expiresAt };
    }
    db.setAccount('instagram', { accessToken: token, host: G, ...info, connectedAt: new Date().toISOString() });
    return db.account('instagram');
  },

  // Los tokens largos duran 60 días; se renuevan solos cuando faltan menos de 10.
  async maybeRefresh() {
    const a = db.account('instagram'); if (!a) return;
    if (!a.accessToken.startsWith('IG') || !a.expiresAt || a.expiresAt - Date.now() > 10 * 864e5) return;
    const { body } = await req(`https://graph.instagram.com/refresh_access_token?${form({ grant_type: 'ig_refresh_token', access_token: a.accessToken })}`);
    db.setAccount('instagram', { accessToken: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 });
  },

  async publish(post, filePath) {
    const a = acc(); const G = a.G;
    const isVideo = post.media.mime.startsWith('video/');
    if (!isVideo) {
      // Las imágenes solo se pueden publicar desde una URL pública (la versión en la nube)
      if (!isPublicHttps()) throw new Error('Para fotos, Instagram necesita que la app esté en internet con https (la versión en la nube). Los videos/reels funcionan igual.');
      const { body: c } = await req(`${G}/${a.userId}/media`, { method: 'POST', body: form({ image_url: pubUrl(post.media.file), caption: post.caption, access_token: a.accessToken }) });
      return finishPublish(G, a, c.id, null);
    }
    if (post.instagram?.trial) {
      // Reel de prueba: si Instagram no lo permite desde la app, avisa claro
      try { return await attemptResumable(post, a, G, filePath, null); }
      catch (e) { if (/access blocked/i.test(e.message)) throw new Error('Instagram no permite publicar reels de prueba desde esta app. Cambiala a "Reel normal" (Editar) y reintentá. Detalle: ' + e.message); throw e; }
    }
    const errores = [];
    // Si este Publicador tiene dirección pública (nube o celular con túnel), lo más confiable es que Instagram descargue el video de acá
    if (isPublicHttps()) {
      let f0 = filePath, n0 = null;
      try { const c = await igCompatible(filePath); f0 = c.path; n0 = c.note; } catch {}
      try {
        const params = reelParams(post, a.accessToken); delete params.upload_type; params.video_url = pubUrl(path.basename(f0));
        const { body: c } = await req(`${G}/${a.userId}/media`, { method: 'POST', body: form(params) });
        return await finishPublish(G, a, c.id, n0);
      } catch (e) { errores.push('0) ' + e.message); console.error('Instagram por enlace propio:', e.message); }
    }
    // Intento 1: el video (convertido solo si hace falta)
    let file1 = filePath, note1 = null;
    try { const c = await igCompatible(filePath); file1 = c.path; note1 = c.note; } catch (e) { console.error('Conversión para Instagram:', e.message); }
    try { return await attemptResumable(post, a, G, file1, note1); }
    catch (e) { errores.push('1) ' + e.message); console.error('Instagram intento 1:', e.message); }
    // Intento 2: rehacer el video con el formato más estándar y volver a subirlo
    let file2 = null;
    try {
      file2 = await igNormalize(filePath);
      return await attemptResumable(post, a, G, file2, 'Video rehecho en formato estándar para Instagram (el primer intento falló).');
    } catch (e) { errores.push('2) ' + e.message); console.error('Instagram intento 2:', e.message); }
    // Intento 3: que Instagram descargue el video desde un enlace (temporal, o el de la nube)
    try {
      const f = file2 || file1;
      const url = isPublicHttps() ? pubUrl(path.basename(f)) : await tempLink(f);
      const params = reelParams(post, a.accessToken); delete params.upload_type; params.video_url = url;
      const { body: c } = await req(`${G}/${a.userId}/media`, { method: 'POST', body: form(params) });
      return await finishPublish(G, a, c.id, 'Subido por enlace (los otros métodos fallaron).');
    } catch (e) { errores.push('3) ' + e.message); console.error('Instagram intento 3:', e.message); }
    throw new Error('Instagram rechazó el video con los 3 métodos. ' + errores.join(' | '));
  },

  async metrics(remoteId) {
    if (!db.account('instagram')) return null;
    const a = acc(); const G = a.G;
    const { body } = await req(`${G}/${remoteId}/insights?${form({ metric: 'reach,views,likes,comments,shares,saved,total_interactions', access_token: a.accessToken })}`);
    const m = Object.fromEntries((body.data || []).map(d => [d.name, d.values?.[0]?.value ?? d.total_value?.value ?? 0]));
    return { alcance: m.reach || 0, vistas: m.views || 0, likes: m.likes || 0, comentarios: m.comments || 0, compartidos: m.shares || 0, guardados: m.saved || 0, interacciones: m.total_interactions || 0 };
  },
};
