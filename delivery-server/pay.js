/**
 * pay — cobro de los pedidos. Formas de pago:
 *   cash    en efectivo a quien lo entrega
 *   card    Stripe: el dinero se RETIENE al pedir y se cobra cuando el restaurante acepta. Si se cancela antes, se suelta
 *   mobile  Pago Móvil (Venezuela) directo al restaurante, que comprueba que ha llegado y lo confirma al aceptar
 *
 * orders.pay_status: cash NULL · card held → paid → refunded, o held → void · mobile sent → paid, y refund_due → refunded si se cancela
 *
 * Con tarjeta el pedido NO existe hasta que el dinero está retenido: mientras, es un `checkouts`. Nadie del restaurante lo ve.
 * work() deja en orden todo lo que dependa de Stripe y se repite hasta que sale bien (cortes de red, la app cerrada a medias…).
 */
const crypto = require('crypto');
const { all, get, run, tx, now } = require('./db');
const stripe = require('./stripe');
const shop = require('./shop');
const O = require('./orders');
const wallet = require('./wallet');
const live = require('./realtime');
const { err, text, num, oneOf, limit, DAY } = require('./util');

const WAIT = Number(process.env.DELIVERY_CHECKOUT_MS) || 20 * 60_000;   // tiempo para terminar de pagar con tarjeta
const CANCELLED = 'Pedido cancelado';

/** Hacer un pedido → { order }, o { checkout } si antes hay que pasar por la tarjeta */
async function place(userId, b) {
  if (b.payment !== 'card') return { order: shop.place(userId, b) };
  const key = String(b.key || ''), done = get('SELECT id FROM orders WHERE user_id = ? AND client_key = ?', userId, key);
  if (done) return { order: shop.order(userId, done.id) };
  if (!limit(`card:${userId}`, 40, DAY)) throw err(429, 'Demasiados intentos por hoy');
  const draft = shop.prepare(userId, b), o = draft.order, s = stripe.status(), old = get('SELECT * FROM checkouts WHERE user_id = ? AND client_key = ?', userId, key);
  if (old) await drop(old);
  const id = crypto.randomUUID();
  run('INSERT INTO checkouts (id, user_id, client_key, data, amount, currency, promo_id, created_at) VALUES (?,?,?,?,?,?,?,?)', id, userId, key, JSON.stringify(draft), o.total, o.currency, o.promo_id, now());
  try {
    const pi = await stripe.createIntent({ amount: o.total, currency: o.currency, hold: true, description: `OldFace · ${o.restaurant_name}`.slice(0, 200), metadata: { checkout: id }, key: id });
    run('UPDATE checkouts SET intent_id = ? WHERE id = ?', pi.id, id);
    return { checkout: { id, clientSecret: pi.client_secret, publishableKey: s.publishableKey, testMode: s.testMode, amount: o.total, currency: o.currency } };
  } catch (e) { run('DELETE FROM checkouts WHERE id = ?', id); throw e; }
}
/** Si el dinero ya está retenido, el pago a medias se convierte en pedido (una sola vez) → id del pedido o null */
async function finish(c) {
  if (!c.intent_id) return null;
  const pi = await stripe.retrieve(c.intent_id);
  if (!get('SELECT 1 FROM checkouts WHERE id = ?', c.id)) return get('SELECT id FROM orders WHERE intent_id = ?', c.intent_id)?.id ?? null;
  if (pi.status !== 'requires_capture' || pi.amount !== c.amount || String(pi.currency).toUpperCase() !== c.currency || pi.metadata?.checkout !== c.id) return null;
  return shop.insert(JSON.parse(c.data), { pay_status: 'held', intent_id: c.intent_id }, () => run('DELETE FROM checkouts WHERE id = ?', c.id));
}
/** El cliente no termina de pagar: se suelta lo que hubiera retenido */
async function drop(c) {
  // Primero se quita de aquí, para que nadie lo convierta en pedido mientras se suelta
  if (!run('DELETE FROM checkouts WHERE id = ?', c.id).changes) throw err(409, 'Ese pago ya se ha hecho');
  if (!c.intent_id) return;
  try { await stripe.cancel(c.intent_id); }
  catch (e) {                                                   // sin respuesta: vuelve a la lista, ya caducado, y work() lo reintenta
    run('INSERT OR IGNORE INTO checkouts (id, user_id, client_key, data, amount, currency, intent_id, created_at) VALUES (?,?,?,?,?,?,?,0)', c.id, c.user_id, c.id, '', c.amount, c.currency, c.intent_id);
    if (!e.gateway) throw e;
  }
}
const mine = (userId, id) => get('SELECT * FROM checkouts WHERE id = ? AND user_id = ? AND created_at > 0', String(id), userId);
async function confirm(userId, id, key) {
  const c = mine(userId, id);
  // Puede que el servidor ya lo haya visto por su cuenta y sea un pedido
  const orderId = c ? await finish(c) : get('SELECT id FROM orders WHERE user_id = ? AND client_key = ?', userId, String(key || ''))?.id;
  if (!orderId) throw err(c ? 402 : 404, c ? 'La tarjeta no se ha podido confirmar' : 'Ese pago ha caducado. Vuelve a hacer el pedido.');
  return shop.order(userId, orderId);
}
async function abandon(userId, id) { const c = mine(userId, id); if (c) await drop(c); }

