/**
 * Panel de administración — /delivery/api/admin/…
 *   POST /login · GET /summary
 *   GET /restaurants?status=&q= · GET|PUT|DELETE /restaurants/:id   (PUT { status, note, commission, featured, planId })
 *   GET /documents/:id (archivo) · PUT /documents/:id { status, note }
 *   Pedidos, clientes, resumen y edición de negocios: admin-ops.js · Dinero: admin-money.js · Promociones, ayuda, valoraciones y estadísticas: admin-more.js
 *   GET /riders?status=&q= · GET|PUT /riders/:id { status, note } · GET|PUT /rider-documents/:id { status, note }
 *   GET /config · PUT /countries/:code · POST|PUT /categories[/:id] · POST|PUT /plans[/:id] · PUT /app
 */
const express = require('express');
const { all, get, run, now, getSetting, setSetting } = require('../db');
const { adminAuth, adminLogin } = require('../auth');
const R = require('../restaurants');
const riders = require('../riders');
const reviews = require('../reviews');
const wallet = require('../wallet');
const files = require('../files');
const push = require('../push');
const live = require('../realtime');
const { err, a, text, num, bool, oneOf, idOf } = require('../util');

const router = express.Router();
router.post('/login', adminLogin);
router.use(adminAuth);
const log = (action, target = '') => run('INSERT INTO audit_log (actor, action, target, at) VALUES (?, ?, ?, ?)', 'admin', action, String(target), now());

router.get('/summary', (_req, res) => {
  res.json({
    byStatus: Object.fromEntries(all('SELECT status, count(*) n FROM restaurants GROUP BY status').map(x => [x.status, x.n])),
    documentsPending: get(`SELECT count(*) n FROM restaurant_documents d JOIN restaurants r ON r.id = d.restaurant_id WHERE d.status = 'pending' AND r.status IN ('pending', 'approved')`).n,
  });
});

// ── Restaurantes ─────────────────────────────────────────────────────────────
router.get('/restaurants', (req, res) => {
  const st = String(req.query.status || ''), q = `%${text(req.query.q, 60).replace(/[%_\\]/g, '\\$&')}%`;
  const rows = all(`SELECT r.*, (SELECT count(*) FROM restaurant_documents d WHERE d.restaurant_id = r.id AND d.status = 'pending') AS pending_docs FROM restaurants r
    WHERE (? = '' OR r.status = ?) AND (r.name LIKE ? ESCAPE '\\' OR r.city LIKE ? ESCAPE '\\' OR r.legal_name LIKE ? ESCAPE '\\')
    ORDER BY (r.status = 'pending') DESC, r.updated_at DESC LIMIT 300`, st, st, q, q, q);
  res.json({ restaurants: rows.map(r => ({ ...R.summary(r), phone: r.phone, pendingDocs: r.pending_docs, featured: !!r.featured, submittedAt: r.submitted_at, createdAt: r.created_at })) });
});
function load(req) {
  const r = R.byId(idOf(req.params.id));
  if (!r) throw err(404, 'Negocio no encontrado');
  return r;
}
const detail = (r) => ({ restaurant: { ...R.full(r), ...reviews.ratingOf(r.id), balance: wallet.balanceOf(wallet.ofRestaurant(r)), subscription: wallet.home(wallet.ofRestaurant(r)).subscription, ownerId: r.owner_id, ownCommission: r.commission }, documentTypes: R.docTypes('restaurant') });
router.get('/restaurants/:id', a((req, res) => res.json(detail(load(req)))));

