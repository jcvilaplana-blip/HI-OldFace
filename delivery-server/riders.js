/**
 * riders — repartidores: alta con documentos, conexión, ofertas de pedidos y pasos de la entrega.
 *   Alta:    draft → (enviar) → pending → approved | rejected → (corregir y enviar) → pending · approved ↔ suspended
 *   Ofertas: un pedido para riders de OldFace se ofrece al rider conectado más cercano; si no lo quiere o no contesta, al siguiente.
 *   Equipo:  un restaurante puede tener repartidores propios (entran con su código) y asignarles él los pedidos.
 * De cada rider solo se guarda su última posición, y se borra al desconectarse. El cliente la ve solo mientras le llevan el pedido.
 */
const crypto = require('crypto');
const { all, get, run, tx, now, getSetting } = require('./db');
const R = require('./restaurants');
const O = require('./orders');
const wallet = require('./wallet');
const reviews = require('./reviews');
const files = require('./files');
const live = require('./realtime');
const push = require('./push');
const { err, text, num, oneOf, limit } = require('./util');

const VEHICLES = ['motorbike', 'bike', 'scooter', 'car', 'foot'];
const MOTOR = ['motorbike', 'car'];
const MOTOR_DOCS = ['insurance', 'vehicle_papers'];           // solo se piden a los vehículos de motor
const MIN = 60_000;
const LEAD = 12 * MIN;                                        // se busca rider cuando a la cocina le quedan estos minutos
const FRESH = 5 * MIN;                                        // una posición más vieja no sirve para ofrecerle pedidos
const LOST = 15 * MIN;                                        // sin dar señales: se le desconecta
const MAX_OWN = 5;                                            // pedidos a la vez que le puede asignar su restaurante
const ACTIVE = "status IN ('preparing', 'ready', 'picked_up')";

const byId = (id) => get('SELECT * FROM riders WHERE id = ?', id);
const byUser = (userId) => get('SELECT * FROM riders WHERE user_id = ?', userId);
const countryOf = (code) => get('SELECT * FROM countries WHERE code = ?', code);
const ordersOf = (id) => all(`SELECT * FROM orders WHERE rider_id = ? AND ${ACTIVE} ORDER BY ready_at, id`, id);
const settings = () => { const s = getSetting('app', {}); return { searchKm: s.searchKm || 6, offerSeconds: s.offerSeconds || 40 }; };
const toRider = (r, title, body, data = {}, opts = {}) => push.notify(r.user_id, title, body, data, { ...opts, app: 'riders' });

// ── Ficha y documentos ───────────────────────────────────────────────────────
const docTypes = (vehicle) => R.docTypes('rider').filter(t => (MOTOR_DOCS.includes(t.key) ? MOTOR.includes(vehicle) : t.key !== 'vehicle_photo' || vehicle !== 'foot'));
const docsOf = (id) => R.documentsOf('rider', id);
const docsOk = (r, good) => { const docs = docsOf(r.id); return docTypes(r.vehicle).filter(t => t.required).every(t => docs.some(d => d.type_id === t.id && !d.expired && good(d))); };
const checklist = (r) => ({
  details: !!(r.name && r.phone && r.city && r.vehicle && (r.plate || !MOTOR.includes(r.vehicle))),
  documents: docsOk(r, d => d.status !== 'rejected'),
});
const teamsOf = (id) => all('SELECT r.id, r.name, r.city FROM restaurant_riders t JOIN restaurants r ON r.id = t.restaurant_id WHERE t.rider_id = ? ORDER BY r.name', id);
function full(r) {
  const c = countryOf(r.country);
  return { id: r.id, name: r.name, phone: r.phone, country: r.country, city: r.city, vehicle: r.vehicle, plate: r.plate, status: r.status, statusNote: r.status_note, online: !!r.online,
           currency: c?.price_currency || 'EUR', documents: docsOf(r.id), documentTypes: docTypes(r.vehicle), checklist: checklist(r), teams: teamsOf(r.id), approvedAt: r.approved_at, createdAt: r.created_at };
}

