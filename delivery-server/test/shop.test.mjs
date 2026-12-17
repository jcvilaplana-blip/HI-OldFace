// Comida a domicilio, fase 2: restaurantes cerca, direcciones, carrito y pedidos del cliente.
// Arranca el servidor con una base temporal (nunca la real).
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-shop-'));
const SECRET = 'test-secret', PORT = 3992, BASE = `http://127.0.0.1:${PORT}/delivery/api`, DB = path.join(DIR, 'delivery.db');
const srv = spawn(process.execPath, ['server.js'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'],
  env: { ...process.env, ENV_FILE: path.join(DIR, 'no.env'), DELIVERY_DB: DB, DELIVERY_PORT: PORT, RTC_SECRET: SECRET, ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw', OLDFACE_API_URL: '' } });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`); };
const token = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`; };
async function call(method, p, body, tok, headers = {}) {
  const r = await fetch(BASE + p, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
}
const [OWN, CLI, OTR] = ['owner', 'cli', 'otro'].map(token);
const cli = (m, p, b) => call(m, `/shop${p}`, b, CLI), otr = (m, p, b) => call(m, `/shop${p}`, b, OTR), own = (m, p, b) => call(m, `/business${p}`, b, OWN);
const HERE = { lat: 38.54, lng: -3.30 };

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/../health`)).ok) break; } catch { /* arrancando */ } await new Promise(r => setTimeout(r, 150)); }
  const db = new DatabaseSync(DB); db.exec('PRAGMA busy_timeout = 5000');
  const sql = (q, ...p) => db.prepare(q).run(...p);
  const always = Array.from({ length: 7 }, (_, day) => ({ day, open: '00:00', close: '23:59' }));
  /** Crea un negocio con carta y lo aprueba directamente en la base (la verificación se prueba en business.test) */
  async function shopAt(name, country, lat, lng, extra = {}) {
    const id = (await own('POST', '', { name, kind: 'fast_food', country, timezone: 'UTC' })).b.restaurant.id;
    const r = await own('PUT', `/${id}`, { lat, lng, address: 'Calle Mayor 1', city: 'X', radiusKm: 5, categories: [1], phone: '926111222', ...extra });
    if (r.s !== 200) throw new Error(JSON.stringify(r.b));
    await own('PUT', `/${id}/hours`, { hours: always });
    const sid = (await own('POST', `/${id}/sections`, { name: 'Platos' })).b.sectionId;
    sql("UPDATE restaurants SET status = 'approved', approved_at = 1 WHERE id = ?", id);
    return { id, sid };
  }
  const a = await shopAt('Casa Ana', 'ES', 38.541, -3.301, { minOrder: 1000, pickup: true });
  const far = await shopAt('Lejano', 'ES', 38.60, -3.30);                 // a 6,7 km, radio 5
  const ve = await shopAt('Arepera', 'VE', 10.49, -66.88, { deliveryMode: 'own', ownFee: 200 });
  const addDish = async (x, b) => (await own('POST', `/${x.id}/products`, { sectionId: x.sid, ...b })).b.productId;
  const burger = await addDish(a, { name: 'Hamburguesa Clásica', price: 850, groups: [
    { name: 'Tamaño', min: 1, max: 1, options: [{ name: 'Normal' }, { name: 'Grande', price: 200 }] }, { name: 'Extras', min: 0, max: 2, options: [{ name: 'Queso', price: 100 }, { name: 'Bacon', price: 150 }, { name: 'Huevo', price: 120 }] }] });
  const agua = await addDish(a, { name: 'Agua', price: 150 });
  const otroPlato = await addDish(far, { name: 'Sopa', price: 500 });
  const arepa = await addDish(ve, { name: 'Arepa', price: 333 });

  // ── Sesión ──
  for (const [m, p] of [['POST', '/nearby'], ['GET', '/addresses'], ['POST', '/quote'], ['POST', '/orders'], ['GET', '/orders'], ['GET', '/orders/1'], ['POST', '/orders/1/cancel']])
    check(`${m} ${p} sin sesión → 401`, (await call(m, `/shop${p}`, m === 'GET' ? null : {})).s === 401);

  // ── Cerca ──
  const near = async (b) => (await cli('POST', '/nearby', { ...HERE, ...b })).b.restaurants;
  let l = await near({});
  check('solo los que llegan hasta mí', l.length === 1 && l[0].id === a.id && l[0].open && l[0].delivers, l);
  check('envío = fijo + kilómetros, redondeado', l[0].fee === 260, l[0].fee);
  check('no se enseñan datos privados del negocio', !/legal|tax|owner|commission|phone/i.test(JSON.stringify(l)));
  check('para recoger, solo los que lo permiten', (await near({ mode: 'pickup' })).length === 1);
  check('buscar por plato sin acentos', (await near({ q: 'clasica' }))[0]?.dishes[0] === 'Hamburguesa Clásica');
  check('buscar por nombre y por tipo de comida', (await near({ q: 'casa' })).length === 1 && (await near({ q: 'hamburg' })).length === 1 && (await near({ q: 'zzz' })).length === 0);
  check('ubicación mala → 400', (await cli('POST', '/nearby', { lat: 200, lng: 0 })).s === 400 && (await cli('POST', '/nearby', {})).s === 400);
  check('Venezuela sin tasa: no aparece', (await near({ lat: 10.49, lng: -66.88 })).length === 0);
  sql("UPDATE countries SET rate = 250.5 WHERE code = 'VE'");
  l = await near({ lat: 10.49, lng: -66.88 });
  check('Venezuela con tasa: precio en dólares y moneda del cliente en bolívares', l[0]?.currency === 'VES' && l[0].priceCurrency === 'USD' && l[0].rate === 250.5 && l[0].fee === 200, l);
  const v = (await cli('POST', `/restaurants/${a.id}`, HERE)).b.restaurant;
  check('ficha con carta', v.menu[0].products.length === 2 && v.hours.length === 7 && !/legal|taxId|owner|commission/i.test(JSON.stringify(v)));
  for (const st of ['draft', 'pending', 'rejected', 'suspended']) {
    sql('UPDATE restaurants SET status = ? WHERE id = ?', st, far.id);
    check(`negocio "${st}" no se ve → 404`, (await cli('POST', `/restaurants/${far.id}`, {})).s === 404);
  }
  sql("UPDATE restaurants SET status = 'approved' WHERE id = ?", far.id);

  // ── Direcciones ──
  check('dirección sin calle o sin punto → 400', (await cli('POST', '/addresses', { ...HERE, address: ' ' })).s === 400 && (await cli('POST', '/addresses', { address: 'C/ 1' })).s === 400);
  const addressId = (await cli('POST', '/addresses', { ...HERE, address: 'Calle Real 5', label: 'home', note: '2º B' })).b.addressId;
  check('otro usuario no ve, cambia ni borra mi dirección', (await otr('GET', '/addresses')).b.addresses.length === 0 && (await otr('PUT', `/addresses/${addressId}`, { ...HERE, address: 'x' })).s === 404 && (await otr('DELETE', `/addresses/${addressId}`)).s === 404);

  // ── Carrito ──
  const g = v.menu[0].products.find(p => p.id === burger).groups, [normal, grande] = g[0].options, [queso, bacon, huevo] = g[1].options;
  const cart = (items, x = {}) => ({ restaurantId: a.id, type: 'delivery', addressId, items, ...x });
  const two = [{ productId: burger, qty: 2, options: [grande.id, queso.id] }, { productId: agua, qty: 1 }];
  const quote = async (b) => (await cli('POST', '/quote', b)).b.quote;
  let q = await quote(cart(two));
  check('precio: (8,50+2+1)×2 + 1,50 + envío', q.subtotal === 2450 && q.fee === 260 && q.total === 2710 && q.totalLocal === 2710 && !q.blockers.length, q);
  check('los precios que mande la app se ignoran', (await quote(cart([{ productId: burger, qty: 1, options: [normal.id], price: 1, unit: 1, total: 1 }]))).lines[0].unit === 850);
  const prob = async (it) => (await quote(cart([it]))).lines[0].problem;
  check('falta elegir lo obligatorio', await prob({ productId: burger, qty: 1 }) === 'options');
  check('demasiadas opciones', await prob({ productId: burger, qty: 1, options: [normal.id, queso.id, bacon.id, huevo.id] }) === 'options' && await prob({ productId: burger, qty: 1, options: [normal.id, grande.id] }) === 'options');
  check('opción de otro plato', await prob({ productId: agua, qty: 1, options: [queso.id] }) === 'options');
  check('plato de otro restaurante o inexistente', await prob({ productId: otroPlato, qty: 1 }) === 'gone' && await prob({ productId: 99999, qty: 1 }) === 'gone');
  for (const qty of [0, -1, 1.5, 21, '2']) check(`cantidad ${JSON.stringify(qty)} → 400`, (await cli('POST', '/quote', cart([{ productId: agua, qty }]))).s === 400);
  check('opción repetida o carrito vacío → 400', (await cli('POST', '/quote', cart([{ productId: burger, qty: 1, options: [normal.id, normal.id] }]))).s === 400 && (await cli('POST', '/quote', cart([]))).s === 400);
  check('por debajo del mínimo', (await quote(cart([{ productId: agua, qty: 1 }]))).blockers.includes('min'));
  check('recoger: sin envío ni mínimo', (q = await quote(cart([{ productId: agua, qty: 1 }], { type: 'pickup' }))).total === 150 && !q.blockers.length);
  q = await quote({ restaurantId: far.id, type: 'delivery', addressId, items: [{ productId: otroPlato, qty: 1 }] });
  check('fuera de la zona: no se puede y no se calcula envío', q.blockers.includes('far') && q.fee === 0 && q.restaurant.fee === null && q.restaurant.delivers === false, q);
  check('la dirección de otro no vale', (await otr('POST', '/quote', cart(two))).b.quote.blockers.includes('address'));

  // ── Pedir ──
  const order = (x = {}, items = two) => ({ ...cart(items), key: crypto.randomUUID(), name: 'Cliente', phone: '+34 600 111 222', payment: 'cash', totalLocal: 2710, ...x });
  for (const [n, x] of Object.entries({ 'sin nombre': { name: '' }, 'teléfono malo': { phone: 'abc' }, 'forma de pago inventada': { payment: 'bitcoin' }, 'sin clave': { key: '' }, 'pago menor que el total': { cashFrom: 2000 } }))
    check(`pedido ${n} → 400`, (await cli('POST', '/orders', order(x))).s === 400);
  check('total distinto del actual → 409 y no se crea', (await cli('POST', '/orders', order({ totalLocal: 100 }))).b.blocker === 'price' && (await cli('GET', '/orders')).b.orders.length === 0);
  const body = order({ cashFrom: 3000, note: 'Sin cebolla' });
  const [o1, o2] = await Promise.all([cli('POST', '/orders', body), cli('POST', '/orders', body)]);
  const o = o1.b.order;
  check('pedido creado una sola vez aunque se mande dos veces', o1.s === 201 && o.id === o2.b.order.id && (await cli('GET', '/orders')).b.orders.length === 1, [o1, o2]);
  check('guarda copia de platos, precios, dirección y pago', o.status === 'placed' && o.total === 2710 && o.items[0].options.length === 2 && o.address === 'Calle Real 5' && o.addressNote === '2º B' && o.cashFrom === 3000 && /^[A-Z2-9]{6}$/.test(o.code), o);
  check('guarda la comisión del momento, sin enseñarla al cliente', db.prepare('SELECT commission FROM orders WHERE id = ?').get(o.id).commission === 25 && !('commission' in o));
  check('otro usuario no ve ni cancela mi pedido', (await otr('GET', `/orders/${o.id}`)).s === 404 && (await otr('POST', `/orders/${o.id}/cancel`)).s === 404 && (await otr('GET', '/orders')).b.orders.length === 0);
  await own('PUT', `/${a.id}/products/${agua}`, { sectionId: a.sid, name: 'Agua grande', price: 250 });
  check('cambiar la carta no cambia el pedido', (await cli('GET', `/orders/${o.id}`)).b.order.items[1].unit === 150);
  check('precio nuevo en el carrito → 409 con el total viejo', (await cli('POST', '/orders', order())).b.blocker === 'price');
  await own('PUT', `/${a.id}/products/${agua}/available`, { available: false });
  check('plato agotado → no se puede pedir', (await cli('POST', '/orders', order())).b.blocker === 'items');
  await own('PUT', `/${a.id}`, { accepting: false });
  check('restaurante en pausa → no se puede pedir', (await quote(cart(two))).blockers.includes('closed') && (await near({}))[0].paused === true);
  await own('PUT', `/${a.id}`, { accepting: true });
  await own('PUT', `/${a.id}/hours`, { hours: [] });
  check('sin horario está cerrado', (await near({}))[0].open === false && (await near({}))[0].opensAt === null);
  const tomorrow = (new Date().getUTCDay() + 7) % 7;   // 0 = lunes → el día siguiente
  await own('PUT', `/${a.id}/hours`, { hours: [{ day: tomorrow, open: '10:00', close: '12:00' }] });
  check('dice cuándo abre', JSON.stringify((await near({}))[0].opensAt) === JSON.stringify({ day: tomorrow, time: '10:00', today: false }), (await near({}))[0].opensAt);
  await own('PUT', `/${a.id}/hours`, { hours: always });

  // ── Cancelar ──
  check('cancelar mientras espera', (await cli('POST', `/orders/${o.id}/cancel`)).b.order.status === 'cancelled');
  check('cancelar dos veces → 409', (await cli('POST', `/orders/${o.id}/cancel`)).s === 409);
  const one = [{ productId: burger, qty: 2, options: [normal.id] }], t1 = (await quote(cart(one))).totalLocal;
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await cli('POST', '/orders', order({ totalLocal: t1 }, one))).b.order.id);
  check('máximo 3 pedidos esperando → 429', (await cli('POST', '/orders', order({ totalLocal: t1 }, one))).s === 429);
  sql("UPDATE orders SET status = 'preparing' WHERE id = ?", ids[0]);
  check('aceptado por el restaurante: ya no se cancela → 409', (await cli('POST', `/orders/${ids[0]}/cancel`)).s === 409);

  // ── Venezuela: dólares → bolívares ──
  const aVe = (await otr('POST', '/addresses', { lat: 10.491, lng: -66.881, address: 'Av. Francisco de Miranda' })).b.addressId;
  const qv = (await otr('POST', '/quote', { restaurantId: ve.id, type: 'delivery', addressId: aVe, items: [{ productId: arepa, qty: 3 }] })).b.quote;
  check('total en dólares y en bolívares con la tasa', qv.total === 1199 && qv.totalLocal === Math.round(1199 * 250.5), qv);
  const ov = (await otr('POST', '/orders', { restaurantId: ve.id, type: 'delivery', addressId: aVe, items: [{ productId: arepa, qty: 3 }], key: crypto.randomUUID(), name: 'V', phone: '0414 1234567', payment: 'cash', totalLocal: qv.totalLocal })).b.order;
  sql("UPDATE countries SET rate = 300 WHERE code = 'VE'");
  check('el pedido conserva su tasa aunque cambie al día siguiente', (await otr('GET', `/orders/${ov.id}`)).b.order.totalLocal === qv.totalLocal);

  // ── Cuentas eliminadas ──
  const forget = (u) => call('POST', '/internal/forget-user', { userId: u }, null, { 'x-internal-secret': SECRET });
  await forget('cli');
  const left = db.prepare('SELECT * FROM orders WHERE id = ?').get(ids[0]);
  check('cliente eliminado: sin direcciones ni datos personales, con importes', left.total > 0 && !left.user_id && !left.customer_name && !left.customer_phone && !left.address && left.lat === null && db.prepare("SELECT count(*) n FROM addresses WHERE user_id = 'cli'").get().n === 0);
  check('sus pedidos en espera se cancelan', db.prepare('SELECT status FROM orders WHERE id = ?').get(ids[1]).status === 'cancelled');
  await forget('owner');
  const ovf = (await otr('GET', `/orders/${ov.id}`)).b.order;
  check('restaurante eliminado: el pedido del cliente se cierra y se conserva', ovf.status === 'rejected' && ovf.restaurant === 'Arepera' && ovf.restaurantId === null && !!ovf.cancelReason, ovf);
  db.close();
} catch (e) {
  fail++; console.log('FALLO  excepción', e.stack);
} finally {
  srv.kill();
  if (fail) console.log(log.slice(-3000));
  console.log(`\n${ok} OK · ${fail} fallos`);
  await new Promise(r => setTimeout(r, 400));
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* Windows: la base sigue abierta */ }
  process.exit(fail ? 1 : 0);
}
