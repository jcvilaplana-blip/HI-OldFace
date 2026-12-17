/**
 * Panel de administración, día a día — se monta en /delivery/api/admin (la sesión la comprueba routes/admin.js).
 *   GET /dashboard?from=                 resumen de hoy (desde la medianoche del navegador), pedidos con problemas y últimos 7 días
 *   GET /orders?status=&q=&restaurant=&user=&before= · GET /orders/:id · PUT /orders/:id { action, minutes, riderId, reason }
 *   GET /customers?q= · PUT /customers/:userId { blocked, reason }
 *   PUT /restaurants/:id/data · PUT /restaurants/:id/hours { hours } · POST /restaurants/:id/photos (binario)
 *   PUT|DELETE /restaurants/:id/products/:pid
 *   GET /audit
 */
const express = require('express');
const { all, get, run, now } = require('../db');
const R = require('../restaurants');
const O = require('../orders');
const pay = require('../pay');
const live = require('../realtime');
const files = require('../files');
const { err, a, text, bool, idOf, DAY } = require('../util');

module.exports = ({ log, load, detail }) => {
  const router = express.Router();
  const marks = O.OPEN.map(() => '?').join(',');
  const MIN = 60_000;

  // ── Resumen ────────────────────────────────────────────────────────────────
  /** Pedidos hechos entre dos momentos: cuántos, cuántos se perdieron y el dinero por moneda (sin los perdidos) */
  function totals(from, to) {
    const c = get("SELECT count(*) n, sum(status IN ('cancelled', 'rejected')) lost FROM orders WHERE created_at >= ? AND created_at < ?", from, to);
    const money = all(`SELECT price_currency currency, sum(total) sales, sum(subtotal) dishes, sum(CASE WHEN courier = 'own' THEN 0 ELSE fee END) fees, sum(${O.COMMISSION_SQL}) commission
      FROM orders WHERE created_at >= ? AND created_at < ? AND status NOT IN ('cancelled', 'rejected') GROUP BY price_currency ORDER BY sales DESC`, from, to);
    return { at: from, orders: c.n, lost: c.lost || 0, money };
  }
  /** Qué le pasa a un pedido en marcha que necesita que alguien lo mire (null: va bien) */
  function problem(o, t) {
    if (o.status === 'placed' && t - o.created_at > 4 * MIN) return 'Sin respuesta del restaurante';
    if (o.status === 'preparing' && o.ready_at && t > o.ready_at + 10 * MIN) return 'La cocina va con retraso';
    if (o.issue) return `Aviso del rider: ${o.issue}`;
    if (o.status === 'ready' && o.type === 'delivery' && !o.rider_id && t > o.ready_at + 10 * MIN) return 'Listo y sin repartidor';
    if (o.status === 'picked_up' && o.eta_at && t > o.eta_at + 20 * MIN) return 'Reparto con retraso';
    return null;
  }
  const row = (o) => ({ id: o.id, code: o.code, status: o.status, type: o.type, restaurantId: o.restaurant_id, restaurant: o.restaurant_name, customer: o.customer_name, courier: o.courier, riderName: o.rider_id ? get('SELECT name FROM riders WHERE id = ?', o.rider_id)?.name ?? null : null,
    total: o.total, totalLocal: o.total_local, priceCurrency: o.price_currency, currency: o.currency, createdAt: o.created_at, readyAt: o.ready_at, etaAt: o.eta_at, problem: O.OPEN.includes(o.status) ? problem(o, now()) : null });
  router.get('/dashboard', (req, res) => {
    const t = now(), f = Number(req.query.from), from = Number.isFinite(f) && f > t - 2 * DAY && f <= t ? f : t - DAY;
    const open = all(`SELECT * FROM orders WHERE status IN (${marks}) ORDER BY id`, ...O.OPEN);
    const rest = all("SELECT * FROM restaurants WHERE status = 'approved'");
    res.json({
      today: totals(from, from + DAY), days: Array.from({ length: 7 }, (_, i) => totals(from - i * DAY, from - (i - 1) * DAY)),
      open: Object.fromEntries(O.OPEN.map(s => [s, open.filter(o => o.status === s).length])), problems: open.map(row).filter(o => o.problem),
      restaurants: { approved: rest.length, open: rest.filter(r => R.isOpen(r)).length, pending: get("SELECT count(*) n FROM restaurants WHERE status = 'pending'").n },
      riders: get("SELECT count(*) approved, COALESCE(sum(online), 0) online, (SELECT count(*) FROM riders WHERE status = 'pending') pending FROM riders WHERE status = 'approved'"),
      top: all(`SELECT restaurant_id id, restaurant_name name, count(*) n FROM orders WHERE created_at >= ? AND status NOT IN ('cancelled', 'rejected') AND restaurant_id IS NOT NULL GROUP BY restaurant_id ORDER BY n DESC LIMIT 5`, from - 6 * DAY),
    });
  });

  // ── Pedidos ────────────────────────────────────────────────────────────────
  router.get('/orders', (req, res) => {
    const w = [], p = [], st = String(req.query.status || 'open'), q = text(req.query.q, 60), add = (sql, ...v) => { w.push(sql); p.push(...v); };
    if (st === 'open') add(`status IN (${marks})`, ...O.OPEN); else if (st !== 'all') add('status = ?', st);
    if (q) { const like = `%${q.replace(/[%_\\]/g, '\\$&')}%`; add("(code LIKE ? ESCAPE '\\' OR restaurant_name LIKE ? ESCAPE '\\' OR customer_name LIKE ? ESCAPE '\\' OR customer_phone LIKE ? ESCAPE '\\')", like, like, like, like); }
    if (Number(req.query.restaurant)) add('restaurant_id = ?', Number(req.query.restaurant));
    if (req.query.user) add('user_id = ?', String(req.query.user));
    if (Number(req.query.before)) add('id < ?', Number(req.query.before));
    const list = all(`SELECT * FROM orders ${w.length ? `WHERE ${w.join(' AND ')}` : ''} ORDER BY id DESC LIMIT 51`, ...p);
    res.json({ orders: list.slice(0, 50).map(row), more: list.length > 50 });
  });
  function order(req) {
    const o = O.byId(idOf(req.params.id));
    if (!o) throw err(404, 'Pedido no encontrado');
    return o;
  }
  const full = (o) => {
    const r = o.restaurant_id && R.byId(o.restaurant_id);
    return { order: { ...O.forBusiness(o, { full: true }), ...row(o), userId: o.user_id, restaurantPhone: r?.phone ?? null, restaurantAddress: r?.address ?? null, rate: o.rate, riderPay: o.rider_pay, refunds: pay.refundsOf(o.id), deliveryCode: O.OPEN.includes(o.status) ? o.delivery_code : null,
      events: all('SELECT status, actor, at FROM order_events WHERE order_id = ? ORDER BY id', o.id) } };
  };
  router.get('/orders/:id', a((req, res) => res.json(full(order(req)))));
  router.put('/orders/:id', a(async (req, res) => {
    const d = O.act(await pay.beforeAct(order(req), req.body || {}), req.body || {}, 'admin');
    log(`order.${req.body.action}`, d.code);
    res.json(full(d));
  }));

  // ── Clientes ───────────────────────────────────────────────────────────────
  router.get('/customers', (req, res) => {
    const like = `%${text(req.query.q, 60).replace(/[%_\\]/g, '\\$&')}%`;
    const list = all(`SELECT o.user_id id, l.customer_name name, l.customer_phone phone, count(*) orders, sum(o.status = 'delivered') delivered, sum(o.status = 'cancelled') cancelled, max(o.created_at) last, b.at blocked_at, b.reason
      FROM orders o JOIN orders l ON l.id = (SELECT max(id) FROM orders x WHERE x.user_id = o.user_id) LEFT JOIN blocked_users b ON b.user_id = o.user_id
      WHERE o.user_id IS NOT NULL AND (l.customer_name LIKE ? ESCAPE '\\' OR l.customer_phone LIKE ? ESCAPE '\\') GROUP BY o.user_id ORDER BY (b.at IS NOT NULL) DESC, last DESC LIMIT 200`, like, like);
    res.json({ customers: list.map(({ blocked_at: at, ...c }) => ({ ...c, blocked: at !== null })) });
  });
  router.put('/customers/:userId', a((req, res) => {
    const id = req.params.userId, reason = text(req.body?.reason, 200);
    if (!get('SELECT 1 FROM orders WHERE user_id = ? LIMIT 1', id)) throw err(404, 'Cliente no encontrado');
    if (bool(req.body?.blocked, 'Bloqueado')) {
      if (!reason) throw err(400, 'Escribe el motivo del bloqueo');
      run('INSERT INTO blocked_users (user_id, reason, at) VALUES (?,?,?) ON CONFLICT(user_id) DO UPDATE SET reason = excluded.reason', id, reason, now());
    } else run('DELETE FROM blocked_users WHERE user_id = ?', id);
    log(req.body.blocked ? 'customer.block' : 'customer.unblock', id);
    res.json({ ok: true });
  }));

  // ── Negocios: lo mismo que puede cambiar su dueño, sin volver a revisión ───
  const saved = (req, res, r, action) => { log(action, r.id); live.restaurant(r, { owner: true }); res.json(detail(R.byId(r.id))); };
  const route = (action, fn) => a((req, res) => { const r = load(req); fn(r, req); saved(req, res, r, action); });
  router.put('/restaurants/:id/data', route('restaurant.data', (r, req) => R.update(r, req.body || {}, { admin: true })));
  router.put('/restaurants/:id/hours', route('restaurant.hours', (r, req) => R.setHours(r, req.body?.hours)));
  router.put('/restaurants/:id/products/:pid', route('product.edit', (r, req) => R.saveProduct(r, req.body || {}, idOf(req.params.pid))));
  router.delete('/restaurants/:id/products/:pid', route('product.delete', (r, req) => R.removeProduct(r, idOf(req.params.pid))));
  router.post('/restaurants/:id/photos', express.raw({ type: () => true, limit: '12mb' }), a((req, res) => { load(req); res.status(201).json({ url: files.url(files.save('public', req.body)) }); }));

  router.get('/audit', (_req, res) => res.json({ log: all('SELECT action, target, at FROM audit_log ORDER BY id DESC LIMIT 200') }));
  return router;
};
