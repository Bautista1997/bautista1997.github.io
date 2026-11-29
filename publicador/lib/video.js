// Revisa un video y, si Instagram no lo va a aceptar, hace una copia compatible en alta calidad.
// El archivo original no se toca.
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { config } from './config.js';

const run = promisify(execFile);
let FFMPEG = null, FFPROBE = null;
// Busca el conversor: el indicado en .env, el que viene con la app o el instalado en el sistema (celular con Termux)
function onPath(name) {
  for (const d of String(process.env.PATH || '').split(path.delimiter)) {
    for (const ext of process.platform === 'win32' ? ['.exe', ''] : ['']) {
      const f = path.join(d, name + ext); try { if (fs.statSync(f).isFile()) return f; } catch {}
    }
  }
  return '';
}
const usable = (f) => { try { return !!f && fs.statSync(f).isFile(); } catch { return false; } };
async function tools() {
  if (FFMPEG === null) {
    let a = process.env.FFMPEG_PATH || '', b = process.env.FFPROBE_PATH || '';
    if (!usable(a)) { try { a = (await import('ffmpeg-static')).default; } catch { a = ''; } }
    if (!usable(b)) { try { b = (await import('ffprobe-static')).default.path; } catch { b = ''; } }
    if (!usable(a) || process.platform === 'android') a = process.env.FFMPEG_PATH || onPath('ffmpeg');
    if (!usable(b) || process.platform === 'android') b = process.env.FFPROBE_PATH || onPath('ffprobe');
    FFMPEG = usable(a) ? a : ''; FFPROBE = usable(b) ? b : '';
  }
  return { ffmpeg: FFMPEG, ffprobe: FFPROBE };
}
const PRESET = process.env.FFMPEG_PRESET || 'medium'; // en el celular conviene "veryfast"

