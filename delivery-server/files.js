/**
 * files — archivos subidos.
 *   uploads/public   fotos de platos, logos y portadas → /delivery/files/<nombre> (públicas)
 *   uploads/private  documentos → SOLO por las rutas con sesión (dueño o administrador), nunca con enlace público
 * El tipo se comprueba por el contenido del archivo, no por lo que diga el móvil.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { DB_FILE } = require('./db');
const { err } = require('./util');

const ROOT = process.env.DELIVERY_UPLOADS || path.join(path.dirname(DB_FILE), 'uploads');
const DIRS = { public: path.join(ROOT, 'public'), private: path.join(ROOT, 'private') };
for (const d of Object.values(DIRS)) fs.mkdirSync(d, { recursive: true });
const NAME = /^[0-9]{13}_[0-9a-f]{24}\.(jpg|png|webp|pdf)$/;
const MIME = { '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.pdf': 'application/pdf' };

function kindOf(b) {
  if (b.length > 100) {
    if (b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return '.jpg';
    if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10]))) return '.png';
    if (b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP') return '.webp';
    if (b.toString('latin1', 0, 5) === '%PDF-') return '.pdf';
  }
  return null;
}
/** Guarda el cuerpo binario de una petición → nombre del archivo */
function save(where, body, { pdf = false } = {}) {
  const ext = Buffer.isBuffer(body) ? kindOf(body) : null;
  if (!ext || (ext === '.pdf' && !pdf)) throw err(415, pdf ? 'Solo se admiten fotos (JPG, PNG, WebP) o PDF' : 'Solo se admiten fotos (JPG, PNG, WebP)');
  const name = `${Date.now()}_${crypto.randomBytes(12).toString('hex')}${ext}`;
  fs.writeFileSync(path.join(DIRS[where], name), body);
  return name;
}
function remove(where, name) {
  if (!name || !NAME.test(name)) return;
  try { fs.unlinkSync(path.join(DIRS[where], name)); } catch { /* ya no estaba */ }
}
const exists = (where, name) => NAME.test(String(name || '')) && fs.existsSync(path.join(DIRS[where], name));
const url = (name) => (name ? `/delivery/files/${name}` : null);
/** URL /delivery/files/… que manda la app → nombre (null para quitarla); error si no es una foto subida aquí */
function fromUrl(v, label) {
  if (v === null || v === '') return null;
  const name = String(v).split('/').pop();
  if (url(name) !== String(v) || !exists('public', name)) throw err(400, `"${label}": sube la foto otra vez`);
  return name;
}
function sendPrivate(res, name) {
  if (!exists('private', name)) throw err(404, 'Archivo no encontrado');
  res.set({ 'Content-Type': MIME[path.extname(name)], 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'inline' });
  fs.createReadStream(path.join(DIRS.private, name)).pipe(res);
}
module.exports = { save, remove, exists, url, fromUrl, sendPrivate, DIRS };