/** Crear la ficha (sin r) o cambiarla. Un rider aprobado que cambia de nombre, país o vehículo vuelve a revisión */
function save(userId, b, r) {
  const d = { name: text(b.name, 80), phone: text(b.phone, 30), country: String(b.country || ''), city: text(b.city, 80), vehicle: oneOf(b.vehicle, VEHICLES, 'Vehículo'), plate: text(b.plate, 20).toUpperCase() || null };
  if (d.name.length < 2) throw err(400, 'Escribe tu nombre y apellidos');
  if (!/^\+?[\d\s().-]{6,30}$/.test(d.phone)) throw err(400, 'El teléfono no es válido');
  if (!get('SELECT 1 FROM countries WHERE code = ? AND active = 1', d.country)) throw err(400, 'Todavía no estamos en ese país');
  if (!d.city) throw err(400, 'Escribe tu municipio');
  if (MOTOR.includes(d.vehicle) && !d.plate) throw err(400, 'Escribe la matrícula');
  if (!MOTOR.includes(d.vehicle)) d.plate = null;
  const t = now(), keys = Object.keys(d);
  if (!r) {
    run(`INSERT INTO riders (user_id, ${keys.join(', ')}, created_at, updated_at) VALUES (${Array(keys.length + 3).fill('?').join(',')})`, userId, ...Object.values(d), t, t);
    return byUser(userId);
  }
  if (r.status === 'suspended') throw err(403, 'Tu cuenta de rider está suspendida. Contacta con soporte.');
  const again = r.status === 'approved' && ['name', 'country', 'vehicle', 'plate'].some(k => d[k] !== r[k]);
  if (d.country !== r.country && wallet.balanceOf(wallet.ofRider(r))) throw err(409, 'Antes de cambiar de país, deja tu saldo a cero');
  if (again && ordersOf(r.id).length) throw err(409, 'Termina primero el pedido que llevas');
  run(`UPDATE riders SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ?${again ? ", status = 'pending', status_note = NULL, submitted_at = ?" : ''} WHERE id = ?`, ...Object.values(d), t, ...(again ? [t] : []), r.id);
  if (again) offline(byId(r.id));
  return byId(r.id);
}
function addDocument(r, type, expires, body) {
  if (r.status === 'suspended') throw err(403, 'Tu cuenta de rider está suspendida. Contacta con soporte.');
  if (!docTypes(r.vehicle).some(t => t.key === type)) throw err(400, 'Documento no válido');
  R.storeDocument('rider', r.id, type, expires, body);
  live.rider(r);
}
function submit(r) {
  if (!['draft', 'rejected'].includes(r.status)) throw err(409, r.status === 'pending' ? 'Ya lo estamos revisando' : 'No hay nada que enviar');
  const missing = Object.entries(checklist(r)).filter(([, ok]) => !ok).map(([k]) => k);
  if (missing.length) throw err(400, 'Todavía faltan datos por completar', { missing });
  run("UPDATE riders SET status = 'pending', status_note = NULL, submitted_at = ?, updated_at = ? WHERE id = ?", now(), now(), r.id);
  live.rider(r);
}

// ── Conexión y posición ──────────────────────────────────────────────────────
function offline(r) {
  run('UPDATE riders SET online = 0, lat = NULL, lng = NULL, loc_at = NULL WHERE id = ?', r.id);
  closeOffers("rider_id = ? AND status = 'offered'", [r.id], 'expired');
  live.rider(r);
}
function setOnline(r, on, b) {
  if (!on) {
    if (ordersOf(r.id).length) throw err(409, 'Termina primero el pedido que llevas');
    return offline(r);
  }
  if (r.status !== 'approved') throw err(403, 'Todavía no puedes repartir: tu cuenta no está aprobada');
  if (!docsOk(r, d => d.status === 'approved')) throw err(409, 'Tienes algún documento caducado o sin aprobar. Súbelo otra vez para seguir repartiendo.');
  const p = point(b);
  run('UPDATE riders SET online = 1, lat = ?, lng = ?, loc_at = ? WHERE id = ?', p.lat, p.lng, now(), r.id);
  live.rider(r);
  dispatch();
}
const point = (b) => ({ lat: num(b?.lat, 'Ubicación', { min: -90, max: 90 }), lng: num(b?.lng, 'Ubicación', { min: -180, max: 180 }) });
function location(r, b) {
  const p = point(b), list = ordersOf(r.id);
  if (!r.online && !list.length) return false;                // desconectado: no se guarda por dónde va
  run('UPDATE riders SET lat = ?, lng = ?, loc_at = ? WHERE id = ?', p.lat, p.lng, now(), r.id);
  for (const o of list) if (o.status === 'picked_up') live.position(o, p);
  return true;
}

