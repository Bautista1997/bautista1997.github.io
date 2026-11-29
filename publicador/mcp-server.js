// Conector MCP: le da a Claude herramientas para mandar publicaciones a tu app.
// La app (npm start) tiene que estar abierta en http://localhost:3000.
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { config } from './lib/config.js';

const API = (process.env.PUBLICADOR_URL || `http://127.0.0.1:${config.port}`).replace(/\/+$/, '');
const REMOTE = !/^http:\/\/(127\.0\.0\.1|localhost)(:|\/|$)/.test(API); // Publicador en la nube
const AUTH = process.env.PUBLICADOR_CLAVE ? { Authorization: `Bearer ${process.env.PUBLICADOR_CLAVE}` } : {};
// Arma el archivo para subir sin cargarlo entero en memoria
async function fileBlob(p, type) { return fs.openAsBlob ? await fs.openAsBlob(p, { type }) : new Blob([fs.readFileSync(p)], { type }); }
const MIME = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };

// Si la app está cerrada, la arranca en segundo plano (sin ventana)
let starting = null;
async function startApp() {
  starting ||= (async () => {
    const dir = path.dirname(fileURLToPath(import.meta.url));
    fs.mkdirSync(path.join(dir, 'data'), { recursive: true });
    const log = fs.openSync(path.join(dir, 'data', 'app.log'), 'a');
    spawn(process.execPath, ['server.js'], { cwd: dir, detached: true, windowsHide: true, stdio: ['ignore', log, log] }).unref();
    for (let i = 0; i < 40; i++) { await new Promise(r => setTimeout(r, 500)); try { await fetch(API + '/api/status'); return; } catch {} }
    throw new Error('No pude arrancar la app del Publicador. Abrila desde el ícono del escritorio.');
  })();
  try { await starting; } finally { starting = null; }
}

async function call(p, opts = {}) {
  let r;
  opts = { ...opts, headers: { ...(opts.headers || {}), ...AUTH } };
  try { r = await fetch(API + p, opts); }
  catch {
    if (REMOTE) throw new Error(`No me pude conectar con tu Publicador en la nube (${API}). Revisá tu conexión a internet.`);
    await startApp();
    try { r = await fetch(API + p, opts); }
    catch { throw new Error(`No encuentro la app en ${API}. Abrila desde el ícono "Publicador" del escritorio.`); }
  }
  const body = await r.json().catch(() => ({}));
  if (r.status === 401) throw new Error('La clave del Publicador en la nube no es correcta (PUBLICADOR_CLAVE en la configuración de Claude).');
  if (!r.ok) throw new Error(body.error || r.statusText);
  return body;
}
const out = (obj) => ({ content: [{ type: 'text', text: typeof obj === 'string' ? obj : JSON.stringify(obj, null, 2) }] });
const fail = (e) => ({ isError: true, content: [{ type: 'text', text: e.message }] });
const brief = (p) => ({
  id: p.id, estado: p.status, fecha: p.scheduledAt, texto: p.caption.split('\n')[0].slice(0, 80), instagram: p.instagram,
  redes: Object.fromEntries(Object.entries(p.targets).map(([n, t]) => [n, { estado: t.status, url: t.url, error: t.error, nota: t.note, metricas: t.metrics }])),
});

