// Comida a domicilio, fase 1: alta de negocios, carta, horario, documentos privados, verificación y panel.
// Arranca el servidor con una base temporal (nunca la real). Uso: npm test (desde delivery-server)
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-delivery-'));
const SECRET = 'test-secret', PORT = 3991, BASE = `http://127.0.0.1:${PORT}/delivery`;
const env = { ...process.env, ENV_FILE: path.join(DIR, 'no.env'), DELIVERY_DB: path.join(DIR, 'delivery.db'), DELIVERY_PORT: PORT, RTC_SECRET: SECRET,
              ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw', OLDFACE_API_URL: '', PHOTON_URL: 'http://127.0.0.1:1' };
const srv = spawn(process.execPath, ['server.js'], { cwd: SRC, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);

let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + JSON.stringify(extra)}`); };
const token = (uid, exp = Math.floor(Date.now() / 1000) + 3600) => `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`;
async function call(method, p, body, tok, headers = {}) {
  const bin = Buffer.isBuffer(body);
  const r = await fetch(BASE + p, { method, body: bin ? body : body ? JSON.stringify(body) : undefined,
    headers: { ...(body ? { 'Content-Type': bin ? 'image/jpeg' : 'application/json' } : {}), ...(tok ? { Authorization: `Bearer ${tok}` } : {}), ...headers } });
  const buf = Buffer.from(await r.arrayBuffer());
  let json = {}; try { json = JSON.parse(buf.toString()); } catch { /* binario */ }
  return { s: r.status, b: json, buf, h: r.headers };
}
const [ANA, BEA] = ['user_1', 'user_2'], TA = token(ANA), TB = token(BEA);
const ana = (m, p, b) => call(m, `/api/business${p}`, b, TA), bea = (m, p, b) => call(m, `/api/business${p}`, b, TB);
const jpg = (n = 1) => Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(400, n)]);
const pdf = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(400, 5)]);
const list = (d) => fs.readdirSync(path.join(DIR, 'uploads', d));

try {
  for (let i = 0; i < 60; i++) { try { if ((await fetch(`${BASE}/health`)).ok) break; } catch { /* arrancando */ } await new Promise(r => setTimeout(r, 150)); }

  // ── Sesión ──
  for (const p of ['/api/app/bootstrap', '/api/business', '/api/business/1']) check(`${p} sin sesión → 401`, (await call('GET', p)).s === 401);
  check('token caducado → 401', (await call('GET', '/api/business', null, token(ANA, 1000))).s === 401);
  check('token manipulado → 401', (await call('GET', '/api/business', null, TA.replace('user_1', 'user_2'))).s === 401);
  const boot = (await call('GET', '/api/app/bootstrap', null, TA)).b;
  const cc = Object.fromEntries(boot.countries.map(c => [c.code, c]));
  check('Europa en euros, Norteamérica en dólares', cc.ES.currency === 'EUR' && cc.GB.currency === 'EUR' && cc.US.currency === 'USD' && cc.MX.currency === 'USD');
  check('Venezuela: precios en dólares, se ven en bolívares, sin tasa todavía', cc.VE.price_currency === 'USD' && cc.VE.currency === 'VES' && cc.VE.rate === null);

  check('direcciones: sin sesión → 401, punto malo → 400, buscador caído → 503', (await call('POST', '/api/app/maps/search', { q: 'calle' })).s === 401 && (await call('POST', '/api/app/maps/reverse', { lat: '1' }, TA)).s === 400
    && (await call('POST', '/api/app/maps/search', { q: 'calle mayor' }, TA)).s === 503);

  // ── Alta ──
  check('crear sin nombre → 400', (await ana('POST', '', { kind: 'restaurant', country: 'ES' })).s === 400);
  check('país no disponible → 400', (await ana('POST', '', { name: 'X1', kind: 'restaurant', country: 'JP' })).s === 400);
  check('tipo inventado → 400', (await ana('POST', '', { name: 'X1', kind: 'banco', country: 'ES' })).s === 400);
  const id = (await ana('POST', '', { name: 'Casa Ana', kind: 'fast_food', country: 'ES', timezone: 'Europe/Madrid' })).b.restaurant.id;
  const get = async () => (await ana('GET', `/${id}`)).b.restaurant;
  check('nace en borrador con todo por completar', (await get()).status === 'draft' && Object.values((await get()).checklist).every(v => !v));
  const sub = await ana('POST', `/${id}/submit`);
  check('enviar incompleto → 400 y dice qué falta', sub.s === 400 && sub.b.missing.length === 6, sub.b);

  // ── Otro usuario no puede nada ──
  for (const [m, p, b] of [['GET', ''], ['PUT', '', { name: 'Robado' }], ['DELETE', ''], ['PUT', '/hours', { hours: [] }], ['POST', '/submit'], ['POST', '/documents?type=exterior', jpg()],
    ['POST', '/photos', jpg()], ['POST', '/sections', { name: 'x' }], ['POST', '/products', { name: 'x' }]])
    check(`otro usuario ${m} ${p || '/'} → 404`, (await bea(m, `/${id}${p}`, b)).s === 404);
  check('la lista de otro está vacía', (await bea('GET', '')).b.restaurants.length === 0);

  // ── Ficha ──
  const put = (b) => ana('PUT', `/${id}`, b);
  for (const [n, b] of Object.entries({ 'email malo': { email: 'x' }, 'teléfono malo': { phone: 'abc' }, 'radio enorme': { radiusKm: 500 }, 'mínimo con decimales': { minOrder: 10.5 }, 'mínimo negativo': { minOrder: -1 },
    'número como texto': { prepMin: '20' }, 'reparto inventado': { deliveryMode: 'dron' }, 'latitud imposible': { lat: 100, lng: 0 }, 'categoría inventada': { categories: [99999] }, 'nombre vacío': { name: '  ' },
    'logo ajeno': { logo: 'https://otro.com/a.jpg' }, 'logo inexistente': { logo: '/delivery/files/1234567890123_aaaaaaaaaaaaaaaaaaaaaaaa.jpg' }, 'zona horaria mala': { timezone: 'Marte/Base' } }))
    check(`ficha con ${n} → 400`, (await put(b)).s === 400);
  const logo = (await ana('POST', `/${id}/photos`, jpg(1))).b.url;
  const r1 = await put({ description: 'Hamburguesas caseras', phone: '+34 926 111 222', email: 'ana@x.com', legalName: 'Ana López', taxId: '12345678Z', address: 'Calle Mayor 1', city: 'Castellar de Santiago',
    lat: 38.539, lng: -3.296, categories: [boot.categories[0].id, boot.categories[1].id], radiusKm: 4, minOrder: 1000, ownFee: 250, prepMin: 20, deliveryMode: 'both', pickup: true, logo });
  check('ficha guardada', r1.s === 200 && r1.b.restaurant.checklist.details && r1.b.restaurant.checklist.location && r1.b.restaurant.checklist.categories && r1.b.restaurant.logo === logo, r1.b);
  check('las columnas internas no se pueden tocar', (await put({ status: 'approved', featured: true, commission: 0, owner_id: BEA })).b.restaurant.status === 'draft' && !(await get()).featured && (await get()).commission === 25);
  check('la foto es pública', (await call('GET', logo.replace('/delivery', ''))).s === 200);
  const logo2 = (await ana('POST', `/${id}/photos`, jpg(2))).b.url;
  await put({ logo: logo2 });
  check('al cambiar el logo se borra el anterior', (await call('GET', logo.replace('/delivery', ''))).s === 404);
  check('foto que no es foto → 415', (await ana('POST', `/${id}/photos`, Buffer.from('<script>'.repeat(50)))).s === 415 && (await ana('POST', `/${id}/photos`, pdf)).s === 415);

  // ── Horario ──
  const hours = (h) => ana('PUT', `/${id}/hours`, { hours: h });
  check('turnos que se pisan → 400', (await hours([{ day: 0, open: '10:00', close: '14:00' }, { day: 0, open: '13:00', close: '16:00' }])).s === 400);
  check('madrugada que pisa el día siguiente → 400', (await hours([{ day: 6, open: '20:00', close: '02:00' }, { day: 0, open: '01:00', close: '05:00' }])).s === 400);
  check('horas imposibles → 400', (await hours([{ day: 0, open: '25:00', close: '26:00' }])).s === 400 && (await hours([{ day: 8, open: '10:00', close: '12:00' }])).s === 400);
  check('horario partido con cierre de madrugada', (await hours([{ day: 4, open: '13:00', close: '16:00' }, { day: 4, open: '20:00', close: '02:00' }])).b.restaurant.checklist.hours);

  // ── Carta ──
  const sid = (await ana('POST', `/${id}/sections`, { name: 'Hamburguesas' })).b.sectionId, sid2 = (await ana('POST', `/${id}/sections`, { name: 'Menús' })).b.sectionId;
  const prod = (b) => ana('POST', `/${id}/products`, { sectionId: sid, name: 'Clásica', price: 850, ...b });
  for (const [n, b] of Object.entries({ 'precio con decimales': { price: 8.5 }, 'precio negativo': { price: -1 }, 'precio 0': { price: 0 }, 'sin nombre': { name: '' }, 'sección de otro sitio': { sectionId: 9999 },
    'alérgeno inventado': { allergens: ['kriptonita'] }, 'máximo mayor que las opciones': { groups: [{ name: 'Extras', min: 0, max: 5, options: [{ name: 'Queso', price: 100 }] }] },
    'mínimo mayor que el máximo': { groups: [{ name: 'E', min: 2, max: 1, options: [{ name: 'a' }, { name: 'b' }] }] }, 'menú sin nada que elegir': { kind: 'menu' } }))
    check(`plato con ${n} → 400`, (await prod(b)).s === 400);
  const p1 = await prod({ allergens: ['gluten', 'lacteos'], photos: [(await ana('POST', `/${id}/photos`, jpg(3))).b.url], groups: [{ name: 'Extras', min: 0, max: 2, options: [{ name: 'Queso', price: 100 }, { name: 'Bacon', price: 150 }] }] });
  const pid = p1.b.productId;
  check('plato con extras, foto y alérgenos', p1.s === 200 && p1.b.restaurant.menu[0].products[0].groups[0].options.length === 2 && p1.b.restaurant.checklist.menu, p1.b);
  const menu = await ana('POST', `/${id}/products`, { sectionId: sid2, kind: 'menu', name: 'Menú del día', price: 1200, groups: [{ name: 'Primero', min: 1, max: 1, options: [{ name: 'Sopa' }, { name: 'Ensalada' }] }] });
  check('menú con platos a elegir', menu.s === 200);
  const g0 = (await get()).menu[0].products[0].groups[0];
  const ed = await ana('PUT', `/${id}/products/${pid}`, { sectionId: sid, name: 'Clásica XL', price: 950, groups: [{ ...g0, options: [g0.options[1], { name: 'Huevo', price: 120 }] }] });
  const g1 = ed.b.restaurant.menu[0].products[0].groups[0];
  check('al editar se conservan los ids de lo que sigue y la foto', g1.id === g0.id && g1.options[0].id === g0.options[1].id && !!ed.b.restaurant.menu[0].products[0].photo);
  // Un negocio de Bea intenta usar cosas de Ana
  const idB = (await bea('POST', '', { name: 'Bar Bea', kind: 'cafe', country: 'VE' })).b.restaurant.id;
  const sB = (await bea('POST', `/${idB}/sections`, { name: 'Cafés' })).b.sectionId;
  check('plato en la sección de otro → 400', (await bea('POST', `/${idB}/products`, { sectionId: sid, name: 'x', price: 100 })).s === 400);
  check('editar, ocultar o borrar el plato de otro → 404', (await bea('PUT', `/${idB}/products/${pid}`, { sectionId: sB, name: 'x', price: 100 })).s === 404
    && (await bea('PUT', `/${idB}/products/${pid}/available`, { available: false })).s === 404 && (await bea('DELETE', `/${idB}/products/${pid}`)).s === 404 && (await bea('DELETE', `/${idB}/sections/${sid}`)).s === 404);
  const steal = await bea('POST', `/${idB}/products`, { sectionId: sB, name: 'x', price: 100, groups: [{ id: g0.id, name: 'robo', min: 0, max: 1, options: [{ id: g1.options[0].id, name: 'y', price: 1 }] }] });
  check('ids de opciones de otro no se tocan', steal.s === 200 && (await get()).menu[0].products[0].groups[0].options[0].name === 'Bacon');
  check('agotado', (await ana('PUT', `/${id}/products/${pid}/available`, { available: false })).b.restaurant.menu[0].products[0].available === false);
  check('orden de secciones', (await ana('PUT', `/${id}/sections-order`, { ids: [sid2, sid] })).b.restaurant.menu[0].id === sid2 && (await ana('PUT', `/${id}/sections-order`, { ids: [sid] })).s === 409);
  check('cambiar de país con platos → 409', (await put({ country: 'US' })).s === 409);

  // ── Documentos (privados) ──
  const doc = (t, b, e = '') => ana('POST', `/${id}/documents?type=${t}&expires=${e}`, b);
  check('documento con caducidad sin fecha → 400', (await doc('license', pdf)).s === 400);
  check('documento caducado → 400', (await doc('license', pdf, '2020-01-01')).s === 400);
  check('fecha imposible → 400', (await doc('license', pdf, '2030-02-31')).s === 400);
  check('tipo de documento inventado o de rider → 400', (await doc('otro', pdf)).s === 400 && (await doc('insurance', pdf, '2030-01-01')).s === 400);
  check('archivo peligroso → 415', (await doc('exterior', Buffer.from('<html>'.repeat(60)))).s === 415);
  await doc('license', pdf, '2035-01-01'); await doc('exterior', jpg(6)); await doc('identity', jpg(7), '2035-01-01');
  const docs = (await get()).documents;
  check('tres documentos en revisión, sin ruta del archivo', docs.length === 3 && docs.every(d => d.status === 'pending') && !JSON.stringify(docs).includes('.jpg'));
  check('el dueño lo ve, sin caché', (await ana('GET', `/${id}/documents/${docs[0].id}`)).buf.equals(pdf) && /no-store/.test((await ana('GET', `/${id}/documents/${docs[0].id}`)).h.get('cache-control')));
  check('otro usuario no lo ve', (await bea('GET', `/${id}/documents/${docs[0].id}`)).s === 404 && (await bea('GET', `/${idB}/documents/${docs[0].id}`)).s === 404);
  const priv = list('private')[0];
  for (const p of [`/files/${priv}`, `/files/../private/${priv}`, `/files/..%2fprivate%2f${priv}`, `/files/%2e%2e/private/${priv}`]) check(`documento por enlace público (${p.slice(0, 22)}…) → no`, (await call('GET', p)).s >= 400);
  await doc('exterior', jpg(8));
  check('al sustituir un documento se borra el anterior', list('private').length === 3);

  // ── Verificación ──
  check('enviar a revisión', (await ana('POST', `/${id}/submit`)).b.restaurant?.status === 'pending');
  check('enviar dos veces → 409', (await ana('POST', `/${id}/submit`)).s === 409);
  const A = '/api/admin';
  check('panel sin sesión → 401', (await call('GET', `${A}/restaurants`)).s === 401);
  check('la sesión de la app no vale en el panel', (await call('GET', `${A}/restaurants`, null, TA)).s === 401);
  check('contraseña mala → 401', (await call('POST', `${A}/login`, { email: 'a@x.com', password: 'no' })).s === 401);
  const T = (await call('POST', `${A}/login`, { email: 'A@x.com', password: 'pw' })).b.token;
  const adm = (m, p, b) => call(m, A + p, b, T);
  check('sesión del panel manipulada → 401', (await call('GET', `${A}/summary`, null, T.replace(/^\d/, '9'))).s === 401);
  check('el panel lo ve pendiente', (await adm('GET', '/summary')).b.byStatus.pending === 1 && (await adm('GET', '/restaurants?status=pending&q=casa')).b.restaurants.length === 1);
  check('aprobar sin revisar documentos → 409', (await adm('PUT', `/restaurants/${id}`, { status: 'approved' })).s === 409);
  check('rechazar sin motivo → 400', (await adm('PUT', `/restaurants/${id}`, { status: 'rejected' })).s === 400);
  check('el panel abre el documento', (await adm('GET', `/documents/${docs[0].id}`)).buf.equals(pdf));
  const now = (await get()).documents;
  await adm('PUT', `/documents/${now[0].id}`, { status: 'rejected', note: 'No se lee' });
  await adm('PUT', `/restaurants/${id}`, { status: 'rejected', note: 'Sube la licencia otra vez' });
  check('el dueño ve el motivo', (await get()).status === 'rejected' && (await get()).statusNote === 'Sube la licencia otra vez' && (await get()).documents[0].note === 'No se lee' && !(await get()).checklist.documents);
  check('sin corregir no se reenvía', (await ana('POST', `/${id}/submit`)).s === 400);
  await doc('license', pdf, '2035-01-01');
  check('corregido, se reenvía', (await ana('POST', `/${id}/submit`)).b.restaurant?.status === 'pending');
  for (const d of (await get()).documents) await adm('PUT', `/documents/${d.id}`, { status: 'approved' });
  check('aprobado', (await adm('PUT', `/restaurants/${id}`, { status: 'approved' })).b.restaurant.status === 'approved');
  check('cambiar la descripción no obliga a revisar', (await put({ description: 'Nueva' })).b.restaurant.status === 'approved');
  check('borrar uno ya publicado → 409', (await ana('DELETE', `/${id}`)).s === 409);
  check('cambiar el titular sí obliga a revisar', (await put({ legalName: 'Otra Persona' })).b.restaurant.status === 'pending');
  await adm('PUT', `/restaurants/${id}`, { status: 'approved' });
  check('comisión propia y vuelta a la del plan', (await adm('PUT', `/restaurants/${id}`, { commission: 12 })).b.restaurant.commission === 12 && (await adm('PUT', `/restaurants/${id}`, { commission: null })).b.restaurant.commission === 25);
  await adm('PUT', `/restaurants/${id}`, { status: 'suspended', note: 'Quejas' });
  check('suspendido: no puede cambiar nada', (await put({ description: 'x' })).s === 403 && (await get()).status === 'suspended');

  // ── Configuración ──
  check('moneda inventada → 400', (await adm('PUT', '/countries/GB', { currency: 'XXZ' })).s === 400);
  check('tasa de Venezuela', (await adm('PUT', '/countries/VE', { rate: 250.5 })).b.country.rate === 250.5 && (await call('GET', '/api/app/bootstrap', null, TA)).b.countries.find(c => c.code === 'VE').rate === 250.5);
  check('tasa 0 → 400', (await adm('PUT', '/countries/VE', { rate: 0 })).s === 400);
  check('Reino Unido a libras', (await adm('PUT', '/countries/GB', { price_currency: 'GBP', currency: 'GBP' })).b.country.rate === 1);
  check('moneda de un país con platos → 409', (await adm('PUT', '/countries/ES', { price_currency: 'USD', currency: 'USD' })).s === 409);
  check('tipo de comida nuevo y repetido', (await adm('POST', '/categories', { name: 'Arepas', icon: '🫓' })).s === 201 && (await adm('POST', '/categories', { name: 'Arepas' })).s === 409);
  check('plan: cambiar comisión', (await adm('PUT', '/plans/1', { commission: 20 })).s === 200 && (await get()).commission === 20);

  // ── Horario en la hora local del negocio (viernes 20:00–02:00) ──
  process.env.DELIVERY_DB = path.join(DIR, 'otra.db');
  const R = createRequire(import.meta.url)('../restaurants.js');
  const h = [{ day: 4, open: '20:00', close: '02:00' }, { day: 6, open: '22:00', close: '01:00' }];
  const at = (iso, tz = 'Europe/Madrid') => R.inHours(h, tz, Date.parse(iso));
  check('viernes 21:00 abierto, 19:59 cerrado', at('2026-12-18T20:00Z') && !at('2026-12-18T18:59Z'));
  check('sábado 01:59 abierto, 02:00 cerrado', at('2026-12-19T00:59Z') && !at('2026-12-19T01:00Z'));
  check('domingo noche → lunes 00:30 abierto', at('2026-12-20T23:30Z') && !at('2026-12-21T00:30Z'));
  check('la misma hora en Caracas', !at('2026-12-18T20:00Z', 'America/Caracas') && at('2026-12-19T01:00Z', 'America/Caracas'));

  // ── Cuenta eliminada ──
  check('interno sin secreto → 403', (await call('POST', '/api/internal/forget-user', { userId: ANA })).s === 403);
  check('se borra el negocio', (await call('POST', '/api/internal/forget-user', { userId: ANA }, null, { 'x-internal-secret': SECRET })).b.restaurants === 1 && (await ana('GET', '')).b.restaurants.length === 0);
  check('y todos sus archivos', list('private').length === 0 && list('public').length === 0, [list('private'), list('public')]);
  check('el de Bea sigue', (await bea('GET', '')).b.restaurants.length === 1);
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
