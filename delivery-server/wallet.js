/**
 * wallet — cuentas entre OldFace y los restaurantes y riders: libro de movimientos, retiradas, ingresos y planes.
 *
 * Saldo = suma de `ledger`: positivo, lo que OldFace les debe; negativo, lo que deben ellos (por ejemplo, el efectivo cobrado).
 * Los apuntes no se cambian ni se borran: si algo está mal, se añade otro. Siempre en la moneda de los precios del país.
 *
 * Al entregar un pedido (en la misma transacción que lo marca como entregado):
 *   restaurante  + platos − su descuento − comisión (+ envío y propina si reparte él) − total, si el dinero lo ha cobrado él
 *   rider        + lo suyo por la entrega + propina entera             − total, si ha cobrado en efectivo
 */
const crypto = require('crypto');
const { all, get, run, tx, now, getSetting } = require('./db');
const stripe = require('./stripe');
const live = require('./realtime');
const push = require('./push');
const { err, text, num, oneOf, limit, DAY } = require('./util');

const IBAN = new Set(['ES', 'PT', 'FR', 'IT', 'DE', 'GB', 'IE', 'BE', 'NL', 'LU', 'CH', 'AT', 'AD', 'PL', 'RO', 'GR', 'DO']);
const GRACE = 5 * DAY;                 // plan sin pagar: días que se mantiene antes de volver al plan sin cuota
const CARD_WAIT = 60 * 60_000;         // un ingreso con tarjeta sin terminar se descarta

const settings = () => { const s = getSetting('app', {}); return { minPayout: s.minPayout ?? 1000, riderDebt: s.riderDebt ?? 10000 }; };
const countryOf = (code) => get('SELECT * FROM countries WHERE code = ?', code);
const ofRestaurant = (r) => ({ type: 'restaurant', id: r.id, userId: r.owner_id, country: r.country, name: r.name });
const ofRider = (r) => ({ type: 'rider', id: r.id, userId: r.user_id, country: r.country, name: r.name });
/** Dueño de una cuenta por tipo e id (null si se eliminó) */
function ownerOf(type, id) {
  const r = get(`SELECT * FROM ${type === 'rider' ? 'riders' : 'restaurants'} WHERE id = ?`, id);
  return r ? (type === 'rider' ? ofRider : ofRestaurant)(r) : null;
}
const tell = (w, body) => { if (w) push.notify(w.userId, w.type === 'rider' ? 'Riders OldFace' : w.name, body, w.type === 'rider' ? { tab: 'earnings' } : { restaurantId: String(w.id), tab: 'money' }, w.type === 'rider' ? { app: 'riders' } : {}); };
const changed = (w) => { if (w) live.wallet(w.userId); };

// ── Libro ────────────────────────────────────────────────────────────────────
const add = (w, currency, amount, kind, { orderId = null, refId = null, note = null } = {}) => { if (amount) run('INSERT INTO ledger (owner_type, owner_id, currency, amount, kind, order_id, ref_id, note, at) VALUES (?,?,?,?,?,?,?,?,?)', w.type, w.id, currency, amount, kind, orderId, refId, note, now()); };
const balance = (type, id, currency) => get('SELECT COALESCE(sum(amount), 0) n FROM ledger WHERE owner_type = ? AND owner_id = ? AND currency = ?', type, id, currency).n;
const currencyOf = (w) => countryOf(w.country)?.price_currency || 'EUR';
const balanceOf = (w) => balance(w.type, w.id, currencyOf(w));
/** Pedido entregado: se reparte el dinero. Se llama dentro de la transacción que lo marca como entregado */
function settle(o, commission) {
  const cur = o.price_currency, ref = { orderId: o.id }, own = o.courier === 'own', rider = !own && o.rider_id ? { type: 'rider', id: o.rider_id } : null;
  // Quién tiene el dinero del cliente: con tarjeta, OldFace; Pago Móvil y recogida o reparto propio, el restaurante; si no, el rider
  const collector = o.payment === 'card' ? null : o.payment === 'mobile' || own || o.type === 'pickup' ? 'restaurant' : 'rider';
  if (o.restaurant_id) {
    const w = { type: 'restaurant', id: o.restaurant_id };
    add(w, cur, o.subtotal - (o.discount_by === 'restaurant' ? o.discount : 0) + (own ? o.fee : 0), 'sale', ref);
    add(w, cur, -commission, 'commission', ref);
    if (own) add(w, cur, o.tip, 'tip', ref);
    if (collector === 'restaurant') add(w, cur, -o.total, 'collected', ref);
  }
  if (rider) {
    add(rider, cur, o.rider_pay || 0, 'delivery', ref);
    add(rider, cur, o.tip, 'tip', ref);
    if (collector === 'rider') add(rider, cur, -o.total, 'collected', ref);
  }
}
/** ¿Puede seguir cobrando en efectivo este rider? (no, si ya debe demasiado) */
const cashOk = (riderId, currency) => balance('rider', riderId, currency) > -settings().riderDebt;