const STATUS_TEXT = {
  approved: '✅ ¡Tu negocio está aprobado! Ya puede aparecer en Comida a domicilio.',
  rejected: 'Hay algo que corregir para publicar tu negocio. Toca para ver qué.',
  suspended: 'Tu negocio está suspendido. Contacta con soporte.',
};
router.put('/restaurants/:id', a((req, res) => {
  const r = load(req), b = req.body || {}, d = {};
  if (b.status !== undefined) {
    oneOf(b.status, ['approved', 'rejected', 'suspended'], 'Estado');
    const note = text(b.note, 300);
    if (b.status === 'approved') {
      if (!['pending', 'suspended'].includes(r.status)) throw err(409, 'Solo se puede aprobar un negocio enviado a revisión');
      const docs = R.docsOf(r.id);
      const bad = R.docTypes('restaurant').filter(t => t.required && !docs.some(x => x.type_id === t.id && x.status === 'approved' && !x.expired));
      if (bad.length) throw err(409, `Antes aprueba estos documentos: ${bad.map(t => t.name).join(', ')}`);
      d.approved_at = r.approved_at || now();
    } else {
      if (!note) throw err(400, 'Explica el motivo: lo verá el dueño del negocio');
      if (b.status === 'rejected' && r.status !== 'pending') throw err(409, 'Solo se puede rechazar un negocio en revisión');
    }
    d.status = b.status;
    d.status_note = b.status === 'approved' ? null : note;
  }
  if (b.commission !== undefined) d.commission = b.commission === null ? null : num(b.commission, 'Comisión', { max: 60 });
  if (b.featured !== undefined) d.featured = bool(b.featured, 'Destacado');
  if (b.planId !== undefined) {
    d.plan_id = idOf(b.planId);
    if (!get('SELECT 1 FROM plans WHERE id = ?', d.plan_id)) throw err(400, 'Plan no válido');
  }
  const keys = Object.keys(d);
  if (!keys.length) throw err(400, 'No hay nada que cambiar');
  if (d.plan_id && d.plan_id !== r.plan_id) run('DELETE FROM subscriptions WHERE restaurant_id = ?', r.id);   // plan puesto a mano: sin cuota
  run(`UPDATE restaurants SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map(k => d[k]), now(), r.id);
  log(`restaurant.${d.status || 'edit'}`, r.id);
  live.restaurant(r, { owner: true });
  if (d.status) push.notify(r.owner_id, r.name, STATUS_TEXT[d.status], { restaurantId: String(r.id) });
  res.json(detail(R.byId(r.id)));
}));
router.delete('/restaurants/:id', a((req, res) => { const r = load(req);
  if (wallet.balanceOf(wallet.ofRestaurant(r))) throw err(409, 'Este negocio tiene saldo sin liquidar. Déjalo a cero en Dinero antes de borrarlo.');
  R.destroy(r); log('restaurant.delete', r.id); res.json({ success: true }); }));

// ── Riders ───────────────────────────────────────────────────────────────────
router.get('/riders', (req, res) => {
  const st = String(req.query.status || ''), q = `%${text(req.query.q, 60).replace(/[%_\\]/g, '\\$&')}%`;
  const rows = all(`SELECT r.*, (SELECT count(*) FROM rider_documents d WHERE d.rider_id = r.id AND d.status = 'pending') AS pending_docs, (SELECT count(*) FROM orders o WHERE o.rider_id = r.id AND o.status = 'delivered') AS delivered
    FROM riders r WHERE (? = '' OR r.status = ? OR (? = 'online' AND r.online = 1)) AND (r.name LIKE ? ESCAPE '\\' OR r.city LIKE ? ESCAPE '\\' OR r.phone LIKE ? ESCAPE '\\' OR r.plate LIKE ? ESCAPE '\\')
    ORDER BY (r.status = 'pending') DESC, r.online DESC, r.updated_at DESC LIMIT 300`, st, st, st, q, q, q, q);
  res.json({ byStatus: Object.fromEntries(all('SELECT status, count(*) n FROM riders GROUP BY status').map(x => [x.status, x.n])), online: get('SELECT count(*) n FROM riders WHERE online = 1').n,
    riders: rows.map(r => ({ id: r.id, name: r.name, phone: r.phone, city: r.city, country: r.country, vehicle: r.vehicle, plate: r.plate, status: r.status, online: !!r.online, pendingDocs: r.pending_docs, delivered: r.delivered, createdAt: r.created_at })) });
});
function loadRider(id) {
  const r = riders.byId(idOf(id));
  if (!r) throw err(404, 'Rider no encontrado');
  return r;
}
const riderDetail = (r) => ({ rider: { ...riders.full(r), ...reviews.riderRating(r.id), lat: r.lat, lng: r.lng, locAt: r.loc_at, balance: wallet.balanceOf(wallet.ofRider(r)), orders: riders.ordersOf(r.id).map(o => ({ id: o.id, code: o.code, restaurant: o.restaurant_name, status: o.status })),
  ...get("SELECT count(*) delivered, COALESCE(sum(CASE WHEN courier = 'oldface' THEN COALESCE(rider_pay, 0) + tip ELSE 0 END), 0) earned FROM orders WHERE rider_id = ? AND status = 'delivered'", r.id) } });
router.get('/riders/:id', a((req, res) => res.json(riderDetail(loadRider(req.params.id)))));
router.put('/riders/:id', a((req, res) => {
  const r = loadRider(req.params.id);
  riders.setStatus(r, req.body?.status, text(req.body?.note, 300));
  log(`rider.${req.body.status}`, r.id);
  res.json(riderDetail(riders.byId(r.id)));
}));
function loadRiderDoc(req) {
  const d = get('SELECT * FROM rider_documents WHERE id = ?', idOf(req.params.id));
  if (!d) throw err(404, 'Documento no encontrado');
  return d;
}
router.get('/rider-documents/:id', a((req, res) => { const d = loadRiderDoc(req); log('rider.document.view', d.id); files.sendPrivate(res, d.file); }));
router.put('/rider-documents/:id', a((req, res) => {
  const d = loadRiderDoc(req), status = oneOf(req.body?.status, ['approved', 'rejected'], 'Estado'), note = text(req.body?.note, 300);
  if (status === 'rejected' && !note) throw err(400, 'Explica qué está mal: lo verá el rider');
  run('UPDATE rider_documents SET status = ?, note = ?, reviewed_at = ? WHERE id = ?', status, status === 'rejected' ? note : null, now(), d.id);
  log(`rider.document.${status}`, d.id);
  const r = riders.byId(d.rider_id);
  live.rider(r);
  if (status === 'rejected') push.notify(r.user_id, 'Riders OldFace', 'Hay que volver a subir un documento. Toca para ver cuál.', {}, { app: 'riders' });
  res.json(riderDetail(r));
}));

function loadDoc(req) {
  const d = get('SELECT * FROM restaurant_documents WHERE id = ?', idOf(req.params.id));
  if (!d) throw err(404, 'Documento no encontrado');
  return d;
}
router.get('/documents/:id', a((req, res) => { const d = loadDoc(req); log('document.view', d.id); files.sendPrivate(res, d.file); }));
router.put('/documents/:id', a((req, res) => {
  const d = loadDoc(req), status = oneOf(req.body?.status, ['approved', 'rejected'], 'Estado'), note = text(req.body?.note, 300);
  if (status === 'rejected' && !note) throw err(400, 'Explica qué está mal: lo verá el dueño del negocio');
  run('UPDATE restaurant_documents SET status = ?, note = ?, reviewed_at = ? WHERE id = ?', status, status === 'rejected' ? note : null, now(), d.id);
  log(`document.${status}`, d.id);
  const r = R.byId(d.restaurant_id);
  live.restaurant(r, { owner: true });
  res.json(detail(r));
}));

// ── Configuración ────────────────────────────────────────────────────────────
router.get('/config', (_req, res) => res.json({
  app: getSetting('app'), card: require('../stripe').status().ready, countries: all('SELECT * FROM countries ORDER BY active DESC, sort_order'),
  categories: all('SELECT * FROM categories ORDER BY sort_order, id'), plans: all('SELECT * FROM plans ORDER BY sort_order, id'),
}));
const CURRENCIES = new Set(Intl.supportedValuesOf('currency'));
// Monedas que Stripe cobra sin céntimos (aquí todo va en céntimos)
const ZERO_DECIMAL = new Set(['BIF', 'CLP', 'DJF', 'GNF', 'JPY', 'KMF', 'KRW', 'MGA', 'PYG', 'RWF', 'UGX', 'VND', 'VUV', 'XAF', 'XOF', 'XPF']);
router.put('/countries/:code', a((req, res) => {
  const c = get('SELECT * FROM countries WHERE code = ?', req.params.code), b = req.body || {};
  if (!c) throw err(404, 'País no encontrado');
  const priceCur = b.price_currency ?? c.price_currency, cur = b.currency ?? c.currency;
  if (!CURRENCIES.has(priceCur) || !CURRENCIES.has(cur)) throw err(400, 'Moneda no válida (EUR, USD, VES…)');
  if (priceCur !== c.price_currency && get('SELECT 1 FROM products p JOIN restaurants r ON r.id = p.restaurant_id WHERE r.country = ? LIMIT 1', c.code))
    throw err(409, 'Ya hay restaurantes con precios en la moneda actual de ese país');
  const card = b.card === undefined ? c.card : bool(b.card, 'Tarjeta');
  if (card && (priceCur !== cur || ZERO_DECIMAL.has(cur))) throw err(400, 'Con esas monedas no se puede cobrar con tarjeta');
  const changed = cur !== c.currency || priceCur !== c.price_currency;
  let { rate, rate_at: rateAt } = c;
  if (priceCur === cur) { rate = 1; rateAt = null; }
  else if (b.rate !== undefined) { rate = num(b.rate, 'Tasa', { min: 0.000001 }); rateAt = now(); }
  else if (changed) throw err(400, 'Pon la tasa de cambio');
  const fee = (k, label) => num(b[k] ?? c[k], label, { max: 100_000_00, int: true });
  run('UPDATE countries SET price_currency = ?, currency = ?, rate = ?, rate_at = ?, delivery_base = ?, delivery_km = ?, rider_base = ?, rider_km = ?, active = ?, card = ?, mobile_pay = ?, pay_info = ? WHERE code = ?', priceCur, cur, rate, rateAt,
    fee('delivery_base', 'Envío fijo'), fee('delivery_km', 'Envío por km'), fee('rider_base', 'Fijo del rider'), fee('rider_km', 'Rider por km'),
    b.active === undefined ? c.active : bool(b.active, 'Activo'), card, b.mobile_pay === undefined ? c.mobile_pay : bool(b.mobile_pay, 'Pago Móvil'), b.pay_info === undefined ? c.pay_info : text(b.pay_info, 400) || null, c.code);
  log('country.edit', c.code);
  res.json({ country: get('SELECT * FROM countries WHERE code = ?', c.code) });
}));

function saveCategory(b, old) {
  const name = text(b.name ?? old?.name, 40), icon = text(b.icon ?? old?.icon, 8);
  if (!name) throw err(400, 'Escribe el nombre');
  if (get('SELECT 1 FROM categories WHERE name = ? AND id <> ?', name, old?.id ?? 0)) throw err(409, 'Ya existe ese tipo de comida');
  const v = [name, icon || null, b.active === undefined ? old?.active ?? 1 : bool(b.active, 'Activo'), num(b.sort_order ?? old?.sort_order ?? 99, 'Orden', { max: 9999, int: true })];
  if (old) run('UPDATE categories SET name = ?, icon = ?, active = ?, sort_order = ? WHERE id = ?', ...v, old.id);
  else run('INSERT INTO categories (name, icon, active, sort_order) VALUES (?, ?, ?, ?)', ...v);
}
function savePlan(b, old) {
  const name = text(b.name ?? old?.name, 40), fee = (k, l) => num(b[k] ?? old?.[k] ?? 0, l, { max: 1_000_000, int: true });
  if (!name) throw err(400, 'Escribe el nombre');
  const v = [name, text(b.perks ?? old?.perks, 200) || null, fee('price_eur', 'Cuota en euros'), fee('price_usd', 'Cuota en dólares'), num(b.commission ?? old?.commission, 'Comisión', { max: 60 }),
    b.featured === undefined ? old?.featured ?? 0 : bool(b.featured, 'Destacado'), b.active === undefined ? old?.active ?? 1 : bool(b.active, 'Activo')];
  if (old) run('UPDATE plans SET name=?, perks=?, price_eur=?, price_usd=?, commission=?, featured=?, active=? WHERE id=?', ...v, old.id);
  else run('INSERT INTO plans (name, perks, price_eur, price_usd, commission, featured, active, sort_order) VALUES (?,?,?,?,?,?,?,99)', ...v);
}
for (const [table, save] of [['categories', saveCategory], ['plans', savePlan]]) {
  router.post(`/${table}`, a((req, res) => { save(req.body || {}); log(`${table}.create`); res.status(201).json({ ok: true }); }));
  router.put(`/${table}/:id`, a((req, res) => {
    const old = get(`SELECT * FROM ${table} WHERE id = ?`, idOf(req.params.id));
    if (!old) throw err(404, 'No encontrado');
    save(req.body || {}, old);
    log(`${table}.edit`, old.id);
    res.json({ ok: true });
  }));
}
router.put('/app', a((req, res) => {
  const cur = getSetting('app', {}), b = req.body || {};
  setSetting('app', { name: text(b.name ?? cur.name, 40) || cur.name, supportEmail: text(b.supportEmail ?? cur.supportEmail, 120),
                      acceptMinutes: num(b.acceptMinutes ?? cur.acceptMinutes ?? 10, 'Minutos para aceptar', { min: 3, max: 60, int: true }),
                      searchKm: num(b.searchKm ?? cur.searchKm ?? 6, 'Distancia para buscar riders', { min: 1, max: 30 }), offerSeconds: num(b.offerSeconds ?? cur.offerSeconds ?? 40, 'Segundos para aceptar', { min: 20, max: 120, int: true }),
                      minPayout: num(b.minPayout ?? cur.minPayout ?? 1000, 'Mínimo para retirar', { min: 100, max: 100_000_00, int: true }), riderDebt: num(b.riderDebt ?? cur.riderDebt ?? 10000, 'Efectivo máximo de un rider', { min: 1000, max: 1_000_000_00, int: true }),
                      maintenance: b.maintenance === undefined ? !!cur.maintenance : !!bool(b.maintenance, 'Mantenimiento') });
  log('app.edit');
  res.json({ app: getSetting('app') });
}));

router.use(require('./admin-ops')({ log, load, detail }));
router.use(require('./admin-money')({ log }));
router.use(require('./admin-more')({ log }));

module.exports = router;
