/**
 * stripe — pago con tarjeta (Stripe) sin librerías: llamadas directas a su API. Usa las mismas claves del .env de la API de
 * OldFace (STRIPE_SECRET_KEY y STRIPE_PUBLISHABLE_KEY; STRIPE_API_BASE: Stripe simulado de las pruebas). Importes en céntimos.
 * Los pedidos retienen el dinero (capture manual) y se cobran cuando el restaurante acepta. No usa avisos (webhook): el
 * servidor pregunta a Stripe cómo está cada pago pendiente.
 */
const { err } = require('./util');

const cfg = () => ({ base: process.env.STRIPE_API_BASE || 'https://api.stripe.com', sk: String(process.env.STRIPE_SECRET_KEY || '').trim(), pk: String(process.env.STRIPE_PUBLISHABLE_KEY || '').trim() });
const isTest = (k) => /^(sk|pk|rk)_test_/.test(k);
/** ¿Está configurada? (las dos claves y del mismo modo) */
function status() {
  const { sk, pk } = cfg(), ready = !!(sk && pk && isTest(sk) === isTest(pk));
  return { ready, testMode: ready && isTest(sk), publishableKey: ready ? pk : null };
}
/** Objeto → formulario al estilo de Stripe (metadata[x]=…) */
function form(obj, prefix = '', out = new URLSearchParams()) {
  for (const [k, v] of Object.entries(obj)) {
    if (v == null) continue;
    const key = prefix ? `${prefix}[${k}]` : k;
    if (typeof v === 'object') form(v, key, out); else out.append(key, String(v));
  }
  return out;
}
/** Error de la pasarela: `final` = Stripe ha dicho que no; sin `final`, no se sabe (red, caída) y hay que volver a intentarlo */
const fail = (status, message, final) => Object.assign(err(status, message), { gateway: true, final });
async function api(method, path, params, key) {
  const { base, sk } = cfg();
  if (!sk) throw fail(503, 'El pago con tarjeta no está disponible ahora mismo');
  let res;
  try {
    res = await fetch(`${base}/v1${path}`, { method, body: method === 'GET' ? undefined : form(params || {}).toString(), signal: AbortSignal.timeout(20_000),
      headers: { Authorization: `Bearer ${sk}`, 'Content-Type': 'application/x-www-form-urlencoded', 'Stripe-Version': '2024-06-20', ...(key ? { 'Idempotency-Key': key } : {}) } });
  } catch { throw fail(502, 'No se pudo conectar con el pago con tarjeta. Inténtalo de nuevo.'); }
  const d = await res.json().catch(() => ({}));
  if (res.ok) return d;
  if ([401, 403, 409, 429].includes(res.status) || res.status >= 500) { console.error('[delivery] Stripe responde', res.status); throw fail(502, 'El pago con tarjeta no está disponible ahora mismo'); }
  throw fail(402, 'El pago con tarjeta no se ha podido completar', true);
}
const intentPath = (id) => `/payment_intents/${encodeURIComponent(id)}`;
/** hold: solo retener el dinero (se cobra después con capture) */
const createIntent = ({ amount, currency, hold, description, metadata, key }) => api('POST', '/payment_intents', {
  amount, currency: currency.toLowerCase(), capture_method: hold ? 'manual' : 'automatic', payment_method_types: ['card'], description, metadata: { app: 'oldface-delivery', ...metadata } }, key);
const retrieve = (id) => api('GET', intentPath(id));
/** Cobrar lo retenido → true. Si ya estaba cobrado, también vale */
async function capture(id) {
  try { await api('POST', `${intentPath(id)}/capture`, {}, `capture-${id}`); }
  catch (e) { if (!e.final || (await retrieve(id)).status !== 'succeeded') throw e; }
  return true;
}
/** Soltar lo retenido → 'canceled', o 'succeeded' si ya se había cobrado (entonces hay que devolverlo) */
async function cancel(id) {
  try { return (await api('POST', `${intentPath(id)}/cancel`, {})).status; }
  catch (e) { if (!e.final) throw e; return (await retrieve(id)).status; }
}
const refund = (id, amount, key) => api('POST', '/refunds', { payment_intent: id, amount }, key);

module.exports = { status, createIntent, retrieve, capture, cancel, refund };
