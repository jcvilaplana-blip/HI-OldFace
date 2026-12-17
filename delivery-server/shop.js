/**
 * shop — lado del cliente: restaurantes cerca, direcciones, precio del carrito y pedidos.
 * Los precios los calcula SIEMPRE el servidor con la carta actual; la app solo manda qué platos y opciones.
 */
const crypto = require('crypto');
const { all, get, run, tx, now } = require('./db');
const R = require('./restaurants');
const files = require('./files');
const O = require('./orders');
const wallet = require('./wallet');
const promos = require('./promos');
const reviews = require('./reviews');
const { err, text, num, oneOf, DAY } = require('./util');

const { OPEN, ROAD, km } = O;
const MAX_KM = 30;                 // radio máximo que puede poner un restaurante
const PICKUP_KM = 15;
const MAX = { addresses: 20, lines: 40, qty: 20, waiting: 3, tip: 50_00 };

function point(b) {
  return { lat: num(b?.lat, 'Ubicación', { min: -90, max: 90 }), lng: num(b?.lng, 'Ubicación', { min: -180, max: 180 }) };
}
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
const countryOf = (r) => get('SELECT * FROM countries WHERE code = ?', r.country);
/** Envío: el fijo del restaurante si reparte con su equipo; si no, fijo + kilómetros del país (redondeado a 10 céntimos) */
const feeFor = (r, c, d) => (r.delivery_mode === 'own' ? r.own_fee : Math.round((c.delivery_base + d * ROAD * c.delivery_km) / 10) * 10);
const etaFor = (r, d) => Math.ceil((r.prep_min + O.travelMin(d)) / 5) * 5;
const toLocal = (cents, rate) => Math.round(cents * rate);

// ── Restaurantes ─────────────────────────────────────────────────────────────
function card(r, c, d) {
  const open = R.isOpen(r);
  return {
    id: r.id, name: r.name, kind: r.kind, logo: files.url(r.logo), cover: files.url(r.cover), city: r.city,
    categories: all('SELECT category_id FROM restaurant_categories WHERE restaurant_id = ?', r.id).map(x => x.category_id),
    featured: !!(r.featured || get('SELECT featured FROM plans WHERE id = ?', r.plan_id)?.featured),
    open, paused: !open && !r.accepting, opensAt: open ? null : R.nextOpen(r), pickup: !!r.pickup, minOrder: r.min_order,
    km: d === null ? null : Math.round(d * 10) / 10, delivers: d !== null && d <= r.radius_km, fee: d !== null && d <= r.radius_km ? feeFor(r, c, d) : null,
    etaMin: etaFor(r, d !== null && d <= r.radius_km ? d : null), pickupMin: etaFor(r, null),
    ...reviews.ratingOf(r.id), offers: promos.offers(r, c), priceCurrency: c.price_currency, currency: c.currency, rate: c.rate,
  };
}
/** Restaurantes aprobados que llegan hasta un punto (o donde se puede recoger). q: busca por nombre, tipo de comida y platos */
function nearby(b) {
  const p = point(b), mode = oneOf(b.mode ?? 'delivery', ['delivery', 'pickup'], 'Modo'), q = norm(text(b.q, 60));
  const dLat = MAX_KM / 111, dLng = MAX_KM / (111 * Math.max(0.05, Math.cos(p.lat * Math.PI / 180)));
  const countries = new Map(all('SELECT * FROM countries WHERE active = 1 AND rate IS NOT NULL').map(c => [c.code, c]));
  let list = all("SELECT * FROM restaurants WHERE status = 'approved' AND lat BETWEEN ? AND ? AND lng BETWEEN ? AND ? LIMIT 2000", p.lat - dLat, p.lat + dLat, p.lng - dLng, p.lng + dLng)
    .map(r => ({ r, c: countries.get(r.country), d: km(p, r) }))
    .filter(x => x.c && (mode === 'pickup' ? x.r.pickup && x.d <= PICKUP_KM : x.d <= x.r.radius_km));
  if (q) {
    const cats = new Map(all('SELECT id, name FROM categories').map(c => [c.id, norm(c.name)]));
    list = list.map(x => {
      const inName = norm(x.r.name).includes(q) || all('SELECT category_id FROM restaurant_categories WHERE restaurant_id = ?', x.r.id).some(k => cats.get(k.category_id)?.includes(q));
      const dishes = all('SELECT name FROM products WHERE restaurant_id = ? AND available = 1', x.r.id).map(d => d.name).filter(n => norm(n).includes(q)).slice(0, 3);
      return { ...x, dishes, hit: inName || dishes.length > 0 };
    }).filter(x => x.hit);
  }
  return list.map(x => ({ ...card(x.r, x.c, x.d), ...(q ? { dishes: x.dishes } : {}) }))
    .sort((m, n) => n.open - m.open || n.featured - m.featured || m.km - n.km).slice(0, 200);
}
function approved(id) {
  const r = R.byId(id), c = r && countryOf(r);
  if (!r || r.status !== 'approved' || !c?.active || c.rate == null) throw err(404, 'Este restaurante no está disponible');
  return { r, c };
}
function view(id, at) {
  const { r, c } = approved(id), p = at?.lat == null ? null : point(at);
  return { ...card(r, c, p && km(p, r)), description: r.description, address: r.address, lat: r.lat, lng: r.lng, menu: R.menuOf(r.id).filter(s => s.products.length),
           hours: all('SELECT day, open, close FROM restaurant_hours WHERE restaurant_id = ? ORDER BY day, open', r.id) };
}

