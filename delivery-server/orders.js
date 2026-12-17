/**
 * orders — vida de un pedido después de hacerse: la llevan el restaurante y el administrador.
 *
 * El rider (riders.js) también mueve el pedido: lo recoge (picked_up) y lo entrega con el código del cliente (delivered).
 *
 *   placed ──accept──▶ preparing ──ready──▶ ready ──out──▶ picked_up ──delivered──▶ delivered   (a domicilio)
 *                                           ready ─────────delivered──────────────▶ delivered   (recoger en el local)
 *   cancelled: lo cancela el cliente · rejected: no lo puede hacer el restaurante, el administrador o el sistema (sin respuesta)
 *
 * Cada cambio es un UPDATE condicionado al estado anterior: si dos personas pulsan a la vez, solo vale uno.
 */
const { all, get, run, tx, now, getSetting } = require('./db');
const live = require('./realtime');
const push = require('./push');
const { err, text, num, oneOf, DAY } = require('./util');

const OPEN = ['placed', 'preparing', 'ready', 'picked_up'];
const MIN = 60_000;
const ROAD = 1.25;                                              // línea recta → distancia aproximada por calle
const travelMin = (km) => (km == null ? 0 : 5 + km * ROAD * 3);  // minutos de reparto
/** Kilómetros en línea recta entre dos puntos { lat, lng } */
function km(a, b) {
  const rad = Math.PI / 180, dLat = (b.lat - a.lat) * rad, dLng = (b.lng - a.lng) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLng / 2) ** 2;
  return 12742 * Math.asin(Math.min(1, Math.sqrt(h)));
}
const hooks = {};   // lo rellenan riders.js (dispatch, assign, closed, ready, taken) y pay.js (delivered, settled, money)
const marks = (list) => list.map(() => '?').join(',');
const ownerOf = (o) => (o.restaurant_id ? get('SELECT owner_id FROM restaurants WHERE id = ?', o.restaurant_id)?.owner_id : null);
const byId = (id) => get('SELECT * FROM orders WHERE id = ?', id);
const event = (id, status, actor) => run('INSERT INTO order_events (order_id, status, actor, at) VALUES (?, ?, ?, ?)', id, status, actor, now());
const changed = (o) => live.order(o, ownerOf(o));
const toCustomer = (o, body, opts) => push.notify(o.user_id, o.restaurant_name, body, { orderId: String(o.id) }, opts);
const toOwner = (o, body, opts) => push.notify(ownerOf(o), o.restaurant_name, body, { restaurantId: String(o.restaurant_id), tab: 'orders' }, opts);

/** Pasa un pedido de uno de los estados `from` a `to` → pedido nuevo. Si ya no está en `from`, 409 */
function move(o, from, to, actor, set = {}, msg = 'Este pedido ya ha cambiado. Vuelve a mirarlo.') {
  const keys = Object.keys(set);
  tx(() => {
    const n = run(`UPDATE orders SET status = ?, updated_at = ?${keys.map(k => `, ${k} = ?`).join('')} WHERE id = ? AND status IN (${marks(from)})`,
      to, now(), ...keys.map(k => set[k]), o.id, ...from).changes;
    if (!n) throw err(409, msg);
    event(o.id, to, actor);
    if (to === 'delivered') hooks.delivered?.(byId(o.id));   // las cuentas, en la misma transacción
  });
  const closed = ['cancelled', 'rejected'].includes(to);
  if (closed) hooks.money?.(o);
  const fresh = byId(o.id);
  changed(fresh);
  if (closed) hooks.closed?.(fresh);
  if (to === 'delivered') hooks.settled?.(fresh);
  return fresh;
}
const why = (b) => { const r = text(b.reason, 200); if (!r) throw err(400, 'Explica el motivo: lo verá el cliente'); return r; };
const onlyDelivery = (o) => { if (o.type !== 'delivery') throw err(409, 'Este pedido se recoge en el local'); };

