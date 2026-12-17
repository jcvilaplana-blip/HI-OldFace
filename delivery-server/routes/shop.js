/**
 * API del cliente — /delivery/api/shop/…  (token de sesión de OldFace). Cada uno solo ve sus direcciones y sus pedidos.
 * La ubicación va en el cuerpo (POST), nunca en la dirección web: así no queda en los registros del servidor.
 *
 *   POST /nearby { lat, lng, mode, q }        restaurantes que llegan hasta ahí
 *   POST /restaurants/:id { lat, lng }        ficha y carta
 *   GET|POST /addresses · PUT|DELETE /addresses/:id
 *   POST /quote { restaurantId, type, addressId, items, promoCode }          precio del carrito
 *   POST /orders { …quote, tip, key, name, phone, payment: cash|card|mobile, totalLocal, cashFrom, payRef, note }   → { order }, o { checkout } con tarjeta
 *   POST /checkouts/:id/confirm { key }       la tarjeta ya está confirmada → { order } · DELETE /checkouts/:id   dejarlo
 *   GET /orders · GET /orders/:id · POST /orders/:id/cancel · POST /orders/:id/review { stars, riderStars, comment }
 *   GET /restaurants/:id/reviews?before=
 */
const express = require('express');
const shop = require('../shop');
const pay = require('../pay');
const { err, a, idOf, limit, DAY } = require('../util');

const router = express.Router();
const body = (req) => req.body || {};
const list = (req, res, extra = {}) => res.json({ ...extra, addresses: shop.addresses(req.userId) });

router.post('/nearby', a((req, res) => {
  if (!limit(`near:${req.userId}`, 120, 60_000)) throw err(429, 'Demasiadas búsquedas seguidas. Espera un momento.');
  res.json({ restaurants: shop.nearby(body(req)) });
}));
router.post('/restaurants/:id', a((req, res) => res.json({ restaurant: shop.view(idOf(req.params.id), body(req)) })));
router.get('/restaurants/:id/reviews', a((req, res) => res.json(shop.reviewsOf(idOf(req.params.id), Number(req.query.before) || 0))));

router.get('/addresses', (req, res) => list(req, res));
router.post('/addresses', a((req, res) => { const addressId = shop.saveAddress(req.userId, body(req)); list(req, res, { addressId }); }));
router.put('/addresses/:id', a((req, res) => { const addressId = shop.saveAddress(req.userId, body(req), idOf(req.params.id)); list(req, res, { addressId }); }));
router.delete('/addresses/:id', a((req, res) => { shop.removeAddress(req.userId, idOf(req.params.id)); list(req, res); }));

router.post('/quote', a((req, res) => res.json({ quote: shop.quote(req.userId, { ...body(req), restaurantId: idOf(body(req).restaurantId) }) })));
router.post('/orders', a(async (req, res) => {
  if (!limit(`order:${req.userId}`, 60, DAY)) throw err(429, 'Has hecho demasiados pedidos hoy');
  res.status(201).json(await pay.place(req.userId, { ...body(req), restaurantId: idOf(body(req).restaurantId) }));
}));
router.post('/checkouts/:id/confirm', a(async (req, res) => res.json({ order: await pay.confirm(req.userId, req.params.id, body(req).key) })));
router.delete('/checkouts/:id', a(async (req, res) => { await pay.abandon(req.userId, req.params.id); res.json({ ok: true }); }));
router.get('/orders', (req, res) => res.json({ orders: shop.orders(req.userId) }));
router.get('/orders/:id', a((req, res) => res.json({ order: shop.order(req.userId, idOf(req.params.id)) })));
router.post('/orders/:id/cancel', a((req, res) => res.json({ order: shop.cancel(req.userId, idOf(req.params.id)) })));
router.post('/orders/:id/review', a((req, res) => res.status(201).json({ order: shop.review(req.userId, idOf(req.params.id), body(req)) })));

module.exports = router;
