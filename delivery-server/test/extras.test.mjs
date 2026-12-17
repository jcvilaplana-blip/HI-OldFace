// Comida a domicilio, fase 6: valoraciones, promociones, ayuda y estadísticas, con sus accesos no autorizados.
// Base temporal y una API de OldFace falsa que apunta los avisos.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import http from 'node:http';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-extras-'));
const SECRET = 'test-secret', PORT = 3994, BASE = `http://127.0.0.1:${PORT}/delivery/api`, DB = path.join(DIR, 'delivery.db');
const pushes = [], api = await new Promise(r => { const s = http.createServer((q, a) => { let b = ''; q.on('data', d => b += d); q.on('end', () => { pushes.push(JSON.parse(b)); a.end('{}'); }); }); s.listen(0, '127.0.0.1', () => r(s)); });
const srv = spawn(process.execPath, ['server.js'], { cwd: SRC, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ENV_FILE: path.join(DIR, 'no.env'), DELIVERY_DB: DB, DELIVERY_PORT: PORT, RTC_SECRET: SECRET, ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw',
  OLDFACE_API_URL: `http://127.0.0.1:${api.address().port}`, STRIPE_SECRET_KEY: '', DELIVERY_TICK_MS: '100' } });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);
let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)?.slice(0, 900)}`); };
const token = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`; };
async function call(method, p, body, tok, headers = {}) {
  const r = await fetch(BASE + p, { method, body: body && JSON.stringify(body), headers: { 'Content-Type': 'application/json', ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });
  return { s: r.status, b: await r.json().catch(() => ({})) };
}
const as = (uid) => (m, p, b) => call(m, p, b, token(uid));
const own = as('owner'), cli = as('cli'), otro = as('otro'), rider = as('r1');
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const until = async (fn, ms = 4000) => { for (let i = 0; i < ms / 50; i++) { const v = await fn(); if (v) return v; await sleep(50); } return false; };
const DAY = 86_400_000;

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/../health`)).ok) break; } catch { /* arrancando */ } await sleep(150); }
  const db = new DatabaseSync(DB); db.exec('PRAGMA busy_timeout = 5000');
  const sql = (q, ...p) => db.prepare(q).run(...p), one = (q, ...p) => db.prepare(q).get(...p), row = (id) => one('SELECT * FROM orders WHERE id = ?', id);
  const bal = (type, id) => one('SELECT COALESCE(sum(amount), 0) n FROM ledger WHERE owner_type = ? AND owner_id = ?', type, id).n;
  const panel = (await call('POST', '/admin/login', { email: 'a@x.com', password: 'pw' })).b.token, adm = (m, p, b) => call(m, `/admin${p}`, b, panel);
  async function shop(name, x = {}) {
    const id = (await own('POST', '/business', { name, kind: 'fast_food', country: 'ES', timezone: 'UTC' })).b.restaurant.id;
    await own('PUT', `/business/${id}`, { lat: 38.541, lng: -3.301, address: 'Calle Mayor 1', city: 'X', radiusKm: 5, phone: '926111222', legalName: 'Ana', taxId: 'B1', pickup: true, categories: [1], deliveryMode: 'both', ...x });
    await own('PUT', `/business/${id}/hours`, { hours: Array.from({ length: 7 }, (_, day) => ({ day, open: '00:00', close: '23:59' })) });
    const sid = (await own('POST', `/business/${id}/sections`, { name: 'Platos' })).b.sectionId;
    const pid = (await own('POST', `/business/${id}/products`, { sectionId: sid, name: 'Guiso', price: 1000 })).b.productId;
    sql("UPDATE restaurants SET status = 'approved', approved_at = 1 WHERE id = ?", id);
    return { id, pid };
  }
  const a = await shop('Casa Ana'), b = await shop('Otra casa');
  const addr = {};
  for (const [k, f] of [['cli', cli], ['otro', otro]]) addr[k] = (await f('POST', '/shop/addresses', { lat: 38.56, lng: -3.3, address: 'Calle Real 5' })).b.addressId;
  const cart = (x, who, extra = {}) => ({ restaurantId: x.id, type: 'delivery', addressId: addr[who], items: [{ productId: x.pid, qty: 2 }], ...extra });
  const f = { cli, otro }, quote = async (x, extra, who = 'cli') => (await f[who]('POST', '/shop/quote', cart(x, who, extra))).b.quote;
  async function send(x, extra = {}, who = 'cli') {
    const q = await quote(x, extra, who);
    return { ...(await f[who]('POST', '/shop/orders', { ...cart(x, who), key: crypto.randomUUID(), name: 'Clara Pérez', phone: '600111222', payment: 'cash', totalLocal: q.totalLocal, ...extra })), q };
  }
  const act = (id, action, x = {}, r = a.id) => own('PUT', `/business/${r}/orders/${id}`, { action, ...x });
  /** Pedido entregado por el propio restaurante → id */
  async function done(x = a, extra = {}, who = 'cli') {
    const r = await send(x, extra, who);
    if (r.s !== 201) throw new Error(JSON.stringify(r.b));
    const id = r.b.order.id;
    await act(id, 'accept', { minutes: 20, courier: 'own' }, x.id); await act(id, 'ready', {}, x.id);
    if (row(id).type === 'delivery') await act(id, 'out', {}, x.id);
    await act(id, 'delivered', {}, x.id);
    if (row(id).status !== 'delivered') throw new Error('sin entregar');
    return id;
  }

  // ── Valoraciones ──
  const r1 = (await rider('POST', '/rider', { name: 'Rita Gil', phone: '611222333', country: 'ES', city: 'X', vehicle: 'motorbike', plate: '1234ABC' })).b.rider || one("SELECT * FROM riders WHERE user_id = 'r1'");
  check('ficha de rider lista', !!r1?.id, r1);
  const pend = (await send(a)).b.order.id;
  check('un pedido sin entregar no se puede valorar', (await cli('POST', `/shop/orders/${pend}/review`, { stars: 5 })).s === 409);
  await act(pend, 'reject', { reason: 'Sin gas' });
  const o1 = await done();
  sql('UPDATE orders SET rider_id = ? WHERE id = ?', r1.id, o1);
  check('el pedido entregado invita a valorar', (await cli('GET', `/shop/orders/${o1}`)).b.order.canReview === true && (await cli('GET', `/shop/orders/${o1}`)).b.order.riderName === 'Rita');
  check('valorar el pedido de otro → 404 · sin sesión → 401', (await otro('POST', `/shop/orders/${o1}/review`, { stars: 1 })).s === 404 && (await call('POST', `/shop/orders/${o1}/review`, { stars: 1 })).s === 401);
  check('estrellas fuera de rango → 400', (await cli('POST', `/shop/orders/${o1}/review`, { stars: 0 })).s === 400 && (await cli('POST', `/shop/orders/${o1}/review`, { stars: 6 })).s === 400 && (await cli('POST', `/shop/orders/${o1}/review`, { stars: 4.5 })).s === 400 && (await cli('POST', `/shop/orders/${o1}/review`, { stars: 4, riderStars: 9 })).s === 400);
  const v1 = await cli('POST', `/shop/orders/${o1}/review`, { stars: 4, riderStars: 5, comment: 'Muy rico' });
  check('valorado', v1.s === 201 && v1.b.order.review.stars === 4 && v1.b.order.review.riderStars === 5 && !v1.b.order.canReview, v1.b);
  check('solo una vez', (await cli('POST', `/shop/orders/${o1}/review`, { stars: 1 })).s === 409);
  check('el restaurante recibe el aviso', await until(() => pushes.some(p => p.userId === 'owner' && /valorado con 4/.test(p.body))));
  const old = await done(a, {}, 'otro');
  sql('UPDATE orders SET updated_at = ? WHERE id = ?', Date.now() - 31 * DAY, old);
  check('pasados 30 días ya no se puede', (await otro('POST', `/shop/orders/${old}/review`, { stars: 5 })).s === 409);
  sql('UPDATE orders SET updated_at = ? WHERE id = ?', Date.now(), old);
  await otro('POST', `/shop/orders/${old}/review`, { stars: 1, comment: 'insulto' });
  const card = (await cli('POST', `/shop/restaurants/${a.id}`, {})).b.restaurant;
  check('media y número en la ficha', card.rating === 2.5 && card.reviews === 2, card);
  const pub = (await cli('GET', `/shop/restaurants/${a.id}/reviews`)).b;
  check('opiniones públicas: solo el nombre de pila y nada del rider ni del cliente', pub.reviews.length === 2 && pub.reviews[1].name === 'Clara' && !/Pérez|600111222|riderStars|"cli"|code/.test(JSON.stringify(pub)), pub);
  check('opiniones de un restaurante sin publicar → 404', (await (async () => { const x = (await own('POST', '/business', { name: 'Nuevo', kind: 'cafe', country: 'ES', timezone: 'UTC' })).b.restaurant.id; return cli('GET', `/shop/restaurants/${x}/reviews`); })()).s === 404);
  check('responder: solo el dueño', (await otro('PUT', `/business/${a.id}/reviews/${o1}`, { reply: 'x' })).s === 404 && (await own('PUT', `/business/${b.id}/reviews/${o1}`, { reply: 'x' })).s === 404 && (await own('PUT', `/business/${a.id}/reviews/${o1}`, { reply: ' ' })).s === 400);
  check('el restaurante responde y el cliente se entera', (await own('PUT', `/business/${a.id}/reviews/${o1}`, { reply: '¡Gracias!' })).s === 200 && (await cli('GET', `/shop/orders/${o1}`)).b.order.review.reply === '¡Gracias!' && await until(() => pushes.some(p => p.userId === 'cli' && /respondido a tu valoración/.test(p.body))));
  check('el rider ve su media, sin comentarios', (await rider('GET', '/rider')).b.rider.rating === 5 && !JSON.stringify((await rider('GET', '/rider')).b).includes('Muy rico'));
  check('panel: solo con sesión de administrador', (await call('GET', '/admin/reviews', null, token('cli'))).s === 401 && (await call('PUT', `/admin/reviews/${old}`, { hidden: true }, token('owner'))).s === 401);
  check('el administrador esconde una: ni se ve ni cuenta', (await adm('PUT', `/reviews/${old}`, { hidden: true })).s === 200 && (await cli('GET', `/shop/restaurants/${a.id}/reviews`)).b.rating === 4 && (await cli('GET', `/shop/restaurants/${a.id}/reviews`)).b.reviews.length === 1 && (await adm('GET', '/reviews?hidden=1')).b.reviews.length === 1);

  // ── Promociones del restaurante ──
  const P = (body, x = a) => own('POST', `/business/${x.id}/promos`, body), base = { kind: 'percent', value: 20 };
  check('crear promociones en el negocio de otro → 404 · sin sesión → 401', (await otro('POST', `/business/${a.id}/promos`, base)).s === 404 && (await call('POST', `/business/${a.id}/promos`, base)).s === 401);
  check('valores no válidos → 400', (await Promise.all([{ kind: 'x', value: 1 }, { kind: 'percent', value: 0 }, { kind: 'percent', value: 95 }, { kind: 'percent', value: 10.5 }, { kind: 'amount', value: 10 }, { ...base, code: 'Ñ!' }, { ...base, perUser: 0 }, { ...base, endsAt: 1000 }, { ...base, minOrder: -1 }, { ...base, active: 'si' }].map(x => P(x)))).every(r => r.s === 400));
  const plain = await quote(a);
  const auto = (await P({ ...base, title: 'Martes' })).b.promos[0];
  const q1 = await quote(a);
  check('20 % automático sobre los platos, no sobre el envío', q1.discount === 400 && q1.total === plain.total - 400 && q1.promo.kind === 'percent' && q1.promo.code === null, q1);
  check('se anuncia en la ficha', JSON.stringify((await cli('POST', `/shop/restaurants/${a.id}`, {})).b.restaurant.offers) === JSON.stringify([{ kind: 'percent', value: 20, minOrder: 0, maxDiscount: null, firstOrder: false }]));
  check('no afecta a otro restaurante', (await quote(b)).discount === 0);
  check('tope de descuento', (await own('PUT', `/business/${a.id}/promos/${auto.id}`, { ...base, maxDiscount: 300 })).s === 200 && (await quote(a)).discount === 300);
  await own('PUT', `/business/${a.id}/promos/${auto.id}`, { ...base, minOrder: 2001 });
  check('sin llegar al mínimo no se aplica', (await quote(a)).discount === 0);
  await own('PUT', `/business/${a.id}/promos/${auto.id}`, { ...base, startsAt: Date.now() + DAY });
  check('antes de empezar no se aplica', (await quote(a)).discount === 0);
  await own('PUT', `/business/${a.id}/promos/${auto.id}`, base);
  check('cambiar o borrar la de otro → 404', (await own('PUT', `/business/${b.id}/promos/${auto.id}`, base)).s === 404 && (await own('DELETE', `/business/${b.id}/promos/${auto.id}`)).s === 404 && (await otro('DELETE', `/business/${a.id}/promos/${auto.id}`)).s === 404);
  await P({ kind: 'amount', value: 700, code: 'siete 7', perUser: 1 });
  check('mismo código dos veces → 409, pero sí en otro negocio', (await P({ ...base, code: 'SIETE7' })).s === 409 && (await P({ ...base, code: 'SIETE7' }, b)).s === 201);
  const q2 = await quote(a, { promoCode: ' Siete7 ' });
  check('el código manda y no distingue mayúsculas', q2.discount === 700 && q2.promo.code === 'SIETE7' && q2.promoProblem === null, q2);
  const q3 = await quote(a, { promoCode: 'NOEXISTE' });
  check('código que no existe: avisa y deja la automática', q3.promoProblem?.why === 'unknown' && q3.discount === 400);
  check('pedir con un código que no vale → 409', (await send(a, { promoCode: 'NOEXISTE' })).b.blocker === 'promo');
  check('un descuento nunca pasa del 90 % de los platos', (await P({ kind: 'amount', value: 100000, code: 'TODO' })).s === 201 && (await quote(a, { promoCode: 'TODO' })).discount === 1800);
  check('inflar el total o mandar un descuento desde el móvil no sirve', (await cli('POST', '/shop/orders', { ...cart(a, 'cli'), key: crypto.randomUUID(), name: 'C', phone: '600111222', payment: 'cash', totalLocal: 1, discount: 1900 })).b.blocker === 'price');

  const before = bal('restaurant', a.id), p1 = await done(a, { promoCode: 'SIETE7', tip: 100 }), x1 = row(p1);
  check('pedido: total = platos + envío + propina − descuento', x1.discount === 700 && x1.discount_by === 'restaurant' && x1.promo_code === 'SIETE7' && x1.total === 2000 + x1.fee + 100 - 700, x1);
  const pct = x1.commission / 100, com = Math.round(1300 * pct);
  check('cuentas: la comisión es sobre lo que vende y el descuento lo paga él', bal('restaurant', a.id) - before === 2000 - 700 + x1.fee + 100 - com - x1.total && bal('restaurant', a.id) - before === -com, bal('restaurant', a.id) - before);
  const shown = (await own('GET', `/business/${a.id}/orders/history`)).b.orders[0];
  check('el restaurante ve el descuento y lo que gana', shown.discount === 700 && shown.commissionAmount === com && shown.net === 1300 - com + x1.fee + 100, shown);
  check('una vez por cliente', (await quote(a, { promoCode: 'SIETE7' })).promoProblem?.why === 'used' && (await quote(a, { promoCode: 'SIETE7' }, 'otro')).discount === 700);
  const c1 = (await send(a, { promoCode: 'SIETE7' }, 'otro')).b.order.id;
  check('usado mientras el pedido sigue en pie…', (await quote(a, { promoCode: 'SIETE7' }, 'otro')).promoProblem?.why === 'used');
  await otro('POST', `/shop/orders/${c1}/cancel`);
  check('…y otra vez disponible si se cancela', (await quote(a, { promoCode: 'SIETE7' }, 'otro')).discount === 700);

  // ── Promociones de OldFace ──
  check('crear en el panel sin ser administrador → 401', (await call('POST', '/admin/promos', base, token('owner'))).s === 401 && (await call('GET', '/admin/promos')).s === 401);
  check('importes sin moneda → 400', (await adm('POST', '/promos', { kind: 'amount', value: 500, code: 'HOLA' })).s === 400);
  check('promoción de OldFace con envío gratis en el primer pedido', (await adm('POST', '/promos', { kind: 'free_delivery', code: 'PRIMERO', firstOrder: true })).s === 201);
  check('quien ya ha pedido no puede usarla', (await quote(b, { promoCode: 'PRIMERO' })).promoProblem?.why === 'first');
  addr.nuevo = (await as('nuevo')('POST', '/shop/addresses', { lat: 38.56, lng: -3.3, address: 'Calle Sol 1' })).b.addressId; f.nuevo = as('nuevo');
  const q4 = await quote(b, { promoCode: 'PRIMERO' }, 'nuevo');
  check('a quien empieza, envío gratis', q4.fee > 0 && q4.discount === q4.fee && q4.total === 2000, q4);
  check('al recoger en el local no hay envío que descontar', (await quote(b, { promoCode: 'PRIMERO', type: 'pickup' }, 'nuevo')).promoProblem?.why === 'delivery');
  check('OldFace: 5 € en euros, con un solo uso', (await adm('POST', '/promos', { kind: 'amount', value: 500, currency: 'EUR', code: 'CINCO', maxUses: 1 })).s === 201);
  const inc = async () => (await adm('GET', '/money')).b.income.find(x => x.currency === 'EUR');
  const b0 = bal('restaurant', b.id), i0 = await inc(), p2 = await done(b, { promoCode: 'CINCO' }), x2 = row(p2), com2 = Math.round(2000 * x2.commission / 100), i1 = await inc();
  check('el descuento de OldFace no le quita nada al restaurante', x2.discount_by === 'oldface' && bal('restaurant', b.id) - b0 === 500 - com2, bal('restaurant', b.id) - b0);
  check('…y en el panel es un gasto de OldFace', i1.promos - i0.promos === 500 && i1.total - i0.total === com2 - 500 && i1.total === i1.commission + i1.fees + i1.plans - i1.riders - i1.promos - i1.refunds, [i0, i1]);
  check('agotada tras su único uso', (await quote(b, { promoCode: 'CINCO' }, 'nuevo')).promoProblem?.why === 'gone');
  check('el restaurante no ve ni toca las de OldFace', !(await own('GET', `/business/${b.id}/promos`)).b.promos.some(p => p.paidBy === 'oldface') && (await own('DELETE', `/business/${b.id}/promos/${one("SELECT id FROM promos WHERE code = 'CINCO'").id}`)).s === 404);
  await adm('PUT', `/promos/${auto.id}`, { active: false, value: 90, kind: 'percent' });
  check('el administrador apaga la de un restaurante sin cambiar sus condiciones', one('SELECT active, value FROM promos WHERE id = ?', auto.id).active === 0 && one('SELECT value FROM promos WHERE id = ?', auto.id).value === 20 && (await quote(a)).discount === 0);
  check('borrar una promoción usada no toca los pedidos', (await adm('DELETE', `/promos/${x1.promo_id}`)).s === 200 && row(p1).discount === 700 && row(p1).promo_id === null && row(p1).promo_code === 'SIETE7');

  // ── Ayuda ──
  check('sin sesión → 401', (await call('GET', '/app/support')).s === 401 && (await call('POST', '/app/support', { topic: 'other', message: 'hola' })).s === 401);
  check('datos no válidos → 400', (await cli('POST', '/app/support', { topic: 'x', message: 'hola' })).s === 400 && (await cli('POST', '/app/support', { topic: 'other', message: '  ' })).s === 400 && (await cli('POST', '/app/support', { role: 'admin', topic: 'other', message: 'hola' })).s === 400);
  check('con un pedido de otro → 404', (await otro('POST', '/app/support', { topic: 'order', orderId: o1, message: 'hola' })).s === 404);
  check('en nombre de un negocio ajeno → 404 · de rider sin serlo → 403', (await cli('POST', '/app/support', { role: 'restaurant', restaurantId: a.id, topic: 'other', message: 'hola' })).s === 404 && (await cli('POST', '/app/support', { role: 'rider', topic: 'other', message: 'hola' })).s === 403);
  check('el restaurante no puede usar un pedido de otro negocio', (await own('POST', '/app/support', { role: 'restaurant', restaurantId: b.id, orderId: o1, topic: 'order', message: 'hola' })).s === 404);
  const t1 = (await cli('POST', '/app/support', { topic: 'order', orderId: o1, message: 'Faltaba el postre' })).b.ticket;
  check('conversación creada', t1?.messages.length === 1 && t1.order.code === row(o1).code && t1.status === 'open', t1);
  check('nadie más la ve ni escribe en ella', (await otro('GET', `/app/support/${t1.id}`)).s === 404 && (await otro('POST', `/app/support/${t1.id}`, { message: 'x' })).s === 404 && (await otro('GET', '/app/support')).b.tickets.length === 0 && (await call('GET', `/admin/tickets/${t1.id}`, null, token('cli'))).s === 401);
  check('el panel la tiene sin leer', (await adm('GET', '/tickets-waiting')).b.waiting === 1 && (await adm('GET', '/tickets')).b.tickets[0].unread);
  check('al abrirla queda leída', (await adm('GET', `/tickets/${t1.id}`)).b.ticket.name === 'Clara Pérez' && (await adm('GET', '/tickets-waiting')).b.waiting === 0);
  await adm('POST', `/tickets/${t1.id}`, { message: 'Te devolvemos 3 €' });
  check('respuesta: aviso al cliente sin el contenido', (await until(() => pushes.find(p => p.userId === 'cli' && p.data.ticketId === String(t1.id)))) && !pushes.some(p => /3 €/.test(p.body)));
  check('sin leer para el cliente hasta que la abre', (await cli('GET', '/app/support/unread')).b.unread === 1 && (await cli('GET', `/app/support/${t1.id}`)).b.ticket.messages.length === 2 && (await cli('GET', '/app/support/unread')).b.unread === 0);
  await adm('PUT', `/tickets/${t1.id}`, { status: 'closed' });
  check('cerrada; si el cliente escribe, se abre otra vez', (await cli('GET', '/app/support')).b.tickets[0].status === 'closed' && (await cli('POST', `/app/support/${t1.id}`, { message: 'Gracias' })).b.ticket.status === 'open' && (await adm('GET', '/tickets-waiting')).b.waiting === 1);
  const t2 = (await rider('POST', '/app/support', { role: 'rider', topic: 'payment', message: 'Mi saldo' })).b.ticket;
  check('la app de riders enseña las suyas y OldFace no las mezcla', (await rider('GET', '/app/support?role=rider')).b.tickets.length === 1 && (await rider('GET', '/app/support')).b.tickets.length === 0);
  await adm('POST', `/tickets/${t2.id}`, { message: 'Ya está' });
  check('al rider le avisa su app', await until(() => pushes.some(p => p.userId === 'r1' && p.app === 'riders' && p.data.ticketId === String(t2.id))));

  // ── Estadísticas ──
  const S = (await own('GET', `/business/${a.id}/stats?days=7`)).b, orders = db.prepare("SELECT * FROM orders WHERE restaurant_id = ? AND status = 'delivered'").all(a.id);
  check('del restaurante: pedidos, ventas, neto y días', S.orders === orders.length && S.sales === orders.reduce((s, o) => s + o.subtotal - o.discount, 0) && S.byDay.length === 7 && S.byDay[6].orders === S.orders && S.dishes[0].name === 'Guiso' && S.dishes[0].qty === orders.length * 2 && S.lost === 2, S);
  check('lo neto cuadra con el tablero de hoy', S.net === (await own('GET', `/business/${a.id}/orders`)).b.today.net);
  check('las de otro negocio → 404 · periodo raro → 400', (await otro('GET', `/business/${a.id}/stats`)).s === 404 && (await own('GET', `/business/${a.id}/stats?days=5000`)).s === 400);
  const G = (await adm('GET', `/stats?days=30&from=${Date.now() - 3600_000}`)).b;
  check('del servicio: pedidos, clientes, aceptación y restaurantes', G.delivered === orders.length + 1 && G.customers === 2 && G.newCustomers === 2 && G.accepted === Math.round(G.delivered / (G.delivered + 1) * 100) && G.byDay.length === 30 && G.byDay.at(-1).orders === G.orders && G.restaurants[0].name === 'Casa Ana' && G.money[0].discounts === 1200, G);
  check('las del servicio, solo el administrador', (await call('GET', '/admin/stats', null, token('owner'))).s === 401);

  // ── Cuenta eliminada ──
  await call('POST', '/internal/forget-user', { userId: 'cli' }, null, { 'x-internal-secret': SECRET });
  check('cliente eliminado: fuera sus conversaciones y lo que escribió; quedan las estrellas', !one("SELECT 1 FROM tickets WHERE user_id = 'cli'") && !one('SELECT 1 FROM ticket_messages WHERE ticket_id = ?', t1.id) && one('SELECT stars, comment, user_id FROM reviews WHERE order_id = ?', o1).stars === 4 && one('SELECT comment FROM reviews WHERE order_id = ?', o1).comment === null);
  check('su opinión sale sin nombre', (await otro('GET', `/shop/restaurants/${a.id}/reviews`)).b.reviews[0].name === null);
  await call('POST', '/internal/forget-user', { userId: 'owner' }, null, { 'x-internal-secret': SECRET });
  check('negocio eliminado: fuera sus promociones', one("SELECT count(*) n FROM promos WHERE paid_by = 'restaurant'").n === 0 && one("SELECT count(*) n FROM promos WHERE paid_by = 'oldface'").n === 2);
  check('sin errores en el servidor', !/Error|\[delivery\] (?!escuchando)/.test(log.replace(/ExperimentalWarning.*/g, '')), log);
  db.close();
} catch (e) { fail++; console.error('ERROR', e, log.slice(-1500)); } finally {
  srv.kill(); api.close();
  await new Promise(r => setTimeout(r, 300));
  fs.rmSync(DIR, { recursive: true, force: true });
}
console.log(`\n${ok} OK · ${fail} fallos`);
process.exit(fail ? 1 : 0);