// ── Ofertas ──────────────────────────────────────────────────────────────────
const payFor = (c, km) => Math.round((c.rider_base + (km || 0) * O.ROAD * c.rider_km) / 10) * 10;
function closeOffers(where, params, status) {
  const list = all(`SELECT f.order_id, r.user_id FROM order_offers f JOIN riders r ON r.id = f.rider_id WHERE ${where.replace(/\b(rider_id|status|order_id|expires_at)\b/g, 'f.$1')}`, ...params);
  if (!list.length) return;
  run(`UPDATE order_offers SET status = '${status}' WHERE ${where}`, ...params);
  for (const f of list) live.offer(f.user_id, f.order_id);
}
/** Riders que pueden llevar un pedido, del más cercano al más lejano */
function candidates(o, rest) {
  const { searchKm } = settings(), t = now();
  return all(`SELECT r.* FROM riders r WHERE r.online = 1 AND r.status = 'approved' AND r.country = ? AND r.loc_at > ? AND r.user_id NOT IN (?, ?)
      AND NOT EXISTS (SELECT 1 FROM orders x WHERE x.rider_id = r.id AND x.${ACTIVE})
      AND NOT EXISTS (SELECT 1 FROM order_offers f WHERE f.rider_id = r.id AND f.status = 'offered')
      AND NOT EXISTS (SELECT 1 FROM order_offers f WHERE f.rider_id = r.id AND f.order_id = ? AND (f.status = 'rejected' OR f.tries >= 2 OR f.expires_at > ?))`,
  rest.country, t - FRESH, o.user_id || '', rest.owner_id, o.id, t - MIN)
    .map(r => ({ r, d: O.km(r, rest) })).filter(x => x.d <= searchKm && (o.payment !== 'cash' || wallet.cashOk(x.r.id, o.price_currency))).sort((a, b) => a.d - b.d).filter(x => docsOk(x.r, d => d.status === 'approved'));
}
/** Busca rider para los pedidos que lo necesitan. Se llama cada pocos segundos y también cuando algo cambia */
function dispatch() {
  const t = now(), { offerSeconds } = settings();
  closeOffers("status = 'offered' AND expires_at <= ?", [t], 'expired');
  for (const o of all(`SELECT * FROM orders WHERE courier = 'oldface' AND rider_id IS NULL AND (status = 'ready' OR (status = 'preparing' AND ready_at <= ?))
      AND NOT EXISTS (SELECT 1 FROM order_offers f WHERE f.order_id = orders.id AND f.status = 'offered') ORDER BY ready_at`, t + LEAD)) {
    const rest = o.restaurant_id && R.byId(o.restaurant_id);
    if (!rest || rest.lat == null) continue;
    const next = candidates(o, rest)[0];
    if (!next) continue;
    const pay = payFor(countryOf(rest.country), o.km);
    run(`INSERT INTO order_offers (order_id, rider_id, status, pay, km, tries, created_at, expires_at) VALUES (?,?,'offered',?,?,1,?,?)
         ON CONFLICT (order_id, rider_id) DO UPDATE SET status = 'offered', pay = excluded.pay, km = excluded.km, tries = tries + 1, expires_at = excluded.expires_at`,
    o.id, next.r.id, pay, next.d, t, t + offerSeconds * 1000);
    live.offer(next.r.user_id, o.id);
    toRider(next.r, '🛵 Nuevo pedido para repartir', `${rest.name} · tienes ${offerSeconds} segundos para aceptarlo`, { offerId: String(o.id) }, { urgent: true });
  }
}
/** Lo que ve el rider antes de aceptar: nada del cliente, solo la distancia */
function offerOf(r) {
  const f = get("SELECT * FROM order_offers WHERE rider_id = ? AND status = 'offered' AND expires_at > ?", r.id, now());
  const o = f && O.byId(f.order_id), rest = o && R.byId(o.restaurant_id);
  if (!rest) return null;
  return { orderId: o.id, code: o.code, restaurant: rest.name, address: rest.address, lat: rest.lat, lng: rest.lng, toRestaurantKm: f.km, deliveryKm: o.km, pay: f.pay, tip: o.tip, currency: o.price_currency,
           payment: o.payment, cash: o.payment === 'cash' ? o.total_local : 0, cashCurrency: o.currency, readyAt: o.ready_at, expiresAt: f.expires_at, leftMs: f.expires_at - now() };
}
const newPin = () => String(crypto.randomInt(10_000)).padStart(4, '0');
const firstName = (r) => r.name.split(' ')[0];
const tellAssigned = (o, r) => {
  O.changed(o);
  O.toCustomer(o, `${firstName(r)} llevará tu pedido.`);
};
function accept(r, orderId) {
  const o = tx(() => {
    const f = get("SELECT * FROM order_offers WHERE order_id = ? AND rider_id = ? AND status = 'offered' AND expires_at > ?", orderId, r.id, now());
    if (!f) throw err(409, 'Este pedido ya no está disponible');
    if (ordersOf(r.id).length) throw err(409, 'Termina primero el pedido que llevas');
    if (!run(`UPDATE orders SET rider_id = ?, rider_pay = ?, delivery_code = ?, updated_at = ? WHERE id = ? AND rider_id IS NULL AND courier = 'oldface' AND ${ACTIVE}`, r.id, f.pay, newPin(), now(), orderId).changes)
      throw err(409, 'Este pedido ya no está disponible');
    run("UPDATE order_offers SET status = 'accepted' WHERE id = ?", f.id);
    O.event(orderId, 'assigned', 'rider');
    return O.byId(orderId);
  });
  tellAssigned(o, r);
  O.toOwner(o, `${firstName(r)} recogerá el pedido ${o.code}`);
}
function reject(r, orderId) {
  if (!run("UPDATE order_offers SET status = 'rejected' WHERE order_id = ? AND rider_id = ? AND status = 'offered'", orderId, r.id).changes) return;
  live.offer(r.user_id, orderId);
  dispatch();
}