// Combina las opciones de Instagram pedidas con las predeterminadas de la app
async function igOptions(a, base = null) {
  const touched = ['instagram_prueba', 'portada_segundo', 'compartir_auto', 'ubicacion_id'].some(k => a[k] !== undefined);
  if (!touched) return null;
  const def = base || (await call('/api/settings').catch(() => ({}))).igDefaults || {};
  const o = { ...def };
  if (a.instagram_prueba !== undefined) o.trial = a.instagram_prueba;
  if (a.compartir_auto !== undefined) o.graduation = a.compartir_auto ? 'SS_PERFORMANCE' : 'MANUAL';
  if (a.portada_segundo !== undefined) o.coverSec = a.portada_segundo;
  if (a.ubicacion_id !== undefined) o.locationId = a.ubicacion_id || null;
  return o;
}
const NET = z.enum(['instagram', 'tiktok', 'youtube']);
// TikTok: estas opciones las elige la persona (TikTok exige que no haya valores por defecto). Preguntale antes de usarlas.
const TT_FIELDS = {
  tiktok_privacidad: z.enum(['PUBLIC_TO_EVERYONE', 'MUTUAL_FOLLOW_FRIENDS', 'FOLLOWER_OF_CREATOR', 'SELF_ONLY']).optional().describe('Quién puede ver el video en TikTok. Obligatorio si se publica en TikTok en modo directo. Preguntale al usuario; no lo asumas'),
  tiktok_comentarios: z.boolean().optional().describe('Permitir comentarios en TikTok (preguntale al usuario)'),
  tiktok_duo: z.boolean().optional().describe('Permitir dúos en TikTok (preguntale al usuario)'),
  tiktok_stitch: z.boolean().optional().describe('Permitir stitch en TikTok (preguntale al usuario)'),
  tiktok_contenido_comercial: z.enum(['no', 'mi_marca', 'marca_de_terceros', 'ambos']).optional().describe('Si el video promociona algo: mi_marca = contenido promocional propio; marca_de_terceros = colaboración pagada'),
};
function ttOptions(a) {
  if (!a.tiktok_privacidad) return null;
  const c = a.tiktok_contenido_comercial || 'no';
  return { privacy: a.tiktok_privacidad, allowComment: !!a.tiktok_comentarios, allowDuet: !!a.tiktok_duo, allowStitch: !!a.tiktok_stitch, brandOrganic: c === 'mi_marca' || c === 'ambos', brandContent: c === 'marca_de_terceros' || c === 'ambos' };
}
const IG_FIELDS = {
  instagram_prueba: z.boolean().optional().describe('true = reel de prueba (solo para no seguidores); false = reel normal'),
  compartir_auto: z.boolean().optional().describe('Reels de prueba: true = compartir con seguidores automáticamente si funciona bien; false = lo decide el usuario'),
  portada_segundo: z.number().min(0).optional().describe('Segundo del video usado como portada en Instagram'),
  ubicacion_id: z.string().optional().describe('ID numérico de un lugar de Facebook para la ubicación ("" para quitarla)'),
};

const server = new McpServer({ name: 'publicador', version: '1.5.0' });