// ── Direcciones ──────────────────────────────────────────────────────────────
const addresses = (userId) => all('SELECT id, label, address, city, note, lat, lng FROM addresses WHERE user_id = ? ORDER BY id DESC', userId);
function saveAddress(userId, b, id) {
  const v = [oneOf(b.label ?? 'other', ['home', 'work', 'other'], 'Nombre'), text(b.address, 200), text(b.city, 80) || null, text(b.note, 200) || null, ...Object.values(point(b))];
  if (!v[1]) throw err(400, 'Escribe la dirección');
  if (id) {
    if (!run('UPDATE addresses SET label = ?, address = ?, city = ?, note = ?, lat = ?, lng = ? WHERE id = ? AND user_id = ?', ...v, id, userId).changes) throw err(404, 'Dirección no encontrada');
    return id;
  }
  if (get('SELECT count(*) n FROM addresses WHERE user_id = ?', userId).n >= MAX.addresses) throw err(409, `Máximo ${MAX.addresses} direcciones. Borra alguna.`);
  return Number(run('INSERT INTO addresses (label, address, city, note, lat, lng, user_id, created_at) VALUES (?,?,?,?,?,?,?,?)', ...v, userId, now()).lastInsertRowid);
}
function removeAddress(userId, id) {
  if (!run('DELETE FROM addresses WHERE id = ? AND user_id = ?', id, userId).changes) throw err(404, 'Dirección no encontrada');
}