/** Asignar (o quitar, sin riderId) a mano: el restaurante a los suyos, el administrador a cualquiera aprobado */
function assign(o, riderId, actor) {
  const admin = actor === 'admin';
  if (o.type !== 'delivery') throw err(409, 'Este pedido se recoge en el local');
  if (!['preparing', 'ready'].includes(o.status)) throw err(409, 'Ese pedido ya no se puede cambiar de repartidor');
  if (!admin && o.courier === 'oldface' && o.rider_id) throw err(409, 'Ya va un rider de OldFace a por este pedido');
  let r = null;
  if (riderId != null) {
    r = byId(riderId);
    if (!r || (!admin && !get('SELECT 1 FROM restaurant_riders WHERE restaurant_id = ? AND rider_id = ?', o.restaurant_id, r.id))) throw err(404, 'Repartidor no encontrado');
    if (r.status !== 'approved') throw err(409, 'Ese repartidor todavía no está aprobado');
    if (r.id === o.rider_id) return o;
    if (ordersOf(r.id).length >= (admin ? 1 : MAX_OWN)) throw err(409, 'Ese repartidor ya lleva pedidos');
  }
  const courier = admin ? o.courier || 'oldface' : 'own', c = r && countryOf(r.country);
  tx(() => {
    if (!run(`UPDATE orders SET rider_id = ?, rider_pay = ?, delivery_code = ?, courier = ?, arrived_at = NULL, updated_at = ? WHERE id = ? AND status IN ('preparing', 'ready') AND rider_id IS ?`,
      r?.id ?? null, r && courier === 'oldface' ? payFor(c, o.km) : null, r ? newPin() : null, courier, now(), o.id, o.rider_id).changes) throw err(409, 'Este pedido ya ha cambiado. Vuelve a mirarlo.');
    O.event(o.id, r ? 'assigned' : 'unassigned', actor);
  });
  closeOffers("order_id = ? AND status = 'offered'", [o.id], 'cancelled');
  const d = O.byId(o.id), old = o.rider_id && byId(o.rider_id);
  if (old) { live.offer(old.user_id, o.id); toRider(old, o.restaurant_name, `El pedido ${o.code} ya no lo llevas tú.`); }
  if (r) { toRider(r, o.restaurant_name, `Te han asignado el pedido ${o.code}`, { orderId: String(o.id) }, { urgent: true }); tellAssigned(d, r); } else { O.changed(d); dispatch(); }
  return d;
}