// ── Datos para cobrar: cifrados; en la app y en las listas solo se ve el final ──
const KEY = crypto.createHash('sha256').update(`oldface-delivery-account:${process.env.RTC_SECRET || ''}`).digest();
function encrypt(data) {
  const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', KEY, iv), out = Buffer.concat([c.update(JSON.stringify(data), 'utf8'), c.final()]);
  return `v1:${iv.toString('base64')}:${c.getAuthTag().toString('base64')}:${out.toString('base64')}`;
}
function decrypt(blob) {
  try {
    const [, iv, tag, data] = String(blob).split(':'), d = crypto.createDecipheriv('aes-256-gcm', KEY, Buffer.from(iv, 'base64'));
    d.setAuthTag(Buffer.from(tag, 'base64'));
    return JSON.parse(Buffer.concat([d.update(Buffer.from(data, 'base64')), d.final()]).toString('utf8'));
  } catch { return null; }
}
function validIban(iban) {
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(iban)) return false;
  let r = 0;
  for (const d of (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, ch => String(ch.charCodeAt(0) - 55))) r = (r * 10 + Number(d)) % 97;
  return r === 1;
}
/** Cómo se paga en cada país: IBAN en Europa, Pago Móvil en Venezuela y cuenta del banco en el resto */
const methodOf = (c) => (c?.mobile_pay ? 'mobile' : IBAN.has(c?.code) ? 'iban' : 'bank');
const accountRow = (w) => get('SELECT * FROM payout_accounts WHERE owner_type = ? AND owner_id = ?', w.type, w.id);
function setAccount(w, b) {
  const method = methodOf(countryOf(w.country)), holder = text(b.holder, 80), digits = (v) => String(v || '').replace(/\D/g, '');
  if (holder.length < 2) throw err(400, 'Escribe el nombre del titular');
  let d, tail;
  if (method === 'iban') {
    const iban = String(b.iban || '').replace(/\s+/g, '').toUpperCase();
    if (!validIban(iban)) throw err(400, 'El IBAN no es válido');
    d = { holder, iban }; tail = iban;
  } else {
    const bank = text(b.bank, 60);
    if (!bank) throw err(400, 'Escribe el banco');
    if (method === 'mobile') {
      const phone = digits(b.phone), doc = text(b.doc, 20).toUpperCase();
      if (!/^\d{10,13}$/.test(phone)) throw err(400, 'El teléfono no es válido');
      if (!/^[VEJGP]?-?[\d.-]{6,14}$/.test(doc)) throw err(400, 'La cédula o el RIF no es válido');
      d = { holder, bank, phone, doc }; tail = phone;
    } else {
      const account = String(b.account || '').replace(/[\s-]/g, '').toUpperCase(), routing = digits(b.routing);
      if (!/^[A-Z0-9]{5,34}$/.test(account)) throw err(400, 'El número de cuenta no es válido');
      d = { holder, bank, account, routing }; tail = account;
    }
  }
  run(`INSERT INTO payout_accounts (owner_type, owner_id, method, data, hint, updated_at) VALUES (?,?,?,?,?,?)
       ON CONFLICT (owner_type, owner_id) DO UPDATE SET method = excluded.method, data = excluded.data, hint = excluded.hint, updated_at = excluded.updated_at`, w.type, w.id, method, encrypt(d), `•••• ${tail.slice(-4)}`, now());
  changed(w);
}
/** Datos de Pago Móvil del restaurante, para que el cliente le pague a él (null si no los ha puesto) */
function mobileOf(r) {
  const x = get("SELECT data FROM payout_accounts WHERE owner_type = 'restaurant' AND owner_id = ? AND method = 'mobile'", r.id);
  return x ? decrypt(x.data) : null;
}

