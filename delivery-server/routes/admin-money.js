/**
 * Panel de administración, dinero — se monta en /delivery/api/admin (la sesión la comprueba routes/admin.js).
 *   GET  /money?from=                        retiradas e ingresos por hacer, devoluciones con problemas y lo que gana OldFace
 *   GET  /money/accounts?type=&q=            saldo de cada restaurante o rider · GET /money/accounts/:type/:id?before=   movimientos
 *   POST /money/accounts/:type/:id/adjust { amount, note }
 *   GET  /transfers/:id                      con los datos del banco completos (queda en el registro)
 *   PUT  /transfers/:id { status: paid|rejected, note }
 *   POST /orders/:id/refund { amount, charge, reason } · POST /refunds/:id/retry
 */
const express = require('express');
const { all, get, now } = require('../db');
const O = require('../orders');
const pay = require('../pay');
const wallet = require('../wallet');
const { err, a, text, idOf, oneOf, DAY } = require('../util');

module.exports = ({ log }) => {
  const router = express.Router();
  const TABLE = { restaurant: 'restaurants', rider: 'riders' };
  const TYPES = Object.keys(TABLE);

  /** Lo que gana OldFace desde un momento, por moneda: comisiones + envíos y planes − riders, promociones y devoluciones que paga OldFace */
  function income(since) {
    const by = new Map(), at = (c) => by.get(c) || by.set(c, { currency: c, commission: 0, fees: 0, plans: 0, riders: 0, promos: 0, refunds: 0 }).get(c);
    for (const x of all(`SELECT price_currency c, sum(CASE WHEN discount_by = 'oldface' THEN discount ELSE 0 END) promos, sum(${O.COMMISSION_SQL}) commission, sum(CASE WHEN courier = 'oldface' THEN fee ELSE 0 END) fees, sum(CASE WHEN courier = 'oldface' THEN COALESCE(rider_pay, 0) ELSE 0 END) riders
      FROM orders WHERE status = 'delivered' AND updated_at >= ? GROUP BY price_currency`, since)) Object.assign(at(x.c), { commission: x.commission, fees: x.fees, riders: x.riders, promos: x.promos });
    for (const x of all("SELECT currency c, -sum(amount) n FROM ledger WHERE kind = 'plan' AND at >= ? GROUP BY currency", since)) at(x.c).plans = x.n;
    for (const x of all("SELECT o.price_currency c, sum(r.amount) n FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.status = 'done' AND r.charge = 'oldface' AND o.status = 'delivered' AND r.done_at >= ? GROUP BY o.price_currency", since)) at(x.c).refunds = x.n;
    return [...by.values()].map(x => ({ ...x, total: x.commission + x.fees + x.plans - x.riders - x.promos - x.refunds }));
  }
  const row = (t) => ({ ...wallet.publicTransfer(t), owner: { type: t.owner_type, id: t.owner_id, name: t.owner_name } });
  router.get('/money', (req, res) => {
    const f = Number(req.query.from), from = Number.isFinite(f) && f > 0 && f <= now() ? f : now() - 30 * DAY;
    res.json({
      pending: all("SELECT * FROM transfers WHERE status = 'pending' ORDER BY id").map(row), done: all("SELECT * FROM transfers WHERE status IN ('paid', 'rejected') ORDER BY done_at DESC LIMIT 30").map(row),
      refunds: all("SELECT r.id, r.amount, r.status, r.reason, r.created_at createdAt, o.id orderId, o.code, o.price_currency currency FROM refunds r JOIN orders o ON o.id = r.order_id WHERE r.status = 'failed' OR (r.status = 'pending' AND r.created_at < ?) ORDER BY r.created_at", now() - 10 * 60_000),
      due: all("SELECT id orderId, code, restaurant_name restaurant, total_local amount, currency, updated_at at FROM orders WHERE pay_status = 'refund_due' ORDER BY id"),
      income: income(from),
      owed: all(`SELECT owner_type type, currency, sum(CASE WHEN n > 0 THEN n ELSE 0 END) owed, -sum(CASE WHEN n < 0 THEN n ELSE 0 END) debt FROM (SELECT owner_type, owner_id, currency, sum(amount) n FROM ledger GROUP BY 1, 2, 3) GROUP BY 1, 2`),
    });
  });

  router.get('/money/accounts', a((req, res) => {
    const type = oneOf(req.query.type, TYPES, 'Cuenta'), like = `%${text(req.query.q, 60).replace(/[%_\\]/g, '\\$&')}%`;
    const list = all(`SELECT l.owner_id id, x.name, x.city, l.currency, sum(l.amount) balance, max(l.at) last FROM ledger l LEFT JOIN ${TABLE[type]} x ON x.id = l.owner_id
      WHERE l.owner_type = ? AND COALESCE(x.name, '') LIKE ? ESCAPE '\\' GROUP BY l.owner_id, l.currency ORDER BY balance LIMIT 300`, type, like);
    res.json({ accounts: list });
  }));
  const account = (req) => ({ type: oneOf(req.params.type, TYPES, 'Cuenta'), id: idOf(req.params.id) });
  router.get('/money/accounts/:type/:id', a((req, res) => {
    const { type, id } = account(req), w = wallet.ownerOf(type, id), list = wallet.entries(type, id, Number(req.query.before) || 0);
    if (!w && !list.length) throw err(404, 'Cuenta no encontrada');
    res.json({ account: { type, id, name: w?.name ?? null, balances: all('SELECT currency, sum(amount) balance FROM ledger WHERE owner_type = ? AND owner_id = ? GROUP BY currency', type, id),
      currency: w ? wallet.countryOf(w.country)?.price_currency : list[0].currency, entries: list.slice(0, 30), more: list.length > 30, transfers: all("SELECT * FROM transfers WHERE owner_type = ? AND owner_id = ? AND status <> 'card' ORDER BY id DESC LIMIT 20", type, id).map(row) } });
  }));
  router.post('/money/accounts/:type/:id/adjust', a((req, res) => {
    const { type, id } = account(req);
    wallet.adjust(type, id, req.body || {});
    log('money.adjust', `${type} ${id}`);
    res.json({ ok: true });
  }));

  router.get('/transfers/:id', a((req, res) => {
    const t = get('SELECT * FROM transfers WHERE id = ?', idOf(req.params.id));
    if (!t) throw err(404, 'No encontrado');
    if (t.account) log('transfer.view', t.id);
    const w = wallet.ownerOf(t.owner_type, t.owner_id);
    res.json({ transfer: { ...row(t), account: t.account ? wallet.decrypt(t.account) : null, phone: get(`SELECT phone FROM ${TABLE[t.owner_type]} WHERE id = ?`, t.owner_id)?.phone ?? null, balance: w ? wallet.balanceOf(w) : null } });
  }));
  router.put('/transfers/:id', a((req, res) => {
    const id = idOf(req.params.id);
    wallet.closeTransfer(id, req.body?.status, text(req.body?.note, 200));
    log(`transfer.${req.body.status}`, id);
    res.json({ ok: true });
  }));

  router.post('/orders/:id/refund', a((req, res) => {
    const o = O.byId(idOf(req.params.id));
    if (!o) throw err(404, 'Pedido no encontrado');
    pay.refund(o, req.body || {});
    log('order.refund', o.code);
    res.json({ ok: true });
  }));
  router.post('/refunds/:id/retry', a((req, res) => { pay.retryRefund(req.params.id); log('refund.retry'); res.json({ ok: true }); }));
  return router;
};