// ── Pasos de la entrega ──────────────────────────────────────────────────────
function act(r, id, b) {
  const o = O.byId(id), t = now();
  if (!o || o.rider_id !== r.id) throw err(404, 'Pedido no encontrado');
  const mark = (set, v, where, msg) => { if (!run(`UPDATE orders SET ${set} = ?, updated_at = ? WHERE id = ? AND rider_id = ? AND ${where}`, v, t, o.id, r.id).changes) throw err(409, msg || 'Este pedido ya ha cambiado. Vuelve a mirarlo.'); return O.byId(o.id); };
  switch (b.action) {
    case 'arrived': {
      const d = mark('arrived_at', t, "status IN ('preparing', 'ready') AND arrived_at IS NULL");
      O.event(o.id, 'arrived', 'rider');
      O.changed(d);
      O.toOwner(d, `${firstName(r)} ha llegado a recoger el pedido ${o.code}`);
      break;
    }
    case 'pickup': {
      const d = O.move(o, ['preparing', 'ready'], 'picked_up', 'rider', { picked_at: t, eta_at: Math.round(t + O.travelMin(o.km) * MIN) });
      O.toCustomer(d, `${firstName(r)} va de camino con tu pedido.`);
      break;
    }
    case 'door': {
      const d = mark('door_at', t, "status = 'picked_up' AND door_at IS NULL");
      O.event(o.id, 'door', 'rider');
      O.changed(d);
      O.toCustomer(d, `${firstName(r)} está en tu puerta. Dale el código ${o.delivery_code}.`, { urgent: true });
      break;
    }
    case 'deliver': {
      if (o.status !== 'picked_up') throw err(409, 'Primero recoge el pedido en el restaurante');
      if (!limit(`pin:${o.id}`, 8, 10 * MIN)) throw err(429, 'Demasiados intentos. Espera unos minutos o avisa a soporte.');
      const pin = Buffer.from(String(b.code || '').padEnd(4).slice(0, 8)), good = Buffer.from(o.delivery_code || '    ');
      if (!o.delivery_code || pin.length !== good.length || !crypto.timingSafeEqual(pin, good)) throw err(400, 'Ese no es el código. Pídeselo al cliente: lo ve en su pedido.');
      const d = O.move(o, ['picked_up'], 'delivered', 'rider', { issue: null });
      O.toCustomer(d, 'Pedido entregado. ¡Que aproveche!');
      dispatch();
      break;
    }
    case 'release': {                                          // solo antes de recogerlo: vuelve a buscarse rider
      const reason = text(b.reason, 200);
      tx(() => {
        if (!run("UPDATE orders SET rider_id = NULL, rider_pay = NULL, delivery_code = NULL, arrived_at = NULL, updated_at = ? WHERE id = ? AND rider_id = ? AND status IN ('preparing', 'ready')", t, o.id, r.id).changes)
          throw err(409, 'Ya has recogido el pedido. Si tienes un problema, avisa a soporte.');
        run(`INSERT INTO order_offers (order_id, rider_id, status, pay, km, tries, created_at, expires_at) VALUES (?,?,'rejected',0,0,1,?,?) ON CONFLICT (order_id, rider_id) DO UPDATE SET status = 'rejected'`, o.id, r.id, t, t);
        O.event(o.id, 'unassigned', 'rider');
      });
      O.changed(O.byId(o.id));
      live.offer(r.user_id, o.id);
      O.toOwner(o, `${firstName(r)} no puede llevar el pedido ${o.code}${reason ? `: ${reason}` : ''}`, { urgent: o.courier === 'own' });
      dispatch();
      break;
    }
    case 'issue': {
      const reason = text(b.reason, 200);
      if (!reason) throw err(400, 'Cuéntanos qué pasa');
      const d = mark('issue', reason, "status = 'picked_up'");
      O.event(o.id, 'issue', 'rider');
      O.changed(d);
      break;
    }
    default: throw err(400, 'Acción no válida');
  }
}
/** Pedido para el rider que lo lleva. El cliente y su dirección, solo mientras está en marcha */
function forRider(o) {
  const rest = o.restaurant_id && R.byId(o.restaurant_id), open = O.OPEN.includes(o.status);
  return {
    id: o.id, code: o.code, status: o.status, own: o.courier === 'own', restaurant: o.restaurant_name, pay: o.rider_pay, tip: o.tip, payment: o.payment, currency: o.price_currency, km: o.km, readyAt: o.ready_at, etaAt: o.eta_at,
    updatedAt: o.updated_at, cash: o.payment === 'cash' ? o.total_local : 0, cashCurrency: o.currency, change: open && o.cash_from ? Math.max(0, o.cash_from - o.total_local) : 0, cashFrom: open ? o.cash_from : null,
    ...(open ? {
      arrived: !!o.arrived_at, door: !!o.door_at, issue: o.issue, pickup: rest ? { address: rest.address, note: rest.address_note, phone: rest.phone, lat: rest.lat, lng: rest.lng } : null,
      customer: { name: o.customer_name, phone: o.customer_phone, address: o.address, addressNote: o.address_note, note: o.note, lat: o.lat, lng: o.lng },
      items: O.itemsOf(o.id).map(i => ({ name: i.name, qty: i.qty, options: i.options.map(x => x.name) })),
    } : {}),
  };
}
/** Todo lo que necesita la app al abrirse o cuando algo cambia */
function home(r) {
  const { riderDebt } = wallet.settings(), balance = wallet.balanceOf(wallet.ofRider(r));
  return { rider: { ...full(r), ...reviews.riderRating(r.id) }, orders: ordersOf(r.id).map(forRider), offer: offerOf(r), wallet: { balance, debtLimit: riderDebt, blocked: balance <= -riderDebt } };
}
function earnings(r, from, before) {
  const t = now(), start = Number.isFinite(from) && from > t - 2 * 86_400_000 && from <= t ? from : t - 86_400_000;
  const sum = (since) => get("SELECT count(*) orders, COALESCE(sum(CASE WHEN courier = 'oldface' THEN COALESCE(rider_pay, 0) + tip ELSE 0 END), 0) pay, COALESCE(sum(CASE WHEN courier = 'oldface' AND payment = 'cash' THEN total_local ELSE 0 END), 0) cash FROM orders WHERE rider_id = ? AND status = 'delivered' AND updated_at >= ?", r.id, since);
  const list = all("SELECT * FROM orders WHERE rider_id = ? AND status = 'delivered' AND id < ? ORDER BY id DESC LIMIT 31", r.id, before || 1e15);
  return { today: sum(start), week: sum(start - 6 * 86_400_000), currency: countryOf(r.country)?.price_currency || 'EUR', cashCurrency: countryOf(r.country)?.currency || 'EUR', orders: list.slice(0, 30).map(forRider), more: list.length > 30 };
}

