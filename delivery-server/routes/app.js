/**
 * API común de la app — /delivery/api/app/…  (token de sesión de OldFace)
 *   GET /bootstrap                     países con moneda, tipos de comida, planes, documentos y ajustes
 *   POST /maps/search { q, lat, lng }  direcciones      POST /maps/reverse { lat, lng }   dirección de un punto
 *   GET /support?role=rider · GET /support/unread · POST /support { role, orderId, restaurantId, topic, message } · GET|POST /support/:id { message }
 *   (la ubicación va en el cuerpo para que no quede en los registros del servidor)
 */
const express = require('express');
const { all, getSetting } = require('../db');
const R = require('../restaurants');
const maps = require('../maps');
const support = require('../support');
const { err, a, text, idOf, limit, DAY } = require('../util');

const router = express.Router();

router.get('/bootstrap', (_req, res) => {
  const app = getSetting('app', {});
  res.json({
    app: { name: app.name, maintenance: !!app.maintenance, supportEmail: app.supportEmail },
    countries: all('SELECT code, name, price_currency, currency, rate, phone_code, lat, lng, zoom FROM countries WHERE active = 1 ORDER BY sort_order'),
    categories: all('SELECT id, name, icon FROM categories WHERE active = 1 ORDER BY sort_order'),
    plans: all('SELECT id, name, perks, price_eur, price_usd, commission, featured FROM plans WHERE active = 1 ORDER BY sort_order'),
    documentTypes: R.docTypes('restaurant'), kinds: R.KINDS, allergens: R.ALLERGENS, limits: R.MAX,
    map: { tiles: process.env.MAPS_TILES_URL || '/maps/tiles/world.pmtiles', assets: process.env.MAPS_ASSETS_URL || '/maps/assets' },
  });
});

const point = (b) => ({ lat: typeof b?.lat === 'number' ? b.lat : NaN, lng: typeof b?.lng === 'number' ? b.lng : NaN });
const mapsLimit = (req) => { if (!limit(`maps:${req.userId}`, 2000, DAY)) throw err(429, 'Demasiadas búsquedas por hoy'); };
router.post('/maps/search', a(async (req, res) => {
  mapsLimit(req);
  const q = text(req.body?.q, 120);
  if (q.length < 3) return res.json({ places: [] });
  let places;
  try { places = await maps.search(q, point(req.body)); } catch { throw err(503, 'El buscador de direcciones no está disponible ahora mismo'); }
  res.json({ places });
}));
router.post('/maps/reverse', a(async (req, res) => {
  mapsLimit(req);
  const { lat, lng } = point(req.body);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw err(400, 'Punto no válido');
  res.json({ place: await maps.reverse(lat, lng).catch(() => null) });
}));

// ── Ayuda ────────────────────────────────────────────────────────────────────
router.get('/support', (req, res) => res.json({ tickets: support.list(req.userId, req.query.role) }));
router.get('/support/unread', (req, res) => res.json({ unread: support.unread(req.userId, req.query.role) }));
router.post('/support', a((req, res) => res.status(201).json({ ticket: support.create(req.userId, req.body || {}) })));
router.get('/support/:id', a((req, res) => res.json({ ticket: support.open(req.userId, idOf(req.params.id)) })));
router.post('/support/:id', a((req, res) => res.json({ ticket: support.write(req.userId, idOf(req.params.id), req.body || {}) })));

module.exports = router;
