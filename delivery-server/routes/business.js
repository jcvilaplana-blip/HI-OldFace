/**
 * Panel del restaurante — /delivery/api/business/…  (token de sesión de OldFace). Cada negocio solo lo toca su dueño.
 *
 *   GET  /                              mis negocios                 POST /                    crear { name, kind, country, timezone }
 *   GET|PUT|DELETE /:id                 ficha completa / cambiar / borrar (solo si nunca se aprobó)
 *   PUT  /:id/hours { hours }           horario                      POST /:id/submit          enviar a revisión
 *   POST /:id/documents?type=&expires=  subir documento (binario)    GET /:id/documents/:doc   verlo (privado)
 *   POST /:id/photos                    subir foto (binario) → { url }
 *   POST /:id/sections · PUT|DELETE /:id/sections/:sid · PUT /:id/sections-order { ids } · PUT /:id/sections/:sid/products-order { ids }
 *   POST /:id/products · PUT|DELETE /:id/products/:pid · PUT /:id/products/:pid/available { available }
 *   GET  /:id/orders?from=              pedidos en marcha y resumen de hoy      GET /:id/orders/history?before=   los terminados
 *   PUT  /:id/orders/:oid { action: accept|delay|ready|assign|out|delivered|reject|refunded, minutes, courier, riderId, reason }
 *   /:id/wallet…                        saldo, retiradas e ingresos (routes/wallet.js) · PUT /:id/plan { planId }   elegir plan
 *   GET  /:id/riders                    mis repartidores y el código para unirse · POST /:id/riders/code   otro código · DELETE /:id/riders/:rid
 */
const express = require('express');
const { all, get, run, now } = require('../db');
const R = require('../restaurants');
const O = require('../orders');
const riders = require('../riders');
const pay = require('../pay');
const wallet = require('../wallet');
const walletRoutes = require('./wallet');
const promos = require('../promos');
const reviews = require('../reviews');
const stats = require('../stats');
const live = require('../realtime');
const files = require('../files');
const { err, a, idOf, bool, limit, DAY } = require('../util');

const router = express.Router();
const raw = express.raw({ type: () => true, limit: '12mb' });

router.get('/', (req, res) => res.json({ restaurants: all('SELECT * FROM restaurants WHERE owner_id = ? ORDER BY id', req.userId).map(R.summary) }));
router.post('/', a((req, res) => res.status(201).json({ restaurant: R.full(R.create(req.userId, req.body || {})) })));

