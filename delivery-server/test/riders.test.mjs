// Comida a domicilio, fase 4: riders (alta y documentos, conexión, ofertas, recogida, entrega con código, equipo del restaurante y panel).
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
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-riders-'));
const SECRET = 'test-secret', PORT = 3994, ORIGIN = `http://127.0.0.1:${PORT}`, BASE = `${ORIGIN}/delivery/api`, DB = path.join(DIR, 'delivery.db');
const pushes = [];
const api = http.createServer((q, r) => { let s = ''; q.on('data', d => s += d); q.on('end', () => { pushes.push(JSON.parse(s)); r.end('{}'); }); });
await new Promise(r => api.listen(0, '127.0.0.1', r));
const srv = spawn(process.execPath, ['server.js'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ENV_FILE: path.join(DIR, 'no.env'), DELIVERY_DB: DB, DELIVERY_PORT: PORT, RTC_SECRET: SECRET,
  ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw', OLDFACE_API_URL: `http://127.0.0.1:${api.address().port}`, DELIVERY_TICK_MS: '150' } });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)?.slice(0, 900)}`); };
const token = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`; };
async function call(method, p, body, tok, headers = {}) {
  const bin = Buffer.isBuffer(body);
  const r = await fetch(BASE + p, { method, body: bin ? body : body && JSON.stringify(body), headers: { 'Content-Type': bin ? 'image/jpeg' : 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
}
const [OWN, OTRO, CLI] = ['owner', 'otro', 'cli'].map(token);
const own = (m, p, b) => call(m, `/business${p}`, b, OWN), cli = (m, p, b) => call(m, `/shop${p}`, b, CLI);
const as = (uid) => (m, p = '', b) => call(m, `/rider${p}`, b, token(uid));
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 3000) => { for (let i = 0; i < ms / 50; i++) { const v = await fn(); if (v) return v; await sleep(50); } return false; };
const jpg = (n) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, n)]);
const sockets = [];
const listen = (auth) => new Promise(resolve => {
  const s = io(ORIGIN, { path: '/delivery/socket.io', auth, transports: ['websocket'], reconnection: false }), got = []; sockets.push(s);
  for (const t of ['order', 'restaurant', 'rider', 'offer', 'position']) s.on(t, e => got.push({ t, ...e }));
  s.on('connect', () => resolve({ s, got })); s.on('connect_error', () => resolve(null));
});

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/../health`)).ok) break; } catch { /* arrancando */ } await sleep(150); }
  const db = new DatabaseSync(DB); db.exec('PRAGMA busy_timeout = 5000');
  const sql = (q, ...p) => db.prepare(q).run(...p), one = (q, ...p) => db.prepare(q).get(...p), row = (id) => one('SELECT * FROM orders WHERE id = ?', id), rid = (uid) => one('SELECT id FROM riders WHERE user_id = ?', uid).id;
  const panel = (await call('POST', '/admin/login', { email: 'a@x.com', password: 'pw' })).b.token, adm = (m, p, b) => call(m, `/admin${p}`, b, panel);
  check('panel: entra', !!panel);
  async function shop(x = {}) {
    const id = (await own('POST', '', { name: 'Casa Ana', kind: 'fast_food', country: 'ES', timezone: 'UTC' })).b.restaurant.id;
    await own('PUT', `/${id}`, { lat: 38.541, lng: -3.301, address: 'Calle Mayor 1', city: 'X', radiusKm: 5, phone: '926111222', legalName: 'Ana', taxId: 'B1', pickup: true, categories: [1], ...x });
    await own('PUT', `/${id}/hours`, { hours: Array.from({ length: 7 }, (_, day) => ({ day, open: '00:00', close: '23:59' })) });
    const sid = (await own('POST', `/${id}/sections`, { name: 'Platos' })).b.sectionId;
    const pid = (await own('POST', `/${id}/products`, { sectionId: sid, name: 'Guiso', price: 1000 })).b.productId;
    sql("UPDATE restaurants SET status = 'approved', approved_at = 1 WHERE id = ?", id);
    return { id, pid };
  }
  const a = await shop({ deliveryMode: 'both' }), b = await shop({ deliveryMode: 'own', ownFee: 300 });
  const addressId = (await cli('POST', '/addresses', { lat: 38.56, lng: -3.3, address: 'Calle Real 5' })).b.addressId;
  async function order(x = a) {
    sql('DELETE FROM orders WHERE user_id IS NULL');
    const c = { restaurantId: x.id, type: 'delivery', addressId, items: [{ productId: x.pid, qty: 2 }] }, q = (await cli('POST', '/quote', c)).b.quote;
    const r = await cli('POST', '/orders', { ...c, key: crypto.randomUUID(), name: 'Cliente', phone: '600111222', payment: 'cash', totalLocal: q.totalLocal });
    if (r.s !== 201) throw new Error(JSON.stringify(r.b));
    return r.b.order.id;
  }
  const shopAct = (id, action, x = {}, r = a.id) => own('PUT', `/${r}/orders/${id}`, { action, ...x });
  const seen = async (id) => (await cli('GET', `/orders/${id}`)).b.order;

  // ── Alta ──
  const r1 = as('r1'), r2 = as('r2'), r3 = as('r3');
  const card = { name: 'Rafa Gil', phone: '+34 600 222 333', country: 'ES', city: 'Valdepeñas', vehicle: 'motorbike', plate: '1234abc' };
  check('sin sesión → 401', (await call('GET', '/rider')).s === 401 && (await call('POST', '/rider', card)).s === 401 && (await call('POST', '/rider/location', { lat: 1, lng: 1 })).s === 401);
  const b0 = (await r1('GET')).b;
  check('todavía no es rider: opciones para el registro', b0.rider === null && b0.options.countries.some(c => c.code === 'ES') && b0.options.documentTypes.length >= 4, b0);
  check('sin ficha no puede hacer nada → 404', (await r1('PUT', '/online', { online: true, lat: 38.5, lng: -3.3 })).s === 404 && (await r1('POST', '/submit')).s === 404);
  for (const [n, x] of Object.entries({ 'sin nombre': { name: '' }, 'teléfono malo': { phone: 'hola' }, 'país sin servicio': { country: 'ZZ' }, 'sin municipio': { city: '' }, 'vehículo inventado': { vehicle: 'avión' }, 'moto sin matrícula': { plate: '' } }))
    check(`alta ${n} → 400`, (await r1('POST', '', { ...card, ...x })).s === 400);
  const n1 = await r1('POST', '', card);
  check('alta: borrador, con matrícula en mayúsculas', n1.s === 201 && n1.b.rider.status === 'draft' && n1.b.rider.plate === '1234ABC', n1);
  check('no se puede dar de alta dos veces → 409', (await r1('POST', '', card)).s === 409);
  check('no puede aprobarse a sí mismo', (await r1('PUT', '', { ...card, status: 'approved', online: 1 })).b.rider.status === 'draft');
  const types = n1.b.rider.documentTypes;
  check('con moto se piden todos los documentos', ['identity', 'insurance', 'vehicle_papers', 'photo', 'vehicle_photo'].every(k => types.some(t => t.key === k)), types);
  check('enviar sin documentos → 400', (await r1('POST', '/submit')).s === 400);
  check('documento que no existe, que no es una foto o de restaurante → 400/415', (await r1('POST', '/documents?type=nada', jpg(1))).s === 400 && (await r1('POST', '/documents?type=identity&expires=2099-01-01', Buffer.from('hola, no soy una foto, soy texto'))).s === 415);
  const upload = async (rr, list) => { for (const t of list) { const r = await rr('POST', `/documents?type=${t.key}&expires=2099-01-01`, jpg(2)); if (r.s !== 200) throw new Error(`${t.key} ${JSON.stringify(r)}`); } };
  await upload(r1, types);
  const me = (await r1('GET')).b.rider, doc = me.documents[0].id;
  check('documentos completos', me.checklist.documents && me.checklist.details && !JSON.stringify(me).includes('.jpg'), me);
  const fetchDoc = async (p, tok) => (await fetch(BASE + p, { headers: tok ? { Authorization: `Bearer ${tok}` } : {} })).status;
  await r2('POST', '', { ...card, name: 'Bea Sanz', vehicle: 'bike', plate: 'X' });
  check('mi documento: lo veo yo; otro rider, un desconocido o sin sesión, no', await fetchDoc(`/rider/documents/${doc}`, token('r1')) === 200 && await fetchDoc(`/rider/documents/${doc}`, token('r2')) === 404 && await fetchDoc(`/rider/documents/${doc}`, OTRO) === 404 && await fetchDoc(`/rider/documents/${doc}`) === 401);
  check('ver documentos de riders en el panel: solo con sesión del panel', await fetchDoc(`/admin/rider-documents/${doc}`, token('r1')) === 401 && await fetchDoc(`/admin/rider-documents/${doc}`, panel) === 200);
  check('lista de riders del panel: solo con sesión del panel', (await call('GET', '/admin/riders', null, token('r1'))).s === 401);
  const t2 = (await r2('GET')).b.rider;
  check('en bici: sin matrícula, seguro ni papeles', t2.plate === null && !t2.documentTypes.some(t => ['insurance', 'vehicle_papers'].includes(t.key)), t2.documentTypes);
  check('enviado a revisión', (await r1('POST', '/submit')).b.rider.status === 'pending' && (await r1('POST', '/submit')).s === 409);
  check('en revisión no se puede conectar → 403', (await r1('PUT', '/online', { online: true, lat: 38.5, lng: -3.3 })).s === 403);

  // ── Revisión ──
  const id1 = rid('r1'), id2 = rid('r2');
  check('aprobar sin revisar los documentos → 409', (await adm('PUT', `/riders/${id1}`, { status: 'approved' })).s === 409);
  check('rechazar sin motivo → 400', (await adm('PUT', `/riders/${id1}`, { status: 'rejected' })).s === 400 && (await adm('PUT', `/rider-documents/${doc}`, { status: 'rejected' })).s === 400);
  check('rechazar un documento: aviso a la app de riders', (await adm('PUT', `/rider-documents/${doc}`, { status: 'rejected', note: 'No se lee' })).s === 200 && await until(() => pushes.some(p => p.userId === 'r1' && p.app === 'riders')));
  await upload(r1, [types.find(t => t.id === me.documents[0].type_id) || types.find(t => t.key === me.documents[0].key) || types[0]]);
  const approve = async (uid) => { const d = (await adm('GET', `/riders/${rid(uid)}`)).b.rider; for (const x of d.documents) await adm('PUT', `/rider-documents/${x.id}`, { status: 'approved' }); return adm('PUT', `/riders/${d.id}`, { status: 'approved' }); };
  const ap = await approve('r1');
  check('aprobado', ap.b.rider?.status === 'approved', ap);
  await upload(r2, t2.documentTypes); await r2('POST', '/submit'); await approve('r2');
  await r3('POST', '', { ...card, name: 'Cris Pol', vehicle: 'foot', plate: '' });
  const t3 = (await r3('GET')).b.rider; await upload(r3, t3.documentTypes); await r3('POST', '/submit'); await approve('r3');
  check('lista del panel', (await adm('GET', '/riders?status=approved')).b.riders.length === 3 && (await adm('GET', '/riders?q=rafa')).b.riders.length === 1);

  // ── Conexión y posición ──
  check('desconectado: no se guarda por dónde va', (await r1('POST', '/location', { lat: 38.5, lng: -3.3 })).b.ok === false && one('SELECT lat FROM riders WHERE id = ?', id1).lat === null);
  check('conectarse sin ubicación o con una imposible → 400', (await r1('PUT', '/online', { online: true })).s === 400 && (await r1('PUT', '/online', { online: true, lat: 200, lng: 0 })).s === 400);
  await r1('PUT', '/online', { online: true, lat: 38.542, lng: -3.301 });
  await r2('PUT', '/online', { online: true, lat: 38.55, lng: -3.301 });
  check('conectados', (await adm('GET', '/riders?status=online')).b.riders.length === 2);
  const [l1, l2, lc, lo, lx] = await Promise.all(['r1', 'r2', 'cli', 'owner', 'otro'].map(u => listen({ token: token(u) })));

  // ── Oferta ──
  const o1 = await order();
  await shopAct(o1, 'accept', { minutes: 60, courier: 'oldface' });
  await sleep(500);
  check('a la cocina le queda una hora: todavía no se busca rider', !(await r1('GET')).b.offer && !(await r2('GET')).b.offer);
  sql('UPDATE orders SET ready_at = ? WHERE id = ?', Date.now() + 5 * 60000, o1);
  const f1 = (await until(async () => { const x = (await r1('GET')).b; return x.offer && x; }))?.offer;
  check('se ofrece al más cercano, con lo que gana', f1?.orderId === o1 && f1.pay >= 200 && f1.leftMs > 30000 && f1.cash === row(o1).total_local, f1);
  check('solo a uno a la vez', !(await r2('GET')).b.offer);
  check('la oferta no enseña nada del cliente', !/Cliente|600111222|Calle Real|delivery_?code/i.test(JSON.stringify(f1)));
  check('aviso urgente en la app de riders y en vivo', await until(() => pushes.some(p => p.userId === 'r1' && p.urgent && p.app === 'riders' && p.data.offerId === String(o1))) && l1.got.some(e => e.t === 'offer' && e.orderId === o1) && !l2.got.some(e => e.t === 'offer'));
  check('otro rider no puede aceptar una oferta que no es suya → 409', (await r2('POST', `/offers/${o1}/accept`)).s === 409);
  await r1('POST', `/offers/${o1}/reject`);
  check('rechazada: pasa al siguiente', !!(await until(async () => (await r2('GET')).b.offer?.orderId === o1)) && !(await r1('GET')).b.offer);
  check('rechazada: ya no la puede aceptar', (await r1('POST', `/offers/${o1}/accept`)).s === 409);
  sql('UPDATE order_offers SET expires_at = 1 WHERE order_id = ? AND rider_id = ?', o1, id2);
  check('caducada → 409', (await r2('POST', `/offers/${o1}/accept`)).s === 409);
  check('al caducar, se le vuelve a ofrecer una vez si no hay nadie más', !!(await until(async () => (await r2('GET')).b.offer?.orderId === o1)));
  const two = await Promise.all([r2('POST', `/offers/${o1}/accept`), r2('POST', `/offers/${o1}/accept`)]);
  check('aceptar dos veces a la vez: solo vale una', two.map(x => x.s).sort().join() === '200,409', two);
  const job = (await r2('GET')).b.orders[0];
  check('aceptado: ya ve cliente, dirección y restaurante, pero no el código', job?.id === o1 && job.customer.phone === '600111222' && job.pickup.address === 'Calle Mayor 1' && !JSON.stringify(job).includes('deliveryCode') && !JSON.stringify(job).includes(`"${row(o1).delivery_code}"`), job);

  // ── Recogida y entrega ──
  let c = await seen(o1);
  check('el cliente ve quién lo lleva y su código, sin saber dónde está todavía', c.rider?.name === 'Bea' && /^\d{4}$/.test(c.deliveryCode) && c.rider.lat === null, c.rider);
  const t = (await own('GET', `/${a.id}/orders`)).b.orders.find(o => o.id === o1);
  check('el restaurante ve quién viene, pero no el código', t.rider?.name === 'Bea Sanz' && !JSON.stringify(t).includes('eliveryCode') && !/delivery_code|rider_pay/.test(JSON.stringify(t)), t);
  check('el restaurante ya no puede llevarlo él ni cambiar de rider → 409', (await shopAct(o1, 'out')).s === 409 && (await shopAct(o1, 'assign', { riderId: null })).s === 409);
  for (const [n, rr] of [['otro rider', r1], ['un desconocido', as('otro')]]) check(`${n} no puede tocar el pedido → 404`, (await rr('PUT', `/orders/${o1}`, { action: 'pickup' })).s === 404);
  check('saltarse la recogida → 409', (await r2('PUT', `/orders/${o1}`, { action: 'deliver', code: c.deliveryCode })).s === 409 && (await r2('PUT', `/orders/${o1}`, { action: 'door' })).s === 409);
  check('acción inventada → 400', (await r2('PUT', `/orders/${o1}`, { action: 'cobrar' })).s === 400);
  check('desconectarse con un pedido → 409', (await r2('PUT', '/online', { online: false })).s === 409);
  await r2('PUT', `/orders/${o1}`, { action: 'arrived' });
  check('ha llegado al restaurante: se entera', await until(() => pushes.some(p => p.userId === 'owner' && /ha llegado/.test(p.body))) && (await own('GET', `/${a.id}/orders`)).b.orders.find(o => o.id === o1).rider.arrived === true);
  await r2('PUT', `/orders/${o1}`, { action: 'pickup' });
  check('recogido', row(o1).status === 'picked_up' && !!row(o1).picked_at);
  check('recogido: ya no se puede soltar → 409', (await r2('PUT', `/orders/${o1}`, { action: 'release', reason: 'x' })).s === 409);
  await r2('POST', '/location', { lat: 38.555, lng: -3.3 });
  check('en camino: el cliente ve por dónde va, y nadie más', await until(() => lc.got.some(e => e.t === 'position' && e.id === o1 && e.lat === 38.555)) && (await seen(o1)).rider.lat === 38.555 && ![lo, lx, l1].some(l => l.got.some(e => e.t === 'position')));
  check('otro usuario no puede ver el pedido → 404', (await call('GET', `/shop/orders/${o1}`, null, OTRO)).s === 404);
  await r2('PUT', `/orders/${o1}`, { action: 'door' });
  check('en la puerta: se avisa al cliente', await until(() => pushes.some(p => p.userId === 'cli' && /en tu puerta/.test(p.body))));
  check('el restaurante no puede darlo por entregado → 409', (await shopAct(o1, 'delivered')).s === 409);
  const bad = String((Number(c.deliveryCode) + 1) % 10000).padStart(4, '0');
  check('código equivocado, vacío o raro → 400', (await r2('PUT', `/orders/${o1}`, { action: 'deliver', code: bad })).s === 400 && (await r2('PUT', `/orders/${o1}`, { action: 'deliver' })).s === 400 && (await r2('PUT', `/orders/${o1}`, { action: 'deliver', code: 'ñññ' })).s === 400);
  const dv = await r2('PUT', `/orders/${o1}`, { action: 'deliver', code: c.deliveryCode });
  check('con el código, entregado', dv.s === 200 && dv.b.orders.length === 0 && row(o1).status === 'delivered', dv);
  c = await seen(o1);
  check('entregado: el cliente ya no ve ni el rider ni el código', c.rider === null && c.deliveryCode === null);
  const e = (await r2('GET', `/earnings?from=${Date.now() - 3600000}`)).b;
  check('ganancias de hoy y sin datos del cliente en el historial', e.today.orders === 1 && e.today.pay === f1.pay && e.today.cash === row(o1).total_local && !/Cliente|600111222|Calle Real/.test(JSON.stringify(e)), e);
  check('las ganancias son de cada uno', (await r1('GET', '/earnings')).b.today.orders === 0);
  check('adivinar el código: se corta', await (async () => { const o = await order(); await shopAct(o, 'accept', { minutes: 5, courier: 'oldface' }); await until(async () => (await r1('GET')).b.offer?.orderId === o); await r1('POST', `/offers/${o}/accept`); await r1('PUT', `/orders/${o}`, { action: 'pickup' });
    const codes = []; for (let i = 0; i < 10; i++) codes.push((await r1('PUT', `/orders/${o}`, { action: 'deliver', code: 'zzzz' })).s); await r1('PUT', `/orders/${o}`, { action: 'issue', reason: 'No abre nadie' });
    const pr = (await adm('GET', '/dashboard')).b.problems.find(x => x.id === o); check('problema contado por el rider: sale en el panel', /No abre nadie/.test(pr?.problem || ''), pr);
    await adm('PUT', `/orders/${o}`, { action: 'delivered' }); return codes.includes(429); })());

  // ── Soltar, cancelar, suspender ──
  await r2('PUT', '/online', { online: false });
  check('desconectado: se borra su posición', one('SELECT lat, online FROM riders WHERE id = ?', id2).lat === null);
  const take = async (o, rr) => { await shopAct(o, 'accept', { minutes: 5, courier: 'oldface' }); await until(async () => (await rr('GET')).b.offer?.orderId === o); return rr('POST', `/offers/${o}/accept`); };
  const o2 = await order(); await take(o2, r1);
  await r2('PUT', '/online', { online: true, lat: 38.55, lng: -3.301 });
  await r1('PUT', `/orders/${o2}`, { action: 'release', reason: 'Se me ha pinchado una rueda' });
  check('soltarlo antes de recogerlo: se ofrece a otro y no otra vez a él', !!(await until(async () => (await r2('GET')).b.offer?.orderId === o2)) && !(await r1('GET')).b.offer && row(o2).delivery_code === null);
  await r2('POST', `/offers/${o2}/accept`);
  pushes.length = 0;
  await shopAct(o2, 'reject', { reason: 'Se ha ido la luz' });
  check('el restaurante lo cancela: se avisa al rider y queda libre', await until(() => pushes.some(p => p.userId === 'r2' && p.app === 'riders' && /cancelado/.test(p.body))) && (await r2('GET')).b.orders.length === 0);
  const o3 = await order(); await take(o3, r1);
  check('suspender sin motivo → 400', (await adm('PUT', `/riders/${id1}`, { status: 'suspended' })).s === 400);
  await adm('PUT', `/riders/${id1}`, { status: 'suspended', note: 'Quejas' });
  check('suspendido: su pedido vuelve a repartirse y él no puede conectarse', !!(await until(async () => (await r2('GET')).b.offer?.orderId === o3)) && (await r1('PUT', '/online', { online: true, lat: 38.5, lng: -3.3 })).s === 403 && (await r1('PUT', '', card)).s === 403);
  await shopAct(o3, 'out');
  check('el restaurante decide llevarlo él: se retira la oferta', !(await r2('GET')).b.offer && (await r2('POST', `/offers/${o3}/accept`)).s === 409);
  await shopAct(o3, 'delivered');
  await adm('PUT', `/riders/${id1}`, { status: 'approved' });

  // ── Panel: asignar a mano ──
  const o4 = await order(); await shopAct(o4, 'accept', { minutes: 90, courier: 'oldface' });
  check('el administrador asigna un rider', (await adm('PUT', `/orders/${o4}`, { action: 'assign', riderId: id1 })).b.order?.rider?.name === 'Rafa Gil' && (await r1('GET')).b.orders[0]?.id === o4 && row(o4).rider_pay > 0);
  check('y se lo quita', (await adm('PUT', `/orders/${o4}`, { action: 'assign' })).b.order?.rider === null && (await r1('GET')).b.orders.length === 0);
  await shopAct(o4, 'reject', { reason: 'x' });

  // ── Repartidores propios ──
  const code = (await own('GET', `/${b.id}/riders`)).b.code;
  check('código de equipo', /^[A-Z0-9]{8}$/.test(code) && (await own('GET', `/${b.id}/riders`)).b.code === code);
  check('otro usuario no ve el equipo ni el código → 404', (await call('GET', `/business/${b.id}/riders`, null, OTRO)).s === 404);
  check('los clientes no ven el código de equipo', !JSON.stringify((await cli('GET', `/restaurants/${b.id}`)).b).includes(code));
  check('código de equipo inventado → 404', (await r3('POST', '/team', { code: 'AAAAAAAA' })).s === 404);
  const j = await r3('POST', '/team', { code: ` ${code.slice(0, 4)}-${code.slice(4).toLowerCase()}` });
  check('se une con el código', j.b.rider?.teams[0]?.name === 'Casa Ana' && (await own('GET', `/${b.id}/riders`)).b.riders[0].name === 'Cris Pol', j);
  const o5 = await order(b), id3 = rid('r3');
  check('asignar antes de aceptar → 409', (await shopAct(o5, 'assign', { riderId: id3 }, b.id)).s === 409);
  await shopAct(o5, 'accept', { minutes: 5 }, b.id);
  await sleep(400);
  check('con repartidores propios no se ofrece a los de OldFace', !(await r2('GET')).b.offer);
  check('asignar a un rider que no es del equipo → 404', (await shopAct(o5, 'assign', { riderId: id2 }, b.id)).s === 404);
  await shopAct(o5, 'assign', { riderId: id3 }, b.id);
  const oj = (await r3('GET')).b.orders[0];
  check('asignado a su repartidor: sin ganancia de OldFace', oj?.id === o5 && oj.own === true && oj.pay === null, oj);
  check('sacar del equipo a quien lleva un pedido → 409', (await own('DELETE', `/${b.id}/riders/${id3}`)).s === 409);
  await r3('PUT', `/orders/${o5}`, { action: 'pickup' });
  await r3('PUT', `/orders/${o5}`, { action: 'deliver', code: (await seen(o5)).deliveryCode });
  check('entregado por su repartidor', row(o5).status === 'delivered');
  const nc = (await own('POST', `/${b.id}/riders/code`)).b.code;
  check('código nuevo: el viejo deja de valer', nc !== code && (await r2('POST', '/team', { code })).s === 404);
  check('sacarlo del equipo', (await own('DELETE', `/${b.id}/riders/${id3}`)).b.riders.length === 0 && (await r3('GET')).b.rider.teams.length === 0);

  // ── Cambios, señal perdida y cuenta eliminada ──
  await r2('PUT', '', { ...card, name: 'Bea Sanz', vehicle: 'motorbike' });
  const ch = (await r2('GET')).b.rider;
  check('cambiar de vehículo: vuelve a revisión y se desconecta', ch.status === 'pending' && !ch.online && !ch.checklist.documents, ch);
  await r1('PUT', '/online', { online: true, lat: 38.542, lng: -3.301 });
  sql('UPDATE rider_documents SET expires_at = ? WHERE rider_id = ? AND type_id = ?', '2020-01-01', id3, types.find(x => x.key === 'identity').id);
  check('con un documento caducado no se puede conectar → 409', (await r3('PUT', '/online', { online: true, lat: 38.5, lng: -3.3 })).s === 409);
  pushes.length = 0;
  sql('UPDATE riders SET loc_at = ? WHERE id = ?', Date.now() - 16 * 60000, id1);
  check('sin dar señales: se le desconecta y se le avisa', !!(await until(() => one('SELECT online FROM riders WHERE id = ?', id1).online === 0)) && await until(() => pushes.some(p => p.userId === 'r1' && /desconectado/.test(p.body))));
  const gone = (await fetch(`${BASE}/internal/forget-user`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-internal-secret': SECRET }, body: JSON.stringify({ userId: 'r1' }) })).status;
  check('cuenta eliminada: se borran su ficha y sus documentos', gone === 200 && !one("SELECT 1 x FROM riders WHERE user_id = 'r1'") && !one('SELECT 1 x FROM rider_documents WHERE rider_id = ?', id1) && (await r1('GET')).b.rider === null, gone);
  check('nada raro en el registro del servidor', !/Error|error:|reparto:/.test(log), log.slice(-800));
  db.close();
} catch (e) { fail++; console.error('FALLO  excepción', e, log.slice(-1500)); }
sockets.forEach(s => s.close());
srv.kill(); api.close();
await new Promise(r => setTimeout(r, 300));
fs.rmSync(DIR, { recursive: true, force: true });
console.log(`\n${ok} OK · ${fail} fallos`);
process.exit(fail ? 1 : 0);