server.registerTool('crear_publicacion', {
  description: 'Programa un video (o imagen) para publicarlo en Instagram, TikTok y/o YouTube. Si no se da fecha, queda como "pendiente" para programarla después. Las fechas sin zona horaria se toman en la hora local de la computadora.',
  inputSchema: {
    biblioteca_id: z.string().optional().describe('ID de un video/imagen de la biblioteca del Publicador (ver listar_biblioteca). Es la opción recomendada'),
    portada_id: z.string().optional().describe('ID de una imagen de la biblioteca para usar como portada (se aplica en YouTube)'),
    archivo: z.string().optional().describe('Ruta local del video/imagen en esta computadora'),
    url: z.string().url().optional().describe('URL pública del video/imagen (si no hay archivo local)'),
    texto: z.string().describe('Texto / caption de la publicación, con hashtags'),
    redes: z.array(z.enum(['instagram', 'tiktok', 'youtube'])).min(1).describe('Redes a las que se publica'),
    fecha: z.string().optional().describe('Fecha y hora de publicación, ej. 2026-12-01T18:00 (hora local) o con zona. Omitir = pendiente'),
    titulo_youtube: z.string().max(100).optional().describe('Título para YouTube (si no, se usa la primera línea del texto)'),
    instagram_prueba: z.boolean().optional().describe('true = publicar en Instagram como reel de prueba (solo para no seguidores). Si se omite, se usa la opción predeterminada de la app'),
    portada_segundo: z.number().min(0).optional().describe('Segundo del video que se usa como portada en Instagram'),
    compartir_auto: z.boolean().optional().describe('Solo reels de prueba: true = Instagram lo comparte con los seguidores si funciona bien; false = lo decide el usuario'),
    ubicacion_id: z.string().optional().describe('ID numérico de un lugar de Facebook para la ubicación en Instagram'),
    ...TT_FIELDS,
  },
}, async (a) => {
  try {
    const fd = new FormData();
    if (a.portada_id) fd.append('coverId', a.portada_id);
    if (a.biblioteca_id) fd.append('libraryId', a.biblioteca_id);
    else if (a.archivo) {
      if (!fs.existsSync(a.archivo)) throw new Error(`No existe el archivo ${a.archivo}`);
      const ext = path.extname(a.archivo).toLowerCase();
      fd.append('file', await fileBlob(a.archivo, MIME[ext] || 'application/octet-stream'), path.basename(a.archivo));
    } else if (a.url) fd.append('mediaUrl', a.url);
    else throw new Error('Pasame "biblioteca_id", "archivo" (ruta local) o "url"');
    fd.append('caption', a.texto);
    fd.append('networks', a.redes.join(','));
    if (a.fecha) fd.append('scheduledAt', new Date(a.fecha).toISOString());
    if (a.titulo_youtube) fd.append('youtubeTitle', a.titulo_youtube);
    const ig = await igOptions(a);
    if (ig) fd.append('instagram', JSON.stringify(ig));
    const tt = ttOptions(a); if (tt) fd.append('tiktok', JSON.stringify(tt));
    fd.append('source', 'claude');
    const p = await call('/api/posts', { method: 'POST', body: fd });
    return out({ creada: brief(p) });
  } catch (e) { return fail(e); }
});

server.registerTool('listar_publicaciones', {
  description: 'Lista las publicaciones de la app. Estados: pendiente (sin fecha), programada, publicando, manual (falta subirla a mano a TikTok), publicada, parcial, error.',
  inputSchema: {
    estado: z.enum(['pendiente', 'programada', 'publicando', 'manual', 'publicada', 'parcial', 'error']).optional(),
    limite: z.number().int().min(1).max(200).optional(),
  },
}, async ({ estado, limite = 50 }) => {
  try {
    const all = await call('/api/posts');
    return out(all.filter(p => !estado || p.status === estado).slice(0, limite).map(brief));
  } catch (e) { return fail(e); }
});