/** Todas las rutas /:id: el negocio tiene que ser mío (si no, como si no existiera) */
router.param('id', (req, _res, next, v) => {
  try {
    const r = R.byId(idOf(v));
    if (!r || r.owner_id !== req.userId) throw err(404, 'Negocio no encontrado');
    // Suspendido no puede cambiar nada, pero sí terminar los pedidos que ya tenía
    if (r.status === 'suspended' && req.method !== 'GET' && !/^\/\d+\/orders\//.test(req.path)) throw err(403, 'Este negocio está suspendido. Contacta con soporte.');
    req.r = r;
    next();
  } catch (e) { next(e); }
});
const reply = (req, res, extra = {}) => { if (req.method !== 'GET') live.restaurant(req.r); res.json({ ...extra, restaurant: R.full(R.byId(req.r.id)) }); };
const countUpload = (req) => { if (!limit(`up:${req.userId}`, 300, DAY)) throw err(429, 'Has subido demasiados archivos hoy'); };

router.get('/:id', a((req, res) => reply(req, res)));
router.put('/:id', a((req, res) => { R.update(req.r, req.body || {}); reply(req, res); }));
router.delete('/:id', a((req, res) => {
  if (req.r.approved_at) throw err(409, 'Un negocio que ya ha estado publicado solo lo puede borrar soporte. Puedes ponerlo en pausa.');
  R.destroy(req.r);
  res.json({ success: true });
}));
router.put('/:id/hours', a((req, res) => { R.setHours(req.r, req.body?.hours); reply(req, res); }));
router.post('/:id/submit', a((req, res) => { R.submit(req.r); reply(req, res); }));

router.post('/:id/documents', raw, a((req, res) => { countUpload(req); R.addDocument(req.r, req.query.type, req.query.expires, req.body); reply(req, res); }));
router.get('/:id/documents/:doc', a((req, res) => {
  const d = get('SELECT file FROM restaurant_documents WHERE id = ? AND restaurant_id = ?', idOf(req.params.doc), req.r.id);
  files.sendPrivate(res, d?.file);
}));
router.post('/:id/photos', raw, a((req, res) => { countUpload(req); res.status(201).json({ url: files.url(files.save('public', req.body)) }); }));

router.post('/:id/sections', a((req, res) => { const sectionId = R.saveSection(req.r, req.body); reply(req, res, { sectionId }); }));
router.put('/:id/sections/:sid', a((req, res) => { R.saveSection(req.r, req.body, idOf(req.params.sid)); reply(req, res); }));
router.delete('/:id/sections/:sid', a((req, res) => { R.removeSection(req.r, idOf(req.params.sid)); reply(req, res); }));
router.put('/:id/sections-order', a((req, res) => { R.reorder(req.r, req.body?.ids); reply(req, res); }));
router.put('/:id/sections/:sid/products-order', a((req, res) => { R.reorder(req.r, req.body?.ids, idOf(req.params.sid)); reply(req, res); }));

router.post('/:id/products', a((req, res) => { const productId = R.saveProduct(req.r, req.body || {}); reply(req, res, { productId }); }));
router.put('/:id/products/:pid', a((req, res) => { R.saveProduct(req.r, req.body || {}, idOf(req.params.pid)); reply(req, res); }));
router.put('/:id/products/:pid/available', a((req, res) => {
  const n = run('UPDATE products SET available = ?, updated_at = ? WHERE id = ? AND restaurant_id = ?', bool(req.body?.available, 'Disponible'), now(), idOf(req.params.pid), req.r.id).changes;
  if (!n) throw err(404, 'Plato no encontrado');
  reply(req, res);
}));
router.delete('/:id/products/:pid', a((req, res) => { R.removeProduct(req.r, idOf(req.params.pid)); reply(req, res); }));

// ── Pedidos ──────────────────────────────────────────────────────────────────
router.get('/:id/orders', a((req, res) => res.json({ ...O.board(req.r.id, Number(req.query.from)), team: req.r.delivery_mode === 'oldface' ? [] : riders.team(req.r) })));
router.get('/:id/orders/history', a((req, res) => res.json({ orders: O.history(req.r.id, Number(req.query.before) || 0) })));
router.put('/:id/orders/:oid', a(async (req, res) => {
  const o = O.byId(idOf(req.params.oid));
  if (!o || o.restaurant_id !== req.r.id) throw err(404, 'Pedido no encontrado');
  res.json({ order: O.forBusiness(O.act(await pay.beforeAct(o, req.body || {}), req.body || {}, 'restaurant')) });
}));
// ── Dinero ───────────────────────────────────────────────────────────────────
walletRoutes(router, '/:id/wallet', (req) => wallet.ofRestaurant(req.r));
router.put('/:id/plan', a((req, res) => { wallet.subscribe(req.r, req.body?.planId); reply(req, res, { wallet: wallet.home(wallet.ofRestaurant(req.r)) }); }));

// ── Promociones, valoraciones y estadísticas ─────────────────────────────────
const promoList = (req, res) => { if (req.method !== 'GET') live.restaurant(req.r); res.json({ promos: promos.ofRestaurant(req.r) }); };
router.get('/:id/promos', a(promoList));
router.post('/:id/promos', a((req, res) => { promos.save(req.body || {}, req.r); res.status(201); promoList(req, res); }));
router.put('/:id/promos/:pid', a((req, res) => { promos.save(req.body || {}, req.r, promos.mineOf(req.r, idOf(req.params.pid))); promoList(req, res); }));
router.delete('/:id/promos/:pid', a((req, res) => { promos.remove(promos.mineOf(req.r, idOf(req.params.pid)).id); promoList(req, res); }));
router.get('/:id/reviews', a((req, res) => res.json(reviews.forBusiness(req.r.id, Number(req.query.before) || 0))));
router.put('/:id/reviews/:oid', a((req, res) => { reviews.reply(req.r.id, idOf(req.params.oid), req.body || {}); res.json({ ok: true }); }));
router.get('/:id/stats', a((req, res) => res.json(stats.ofRestaurant(req.r, req.query.days))));

// ── Repartidores propios ─────────────────────────────────────────────────────
const team = (req, res, fresh) => res.json({ code: riders.teamCode(R.byId(req.r.id), fresh), riders: riders.team(req.r) });
router.get('/:id/riders', a((req, res) => team(req, res)));
router.post('/:id/riders/code', a((req, res) => team(req, res, true)));
router.delete('/:id/riders/:rid', a((req, res) => { riders.leaveTeam(req.r.id, idOf(req.params.rid)); team(req, res); }));

module.exports = router;