/** Acción del restaurante o del administrador sobre un pedido → pedido actualizado (y avisos a quien toque) */
function act(o, b, actor) {
  const admin = actor === 'admin', t = now();
  let d;
  switch (b.action) {
    case 'accept': {
      if (o.payment === 'card' && o.pay_status !== 'paid') throw err(409, 'Este pedido ya ha cambiado. Vuelve a mirarlo.');   // lo cobra antes pay.beforeAct
      const minutes = num(b.minutes, 'Minutos de preparación', { min: 5, max: 180, int: true });
      const mode = get('SELECT delivery_mode FROM restaurants WHERE id = ?', o.restaurant_id)?.delivery_mode;
      const courier = o.type !== 'delivery' ? null : mode === 'both' ? oneOf(b.courier ?? 'oldface', ['oldface', 'own'], 'Repartidor') : mode === 'own' ? 'own' : 'oldface';
      const readyAt = t + minutes * MIN, etaAt = Math.round(readyAt + (o.type === 'delivery' ? travelMin(o.km) : 0) * MIN);
      d = move(o, ['placed'], 'preparing', actor, { courier, ready_at: readyAt, eta_at: etaAt, ...(o.payment === 'mobile' ? { pay_status: 'paid' } : {}) });
      const n = Math.round((etaAt - t) / MIN);
      toCustomer(d, o.type === 'delivery' ? `¡Pedido aceptado! Llega en unos ${n} min.` : `¡Pedido aceptado! Estará listo en unos ${n} min.`);
      if (courier === 'oldface') hooks.dispatch?.();
      break;
    }
    case 'delay': {
      const minutes = num(b.minutes, 'Minutos', { min: 5, max: 60, int: true });
      if (!run("UPDATE orders SET ready_at = ready_at + ?, eta_at = eta_at + ?, updated_at = ? WHERE id = ? AND status = 'preparing'", minutes * MIN, minutes * MIN, t, o.id).changes)
        throw err(409, 'Solo se puede retrasar un pedido en preparación');
      d = byId(o.id);
      changed(d);
      toCustomer(d, `Tu pedido va a tardar unos ${minutes} min más.`);
      break;
    }
    case 'ready':
      d = move(o, ['preparing'], 'ready', actor, { ready_at: t });
      if (o.type === 'pickup') toCustomer(d, 'Tu pedido está listo. Ya puedes ir a buscarlo.'); else hooks.ready?.(d);
      break;
    case 'assign':   // repartidor propio (restaurante) o cualquiera aprobado (administrador); sin riderId, se le quita
      d = hooks.assign(o, b.riderId == null ? null : num(b.riderId, 'Repartidor', { min: 1, int: true }), actor);
      break;
    case 'out':   // sale a repartir: si lo marca el restaurante, es que lo lleva él (también si esperaba a un rider de OldFace)
      onlyDelivery(o);
      if (!admin && o.courier === 'oldface' && o.rider_id) throw err(409, 'Ya va un rider de OldFace a por este pedido');
      d = move(o, ['preparing', 'ready'], 'picked_up', actor, { picked_at: t, eta_at: Math.round(t + travelMin(o.km) * MIN), ...(admin ? {} : { courier: 'own' }) });
      hooks.taken?.(d);
      toCustomer(d, 'Tu pedido va de camino.');
      break;
    case 'delivered':
      if (!admin && o.type === 'delivery' && o.courier === 'oldface') throw err(409, 'La entrega la confirma el rider con el código del cliente');
      d = move(o, o.type === 'pickup' ? ['preparing', 'ready'] : ['picked_up'], 'delivered', actor);
      toCustomer(d, o.type === 'pickup' ? 'Pedido recogido. ¡Que aproveche!' : 'Pedido entregado. ¡Que aproveche!');
      break;
    case 'reject':
      d = move(o, admin ? OPEN : ['placed', 'preparing', 'ready'], 'rejected', actor, { cancel_reason: why(b) });
      toCustomer(d, `No se ha podido hacer tu pedido: ${d.cancel_reason}${d.payment === 'card' ? '. No pagas nada.' : d.payment === 'mobile' ? '. El restaurante te devolverá el Pago Móvil.' : ''}`);
      break;
    case 'refunded':   // Pago Móvil de un pedido cancelado: el restaurante ya se lo ha devuelto al cliente
      if (!run("UPDATE orders SET pay_status = 'refunded', updated_at = ? WHERE id = ? AND pay_status = 'refund_due'", t, o.id).changes) throw err(409, 'No hay nada que devolver en este pedido');
      d = byId(o.id);
      changed(d);
      toCustomer(d, `El restaurante te ha devuelto el Pago Móvil del pedido ${o.code}.`);
      break;
    default: throw err(400, 'Acción no válida');
  }
  if (admin) toOwner(d, `OldFace ha cambiado el pedido ${d.code}`);
  return d;
}

// ── Pedidos sin respuesta: se recuerda al restaurante y, pasado el plazo, se cancelan solos ──
const acceptMinutes = () => getSetting('app', {}).acceptMinutes || 10;
function tick() {
  const t = now(), limit = acceptMinutes() * MIN;
  for (const o of all("SELECT * FROM orders WHERE status = 'placed' AND (created_at < ? OR (reminded = 0 AND created_at < ?))", t - limit, t - Math.min(3 * MIN, limit / 2))) {
    if (o.created_at >= t - limit) {
      run('UPDATE orders SET reminded = 1 WHERE id = ?', o.id);
      toOwner(o, `El pedido ${o.code} sigue esperando tu respuesta`, { urgent: true });
      continue;
    }
    try {
      const d = move(o, ['placed'], 'rejected', 'system', { cancel_reason: 'El restaurante no ha respondido a tiempo' });
      toCustomer(d, 'No se ha podido hacer tu pedido: el restaurante no ha respondido a tiempo.');
      toOwner(d, `El pedido ${d.code} se ha cancelado porque no lo aceptaste a tiempo`);
    } catch (e) { if (!e.expose) console.error('[delivery] pedido sin respuesta:', e.message); }   // lo acaban de aceptar
  }
}
const start = () => setInterval(() => { try { tick(); } catch (e) { console.error('[delivery] revisión de pedidos:', e.message); } }, Number(process.env.DELIVERY_TICK_MS) || 15_000).unref();

