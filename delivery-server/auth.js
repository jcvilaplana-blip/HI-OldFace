/**
 * auth — quién llama:
 *   · App: el mismo token de sesión de OldFace que usa el servidor RTC (<userId>.<exp>.<hmac> con RTC_SECRET).
 *   · Panel: ADMIN_EMAIL / ADMIN_PASSWORD del .env → token firmado propio de 12 h (o lo pide el /admin de OldFace para abrirlo dentro).
 *   · Servicios propios: cabecera x-internal-secret.
 */
const crypto = require('crypto');
const { limit } = require('./util');

const RTC_SECRET = process.env.RTC_SECRET || '';
const PANEL_KEY = crypto.createHash('sha256').update(`delivery-panel:${RTC_SECRET}:${process.env.ADMIN_PASSWORD || ''}`).digest();
const TTL = 12 * 3600_000;

const safeEq = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && crypto.timingSafeEqual(x, y); };
const sameSecret = (a, b) => crypto.timingSafeEqual(crypto.createHash('sha256').update(String(a)).digest(), crypto.createHash('sha256').update(String(b)).digest());
const bearer = (req) => String(req.headers.authorization || '').replace(/^Bearer\s+/i, '');

function verifyAppToken(token) {
  const [userId, exp, sig, extra] = String(token || '').split('.');
  if (!RTC_SECRET || !sig || extra !== undefined || !/^[A-Za-z0-9_-]{1,64}$/.test(userId)) return null;
  const good = crypto.createHmac('sha256', RTC_SECRET).update(`${userId}.${exp}`).digest('base64url');
  return safeEq(sig, good) && Number(exp) * 1000 > Date.now() ? userId : null;
}
function appAuth(req, res, next) {
  req.userId = verifyAppToken(bearer(req));
  if (!req.userId) return res.status(401).json({ error: 'Sesión no válida, vuelve a iniciar sesión en OldFace' });
  next();
}

const sign = (s) => crypto.createHmac('sha256', PANEL_KEY).update(s).digest('base64url');
const panelToken = () => { const exp = String(Date.now() + TTL); return `${exp}.${sign(exp)}`; };
function verifyPanelToken(token) {
  const [exp, sig] = String(token || '').split('.');
  return !!(RTC_SECRET && process.env.ADMIN_PASSWORD && exp && sig && safeEq(sig, sign(exp)) && Number(exp) > Date.now());
}
function adminLogin(req, res) {
  const email = String(process.env.ADMIN_EMAIL || '').trim().toLowerCase(), pass = process.env.ADMIN_PASSWORD || '';
  if (!RTC_SECRET || !email || !pass) return res.status(503).json({ error: 'Acceso de administrador no configurado' });
  if (!limit('admin-login', 20, 10 * 60_000)) return res.status(429).json({ error: 'Demasiados intentos. Espera unos minutos.' });
  const okEmail = sameSecret(String(req.body?.email || '').trim().toLowerCase(), email), okPass = sameSecret(req.body?.password || '', pass);
  if (!okEmail || !okPass) return res.status(401).json({ error: 'Email o contraseña incorrectos' });
  res.json({ token: panelToken() });
}
function adminAuth(req, res, next) {
  if (!verifyPanelToken(bearer(req))) return res.status(401).json({ error: 'Sesión caducada, vuelve a entrar' });
  next();
}
function internalAuth(req, res, next) {
  if (!RTC_SECRET || !safeEq(req.headers['x-internal-secret'] || '', RTC_SECRET)) return res.status(403).json({ error: 'Prohibido' });
  next();
}
module.exports = { verifyAppToken, appAuth, adminLogin, adminAuth, internalAuth, panelToken, verifyPanelToken };
