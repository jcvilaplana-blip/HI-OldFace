/**
 * db — base de datos de Comida a domicilio (node:sqlite, como el taxi): aplica schema.sql al arrancar y carga los
 * datos iniciales una sola vez. Helpers: all/get/run, tx (transacción), getSetting/setSetting, now.
 */
const fs = require('fs');
const path = require('path');
const { DatabaseSync } = require('node:sqlite');

const DB_FILE = process.env.DELIVERY_DB || path.join(__dirname, 'data', 'delivery.db');
fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
require('./supabase').bootSync(DB_FILE);   // deja delivery.db al día ANTES de abrirla (sin DELIVERY_SUPABASE_HOST no hace nada)

const db = new DatabaseSync(DB_FILE);
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;');
db.exec(fs.readFileSync(path.join(__dirname, 'schema.sql'), 'utf8'));

const now = () => Date.now();
const all = (sql, ...p) => db.prepare(sql).all(...p);
const get = (sql, ...p) => db.prepare(sql).get(...p);
const run = (sql, ...p) => db.prepare(sql).run(...p);
/** Ejecuta fn dentro de una transacción (todo o nada) */
function tx(fn) {
  db.exec('BEGIN IMMEDIATE');
  try { const r = fn(); db.exec('COMMIT'); return r; }
  catch (e) { try { db.exec('ROLLBACK'); } catch { /* ya cerrada */ } throw e; }
}
function getSetting(key, fallback = null) {
  const row = get('SELECT value FROM settings WHERE key = ?', key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}
const setSetting = (key, value) => run(`INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`, key, JSON.stringify(value), now());

// ── Datos iniciales (todo se cambia después en el panel) ─────────────────────
// Europa en euros y América del Norte en dólares (pedido 2026-12-17). Venezuela: precios en dólares, el cliente los ve en
// bolívares con la tasa del panel. El resto, preparado pero desactivado.
const EUROPE = [['ES', 'España', '+34', 40.42, -3.7], ['PT', 'Portugal', '+351', 39.4, -8.2], ['FR', 'Francia', '+33', 46.6, 2.4], ['IT', 'Italia', '+39', 42.8, 12.5],
  ['DE', 'Alemania', '+49', 51.2, 10.4], ['GB', 'Reino Unido', '+44', 54, -2.5], ['IE', 'Irlanda', '+353', 53.2, -8], ['BE', 'Bélgica', '+32', 50.6, 4.7],
  ['NL', 'Países Bajos', '+31', 52.2, 5.3], ['LU', 'Luxemburgo', '+352', 49.8, 6.1], ['CH', 'Suiza', '+41', 46.8, 8.2], ['AT', 'Austria', '+43', 47.6, 14.1],
  ['AD', 'Andorra', '+376', 42.5, 1.5], ['PL', 'Polonia', '+48', 52.1, 19.4], ['RO', 'Rumanía', '+40', 45.9, 25], ['GR', 'Grecia', '+30', 39.1, 22]];
const OTHERS = [['US', 'Estados Unidos', 'USD', 'USD', '+1', 39.8, -98.6, 1], ['CA', 'Canadá', 'USD', 'USD', '+1', 56, -96, 1], ['MX', 'México', 'USD', 'USD', '+52', 23.6, -102.5, 1],
  ['VE', 'Venezuela', 'USD', 'VES', '+58', 6.4, -66.6, 1], ['DO', 'República Dominicana', 'DOP', 'DOP', '+1', 18.7, -70.2, 0], ['CO', 'Colombia', 'COP', 'COP', '+57', 4.6, -74.1, 0],
  ['EC', 'Ecuador', 'USD', 'USD', '+593', -1.8, -78.2, 0], ['PE', 'Perú', 'PEN', 'PEN', '+51', -9.2, -75, 0], ['AR', 'Argentina', 'ARS', 'ARS', '+54', -38.4, -63.6, 0],
  ['CL', 'Chile', 'CLP', 'CLP', '+56', -35.7, -71.5, 0]];
const CATEGORIES = [['Hamburguesas', '🍔'], ['Pizza', '🍕'], ['Pollo', '🍗'], ['Kebab', '🥙'], ['Sushi', '🍣'], ['China', '🥡'], ['Española', '🥘'], ['Italiana', '🍝'],
  ['Mexicana', '🌮'], ['Venezolana', '🫓'], ['Latina', '🍛'], ['Asiática', '🍜'], ['Carnes y parrilla', '🥩'], ['Pescado y marisco', '🦐'], ['Saludable', '🥗'],
  ['Vegetariana', '🥦'], ['Bocadillos', '🥪'], ['Desayunos', '🥐'], ['Postres', '🍰'], ['Helados', '🍦'], ['Café', '☕'], ['Bebidas', '🥤']];
const DOC_TYPES = [
  ['restaurant', 'license', 'Licencia del negocio', 'Copia de la licencia de apertura o de actividad', 1, 1],
  ['restaurant', 'exterior', 'Foto del exterior', 'La fachada, con el nombre del negocio a la vista', 1, 0],
  ['restaurant', 'identity', 'Documento de identidad del titular', 'DNI, NIE o pasaporte', 1, 1],
  ['restaurant', 'tax', 'Alta fiscal del negocio', 'Documento con el número fiscal', 0, 0],
  ['restaurant', 'health', 'Registro sanitario', 'Si tu país lo exige', 0, 1],
  ['rider', 'identity', 'Documento de identidad o permiso de conducir', 'Las dos caras en la misma foto o PDF', 1, 1],
  ['rider', 'insurance', 'Seguro al día', 'Recibo o póliza en vigor', 1, 1],
  ['rider', 'vehicle_papers', 'Documentación del vehículo', 'Permiso de circulación', 1, 0],
  ['rider', 'photo', 'Foto tuya', 'De frente y con buena luz', 1, 0],
  ['rider', 'vehicle_photo', 'Foto del vehículo', 'Con la matrícula a la vista', 1, 0],
];

function seed() {
  if (getSetting('seeded')) return;
  tx(() => {
    const country = (c, i) => run(`INSERT OR IGNORE INTO countries (code, name, price_currency, currency, rate, phone_code, lat, lng, zoom, active, sort_order, card, mobile_pay)
      VALUES (?,?,?,?,?,?,?,?,5,?,?,?,?)`, c[0], c[1], c[2], c[3], c[2] === c[3] ? 1 : null, c[4], c[5], c[6], c[7], i, c[2] === c[3] && ['EUR', 'USD'].includes(c[3]) ? 1 : 0, c[0] === 'VE' ? 1 : 0);
    EUROPE.forEach(([code, name, phone, lat, lng], i) => country([code, name, 'EUR', 'EUR', phone, lat, lng, 1], i));
    OTHERS.forEach((c, i) => country(c, EUROPE.length + i));
    CATEGORIES.forEach(([n, ic], i) => run('INSERT OR IGNORE INTO categories (name, icon, sort_order) VALUES (?,?,?)', n, ic, i));
    DOC_TYPES.forEach(([o, k, n, h, r, e], i) => run('INSERT OR IGNORE INTO document_types (owner, key, name, help, required, has_expiry, sort_order) VALUES (?,?,?,?,?,?,?)', o, k, n, h, r, e, i));
    run("INSERT INTO plans (name, perks, price_eur, price_usd, commission, featured, sort_order) VALUES ('Básico', 'Sin cuota: solo pagas una comisión por pedido', 0, 0, 25, 0, 0)");
    run("INSERT INTO plans (name, perks, price_eur, price_usd, commission, featured, sort_order) VALUES ('Destacado', 'Menos comisión y tu negocio sale entre los destacados', 4900, 4900, 15, 1, 1)");
    setSetting('app', { name: 'Comida a domicilio', maintenance: false, acceptMinutes: 10, searchKm: 6, offerSeconds: 40, minPayout: 1000, riderDebt: 10000, supportEmail: 'contacto@oldface.app' });
    setSetting('seeded', true);
  });
}
seed();

module.exports = { db, all, get, run, tx, now, getSetting, setSetting, DB_FILE };
