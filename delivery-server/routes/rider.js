/**
 * API de la app Riders OldFace — /delivery/api/rider/…  (token de sesión de OldFace). Cada rider solo ve y toca lo suyo.
 *
 *   GET  /                              { rider | null, orders, offer, options }
 *   POST / { name, phone, country, city, vehicle, plate }       crear la ficha · PUT / cambiarla
 *   POST /documents?type=&expires=      subir documento (binario)      GET /documents/:doc   verlo (privado)
 *   POST /submit                        enviar a revisión
 *   PUT  /online { online, lat, lng }   conectarse o desconectarse     POST /location { lat, lng }
 *   POST /offers/:orderId/accept|reject
 *   PUT  /orders/:id { action: arrived|pickup|door|deliver|release|issue, code, reason }
 *   GET  /earnings?from=&before=        lo ganado hoy, esta semana y entregas hechas
 *   /wallet…                            saldo, retiradas e ingresos (routes/wallet.js)
 *   POST /team { code } · DELETE /team/:restaurantId             repartidor propio de un restaurante
 */
const express = require('express');
const { all, get, getSetting } = require('../db');
const riders = require('../riders');
const wallet = require('../wallet');
const walletRoutes = require('./wallet');
const R = require('../restaurants');
const files = require('../files');
const { err, a, idOf, bool, limit, DAY } = require('../util');

const router = express.Router();
const raw = express.raw({ type: () => true, limit: '12mb' });
const mine = (req) => { const r = riders.byUser(req.userId); if (!r) throw err(404, 'Todavía no eres rider'); return r; };
const reply = (req, res) => res.json(riders.home(mine(req)));

router.get('/', (req, res) => {
  const r = riders.byUser(req.userId), app = getSetting('app', {});
  res.json({ ...(r ? riders.home(r) : { rider: null, orders: [], offer: null }),
    options: { vehicles: riders.VEHICLES, supportEmail: app.supportEmail, maintenance: !!app.maintenance, documentTypes: R.docTypes('rider'),
      countries: all('SELECT code, name, phone_code, price_currency currency, rider_base base, rider_km perKm FROM countries WHERE active = 1 ORDER BY sort_order'),
      map: { tiles: process.env.MAPS_TILES_URL || '/maps/tiles/world.pmtiles', assets: process.env.MAPS_ASSETS_URL || '/maps/assets' } } });
});
router.post('/', a((req, res) => { if (riders.byUser(req.userId)) throw err(409, 'Ya tienes tu ficha de rider'); riders.save(req.userId, req.body || {}); res.status(201); reply(req, res); }));
router.put('/', a((req, res) => { riders.save(req.userId, req.body || {}, mine(req)); reply(req, res); }));
router.post('/documents', raw, a((req, res) => {
  if (!limit(`up:${req.userId}`, 60, DAY)) throw err(429, 'Has subido demasiados archivos hoy');
  riders.addDocument(mine(req), String(req.query.type || ''), req.query.expires, req.body);
  reply(req, res);
}));
router.get('/documents/:doc', a((req, res) => files.sendPrivate(res, get('SELECT file FROM rider_documents WHERE id = ? AND rider_id = ?', idOf(req.params.doc), mine(req).id)?.file)));
router.post('/submit', a((req, res) => { riders.submit(mine(req)); reply(req, res); }));

router.put('/online', a((req, res) => { riders.setOnline(mine(req), bool(req.body?.online, 'Conectado'), req.body); reply(req, res); }));
router.post('/location', a((req, res) => {
  if (!limit(`loc:${req.userId}`, 120, 60_000)) throw err(429, 'Demasiadas posiciones seguidas');
  res.json({ ok: riders.location(mine(req), req.body) });
}));
router.post('/offers/:id/accept', a((req, res) => { riders.accept(mine(req), idOf(req.params.id)); reply(req, res); }));
router.post('/offers/:id/reject', a((req, res) => { riders.reject(mine(req), idOf(req.params.id)); reply(req, res); }));
router.put('/orders/:id', a((req, res) => { riders.act(mine(req), idOf(req.params.id), req.body || {}); reply(req, res); }));
router.get('/earnings', a((req, res) => res.json(riders.earnings(mine(req), Number(req.query.from), Number(req.query.before) || 0))));

walletRoutes(router, '/wallet', (req) => wallet.ofRider(mine(req)));

router.post('/team', a((req, res) => { riders.joinTeam(mine(req), req.body?.code); reply(req, res); }));
router.delete('/team/:id', a((req, res) => { riders.leaveTeam(idOf(req.params.id), mine(req).id); reply(req, res); }));

module.exports = router;
