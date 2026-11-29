// YouTube Data API v3 (gratis: 10.000 unidades por día; cada subida usa 1.600 → unas 6 subidas diarias)
import fs from 'node:fs';
import path from 'node:path';
import { config, redirectUri } from './config.js';
import { db } from './db.js';
import { req, form } from './http.js';

const SCOPES = 'https://www.googleapis.com/auth/youtube.upload https://www.googleapis.com/auth/youtube.readonly';

async function token() {
  const a = db.account('youtube'); if (!a) throw new Error('YouTube no está conectado');
  if (a.expiresAt - Date.now() > 60e3) return a.accessToken;
  const { body } = await req('https://oauth2.googleapis.com/token', {
    method: 'POST',
    body: form({ client_id: config.yt.clientId, client_secret: config.yt.clientSecret, grant_type: 'refresh_token', refresh_token: a.refreshToken }),
  });
  db.setAccount('youtube', { accessToken: body.access_token, expiresAt: Date.now() + body.expires_in * 1000 });
  return body.access_token;
}

export const youtube = {
  configured: () => !!(config.yt.clientId && config.yt.clientSecret),

  authUrl(state) {
    const u = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    u.search = form({ client_id: config.yt.clientId, redirect_uri: redirectUri('youtube'), response_type: 'code', scope: SCOPES, access_type: 'offline', prompt: 'consent', state });
    return u.toString();
  },

  async exchangeCode(code) {
    const { body } = await req('https://oauth2.googleapis.com/token', {
      method: 'POST',
      body: form({ client_id: config.yt.clientId, client_secret: config.yt.clientSecret, grant_type: 'authorization_code', redirect_uri: redirectUri('youtube'), code }),
    });
    db.setAccount('youtube', { accessToken: body.access_token, refreshToken: body.refresh_token, expiresAt: Date.now() + body.expires_in * 1000, connectedAt: new Date().toISOString() });
    const { body: ch } = await req('https://www.googleapis.com/youtube/v3/channels?part=snippet&mine=true', { headers: { Authorization: `Bearer ${body.access_token}` } });
    const c = ch.items?.[0];
    db.setAccount('youtube', { channelId: c?.id, username: c?.snippet?.title, picture: c?.snippet?.thumbnails?.default?.url });
    return db.account('youtube');
  },

  async publish(post, filePath) {
    if (!post.media.mime.startsWith('video/')) throw new Error('YouTube solo acepta videos');
    const t = await token();
    const size = fs.statSync(filePath).size;
    const title = (post.youtubeTitle || post.caption.split('\n')[0] || 'Video').slice(0, 100);
    const tags = [...post.caption.matchAll(/#([\p{L}\p{N}_]+)/gu)].map(m => m[1]).slice(0, 15);
    const meta = {
      snippet: { title, description: post.caption.slice(0, 5000), tags, categoryId: '22' },
      status: { privacyStatus: 'public', selfDeclaredMadeForKids: false },
    };
    const { res } = await req('https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet,status', {
      method: 'POST',
      headers: { Authorization: `Bearer ${t}`, 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size), 'X-Upload-Content-Type': post.media.mime },
      body: JSON.stringify(meta),
    });
    const uploadUrl = res.headers.get('location');
    const { body: video } = await req(uploadUrl, { method: 'PUT', headers: { 'Content-Type': post.media.mime, 'Content-Length': String(size) }, body: fs.readFileSync(filePath) });
    // Portada en imagen (miniatura personalizada): requiere canal verificado
    let thumbNote;
    if (post.coverImage?.file) {
      try {
        const img = fs.readFileSync(path.join(config.mediaDir, post.coverImage.file));
        await req(`https://www.googleapis.com/upload/youtube/v3/thumbnails/set?videoId=${video.id}`, { method: 'POST', headers: { Authorization: `Bearer ${t}`, 'Content-Type': post.coverImage.mime || 'image/jpeg' }, body: img });
      } catch (e) { thumbNote = `No se pudo poner la portada (${e.message}). YouTube exige verificar el canal con tu teléfono para usar miniaturas propias.`; }
    }
    const isShort = true; // videos verticales de menos de 3 min se muestran como Shorts automáticamente
    return { remoteId: video.id, url: isShort ? `https://youtube.com/shorts/${video.id}` : `https://youtu.be/${video.id}`, note: [video.status?.privacyStatus !== 'public' ? `YouTube lo dejó como "${video.status?.privacyStatus}"` : '', thumbNote || ''].filter(Boolean).join(' ') || undefined };
  },

  async metrics(remoteId) {
    const t = await token();
    const { body } = await req(`https://www.googleapis.com/youtube/v3/videos?part=statistics&id=${remoteId}`, { headers: { Authorization: `Bearer ${t}` } });
    const s = body.items?.[0]?.statistics || {};
    const likes = +s.likeCount || 0, comentarios = +s.commentCount || 0;
    return { alcance: +s.viewCount || 0, vistas: +s.viewCount || 0, likes, comentarios, compartidos: 0, guardados: 0, interacciones: likes + comentarios };
  },
};
