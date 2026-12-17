// Comida a domicilio, fase 3: gestión de pedidos (restaurante y administrador), tiempo real, avisos, plazos y fotos de los platos.
// Arranca el servidor con una base temporal (nunca la real) y una API de OldFace falsa que apunta los avisos.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { io } from 'socket.io-client';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-orders-'));
const SECRET = 'test-secret', PORT = 3993, ORIGIN = `http://127.0.0.1:${PORT}`, BASE = `${ORIGIN}/delivery/api`, DB = path.join(DIR, 'delivery.db');
const pushes = [];
const api = http.createServer((q, r) => { let s = ''; q.on('data', d => s += d); q.on('end', () => { pushes.push(JSON.parse(s)); r.end('{}'); }); });
await new Promise(r => api.listen(0, '127.0.0.1', r));
const srv = spawn(process.execPath, ['server.js'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ENV_FILE: path.join(DIR, 'no.env'), DELIVERY_DB: DB, DELIVERY_PORT: PORT, RTC_SECRET: SECRET,
  ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw', OLDFACE_API_URL: `http://127.0.0.1:${api.address().port}`, DELIVERY_TICK_MS: '200' } });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`); };
const token = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`; };
async function call(method, p, body, tok, headers = {}) {
  const bin = Buffer.isBuffer(body);
  const r = await fetch(BASE + p, { method, body: bin ? body : body && JSON.stringify(body), headers: { 'Content-Type': bin ? 'image/jpeg' : 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
}
const [OWN, OTRO, CLI] = ['owner', 'otro', 'cli'].map(token);
const own = (m, p, b) => call(m, `/business${p}`, b, OWN), cli = (m, p, b) => call(m, `/shop${p}`, b, CLI);
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { if (fn()) return true; await sleep(50); } return false; };
const jpg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, n)]);
const sockets = [];
/** Se conecta al tiempo real y apunta lo que llega */
const listen = (auth) => new Promise(resolve => {
  const s = io(ORIGIN, { path: '/delivery/socket.io', auth, transports: ['websocket'], reconnection: false }), got = []; sockets.push(s);
  s.on('order', e => got.push({ t: 'order', ...e })); s.on('restaurant', e => got.push({ t: 'restaurant', ...e }));
  s.on('connect', () => resolve({ s, got })); s.on('connect_error', () => resolve(null));
});

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/../health`)).ok) break; } catch { /* arrancando */ } await sleep(150); }
  const db = new DatabaseSync(DB); db.exec('PRAGMA busy_timeout = 5000');
  const sql = (q, ...p) => db.prepare(q).run(...p), row = (id) => db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
  async function shop(x = {}) {
    const id = (await own('POST', '', { name: 'Casa Ana', kind: 'fast_food', country: 'ES', timezone: 'UTC' })).b.restaurant.id;
    await own('PUT', `/${id}`, { lat: 38.541, lng: -3.301, address: 'Calle Mayor 1', city: 'X', radiusKm: 5, phone: '926111222', legalName: 'Ana', taxId: 'B1', pickup: true, categories: [1], ...x });
    await own('PUT', `/${id}/hours`, { hours: Array.from({ length: 7 }, (_, day) => ({ day, open: '00:00', close: '23:59' })) });
    const sid = (await own('POST', `/${id}/sections`, { name: 'Platos' })).b.sectionId;
    const pid = (await own('POST', `/${id}/products`, { sectionId: sid, name: 'Guiso', price: 1000 })).b.productId;
    sql("UPDATE restaurants SET status = 'approved', approved_at = 1 WHERE id = ?", id);
    return { id, sid, pid };
  }
  const a = await shop({ deliveryMode: 'both' }), b = await shop({ deliveryMode: 'own', ownFee: 300 });
  const addressId = (await cli('POST', '/addresses', { lat: 38.54, lng: -3.3, address: 'Calle Real 5' })).b.addressId;
  async function order(x = a, type = 'delivery') {
    const c = { restaurantId: x.id, type, addressId, items: [{ productId: x.pid, qty: 2 }] }, q = (await cli('POST', '/quote', c)).b.quote;
    const r = await cli('POST', '/orders', { ...c, key: crypto.randomUUID(), name: 'Cliente', phone: '600111222', payment: 'cash', totalLocal: q.totalLocal });
    if (r.s !== 201) throw new Error(JSON.stringify(r.b));
    return r.b.order.id;
  }
  const act = (id, action, x = {}, rid = a.id) => own('PUT', `/${rid}/orders/${id}`, { action, ...x });
  const seen = async (id) => (await cli('GET', `/orders/${id}`)).b.order;

  // ── Tiempo real ──
  check('tiempo real sin sesión o con token malo → no entra', !(await listen({})) && !(await listen({ token: 'x.1.y' })) && !(await listen({ adminToken: '99999999999999.x' })));
  const lo = await listen({ token: OWN }), lc = await listen({ token: CLI }), lx = await listen({ token: OTRO });
  check('los tokens de la app no abren el tiempo real del panel', !(await listen({ adminToken: OWN })));

  // ── Aceptar ──
  const o1 = await order();
  check('pedido nuevo: se entera el dueño al momento y con aviso urgente', await until(() => lo.got.some(e => e.id === o1 && e.status === 'placed')) && await until(() => pushes.some(p => p.userId === 'owner' && p.urgent === true && p.data.restaurantId === String(a.id))), pushes);
  check('el aviso en vivo no lleva datos personales', JSON.stringify(Object.keys(lo.got[0]).sort()) === '["id","restaurantId","status","t"]');
  const bd = (await own('GET', `/${a.id}/orders`)).b;
  check('tablero: pedido con cliente, dirección y su parte', bd.orders.length === 1 && bd.orders[0].customer === 'Cliente' && bd.orders[0].address === 'Calle Real 5' && bd.orders[0].commissionAmount === 500 && bd.orders[0].net === 1500, bd);
  for (const [n, r] of Object.entries({ 'ver los pedidos': call('GET', `/business/${a.id}/orders`, null, OTRO), 'ver el historial': call('GET', `/business/${a.id}/orders/history`, null, OTRO), aceptar: call('PUT', `/business/${a.id}/orders/${o1}`, { action: 'accept', minutes: 20 }, OTRO),
    'aceptar siendo el cliente': call('PUT', `/business/${a.id}/orders/${o1}`, { action: 'accept', minutes: 20 }, CLI) })) check(`otro usuario: ${n} → 404`, (await r).s === 404);
  check('pedido de otro de mis negocios → 404', (await act(o1, 'accept', { minutes: 20 }, b.id)).s === 404);
  check('sin sesión → 401', (await call('GET', `/business/${a.id}/orders`)).s === 401 && (await call('PUT', `/business/${a.id}/orders/${o1}`, { action: 'accept', minutes: 20 })).s === 401);
  check('minutos malos, repartidor malo o acción inventada → 400', (await act(o1, 'accept')).s === 400 && (await act(o1, 'accept', { minutes: 500 })).s === 400 && (await act(o1, 'accept', { minutes: 20, courier: 'dron' })).s === 400 && (await act(o1, 'regalar')).s === 400);
  for (const x of ['ready', 'out', 'delivered']) check(`saltarse la aceptación (${x}) → 409`, (await act(o1, x)).s === 409);
  check('retrasar antes de aceptar → 409', (await act(o1, 'delay', { minutes: 10 })).s === 409);
  const both = await Promise.all([act(o1, 'accept', { minutes: 20 }), act(o1, 'accept', { minutes: 30 })]);
  check('aceptar dos veces a la vez: solo vale una', both.map(r => r.s).sort().join() === '200,409');
  let c = await seen(o1);
  check('el cliente lo ve en preparación y con hora de llegada', c.status === 'preparing' && c.etaAt > c.readyAt && c.readyAt > Date.now() + 15 * 60000, c);
  check('el cliente no ve comisión ni lo que gana el restaurante', !/commission|net"|courier|actor/.test(JSON.stringify(c)));
  check('el cliente se entera al momento y con aviso', lc.got.some(e => e.id === o1 && e.status === 'preparing') && await until(() => pushes.some(p => p.userId === 'cli' && p.data.orderId === String(o1) && /aceptado/.test(p.body))));
  check('quien no tiene nada que ver no recibe nada', lx.got.length === 0);
  check('ya aceptado: el cliente no puede cancelarlo', (await cli('POST', `/orders/${o1}/cancel`)).s === 409);
  const eta = c.etaAt;
  await act(o1, 'delay', { minutes: 10 });
  check('retraso de 10 min: cambia la hora que ve el cliente', (await seen(o1)).etaAt === eta + 600000);

  // ── Reparto y entrega ──
  check('entregar sin haber salido → 409', (await act(o1, 'delivered')).s === 409);
  check('listo y sale a repartir con su gente', (await act(o1, 'ready')).b.order.status === 'ready' && (await act(o1, 'out')).b.order.courier === 'own');
  check('en camino ya no se puede rechazar → 409', (await act(o1, 'reject', { reason: 'x' })).s === 409);
  const d1 = (await act(o1, 'delivered')).b.order;
  check('entregado: al repartir él, el envío es suyo', d1.status === 'delivered' && d1.net === 1500 + row(o1).fee, d1);
  const bd2 = (await own('GET', `/${a.id}/orders?from=${Date.now() - 3600000}`)).b;
  check('resumen de hoy', bd2.orders.length === 0 && bd2.today.orders === 1 && bd2.today.sales === 2000 && bd2.today.net === d1.net, bd2);
  check('historial con los datos del cliente el primer día', (await own('GET', `/${a.id}/orders/history`)).b.orders[0].phone === '600111222');
  sql('UPDATE orders SET updated_at = ? WHERE id = ?', Date.now() - 25 * 3600000, o1);
  const old = (await own('GET', `/${a.id}/orders/history`)).b.orders[0];
  check('pasado un día, sin nombre, teléfono, dirección ni ubicación', old.customer === null && old.phone === null && old.address === null && old.lat === null && old.total > 0);
  const o2 = await order(b, 'pickup');
  await act(o2, 'accept', { minutes: 5 }, b.id);
  check('recoger en el local: no sale a repartir', (await act(o2, 'out', {}, b.id)).s === 409 && row(o2).courier === null);
  await act(o2, 'ready', {}, b.id);
  check('recogido', (await act(o2, 'delivered', {}, b.id)).b.order.status === 'delivered');
  const o3 = await order(b);
  check('restaurante con repartidores propios', (await act(o3, 'accept', { minutes: 5, courier: 'oldface' }, b.id)).b.order.courier === 'own');

  // ── Rechazar, suspendido ──
  check('rechazar sin motivo → 400', (await act(o3, 'reject', {}, b.id)).s === 400);
  await act(o3, 'reject', { reason: 'Falta algún producto' }, b.id);
  check('rechazado: el cliente ve el motivo', (await seen(o3)).cancelReason === 'Falta algún producto');
  const o4 = await order(b);
  sql("UPDATE restaurants SET status = 'suspended' WHERE id = ?", b.id);
  check('suspendido: termina sus pedidos pero no toca nada más', (await act(o4, 'accept', { minutes: 5 }, b.id)).s === 200 && (await own('PUT', `/${b.id}`, { accepting: false })).s === 403 && (await own('POST', `/${b.id}/sections`, { name: 'orders' })).s === 403);
  sql("UPDATE restaurants SET status = 'approved' WHERE id = ?", b.id);

  // ── Sin respuesta ──
  const o5 = await order();
  await until(() => pushes.some(p => /Nuevo/.test(p.body) && p.body.includes(row(o5).code)));
  pushes.length = 0;
  sql('UPDATE orders SET created_at = ? WHERE id = ?', Date.now() - 4 * 60000, o5);
  check('a los 3 minutos se lo recuerda al restaurante', await until(() => pushes.some(p => p.userId === 'owner' && p.urgent && /esperando/.test(p.body))));
  await sleep(700);
  check('una sola vez, y sigue esperando', pushes.length === 1 && row(o5).status === 'placed', pushes);
  sql('UPDATE orders SET created_at = ? WHERE id = ?', Date.now() - 11 * 60000, o5);
  check('a los 10 minutos se cancela solo y avisa a los dos', await until(() => row(o5).status === 'rejected') && await until(() => pushes.some(p => p.userId === 'cli') && pushes.filter(p => p.userId === 'owner').length === 2));
  check('aceptarlo después → 409', (await act(o5, 'accept', { minutes: 5 })).s === 409);

  // ── Administrador ──
  const adm = (await call('POST', '/admin/login', { email: 'a@x.com', password: 'pw' })).b.token, ad = (m, p, x) => call(m, `/admin${p}`, x, adm);
  for (const [m, p] of [['GET', '/dashboard'], ['GET', '/orders'], ['GET', `/orders/${o1}`], ['PUT', `/orders/${o1}`], ['GET', '/customers'], ['PUT', '/customers/cli'], ['GET', '/audit'], ['PUT', `/restaurants/${a.id}/data`], ['PUT', `/restaurants/${a.id}/hours`], ['POST', `/restaurants/${a.id}/photos`], ['PUT', `/restaurants/${a.id}/products/${a.pid}`], ['DELETE', `/restaurants/${a.id}/products/${a.pid}`]])
    check(`${m} /admin${p.replace(/\d+/g, 'N')} con sesión de usuario → 401`, (await call(m, `/admin${p}`, m === 'GET' ? null : { blocked: true, reason: 'x' }, OWN)).s === 401);
  check('sesión del panel desde el /admin de OldFace: solo con el secreto interno', (await call('POST', '/internal/panel-token', {})).s === 403 && (await call('POST', '/internal/panel-token', {}, adm)).s === 403);
  const sso = (await call('POST', '/internal/panel-token', {}, null, { 'x-internal-secret': SECRET })).b.token;
  check('…y esa sesión abre el panel', (await call('GET', '/admin/dashboard', null, sso)).s === 200);
  const la = await listen({ adminToken: sso });
  const o6 = await order();
  check('el panel recibe los pedidos en vivo', await until(() => la.got.some(e => e.id === o6 && e.status === 'placed')));
  sql('UPDATE orders SET created_at = ? WHERE id = ?', Date.now() - 5 * 60000, o6);
  const ds = (await ad('GET', `/dashboard?from=${Date.now() - 3600000}`)).b;
  check('resumen: en marcha, con problemas y dinero sin los cancelados', ds.open.placed === 1 && ds.open.preparing === 1 && ds.problems.length === 1 && ds.problems[0].id === o6 && ds.today.orders === 6 && ds.today.lost === 2 && ds.today.money[0].dishes === 8000 && ds.today.money[0].commission === 2000 && ds.days.length === 7, ds);
  check('lista en marcha, por estado y por cliente', (await ad('GET', '/orders')).b.orders.length === 2 && (await ad('GET', '/orders?status=rejected')).b.orders.length === 2 && (await ad('GET', '/orders?status=all&user=cli')).b.orders.length === 6 && (await ad('GET', '/orders?status=all&q=600111')).b.orders.length === 6 && (await ad('GET', '/orders?status=all&q=%25')).b.orders.length === 0);
  const fo = (await ad('GET', `/orders/${o1}`)).b.order;
  check('detalle con quién hizo cada cosa, y con los datos del cliente aunque sea antiguo', fo.events.map(e => e.actor).join() === 'customer,restaurant,restaurant,restaurant,restaurant' && fo.phone === '600111222', fo.events);
  check('cancelar sin motivo → 400', (await ad('PUT', `/orders/${o6}`, { action: 'reject' })).s === 400);
  pushes.length = 0;
  await ad('PUT', `/orders/${o6}`, { action: 'accept', minutes: 15 }); await ad('PUT', `/orders/${o6}`, { action: 'out' });
  check('el administrador puede llevar un pedido', row(o6).status === 'picked_up' && row(o6).courier === 'oldface');
  check('…y cancelarlo incluso en camino', (await ad('PUT', `/orders/${o6}`, { action: 'reject', reason: 'Accidente' })).b.order.status === 'rejected' && await until(() => pushes.some(p => p.userId === 'cli' && /Accidente/.test(p.body)) && pushes.some(p => p.userId === 'owner')));
  check('un pedido terminado ya no cambia → 409', (await ad('PUT', `/orders/${o1}`, { action: 'reject', reason: 'x' })).s === 409);

  const cu = (await ad('GET', '/customers?q=cliente')).b.customers;
  check('clientes con su resumen', cu.length === 1 && cu[0].id === 'cli' && cu[0].orders === 6 && cu[0].delivered === 2 && !cu[0].blocked, cu);
  check('bloquear: pide motivo, y solo a clientes que existen', (await ad('PUT', '/customers/cli', { blocked: true })).s === 400 && (await ad('PUT', '/customers/nadie', { blocked: true, reason: 'x' })).s === 404);
  await ad('PUT', '/customers/cli', { blocked: true, reason: 'No paga' });
  const tryOrder = () => cli('POST', '/orders', { restaurantId: a.id, type: 'pickup', items: [{ productId: a.pid, qty: 1 }], key: crypto.randomUUID(), name: 'C', phone: '600111222', payment: 'cash', totalLocal: 1000 });
  check('cliente bloqueado no puede pedir → 403, y no ve el motivo', (await tryOrder()).s === 403 && !/No paga/.test(JSON.stringify((await tryOrder()).b)));
  await ad('PUT', '/customers/cli', { blocked: false });
  const o7 = (await tryOrder()).b.order?.id;
  check('desbloqueado, vuelve a pedir', !!o7);

  // ── Negocios desde el panel ──
  lo.got.length = 0; lx.s.emit('watch', a.id); await sleep(150);
  const ed = await ad('PUT', `/restaurants/${a.id}/data`, { name: 'Casa Ana 2', accepting: false, address: 'Calle Nueva 2', prepMin: 30 });
  check('el administrador cambia datos sin devolverlo a revisión', ed.b.restaurant.name === 'Casa Ana 2' && ed.b.restaurant.status === 'approved' && ed.b.restaurant.address === 'Calle Nueva 2' && !ed.b.restaurant.accepting);
  check('se enteran el dueño y quien mira la carta', await until(() => lo.got.some(e => e.t === 'restaurant' && e.id === a.id) && lx.got.some(e => e.t === 'restaurant')));
  check('datos malos → 400', (await ad('PUT', `/restaurants/${a.id}/data`, { prepMin: 1 })).s === 400 && (await ad('PUT', `/restaurants/${a.id}/hours`, { hours: [{ day: 9 }] })).s === 400);
  check('horario desde el panel', (await ad('PUT', `/restaurants/${a.id}/hours`, { hours: [{ day: 0, open: '10:00', close: '12:00' }] })).b.restaurant.hours.length === 1);
  check('minutos para aceptar, editables', (await ad('PUT', '/app', { acceptMinutes: 5 })).b.app.acceptMinutes === 5 && (await ad('PUT', '/app', { acceptMinutes: 1 })).s === 400 && (await ad('GET', '/config')).b.app.maintenance === false);

  // ── Varias fotos por plato o menú ──
  const files = () => fs.readdirSync(path.join(DIR, 'uploads', 'public')).length;
  const up = async (n) => (await own('POST', `/${a.id}/photos`, jpg(n))).b.url, u = [await up(1), await up(2), await up(3)];
  const dish = (photos, x = {}) => ({ sectionId: a.sid, name: 'Guiso', price: 1000, photos, ...x }), save = (p, x) => own('PUT', `/${a.id}/products/${a.pid}`, dish(p, x));
  let p = (await save(u)).b.restaurant.menu[0].products[0];
  check('plato con varias fotos: la primera es la principal', p.photos.join() === u.join() && p.photo === u[0]);
  p = (await save([u[2], u[0]])).b.restaurant.menu[0].products[0];
  check('cambiar el orden y quitar una: su archivo se borra', p.photo === u[2] && p.photos.length === 2 && files() === 2);
  check('más de 5 fotos, foto ajena al servidor o dato malo → 400', (await save([1, 2, 3, 4, 5, 6])).s === 400 && (await save(['https://malo.com/x.jpg'])).s === 400 && (await save('x')).s === 400);
  check('guardar sin decir nada de fotos las conserva', (await save(undefined)).b.restaurant.menu[0].products[0].photos.length === 2);
  const mp = [await up(4), await up(5)];
  const mn = await own('POST', `/${a.id}/products`, { ...dish(mp, { kind: 'menu', name: 'Menú', price: 1200, groups: [{ name: 'Primero', min: 1, max: 1, options: [{ name: 'Sopa' }] }] }) });
  check('los menús también llevan fotos', mn.b.restaurant.menu[0].products[1].photos.length === 2);
  const vw = (await cli('POST', `/restaurants/${a.id}`, {})).b.restaurant.menu[0].products;
  check('el cliente las ve todas', vw[0].photos.length === 2 && vw[1].photos.length === 2);
  const ap = (await ad('POST', `/restaurants/${a.id}/photos`, jpg(6))).b.url;
  await ad('PUT', `/restaurants/${a.id}/products/${a.pid}`, dish([ap], { price: 1100 }));
  check('el administrador cambia foto y precio de un plato', files() === 3 && db.prepare('SELECT price FROM products WHERE id = ?').get(a.pid).price === 1100);
  await ad('DELETE', `/restaurants/${a.id}/products/${mn.b.productId}`);
  check('…y borra un plato con sus fotos', files() === 1);
  check('queda registrado qué hizo el administrador', ['order.reject', 'customer.block', 'restaurant.data', 'product.edit', 'product.delete'].every(x => db.prepare('SELECT 1 FROM audit_log WHERE action = ?').get(x)) && (await ad('GET', '/audit')).b.log.length > 5);

  // ── Cuenta eliminada con un pedido en marcha ──
  await act(o7, 'accept', { minutes: 5 }); pushes.length = 0;
  await call('POST', '/internal/forget-user', { userId: 'cli' }, null, { 'x-internal-secret': SECRET });
  check('cliente eliminado con un pedido en la cocina: se cancela y se avisa al restaurante', row(o7).status === 'cancelled' && !row(o7).customer_phone && await until(() => pushes.some(q => q.userId === 'owner' && q.urgent)));
  db.close();
} catch (e) {
  fail++; console.log('FALLO  excepción', e.stack);
} finally {
  sockets.forEach(s => s.close()); srv.kill(); api.close();
  if (fail) console.log(log.slice(-3000));
  console.log(`\n${ok} OK · ${fail} fallos`);
  await sleep(400);
  try { fs.rmSync(DIR, { recursive: true, force: true }); } catch { /* Windows: la base sigue abierta */ }
  process.exit(fail ? 1 : 0);
}
