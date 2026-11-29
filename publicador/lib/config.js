import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Lector mínimo de .env (sin dependencias)
const envPath = path.join(ROOT, '.env');
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
}

const port = Number(process.env.PORT || 3000);
export const config = {
  port,
  baseUrl: (process.env.BASE_URL || `http://localhost:${port}`).replace(/\/$/, ''),
  ig: { appId: process.env.IG_APP_ID || '', appSecret: process.env.IG_APP_SECRET || '' },
  yt: { clientId: process.env.YT_CLIENT_ID || '', clientSecret: process.env.YT_CLIENT_SECRET || '' },
  tt: {
    clientKey: process.env.TIKTOK_CLIENT_KEY || '',
    clientSecret: process.env.TIKTOK_CLIENT_SECRET || '',
    mode: (process.env.TIKTOK_MODE || 'direct').toLowerCase(),
    // Si TikTok no acepta localhost: una página https propia (GitHub Pages) que reenvía a la app
    redirectUri: (process.env.TIKTOK_REDIRECT_URI || '').trim(),
    // Formato del code_challenge (PKCE): hex (documentado por TikTok) o base64url
    pkce: (process.env.TIKTOK_PKCE || 'hex').toLowerCase(),
  },
  dataDir: path.join(ROOT, 'data'),
  mediaDir: path.join(ROOT, 'data', 'media'),
};
fs.mkdirSync(config.mediaDir, { recursive: true });

// ---- Modo nube: contraseña para entrar, clave para Claude y enlaces firmados ----
config.host = process.env.HOST || '127.0.0.1';
config.password = (process.env.APP_PASSWORD || '').trim();
config.cloud = !!config.password;
const hmac = (key, txt) => crypto.createHmac('sha256', key).update(txt).digest('hex');
// Secreto propio de esta instalación (para firmar enlaces de archivos)
const secretFile = path.join(config.dataDir, 'secret.txt');
if (!fs.existsSync(secretFile)) fs.writeFileSync(secretFile, crypto.randomBytes(32).toString('hex'));
const secret = fs.readFileSync(secretFile, 'utf8').trim();
export const tokenFromPassword = (pw) => hmac(pw, 'publicador-clave-claude').slice(0, 40);
export const sessionFromPassword = (pw) => hmac(pw, 'publicador-sesion').slice(0, 48);
export const apiToken = config.password ? tokenFromPassword(config.password) : null;
export const sessionToken = config.password ? sessionFromPassword(config.password) : null;
// Enlace público y firmado a un archivo (lo usa Instagram para descargar fotos y portadas)
export const signFile = (file) => hmac(secret, 'pub:' + file).slice(0, 32);
// Dirección pública: la de BASE_URL (nube) o la del túnel del celular (la escribe el script del túnel)
const tunnelFile = path.join(config.dataDir, 'public-url.txt');
export function publicBase() {
  if (config.baseUrl.startsWith('https://')) return config.baseUrl;
  try { const u = fs.readFileSync(tunnelFile, 'utf8').trim(); if (/^https:\/\/[\w.-]+$/.test(u)) return u; } catch {}
  return '';
}
export const pubUrl = (file) => `${publicBase()}/pub/${encodeURIComponent(file)}?k=${signFile(file)}`;
export const isPublicHttps = () => !!publicBase();

export const redirectUri = (network) =>
  network === 'tiktok' && config.tt.redirectUri ? config.tt.redirectUri : `${config.baseUrl}/api/auth/${network}/callback`;
