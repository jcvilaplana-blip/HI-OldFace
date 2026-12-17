/**
 * Panel de administración, lo demás — se monta en /delivery/api/admin (la sesión la comprueba routes/admin.js).
 *   GET  /stats?from=&days=7|30|90
 *   GET  /promos · POST /promos · PUT|DELETE /promos/:id         las de un restaurante solo se apagan o se borran: las paga él
 *   GET  /tickets?status=open|closed · GET /tickets-waiting · GET /tickets/:id · POST /tickets/:id { message } · PUT /tickets/:id { status }
 *   GET  /reviews?restaurant=&hidden=1&before= · PUT /reviews/:orderId { hidden }
 */
const express = require('express');
const { run } = require('../db');
const promos = require('../promos');
const support = require('../support');
const reviews = require('../reviews');
const stats = require('../stats');
const { a, bool, idOf } = require('../util');

module.exports = ({ log }) => {
  const router = express.Router();
  router.get('/stats', a((req, res) => res.json(stats.ofService(Number(req.query.from), req.query.days))));

  const list = (res) => res.json({ promos: promos.list() });
  router.get('/promos', (_req, res) => list(res));
  router.post('/promos', a((req, res) => { log('promo.create', promos.save(req.body || {}, null)); res.status(201); list(res); }));
  router.put('/promos/:id', a((req, res) => {
    const p = promos.byId(idOf(req.params.id));
    if (p.paid_by === 'restaurant') run('UPDATE promos SET active = ? WHERE id = ?', bool(req.body?.active, 'Activa'), p.id);
    else promos.save(req.body || {}, null, p);
    log('promo.edit', p.id);
    list(res);
  }));
  router.delete('/promos/:id', a((req, res) => { const id = idOf(req.params.id); promos.remove(id); log('promo.delete', id); list(res); }));

  router.get('/tickets-waiting', (_req, res) => res.json({ waiting: support.waiting() }));
  router.get('/tickets', a((req, res) => res.json({ tickets: support.adminList(req.query.status || 'open') })));
  router.get('/tickets/:id', a((req, res) => res.json({ ticket: support.adminOpen(idOf(req.params.id)) })));
  router.post('/tickets/:id', a((req, res) => { const ticket = support.answer(idOf(req.params.id), req.body); log('ticket.answer', ticket.id); res.json({ ticket }); }));
  router.put('/tickets/:id', a((req, res) => { const ticket = support.setStatus(idOf(req.params.id), req.body?.status); log(`ticket.${req.body.status}`, ticket.id); res.json({ ticket }); }));

  router.get('/reviews', a((req, res) => res.json(reviews.forAdmin({ restaurant: Number(req.query.restaurant), hidden: req.query.hidden === '1', before: Number(req.query.before) }))));
  router.put('/reviews/:id', a((req, res) => { const id = idOf(req.params.id), hidden = bool(req.body?.hidden, 'Escondida'); reviews.hide(id, hidden); log(hidden ? 'review.hide' : 'review.show', id); res.json({ ok: true }); }));
  return router;
};