// ── Repartidores propios de un restaurante ───────────────────────────────────
const LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function teamCode(rest, fresh) {
  if (rest.team_code && !fresh) return rest.team_code;
  for (;;) {
    const code = Array.from({ length: 8 }, () => LETTERS[crypto.randomInt(LETTERS.length)]).join('');
    if (get('SELECT 1 FROM restaurants WHERE team_code = ?', code)) continue;
    run('UPDATE restaurants SET team_code = ? WHERE id = ?', code, rest.id);
    return code;
  }
}
const team = (rest) => all('SELECT r.* FROM restaurant_riders t JOIN riders r ON r.id = t.rider_id WHERE t.restaurant_id = ? ORDER BY r.name', rest.id)
  .map(r => ({ id: r.id, name: r.name, phone: r.phone, vehicle: r.vehicle, plate: r.plate, approved: r.status === 'approved', online: !!r.online, busy: ordersOf(r.id).length }));
function joinTeam(r, code) {
  if (!limit(`team:${r.user_id}`, 10, 60 * MIN)) throw err(429, 'Demasiados intentos. Espera un rato.');
  const c = String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, ''), rest = c.length === 8 && get("SELECT * FROM restaurants WHERE team_code = ? AND status = 'approved'", c);
  if (!rest) throw err(404, 'Ese código no es de ningún restaurante');
  if (run('INSERT OR IGNORE INTO restaurant_riders (restaurant_id, rider_id, created_at) VALUES (?,?,?)', rest.id, r.id, now()).changes) {
    push.notify(rest.owner_id, rest.name, `${r.name} se ha unido a tus repartidores`, { restaurantId: String(rest.id) });
    live.restaurant(rest, { owner: true });
  }
}
function leaveTeam(restaurantId, riderId) {
  if (get(`SELECT 1 FROM orders WHERE restaurant_id = ? AND rider_id = ? AND courier = 'own' AND ${ACTIVE}`, restaurantId, riderId)) throw err(409, 'Todavía lleva un pedido de este restaurante');
  if (!run('DELETE FROM restaurant_riders WHERE restaurant_id = ? AND rider_id = ?', restaurantId, riderId).changes) throw err(404, 'Repartidor no encontrado');
  const r = byId(riderId);
  live.rider(r);
}

