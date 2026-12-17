// Comida a domicilio, fase 5: dinero (tarjeta, Pago Móvil, propinas, cuentas, devoluciones, retiradas, ingresos, planes y panel).
// Base temporal, una API de OldFace falsa que apunta los avisos y un Stripe falso: nunca se cobra nada.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-money-'));
const SECRET = 'test-secret', PORT = 3995, BASE = `http://127.0.0.1:${PORT}/delivery/api`, DB = path.join(DIR, 'delivery.db');
const listen = (fn) => new Promise(r => { const s = http.createServer((q, a) => { let b = ''; q.on('data', d => b += d); q.on('end', () => fn(q, a, b)); }); s.listen(0, '127.0.0.1', () => r(s)); });
const pushes = [], api = await listen((_q, a, b) => { pushes.push(JSON.parse(b)); a.end('{}'); });

// ── Stripe falso ──
const intents = new Map(), refunds = [], keys = new Map(), st = { down: false, noCapture: false, noRefund: false, calls: [] };
const gateway = await listen((q, a, b) => {
  const f = new URLSearchParams(b), reply = (code, d) => { a.writeHead(code, { 'Content-Type': 'application/json' }); a.end(JSON.stringify(d)); };
  if (st.down) return reply(500, {});
  if (q.headers.authorization !== 'Bearer sk_test_x') return reply(401, {});
  const [, , what, id, verb] = q.url.split('/'), k = q.headers['idempotency-key'];
  st.calls.push(`${q.method} ${what}${verb ? `/${verb}` : ''}`);
  if (k && keys.has(k)) return reply(200, keys.get(k));
  const done = (d) => { if (k) keys.set(k, d); return reply(200, d); }, no = (message) => reply(400, { error: { message } });
  if (what === 'refunds') {
    const pi = intents.get(f.get('payment_intent')), amount = Number(f.get('amount'));
    if (st.noRefund || pi?.status !== 'succeeded' || pi.refunded + amount > pi.amount) return no('refund');
    pi.refunded += amount; refunds.push({ pi: pi.id, amount });
    return done({ id: `re_${refunds.length}`, status: 'succeeded' });
  }
  if (!id) {
    const pi = { id: `pi_${intents.size + 1}`, amount: Number(f.get('amount')), amount_received: 0, refunded: 0, currency: f.get('currency'), capture_method: f.get('capture_method'), status: 'requires_payment_method',
      metadata: Object.fromEntries([...f].filter(([x]) => x.startsWith('metadata[')).map(([x, v]) => [x.slice(9, -1), v])) };
    pi.client_secret = `${pi.id}_secret`; intents.set(pi.id, pi);
    return done(pi);
  }
  const pi = intents.get(id);
  if (verb === 'capture') { if (st.noCapture || pi.status !== 'requires_capture') return no('capture'); pi.status = 'succeeded'; pi.amount_received = pi.amount; return done(pi); }
  if (verb === 'cancel') { if (['succeeded', 'canceled'].includes(pi.status)) return no('cancel'); pi.status = 'canceled'; return done(pi); }
  return reply(200, pi);
});
/** El cliente pone su tarjeta en el formulario de la pasarela */
const payCard = (c) => { const pi = intents.get(c.clientSecret.replace('_secret', '')); pi.status = pi.capture_method === 'manual' ? 'requires_capture' : 'succeeded'; if (pi.status === 'succeeded') pi.amount_received = pi.amount; return pi; };