// ── Lectura ──────────────────────────────────────────────────────────────────
const itemsOf = (id) => all('SELECT product_id, name, qty, unit, options, note FROM order_items WHERE order_id = ? ORDER BY id', id)
  .map(i => ({ productId: i.product_id, name: i.name, qty: i.qty, unit: i.unit, total: i.unit * i.qty, options: JSON.parse(i.options), note: i.note }));
/** Lo que vende el restaurante: los platos menos el descuento que paga él (el que paga OldFace no le quita nada) */
const salesOf = (o) => o.subtotal - (o.discount_by === 'restaurant' ? o.discount : 0);
/** La comisión es sobre lo que vende; el envío es de quien reparte */
const commissionOf = (o) => Math.round(Math.max(0, salesOf(o)) * o.commission / 100);
const COMMISSION_SQL = "CAST(round(max(0, subtotal - CASE WHEN discount_by = 'restaurant' THEN discount ELSE 0 END) * commission / 100) AS INTEGER)";
/** Quién lo reparte, para el restaurante y el panel */
function riderOf(o) {
  const r = o.rider_id && get('SELECT * FROM riders WHERE id = ?', o.rider_id);
  if (!r) return null;
  const rest = o.status !== 'picked_up' && r.lat != null && get('SELECT lat, lng FROM restaurants WHERE id = ?', o.restaurant_id);
  return { id: r.id, name: r.name, vehicle: r.vehicle, plate: r.plate, phone: r.phone, arrived: !!o.arrived_at, km: rest?.lat != null ? Math.round(km(r, rest) * 10) / 10 : null };
}
const netOf = (o) => salesOf(o) - commissionOf(o) + (o.courier === 'own' ? o.fee + o.tip : 0);
/** Pedido para el restaurante. Terminado hace más de un día: sin los datos personales del cliente */
function forBusiness(o, { full = false } = {}) {
  const open = OPEN.includes(o.status), hide = !full && !open && o.pay_status !== 'refund_due' && o.updated_at < now() - DAY;
  return {
    id: o.id, code: o.code, status: o.status, type: o.type, open, createdAt: o.created_at, updatedAt: o.updated_at, readyAt: o.ready_at, etaAt: o.eta_at, courier: o.courier,
    note: hide ? null : o.note, subtotal: o.subtotal, fee: o.fee, tip: o.tip, discount: o.discount, discountBy: o.discount_by, promoCode: o.promo_code, total: o.total, totalLocal: o.total_local, priceCurrency: o.price_currency, currency: o.currency, rate: o.rate,
    commission: o.commission, commissionAmount: commissionOf(o), net: netOf(o), payment: o.payment, payStatus: o.pay_status, payRef: o.pay_ref, refunded: o.refunded, cashFrom: o.cash_from, cancelReason: o.cancel_reason, items: itemsOf(o.id),
    customer: hide ? null : o.customer_name, phone: hide ? null : o.customer_phone, address: hide ? null : o.address, addressNote: hide ? null : o.address_note,
    lat: hide ? null : o.lat, lng: hide ? null : o.lng, km: o.km, rider: open || full ? riderOf(o) : null, issue: open ? o.issue : null,
  };
}
/** Pedidos en marcha y resumen de hoy (desde `from`: medianoche en el móvil del restaurante) */
function board(restaurantId, from) {
  const t = now(), since = Number.isFinite(from) && from > t - 2 * DAY && from <= t ? from : t - DAY;
  const list = all(`SELECT * FROM orders WHERE restaurant_id = ? AND status IN (${marks(OPEN)}) ORDER BY id`, restaurantId, ...OPEN);
  const done = all("SELECT * FROM orders WHERE restaurant_id = ? AND status = 'delivered' AND updated_at >= ?", restaurantId, since);
  return { orders: list.map(o => forBusiness(o)), acceptMinutes: acceptMinutes(),
           refundsDue: get("SELECT count(*) n FROM orders WHERE restaurant_id = ? AND pay_status = 'refund_due'", restaurantId).n,
           today: { orders: done.length, sales: done.reduce((s, o) => s + salesOf(o), 0), net: done.reduce((s, o) => s + netOf(o), 0) } };
}
const history = (restaurantId, before) => all(`SELECT * FROM orders WHERE restaurant_id = ? AND status NOT IN (${marks(OPEN)}) AND id < ? ORDER BY id DESC LIMIT 30`, restaurantId, ...OPEN, before || 1e15).map(o => forBusiness(o));

module.exports = { OPEN, ROAD, km, hooks, travelMin, byId, event, changed, move, act, start, itemsOf, salesOf, commissionOf, COMMISSION_SQL, netOf, forBusiness, board, history, toOwner, toCustomer, acceptMinutes };