// ── Administración ───────────────────────────────────────────────────────────
/** Suspender o borrar: los pedidos sin recoger se vuelven a repartir; los ya recogidos quedan marcados para que alguien los mire */
function dropOrders(r) {
  for (const o of ordersOf(r.id)) {
    if (o.status === 'picked_up') run('UPDATE orders SET issue = ?, updated_at = ? WHERE id = ?', 'El rider ya no está disponible', now(), o.id);
    else { run('UPDATE orders SET rider_id = NULL, rider_pay = NULL, delivery_code = NULL, arrived_at = NULL, updated_at = ? WHERE id = ?', now(), o.id); O.event(o.id, 'unassigned', 'system');
      if (o.courier === 'own') O.toOwner(o, `El pedido ${o.code} se ha quedado sin repartidor`, { urgent: true }); }
    O.changed(O.byId(o.id));
  }
}
const STATUS_TEXT = { approved: '✅ ¡Ya puedes repartir! Conéctate para recibir pedidos.', rejected: 'Hay algo que corregir en tu registro. Toca para ver qué.', suspended: 'Tu cuenta de rider está suspendida. Contacta con soporte.' };
function setStatus(r, status, note) {
  oneOf(status, ['approved', 'rejected', 'suspended'], 'Estado');
  if (status === 'approved') {
    if (!['pending', 'suspended'].includes(r.status)) throw err(409, 'Solo se puede aprobar un rider enviado a revisión');
    if (!docsOk(r, d => d.status === 'approved')) throw err(409, 'Antes aprueba todos sus documentos obligatorios');
  } else {
    if (!note) throw err(400, 'Explica el motivo: lo verá el rider');
    if (status === 'rejected' && r.status !== 'pending') throw err(409, 'Solo se puede rechazar un rider en revisión');
  }
  run('UPDATE riders SET status = ?, status_note = ?, approved_at = COALESCE(approved_at, ?), updated_at = ? WHERE id = ?', status, status === 'approved' ? null : note, status === 'approved' ? now() : null, now(), r.id);
  if (status !== 'approved') { dropOrders(r); offline(r); }
  live.rider(r);
  toRider(r, 'Riders OldFace', STATUS_TEXT[status]);
  dispatch();
}
/** Cuenta de OldFace eliminada */
function forgetUser(userId) {
  const r = byUser(userId);
  if (!r) return;
  const docs = all('SELECT file FROM rider_documents WHERE rider_id = ?', r.id);
  dropOrders(r);
  offline(r);
  wallet.forget('rider', r.id);
  run('DELETE FROM riders WHERE id = ?', r.id);
  docs.forEach(d => files.remove('private', d.file));
  dispatch();
}

function tick() {
  for (const r of all('SELECT * FROM riders WHERE online = 1 AND loc_at < ?', now() - LOST)) {
    if (ordersOf(r.id).length) continue;
    offline(r);
    toRider(r, 'Riders OldFace', 'Te hemos desconectado porque no recibíamos tu ubicación. Vuelve a conectarte para recibir pedidos.');
  }
  dispatch();
}
const start = () => setInterval(() => { try { tick(); } catch (e) { console.error('[delivery] reparto:', e.message); } }, Number(process.env.DELIVERY_TICK_MS) || 4_000).unref();

// Lo que orders.js necesita de aquí (sin que se importen el uno al otro)
Object.assign(O.hooks, {
  dispatch, assign,
  taken: (o) => closeOffers("order_id = ? AND status = 'offered'", [o.id], 'cancelled'),   // ya lo lleva otro
  closed: (o) => {                                             // pedido cancelado: fuera ofertas y aviso al rider
    closeOffers("order_id = ? AND status = 'offered'", [o.id], 'cancelled');
    const r = o.rider_id && byId(o.rider_id);
    if (r) toRider(r, o.restaurant_name, `El pedido ${o.code} se ha cancelado. No hace falta que lo lleves.`, {}, { urgent: true });
  },
  ready: (o) => { const r = o.rider_id && byId(o.rider_id); if (r) toRider(r, o.restaurant_name, `El pedido ${o.code} está listo para recoger`, { orderId: String(o.id) }); else dispatch(); },
});

module.exports = { VEHICLES, byId, byUser, full, docsOf, docTypes, save, addDocument, submit, setOnline, location, accept, reject, act, home, earnings, teamCode, team, joinTeam, leaveTeam, setStatus, forgetUser, ordersOf, start };