const srv = spawn(process.execPath, ['server.js'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ENV_FILE: path.join(DIR, 'no.env'), DELIVERY_DB: DB, DELIVERY_PORT: PORT, RTC_SECRET: SECRET, ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw',
  OLDFACE_API_URL: `http://127.0.0.1:${api.address().port}`, STRIPE_API_BASE: `http://127.0.0.1:${gateway.address().port}`, STRIPE_SECRET_KEY: 'sk_test_x', STRIPE_PUBLISHABLE_KEY: 'pk_test_x', DELIVERY_TICK_MS: '100', DELIVERY_CHECKOUT_MS: '3000' } });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)?.slice(0, 900)}`); };
const token = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`; };
async function call(method, p, body, tok, headers = {}) {
  const r = await fetch(BASE + p, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
}
const own = (m, p, b) => call(m, `/business${p}`, b, token('owner')), cli = (m, p, b) => call(m, `/shop${p}`, b, token('cli')), otro = (m, p, b) => call(m, p, b, token('otro')), rider = (m, p = '', b) => call(m, `/rider${p}`, b, token('r1'));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { const v = await fn(); if (v) return v; await sleep(50); } return false; };
const DAY = 86_400_000;

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/../health`)).ok) break; } catch { /* arrancando */ } await sleep(150); }
  const db = new DatabaseSync(DB); db.exec('PRAGMA busy_timeout = 5000');
  const sql = (q, ...p) => db.prepare(q).run(...p), one = (q, ...p) => db.prepare(q).get(...p), row = (id) => one('SELECT * FROM orders WHERE id = ?', id);
  const bal = (type, id) => one('SELECT COALESCE(sum(amount), 0) n FROM ledger WHERE owner_type = ? AND owner_id = ?', type, id).n;
  const panel = (await call('POST', '/admin/login', { email: 'a@x.com', password: 'pw' })).b.token, adm = (m, p, b) => call(m, `/admin${p}`, b, panel);
  async function shop(x = {}, country = 'ES') {
    const id = (await own('POST', '', { name: 'Casa Ana', kind: 'fast_food', country, timezone: 'UTC' })).b.restaurant.id;
    await own('PUT', `/${id}`, { lat: 38.541, lng: -3.301, address: 'Calle Mayor 1', city: 'X', radiusKm: 5, phone: '926111222', legalName: 'Ana', taxId: 'B1', pickup: true, categories: [1], ...x });
    await own('PUT', `/${id}/hours`, { hours: Array.from({ length: 7 }, (_, day) => ({ day, open: '00:00', close: '23:59' })) });
    const sid = (await own('POST', `/${id}/sections`, { name: 'Platos' })).b.sectionId;
    const pid = (await own('POST', `/${id}/products`, { sectionId: sid, name: 'Guiso', price: 1000 })).b.productId;
    sql("UPDATE restaurants SET status = 'approved', approved_at = 1 WHERE id = ?", id);
    return { id, pid };
  }
  const a = await shop({ deliveryMode: 'both' });
  const addressId = (await cli('POST', '/addresses', { lat: 38.56, lng: -3.3, address: 'Calle Real 5' })).b.addressId;
  const cart = (x, extra = {}) => ({ restaurantId: x.id, type: 'delivery', addressId, items: [{ productId: x.pid, qty: 2 }], ...extra });
  const quote = async (x, extra) => (await cli('POST', '/quote', cart(x, extra))).b.quote;
  async function send(x, payment, extra = {}) {
    const { key = crypto.randomUUID(), ...rest } = extra, q = await quote(x, { tip: rest.tip, type: rest.type || 'delivery' });
    const r = await cli('POST', '/orders', { ...cart(x), key, name: 'Cliente', phone: '600111222', payment, totalLocal: q.totalLocal, ...rest });
    return { ...r, key, q };
  }
  /** Pedido con tarjeta ya pagado → id */
  async function cardOrder(x = a, extra = {}) {
    const r = await send(x, 'card', extra);
    if (!r.b.checkout) throw new Error(JSON.stringify(r.b));
    payCard(r.b.checkout);
    const c = await cli('POST', `/checkouts/${r.b.checkout.id}/confirm`, { key: r.key });
    if (c.s !== 200) throw new Error(JSON.stringify(c.b));
    return c.b.order.id;
  }
  const act = (id, action, x = {}, r = a.id) => own('PUT', `/${r}/orders/${id}`, { action, ...x });
  const intentOf = (id) => intents.get(row(id).intent_id);

  // ── Formas de pago y propina ──
  const q0 = await quote(a), q1 = await quote(a, { tip: 200 });
  check('España: efectivo y tarjeta', JSON.stringify(q0.payments) === '["cash","card"]' && q0.mobile === null, q0);
  check('la propina se suma al total', q1.tip === 200 && q1.total === q0.total + 200, q1);
  check('propina negativa, con decimales o enorme → 400', (await cli('POST', '/quote', cart(a, { tip: -1 }))).s === 400 && (await cli('POST', '/quote', cart(a, { tip: 1.5 }))).s === 400 && (await cli('POST', '/quote', cart(a, { tip: 999999 }))).s === 400);
  check('al recoger en el local no hay propina', (await quote(a, { type: 'pickup', tip: 200 })).tip === 0);
  check('Pago Móvil en España → 409', (await send(a, 'mobile', { payRef: '123456' })).s === 409);

  // ── Tarjeta ──
  const c1 = await send(a, 'card', { tip: 200 });
  check('con tarjeta: datos para el formulario y sin clave secreta', c1.s === 201 && c1.b.checkout.publishableKey === 'pk_test_x' && c1.b.checkout.testMode && c1.b.checkout.amount === c1.q.total && !JSON.stringify(c1.b).includes('sk_test'), c1.b);
  check('el dinero solo se retiene', intents.get('pi_1').capture_method === 'manual' && intents.get('pi_1').amount === c1.q.total);
  check('sin pagar: no hay pedido ni lo ve el restaurante', !one('SELECT 1 FROM orders') && (await own('GET', `/${a.id}/orders`)).b.orders.length === 0);
  check('confirmar sin haber pagado → 402', (await cli('POST', `/checkouts/${c1.b.checkout.id}/confirm`, { key: c1.key })).s === 402);
  payCard(c1.b.checkout);
  check('confirmar el pago de otro → 404', (await otro('POST', `/shop/checkouts/${c1.b.checkout.id}/confirm`, { key: c1.key })).s === 404 && (await call('POST', `/shop/checkouts/${c1.b.checkout.id}/confirm`)).s === 401);
  const [k1, k2] = await Promise.all([1, 2].map(() => cli('POST', `/checkouts/${c1.b.checkout.id}/confirm`, { key: c1.key })));
  const o1 = k1.b.order?.id;
  check('pagado: un solo pedido aunque se confirme dos veces', o1 && k2.b.order?.id === o1 && one('SELECT count(*) n FROM orders').n === 1 && !one('SELECT 1 FROM checkouts'), [k1, k2]);
  check('pedido con dinero retenido y aviso urgente al restaurante', row(o1).pay_status === 'held' && await until(() => pushes.some(p => p.userId === 'owner' && p.urgent)));
  check('repetir el envío devuelve el mismo pedido', (await send(a, 'card', { key: c1.key, tip: 200 })).b.order?.id === o1);
  check('el restaurante no puede aceptar con minutos inválidos y no se cobra', (await act(o1, 'accept', { minutes: 1 })).s === 400 && intentOf(o1).status === 'requires_capture');
  st.down = true;
  check('Stripe caído al aceptar → 502 y el pedido sigue esperando', (await act(o1, 'accept', { minutes: 20 })).s === 502 && row(o1).status === 'placed');
  st.down = false;
  const acc = await act(o1, 'accept', { minutes: 20, courier: 'own' });
  check('al aceptar se cobra', acc.s === 200 && intentOf(o1).status === 'succeeded' && row(o1).pay_status === 'paid', acc);
  check('el restaurante ve propina y forma de pago', acc.b.order.tip === 200 && acc.b.order.payment === 'card' && acc.b.order.net === 2000 - 500 + row(o1).fee + 200, acc.b.order);
  check('todavía no se apunta nada', bal('restaurant', a.id) === 0);
  await act(o1, 'ready'); await act(o1, 'out'); await act(o1, 'delivered');
  const net1 = 2000 - 500 + row(o1).fee + 200;
  check('entregado con reparto propio y tarjeta: platos − comisión + envío + propina', bal('restaurant', a.id) === net1, bal('restaurant', a.id));
  check('entregar dos veces no apunta dos veces', (await act(o1, 'delivered')).s === 409 && bal('restaurant', a.id) === net1);

  const o2 = await cardOrder();
  check('cancelar antes de aceptar: se suelta lo retenido, sin cobro', (await cli('POST', `/orders/${o2}/cancel`)).s === 200 && await until(() => row(o2).pay_status === 'void') && intentOf(o2).status === 'canceled' && !refunds.length);
  const o3 = await cardOrder();
  await act(o3, 'accept', { minutes: 20 });
  st.down = true; await act(o3, 'reject', { reason: 'Sin gas' }); await sleep(300);
  check('rechazado con Stripe caído: la devolución espera', row(o3).status === 'rejected' && row(o3).pay_status === 'paid' && !refunds.length);
  st.down = false;
  check('al volver Stripe se devuelve todo, una vez', await until(() => row(o3).pay_status === 'refunded') && refunds.length === 1 && refunds[0].amount === row(o3).total && row(o3).refunded === row(o3).total, refunds);
  check('un pedido cancelado no deja apuntes', !one('SELECT 1 FROM ledger WHERE order_id = ?', o3));
  const o4 = await cardOrder();
  st.noCapture = true;
  const a4 = await act(o4, 'accept', { minutes: 20 });
  st.noCapture = false;
  check('la tarjeta falla al cobrar: el pedido se cancela y se avisa al cliente', a4.s === 409 && row(o4).status === 'rejected' && await until(() => pushes.some(p => p.userId === 'cli' && p.body.includes('cobrar tu tarjeta'))), a4);
  const c5 = await send(a, 'card');
  check('dejar el pago a medias: se quita y se suelta', (await otro('DELETE', `/shop/checkouts/${c5.b.checkout.id}`)).s === 200 && !!one('SELECT 1 FROM checkouts') && (await cli('DELETE', `/checkouts/${c5.b.checkout.id}`)).s === 200 && !one('SELECT 1 FROM checkouts') && intents.get(c5.b.checkout.clientSecret.replace('_secret', '')).status === 'canceled');
  const c6 = await send(a, 'card'); payCard(c6.b.checkout);
  check('la app se cierra tras pagar: el servidor crea el pedido solo', await until(() => one('SELECT 1 FROM orders WHERE client_key = ?', c6.key)));
  const o6 = one('SELECT id FROM orders WHERE client_key = ?', c6.key).id;
  check('y al volver la app, confirmar da ese pedido', (await cli('POST', `/checkouts/${c6.b.checkout.id}/confirm`, { key: c6.key })).b.order?.id === o6);
  await cli('POST', `/orders/${o6}/cancel`);
  const c7 = await send(a, 'card');
  check('pago sin terminar: caduca y se suelta', await until(() => !one('SELECT 1 FROM checkouts'), 6000) && intents.get(c7.b.checkout.clientSecret.replace('_secret', '')).status === 'canceled' && (await cli('POST', `/checkouts/${c7.b.checkout.id}/confirm`, { key: c7.key })).s === 404);
  const c8 = await send(a, 'card'); const p8 = payCard(c8.b.checkout); p8.amount = 1;
  check('importe distinto en Stripe: no se acepta', (await cli('POST', `/checkouts/${c8.b.checkout.id}/confirm`, { key: c8.key })).s === 402); await cli('DELETE', `/checkouts/${c8.b.checkout.id}`);

  // ── Devoluciones desde el panel ──
  check('devolver sin sesión del panel → 401', (await call('POST', `/admin/orders/${o1}/refund`, { amount: 100, charge: 'restaurant', reason: 'x' }, token('owner'))).s === 401);
  check('devolver más de lo pagado, sin motivo o un pedido sin cobrar → error', (await adm('POST', `/orders/${o1}/refund`, { amount: 999999, charge: 'restaurant', reason: 'x' })).s === 409 && (await adm('POST', `/orders/${o1}/refund`, { amount: 100, charge: 'restaurant' })).s === 400 && (await adm('POST', `/orders/${o3}/refund`, { amount: 100, charge: 'oldface', reason: 'x' })).s === 409);
  await adm('POST', `/orders/${o1}/refund`, { amount: 300, charge: 'restaurant', reason: 'Faltaba un plato' });
  check('devolución parcial a cargo del restaurante', await until(() => row(o1).refunded === 300) && row(o1).pay_status === 'paid' && bal('restaurant', a.id) === net1 - 300 && refunds.at(-1).amount === 300);
  st.noRefund = true; await adm('POST', `/orders/${o1}/refund`, { amount: 100, charge: 'oldface', reason: 'Frío' });
  const bad = await until(async () => (await adm('GET', '/money')).b.refunds?.[0]);
  st.noRefund = false;
  check('devolución rechazada por Stripe: sale en el panel y no cambia el saldo', bad?.status === 'failed' && bal('restaurant', a.id) === net1 - 300, bad);
  check('cuenta para no devolver de más', (await adm('POST', `/orders/${o1}/refund`, { amount: row(o1).total - 300, charge: 'oldface', reason: 'x' })).s === 409);
  check('reintentarla funciona', (await adm('POST', `/refunds/${bad.id}/retry`)).s === 200 && await until(() => row(o1).refunded === 400) && (await adm('POST', `/refunds/${bad.id}/retry`)).s === 409);

  // ── Rider: efectivo, tarjeta, propina y tope ──
  await rider('POST', '', { name: 'Rafa Gil', phone: '600222333', country: 'ES', city: 'X', vehicle: 'bike' });
  const rid = one("SELECT id FROM riders WHERE user_id = 'r1'").id;
  for (const t of db.prepare("SELECT id FROM document_types WHERE owner = 'rider'").all()) sql("INSERT INTO rider_documents (rider_id, type_id, file, expires_at, status, created_at) VALUES (?,?,'x.jpg','2099-01-01','approved',1)", rid, t.id);
  sql("UPDATE riders SET status = 'approved' WHERE id = ?", rid);
  await rider('PUT', '/online', { online: true, lat: 38.541, lng: -3.301 });
  async function deliver(id) {
    const offer = await until(async () => (await rider('GET')).b.offer);
    if (!offer) throw new Error('sin oferta');
    await rider('POST', `/offers/${id}/accept`); await act(id, 'ready');
    const seen = (await rider('GET')).b.orders[0];
    await rider('PUT', `/orders/${id}`, { action: 'pickup' });
    const r = await rider('PUT', `/orders/${id}`, { action: 'deliver', code: row(id).delivery_code });
    if (r.s !== 200) throw new Error(JSON.stringify(r));
    return { offer, seen };
  }
  const base = bal('restaurant', a.id);
  const o9 = await cardOrder(a, { tip: 150 });
  await act(o9, 'accept', { minutes: 5 });
  const d9 = await deliver(o9), pay = row(o9).rider_pay;
  check('rider, pedido con tarjeta: no cobra nada en la puerta y ve su propina', d9.offer.cash === 0 && d9.offer.payment === 'card' && d9.offer.tip === 150 && d9.seen.cash === 0, d9);
  check('rider: gana la entrega y la propina entera', bal('rider', rid) === pay + 150);
  check('restaurante: platos − comisión (ni envío ni propina)', bal('restaurant', a.id) - base === 1500);
  const s10 = await send(a, 'cash', { tip: 100 }), o10 = s10.b.order.id;
  await act(o10, 'accept', { minutes: 5 });
  const d10 = await deliver(o10);
  check('rider, pedido en efectivo: cobra el total', d10.seen.cash === row(o10).total && d10.seen.payment === 'cash', d10.seen);
  check('y se le descuenta de su saldo', bal('rider', rid) === pay + 150 + row(o10).rider_pay + 100 - row(o10).total);
  const e = (await rider('GET', '/earnings')).b.today;
  check('ganancias: entregas con propina y solo el efectivo de verdad', e.pay === pay + 150 + row(o10).rider_pay + 100 && e.cash === row(o10).total, e);
  await adm('POST', `/money/accounts/rider/${rid}/adjust`, { amount: -20000, note: 'Prueba del tope' });
  const s11 = await send(a, 'cash'), o11 = s11.b.order.id;
  await act(o11, 'accept', { minutes: 5 }); await sleep(400);
  const h11 = (await rider('GET')).b;
  check('si debe demasiado, no recibe pedidos en efectivo', h11.offer === null && h11.wallet.blocked && h11.wallet.balance < -10000, h11.wallet);
  await act(o11, 'reject', { reason: 'x' });
  const o12 = await cardOrder(); await act(o12, 'accept', { minutes: 5 });
  check('pero sí con tarjeta', !!(await until(async () => (await rider('GET')).b.offer)));
  await deliver(o12);

  // ── Datos para cobrar y retiradas ──
  const IBAN = 'ES9121000418450200051332', w = `/${a.id}/wallet`;
  check('dinero de otro → 404, sin sesión → 401', (await otro('GET', `/business${w}`)).s === 404 && (await otro('PUT', `/business${w}/account`, { holder: 'Malo', iban: IBAN })).s === 404 && (await otro('POST', `/business${w}/withdraw`, { amount: 1000 })).s === 404 && (await call('GET', `/business${w}`)).s === 401 && (await otro('GET', '/rider/wallet')).s === 404);
  check('retirar sin datos para cobrar → 409', (await own('POST', `${w}/withdraw`, { amount: 1000 })).s === 409);
  check('IBAN malo o sin titular → 400', (await own('PUT', `${w}/account`, { holder: 'Ana', iban: 'ES00123' })).s === 400 && (await own('PUT', `${w}/account`, { holder: '', iban: IBAN })).s === 400);
  const wa = await own('PUT', `${w}/account`, { holder: 'Ana López', iban: 'ES91 2100 0418 4502 0005 1332' });
  check('guardado: en la app solo se ve el final', wa.s === 200 && wa.b.wallet.account.hint === '•••• 1332' && !JSON.stringify(wa.b).includes('2100'), wa.b);
  check('y en la base va cifrado', !fs.readFileSync(DB).includes('ES9121000418') && one('SELECT data FROM payout_accounts').data.startsWith('v1:'));
  const before = bal('restaurant', a.id);
  check('retirar más de lo que hay o menos del mínimo → error', (await own('POST', `${w}/withdraw`, { amount: before + 1 })).s === 409 && (await own('POST', `${w}/withdraw`, { amount: 500 })).s === 400 && (await own('POST', `${w}/withdraw`, { amount: -1000 })).s === 400);
  const two = await Promise.all([1, 2].map(() => own('POST', `${w}/withdraw`, { amount: 1000 })));
  check('dos retiradas a la vez: solo una', two.map(x => x.s).sort().join() === '200,409' && bal('restaurant', a.id) === before - 1000, two.map(x => x.s));
  const t1 = (await adm('GET', '/money')).b.pending[0];
  check('en la lista del panel no salen los datos del banco', t1.amount === 1000 && t1.owner.name === 'Casa Ana' && !JSON.stringify(t1).includes('ES91'), t1);
  check('el detalle sí, queda en el registro y hace falta la sesión del panel', (await adm('GET', `/transfers/${t1.id}`)).b.transfer.account.iban === IBAN && !!one("SELECT 1 FROM audit_log WHERE action = 'transfer.view'") && (await call('GET', `/admin/transfers/${t1.id}`, null, token('owner'))).s === 401);
  check('rechazar sin motivo → 400', (await adm('PUT', `/transfers/${t1.id}`, { status: 'rejected' })).s === 400);
  await adm('PUT', `/transfers/${t1.id}`, { status: 'rejected', note: 'Cuenta cerrada' });
  check('rechazada: el dinero vuelve, una sola vez, y se borran los datos del banco', bal('restaurant', a.id) === before && (await adm('PUT', `/transfers/${t1.id}`, { status: 'rejected', note: 'x' })).s === 409 && bal('restaurant', a.id) === before && one('SELECT account FROM transfers WHERE id = ?', t1.id).account === null);
  await own('POST', `${w}/withdraw`, { amount: 1000 });
  const t2 = (await adm('GET', '/money')).b.pending[0]; await adm('PUT', `/transfers/${t2.id}`, { status: 'paid', note: 'ref 1' });
  check('hecha: descontada y con aviso', bal('restaurant', a.id) === before - 1000 && await until(() => pushes.some(p => p.userId === 'owner' && p.body.includes('retirada está hecha'))));
  const mv = (await own('GET', w)).b.wallet;
  check('movimientos con el código del pedido', mv.balance === before - 1000 && mv.entries.some(x => x.kind === 'withdrawal' && x.amount === -1000) && mv.entries.some(x => x.kind === 'commission' && x.code), mv.entries[0]);

  // ── Ingresos ──
  const debt = bal('rider', rid);
  check('ingresar por transferencia sin datos de OldFace en el país → 409', (await rider('POST', '/wallet/deposit', { amount: 1000, reference: 'ABCD' })).s === 409);
  const es = (await adm('GET', '/config')).b.countries.find(c => c.code === 'ES');
  await adm('PUT', '/countries/ES', { price_currency: 'EUR', currency: 'EUR', pay_info: 'Transferencia a OldFace' });
  check('cambiar un país no toca lo demás', one("SELECT card FROM countries WHERE code = 'ES'").card === es.card && one("SELECT delivery_base n FROM countries WHERE code = 'ES'").n === es.delivery_base);
  check('declarar un ingreso no cambia el saldo', (await rider('POST', '/wallet/deposit', { amount: 5000, reference: 'TR 1234' })).b.wallet?.payInfo === 'Transferencia a OldFace' && bal('rider', rid) === debt);
  const t3 = (await adm('GET', '/money')).b.pending[0]; await adm('PUT', `/transfers/${t3.id}`, { status: 'paid' });
  check('al confirmarlo el panel, sí', t3.kind === 'in' && t3.reference === 'TR 1234' && bal('rider', rid) === debt + 5000, t3);
  const dc = await rider('POST', '/wallet/card', { amount: 3000 });
  check('ingreso con tarjeta sin pagar: no cuenta', dc.s === 200 && (await rider('POST', `/wallet/card/${dc.b.card.id}/confirm`)).s === 402 && bal('rider', rid) === debt + 5000 && (await rider('GET', '/wallet')).b.wallet.transfers.length === 1);
  payCard(dc.b.card);
  check('confirmar el ingreso de otro → 404', (await own('POST', `${w}/card/${dc.b.card.id}/confirm`)).s === 404);
  await Promise.all([1, 2, 3].map(() => rider('POST', `/wallet/card/${dc.b.card.id}/confirm`)));
  check('pagado: se apunta una sola vez', bal('rider', rid) === debt + 8000);
  const dc2 = await rider('POST', '/wallet/card', { amount: 1000 }); payCard(dc2.b.card);
  check('la app se cierra tras pagar: se apunta solo', await until(() => bal('rider', rid) === debt + 9000));
  check('cambiar de país con saldo → 409', (await rider('PUT', '', { name: 'Rafa Gil', phone: '600222333', country: 'PT', city: 'X', vehicle: 'bike' })).s === 409);
  check('ajuste a mano: sin motivo, a cero o sin panel → error', (await adm('POST', `/money/accounts/rider/${rid}/adjust`, { amount: 100 })).s === 400 && (await adm('POST', `/money/accounts/rider/${rid}/adjust`, { amount: 0, note: 'x' })).s === 400 && (await call('POST', `/admin/money/accounts/rider/${rid}/adjust`, { amount: 100, note: 'x' }, token('r1'))).s === 401);

  // ── Planes ──
  const plans = (await adm('GET', '/config')).b.plans, free = plans.find(p => !p.price_eur), top = plans.find(p => p.price_eur), plan = (id, r = a.id) => own('PUT', `/${r}/plan`, { planId: id });
  await adm('POST', `/money/accounts/restaurant/${a.id}/adjust`, { amount: -3000, note: 'Que no llegue para el plan' });
  const p1 = await plan(top.id), b0 = bal('restaurant', a.id);
  check('plan sin saldo suficiente → 402 con lo que falta', p1.s === 402 && p1.b.missing === top.price_eur - b0 && one('SELECT plan_id FROM restaurants WHERE id = ?', a.id).plan_id === free.id, p1);
  check('plan de otro o que no existe → 404', (await otro('PUT', `/business/${a.id}/plan`, { planId: top.id })).s === 404 && (await plan(9999)).s === 404);
  await adm('POST', `/money/accounts/restaurant/${a.id}/adjust`, { amount: 10000, note: 'Prueba' });
  const p2 = await plan(top.id), b1 = b0 + 10000 - top.price_eur;
  check('se paga el mes con el saldo y baja la comisión', p2.s === 200 && bal('restaurant', a.id) === b1 && p2.b.restaurant.commission === top.commission && p2.b.wallet.subscription.planId === top.id, p2.b.wallet);
  check('elegir otra vez el mismo no cobra', (await plan(top.id)).s === 200 && bal('restaurant', a.id) === b1);
  sql('UPDATE subscriptions SET renews_at = ? WHERE restaurant_id = ?', Date.now() - 1000, a.id);
  check('se renueva solo con el saldo', await until(() => bal('restaurant', a.id) === b1 - top.price_eur) && one('SELECT renews_at n FROM subscriptions').n > Date.now() + 27 * DAY);
  await adm('POST', `/money/accounts/restaurant/${a.id}/adjust`, { amount: -bal('restaurant', a.id), note: 'A cero' });
  sql('UPDATE subscriptions SET renews_at = ? WHERE restaurant_id = ?', Date.now() - 1000, a.id);
  check('sin saldo: aviso y unos días para pagar', await until(() => pushes.some(p => p.body.includes('renovar tu plan'))) && (await own('GET', w)).b.wallet.subscription.late && one('SELECT plan_id FROM restaurants WHERE id = ?', a.id).plan_id === top.id);
  sql('UPDATE subscriptions SET renews_at = ? WHERE restaurant_id = ?', Date.now() - 6 * DAY, a.id);
  check('pasados los días, vuelve al plan sin cuota', await until(() => !one('SELECT 1 FROM subscriptions')) && one('SELECT plan_id FROM restaurants WHERE id = ?', a.id).plan_id === free.id && bal('restaurant', a.id) === 0);
  await adm('POST', `/money/accounts/restaurant/${a.id}/adjust`, { amount: 10000, note: 'Prueba' }); await plan(top.id); await plan(free.id);
  check('dejar el plan: sigue hasta acabar el mes', one('SELECT cancel FROM subscriptions').cancel === 1 && one('SELECT plan_id FROM restaurants WHERE id = ?', a.id).plan_id === top.id);

  // ── Venezuela: Pago Móvil ──
  await adm('PUT', '/countries/VE', { price_currency: 'USD', currency: 'VES', rate: 40 });
  check('tarjeta en un país con dos monedas → 400', (await adm('PUT', '/countries/VE', { price_currency: 'USD', currency: 'VES', rate: 40, card: true })).s === 400);
  const v = await shop({ deliveryMode: 'own', ownFee: 100 }, 'VE'), vw = `/${v.id}/wallet`;
  check('sin sus datos, solo efectivo', JSON.stringify((await quote(v)).payments) === '["cash"]');
  check('datos de Pago Móvil malos → 400', (await own('PUT', `${vw}/account`, { holder: 'Ana', bank: 'Banesco', phone: '12', doc: 'V12345678' })).s === 400 && (await own('PUT', `${vw}/account`, { holder: 'Ana', iban: IBAN })).s === 400);
  await own('PUT', `${vw}/account`, { holder: 'Ana', bank: 'Banesco', phone: '0414 123 4567', doc: 'V-12345678' });
  const vq = await quote(v);
  check('el cliente ve a quién pagar', vq.payments.includes('mobile') && vq.mobile.phone === '04141234567' && vq.totalLocal === vq.total * 40, vq);
  check('sin referencia → 400', (await send(v, 'mobile')).s === 400);
  const m1 = await send(v, 'mobile', { payRef: '00123456' }), om = m1.b.order?.id;
  check('pedido con referencia', row(om)?.pay_status === 'sent' && row(om).pay_ref === '00123456', m1);
  check('la misma referencia no vale dos veces → 409', (await send(v, 'mobile', { payRef: '00123456' })).s === 409);
  await act(om, 'accept', { minutes: 20 }, v.id); await act(om, 'out', {}, v.id); await act(om, 'delivered', {}, v.id);
  check('lo cobró el restaurante: solo debe la comisión', row(om).pay_status === 'paid' && bal('restaurant', v.id) === -500, bal('restaurant', v.id));
  const om2 = (await send(v, 'mobile', { payRef: '999888' })).b.order.id;
  await cli('POST', `/orders/${om2}/cancel`);
  check('cancelado: el restaurante tiene que devolverlo y sale en el panel', row(om2).pay_status === 'refund_due' && (await adm('GET', '/money')).b.due[0]?.orderId === om2);
  check('y el restaurante lo ve al abrir sus pedidos', (await own('GET', `/${v.id}/orders`)).b.refundsDue === 1);
  check('marcar como devuelto, una vez', (await act(om2, 'refunded', {}, v.id)).s === 200 && row(om2).pay_status === 'refunded' && (await act(om2, 'refunded', {}, v.id)).s === 409 && (await act(om, 'refunded', {}, v.id)).s === 409);

  // ── Panel y cuentas cerradas ──
  const m = (await adm('GET', '/money')).b, eur = m.income.find(x => x.currency === 'EUR');
  check('lo que gana OldFace cuadra', eur.total === eur.commission + eur.fees + eur.plans - eur.riders - eur.refunds && eur.refunds === 100 && eur.plans === top.price_eur * 3, eur);
  const sumAll = db.prepare("SELECT currency, sum(amount) n FROM ledger WHERE kind NOT IN ('adjust', 'withdrawal', 'withdrawal_back', 'deposit', 'plan', 'refund') GROUP BY currency").all().find(x => x.currency === 'EUR').n;
  const held = one("SELECT sum(total) n FROM orders WHERE status = 'delivered' AND payment = 'card'").n;
  check('cuadre: lo cobrado con tarjeta = lo que se debe + lo que gana OldFace', held === sumAll + eur.commission + eur.fees - eur.riders, { held, sumAll, eur });
  check('saldos en el panel', (await adm('GET', '/money/accounts?type=rider')).b.accounts[0].balance === bal('rider', rid) && (await adm('GET', `/money/accounts/restaurant/${a.id}`)).b.account.entries.length > 5 && (await adm('GET', '/money/accounts?type=otro')).s === 400);
  check('no se puede borrar un negocio con saldo → 409', (await adm('DELETE', `/restaurants/${v.id}`)).s === 409);
  const c9 = await send(a, 'card');
  const fg = await call('POST', '/internal/forget-user', { userId: 'cli' }, null, { 'x-internal-secret': SECRET });
  check('cuenta eliminada: se sueltan sus pagos a medias y no quedan datos', fg.s === 200 && await until(() => !one('SELECT 1 FROM checkouts')) && intents.get(c9.b.checkout.clientSecret.replace('_secret', '')).status === 'canceled' && !one("SELECT 1 FROM orders WHERE user_id = 'cli'"), fg);
  await rider('PUT', '/wallet/account', { holder: 'Rafa', iban: IBAN });
  await call('POST', '/internal/forget-user', { userId: 'r1' }, null, { 'x-internal-secret': SECRET });
  check('rider eliminado: fuera sus datos del banco; las cuentas se conservan', !one("SELECT 1 FROM payout_accounts WHERE owner_type = 'rider'") && !one('SELECT 1 FROM riders') && bal('rider', rid) !== 0);
  await rider('POST', '', { name: 'Nuevo', phone: '600222333', country: 'ES', city: 'X', vehicle: 'bike' });
  check('un rider nuevo no hereda el saldo de otro', one('SELECT id FROM riders').id !== rid && (await rider('GET', '/wallet')).b.wallet.balance === 0);
  check('sin errores en el servidor y sin datos de pago en los registros', !/Error|ES91|0414|pi_/.test(log.replace(/ExperimentalWarning[^\n]*/g, '').replace(/Stripe responde 500/g, '')), log.slice(-800));
  db.close();
} catch (e) { fail++; console.log('FALLO  ', e.stack, log.slice(-1500)); }
srv.kill(); api.close(); gateway.close();
await sleep(200);
try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* Windows tarda en soltarla */ }
console.log(`\n${ok} OK · ${fail} fallos`);
process.exit(fail ? 1 : 0);
