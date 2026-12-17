// Copia de Comida a domicilio en Supabase (supabase.js) contra un Postgres de verdad en memoria (PGlite): primera subida,
// cambios fila a fila, posición de los riders sin copias, datos del banco cifrados, restaurar delivery.db y Supabase caído.
// Nunca toca el Supabase de producción.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const sb = createRequire(import.meta.url)('../supabase.js');
let pass = 0, fail = 0;
const ok = (name, cond, extra) => { cond ? pass++ : fail++; console.log(`${cond ? 'OK   ' : 'FALLO'} ${name}${cond ? '' : ' → ' + String(extra ?? '').slice(0, 400)}`); };
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const waitFor = async (fn, ms = 10000) => { const t0 = Date.now(); while (Date.now() - t0 < ms) { if (await fn()) return true; await sleep(150); } return false; };

ok('sin DELIVERY_SUPABASE_HOST está apagado', sb.configFrom({}).enabled === false);
{
  const db = new DatabaseSync(':memory:');
  db.exec(fs.readFileSync(path.join(ROOT, 'schema.sql'), 'utf8'));
  const meta = sb.describe(db);
  ok('todas las tablas tienen clave primaria', meta.length === db.prepare("SELECT count(*) n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'").get().n, meta.length);
  db.close();
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'oldface-dlv-sb-')), DBF = path.join(dir, 'delivery.db'), PORT = 3993, PGPORT = 3992, B = `http://127.0.0.1:${PORT}/delivery`;
const pg = await PGlite.create();
await pg.exec('create schema delivery');   // en Supabase lo crea el administrador; el usuario propio solo entra en él
let gate = new PGLiteSocketServer({ db: pg, port: PGPORT, host: '127.0.0.1', maxConnections: 5 });
await gate.start();
const rows = async (q, p) => (await pg.query(q, p)).rows, count = async (t) => Number((await rows(`select count(*) n from delivery.${t}`))[0].n);
const SB = { DELIVERY_SUPABASE_HOST: '127.0.0.1', DELIVERY_SUPABASE_PORT: String(PGPORT), DELIVERY_SUPABASE_USER: 'postgres', DELIVERY_SUPABASE_PASSWORD: 'clave-de-prueba', DELIVERY_SUPABASE_SSL: 'off', DELIVERY_SUPABASE_FLUSH_MS: '200' };
let srv = null, log = '';
async function startSrv(extra = {}) {
  log = '';
  srv = spawn(process.execPath, ['server.js'], { cwd: ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ENV_FILE: path.join(dir, 'no.env'), DELIVERY_DB: DBF, DELIVERY_PORT: String(PORT), RTC_SECRET: 's', OLDFACE_API_URL: '', STRIPE_SECRET_KEY: '', ...SB, ...extra } });
  srv.stdout.on('data', d => { log += d; }); srv.stderr.on('data', d => { log += d; });
  for (let i = 0; i < 200; i++) { try { if ((await fetch(`${B}/health`)).ok) return true; } catch { /* arrancando */ } await sleep(150); }
  return false;
}
const stopSrv = async () => { if (!srv) return; const s = srv; srv = null; s.kill(); await new Promise(r => s.once('exit', r)); };
const local = () => { const d = new DatabaseSync(DBF); d.exec('PRAGMA busy_timeout = 5000; PRAGMA foreign_keys = ON;'); return d; };
const checkCmd = () => new Promise(r => { const c = spawn(process.execPath, ['supabase.js', 'check', DBF], { cwd: ROOT, env: { ...process.env, ENV_FILE: path.join(dir, 'no.env'), ...SB } }); c.on('exit', code => r(code === 0)); });

