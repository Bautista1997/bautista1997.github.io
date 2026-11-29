// Base de datos en un archivo JSON (data/db.json). Simple y suficiente para uso personal.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { config } from './config.js';

const file = path.join(config.dataDir, 'db.json');
let state = { posts: [], accounts: {}, settings: {}, library: [], folders: [] };
if (fs.existsSync(file)) {
  try { state = { posts: [], accounts: {}, settings: {}, library: [], folders: [], ...JSON.parse(fs.readFileSync(file, 'utf8')) }; }
  catch (e) { console.error('db.json dañado, se guarda copia y se empieza de cero', e); fs.copyFileSync(file, file + '.bak-' + Date.now()); }
}

function save() {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(state, null, 2));
  fs.renameSync(tmp, file);
}

export const NETWORKS = ['instagram', 'tiktok', 'youtube'];

export const db = {
  // ---- cuentas ----
  // ---- mudanza: estado completo ----
  dump() { return JSON.parse(JSON.stringify(state)); },
  replaceState(next) {
    state = { posts: [], accounts: {}, settings: {}, library: [], folders: [], ...next };
    save();
  },

  // ---- preferencias ----
  settings() { return state.settings || {}; },
  setSettings(patch) { state.settings = { ...(state.settings || {}), ...patch }; save(); return state.settings; },

  account(net) { return state.accounts[net] || null; },
  setAccount(net, data) { state.accounts[net] = data ? { ...(state.accounts[net] || {}), ...data } : undefined; if (!data) delete state.accounts[net]; save(); },

  // ---- publicaciones ----
  posts() { return state.posts; },
  post(id) { return state.posts.find(p => p.id === id) || null; },
  createPost(data) {
    const post = {
      id: crypto.randomUUID().slice(0, 8),
      createdAt: new Date().toISOString(),
      caption: data.caption || '',
      youtubeTitle: data.youtubeTitle || '',
      media: data.media,            // { file, originalName, mime, size }
      scheduledAt: data.scheduledAt || null, // ISO UTC o null (= pendiente, sin fecha)
      source: data.source || 'app', // 'app' | 'claude'
      tiktok: data.tiktok || null,
      instagram: data.instagram || null,
      libraryId: data.libraryId || null,
      coverImage: data.coverImage || null, // portada en imagen (YouTube) // { trial, graduation, shareToFeed, coverSec, locationId }  // opciones elegidas para TikTok (privacidad, interacciones, divulgación)
      targets: Object.fromEntries(data.networks.map(n => [n, { status: 'esperando' }])),
    };
    state.posts.push(post); save(); return post;
  },
  updatePost(id, patch) {
    const p = this.post(id); if (!p) return null;
    Object.assign(p, patch); save(); return p;
  },
  updateTarget(id, net, patch) {
    const p = this.post(id); if (!p || !p.targets[net]) return null;
    Object.assign(p.targets[net], patch); save(); return p;
  },
  deletePost(id) {
    const i = state.posts.findIndex(p => p.id === id); if (i < 0) return false;
    const [p] = state.posts.splice(i, 1); save();
    this.removeFileIfUnused(p.media?.file);
    return true;
  },

  // ---- biblioteca (videos e imágenes en calidad original) ----
  library() { return state.library || (state.library = []); },
  libItem(id) { return this.library().find(x => x.id === id) || null; },
  addLib(media, source = 'app', folderId = null) {
    const item = { id: crypto.randomUUID().slice(0, 8), addedAt: new Date().toISOString(), source, folderId: folderId || null, kind: media.mime.startsWith('image/') ? 'imagen' : 'video', name: media.originalName || media.file, ...media };
    this.library().unshift(item); save(); return item;
  },
  updateLib(id, patch) { const it = this.libItem(id); if (!it) return null; Object.assign(it, patch); save(); return it; },
  deleteLib(id) {
    const i = this.library().findIndex(x => x.id === id); if (i < 0) return false;
    const [it] = this.library().splice(i, 1); save();
    this.removeFileIfUnused(it.file);
    return true;
  },
  // ---- carpetas de la biblioteca ----
  folders() { return state.folders || (state.folders = []); },
  folder(id) { return this.folders().find(f => f.id === id) || null; },
  folderByName(name) { const n = String(name || '').trim().toLowerCase(); return this.folders().find(f => f.name.toLowerCase() === n) || null; },
  addFolder(name) {
    name = String(name || '').trim().slice(0, 80); if (!name) throw new Error('Poné un nombre para la carpeta');
    const ex = this.folderByName(name); if (ex) return ex;
    const f = { id: crypto.randomUUID().slice(0, 8), name, createdAt: new Date().toISOString() };
    this.folders().push(f); save(); return f;
  },
  renameFolder(id, name) {
    const f = this.folder(id); if (!f) return null;
    name = String(name || '').trim().slice(0, 80); if (!name) throw new Error('Poné un nombre para la carpeta');
    const ex = this.folderByName(name); if (ex && ex.id !== id) throw new Error('Ya existe una carpeta con ese nombre');
    f.name = name; save(); return f;
  },
  deleteFolder(id) {
    const i = this.folders().findIndex(f => f.id === id); if (i < 0) return false;
    this.folders().splice(i, 1);
    for (const it of this.library()) if (it.folderId === id) it.folderId = null; // los archivos quedan "sin carpeta"
    save(); return true;
  },
  moveToFolder(ids, folderId) {
    let n = 0; for (const it of this.library()) if (ids.includes(it.id)) { it.folderId = folderId || null; n++; }
    save(); return n;
  },

  fileInUse(file) {
    return !!file && (state.posts.some(o => o.media?.file === file || o.coverImage?.file === file) || this.library().some(x => x.file === file));
  },
  removeFileIfUnused(file) {
    if (file && !this.fileInUse(file)) fs.rm(path.join(config.mediaDir, file), { force: true }, () => {});
  },
};

// Estado general de una publicación, a partir del estado en cada red
export function postStatus(p) {
  const t = Object.values(p.targets);
  if (t.some(x => x.status === 'publicando')) return 'publicando';
  if (t.length && t.every(x => x.status === 'publicada')) return 'publicada';
  if (t.some(x => x.status === 'error')) return t.some(x => x.status === 'publicada' || x.status === 'manual') ? 'parcial' : 'error';
  if (t.some(x => x.status === 'manual')) return 'manual';
  if (!p.scheduledAt) return 'pendiente';
  return 'programada';
}
