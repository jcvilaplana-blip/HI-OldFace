/** stats — estadísticas por periodos: las de un restaurante (en su hora local) y las de todo el servicio, para el panel */
const { all, get, now } = require('./db');
const O = require('./orders');
const reviews = require('./reviews');
const { err, DAY } = require('./util');

const LOST = ['cancelled', 'rejected'];
const periodOf = (v) => { const n = Number(v ?? 30); if (![7, 30, 90].includes(n)) throw err(400, '"Periodo" no es válido'); return n; };
const avg = (list) => (list.length ? Math.round(list.reduce((a, b) => a + b, 0) / list.length) : null);
const sum = (list, fn) => list.reduce((a, o) => a + fn(o), 0);

/** Pedidos de un restaurante en los últimos N días (hoy incluido), agrupados por su día local */
function ofRestaurant(r, period) {
  const n = periodOf(period), f = new Intl.DateTimeFormat('en-CA', { timeZone: r.timezone, year: 'numeric', month: '2-digit', day: '2-digit' });
  const noon = Date.parse(`${f.format(now())}T12:00:00Z`), days = Array.from({ length: n }, (_, i) => new Date(noon - (n - 1 - i) * DAY).toISOString().slice(0, 10));
  const rows = all('SELECT * FROM orders WHERE restaurant_id = ? AND created_at > ?', r.id, now() - (n + 1) * DAY).map(o => ({ ...o, day: f.format(o.created_at) })).filter(o => o.day >= days[0]);
  const good = rows.filter(o => o.status === 'delivered'), by = new Map(days.map(day => [day, { day, orders: 0, sales: 0 }])), dishes = new Map();
  for (const o of good) {
    const d = by.get(o.day);
    if (d) { d.orders++; d.sales += O.salesOf(o); }
    for (const i of O.itemsOf(o.id)) { const x = dishes.get(i.name) || { name: i.name, qty: 0, total: 0 }; x.qty += i.qty; x.total += i.total; dishes.set(i.name, x); }
  }
  const sales = sum(good, O.salesOf);
  return { days: n, orders: good.length, sales, net: sum(good, O.netOf), average: good.length ? Math.round(sales / good.length) : 0, lost: rows.filter(o => LOST.includes(o.status)).length, customers: new Set(good.map(o => o.user_id).filter(Boolean)).size,
    byDay: [...by.values()], dishes: [...dishes.values()].sort((a, b) => b.qty - a.qty).slice(0, 10), ...reviews.ratingOf(r.id) };
}
/** Todo el servicio. from: la medianoche de hoy en el navegador del administrador */
function ofService(from, period) {
  const n = periodOf(period), t = now(), today = Number.isFinite(from) && from > t - 2 * DAY && from <= t ? from : t - DAY, since = today - (n - 1) * DAY;
  const rows = all('SELECT * FROM orders WHERE created_at >= ?', since), good = rows.filter(o => o.status === 'delivered'), money = new Map(), rest = new Map();
  // Cuánto tarda en pasar algo desde que se hace el pedido
  const waits = (where) => all(`SELECT e.status, e.at - o.created_at wait FROM order_events e JOIN orders o ON o.id = e.order_id WHERE o.created_at >= ? AND ${where}`, since);
  const answered = waits("(e.status = 'preparing' OR (e.status = 'rejected' AND e.actor IN ('restaurant', 'system')))"), accepted = answered.filter(e => e.status === 'preparing');
  for (const o of good) {
    const c = money.get(o.price_currency) || { currency: o.price_currency, orders: 0, sales: 0, discounts: 0 };
    c.orders++; c.sales += o.total; c.discounts += o.discount; money.set(o.price_currency, c);
    if (o.restaurant_id) { const x = rest.get(o.restaurant_id) || { id: o.restaurant_id, name: o.restaurant_name, currency: o.price_currency, orders: 0, sales: 0 }; x.orders++; x.sales += O.salesOf(o); rest.set(o.restaurant_id, x); }
  }
  const customers = [...new Set(good.map(o => o.user_id).filter(Boolean))];
  return { days: n, orders: rows.length, delivered: good.length, lost: rows.filter(o => LOST.includes(o.status)).length, customers: customers.length,
    newCustomers: customers.filter(u => !get("SELECT 1 FROM orders WHERE user_id = ? AND status = 'delivered' AND created_at < ? LIMIT 1", u, since)).length,
    accepted: answered.length ? Math.round(accepted.length / answered.length * 100) : null, acceptMs: avg(accepted.map(e => e.wait)), deliveryMs: avg(waits("e.status = 'delivered' AND o.type = 'delivery'").map(e => e.wait)),
    rating: get('SELECT round(avg(stars), 1) n FROM reviews WHERE hidden = 0 AND created_at >= ?', since).n, money: [...money.values()].sort((a, b) => b.orders - a.orders),
    byDay: Array.from({ length: n }, (_, i) => { const at = since + i * DAY, d = rows.filter(o => o.created_at >= at && o.created_at < at + DAY); return { at, orders: d.length, lost: d.filter(o => LOST.includes(o.status)).length }; }),
    restaurants: [...rest.values()].sort((a, b) => b.orders - a.orders).slice(0, 10) };
}
module.exports = { ofRestaurant, ofService };