// ── Carrito ──────────────────────────────────────────────────────────────────
/** Una línea del carrito con el precio actual. Si ya no se puede pedir, lleva `problem` en vez de fallar */
function priceLine(menu, it) {
  const qty = num(it?.qty, 'Cantidad', { min: 1, max: MAX.qty, int: true }), ids = Array.isArray(it.options) ? it.options : [];
  if (ids.length > 200 || !ids.every(Number.isInteger) || new Set(ids).size !== ids.length) throw err(400, 'Opciones no válidas');
  const base = { productId: it.productId, qty, note: text(it.note, 140) || null };
  const p = menu.get(it.productId);
  if (!p) return { ...base, name: text(it.name, 80), options: [], unit: 0, total: 0, problem: 'gone' };
  const options = p.groups.flatMap(g => g.options.filter(o => ids.includes(o.id)).map(o => ({ id: o.id, group: g.name, name: o.name, price: o.price })));
  const unit = p.price + options.reduce((s, o) => s + o.price, 0);
  const fits = options.length === ids.length && p.groups.every(g => { const n = g.options.filter(o => ids.includes(o.id)).length; return n >= g.min && n <= g.max; });
  return { ...base, name: p.name, photo: p.photo, options, unit, total: unit * qty, problem: !p.available ? 'unavailable' : fits ? null : 'options' };
}
/** Formas de pago de un restaurante (mobile: sus datos de Pago Móvil, o null) */
function payments(r, c) {
  const mobile = c.mobile_pay ? wallet.mobileOf(r) : null;
  return { mobile, list: ['cash', ...(wallet.cardFor(c) ? ['card'] : []), ...(mobile ? ['mobile'] : [])] };
}
/** Precio completo de un carrito → líneas, envío, total y qué impide pedir (blockers) */
function quote(userId, b) {
  const { r, c } = approved(b.restaurantId);
  const type = oneOf(b.type, ['delivery', 'pickup'], 'Entrega');
  if (!Array.isArray(b.items) || !b.items.length || b.items.length > MAX.lines) throw err(400, 'El carrito no es válido');
  const menu = new Map(R.menuOf(r.id).flatMap(s => s.products).map(p => [p.id, p]));
  const lines = b.items.map(it => priceLine(menu, it));
  const subtotal = lines.reduce((s, l) => s + (l.problem ? 0 : l.total), 0);
  const blockers = [];
  if (lines.some(l => l.problem)) blockers.push('items');
  let address = null, d = null, fee = 0;
  if (type === 'pickup') { if (!r.pickup) blockers.push('pickup'); }
  else {
    address = b.addressId == null ? null : get('SELECT * FROM addresses WHERE id = ? AND user_id = ?', Number(b.addressId), userId);
    if (!address) blockers.push('address');
    else {
      d = km(address, r);
      if (d > r.radius_km) blockers.push('far'); else fee = feeFor(r, c, d);
    }
    if (subtotal < r.min_order) blockers.push('min');
  }
  if (!R.isOpen(r)) blockers.push('closed');
  const tip = type === 'delivery' && b.tip != null ? num(b.tip, 'Propina', { max: MAX.tip, int: true }) : 0;
  const { promo, discount, problem, minOrder } = promos.pick(b.promoCode, { userId, r, type, subtotal, fee, key: b.key }, c), total = subtotal + fee + tip - discount;
  return { r, c, tip, pay: payments(r, c), address, d, type, blockers, lines, subtotal, fee, promo: discount ? promo : null, discount, problem, minOrder, total, totalLocal: toLocal(total, c.rate), etaMin: etaFor(r, d) };
}
const publicQuote = (q) => ({
  restaurant: card(q.r, q.c, q.d), type: q.type, blockers: q.blockers, lines: q.lines, subtotal: q.subtotal, fee: q.fee, tip: q.tip, discount: q.discount, total: q.total, totalLocal: q.totalLocal, etaMin: q.etaMin,
  promo: q.promo ? { code: q.promo.code, kind: q.promo.kind, value: q.promo.value } : null, promoProblem: q.problem ? { why: q.problem, minOrder: q.minOrder } : null,
  payments: q.pay.list, mobile: q.pay.mobile,
});

