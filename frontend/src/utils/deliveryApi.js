/**
 * deliveryApi — cliente de Comida a domicilio (delivery-server): /delivery/api/{app,business}/…
 * Usa la sesión de OldFace (no hay un segundo login).
 *
 *   deliveryApi(path, { method, body, raw })  → JSON (raw: Blob que se sube tal cual)
 *   uploadPhoto(id, file, max) → url · uploadDocument(base, tipo, caducidad, file) · documentBlob(base, docId)
 *   money(céntimos, moneda) · parseMoney("12,50") → 1250 · centsToText(1250) → "12,50"
 */
import { useAuthStore } from '../store/authStore';
import { getRtcToken } from './rtcClient';
import { scaleImage } from './social';
import { tr, LOCALE } from '../i18n';

const BACKEND = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
// En producción vive en el mismo dominio (/delivery/…); VITE_DELIVERY_URL solo para desarrollo local
const ORIGIN = import.meta.env.VITE_DELIVERY_URL || new URL(BACKEND).origin;
const API = `${ORIGIN}/delivery/api`;

export const deliveryUrl = (p) => (!p || /^(https?|data|blob):/.test(p) ? p : `${ORIGIN}${p}`);

async function request(path, { method = 'GET', body, raw, retried } = {}) {
  const user = useAuthStore.getState().user;
  if (!user?.id) throw new Error(tr('Inicia sesión en OldFace'));
  const token = await getRtcToken(user.id, { force: !!retried });
  let res;
  try {
    res = await fetch(`${API}${path}`, {
      method,
      headers: { Authorization: `Bearer ${token}`, ...(raw ? { 'Content-Type': raw.type || 'application/octet-stream' } : body ? { 'Content-Type': 'application/json' } : {}) },
      body: raw || (body ? JSON.stringify(body) : undefined),
    });
  } catch { throw new Error(tr('Error de conexión')); }
  if (res.status === 401 && !retried) return request(path, { method, body, raw, retried: true });
  // Una página web en lugar de datos: el servidor de comida no está en marcha
  if (res.ok && (res.headers.get('content-type') || '').includes('text/html')) throw Object.assign(new Error(tr('Este servicio no está disponible ahora. Inténtalo más tarde.')), { status: 503, data: {} });
  if (res.ok) return res;
  const data = await res.json().catch(() => ({}));
  throw Object.assign(new Error(data.error ? tr(data.error) : tr('Error de conexión')), { status: res.status, data });
}
export const deliveryApi = async (path, opts) => (await request(path, opts)).json();

/** Foto de plato, logo o portada → JPEG reducido → URL */
export async function uploadPhoto(id, file, max = 1200) {
  return (await deliveryApi(`/business/${id}/photos`, { method: 'POST', raw: await scaleImage(file, max, 0.85) })).url;
}
/** Documento privado (base: /business/:id o /rider): las fotos se reducen (que se lea bien) y los PDF van tal cual */
export async function uploadDocument(base, type, expires, file) {
  const pdf = file.type === 'application/pdf';
  if (pdf && file.size > 12 * 1024 * 1024) throw new Error(tr('El archivo es demasiado grande (máximo 12 MB)'));
  const raw = pdf ? file : await scaleImage(file, 2200, 0.88);
  return deliveryApi(`${base}/documents?${new URLSearchParams({ type, expires: expires || '' })}`, { method: 'POST', raw });
}
export const documentBlob = async (base, docId) => (await request(`${base}/documents/${docId}`)).blob();

export function money(cents, currency = 'EUR') {
  const n = (Number(cents) || 0) / 100;
  if (currency === 'VES') return `Bs ${new Intl.NumberFormat(LOCALE, { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(n)}`;
  try { return new Intl.NumberFormat(LOCALE, { style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(n); }
  catch { return `${n.toFixed(2)} ${currency}`; }
}
/** Lo que se escribe en un campo de precio → céntimos (NaN si no es un precio) */
export function parseMoney(s) {
  const t = String(s ?? '').trim().replace(',', '.');
  return /^\d{1,6}(\.\d{1,2})?$/.test(t) ? Math.round(Number(t) * 100) : NaN;
}
export const centsToText = (c) => (c ? (c % 100 ? (c / 100).toFixed(2).replace('.', LOCALE === 'es-ES' ? ',' : '.') : String(c / 100)) : '');
