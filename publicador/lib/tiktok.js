// TikTok Content Posting API
import fs from 'node:fs';
import crypto from 'node:crypto';
import { config, redirectUri } from './config.js';
import { db } from './db.js';
import { req, form, sleep } from './http.js';

const API = 'https://open.tiktokapis.com/v2';
const SCOPES = 'user.info.basic,video.publish,video.upload,video.list';

async function token() {
  const a = db.account('tiktok'); if (!a) throw new Error('TikTok no está conectado');
  if (a.expiresAt - Date.now() > 60e3) return a.accessToken;
  const { body } = await req(`${API}/oauth/token/`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({ client_key: config.tt.clientKey, client_secret: config.tt.clientSecret, grant_type: 'refresh_token', refresh_token: a.refreshToken }),
  });
  if (body.error) throw new Error(`TikTok: ${body.error_description || body.error}`);
  db.setAccount('tiktok', { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: Date.now() + body.expires_in * 1000 });
  return body.access_token;
}

const jsonPost = async (url, t, payload) => {
  const { body } = await req(url, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=UTF-8' }, body: JSON.stringify(payload) });
  if (body.error && body.error.code && body.error.code !== 'ok') throw new Error(`TikTok: ${body.error.message || body.error.code}`);
  return body.data;
};

function pkceHint(msg) {
  if (!/verifier|challenge|pkce|invalid_grant/i.test(msg)) return msg;
  const other = config.tt.pkce === 'base64url' ? 'hex' : 'base64url';
  return `${msg}. Probá poner TIKTOK_PKCE=${other} en el archivo .env, reiniciá la app y volvé a tocar Conectar.`;
}

export const tiktok = {
  configured: () => !!(config.tt.clientKey && config.tt.clientSecret),

  // PKCE: TikTok exige code_challenge al autorizar y code_verifier al canjear el código
  newVerifier() {
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    return Array.from(crypto.randomBytes(64), b => chars[b % chars.length]).join('');
  },

  authUrl(state, verifier) {
    const hash = crypto.createHash('sha256').update(verifier);
    const challenge = config.tt.pkce === 'base64url' ? hash.digest('base64url') : hash.digest('hex');
    const u = new URL('https://www.tiktok.com/v2/auth/authorize/');
    u.search = form({ client_key: config.tt.clientKey, scope: SCOPES, response_type: 'code', redirect_uri: redirectUri('tiktok'), state, code_challenge: challenge, code_challenge_method: 'S256' });
    return u.toString();
  },

  async exchangeCode(code, verifier) {
    const { body } = await req(`${API}/oauth/token/`, {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form({ client_key: config.tt.clientKey, client_secret: config.tt.clientSecret, code: decodeURIComponent(code), grant_type: 'authorization_code', redirect_uri: redirectUri('tiktok'), code_verifier: verifier }),
    }).catch(e => { e.message = pkceHint(e.message); throw e; });
    if (body.error) throw new Error(pkceHint(`TikTok: ${body.error_description || body.error}`));
    db.setAccount('tiktok', { accessToken: body.access_token, refreshToken: body.refresh_token, openId: body.open_id, expiresAt: Date.now() + body.expires_in * 1000, connectedAt: new Date().toISOString() });
    try {
      const { body: u } = await req(`${API}/user/info/?fields=display_name,avatar_url`, { headers: { Authorization: `Bearer ${body.access_token}` } });
      db.setAccount('tiktok', { username: u.data?.user?.display_name, picture: u.data?.user?.avatar_url });
    } catch {}
    return db.account('tiktok');
  },

  async creatorInfo() {
    const t = await token();
    return jsonPost(`${API}/post/publish/creator_info/query/`, t, {});
  },

  async publish(post, filePath) {
    if (!post.media.mime.startsWith('video/')) throw new Error('Por ahora esta app manda solo videos a TikTok');
    const t = await token();
    const size = fs.statSync(filePath).size;
    // TikTok: trozos de 5 a 64 MB; el último puede ser más grande. Archivos chicos van en un solo trozo.
    const CH = 10 * 1024 * 1024;
    const single = size <= 64 * 1024 * 1024;
    const chunkSize = single ? size : CH;
    const count = single ? 1 : Math.floor(size / CH);
    const source_info = { source: 'FILE_UPLOAD', video_size: size, chunk_size: chunkSize, total_chunk_count: count };

    let data, note;
    if (config.tt.mode === 'inbox') {
      data = await jsonPost(`${API}/post/publish/inbox/video/init/`, t, { source_info });
      note = 'Enviado a tu bandeja de TikTok: abrí la app de TikTok y tocá Publicar.';
    } else {
      const creator = await jsonPost(`${API}/post/publish/creator_info/query/`, t, {});
      const opts = creator.privacy_level_options || [];
      const o = post.tiktok;
      // Sin valores por defecto: si la persona no eligió la privacidad, no se publica
      if (!o?.privacy) throw new Error('Faltan las opciones de TikTok (privacidad, comentarios, dúo, stitch). Abrí la publicación, tocá Editar y elegilas.');
      if (!opts.includes(o.privacy)) throw new Error(`Tu cuenta de TikTok ya no permite la privacidad elegida (${o.privacy}). Abrí la publicación, tocá Editar y elegí otra.`);
      const privacy = o.privacy;
      if (privacy === 'SELF_ONLY') note = 'Publicado como "Solo yo".';
      data = await jsonPost(`${API}/post/publish/video/init/`, t, {
        post_info: {
          title: post.caption.slice(0, 2200), privacy_level: privacy,
          disable_comment: o ? !o.allowComment || !!creator.comment_disabled : false,
          disable_duet: o ? !o.allowDuet || !!creator.duet_disabled : false,
          disable_stitch: o ? !o.allowStitch || !!creator.stitch_disabled : false,
          brand_content_toggle: !!o?.brandContent, brand_organic_toggle: !!o?.brandOrganic,
        },
        source_info,
      });
    }
    const fd = fs.openSync(filePath, 'r');
    try {
      for (let i = 0; i < count; i++) {
        const start = i * chunkSize;
        const end = i === count - 1 ? size - 1 : start + chunkSize - 1;
        const buf = Buffer.alloc(end - start + 1);
        fs.readSync(fd, buf, 0, buf.length, start);
        await req(data.upload_url, { method: 'PUT', headers: { 'Content-Type': post.media.mime, 'Content-Length': String(buf.length), 'Content-Range': `bytes ${start}-${end}/${size}` }, body: buf });
      }
    } finally { fs.closeSync(fd); }

    // Consultar el estado hasta que termine
    for (let i = 0; i < 40; i++) {
      await sleep(6000);
      const s = await jsonPost(`${API}/post/publish/status/fetch/`, t, { publish_id: data.publish_id });
      if (s.status === 'FAILED') throw new Error(`TikTok no pudo publicarlo: ${s.fail_reason || 'motivo desconocido'}`);
      if (s.status === 'SEND_TO_USER_INBOX') return { remoteId: data.publish_id, note };
      if (s.status === 'PUBLISH_COMPLETE') {
        const vid = s.publicaly_available_post_id?.[0];
        const a = db.account('tiktok');
        return { remoteId: vid ? String(vid) : data.publish_id, videoId: vid ? String(vid) : null, url: vid && a.username ? `https://www.tiktok.com/@${a.username}/video/${vid}` : undefined, note };
      }
    }
    return { remoteId: data.publish_id, note: (note ? note + ' ' : '') + 'TikTok sigue procesando el video.' };
  },

  async metrics(remoteId, target) {
    const id = target?.videoId; if (!id) return null;
    const t = await token();
    const d = await jsonPost(`${API}/video/query/?fields=id,view_count,like_count,comment_count,share_count,share_url`, t, { filters: { video_ids: [id] } });
    const v = d.videos?.[0]; if (!v) return null;
    if (v.share_url && !target.url) target.url = v.share_url;
    const likes = v.like_count || 0, comentarios = v.comment_count || 0, compartidos = v.share_count || 0;
    return { alcance: v.view_count || 0, vistas: v.view_count || 0, likes, comentarios, compartidos, guardados: 0, interacciones: likes + comentarios + compartidos };
  },
};
