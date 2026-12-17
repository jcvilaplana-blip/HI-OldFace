/**
 * promos — promociones: un porcentaje, una cantidad o el envío gratis. Con código, o automáticas si no lo llevan.
 * Cada una la paga quien la crea: el restaurante (sale de su venta y no paga comisión por ese dinero) u OldFace.
 * Un código escrito por el cliente manda sobre las automáticas; entre estas, la que más le descuenta. Nunca se suman.
 * Cuentan como usadas en los pedidos que siguen en pie y en los que se están pagando con tarjeta.
 */
const { all, get, run, now } = require('./db');
const { err, text, num, bool, oneOf } = require('./util');

const MAX = { perRestaurant: 20, share: 0.9 };      // un descuento nunca pasa del 90 % de los platos
const ALIVE = "status NOT IN ('cancelled', 'rejected')";
const cleanCode = (v) => String(v ?? '').replace(/\s+/g, '').toUpperCase().slice(0, 30);
const running = (p, t = now()) => !!p.active && (!p.starts_at || p.starts_at <= t) && (!p.ends_at || p.ends_at > t);
const fits = (p, r, c) => (p.restaurant_id === null || p.restaurant_id === r.id) && (!p.country || p.country === r.country) && (!p.currency || p.currency === c.price_currency);
/** Veces usada, en total o por un cliente. key: la petición en curso, que no cuenta */
function used(id, userId, key = '') {
  const who = userId ? ' AND user_id = ?' : '', p = userId ? [userId] : [];
  return get(`SELECT count(*) n FROM orders WHERE promo_id = ? AND ${ALIVE}${who}`, id, ...p).n + get(`SELECT count(*) n FROM checkouts WHERE promo_id = ? AND created_at > 0 AND client_key <> ?${who}`, id, String(key), ...p).n;
}

/** Lo que descuenta en un carrito → { discount }, o { problem, minOrder } si no se puede usar. x: { userId, r, type, subtotal, fee, key } */
function evaluate(p, x) {
  const own = p.paid_by === 'restaurant';
  if (p.kind === 'free_delivery' && x.type !== 'delivery') return { problem: 'delivery' };
  if (p.max_uses && used(p.id, null, x.key) >= p.max_uses) return { problem: 'gone' };
  if (p.per_user && used(p.id, x.userId, x.key) >= p.per_user) return { problem: 'used' };
  if (p.first_order && get(`SELECT 1 FROM orders WHERE user_id = ? AND ${ALIVE}${own ? ' AND restaurant_id = ?' : ''} LIMIT 1`, x.userId, ...(own ? [x.r.id] : []))) return { problem: 'first' };
  if (x.subtotal < p.min_order) return { problem: 'min', minOrder: p.min_order };
  if (p.kind === 'free_delivery') return { discount: x.fee };
  const raw = p.kind === 'amount' ? p.value : Math.round(x.subtotal * p.value / 100);
  return { discount: Math.min(raw, p.max_discount ?? Infinity, Math.floor(x.subtotal * MAX.share)) };
}
const automatic = (r, c) => all('SELECT * FROM promos WHERE code IS NULL AND active = 1 AND (restaurant_id IS NULL OR restaurant_id = ?)', r.id).filter(p => running(p) && fits(p, r, c));
/** Promoción de un carrito → { promo, discount }. Si el código escrito no vale, además { problem, minOrder } y la mejor automática */
function pick(code, x, c) {
  const typed = cleanCode(code);
  let bad = {};
  if (typed) {
    const found = all('SELECT * FROM promos WHERE code = ? ORDER BY restaurant_id IS NULL', typed).filter(p => running(p) && fits(p, x.r, c));
    if (!found.length) bad = { problem: 'unknown' };
    for (const p of found) {
      const e = evaluate(p, x);
      if (!e.problem) return { promo: p, discount: e.discount };
      if (!bad.problem) bad = e;
    }
  }
  let best = { promo: null, discount: 0 };
  for (const p of automatic(x.r, c)) { const d = evaluate(p, x).discount || 0; if (d > best.discount) best = { promo: p, discount: d }; }
  return { ...best, ...bad };
}
/** Lo que se anuncia en la ficha de un restaurante: sus promociones automáticas */
const offers = (r, c) => automatic(r, c).filter(p => !(p.kind === 'free_delivery' && r.delivery_mode === 'own' && !r.own_fee) && !(p.max_uses && used(p.id) >= p.max_uses))
  .map(p => ({ kind: p.kind, value: p.value, minOrder: p.min_order, maxDiscount: p.max_discount, firstOrder: !!p.first_order }));

// ── Crear y cambiar ──────────────────────────────────────────────────────────
const full = (p) => ({ id: p.id, restaurantId: p.restaurant_id, paidBy: p.paid_by, code: p.code, title: p.title, kind: p.kind, value: p.value, minOrder: p.min_order, maxDiscount: p.max_discount, currency: p.currency, country: p.country, startsAt: p.starts_at, endsAt: p.ends_at,
  maxUses: p.max_uses, perUser: p.per_user, firstOrder: !!p.first_order, active: !!p.active, running: running(p), ...get(`SELECT count(*) uses, COALESCE(sum(discount), 0) given FROM orders WHERE promo_id = ? AND ${ALIVE}`, p.id) });