// ── Retiradas (out) e ingresos (in) ──────────────────────────────────────────
const transfer = (w, b) => {
  const t = now(), id = Number(run(`INSERT INTO transfers (owner_type, owner_id, owner_name, kind, method, currency, amount, status, account, hint, reference, created_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    w.type, w.id, w.name, b.kind, b.method, b.currency, b.amount, b.status || 'pending', b.account ?? null, b.hint ?? null, b.reference ?? null, t).lastInsertRowid);
  return id;
};
const pending = (w, kind) => get("SELECT count(*) n FROM transfers WHERE owner_type = ? AND owner_id = ? AND kind = ? AND status = 'pending'", w.type, w.id, kind).n;
function withdraw(w, b) {
  const { minPayout } = settings(), amount = num(b.amount, 'Cantidad', { min: 1, int: true }), acc = accountRow(w), currency = currencyOf(w);
  if (!acc || acc.method !== methodOf(countryOf(w.country))) throw err(409, 'Pon primero los datos para cobrar');
  tx(() => {
    if (pending(w, 'out')) throw err(409, 'Ya tienes una retirada en camino');
    if (amount > balance(w.type, w.id, currency)) throw err(409, 'No tienes tanto saldo');
    if (amount < minPayout) throw err(400, 'La cantidad es menor que el mínimo para retirar', { minPayout });
    const id = transfer(w, { kind: 'out', method: acc.method, currency, amount, account: acc.data, hint: acc.hint });
    add(w, currency, -amount, 'withdrawal', { refId: id });   // se aparta ya: no se puede pedir dos veces
  });
  changed(w);
  live.money();
}
/** Ingresar por transferencia o Pago Móvil a OldFace: lo confirma el administrador cuando lo ve en el banco */
function declare(w, b) {
  const amount = num(b.amount, 'Cantidad', { min: 100, max: 1_000_000_00, int: true }), reference = text(b.reference, 60);
  if (!countryOf(w.country)?.pay_info) throw err(409, 'Aún no hay datos para ingresar en tu país. Contacta con soporte.');
  if (reference.length < 4) throw err(400, 'Escribe la referencia del pago');
  if (pending(w, 'in') >= 3) throw err(409, 'Ya tienes varios ingresos por confirmar');
  transfer(w, { kind: 'in', method: 'transfer', currency: currencyOf(w), amount, reference });
  changed(w);
  live.money();
}
const cardFor = (c) => !!(c?.card && c.price_currency === c.currency && stripe.status().ready);
/** Ingresar con tarjeta → lo que necesita la app para enseñar el formulario de la pasarela */
async function depositCard(w, b) {
  const c = countryOf(w.country), amount = num(b.amount, 'Cantidad', { min: 100, max: 5_000_00, int: true });
  if (!cardFor(c)) throw err(409, 'El pago con tarjeta no está disponible ahora mismo');
  if (!limit(`deposit:${w.userId}`, 20, DAY)) throw err(429, 'Demasiados intentos por hoy');
  const id = transfer(w, { kind: 'in', method: 'card', currency: c.price_currency, amount, status: 'card' });
  try {
    const pi = await stripe.createIntent({ amount, currency: c.price_currency, description: `OldFace · saldo de ${w.name}`.slice(0, 200), metadata: { transfer: id }, key: crypto.randomUUID() });
    run('UPDATE transfers SET intent_id = ? WHERE id = ?', pi.id, id);
    const s = stripe.status();
    return { id, clientSecret: pi.client_secret, publishableKey: s.publishableKey, testMode: s.testMode, amount, currency: c.price_currency };
  } catch (e) { run('DELETE FROM transfers WHERE id = ?', id); throw e; }
}
/** Mira en Stripe si un ingreso con tarjeta está cobrado y lo apunta (una sola vez) → ¿cobrado? */
async function checkDeposit(t) {
  if (!t.intent_id) return false;
  const pi = await stripe.retrieve(t.intent_id);
  if (pi.status !== 'succeeded' || pi.amount_received !== t.amount || String(pi.currency).toUpperCase() !== t.currency || String(pi.metadata?.transfer) !== String(t.id)) return false;
  tx(() => {
    if (run("UPDATE transfers SET status = 'paid', done_at = ? WHERE id = ? AND status = 'card'", now(), t.id).changes) add({ type: t.owner_type, id: t.owner_id }, t.currency, t.amount, 'deposit', { refId: t.id });
  });
  changed(ownerOf(t.owner_type, t.owner_id));
  return true;
}
async function confirmDeposit(w, id) {
  const t = get("SELECT * FROM transfers WHERE id = ? AND owner_type = ? AND owner_id = ? AND method = 'card'", id, w.type, w.id);
  if (!t) throw err(404, 'No encontrado');
  if (t.status !== 'paid' && !(await checkDeposit(t))) throw err(402, 'El pago con tarjeta no se ha podido completar');
}
/** El administrador cierra una retirada o un ingreso: paid (hecho) o rejected (con motivo) */
function closeTransfer(id, status, note) {
  oneOf(status, ['paid', 'rejected'], 'Estado');
  if (status === 'rejected' && !note) throw err(400, 'Explica el motivo');
  const t = get('SELECT * FROM transfers WHERE id = ?', id), w = t && ownerOf(t.owner_type, t.owner_id);
  if (!t) throw err(404, 'No encontrado');
  tx(() => {
    // Los datos del banco se borran en cuanto deja de hacer falta tenerlos aquí
    if (!run("UPDATE transfers SET status = ?, note = ?, account = NULL, done_at = ? WHERE id = ? AND status = 'pending'", status, note || null, now(), id).changes) throw err(409, 'Ya estaba resuelto');
    const who = { type: t.owner_type, id: t.owner_id };
    if (t.kind === 'out' && status === 'rejected') add(who, t.currency, t.amount, 'withdrawal_back', { refId: id });
    if (t.kind === 'in' && status === 'paid') add(who, t.currency, t.amount, 'deposit', { refId: id });
  });
  tell(w, t.kind === 'out' ? (status === 'paid' ? '💶 Tu retirada está hecha: el dinero va camino de tu cuenta.' : `No se ha podido hacer tu retirada: ${note}. El dinero vuelve a tu saldo.`)
    : status === 'paid' ? 'Hemos recibido tu ingreso. Ya está en tu saldo.' : `No hemos podido confirmar tu ingreso: ${note}`);
  changed(w);
  live.money();
}
/** Apunte a mano del administrador (compensaciones y correcciones) */
function adjust(type, id, b) {
  const w = ownerOf(oneOf(type, ['restaurant', 'rider'], 'Cuenta'), id), amount = num(b.amount, 'Cantidad', { min: -1_000_000_00, max: 1_000_000_00, int: true }), note = text(b.note, 200);
  if (!w) throw err(404, 'Cuenta no encontrada');
  if (!amount) throw err(400, 'La cantidad no puede ser cero');
  if (!note) throw err(400, 'Escribe el motivo: lo verá en sus movimientos');
  add(w, currencyOf(w), amount, 'adjust', { note });
  tell(w, 'Hay un movimiento nuevo en tu saldo. Toca para verlo.');
  changed(w);
  live.money();
}

// ── Planes ───────────────────────────────────────────────────────────────────
const priceOf = (plan, currency) => (currency === 'EUR' ? plan.price_eur : currency === 'USD' ? plan.price_usd : plan.price_eur || plan.price_usd ? null : 0);
const freePlan = () => get('SELECT * FROM plans WHERE active = 1 AND price_eur = 0 AND price_usd = 0 ORDER BY sort_order, id LIMIT 1');
const subOf = (id) => get('SELECT * FROM subscriptions WHERE restaurant_id = ?', id);
/** Un mes después, sin saltarse meses cortos (31 de enero → 28 de febrero) */
function nextMonth(ms) {
  const d = new Date(ms), day = d.getUTCDate();
  d.setUTCDate(1); d.setUTCMonth(d.getUTCMonth() + 1);
  d.setUTCDate(Math.min(day, new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate()));
  return d.getTime();
}
const setPlan = (restaurantId, planId) => run('UPDATE restaurants SET plan_id = ?, updated_at = ? WHERE id = ?', planId, now(), restaurantId);
/** Elegir plan. Con cuota: se paga el primer mes con el saldo. Al plan sin cuota se pasa al acabar el mes ya pagado */
function subscribe(r, planId) {
  const plan = get('SELECT * FROM plans WHERE id = ? AND active = 1', num(planId, 'Plan', { min: 1, int: true })), w = ofRestaurant(r), currency = currencyOf(w);
  if (!plan) throw err(404, 'Plan no encontrado');
  if (r.status !== 'approved') throw err(409, 'Podrás elegir plan cuando tu negocio esté aprobado');
  const price = priceOf(plan, currency), sub = subOf(r.id);
  if (price === null) throw err(409, 'Este plan no está disponible en tu moneda');
  if (!price) {
    if (sub) run('UPDATE subscriptions SET cancel = 1 WHERE restaurant_id = ?', r.id); else setPlan(r.id, plan.id);
  } else if (sub?.plan_id === plan.id) run('UPDATE subscriptions SET cancel = 0 WHERE restaurant_id = ?', r.id);   // sigue con el mismo: no se cobra otra vez
  else {
    tx(() => {
      const have = balance('restaurant', r.id, currency);
      if (have < price) throw err(402, 'No tienes saldo para pagar este plan', { missing: price - have });
      add(w, currency, -price, 'plan', { note: plan.name });
      const t = now();
      run(`INSERT INTO subscriptions (restaurant_id, plan_id, price, currency, started_at, renews_at) VALUES (?,?,?,?,?,?)
        ON CONFLICT (restaurant_id) DO UPDATE SET plan_id = excluded.plan_id, price = excluded.price, currency = excluded.currency, started_at = excluded.started_at, renews_at = excluded.renews_at, cancel = 0, notified_at = NULL`, r.id, plan.id, price, currency, t, nextMonth(t));
      setPlan(r.id, plan.id);
    });
  }
  changed(w);
  live.restaurant(r, { owner: true });
}
/** Renovaciones: se cobra del saldo; si no llega, hay unos días para pagar y después vuelve al plan sin cuota */
function renew() {
  const t = now();
  for (const s of all('SELECT * FROM subscriptions WHERE renews_at <= ?', t)) {
    const r = get('SELECT * FROM restaurants WHERE id = ?', s.restaurant_id), w = ofRestaurant(r), plan = get('SELECT * FROM plans WHERE id = ? AND active = 1', s.plan_id), price = plan && priceOf(plan, s.currency);
    if (!s.cancel && price && balance('restaurant', r.id, s.currency) >= price) {
      tx(() => { add(w, s.currency, -price, 'plan', { note: plan.name }); run('UPDATE subscriptions SET price = ?, renews_at = ?, notified_at = NULL WHERE restaurant_id = ?', price, nextMonth(Math.max(s.renews_at, t - GRACE)), r.id); });
    } else if (s.cancel || !price || t > s.renews_at + GRACE) {
      tx(() => { run('DELETE FROM subscriptions WHERE restaurant_id = ?', r.id); setPlan(r.id, freePlan()?.id ?? null); });
      tell(w, s.cancel ? 'Tu plan ha terminado. Tu negocio sigue publicado con el plan sin cuota.' : 'Tu plan ha terminado porque no se ha podido cobrar. Tu negocio sigue publicado con el plan sin cuota.');
      live.restaurant(r, { owner: true });
    } else if (!s.notified_at || s.notified_at < t - DAY) {
      run('UPDATE subscriptions SET notified_at = ? WHERE restaurant_id = ?', t, r.id);
      tell(w, `No hay saldo para renovar tu plan ${plan.name}. Añade saldo para no perderlo.`);
    } else continue;
    changed(w);
  }
}

// ── Lectura ──────────────────────────────────────────────────────────────────
const publicTransfer = (t) => ({ id: t.id, kind: t.kind, method: t.method, amount: t.amount, currency: t.currency, status: t.status, hint: t.hint, reference: t.reference, note: t.note, createdAt: t.created_at, doneAt: t.done_at });
const entries = (type, id, before) => all(`SELECT l.id, l.amount, l.currency, l.kind, l.note, l.at, l.order_id orderId, o.code FROM ledger l LEFT JOIN orders o ON o.id = l.order_id WHERE l.owner_type = ? AND l.owner_id = ? AND l.id < ? ORDER BY l.id DESC LIMIT 31`, type, id, before || 1e15);
/** Todo lo de la pantalla Dinero de un restaurante o de un rider */
function home(w, before) {
  const c = countryOf(w.country), acc = accountRow(w), method = methodOf(c), list = entries(w.type, w.id, before), { minPayout, riderDebt } = settings(), bal = balanceOf(w), sub = w.type === 'restaurant' && subOf(w.id);
  return {
    balance: bal, currency: currencyOf(w), method, account: acc?.method === method ? { hint: acc.hint } : null, minPayout, card: cardFor(c), payInfo: c?.pay_info || null,
    ...(w.type === 'rider' ? { debtLimit: riderDebt, blocked: bal <= -riderDebt } : { subscription: sub ? { planId: sub.plan_id, price: sub.price, renewsAt: sub.renews_at, cancel: !!sub.cancel, late: sub.renews_at <= now() } : null }),
    transfers: all("SELECT * FROM transfers WHERE owner_type = ? AND owner_id = ? AND status <> 'card' ORDER BY (status = 'pending') DESC, id DESC LIMIT 10", w.type, w.id).map(publicTransfer),
    entries: list.slice(0, 30), more: list.length > 30,
  };
}
/** Negocio o rider eliminado: fuera los datos del banco y el plan. Los apuntes se quedan (no llevan datos personales) y las retiradas ya pedidas se terminan */
function forget(type, id) {
  run('DELETE FROM payout_accounts WHERE owner_type = ? AND owner_id = ?', type, id);
  run("DELETE FROM transfers WHERE owner_type = ? AND owner_id = ? AND status = 'card' AND intent_id IS NULL", type, id);
  run("UPDATE transfers SET owner_name = NULL WHERE owner_type = ? AND owner_id = ? AND status <> 'pending'", type, id);
}
/** Cada pocos segundos: ingresos con tarjeta a medias y renovaciones */
async function tick() {
  renew();
  for (const t of all("SELECT * FROM transfers WHERE status = 'card'")) {
    try {
      if (await checkDeposit(t)) continue;
      if (t.created_at > now() - CARD_WAIT) continue;
      if (t.intent_id && (await stripe.cancel(t.intent_id)) !== 'canceled') continue;
      run("DELETE FROM transfers WHERE id = ? AND status = 'card'", t.id);
    } catch (e) { if (!e.gateway) console.error('[delivery] ingreso con tarjeta:', e.message); }
  }
}

module.exports = { ofRestaurant, ofRider, ownerOf, add, balance, balanceOf, settle, cashOk, settings, setAccount, mobileOf, withdraw, declare, depositCard, confirmDeposit, closeTransfer, adjust, subscribe, home, entries,
                   publicTransfer, cardFor, decrypt, forget, tick, tell, changed, countryOf };