/** Antes de aceptar un pedido con tarjeta se cobra lo retenido. Si la tarjeta falla, el pedido se cancela solo */
async function beforeAct(o, b) {
  if (b.action !== 'accept' || o.payment !== 'card' || o.status !== 'placed' || o.pay_status !== 'held') return o;
  num(b.minutes, 'Minutos de preparación', { min: 5, max: 180, int: true });
  try { await stripe.capture(o.intent_id); }
  catch (e) {
    if (!e.final) throw e;
    const d = O.move(o, ['placed'], 'rejected', 'system', { cancel_reason: 'No se ha podido cobrar la tarjeta' });
    O.toCustomer(d, 'No se ha podido cobrar tu tarjeta y el pedido se ha cancelado. Puedes volver a pedirlo.');
    throw err(409, 'No se ha podido cobrar la tarjeta del cliente. El pedido se ha cancelado.');
  }
  run("UPDATE orders SET pay_status = 'paid' WHERE id = ? AND pay_status = 'held'", o.id);
  return O.byId(o.id);
}

// ── Devoluciones ─────────────────────────────────────────────────────────────
const waiting = (id) => get("SELECT COALESCE(sum(amount), 0) n FROM refunds WHERE order_id = ? AND status <> 'done'", id).n;
const newRefund = (o, amount, charge, reason) => run('INSERT INTO refunds (id, order_id, amount, charge, reason, status, created_at) VALUES (?,?,?,?,?,?,?)', crypto.randomUUID(), o.id, amount, charge, reason, 'pending', now());
/** El administrador devuelve todo o parte de un pedido pagado con tarjeta. charge: quién lo paga, el restaurante u OldFace */
function refund(o, b) {
  const amount = num(b.amount, 'Cantidad', { min: 1, int: true }), charge = oneOf(b.charge, ['restaurant', 'oldface'], 'Quién lo paga'), reason = text(b.reason, 200);
  if (o.payment !== 'card' || o.pay_status !== 'paid') throw err(409, 'Solo se puede devolver un pedido cobrado con tarjeta');
  if (o.status !== 'delivered') throw err(409, 'Si el pedido no se ha entregado, cancélalo: el dinero se devuelve solo');
  if (!reason) throw err(400, 'Explica el motivo: lo verá el restaurante');
  tx(() => {
    if (amount > o.total - o.refunded - waiting(o.id)) throw err(409, 'No se puede devolver más de lo que pagó');
    if (charge === 'restaurant' && o.restaurant_id) wallet.add({ type: 'restaurant', id: o.restaurant_id }, o.price_currency, -amount, 'refund', { orderId: o.id, note: reason });
    newRefund(o, amount, charge, reason);
  });
  if (charge === 'restaurant') wallet.changed(wallet.ownerOf('restaurant', o.restaurant_id));
  kick();
}
/** Otra vez una devolución que Stripe rechazó */
function retryRefund(id) {
  if (!run("UPDATE refunds SET status = 'pending' WHERE id = ? AND status = 'failed'", String(id)).changes) throw err(409, 'Esa devolución ya no está pendiente');
  kick();
}
const refundsOf = (id) => all('SELECT id, amount, charge, reason, status, created_at createdAt FROM refunds WHERE order_id = ? ORDER BY created_at', id);