// ── Pedidos ──────────────────────────────────────────────────────────────────
const BLOCKED = {
  items: 'Hay platos que ya no están disponibles. Revisa tu carrito.', pickup: 'Este restaurante no permite recoger en el local', address: 'Elige una dirección de entrega',
  far: 'El restaurante no reparte en esa dirección', min: 'No llegas al pedido mínimo', closed: 'El restaurante está cerrado ahora mismo',
};
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function newCode() {
  for (;;) {
    const code = Array.from({ length: 6 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
    if (!get('SELECT 1 FROM orders WHERE code = ?', code)) return code;
  }
}

/** Comprueba un pedido y lo deja listo para guardar → { order: columnas, lines }. No guarda nada */
function prepare(userId, b) {
  const key = String(b.key || '');
  if (!/^[A-Za-z0-9-]{8,64}$/.test(key)) throw err(400, 'Pedido no válido');
  if (get('SELECT 1 FROM blocked_users WHERE user_id = ?', userId)) throw err(403, 'Tu cuenta no puede hacer pedidos. Contacta con soporte.');
  const name = text(b.name, 80), phone = text(b.phone, 30);
  if (!name) throw err(400, 'Escribe tu nombre');
  if (!/^\+?[\d\s().-]{6,30}$/.test(phone)) throw err(400, 'El teléfono no es válido');
  const payment = oneOf(b.payment, ['cash', 'card', 'mobile'], 'Forma de pago'), q = quote(userId, b);
  if (q.blockers.length) throw err(409, BLOCKED[q.blockers[0]], { blocker: q.blockers[0] });
  if (q.problem) throw err(409, 'Ese código ya no se puede usar. Quítalo para seguir.', { blocker: 'promo' });
  // El cliente confirma el total que ha visto: si ha cambiado un precio o la tasa, se le enseña antes de pedir
  if (b.totalLocal !== q.totalLocal) throw err(409, 'El precio ha cambiado. Revisa el total antes de pedir.', { blocker: 'price' });
  if (!q.pay.list.includes(payment)) throw err(409, 'Esa forma de pago no está disponible en este restaurante', { blocker: 'payment' });
  const ref = payment === 'mobile' ? String(b.payRef || '').replace(/\D/g, '') : null;
  if (ref !== null && !/^\d{6,20}$/.test(ref)) throw err(400, 'Escribe la referencia del Pago Móvil (al menos 6 números)');
  if (ref && get("SELECT 1 FROM orders WHERE restaurant_id = ? AND pay_ref = ? AND created_at > ? AND status NOT IN ('cancelled', 'rejected')", q.r.id, ref, now() - 7 * DAY)) throw err(409, 'Esa referencia ya se ha usado en otro pedido');
  const cash = payment !== 'cash' || b.cashFrom == null ? null : num(b.cashFrom, 'Con cuánto pagas', { max: 1e12, int: true });
  if (cash !== null && cash < q.totalLocal) throw err(400, 'Con esa cantidad no llega para pagar el pedido');
  if (get("SELECT count(*) n FROM orders WHERE user_id = ? AND status = 'placed'", userId).n >= MAX.waiting) throw err(429, 'Ya tienes varios pedidos esperando respuesta');
  const { r, c, address: ad } = q;
  return { lines: q.lines, order: { user_id: userId, client_key: key, restaurant_id: r.id, restaurant_name: r.name, type: q.type, customer_name: name, customer_phone: phone, address: ad?.address ?? null, address_note: ad?.note ?? null,
    lat: ad?.lat ?? null, lng: ad?.lng ?? null, km: q.d, note: text(b.note, 200) || null, payment, pay_status: payment === 'mobile' ? 'sent' : null, pay_ref: ref, cash_from: cash, price_currency: c.price_currency, currency: c.currency, rate: c.rate,
    subtotal: q.subtotal, fee: q.fee, tip: q.tip, discount: q.discount, discount_by: q.promo?.paid_by ?? null, promo_id: q.promo?.id ?? null, promo_code: q.promo?.code ?? null, total: q.total, total_local: q.totalLocal, commission: R.commissionOf(r), eta_min: q.etaMin } };
}
/** Guarda el pedido y avisa al restaurante → id. inTx: algo más que hacer en la misma transacción */
function insert({ order, lines }, extra = {}, inTx) {
  const t = now(), gone = !R.byId(order.restaurant_id);   // con tarjeta puede haber pasado un rato: el negocio ya no está
  const d = { ...order, ...extra, code: newCode(), created_at: t, updated_at: t, ...(gone ? { restaurant_id: null } : {}), ...(order.promo_id && !get('SELECT 1 FROM promos WHERE id = ?', order.promo_id) ? { promo_id: null } : {}) }, keys = Object.keys(d);
  const id = tx(() => {
    const oid = Number(run(`INSERT INTO orders (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(',')})`, ...Object.values(d)).lastInsertRowid);
    for (const l of lines) run('INSERT INTO order_items (order_id, product_id, name, qty, unit, options, note) VALUES (?,?,?,?,?,?,?)', oid, l.productId, l.name, l.qty, l.unit, JSON.stringify(l.options), l.note);
    O.event(oid, 'placed', 'customer');
    inTx?.();
    return oid;
  });
  const o = get('SELECT * FROM orders WHERE id = ?', id);
  O.changed(o);
  O.toOwner(o, `🔔 Nuevo pedido ${o.code}: respóndelo cuanto antes`, { urgent: true });
  return id;
}
/** Pedido en efectivo o con Pago Móvil (con tarjeta se pasa antes por pay.js) */
function place(userId, b) {
  const same = get('SELECT * FROM orders WHERE user_id = ? AND client_key = ?', userId, String(b.key || ''));
  if (same) return detail(same);   // la misma petición repetida (mala cobertura): no se duplica
  return detail(O.byId(insert(prepare(userId, b))));
}
const brief = (o) => ({
  id: o.id, code: o.code, status: o.status, type: o.type, restaurantId: o.restaurant_id, restaurant: o.restaurant_name, logo: files.url(get('SELECT logo FROM restaurants WHERE id = ?', o.restaurant_id)?.logo),
  total: o.total, totalLocal: o.total_local, priceCurrency: o.price_currency, currency: o.currency, rate: o.rate, createdAt: o.created_at, active: OPEN.includes(o.status), ...reviews.ofOrder(o),
  items: O.itemsOf(o.id),
});
/** Quién lo trae: solo con el pedido en marcha, y dónde está solo cuando ya lo ha recogido */
function riderOf(o) {
  const r = o.rider_id && OPEN.includes(o.status) && get('SELECT * FROM riders WHERE id = ?', o.rider_id);
  if (!r) return null;
  const moving = o.status === 'picked_up' && r.lat != null;
  return { name: r.name.split(' ')[0], vehicle: r.vehicle, plate: r.plate, phone: r.phone, door: !!o.door_at, lat: moving ? r.lat : null, lng: moving ? r.lng : null, to: moving ? { lat: o.lat, lng: o.lng } : null };
}
function detail(o) {
  const r = o.restaurant_id && R.byId(o.restaurant_id);
  return { ...brief(o), subtotal: o.subtotal, fee: o.fee, tip: o.tip, discount: o.discount, promoCode: o.promo_code, riderName: o.rider_id ? get('SELECT name FROM riders WHERE id = ?', o.rider_id).name.split(' ')[0] : null, payStatus: o.pay_status, payRef: o.pay_ref, refunded: o.refunded, address: o.address, addressNote: o.address_note, note: o.note, payment: o.payment, cashFrom: o.cash_from, etaMin: o.eta_min, etaAt: o.eta_at, readyAt: o.ready_at, cancelReason: o.cancel_reason, rider: riderOf(o), deliveryCode: o.rider_id && OPEN.includes(o.status) ? o.delivery_code : null,
           restaurantPhone: r?.phone ?? null, restaurantAddress: r?.address ?? null, events: all("SELECT status, at FROM order_events WHERE order_id = ? AND status NOT IN ('assigned', 'unassigned', 'arrived', 'door', 'issue') ORDER BY id", o.id) };
}
function mine(userId, id) {
  const o = get('SELECT * FROM orders WHERE id = ? AND user_id = ?', id, userId);
  if (!o) throw err(404, 'Pedido no encontrado');
  return o;
}
const orders = (userId) => all('SELECT * FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 50', userId).map(brief);
/** El cliente solo puede cancelar mientras el restaurante no lo haya aceptado */
function cancel(userId, id) {
  const o = mine(userId, id);
  O.move(o, ['placed'], 'cancelled', 'customer', {}, 'El restaurante ya ha aceptado el pedido. Llámale si necesitas cambiarlo.');
  O.toOwner(o, `El cliente ha cancelado el pedido ${o.code}`);
  return detail(mine(userId, id));
}
function review(userId, id, b) {
  reviews.add(mine(userId, id), b);
  return detail(mine(userId, id));
}
/** Opiniones de un restaurante publicado */
const reviewsOf = (id, before) => { approved(id); return reviews.list(id, before); };
/** Cuenta eliminada: fuera direcciones y datos personales; los importes se quedan para las cuentas del restaurante */
function forgetUser(userId) {
  for (const o of all(`SELECT * FROM orders WHERE user_id = ? AND status IN (${OPEN.map(() => '?').join(',')})`, userId, ...OPEN)) {
    O.move(o, OPEN, 'cancelled', 'customer', { cancel_reason: 'El cliente ha eliminado su cuenta' });
    O.toOwner(o, `Pedido ${o.code} cancelado: el cliente ha eliminado su cuenta`, { urgent: true });
  }
  tx(() => {
    run('DELETE FROM addresses WHERE user_id = ?', userId);
    run('DELETE FROM blocked_users WHERE user_id = ?', userId);
    run('UPDATE order_items SET note = NULL WHERE order_id IN (SELECT id FROM orders WHERE user_id = ?)', userId);
    run(`UPDATE orders SET user_id = NULL, client_key = NULL, customer_name = NULL, customer_phone = NULL, address = NULL, address_note = NULL, lat = NULL, lng = NULL, note = NULL WHERE user_id = ?`, userId);
  });
}

module.exports = { nearby, view, addresses, saveAddress, removeAddress, quote: (u, b) => publicQuote(quote(u, b)), prepare, insert, place, orders, order: (u, id) => detail(mine(u, id)), cancel, review, reviewsOf, forgetUser };