try {
  ok('arranca con Supabase', await startSrv(), log);
  ok('crea las mismas tablas', /\[delivery·supabase\] sqlite:/.test(log), log);
  const d = local(), tables = d.prepare("SELECT count(*) n FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%' AND name <> '_sync_log'").get().n;
  ok(`las ${tables} tablas están en Postgres`, Number((await rows("select count(*) n from pg_tables where schemaname = 'delivery'"))[0].n) === tables);
  ok('RLS activado en todas', (await rows("select relname from pg_class c join pg_namespace n on n.oid = c.relnamespace where n.nspname = 'delivery' and c.relkind = 'r' and not c.relrowsecurity")).length === 0);
  ok('relaciones entre tablas creadas', (await rows("select count(*) n from pg_constraint c join pg_namespace n on n.oid = c.connamespace where n.nspname = 'delivery' and contype = 'f'"))[0].n >= 20);
  ok('datos iniciales subidos', await waitFor(async () => await count('countries') === d.prepare('SELECT count(*) n FROM countries').get().n && await count('settings') > 0));

  const t = Date.now(), ins = (sql, ...p) => Number(d.prepare(sql).run(...p).lastInsertRowid);
  const rest = ins("INSERT INTO restaurants (owner_id, name, kind, country, lat, lng, created_at, updated_at) VALUES ('u1', 'Casa Ana', 'cafe', 'ES', 38.541678912345678, -3.3012345678912345, ?, ?)", t, t);
  const gone = ins("INSERT INTO restaurants (owner_id, name, kind, country, created_at, updated_at) VALUES ('u2', 'Borrado', 'cafe', 'ES', ?, ?)", t, t);
  const rid = ins("INSERT INTO riders (user_id, name, phone, city, country, vehicle, status, lat, lng, created_at, updated_at) VALUES ('r1', 'Rita', '611222333', 'X', 'ES', 'bike', 'approved', 38, -3, ?, ?)", t, t);
  d.prepare("INSERT INTO ledger (owner_type, owner_id, currency, amount, kind, at) VALUES ('restaurant', ?, 'EUR', 500, 'adjust', ?), ('restaurant', ?, 'EUR', 900, 'adjust', ?)").run(gone, t, rest, t);
  d.prepare("INSERT INTO payout_accounts (owner_type, owner_id, method, data, hint, updated_at) VALUES ('restaurant', ?, 'iban', 'v1:cifrado', '•••• 1332', ?)").run(rest, t);
  ok('altas nuevas llegan', await waitFor(async () => await count('restaurants') === 2 && await count('ledger') === 2 && await count('payout_accounts') === 1));
  d.prepare("UPDATE restaurants SET name = 'Casa Ana II' WHERE id = ?").run(rest); d.prepare('DELETE FROM restaurants WHERE id = ?').run(gone);
  ok('cambios y borrados también', await waitFor(async () => { const r = await rows('select name from delivery.restaurants'); return r.length === 1 && r[0].name === 'Casa Ana II'; }));
  await waitFor(async () => d.prepare('SELECT count(*) n FROM _sync_log').get().n === 0);
  d.prepare('UPDATE riders SET lat = 39, lng = -4, loc_at = ? WHERE id = ?').run(t, rid);
  ok('mover al rider no apunta nada que subir', d.prepare('SELECT count(*) n FROM _sync_log').get().n === 0);
  d.prepare("UPDATE riders SET phone = '611000000' WHERE id = ?").run(rid);
  ok('otro cambio del rider sube la fila entera', await waitFor(async () => (await rows('select lat, phone from delivery.riders'))[0]?.lat === 39));
  ok('comprobación: todo coincide, con todos los decimales', await waitFor(checkCmd));
  const was = d.prepare('SELECT lat, lng FROM restaurants WHERE id = ?').get(rest);
  d.close(); await stopSrv();

  for (const f of ['', '-wal', '-shm']) fs.rmSync(DBF + f, { force: true });
  ok('arranca sin delivery.db', await startSrv(), log);
  ok('restaurada desde Supabase', /restaurada desde Supabase/.test(log), log);
  const d1 = local();
  ok('negocio, rider, saldo y datos del banco de vuelta', JSON.stringify(d1.prepare('SELECT lat, lng FROM restaurants WHERE id = ?').get(rest)) === JSON.stringify(was) && d1.prepare('SELECT phone FROM riders WHERE id = ?').get(rid)?.phone === '611000000' && d1.prepare("SELECT sum(amount) n FROM ledger WHERE owner_id = ?").get(rest).n === 900 && d1.prepare('SELECT data FROM payout_accounts').get().data === 'v1:cifrado');
  const next = Number(d1.prepare("INSERT INTO restaurants (owner_id, name, kind, country, created_at, updated_at) VALUES ('u3', 'Nuevo', 'cafe', 'ES', ?, ?)").run(t, t).lastInsertRowid);
  ok('un negocio nuevo no hereda el número (ni el saldo) de uno borrado', next > gone, `${next} / ${gone}`);
  ok('no se siembran los datos iniciales otra vez', d1.prepare('SELECT count(*) n FROM plans').get().n === 2);
  await waitFor(async () => await count('restaurants') === 2);
  d1.close(); await stopSrv();

  await gate.stop();
  ok('con Supabase caído arranca igual', await startSrv(), log);
  ok('avisa sin enseñar la contraseña', /No se pudo sincronizar/.test(log) && !log.includes('clave-de-prueba'), log);
  const d2 = local();
  d2.prepare("UPDATE restaurants SET city = 'Sin Supabase' WHERE id = ?").run(rest);
  await sleep(500);
  ok('el cambio queda apuntado', d2.prepare('SELECT count(*) n FROM _sync_log').get().n > 0);
  d2.close(); await stopSrv();
  gate = new PGLiteSocketServer({ db: pg, port: PGPORT, host: '127.0.0.1', maxConnections: 5 });
  await gate.start();
  ok('al volver, lo pendiente se sube (aunque mande Supabase)', await startSrv({ DELIVERY_SUPABASE_SOURCE: 'supabase' }) && (await rows('select city from delivery.restaurants where id = $1', [rest]))[0].city === 'Sin Supabase', log);
  ok('todo coincide', await waitFor(checkCmd));
} catch (e) { fail++; console.error('ERROR', e, log.slice(-1500)); } finally {
  await stopSrv();
  await gate.stop().catch(() => {}); await pg.close().catch(() => {});
  await sleep(300);
  try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* Windows tarda en soltarla */ }
}
console.log(`\n${pass} OK · ${fail} fallos`);
process.exit(fail ? 1 : 0);
