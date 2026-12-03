// Invitar a contactos a un directo en marcha (2026-12-03): GET /directos/:id/invitable y POST /directos/:id/invite.
// Comprueba los accesos no autorizados (sin token, otro usuario, directo ajeno), que solo se invita a contactos que
// ya pueden ver ese directo, el límite de una invitación cada 10 minutos y los datos que no valen.
// Uso: node test/live-invite.test.mjs (desde frontend/backend)
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-invite-'));
fs.mkdirSync(path.join(DIR, 'data'));
fs.mkdirSync(path.join(DIR, 'uploads'));
for (const d of ['ai', 'db', 'payments', 'social']) fs.cpSync(path.join(SRC, d), path.join(DIR, d), { recursive: true });
fs.copyFileSync(path.join(SRC, 'server.js'), path.join(DIR, 'server.js'));
fs.copyFileSync(path.join(SRC, 'admin.html'), path.join(DIR, 'admin.html'));

const id = (n) => `user_3462000000${n}`;
const ph = (n) => `+3462000000${n}`;
const [A, B, C, D] = [1, 2, 3, 4].map(id);   // Ana emite; Bea y Carlos son sus contactos; David no
const write = (f, v) => fs.writeFileSync(path.join(DIR, 'data', f), JSON.stringify(v));
const NAMES = { 1: 'Ana', 2: 'Bea', 3: 'Carlos', 4: 'David' };
write('users.json', Object.fromEntries([1, 2, 3, 4].map(n => [ph(n), { userId: id(n), name: NAMES[n], phone: ph(n), email: `u${n}@x.com` }])));
write('user_contacts.json', { [A]: [B, C], [B]: [A], [C]: [A] });
const live = (x) => ({ title: 'Directo', description: '', scheduledAt: null, contacts: [], price: 0, createdAt: Date.now(), viewerCount: 0, ...x });
write('directos.json', {
  dl: live({ id: 'dl', creatorId: A, visibility: 'contacts', status: 'live' }),            // Bea y Carlos
  dsel: live({ id: 'dsel', creatorId: A, visibility: 'contacts', contacts: [B], status: 'live' }), // solo Bea
  doff: live({ id: 'doff', creatorId: A, visibility: 'contacts', status: 'scheduled' }),
  dbea: live({ id: 'dbea', creatorId: B, visibility: 'public', status: 'live' }),
});

const SECRET = 'test-secret';
const token = (uid) => { const exp = Math.floor(Date.now() / 1000) + 3600; return `${uid}.${exp}.${crypto.createHmac('sha256', SECRET).update(`${uid}.${exp}`).digest('base64url')}`; };
const PORT = 3993, BASE = `http://127.0.0.1:${PORT}`;
const env = { ...process.env, PORT, RTC_SECRET: SECRET, NODE_PATH: path.join(SRC, 'node_modules'), ADMIN_EMAIL: 'a@x.com', ADMIN_PASSWORD: 'pw',
              AUTH_MODE: 'exigir', DB_SOURCE: 'off', FFMPEG_PATH: 'none', AI_MEDIA: 'off' };
delete env.RTC_INTERNAL_URL; delete env.DB_HOST;
const srv = spawn(process.execPath, ['server.js'], { cwd: DIR, env, stdio: ['ignore', 'pipe', 'pipe'] });
let log = ''; srv.stdout.on('data', d => log += d); srv.stderr.on('data', d => log += d);

let ok = 0, fail = 0;
const check = (name, cond, extra = '') => { cond ? ok++ : fail++; console.log(`${cond ? 'OK ' : 'FALLO'}  ${name}${cond ? '' : '  ' + extra}`); };
const call = async (method, p, body, headers = {}) => {
  const r = await fetch(BASE + p, { method, headers: { 'Content-Type': 'application/json', ...headers }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: await r.json().catch(() => ({})) };
};
const as = (uid) => ({ Authorization: `Bearer ${token(uid)}` });
const invitable = (dir, uid) => call('GET', `/directos/${dir}/invitable?userId=${uid}`, null, as(uid));
const invite = (dir, uid, userIds) => call('POST', `/directos/${dir}/invite`, { userId: uid, userIds }, as(uid));

try {
  for (let i = 0; i < 60; i++) { try { await fetch(`${BASE}/health`); break; } catch { await new Promise(r => setTimeout(r, 300)); } }

  // ── Sin permiso ──
  check('invitable sin token → 401', (await call('GET', `/directos/dl/invitable?userId=${A}`)).status === 401);
  check('invite sin token → 401', (await call('POST', '/directos/dl/invite', { userId: A, userIds: [B] })).status === 401);
  const cross = await call('GET', `/directos/dl/invitable?userId=${A}`, null, as(B));
  check('invitable con el userId de Ana pero token de Bea → sin la lista de Ana', cross.status >= 400 && !cross.body.contacts, `${cross.status} ${JSON.stringify(cross.body)}`);
  check('Bea no puede invitar al directo de Ana → 404', (await invite('dl', B, [C])).status === 404);
  check('Carlos no ve los contactos del directo de Ana → 404', (await invitable('dl', C)).status === 404);
  check('directo que no existe → 404', (await invitable('nada', A)).status === 404);

  // ── Lista de contactos invitables ──
  const l1 = (await invitable('dl', A)).body.contacts || [];
  check('directo de contactos: Bea y Carlos (no David ni ella misma)', l1.map(x => x.userId).sort().join() === [B, C].sort().join(), JSON.stringify(l1));
  check('la lista trae el nombre y no el teléfono', l1.every(x => x.name && !('phone' in x)));
  const l2 = (await invitable('dsel', A)).body.contacts || [];
  check('directo solo para Bea: solo Bea', l2.map(x => x.userId).join() === B, JSON.stringify(l2));

  // ── Invitar ──
  check('sin contactos → 400', (await invite('dl', A, [])).status === 400);
  check('más de 50 → 400', (await invite('dl', A, Array.from({ length: 51 }, (_, i) => `u${i}`))).status === 400);
  check('directo que no está en marcha → 400', (await invite('doff', A, [B])).status === 400);
  const r1 = await invite('dl', A, [B, D, A, 'nadie']);
  check('solo se invita a Bea (David no es contacto, Ana es ella misma)', r1.status === 200 && r1.body.sent === 1, JSON.stringify(r1));
  check('dos veces seguidas: no se repite', (await invite('dl', A, [B])).body.sent === 0);
  check('la lista marca a Bea como invitada', ((await invitable('dl', A)).body.contacts || []).find(x => x.userId === B)?.invited === true);
  check('Carlos en el directo solo para Bea: no se le invita', (await invite('dsel', A, [C])).body.sent === 0);
  check('Carlos en el directo de contactos: sí', (await invite('dl', A, [C])).body.sent === 1);
  check('en los registros no sale ningún token', !log.includes(token(A).split('.')[2]));
} catch (e) {
  fail++; console.log('ERROR', e);
} finally {
  srv.kill();
  console.log(`\n${ok} OK · ${fail} fallos`);
  if (fail) console.log(log.slice(-2000));
  process.exitCode = fail ? 1 : 0;
}
