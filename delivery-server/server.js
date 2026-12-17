/**
 * OldFace Comida a domicilio — servidor propio (servicio systemd, independiente del taxi).
 *
 *   /delivery/api/app/…       común (token de sesión de OldFace)
 *   /delivery/api/shop/…      clientes: restaurantes cerca, direcciones y pedidos (token de sesión de OldFace)
 *   /delivery/api/business/…  panel del restaurante (token de sesión de OldFace)
 *   /delivery/api/rider/…     app Riders OldFace (token de sesión de OldFace)
 *   /delivery/api/admin/…     panel de administración · su página, en /delivery/admin/
 *   /delivery/api/internal/…  solo para la API de OldFace (secreto interno)
 *   /delivery/files/…         fotos públicas (platos, logos). Los documentos NUNCA salen por aquí
 *   /delivery/socket.io       tiempo real: pedidos y cambios de los negocios
 *   /delivery/health          estado
 *
 * Configuración: el mismo .env del backend de OldFace (ENV_FILE) — RTC_SECRET, ADMIN_EMAIL, ADMIN_PASSWORD, OLDFACE_API_URL,
 * DELIVERY_SUPABASE_* (copia de la base de datos), PHOTON_URL, STRIPE_SECRET_KEY, STRIPE_PUBLISHABLE_KEY (pago con tarjeta) y DELIVERY_PORT (4200).
 */
const path = require('path');
require('dotenv').config({ path: process.env.ENV_FILE || path.join(__dirname, '..', 'frontend', 'backend', '.env') });

const http = require('http');
const express = require('express');
const cors = require('cors');
const { db, all, DB_FILE } = require('./db');
const { appAuth, internalAuth, panelToken } = require('./auth');
const files = require('./files');
const R = require('./restaurants');
const shop = require('./shop');
const orders = require('./orders');
const riders = require('./riders');
const pay = require('./pay');
const reviews = require('./reviews');
const support = require('./support');
const realtime = require('./realtime');
const supabase = require('./supabase');

const PORT = Number(process.env.DELIVERY_PORT || 4200);
const app = express();
app.disable('x-powered-by');
app.use(cors());
const json = express.json({ limit: '1mb' });   // las subidas (fotos, documentos) llegan en binario y no pasan por aquí

app.get('/delivery/health', (_req, res) => res.json({ ok: true, service: 'oldface-delivery', uptime: Math.round(process.uptime()) }));
app.use('/delivery/api/admin', json, require('./routes/admin'));
app.use('/delivery/api/app', appAuth, json, require('./routes/app'));
app.use('/delivery/api/shop', appAuth, json, require('./routes/shop'));
app.use('/delivery/api/business', appAuth, json, require('./routes/business'));
app.use('/delivery/api/rider', appAuth, json, require('./routes/rider'));
/** Cuenta de OldFace eliminada: se borran sus negocios (con fotos y documentos), su ficha de rider, sus direcciones y sus datos en los pedidos */
app.post('/delivery/api/internal/forget-user', internalAuth, json, (req, res) => {
  const userId = String(req.body?.userId || '');
  const list = all('SELECT * FROM restaurants WHERE owner_id = ?', userId);
  list.forEach(R.destroy);
  if (userId) { support.forgetUser(userId); reviews.forgetUser(userId); pay.forgetUser(userId); shop.forgetUser(userId); riders.forgetUser(userId); }
  res.json({ success: true, restaurants: list.length });
});
/** El /admin de OldFace abre este panel dentro del suyo: pide aquí la sesión, sin volver a escribir la contraseña */
app.post('/delivery/api/internal/panel-token', internalAuth, (_req, res) => res.json({ token: panelToken() }));
app.use('/delivery/files', express.static(files.DIRS.public, { maxAge: '30d', immutable: true, index: false, setHeaders: (res) => res.set('X-Content-Type-Options', 'nosniff') }));
// El panel solo se puede abrir dentro del /admin de OldFace (DELIVERY_ADMIN_ORIGIN: otro origen, solo en desarrollo)
app.use('/delivery/admin', (_req, res, next) => { res.set('Content-Security-Policy', `frame-ancestors 'self' ${process.env.DELIVERY_ADMIN_ORIGIN || ''}`.trim()); next(); }, express.static(path.join(__dirname, 'public', 'admin')));

app.use((_req, res) => res.status(404).json({ error: 'No encontrado' }));
// eslint-disable-next-line no-unused-vars
app.use((e, _req, res, _next) => {
  if (res.headersSent) return res.end();
  if (e.type === 'entity.too.large') return res.status(413).json({ error: 'El archivo es demasiado grande (máximo 12 MB)' });
  if (e.type === 'entity.parse.failed') return res.status(400).json({ error: 'Datos no válidos' });
  if (e.expose && e.status) return res.status(e.status).json({ error: e.message, ...(e.extra || {}) });
  console.error('[delivery]', e.stack || e.message);
  res.status(500).json({ error: 'Error del servidor' });
});

const server = http.createServer(app);
realtime.init(server);
orders.start();
riders.start();
pay.start();
supabase.start(db, DB_FILE);   // copia continua de los cambios
server.listen(PORT, process.env.DELIVERY_HOST || '127.0.0.1', () => console.log(`[delivery] escuchando en ${PORT}`));
