export async function req(url, opts = {}) {
  const res = await fetch(url, opts);
  const text = await res.text();
  let body; try { body = text ? JSON.parse(text) : {}; } catch { body = { raw: text }; }
  if (!res.ok) {
    const msg = body?.error?.message || body?.error_description || body?.error?.code || body?.message || text || res.statusText;
    const err = new Error(`${res.status} ${typeof msg === 'string' ? msg : JSON.stringify(msg)}`);
    err.status = res.status; err.body = body; throw err;
  }
  return { body, res };
}
export const form = (obj) => new URLSearchParams(Object.entries(obj).filter(([, v]) => v !== undefined && v !== null));
export const sleep = (ms) => new Promise(r => setTimeout(r, ms));
