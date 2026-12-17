// Entrar en la cuenta: el código solo va al email de la cuenta; cambiar el email pide sesión y código; panel de soporte.
// Uso: npm test (desde frontend/backend). Arranca la API con datos de prueba y un servidor de correo falso.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-login-'));
for (const d of ['data', 'uploads']) fs.mkdirSync(path.join(DIR, d));
for (const d of ['ai', 'db', 'payments', 'social']) fs.cpSync(path.join(SRC, d), path.join(DIR, d), { recursive: true });
for (const f of ['server.js', 'admin.html']) fs.copyFileSync(path.join(SRC, f), path.join(DIR, f));
const ANA = 'user_34600000001', LUIS = 'user_34600000002';
fs.writeFileSync(path.join(DIR, 'data', 'users.json'), JSON.stringify({
  '+34600000001': { userId: ANA, name: 'Ana', phone: '+34600000001', email: 'Ana@Correo.com' },
  '+34600000002': { userId: LUIS, name: 'Luis', phone: '+34600000002' },     // cuenta antigua, sin email
}));

// Correo falso: guarda a quién va y el código
const mails = [];
const smtp = net.createServer(sock => {
  let data = null, to = '', buf = '';
  sock.write('220 prueba\r\n');
  sock.on('error', () => {});
  sock.on('data', chunk => {
    buf += chunk;
    for (let i; (i = buf.indexOf('\r\n')) >= 0;) {
      const line = buf.slice(0, i); buf = buf.slice(i + 2);
      if (data !== null) {
        if (line === '.') { mails.push({ to, code: (data.match(/OldFace es: (\d{6})/) || [])[1] || null }); data = null; sock.write('250 ok\r\n'); } else data += line + '\n';
      } else if (/^EHLO/i.test(line)) sock.write('250-prueba\r\n250 AUTH PLAIN\r\n');
      else if (/^AUTH/i.test(line)) sock.write('235 ok\r\n');
      else if (/^RCPT/i.test(line)) { to = line.match(/<(.+)>/)[1].toLowerCase(); sock.write('250 ok\r\n'); }
      else if (/^DATA/i.test(line)) { data = ''; sock.write('354 sigue\r\n'); }
      else if (/^QUIT/i.test(line)) { sock.end('221 adios\r\n'); }
      else sock.write('250 ok\r\n');
    }
  });
});
await new Promise(r => smtp.listen(0, '127.0.0.1', r));

const PORT = 3900 + Math.floor(Math.random() * 90), SECRET = 'test-secret', BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT, RTC_SECRET: SECRET, NODE_PATH: path.join(SRC, 'node_modules'), ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw', DB_SOURCE: 'off', DB_HOST: '',
  SMTP_HOST: '127.0.0.1', SMTP_PORT: String(smtp.address().port), SMTP_USER: 'u@x.com', SMTP_PASS: 'x', SMTP_FROM: 'u@x.com' };
let log = '';
const srv = spawn(process.execPath, ['server.js'], { cwd: DIR, env });
srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
let ok = 0, bad = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : bad++; console.log(`${cond ? 'OK  ' : 'FALLO'} ${name} ${cond ? '' : extra}`); };
const call = async (method, p, body, headers = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const as = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return { Authorization: `Bearer ${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}` }; };
const send = (phone, email) => call('POST', '/send-otp', { phone, email });
const verify = (phone, code, x) => call('POST', '/verify-otp', { phone, code, ...x });
const last = () => mails[mails.length - 1];
const wrong = (code) => (code === '111111' ? '222222' : '111111');