server.registerTool('reprogramar_publicacion', {
  description: 'Edita una publicación que todavía no salió: fecha, texto, título de YouTube, redes y opciones de Instagram (reel de prueba o normal, compartir automático, portada, ubicación).',
  inputSchema: {
    id: z.string(),
    fecha: z.string().optional().describe('Nueva fecha/hora; "ninguna" la deja pendiente'),
    texto: z.string().optional(),
    titulo_youtube: z.string().optional(),
    redes: z.array(NET).optional(),
    ...IG_FIELDS,
    ...TT_FIELDS,
  },
}, async (a) => {
  try {
    const body = {};
    const tt = ttOptions(a); if (tt) body.tiktok = tt;
    const actual = (await call('/api/posts')).find(p => p.id === a.id);
    if (!actual) throw new Error(`No existe la publicación ${a.id}`);
    const ig = await igOptions(a, actual.instagram || (await call('/api/settings').catch(() => ({}))).igDefaults || {});
    if (ig) body.instagram = ig;
    if (a.fecha !== undefined) body.scheduledAt = a.fecha === 'ninguna' ? null : new Date(a.fecha).toISOString();
    if (a.texto !== undefined) body.caption = a.texto;
    if (a.titulo_youtube !== undefined) body.youtubeTitle = a.titulo_youtube;
    if (a.redes) body.networks = a.redes;
    return out(brief(await call(`/api/posts/${a.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })));
  } catch (e) { return fail(e); }
});

server.registerTool('programar_varias', {
  description: 'Programa muchos videos de una vez, espaciados en el tiempo (por ejemplo "uno por día a las 19"). Recibe una lista de archivos/links o una carpeta local. Usa las opciones de Instagram indicadas o las predeterminadas de la app.',
  inputSchema: {
    videos: z.array(z.object({
      biblioteca_id: z.string().optional().describe('ID de un video de la biblioteca (recomendado)'),
      portada_id: z.string().optional().describe('ID de una imagen de la biblioteca como portada (YouTube)'),
      archivo: z.string().optional().describe('Ruta local del video'),
      url: z.string().url().optional().describe('Link público (Google Drive, Dropbox o directo)'),
      texto: z.string().optional().describe('Texto/caption de este video'),
      titulo_youtube: z.string().max(100).optional(),
      portada_segundo: z.number().min(0).optional(),
    })).optional().describe('Lista de videos en el orden en que se publican'),
    biblioteca_ids: z.array(z.string()).optional().describe('Alternativa: IDs de videos de la biblioteca, en orden'),
    carpeta_biblioteca: z.string().optional().describe('Alternativa: programar los videos de esta carpeta de la biblioteca (por defecto solo los que todavía no se usaron)'),
    incluir_usados: z.boolean().optional().describe('Con carpeta_biblioteca: true = incluir también los ya programados'),
    carpeta: z.string().optional().describe('Alternativa: carpeta local; se programan todos los videos que tenga, en orden alfabético'),
    texto_comun: z.string().optional().describe('Texto para los videos que no tengan uno propio'),
    redes: z.array(NET).min(1),
    inicio: z.string().describe('Fecha y hora de la primera publicación, ej. 2026-12-01T19:00 (hora local)'),
    cada_dias: z.number().min(0).optional().describe('Días entre publicaciones (1 = uno por día, 7 = uno por semana)'),
    cada_horas: z.number().min(0).optional().describe('Horas entre publicaciones (se suma a cada_dias)'),
    ...IG_FIELDS,
    ...TT_FIELDS,
  },
}, async (a) => {
  try {
    let items = a.videos || [];
    if (a.biblioteca_ids) items = items.concat(a.biblioteca_ids.map(id => ({ biblioteca_id: id })));
    if (a.carpeta_biblioteca) {
      const cf = a.carpeta_biblioteca.trim().toLowerCase();
      const r = await call('/api/library');
      const vids = r.items.filter(i => i.kind === 'video' && (i.folderName || '').toLowerCase() === cf && (a.incluir_usados || !i.usos))
        .sort((x, y) => x.name.localeCompare(y.name, 'es', { numeric: true }));
      if (!vids.length) throw new Error(`No hay videos ${a.incluir_usados ? '' : 'sin usar '}en la carpeta "${a.carpeta_biblioteca}"`);
      items = items.concat(vids.map(i => ({ biblioteca_id: i.id })));
    }
    if (a.carpeta) {
      if (!fs.existsSync(a.carpeta)) throw new Error(`No existe la carpeta ${a.carpeta}`);
      items = items.concat(fs.readdirSync(a.carpeta).filter(f => /\.(mp4|mov|m4v|webm)$/i.test(f)).sort((x, y) => x.localeCompare(y, 'es', { numeric: true })).map(f => ({ archivo: path.join(a.carpeta, f) })));
    }
    if (!items.length) throw new Error('No hay videos para programar');
    const stepMs = ((a.cada_dias ?? (a.cada_horas ? 0 : 1)) * 24 + (a.cada_horas || 0)) * 3600e3;
    const start = new Date(a.inicio); if (isNaN(start)) throw new Error('Fecha de inicio inválida');
    const igBase = await igOptions(a);
    const hechas = [], errores = [];
    for (const [i, v] of items.entries()) {
      try {
        const fd = new FormData();
        if (v.portada_id) fd.append('coverId', v.portada_id);
        if (v.biblioteca_id) fd.append('libraryId', v.biblioteca_id);
        else if (v.archivo) {
          if (!fs.existsSync(v.archivo)) throw new Error(`No existe ${v.archivo}`);
          fd.append('file', await fileBlob(v.archivo, MIME[path.extname(v.archivo).toLowerCase()] || 'video/mp4'), path.basename(v.archivo));
        } else if (v.url) fd.append('mediaUrl', v.url);
        else throw new Error('Falta archivo o url');
        fd.append('caption', v.texto ?? a.texto_comun ?? '');
        fd.append('networks', a.redes.join(','));
        fd.append('scheduledAt', new Date(start.getTime() + i * stepMs).toISOString());
        if (v.titulo_youtube) fd.append('youtubeTitle', v.titulo_youtube);
        let ig = igBase;
        if (v.portada_segundo !== undefined) ig = { ...(ig || (await call('/api/settings').catch(() => ({}))).igDefaults || {}), coverSec: v.portada_segundo };
        if (ig) fd.append('instagram', JSON.stringify(ig));
        const tt = ttOptions(a); if (tt) fd.append('tiktok', JSON.stringify(tt));
        fd.append('source', 'claude');
        const p = await call('/api/posts', { method: 'POST', body: fd });
        hechas.push({ id: p.id, fecha: p.scheduledAt, video: v.biblioteca_id || v.archivo || v.url });
      } catch (e) { errores.push({ video: v.biblioteca_id || v.archivo || v.url, error: e.message }); }
    }
    return out({ programadas: hechas.length, publicaciones: hechas, errores });
  } catch (e) { return fail(e); }
});

server.registerTool('subir_a_biblioteca', {
  description: 'Guarda videos o imágenes (portadas) en la biblioteca del Publicador, en su calidad original (se copian tal cual, sin recomprimir). Acepta un archivo, una carpeta completa o un link directo/Google Drive/Dropbox. Devuelve los IDs para programarlos después. Alternativa: guardar el archivo en la carpeta de entrada de la biblioteca (ver listar_biblioteca) y se importa solo.',
  inputSchema: {
    archivo: z.string().optional().describe('Ruta local de un video o imagen'),
    carpeta: z.string().optional().describe('Ruta local de una carpeta: se importan todos sus videos e imágenes'),
    url: z.string().url().optional().describe('Link público a un video o imagen'),
    carpeta_biblioteca: z.string().optional().describe('Nombre de la carpeta de la biblioteca donde guardarlos (se crea si no existe), ej. "Pokémon" o "29-11"'),
  },
}, async (a) => {
  try {
    if (REMOTE && !a.url) {
      // Publicador en la nube: se suben los archivos desde esta compu, de a uno
      const src = a.archivo || a.carpeta; if (!src) throw new Error('Pasame "archivo", "carpeta" o "url"');
      if (!fs.existsSync(src)) throw new Error(`No existe: ${src}`);
      const files = fs.statSync(src).isDirectory()
        ? fs.readdirSync(src).filter(f => MIME[path.extname(f).toLowerCase()]).sort((x, y) => x.localeCompare(y, 'es', { numeric: true })).map(f => path.join(src, f))
        : [src];
      const guardados = [], errores = [];
      for (const f of files) {
        try {
          const fd = new FormData();
          fd.append('files', await fileBlob(f, MIME[path.extname(f).toLowerCase()]), path.basename(f));
          fd.append('source', 'claude');
          if (a.carpeta_biblioteca) fd.append('folderName', a.carpeta_biblioteca);
          const r = await call('/api/library', { method: 'POST', body: fd });
          for (const i of r.items) guardados.push({ id: i.id, tipo: i.kind, nombre: i.name, mb: +(i.size / 1048576).toFixed(1) });
        } catch (e) { errores.push({ archivo: f, error: e.message }); }
      }
      return out({ guardados, errores });
    }
    const body = a.url ? { url: a.url } : { path: a.archivo || a.carpeta };
    if (a.carpeta_biblioteca) body.folderName = a.carpeta_biblioteca;
    if (!body.url && !body.path) throw new Error('Pasame "archivo", "carpeta" o "url"');
    const r = await call('/api/library/import', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    return out({ guardados: r.items.map(i => ({ id: i.id, tipo: i.kind, nombre: i.name, mb: +(i.size / 1048576).toFixed(1) })), errores: r.errores });
  } catch (e) { return fail(e); }
});

server.registerTool('listar_biblioteca', {
  description: 'Lista los videos e imágenes de la biblioteca del Publicador (con su ID, tipo, tamaño y cuántas publicaciones los usan). También indica la carpeta de entrada donde se pueden guardar archivos para que se importen solos.',
  inputSchema: {
    tipo: z.enum(['video', 'imagen']).optional(),
    sin_usar: z.boolean().optional().describe('true = solo los que todavía no se programaron'),
    carpeta_biblioteca: z.string().optional().describe('Solo los de esta carpeta de la biblioteca ("sin carpeta" para los que no tienen)'),
  },
}, async ({ tipo, sin_usar, carpeta_biblioteca }) => {
  try {
    const r = await call('/api/library');
    const cf = carpeta_biblioteca?.trim().toLowerCase();
    const items = r.items.filter(i => (!tipo || i.kind === tipo) && (!sin_usar || !i.usos) && (!cf || (cf === 'sin carpeta' ? !i.folderId : (i.folderName || '').toLowerCase() === cf)));
    return out({ carpeta_de_entrada: r.carpeta, nota: 'Si guardás un archivo en una subcarpeta de la carpeta de entrada, entra a la carpeta de la biblioteca con ese nombre.', carpetas: r.folders.map(f => ({ nombre: f.name, archivos: f.count })), total: items.length, items: items.map(i => ({ id: i.id, tipo: i.kind, nombre: i.name, carpeta: i.folderName, mb: +(i.size / 1048576).toFixed(1), usos: i.usos, agregado: i.addedAt, notas: i.notes })) });
  } catch (e) { return fail(e); }
});

server.registerTool('carpetas_biblioteca', {
  description: 'Organiza la biblioteca en carpetas: crear, renombrar o borrar una carpeta, o mover archivos a una carpeta. Al borrar una carpeta, sus archivos quedan "sin carpeta" (no se borran).',
  inputSchema: {
    accion: z.enum(['crear', 'renombrar', 'borrar', 'mover']),
    carpeta: z.string().optional().describe('Nombre de la carpeta (para crear/renombrar/borrar/mover). Para mover a "sin carpeta", dejalo vacío'),
    nuevo_nombre: z.string().optional().describe('Solo para renombrar'),
    ids: z.array(z.string()).optional().describe('Solo para mover: IDs de archivos de la biblioteca'),
  },
}, async ({ accion, carpeta, nuevo_nombre, ids }) => {
  try {
    const folders = await call('/api/folders');
    const find = () => { const f = folders.find(x => x.name.toLowerCase() === String(carpeta || '').trim().toLowerCase()); if (!f) throw new Error(`No existe la carpeta "${carpeta}"`); return f; };
    const J = { 'Content-Type': 'application/json' };
    if (accion === 'crear') return out(await call('/api/folders', { method: 'POST', headers: J, body: JSON.stringify({ name: carpeta }) }));
    if (accion === 'renombrar') return out(await call(`/api/folders/${find().id}`, { method: 'PATCH', headers: J, body: JSON.stringify({ name: nuevo_nombre }) }));
    if (accion === 'borrar') { await call(`/api/folders/${find().id}`, { method: 'DELETE' }); return out(`Carpeta "${carpeta}" borrada; sus archivos quedaron sin carpeta.`); }
    if (!ids?.length) throw new Error('Pasame los IDs a mover');
    return out(await call('/api/library/move', { method: 'POST', headers: J, body: JSON.stringify({ ids, folderName: carpeta || '' }) }));
  } catch (e) { return fail(e); }
});

server.registerTool('borrar_de_biblioteca', {
  description: 'Saca un archivo de la biblioteca. Si alguna publicación lo usa, la publicación lo conserva.',
  inputSchema: { id: z.string() },
}, async ({ id }) => { try { await call(`/api/library/${id}`, { method: 'DELETE' }); return out(`Borrado de la biblioteca: ${id}`); } catch (e) { return fail(e); } });

server.registerTool('editar_varias', {
  description: 'Aplica un cambio a varias publicaciones que todavía no salieron: mover fecha N días, cambiar la hora, agregar/quitar una red, dejarlas sin fecha, publicarlas ya o borrarlas. Para cambiar opciones de Instagram de varias, usá reprogramar_publicacion en cada una.',
  inputSchema: {
    ids: z.array(z.string()).min(1),
    accion: z.enum(['mover_dias', 'cambiar_hora', 'agregar_red', 'quitar_red', 'sin_fecha', 'publicar_ahora', 'borrar']),
    valor: z.union([z.string(), z.number()]).optional().describe('mover_dias: número de días (negativo adelanta); cambiar_hora: "HH:MM"; agregar_red/quitar_red: instagram, tiktok o youtube'),
  },
}, async ({ ids, accion, valor }) => {
  try {
    const action = { mover_dias: 'shiftDays', cambiar_hora: 'setTime', agregar_red: 'addNet', quitar_red: 'removeNet', sin_fecha: 'clearDate', publicar_ahora: 'publishNow', borrar: 'delete' }[accion];
    return out(await call('/api/posts/bulk', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ids, action, value: valor }) }));
  } catch (e) { return fail(e); }
});

server.registerTool('configurar_instagram', {
  description: 'Cambia las opciones predeterminadas de Instagram de la app (se aplican a todo lo que se programe sin indicar otra cosa): reel de prueba o normal, compartir automático, ubicación.',
  inputSchema: {
    instagram_prueba: z.boolean().optional(),
    compartir_auto: z.boolean().optional(),
    ubicacion_id: z.string().optional(),
  },
}, async (a) => {
  try {
    const cur = (await call('/api/settings')).igDefaults || {};
    const o = await igOptions(a, cur) || cur;
    return out((await call('/api/settings/instagram', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(o) })).igDefaults);
  } catch (e) { return fail(e); }
});

server.registerTool('publicar_ahora', {
  description: 'Publica ya mismo una publicación (o reintenta las redes que dieron error).',
  inputSchema: { id: z.string() },
}, async ({ id }) => { try { return out(brief(await call(`/api/posts/${id}/publish-now`, { method: 'POST' }))); } catch (e) { return fail(e); } });

server.registerTool('borrar_publicacion', {
  description: 'Borra una publicación de la app (no la borra de las redes si ya salió).',
  inputSchema: { id: z.string() },
}, async ({ id }) => { try { await call(`/api/posts/${id}`, { method: 'DELETE' }); return out(`Borrada ${id}`); } catch (e) { return fail(e); } });

server.registerTool('ver_analiticas', {
  description: 'Alcance, vistas e interacciones por red y las publicaciones con más alcance. Opcionalmente actualiza las métricas antes.',
  inputSchema: { dias: z.number().int().min(1).max(365).optional(), actualizar: z.boolean().optional() },
}, async ({ dias = 30, actualizar = false }) => {
  try {
    if (actualizar) await call('/api/metrics/refresh', { method: 'POST' });
    return out(await call(`/api/analytics?days=${dias}`));
  } catch (e) { return fail(e); }
});

server.registerTool('estado_cuentas', {
  description: 'Qué redes están conectadas a la app.',
  inputSchema: {},
}, async () => { try { return out((await call('/api/status')).accounts); } catch (e) { return fail(e); } });

await server.connect(new StdioServerTransport());