export async function probe(file) {
  const { ffprobe } = await tools(); if (!ffprobe) return null;
  const { stdout } = await run(ffprobe, ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,pix_fmt,width,height,r_frame_rate,sample_rate:format=duration,format_name,bit_rate', '-of', 'json', file], { maxBuffer: 10 * 1024 * 1024 });
  const j = JSON.parse(stdout);
  const v = j.streams.find(s => s.codec_type === 'video'), a = j.streams.find(s => s.codec_type === 'audio');
  const [n, d] = String(v?.r_frame_rate || '30/1').split('/').map(Number);
  return { video: v, audio: a, fps: d ? n / d : 30, duration: Number(j.format?.duration) || 0, format: j.format?.format_name || '', bitrate: Number(j.format?.bit_rate) || 0 };
}

// Motivos por los que Instagram podría rechazarlo (lista vacía = está bien)
export function igProblems(info) {
  if (!info?.video) return ['no se pudo leer el video'];
  const v = info.video, p = [];
  if (v.codec_name !== 'h264') p.push(`códec ${v.codec_name} (Instagram pide H.264)`);
  if (v.pix_fmt && v.pix_fmt !== 'yuv420p') p.push(`color ${v.pix_fmt} (Instagram pide yuv420p)`);
  if (info.fps > 60.5 || info.fps < 23) p.push(`${Math.round(info.fps)} cuadros por segundo (Instagram pide entre 23 y 60)`);
  if (Math.max(v.width, v.height) > 1920) p.push(`resolución ${v.width}×${v.height} (máximo 1920)`);
  if (!info.audio) p.push('sin pista de audio');
  else if (info.audio.codec_name !== 'aac') p.push(`audio ${info.audio.codec_name} (Instagram pide AAC)`);
  if (!/mp4|mov/.test(info.format)) p.push(`formato ${info.format}`);
  if (info.bitrate > 25e6) p.push('calidad demasiado pesada (más de 25 Mbps)');
  return p;
}

// Devuelve la ruta del archivo a subir: el original si está bien, o una copia convertida (se guarda para reintentos)
export async function igCompatible(file) {
  const { ffmpeg } = await tools();
  if (!ffmpeg) return { path: file, note: null };
  let info;
  try { info = await probe(file); } catch { return { path: file, note: null }; }
  const problems = igProblems(info);
  if (!problems.length) return { path: file, note: null };
  const out = path.join(config.mediaDir, 'ig-' + path.basename(file, path.extname(file)) + '.mp4');
  if (!fs.existsSync(out)) {
    const v = info.video;
    const fps = info.fps > 60.5 ? 60 : info.fps < 23 ? 30 : null;
    const vf = [`scale='if(gt(iw,ih),min(1920,iw),-2)':'if(gt(iw,ih),-2,min(1920,ih))'`, 'format=yuv420p'];
    const args = ['-y', '-i', file];
    if (!info.audio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=48000');
    args.push('-map', '0:v:0', '-map', info.audio ? '0:a:0' : '1:a:0',
      '-c:v', 'libx264', '-preset', PRESET, '-crf', '18', '-profile:v', 'high', '-level', '4.2', '-vf', vf.join(','),
      ...(fps ? ['-r', String(fps)] : []),
      '-c:a', 'aac', '-b:a', '192k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', out + '.part.mp4');
    await run(ffmpeg, args, { maxBuffer: 50 * 1024 * 1024, timeout: 30 * 60e3 });
    fs.renameSync(out + '.part.mp4', out);
    void v;
  }
  return { path: out, note: `Convertido para Instagram (${problems.join(', ')}).` };
}

// Conversión forzada al formato más estándar para Instagram (se usa si Instagram rechazó el video aunque pareciera estar bien)
export async function igNormalize(file) {
  const { ffmpeg } = await tools();
  if (!ffmpeg) throw new Error('Falta el conversor de video. Ejecutá "actualizar" en la carpeta del Publicador.');
  const out = path.join(config.mediaDir, 'ign-' + path.basename(file, path.extname(file)) + '.mp4');
  if (fs.existsSync(out)) return out;
  let info = null; try { info = await probe(file); } catch {}
  const args = ['-y', '-i', file];
  if (!info?.audio) args.push('-f', 'lavfi', '-i', 'anullsrc=channel_layout=stereo:sample_rate=44100');
  args.push('-map', '0:v:0', '-map', info?.audio ? '0:a:0' : '1:a:0',
    '-vf', "scale='min(1080,iw)':'min(1920,ih)':force_original_aspect_ratio=decrease,scale=trunc(iw/2)*2:trunc(ih/2)*2,fps=30,format=yuv420p",
    '-c:v', 'libx264', '-preset', PRESET, '-crf', '20', '-maxrate', '8M', '-bufsize', '16M', '-profile:v', 'high', '-level', '4.1', '-g', '60',
    '-c:a', 'aac', '-b:a', '128k', '-ar', '44100', '-ac', '2', '-shortest',
    '-map_metadata', '-1', '-movflags', '+faststart', out + '.part.mp4');
  await run(ffmpeg, args, { maxBuffer: 50 * 1024 * 1024, timeout: 30 * 60e3 });
  fs.renameSync(out + '.part.mp4', out);
  return out;
}

// Miniatura liviana (JPG de 240 px) de un video o imagen, generada una sola vez
const thumbQueue = []; let thumbBusy = 0;
export function makeThumb(src, out, isImage) {
  return new Promise((resolve, reject) => {
    thumbQueue.push(async () => {
      try {
        const { ffmpeg } = await tools(); if (!ffmpeg) throw new Error('sin conversor');
        const args = isImage ? ['-y', '-i', src] : ['-y', '-ss', '0.5', '-i', src];
        args.push('-frames:v', '1', '-vf', 'scale=240:-2', '-q:v', '5', out + '.part.jpg');
        await run(ffmpeg, args, { timeout: 60e3 });
        fs.renameSync(out + '.part.jpg', out); resolve(out);
      } catch (e) { reject(e); }
    });
    pump();
  });
}
function pump() {
  while (thumbBusy < 2 && thumbQueue.length) {
    const job = thumbQueue.shift(); thumbBusy++;
    job().finally(() => { thumbBusy--; pump(); });
  }
}