// ── Poner en orden lo que depende de Stripe ──────────────────────────────────
const LOOK = Math.min(20_000, WAIT / 4);   // cada cuánto se pregunta por un pago a medias
const seen = new Map();                    // pago a medias → cuándo se miró por última vez
async function safely(what, fn) { try { await fn(); } catch (e) { if (!e.gateway && !e.expose) console.error(`[delivery] ${what}:`, e.message); } }
async function doRefund(r) {
  const o = O.byId(r.order_id);
  try { await stripe.refund(o.intent_id, r.amount, r.id); }
  catch (e) {
    if (!e.final) throw e;
    run("UPDATE refunds SET status = 'failed' WHERE id = ?", r.id);   // sale en el panel para mirarlo a mano
    live.money();
    return;
  }
  tx(() => {
    if (!run("UPDATE refunds SET status = 'done', done_at = ? WHERE id = ? AND status = 'pending'", now(), r.id).changes) return;
    run("UPDATE orders SET refunded = refunded + ?, pay_status = CASE WHEN refunded + ? >= total THEN 'refunded' ELSE pay_status END WHERE id = ?", r.amount, r.amount, o.id);
  });
  O.changed(O.byId(o.id));
  if (r.reason !== CANCELLED) O.toCustomer(o, `Te hemos devuelto dinero del pedido ${o.code}. Llegará a tu tarjeta en unos días.`);
}
async function pass() {
  // Pagos a medias: ¿ya está retenido? ¿ha caducado?
  for (const c of all('SELECT * FROM checkouts')) {
    const old = c.created_at < now() - WAIT;
    if ((seen.get(c.id) || (old ? 0 : c.created_at)) > now() - LOOK) continue;
    seen.set(c.id, now());
    await safely('pago a medias', () => (old ? drop(c) : finish(c)));
  }
  for (const id of seen.keys()) if (!get('SELECT 1 FROM checkouts WHERE id = ?', id)) seen.delete(id);
  // Pedidos cancelados: lo retenido se suelta y lo cobrado se devuelve
  for (const o of all("SELECT * FROM orders WHERE payment = 'card' AND status IN ('cancelled', 'rejected') AND pay_status IN ('held', 'paid')")) {
    await safely('pedido cancelado', async () => {
      if (o.pay_status === 'held') {
        const to = (await stripe.cancel(o.intent_id)) === 'canceled' ? 'void' : 'paid';
        run("UPDATE orders SET pay_status = ? WHERE id = ? AND pay_status = 'held'", to, o.id);
        if (to === 'void') { O.changed(O.byId(o.id)); return; }
      }
      const rest = o.total - o.refunded - waiting(o.id);
      if (rest > 0) newRefund(o, rest, 'oldface', CANCELLED);
    });
  }
  for (const r of all("SELECT * FROM refunds WHERE status = 'pending'")) await safely('devolución', () => doRefund(r));
}
let busy = false, again = false;
async function work() {
  if (busy) { again = true; return; }
  busy = true;
  try { do { again = false; await pass(); } while (again); await wallet.tick(); }
  catch (e) { console.error('[delivery] cobros:', e.message); }
  finally { busy = false; }
}
const kick = () => { setImmediate(work); };
const start = () => setInterval(work, Number(process.env.DELIVERY_TICK_MS) || 15_000).unref();

/** Cuenta eliminada: sus pagos a medias pierden los datos personales y se sueltan */
function forgetUser(userId) {
  run("UPDATE checkouts SET user_id = '', client_key = id, data = '', created_at = 0 WHERE user_id = ?", userId);
  kick();
}

// Lo que orders.js necesita de aquí
Object.assign(O.hooks, {
  delivered: (o) => wallet.settle(o, O.commissionOf(o)),
  settled: (o) => { wallet.changed(wallet.ownerOf('restaurant', o.restaurant_id)); if (o.rider_id) wallet.changed(wallet.ownerOf('rider', o.rider_id)); },
  money: (o) => {
    if (o.payment === 'mobile') run("UPDATE orders SET pay_status = 'refund_due' WHERE id = ? AND pay_status IN ('sent', 'paid')", o.id);
    if (o.payment === 'card') kick();
  },
});

module.exports = { place, confirm, abandon, beforeAct, refund, retryRefund, refundsOf, start, forgetUser };