try {
  for (let i = 0; i < 50; i++) { try { await fetch(`${BASE}/health`); break; } catch { await new Promise(r => setTimeout(r, 200)); } }

  // Entrar en la cuenta de otro con mi email
  let r = await send('+34600000001', 'ladron@malo.com');
  check('email que no es el de la cuenta → 403', r.status === 403 && r.body.code === 'other-email');
  check('la pista no enseña el email entero', r.body.hint === 'a•••@c•••.com' && !/correo/i.test(JSON.stringify(r.body)), JSON.stringify(r.body));
  for (const p of ['600000001', '34600000001', '0034600000001', '+34 600-000-001', '+34.600.000.001', '(+34) 600000001', '34-600-000-001', '+34+600000001'])
    check(`…tampoco escribiendo el teléfono así: ${p}`, (await send(p, 'ladron@malo.com')).status === 403);
  check('cuenta sin email: no vale uno cualquiera → 403', (await send('+34600000002', 'ladron@malo.com')).body.code === 'no-email');
  check('no ha salido ningún correo', mails.length === 0);
  for (const e of ['x', 'a@b', 'ana@correo.com,ladron@malo.com', 'ana@correo.com <ladron@malo.com>', { a: 1 }, ['ana@correo.com', 'ladron@malo.com']])
    check(`email raro ${JSON.stringify(e)} → no se envía`, (await send('+34600000001', e)).status >= 400);
  check('sigue sin salir ningún correo', mails.length === 0);

  // Entrar bien
  r = await send('600 000 001', ' ANA@correo.com ');
  check('con su email (mayúsculas y espacios dan igual) → enviado', r.status === 200 && mails.length === 1 && last().to === 'ana@correo.com' && /^\d{6}$/.test(last().code));
  check('código malo → 400', (await verify('+34600000001', wrong(last().code))).status === 400);
  r = await verify('+34600000001', last().code);
  check('código bueno → su sesión', r.status === 200 && r.body.userId === ANA && r.body.rtcToken.startsWith(`${ANA}.`) && r.body.user.name === 'Ana');
  check('el mismo código no vale dos veces', (await verify('+34600000001', last().code)).status === 400);
  await send('+34600000003', 'nuevo@correo.com');
  r = await verify('+34600000003', last().code, { name: 'Nueva' });
  check('cuenta nueva: entra y guarda su email', r.body.user?.email === 'nuevo@correo.com' && r.body.user?.name === 'Nueva');
  check('…y ya solo vale ese email', (await send('+34600000003', 'otro@correo.com')).status === 403);

  // Adivinar el código
  await send('+34600000001', 'ana@correo.com');
  let good = last().code;
  for (let i = 0; i < 3; i++) await verify('+34600000001', wrong(good));
  check('tras 3 fallos ni el bueno vale', (await verify('+34600000001', good)).status === 400);
  let sends = 0;
  while (sends < 10 && (await send('+34600000001', 'ana@correo.com')).status === 200) { sends++; for (let i = 0; i < 4; i++) await verify('+34600000001', wrong(last().code)); }
  check('el límite de códigos por hora no se reinicia al fallar', sends === 4, `(${sends})`);

  // Cambiar el email
  check('cambiar email sin sesión → 401', (await call('POST', '/account/email', { email: 'l@x.com', userId: LUIS })).status === 401 && (await call('PUT', '/account/email', { code: '1', userId: LUIS })).status === 401 && (await call('GET', `/account/email?userId=${LUIS}`)).status === 401);
  check('cada uno ve solo el suyo', (await call('GET', '/account/email', null, as(ANA))).body.email === 'ana@correo.com' && (await call('GET', `/account/email?userId=${ANA}`, null, as(LUIS))).body.email === null);
  r = await call('POST', '/account/email', { email: 'luis@correo.com' }, as(LUIS));
  check('Luis pide cambiarlo: el código va al nuevo', r.status === 200 && last().to === 'luis@correo.com');
  good = last().code;
  check('sin confirmar no cambia', (await call('GET', '/account/email', null, as(LUIS))).body.email === null);
  check('el código de Luis no le vale a Ana', (await call('PUT', '/account/email', { code: good }, as(ANA))).status === 400);
  check('código malo → 400', (await call('PUT', '/account/email', { code: wrong(good) }, as(LUIS))).status === 400);
  check('código bueno → cambiado', (await call('PUT', '/account/email', { code: good }, as(LUIS))).body.email === 'luis@correo.com');
  check('no vale dos veces', (await call('PUT', '/account/email', { code: good }, as(LUIS))).status === 400);
  check('ahora Luis puede entrar con él', (await send('+34600000002', 'luis@correo.com')).status === 200);
  const old = last().code;

  // Soporte
  const admin = { 'x-admin-token': (await call('POST', '/admin/login', { email: 'a@x.com', password: 'pw' })).body.token };
  const url = `/admin/users/${encodeURIComponent('+34600000002')}/email`;
  check('panel sin ser administrador → 401', (await call('PUT', url, { email: 'l2@correo.com' })).status === 401 && (await call('PUT', url, { email: 'l2@correo.com' }, as(LUIS))).status === 401);
  check('panel: email no válido → 400', (await call('PUT', url, { email: 'nada' }, admin)).status === 400);
  check('panel: cambia el email', (await call('PUT', url, { email: 'l2@correo.com' }, admin)).status === 200);
  check('el código pedido antes del cambio ya no vale', (await verify('+34600000002', old)).status === 400);
  for (let i = 0; i < 20 && !mails.some(m => !m.code); i++) await new Promise(x => setTimeout(x, 50));
  check('se avisa al email anterior', mails.some(m => !m.code && m.to === 'luis@correo.com'));
  log = log.split('\n').filter(l => !/ PUT \/admin\/users\//.test(l)).join('\n');   // las rutas del panel llevan el teléfono en la dirección (ya era así)
  check('ni emails ni teléfonos ni códigos en el registro', !/correo\.com|34600000|malo\.com/.test(log) && !mails.some(m => m.code && log.includes(m.code)), log.split('\n').filter(l => /correo\.com|34600000/.test(l)).slice(0, 3).join(' | '));
} catch (e) { bad++; console.error('FALLO', e, log.slice(-1500)); } finally { srv.kill(); smtp.close(); }
console.log(`\n${ok} OK · ${bad} fallos`);
process.exit(bad ? 1 : 0);