const opt = (v, name, range) => (v == null ? null : num(v, name, { int: true, ...range }));
/** Guarda una promoción. owner: el restaurante que la crea, o null si es de OldFace (que puede elegir restaurante, país y moneda) */
function save(b, owner, old) {
  const r = owner || (b.restaurantId == null ? null : get('SELECT * FROM restaurants WHERE id = ?', num(b.restaurantId, 'Restaurante', { min: 1, int: true })));
  if (!r && b.restaurantId != null) throw err(404, 'Negocio no encontrado');
  const kind = oneOf(b.kind, ['percent', 'amount', 'free_delivery'], 'Tipo'), code = cleanCode(b.code) || null, paidBy = owner ? 'restaurant' : 'oldface';
  if (code && !/^[A-Z0-9_-]{3,24}$/.test(code)) throw err(400, 'El código puede llevar letras sin acentos, números y guiones (de 3 a 24)');
  const value = kind === 'percent' ? num(b.value, 'Porcentaje', { min: 5, max: 90, int: true }) : kind === 'amount' ? num(b.value, 'Descuento', { min: 50, max: 10_000_000, int: true }) : 0;
  const minOrder = num(b.minOrder ?? 0, 'Pedido mínimo', { max: 100_000_000, int: true }), maxDiscount = kind === 'percent' ? opt(b.maxDiscount, 'Descuento máximo', { min: 50, max: 100_000_000 }) : null;
  const starts = opt(b.startsAt, 'Empieza', { max: 8e12 }), ends = opt(b.endsAt, 'Termina', { max: 8e12 });
  if (ends !== null && ends <= (starts ?? (old ? 0 : now()))) throw err(400, 'La fecha de fin tiene que ser posterior');
  const country = r || !b.country ? null : String(b.country);
  if (country && !get('SELECT 1 FROM countries WHERE code = ?', country)) throw err(400, 'País no válido');
  let currency = null;
  if (kind === 'amount' || minOrder || maxDiscount) {
    const at = r?.country || country;
    currency = at ? get('SELECT price_currency FROM countries WHERE code = ?', at).price_currency : String(b.currency || '');
    if (!at && !get('SELECT 1 FROM countries WHERE active = 1 AND price_currency = ?', currency)) throw err(400, 'Elige la moneda de los importes');
  }
  if (code && get('SELECT 1 FROM promos WHERE code = ? AND restaurant_id IS ? AND paid_by = ? AND id <> ?', code, r?.id ?? null, paidBy, old?.id ?? 0)) throw err(409, 'Ya tienes una promoción con ese código');
  const d = { restaurant_id: r?.id ?? null, paid_by: paidBy, code, title: text(b.title, 60) || null, kind, value, min_order: minOrder, max_discount: maxDiscount, currency, country, starts_at: starts, ends_at: ends,
    max_uses: opt(b.maxUses, 'Usos en total', { min: 1, max: 1e6 }), per_user: opt(b.perUser, 'Usos por cliente', { min: 1, max: 1000 }), first_order: bool(b.firstOrder ?? false, 'Solo primer pedido'), active: bool(b.active ?? true, 'Activa') };
  const keys = Object.keys(d);
  if (old) { run(`UPDATE promos SET ${keys.map(k => `${k} = ?`).join(', ')} WHERE id = ?`, ...Object.values(d), old.id); return old.id; }
  if (owner && get("SELECT count(*) n FROM promos WHERE restaurant_id = ? AND paid_by = 'restaurant'", r.id).n >= MAX.perRestaurant) throw err(409, `Máximo ${MAX.perRestaurant} promociones. Borra alguna.`);
  return Number(run(`INSERT INTO promos (${keys.join(', ')}, created_at) VALUES (${keys.map(() => '?').join(', ')}, ?)`, ...Object.values(d), now()).lastInsertRowid);
}
const found = (p) => { if (!p) throw err(404, 'Promoción no encontrada'); return p; };
const byId = (id) => found(get('SELECT * FROM promos WHERE id = ?', id));
const mineOf = (r, id) => found(get("SELECT * FROM promos WHERE id = ? AND restaurant_id = ? AND paid_by = 'restaurant'", id, r.id));
const remove = (id) => { byId(id); run('DELETE FROM promos WHERE id = ?', id); };
const ofRestaurant = (r) => all("SELECT * FROM promos WHERE restaurant_id = ? AND paid_by = 'restaurant' ORDER BY id DESC", r.id).map(full);
const list = () => all("SELECT p.*, r.name restaurant FROM promos p LEFT JOIN restaurants r ON r.id = p.restaurant_id ORDER BY (p.paid_by = 'oldface') DESC, p.id DESC LIMIT 300").map(p => ({ ...full(p), restaurant: p.restaurant }));

module.exports = { pick, offers, save, remove, byId, mineOf, ofRestaurant, list };
