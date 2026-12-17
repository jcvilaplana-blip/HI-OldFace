/**
 * OldFace Backend — Autenticación OTP, chats, estados, directos, encuestas y karaoke
 * (llamadas y tiempo real: servidor RTC propio en rtc-server/, sin servicios de terceros)
 * Persistencia en disco: users, chats, mensajes y directos sobreviven reinicios
 */

require('dotenv').config({ path: require('path').join(__dirname, '.env') });
const express = require('express');
const cors    = require('cors');
const crypto  = require('crypto');
const path    = require('path');
const fs      = require('fs');

const app  = express();
const PORT = process.env.PORT || 3001;

// ════════════════════════════════════════════════════════════════
//  Persistencia en disco — JSON files en /data/
// ════════════════════════════════════════════════════════════════
const DATA_DIR    = path.join(__dirname, 'data');
const UPLOADS_DIR = path.join(__dirname, 'uploads');
if (!fs.existsSync(DATA_DIR))    fs.mkdirSync(DATA_DIR,    { recursive: true });
if (!fs.existsSync(UPLOADS_DIR)) fs.mkdirSync(UPLOADS_DIR, { recursive: true });

// Supabase: deja data/ al día ANTES de cargar y guarda cada cambio fila a fila (sin DB_HOST no hace nada) — db/index.js
const db = require('./db')({ dataDir: DATA_DIR });
// Copia de los archivos subidos (y los del taxi) en Supabase Storage, en segundo plano (sin STORAGE_KEY no hace nada)
require('./db/storage')({ dataDir: DATA_DIR, dirs: { backend: UPLOADS_DIR, taxi: process.env.STORAGE_TAXI_DIR, ...(process.env.STORAGE_DELIVERY_DIR ? { 'delivery-public': path.join(process.env.STORAGE_DELIVERY_DIR, 'public'), 'delivery-private': path.join(process.env.STORAGE_DELIVERY_DIR, 'private') } : {}) } });

function loadJSON(file, defaultValue = {}) {
  const filePath = path.join(DATA_DIR, file);
  try {
    if (fs.existsSync(filePath)) {
      return JSON.parse(fs.readFileSync(filePath, 'utf8'));
    }
  } catch (e) {
    console.warn(`[DB] Error cargando ${file}:`, e.message);
  }
  return defaultValue;
}

function saveJSON(file, data) {
  try {
    fs.writeFileSync(path.join(DATA_DIR, file), JSON.stringify(data, null, 2), 'utf8');
  } catch (e) {
    console.error(`[DB] Error guardando ${file}:`, e.message);
  }
  db.save(file, data);
}

// Cargar datos persistentes al arrancar
const _users    = loadJSON('users.json',    {});
const _chats    = loadJSON('chats.json',    {});
const _messages = loadJSON('messages.json', {});
const _directos = loadJSON('directos.json', {});
const _fcm      = loadJSON('fcm_tokens.json', {});
const _callLog  = loadJSON('call_log.json', {});
const _stories  = loadJSON('stories.json', []);
const _groups   = loadJSON('groups.json', {});
const _subs     = loadJSON('subscriptions.json', {});
const _polls         = loadJSON('poll_polls.json', {});
const _pollVotes     = loadJSON('poll_votes.json', {});
const _pollCats      = loadJSON('poll_categories.json', {});
const _pollProfiles  = loadJSON('poll_profiles.json', {});
const _karaokeSongs  = loadJSON('karaoke_songs.json', {});
const _karaokeRecs   = loadJSON('karaoke_recordings.json', {});
const _karaokeGenres = loadJSON('karaoke_genres.json', {});
const _karaokeBans   = loadJSON('karaoke_bans.json', {});
const _stickers      = loadJSON('stickers.json', {});

// Convertir a Map (operaciones en memoria, persistimos después de cada escritura)
const userStore    = new Map(Object.entries(_users));
const chatStore2   = new Map(Object.entries(_chats));
const messageStore = new Map(Object.entries(_messages));
const directoStore = new Map(Object.entries(_directos));
// userId → [{ token, deviceId, at }] (un usuario puede tener varios dispositivos vinculados).
// Formato antiguo: userId → "token" — se convierte al cargar.
const fcmStore     = new Map(Object.entries(_fcm).map(([uid, v]) => [uid,
  Array.isArray(v) ? v : (typeof v === 'string' && v ? [{ token: v, deviceId: null, at: Date.now() }] : [])]));
const MAX_DEVICE_TOKENS = 6;
const callLogStore = new Map(Object.entries(_callLog)); // userId → [calls]
let   storiesList  = Array.isArray(_stories) ? _stories : []; // array plano de stories
const groupStore   = new Map(Object.entries(_groups));  // groupId → group
const subStore     = new Map(Object.entries(_subs));    // userId → { plan, since }
const pollStore        = new Map(Object.entries(_polls));        // pollId → poll
const pollVoteStore    = new Map(Object.entries(_pollVotes));    // pollId → { userId: optionId }
const pollCatStore     = new Map(Object.entries(_pollCats));     // categoryId → category
const pollProfileStore = new Map(Object.entries(_pollProfiles)); // userId → { age, sex, postalCode, nationality }
const karaokeSongStore = new Map(Object.entries(_karaokeSongs)); // songId → { title, artist, audioUrl, coverUrl, lyrics, duration }
const karaokeRecStore  = new Map(Object.entries(_karaokeRecs));  // recId → { userId, songId, audioUrl, duration, createdAt }
const karaokeGenreStore = new Map(Object.entries(_karaokeGenres)); // genreId → { name, icon, createdAt }
const karaokeBanStore   = new Map(Object.entries(_karaokeBans));   // userId → { reason, at }
const stickerStore      = new Map(Object.entries(_stickers));      // userId → [url] (stickers creados por el usuario)
const saveStickers      = () => saveJSON('stickers.json', Object.fromEntries(stickerStore));

const saveUsers    = () => saveJSON('users.json',    Object.fromEntries(userStore));
const saveChats    = () => saveJSON('chats.json',    Object.fromEntries(chatStore2));
const saveMessages = () => saveJSON('messages.json', Object.fromEntries(messageStore));
const saveDirectos = () => saveJSON('directos.json', Object.fromEntries(directoStore));
const saveFcm      = () => saveJSON('fcm_tokens.json', Object.fromEntries(fcmStore));

// La app Riders OldFace usa la misma cuenta, pero sus avisos van aparte: si no, a los riders les llegarían ahí también los chats
const riderKey = (userId) => `riders:${userId}`;
/** Tokens de aviso de todos los dispositivos de un usuario */
const fcmTokensOf = (userId) => (fcmStore.get(String(userId || '')) || []).map(e => e.token).filter(Boolean);

/** Guardar el token de un dispositivo (sustituye el anterior del mismo dispositivo; quita el token de otras cuentas) */
function addFcmToken(userId, token, deviceId = null) {
  for (const [uid, list] of fcmStore) {
    const kept = list.filter(e => e.token !== token && !(deviceId && uid !== userId && e.deviceId === deviceId));
    if (kept.length !== list.length) fcmStore.set(uid, kept);
  }
  let list = (fcmStore.get(userId) || []).filter(e => e.token !== token && !(deviceId && e.deviceId === deviceId));
  list.push({ token, deviceId, at: Date.now() });
  if (list.length > MAX_DEVICE_TOKENS) list = list.slice(-MAX_DEVICE_TOKENS);
  fcmStore.set(userId, list);
  saveFcm();
}

function removeFcmToken(token) {
  for (const [uid, list] of fcmStore) {
    const kept = list.filter(e => e.token !== token);
    if (kept.length !== list.length) fcmStore.set(uid, kept);
  }
  saveFcm();
}

function removeDeviceTokens(userId, deviceId) {
  if (!deviceId) return;
  for (const key of [userId, riderKey(userId)]) {
    const list = fcmStore.get(key);
    if (list) fcmStore.set(key, list.filter(e => e.deviceId !== deviceId));
  }
  saveFcm();
}

// ── Preferencias de aviso por usuario (tono de mensaje) ──────────
const prefsStore = new Map(Object.entries(loadJSON('user_prefs.json', {})));   // userId → { messageTone }
const savePrefs  = () => saveJSON('user_prefs.json', Object.fromEntries(prefsStore));
const MESSAGE_TONES = ['clasico', 'campana', 'burbuja', 'cristal', 'suave', 'ninguno'];
/** Canal de Android y sonido del aviso de un mensaje según el tono que eligió el destinatario */
function messageChannelOf(userId) {
  const tone = prefsStore.get(userId)?.messageTone || 'clasico';
  if (tone === 'clasico') return { channelId: 'oldface_messages', sound: 'message_sound' };
  if (tone === 'ninguno') return { channelId: 'oldface_msg_ninguno', sound: null };
  return { channelId: `oldface_msg_${tone}`, sound: `msg_${tone}` };
}

/** Idioma de los avisos de un usuario (el de su dispositivo; español si no se sabe) */
const userLang = (userId) => (prefsStore.get(String(userId || ''))?.lang === 'en' ? 'en' : 'es');
const PUSH_TEXT = {
  es: {
    audio: '🎤 Te ha enviado una nota de voz', location: '📍 Te ha enviado su ubicación',
    live_location: '📍 Está compartiendo su ubicación en tiempo real', onceVideo: '① Te ha enviado un vídeo para ver una vez',
    oncePhoto: '① Te ha enviado una foto para ver una vez', image: '📷 Te ha enviado una foto', video: '🎥 Te ha enviado un vídeo',
    sticker: '🌟 Te ha enviado un sticker',
    gAudio: '🎤 Nota de voz', gLocation: '📍 Ubicación', gImage: '📷 Foto', gVideo: '🎥 Vídeo', gSticker: '🌟 Sticker',
    videoNote: '⭕ Te ha enviado una nota de vídeo', gVideoNote: '⭕ Nota de vídeo', urgent: '🔴 URGENTE',
    someone: 'Alguien', group: 'Grupo', isLive: (n) => `🔴 ${n} está en directo`, tapToWatch: 'Toca para verlo', liveInvite: (n) => `🔴 ${n} te invita a su directo`,
  },
  en: {
    audio: '🎤 Sent you a voice message', location: '📍 Sent you their location',
    live_location: '📍 Is sharing their live location', onceVideo: '① Sent you a video to view once',
    oncePhoto: '① Sent you a photo to view once', image: '📷 Sent you a photo', video: '🎥 Sent you a video',
    sticker: '🌟 Sent you a sticker',
    gAudio: '🎤 Voice message', gLocation: '📍 Location', gImage: '📷 Photo', gVideo: '🎥 Video', gSticker: '🌟 Sticker',
    videoNote: '⭕ Sent you a video note', gVideoNote: '⭕ Video note', urgent: '🔴 URGENT',
    someone: 'Someone', group: 'Group', isLive: (n) => `🔴 ${n} is live`, tapToWatch: 'Tap to watch', liveInvite: (n) => `🔴 ${n} invites you to their live`,
  },
};
const pushText = (userId) => PUSH_TEXT[userLang(userId)];

/** Aviso con notificación a todos los dispositivos de un usuario. `message: true` → con su tono de mensaje;
 *  `urgent: true` → canal "Mensajes urgentes" (sonido de alarma: suena aunque el chat esté silenciado) */
function pushToUser(userId, title, body, data = {}, { message = false, urgent = false } = {}) {
  const tokens = fcmTokensOf(userId);
  const ch = urgent ? { channelId: 'oldface_urgent', sound: 'urgent_sound' }
           : message ? messageChannelOf(userId) : { channelId: 'oldface_messages', sound: 'message_sound' };
  // Mensajes: el total sin leer va en el aviso para la insignia del icono de la app (y la app lo recibe en data.badge)
  const badge = message ? unreadTotalOf(userId) : null;
  if (badge !== null) data = { ...data, badge };
  return Promise.all(tokens.map(t => sendFCMPush(t, title, body, data, ch.channelId, ch.sound, badge).catch(() => {})))
    .then(() => tokens.length);
}

/** Aviso solo de datos (llamadas, taxi) a todos los dispositivos de un usuario */
function dataToUser(userId, data = {}, ttlMs = 60000) {
  const tokens = fcmTokensOf(userId);
  return Promise.all(tokens.map(t => sendFCMData(t, data, ttlMs).catch(() => {}))).then(() => tokens.length);
}
const saveCallLog  = () => saveJSON('call_log.json',  Object.fromEntries(callLogStore));
const saveStories  = () => saveJSON('stories.json',   storiesList);
const saveGroups   = () => saveJSON('groups.json',    Object.fromEntries(groupStore));
const saveSubs     = () => saveJSON('subscriptions.json', Object.fromEntries(subStore));
const savePolls        = () => saveJSON('poll_polls.json',      Object.fromEntries(pollStore));
const savePollVotes    = () => saveJSON('poll_votes.json',      Object.fromEntries(pollVoteStore));
const savePollCats     = () => saveJSON('poll_categories.json', Object.fromEntries(pollCatStore));
const savePollProfiles = () => saveJSON('poll_profiles.json',   Object.fromEntries(pollProfileStore));
const saveKaraokeSongs = () => saveJSON('karaoke_songs.json',   Object.fromEntries(karaokeSongStore));
const saveKaraokeRecs  = () => saveJSON('karaoke_recordings.json', Object.fromEntries(karaokeRecStore));
const saveKaraokeGenres = () => saveJSON('karaoke_genres.json', Object.fromEntries(karaokeGenreStore));
const saveKaraokeBans   = () => saveJSON('karaoke_bans.json',   Object.fromEntries(karaokeBanStore));

console.log(`[DB] Usuarios: ${userStore.size} | Chats: ${chatStore2.size} | Directos: ${directoStore.size} | CallLog: ${callLogStore.size}`);

// ── CORS ──────────────────────────────────────────────────────────
app.use(cors({
  origin: (_origin, cb) => cb(null, true),
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  credentials: true,
}));
app.options('*', cors());
// El aviso de Stripe necesita el cuerpo tal cual llega para comprobar su firma (payments/live.js)
app.use(express.json({ limit: '20mb', verify: (req, _res, buf) => { if (req.url.includes('/payments/stripe/webhook')) req.rawBody = buf; } }));

// ── Rate limiting básico por IP ───────────────────────────────────
// Detrás de nginx/Apache/Passenger: la IP real viene en X-Forwarded-For (sin esto todos compartían el mismo cupo)
app.set('trust proxy', true);
const rateMap = new Map();
// Peticiones ligeras y frecuentes de la propia app que no cuentan para el límite (si fallan, se pierden avisos)
const RATE_FREE = /^\/(api\/)?(health|presence|register-fcm-token|messages\/[^/]+\/mark-read)\b/;
function rateLimit(ip, max = 300, windowMs = 60_000) {
  const now = Date.now();
  const entry = rateMap.get(ip) || { count: 0, start: now };
  if (now - entry.start > windowMs) { entry.count = 0; entry.start = now; }
  entry.count++;
  rateMap.set(ip, entry);
  return entry.count > max;
}
app.use((req, res, next) => {
  if (req.method === 'OPTIONS' || RATE_FREE.test(req.path)) return next();
  const ip = req.ip || req.socket?.remoteAddress;
  if (rateLimit(ip)) return res.status(429).json({ error: 'Demasiadas solicitudes' });
  next();
});

// ── Logging ───────────────────────────────────────────────────────
app.use((req, _res, next) => {
  console.log(`[${new Date().toISOString()}] ${req.method} ${req.path}`);
  next();
});

// ════════════════════════════════════════════════════════════════
//  OTP Store — solo en memoria (los OTPs no necesitan persistir)
// ════════════════════════════════════════════════════════════════
const otpStore = new Map();
setInterval(() => {
  const now = Date.now();
  for (const [phone, data] of otpStore.entries()) {
    if (data.expiry < now && now - data.firstSent > 3_600_000) otpStore.delete(phone);   // el límite de envíos dura una hora
  }
}, 60_000);

// ════════════════════════════════════════════════════════════════
//  FCM Push Notifications — Firebase Admin SDK (API v1)
// ════════════════════════════════════════════════════════════════

let _firebaseAdmin = null;

function getFirebaseAdmin() {
  if (_firebaseAdmin) return _firebaseAdmin;
  try {
    const admin = require('firebase-admin');
    if (admin.apps.length) { _firebaseAdmin = admin; return admin; }

    // Cargar service account desde archivo (recomendado) o desde variable de entorno
    const saPath = path.join(__dirname, 'firebase-service-account.json');
    if (fs.existsSync(saPath)) {
      const serviceAccount = JSON.parse(fs.readFileSync(saPath, 'utf8'));
      admin.initializeApp({ credential: admin.credential.cert(serviceAccount) });
      _firebaseAdmin = admin;
      console.log('[FCM] Firebase Admin inicializado con service account');
    } else {
      console.warn('[FCM] firebase-service-account.json no encontrado — push desactivado');
    }
  } catch (e) {
    console.warn('[FCM] Error inicializando Firebase Admin:', e.message);
  }
  return _firebaseAdmin;
}

/**
 * Envía push notification usando FCM API v1 (Firebase Admin SDK).
 * Requiere firebase-service-account.json en el directorio backend/.
 * Para obtenerlo: Firebase Console → Configuración → Cuentas de servicio
 *                 → Generar nueva clave privada → guardar como firebase-service-account.json
 */
async function sendFCMPush(fcmToken, title, body, data = {}, channelId = 'oldface_messages', sound = 'message_sound', badge = null) {
  if (!fcmToken) return;
  const admin = getFirebaseAdmin();
  if (!admin) return;

  try {
    // Convertir todos los valores de data a string (requerido por FCM)
    const dataStr = {};
    for (const [k, v] of Object.entries(data)) dataStr[k] = String(v);

    await admin.messaging().send({
      token: fcmToken,
      notification: { title, body },
      android: {
        priority: 'high',
        notification: {
          ...(sound ? { sound } : {}),
          channelId: channelId,
          priority:  'max',
          // Número que el lanzador de Android pone en el icono de la app (los que lo admiten)
          ...(badge !== null ? { notificationCount: badge } : {}),
        },
      },
      ...(badge !== null ? { apns: { payload: { aps: { badge } } } } : {}),
      data: dataStr,
    });
  } catch (e) {
    // Token expirado/inválido → eliminarlo
    if (e.code === 'messaging/registration-token-not-registered' ||
        e.code === 'messaging/invalid-registration-token') {
      removeFcmToken(fcmToken);
    } else {
      console.warn('[FCM] sendFCMPush error:', e.message);
    }
  }
}

/**
 * Aviso push SOLO de datos (sin bloque notification) y prioridad alta: lo recibe la app aunque esté cerrada
 * o el móvil en reposo, y es la app (OldFaceMessagingService) la que suena y abre la pantalla de llamada.
 */
async function sendFCMData(fcmToken, data = {}, ttlMs = 60000) {
  if (!fcmToken) return;
  const admin = getFirebaseAdmin();
  if (!admin) return;
  const dataStr = {};
  for (const [k, v] of Object.entries(data)) dataStr[k] = String(v ?? '');
  try {
    await admin.messaging().send({ token: fcmToken, android: { priority: 'high', ttl: ttlMs }, data: dataStr });
  } catch (e) {
    if (e.code === 'messaging/registration-token-not-registered' ||
        e.code === 'messaging/invalid-registration-token') {
      removeFcmToken(fcmToken);
    } else {
      console.warn('[FCM] sendFCMData error:', e.message);
    }
  }
}

// ── Token para el servidor RTC propio (rtc-server) ───────────────
// Formato: <userId>.<expSeg>.<hmac-sha256 base64url>, firmado con RTC_SECRET (compartido con rtc-server)
function signRtcToken(userId, ttlSec = 30 * 24 * 3600) {
  const secret = process.env.RTC_SECRET;
  if (!secret) return null;
  const exp = Math.floor(Date.now() / 1000) + ttlSec;
  const sig = crypto.createHmac('sha256', secret).update(`${userId}.${exp}`).digest('base64url');
  return `${userId}.${exp}.${sig}`;
}

// ── Helper ────────────────────────────────────────────────────────
function normalizePhone(phone) {
  const p = phone.trim().replace(/\s+/g, '');
  // Normalizar: 641872224 → +34641872224, 0034... → +34...
  if (p.startsWith('+')) return p;
  if (p.startsWith('0034')) return '+34' + p.slice(4);
  if (p.startsWith('34') && p.length === 11) return '+' + p;
  if (p.length === 9) return '+34' + p;
  return p;
}

// ── Router ────────────────────────────────────────────────────────
const router = express.Router();

/** GET /health */
router.get('/health', (_req, res) => {
  res.json({
    status: 'ok', service: 'OldFace API',
    ts: new Date().toISOString(),
    users: userStore.size, chats: chatStore2.size, directos: directoStore.size,
  });
});

// ════════════════════════════════════════════════════════════════
//  AUTH — OTP + registro
// ════════════════════════════════════════════════════════════════

// ── Nodemailer transporter ────────────────────────────────────────
function createMailTransporter() {
  const nodemailer = require('nodemailer');
  return nodemailer.createTransport({
    host: process.env.SMTP_HOST || 'smtp.gmail.com',
    port: parseInt(process.env.SMTP_PORT || '587'),
    secure: false,
    auth: {
      user: process.env.SMTP_USER,
      pass: process.env.SMTP_PASS,
    },
  });
}

async function sendOtpEmail(toEmail, code) {
  const transporter = createMailTransporter();
  const from = process.env.SMTP_FROM || process.env.SMTP_USER;
  await transporter.sendMail({
    from: `OldFace <${from}>`,
    to: toEmail,
    subject: `Tu código de verificación OldFace: ${code}`,
    html: `
      <div style="font-family:Arial,sans-serif;max-width:400px;margin:0 auto;padding:30px;background:#f8f9ff;border-radius:16px;">
        <div style="text-align:center;margin-bottom:24px;">
          <h1 style="color:#6366f1;font-size:28px;margin:0;">OldFace</h1>
          <p style="color:#888;margin:4px 0 0;">Conecta con quien más quieres</p>
        </div>
        <div style="background:white;border-radius:12px;padding:24px;text-align:center;">
          <p style="color:#444;margin:0 0 16px;">Tu código de verificación es:</p>
          <div style="font-size:40px;font-weight:bold;letter-spacing:8px;color:#6366f1;margin:16px 0;">${code}</div>
          <p style="color:#888;font-size:13px;margin:16px 0 0;">Válido durante 10 minutos. No compartas este código.</p>
        </div>
      </div>`,
    text: `Tu código de verificación OldFace es: ${code}. Válido 10 minutos.`,
  });
}

const validEmail = (v) => { const e = String(v || '').trim().toLowerCase(); return e.length <= 120 && /^[^\s@<>",;:]+@[^\s@<>",;:]+\.[^\s@<>",;:]+$/.test(e) ? e : null; };
const maskEmail = (e) => e.toLowerCase().replace(/^(.)[^@]*@(.).*(\.[^.]+)$/, '$1•••@$2•••$3');
const newOtp = () => String(crypto.randomInt(100000, 1000000));
/** Teléfono escrito al entrar → { phone, user }. La cuenta se busca por sus cifras: escrito de otra forma sigue siendo la misma */
function accountOf(raw) {
  const typed = String(raw).trim(), phone = normalizePhone((typed.startsWith('+') ? '+' : '') + typed.replace(/\D/g, ''));
  const user = findUserById(`user_${phone.replace(/\D/g, '')}`);
  return { phone: user?.phone || phone, user: user || null };
}

/** POST /send-otp — si la cuenta ya existe, el código solo se manda a SU email (si no, bastaría saber su teléfono para entrar) */
router.post('/send-otp', async (req, res) => {
  const { phone, email } = req.body || {};
  if (!phone || typeof phone !== 'string' || phone.trim().length < 8)
    return res.status(400).json({ error: 'Número de teléfono inválido' });

  const { phone: normalizedPhone, user: account } = accountOf(phone);

  const existing = otpStore.get(normalizedPhone);
  if (existing && existing.sendCount >= 5 && Date.now() - existing.firstSent < 3_600_000)
    return res.status(429).json({ error: 'Demasiados intentos. Espera una hora.' });

  const code = newOtp();
  const expiry = Date.now() + 10 * 60_000;

  // Enviar por email si está configurado y el usuario lo proporcionó
  const smtpUser = process.env.SMTP_USER;
  const smtpPass = process.env.SMTP_PASS;
  const toEmail  = validEmail(email);

  if (!toEmail)
    return res.status(400).json({ error: 'Introduce un email válido para recibir el código' });
  if (account && !account.email)
    return res.status(403).json({ code: 'no-email', error: 'Esta cuenta no tiene email guardado. Añádelo en Ajustes desde un móvil donde ya esté abierta, o escribe a contacto@oldface.app.' });
  if (account && account.email.toLowerCase() !== toEmail)
    return res.status(403).json({ code: 'other-email', hint: maskEmail(account.email), error: `Ese no es el email de esta cuenta. Usa el que guardaste: ${maskEmail(account.email)}. Si ya no lo tienes, escribe a contacto@oldface.app.` });

  if (!smtpUser || !smtpPass) {
    console.error('❌ SMTP no configurado (SMTP_USER/SMTP_PASS)');
    return res.status(503).json({ error: 'Servicio de correo no disponible. Inténtalo más tarde.' });
  }

  try {
    await sendOtpEmail(toEmail, code);
    console.log('✅ OTP enviado por email');
    otpStore.set(normalizedPhone, {
      code, expiry, attempts: 0, email: toEmail,   // al verificarlo se guarda en la cuenta (permisos de directos)
      sendCount: (existing?.sendCount || 0) + 1,
      firstSent: existing?.firstSent || Date.now(),
    });
    return res.json({ success: true, message: `Código enviado a ${toEmail}`, channel: 'email' });
  } catch (err) {
    console.error('❌ Email send error:', err.message);
    return res.status(500).json({ error: 'No se pudo enviar el email. Revisa la dirección o inténtalo más tarde.' });
  }
});

/** POST /verify-otp */
router.post('/verify-otp', async (req, res) => {
  const { phone, code, name, deviceId, deviceName, platform } = req.body || {};
  if (!phone || !code) return res.status(400).json({ error: 'Teléfono y código son requeridos' });

  const { phone: normalizedPhone, user: existingUser } = accountOf(phone);
  const entry = otpStore.get(normalizedPhone);

  if (!entry) return res.status(400).json({ error: 'No hay código activo. Solicita uno nuevo.' });
  if (Date.now() > entry.expiry) { return res.status(400).json({ error: 'Código expirado.' }); }

  // Validación local del código
  if (entry.attempts >= 3) return res.status(400).json({ error: 'Demasiados intentos incorrectos.' });   // sin borrarlo: el límite de envíos sigue contando
  if (entry.code !== String(code).trim()) {
    entry.attempts++;
    otpStore.set(normalizedPhone, entry);
    const r = 3 - entry.attempts;
    return res.status(400).json({ error: `Código incorrecto. ${r} intento${r !== 1 ? 's' : ''} restante${r !== 1 ? 's' : ''}.` });
  }

  otpStore.delete(normalizedPhone);
  if (existingUser && existingUser.email?.toLowerCase() !== entry.email)   // el email cambió después de pedir el código
    return res.status(403).json({ error: 'El email de esta cuenta ha cambiado. Solicita un código nuevo.' });

  const userId = `user_${normalizedPhone.replace(/\D/g, '')}`;
  const userData = {
    userId,
    name:         name?.trim() || existingUser?.name || 'Usuario',
    phone:        normalizedPhone,
    email:        entry.email || existingUser?.email || null,   // el que recibió el código
    avatar:       existingUser?.avatar || null,   // preservar avatar existente
    status:       existingUser?.status || null,   // preservar estado existente
    registeredAt: existingUser?.registeredAt || Date.now(),
    lastLogin:    Date.now(),
  };

  userStore.set(normalizedPhone, userData);
  saveUsers(); // ← persistir en disco

  // Este dispositivo aparece en "Dispositivos vinculados" (y deja de estar revocado si lo estaba)
  if (deviceId) touchDevice(userId, { deviceId: String(deviceId).slice(0, 64), name: deviceName, platform, via: 'login' });

  console.log('✅ Usuario verificado');
  return res.json({ success: true, verified: true, userId, user: userData, rtcToken: signRtcToken(userId) });
});

// ── Email de la cuenta: es la llave para entrar. Cambiarlo pide sesión y un código enviado al email nuevo ──
const emailChangeStore = new Map();   // userId → { email, code, expiry, attempts, sent: [ms] }
setInterval(() => { for (const [k, v] of emailChangeStore) if (Date.now() - v.sent[v.sent.length - 1] > 3_600_000) emailChangeStore.delete(k); }, 600_000);

/** Guarda el email de una cuenta y avisa al anterior */
function setAccountEmail(user, email) {
  const old = user.email;
  user.email = email;
  saveUsers();
  otpStore.delete(user.phone);
  if (!old || old.toLowerCase() === email || !process.env.SMTP_USER || !process.env.SMTP_PASS) return;
  const text = `El email de tu cuenta de OldFace ha cambiado a ${maskEmail(email)}. Desde ahora los códigos para entrar llegarán allí. Si no has sido tú, escribe enseguida a contacto@oldface.app.`;
  createMailTransporter().sendMail({ from: `OldFace <${process.env.SMTP_FROM || process.env.SMTP_USER}>`, to: old, subject: 'Ha cambiado el email de tu cuenta de OldFace', text })
    .catch(e => console.error('❌ Aviso de cambio de email:', e.message));
}

// Siempre con token válido, también con AUTH_MODE=registro
const emailSession = (req, res) => sessionUserId(req) || (res.status(401).json({ error: 'Sesión no válida. Vuelve a entrar en OldFace.' }), null);

/** GET /account/email — el email de mi cuenta */
router.get('/account/email', (req, res) => {
  const userId = emailSession(req, res);
  if (userId) res.json({ email: findUserById(userId)?.email || null });
});

/** POST /account/email { email } — manda un código al email nuevo */
router.post('/account/email', async (req, res) => {
  const userId = emailSession(req, res);
  if (!userId) return;
  const user = findUserById(userId), email = validEmail(req.body?.email);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  if (!email) return res.status(400).json({ error: 'Introduce un email válido para recibir el código' });
  if (user.email?.toLowerCase() === email) return res.status(409).json({ error: 'Ese ya es el email de tu cuenta' });
  const sent = (emailChangeStore.get(userId)?.sent || []).filter(t => Date.now() - t < 3_600_000);
  if (sent.length >= 5) return res.status(429).json({ error: 'Demasiados intentos. Espera una hora.' });
  if (!process.env.SMTP_USER || !process.env.SMTP_PASS) return res.status(503).json({ error: 'Servicio de correo no disponible. Inténtalo más tarde.' });
  const code = newOtp();
  emailChangeStore.set(userId, { email, code, expiry: Date.now() + 10 * 60_000, attempts: 0, sent: [...sent, Date.now()] });
  try { await sendOtpEmail(email, code); res.json({ success: true }); }
  catch (e) { console.error('❌ Email send error:', e.message); res.status(500).json({ error: 'No se pudo enviar el email. Revisa la dirección o inténtalo más tarde.' }); }
});

/** PUT /account/email { code } — confirma el código y cambia el email */
router.put('/account/email', (req, res) => {
  const userId = emailSession(req, res);
  if (!userId) return;
  const user = findUserById(userId), e = emailChangeStore.get(userId);
  if (!user || !e?.code || Date.now() > e.expiry) return res.status(400).json({ error: 'No hay código activo. Solicita uno nuevo.' });
  if (e.attempts >= 3) return res.status(400).json({ error: 'Demasiados intentos incorrectos. Solicita un código nuevo.' });
  if (e.code !== String(req.body?.code || '').trim()) { e.attempts++; return res.status(400).json({ error: 'Código incorrecto' }); }
  e.code = null;
  setAccountEmail(user, e.email);
  res.json({ success: true, email: user.email });
});

/** Avisa a usuarios conectados al servidor RTC (no bloquea; si falla, la app recurre al polling) */
function rtcEmit(to, event, data) {
  const url = process.env.RTC_INTERNAL_URL, secret = process.env.RTC_SECRET;
  if (!url || !secret) return;
  fetch(`${url}/rtc/internal/emit`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-internal-secret': secret },
    body: JSON.stringify({ to, event, data }),
    signal: AbortSignal.timeout(3000),
  }).catch(() => {});
}

/** Participantes de un chat (1 a 1 o grupo) */
function chatMembers(chatId) {
  return chatStore2.get(chatId)?.participants || chatId.replace(/^chat_/, '').split(/_(?=user_)/);
}

/**
 * Avisar al instante a los demás del chat de que algo cambió (leído, editado, eliminado, fijado, ubicación en
 * tiempo real…): la app vuelve a cargar los mensajes de ese chat en vez de esperar a su refresco de 5 s.
 */
function notifyChatUpdate(chatId, exceptUserId, reason) {
  for (const to of chatMembers(chatId)) if (to && to !== exceptUserId) rtcEmit(to, 'chat:update', { chatId, reason });
}

/** POST /rtc-token — token para el servidor RTC (sesiones iniciadas antes de existir rtcToken) */
router.post('/rtc-token', (req, res) => {
  const { userId, deviceId } = req.body || {};
  if (!userId || ![...userStore.values()].some(u => u.userId === userId))
    return res.status(404).json({ error: 'Usuario no encontrado' });
  // Con dispositivos registrados, solo uno de ellos puede renovar el token (si no, cualquiera que supiera el
  // userId podría sacar un token y vincular su ordenador a esa cuenta). Cuentas sin dispositivos: como antes.
  const devs = deviceStore.get(userId) || [];
  if (devs.length && (!deviceId || !devs.some(d => d.deviceId === deviceId) || revokedStore.has(deviceId)))
    return res.status(401).json({ error: 'Sesión no válida en este dispositivo. Vuelve a entrar.' });
  // Cuentas sin dispositivos registrados: solo con el token anterior de esa cuenta (aunque haya caducado, hasta
  // 90 días después). Antes bastaba con saber el userId para sacar una sesión ajena.
  if (!devs.length && !rtcTokenSignedFor(bearer(req), userId, 90 * 24 * 3600))
    return res.status(401).json({ error: 'Sesión no válida. Vuelve a entrar.' });
  const token = signRtcToken(userId);
  if (!token) return res.status(503).json({ error: 'RTC no configurado' });
  return res.json({ token });
});

/** POST /check-users — qué teléfonos tienen cuenta */
router.post('/check-users', (req, res) => {
  if (!authUser(req, res)) return;
  const { phones } = req.body || {};
  if (!Array.isArray(phones)) return res.status(400).json({ error: 'Se requiere array de teléfonos' });

  const registered = phones
    .map(p => normalizePhone(String(p)))
    .filter(p => userStore.has(p));

  return res.json({ registeredPhones: registered });
});

/** GET /find-user?phone= — buscar usuario por teléfono */
router.get('/find-user', (req, res) => {
  if (!authUser(req, res)) return;
  const { phone } = req.query;
  if (!phone) return res.status(400).json({ error: 'phone es requerido' });

  const normalized = normalizePhone(phone.trim());
  const found = userStore.get(normalized);

  if (!found) {
    // Intentar búsqueda sin prefijo
    for (const [key, val] of userStore.entries()) {
      const digitsKey = key.replace(/\D/g, '');
      const digitsQ   = normalized.replace(/\D/g, '');
      if (digitsKey.endsWith(digitsQ) || digitsQ.endsWith(digitsKey)) {
        return res.json({ userId: val.userId, name: val.name, phone: key });
      }
    }
    return res.status(404).json({ error: 'Usuario no encontrado en OldFace' });
  }

  return res.json({ userId: found.userId, name: found.name, phone: normalized });
});

/** GET /users — listar todos los usuarios (solo admin: incluye teléfonos) */
router.get('/users', (req, res, next) => adminAuth(req, res, next), (_req, res) => {
  const list = [...userStore.values()].map(u => ({ userId: u.userId, name: u.name, phone: u.phone }));
  return res.json({ users: list, count: list.length });
});

/** GET /find-user-by-id?userId= — buscar usuario por userId */
router.get('/find-user-by-id', (req, res) => {
  if (!authUser(req, res)) return;
  const { userId } = req.query;
  if (!userId) return res.status(400).json({ error: 'userId es requerido' });
  for (const u of userStore.values()) {
    if (u.userId === userId) return res.json({ userId: u.userId, name: u.name, phone: u.phone });
  }
  return res.status(404).json({ error: 'Usuario no encontrado' });
});

// ════════════════════════════════════════════════════════════════
//  FCM Token Registration
// ════════════════════════════════════════════════════════════════

/** POST /register-fcm-token — Guarda el token FCM del dispositivo para un usuario */
router.post('/register-fcm-token', (req, res) => {
  const { token, deviceId, app: from } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);   // si no, cualquiera recibiría los avisos de otra cuenta
  if (!userId) return;
  if (!token) return res.status(400).json({ error: 'userId y token son requeridos' });
  addFcmToken(from === 'riders' ? riderKey(userId) : String(userId), String(token), deviceId ? String(deviceId).slice(0, 64) : null);
  return res.json({ success: true });
});

/** POST /user/prefs — tono de mensaje del usuario (para el sonido de los avisos con la app cerrada) */
router.post('/user/prefs', (req, res) => {
  const { messageTone, lang, mediaAnalysis } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if ((messageTone !== undefined && !MESSAGE_TONES.includes(messageTone)) || (lang !== undefined && !['es', 'en'].includes(lang))
      || (mediaAnalysis !== undefined && typeof mediaAnalysis !== 'boolean'))
    return res.status(400).json({ error: 'datos no válidos' });
  const patch = {};
  if (messageTone !== undefined) patch.messageTone = messageTone;
  if (lang !== undefined) patch.lang = lang;   // idioma del dispositivo: los avisos se redactan en él
  if (mediaAnalysis !== undefined) patch.mediaAnalysis = mediaAnalysis;   // Willy analiza mis fotos, vídeos, audios y documentos
  prefsStore.set(String(userId), { ...(prefsStore.get(String(userId)) || {}), ...patch });
  savePrefs();
  if (mediaAnalysis === false) ai.forgetMedia(userId);   // se borra lo ya analizado de lo que envió
  return res.json({ success: true });
});

/** GET /user/prefs?userId= — preferencias propias que la app enseña en Ajustes */
router.get('/user/prefs', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const p = prefsStore.get(String(userId)) || {};
  return res.json({ mediaAnalysis: p.mediaAnalysis !== false });
});

// ════════════════════════════════════════════════════════════════
//  DISPOSITIVOS VINCULADOS — ordenador o tablet en la misma cuenta (QR + código, como WhatsApp Web)
//    1. El dispositivo nuevo pide un código: POST /link/start → muestra QR "oldface-link:<código>" y el código.
//    2. En el móvil (sesión iniciada): Ajustes → Dispositivos vinculados → escanear o escribir → POST /link/approve.
//    3. El nuevo pregunta cada 2 s GET /link/status/:linkId → recibe la sesión una sola vez.
//  Cada dispositivo tiene un deviceId propio (lo genera la app); "Cerrar sesión" en otro lo revoca.
// ════════════════════════════════════════════════════════════════
const _devices = loadJSON('devices.json', { byUser: {}, revoked: {} });
const deviceStore  = new Map(Object.entries(_devices.byUser || {}));   // userId → [{ deviceId, name, platform, linkedAt, lastSeen, via }]
const revokedStore = new Map(Object.entries(_devices.revoked || {}));  // deviceId → { userId, at }
const saveDevices  = () => saveJSON('devices.json', { byUser: Object.fromEntries(deviceStore), revoked: Object.fromEntries(revokedStore) });
const linkStore    = new Map();   // linkId → { code, name, platform, expiresAt, status, userId, deviceId }
const LINK_TTL_MS  = 3 * 60_000;
const LINK_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';   // sin 0/O ni 1/I para no confundirse al escribirlo

setInterval(() => {
  const now = Date.now();
  for (const [id, l] of linkStore) if (l.expiresAt + 60_000 < now) linkStore.delete(id);
}, 60_000);

/** Comprueba un token del servidor RTC (`<userId>.<exp>.<firma>`) y que sea de ese usuario */
function verifyRtcToken(token, userId) {
  const secret = process.env.RTC_SECRET;
  if (!secret || typeof token !== 'string') return false;
  const i = token.lastIndexOf('.'), j = token.lastIndexOf('.', i - 1);
  if (i < 0 || j < 0) return false;
  const uid = token.slice(0, j), exp = Number(token.slice(j + 1, i)), sig = token.slice(i + 1);
  if (uid !== userId || !(exp > Date.now() / 1000)) return false;
  const good = crypto.createHmac('sha256', secret).update(`${uid}.${exp}`).digest('base64url');
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}

/** Como verifyRtcToken, pero acepta un token caducado hace menos de `graceSec` (solo para renovarlo) */
function rtcTokenSignedFor(token, userId, graceSec) {
  const secret = process.env.RTC_SECRET;
  if (!secret || typeof token !== 'string') return false;
  const i = token.lastIndexOf('.'), j = token.lastIndexOf('.', i - 1);
  if (i < 0 || j < 0) return false;
  const uid = token.slice(0, j), exp = Number(token.slice(j + 1, i)), sig = token.slice(i + 1);
  if (uid !== userId || !(exp + graceSec > Date.now() / 1000)) return false;
  const good = crypto.createHmac('sha256', secret).update(`${uid}.${exp}`).digest('base64url');
  return sig.length === good.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(good));
}
const bearer = (req) => (req.get('authorization') || '').replace(/^Bearer\s+/i, '') || req.body?.rtcToken || '';

// ════════════════════════════════════════════════════════════════
//  SESIÓN OBLIGATORIA — la identidad sale del token, nunca del userId que manda la app
// ════════════════════════════════════════════════════════════════
// Cada petición de usuario lleva `Authorization: Bearer <rtcToken>`. Si además trae un userId/senderId (como hacen
// las apps), tiene que ser el del token. AUTH_MODE=registro es solo una salida de emergencia: acepta peticiones sin
// sesión (fiándose del userId, como antes) y las anota en el log. Por defecto se exigen.
const AUTH_ENFORCE = (process.env.AUTH_MODE || 'exigir') !== 'registro';

/** userId del token de la sesión (firmado, sin caducar y de una cuenta que existe), o null */
function sessionUserId(req) {
  if (req._sessionUid !== undefined) return req._sessionUid;
  const token = bearer(req);
  const j = token.lastIndexOf('.', token.lastIndexOf('.') - 1);
  const uid = j > 0 ? token.slice(0, j) : '';
  req._sessionUid = uid && verifyRtcToken(token, uid) && findUserById(uid) ? uid : null;
  return req._sessionUid;
}

/**
 * Usuario que hace la petición. `claimed` es el id que manda la app para sí misma (opcional): si no es el del token
 * → 403. Sin sesión → 401. Responde el error y devuelve null cuando no vale.
 */
function authUser(req, res, claimed) {
  const uid = sessionUserId(req);
  const want = claimed === undefined || claimed === null || claimed === '' ? null : String(claimed);
  if (uid) {
    if (want && want !== uid) { res.status(403).json({ error: 'No puedes actuar en nombre de otro usuario' }); return null; }
    return uid;
  }
  if (!AUTH_ENFORCE && want && findUserById(want)) {
    console.warn(`[auth] sin sesión: ${req.method} ${req.route?.path || req.path}`);
    return want;
  }
  res.status(401).json({ error: 'Sesión no válida. Vuelve a entrar en OldFace.' });
  return null;
}

/** ¿Pertenece el usuario al chat (1 a 1 o grupo)? */
const isChatMember = (chatId, uid) => !!uid && !!chatId && chatMembers(String(chatId)).includes(uid);

/** Petición de otro servicio propio (rtc-server, taxi) con el secreto interno */
function isInternalRequest(req) {
  const hdr = req.get('x-internal-secret') || '';
  const secret = process.env.RTC_SECRET || '';
  return !!secret && hdr.length === secret.length && crypto.timingSafeEqual(Buffer.from(hdr), Buffer.from(secret));
}

const cleanName = (s, def) => String(s || def).replace(/[\u0000-\u001f]/g, '').trim().slice(0, 60) || def;
const cleanPlatform = (p) => (['android', 'ios', 'web', 'desktop'].includes(p) ? p : 'web');

/** Alta o actualización de un dispositivo de un usuario (también al entrar con el código por email) */
function touchDevice(userId, { deviceId, name, platform, via }) {
  if (!userId || !deviceId) return;
  revokedStore.delete(deviceId);
  const list = deviceStore.get(userId) || [];
  const d = list.find(x => x.deviceId === deviceId);
  if (d) Object.assign(d, { name: cleanName(name, d.name), platform: cleanPlatform(platform || d.platform), lastSeen: Date.now() });
  else list.push({ deviceId, name: cleanName(name, 'Dispositivo'), platform: cleanPlatform(platform), linkedAt: Date.now(), lastSeen: Date.now(), via: via || 'login' });
  deviceStore.set(userId, list);
  saveDevices();
}

/** POST /link/start { deviceName, platform } — el dispositivo nuevo pide un código para vincularse */
router.post('/link/start', (req, res) => {
  const { deviceName, platform } = req.body || {};
  let code;
  do {
    code = Array.from(crypto.randomBytes(8), b => LINK_ALPHABET[b % LINK_ALPHABET.length]).join('');
  } while ([...linkStore.values()].some(l => l.code === code));
  const linkId = crypto.randomBytes(18).toString('base64url');
  const expiresAt = Date.now() + LINK_TTL_MS;
  linkStore.set(linkId, { code, name: cleanName(deviceName, 'Ordenador'), platform: cleanPlatform(platform), expiresAt, status: 'pending' });
  res.json({ linkId, code, expiresAt });
});

/** GET /link/status/:linkId — el dispositivo nuevo pregunta si ya lo han aprobado (la sesión se entrega una vez) */
router.get('/link/status/:linkId', (req, res) => {
  const l = linkStore.get(req.params.linkId);
  if (!l || (l.status === 'pending' && l.expiresAt < Date.now())) return res.json({ status: 'expired' });
  if (l.status !== 'approved') return res.json({ status: 'pending', expiresAt: l.expiresAt });
  linkStore.delete(req.params.linkId);
  const u = findUserById(l.userId);
  res.json({
    status: 'approved', deviceId: l.deviceId, rtcToken: signRtcToken(l.userId),
    user: { userId: l.userId, name: u?.name || 'Usuario', phone: u?.phone || '', avatar: u?.avatar || null, status: u?.status || null },
  });
});

/** POST /link/approve { userId, rtcToken, code } — el móvil con la sesión iniciada aprueba el código */
router.post('/link/approve', (req, res) => {
  const { userId, code } = req.body || {};
  if (!userId || !verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida. Vuelve a entrar en OldFace.' });
  const wanted = String(code || '').toUpperCase().replace(/^OLDFACE-LINK:/, '').replace(/[^A-Z0-9]/g, '');
  const entry = [...linkStore.entries()].find(([, l]) => l.code === wanted && l.status === 'pending');
  if (!entry || entry[1].expiresAt < Date.now()) return res.status(404).json({ error: 'Código no válido o caducado. Genera uno nuevo en el otro dispositivo.' });
  const [, l] = entry;
  l.status = 'approved';
  l.userId = userId;
  l.deviceId = `dev_${crypto.randomBytes(12).toString('base64url')}`;
  touchDevice(userId, { deviceId: l.deviceId, name: l.name, platform: l.platform, via: 'link' });
  res.json({ success: true, deviceName: l.name });
});

/** GET /devices/:userId — dispositivos con la sesión iniciada (Authorization: Bearer <rtcToken>) */
router.get('/devices/:userId', (req, res) => {
  const { userId } = req.params;
  if (!verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida' });
  res.json({ devices: (deviceStore.get(userId) || []).slice().sort((a, b) => b.lastSeen - a.lastSeen) });
});

/** DELETE /devices/:userId/:deviceId — cerrar la sesión de otro dispositivo */
router.delete('/devices/:userId/:deviceId', (req, res) => {
  const { userId, deviceId } = req.params;
  if (!verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida' });
  const list = deviceStore.get(userId) || [];
  if (!list.some(d => d.deviceId === deviceId)) return res.status(404).json({ error: 'Dispositivo no encontrado' });
  deviceStore.set(userId, list.filter(d => d.deviceId !== deviceId));
  revokedStore.set(deviceId, { userId, at: Date.now() });
  saveDevices();
  removeDeviceTokens(userId, deviceId);
  rtcEmit(userId, 'device:revoked', { deviceId });   // si está abierto, se cierra al momento
  res.json({ success: true });
});

/** POST /devices/heartbeat { userId, deviceId, deviceName, platform } — al abrir la app; dice si se cerró su sesión */
router.post('/devices/heartbeat', (req, res) => {
  const { userId, deviceId, deviceName, platform } = req.body || {};
  if (!userId || !deviceId) return res.status(400).json({ error: 'datos no válidos' });
  if (!verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida' });
  const rev = revokedStore.get(String(deviceId));
  if (rev && rev.userId === userId) return res.json({ revoked: true });
  touchDevice(String(userId), { deviceId: String(deviceId).slice(0, 64), name: deviceName, platform });
  res.json({ revoked: false });
});

/** POST /call-notification — Envía FCM push al destinatario cuando se inicia una llamada */
router.post('/call-notification', async (req, res) => {
  const { calleeId, callerName, callType, roomId } = req.body || {};
  const callerId = authUser(req, res, req.body?.callerId);
  if (!callerId) return;
  if (!calleeId) return res.status(400).json({ error: 'calleeId y callerId son requeridos' });
  if (hasBlocked(callerId, calleeId)) return res.status(403).json({ error: 'Has bloqueado a este contacto. Desbloquéalo para llamarle.' });
  if (hasBlocked(calleeId, callerId)) return res.json({ success: false, reason: 'no disponible' });   // no suena

  // Si el destinatario tiene la app abierta con el servidor RTC, recibe la invitación al instante
  rtcEmit(calleeId, 'signal', {
    from: callerId, fromName: callerName || callerId, type: 'call_invite', ts: Date.now(),
    payload: { callType: callType || 'voice', callerName: callerName || callerId, roomId: roomId || null },
  });

  if (!fcmTokensOf(calleeId).length) return res.json({ success: false, reason: 'sin token FCM para el destinatario' });

  // Solo datos: la app suena con el tono de llamada y abre la pantalla de llamada (también con la pantalla apagada)
  await dataToUser(calleeId, {
    type:       'call',
    callType:   callType === 'video' ? 'video' : 'voice',
    callerId,
    callerName: callerName || callerId,
    calleeId,
    roomId:     roomId || '',
    ts:         Date.now(), // la app descarta llamadas ya caducadas
  });
  return res.json({ success: true });
});

/** POST /call-cancel — quien llama colgó antes de que contestaran: deja de sonar en el móvil del destinatario */
router.post('/call-cancel', async (req, res) => {
  const { calleeId } = req.body || {};
  const callerId = authUser(req, res, req.body?.callerId);
  if (!callerId) return;
  if (!calleeId) return res.status(400).json({ error: 'calleeId y callerId son requeridos' });
  await dataToUser(calleeId, { type: 'call_cancel', callerId, ts: Date.now() });
  return res.json({ success: true });
});

/** POST /call-response — rechazo desde la pantalla de llamada nativa (la app puede estar cerrada, sin socket) */
router.post('/call-response', (req, res) => {
  const { callerId, calleeId, action } = req.body || {};
  if (!callerId || !calleeId || action !== 'reject') return res.status(400).json({ error: 'datos no válidos' });
  rtcEmit(callerId, 'signal', { from: calleeId, type: 'call_reject', ts: Date.now(), payload: {} });
  return res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  CHATS + MENSAJES
// ════════════════════════════════════════════════════════════════

/** POST /chats */
router.post('/chats', (req, res) => {
  const { userId2, name } = req.body || {};
  const userId1 = authUser(req, res, req.body?.userId1);   // quien abre el chat es siempre el de la sesión
  if (!userId1) return;
  if (!userId2) return res.status(400).json({ error: 'userId1 y userId2 son requeridos' });

  const chatId = `chat_${[userId1, userId2].sort().join('_')}`;
  if (!chatStore2.has(chatId)) {
    chatStore2.set(chatId, {
      id: chatId, participants: [userId1, userId2],
      name: name || 'Chat', createdAt: Date.now(),
      lastMessage: '', lastTime: Date.now(),
    });
    saveChats();
  }
  const chat = chatStore2.get(chatId);
  // Resolver el nombre del otro participante desde userStore para la respuesta
  const requesterId = userId1;
  const otherId2 = chat.participants.find(p => p !== requesterId);
  const otherUser2 = otherId2 ? [...userStore.values()].find(u => u.userId === otherId2) : null;
  let resolvedName = otherUser2?.name || chat.name || 'Usuario';
  if (resolvedName.startsWith('user_')) {
    resolvedName = otherUser2?.phone
      ? otherUser2.phone
      : '+' + resolvedName.replace(/^user_/, '');
  }
  return res.json({ ...chat, name: resolvedName, avatar: avatarFor(otherUser2, requesterId) });
});

/** Mensajes de un chat que ve el usuario (sin eliminados ni ocultos para él), en orden de llegada */
function visibleMsgsOf(chatId, uid) {
  return (messageStore.get(chatId) || [])
    .filter(m => !m.deleted && m.type !== 'deleted' && !(m.hiddenFor || []).includes(uid));
}

/** Mensajes de otros sin leer en un chat (solo se cuentan, no se mira su contenido) */
function unreadCountOf(chatId, uid) {
  return visibleMsgsOf(chatId, uid).filter(m => m.senderId !== uid && !(m.readBy || []).includes(uid)).length;
}

/** Total de mensajes sin leer del usuario en todos sus chats (insignia del icono de la app) */
function unreadTotalOf(uid) {
  let n = 0;
  for (const c of chatStore2.values()) if ((c.participants || []).includes(uid)) n += unreadCountOf(c.id, uid);
  return n;
}

/** Datos del último mensaje para la lista: de quién es, su tipo y si los demás lo han leído (✓✓) */
function lastInfoOf(c, uid) {
  const msgs = visibleMsgsOf(c.id, uid);
  const last = msgs[msgs.length - 1];
  if (!last) return { lastMessage: '' };   // chat vaciado o sin mensajes para este usuario
  const mine = last.senderId === uid;
  const others = (c.participants || []).filter(p => p !== uid);
  const readBy = last.readBy || [];
  return {
    // vista previa del último mensaje que ve ESTE usuario (no uno que vació, ocultó o le llegó de alguien bloqueado)
    lastMessage: (last.urgent ? '🔴 ' : '') + chatPreviewText(last.type || 'text', last.viewOnce ? '' : (last.text || ''), !!last.videoNote),
    lastFromMe: mine,
    lastType:   last.type || 'text',
    ...(mine ? { lastRead: others.length > 0 && others.every(p => readBy.includes(p)) } : {}),
  };
}

/** GET /chats?userId= — chats del usuario con sus mensajes sin leer (unread) y datos del último mensaje */
router.get('/chats', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const userChats = [...chatStore2.values()]
    .filter(c => c.participants.includes(userId))
    .map(c => ({ ...c, unread: unreadCountOf(c.id, userId), ...lastInfoOf(c, userId) }))
    .map(c => {
      if (c.isGroup) {
        // Enriquecer con memberNames actualizados desde groupStore
        const group = c.groupId ? groupStore.get(c.groupId) : null;
        const memberNames = group?.memberNames || {};
        // Si faltan nombres, resolverlos desde userStore ahora
        const enriched = { ...memberNames };
        for (const memberId of (c.participants || [])) {
          if (!enriched[memberId]) {
            const u = [...userStore.values()].find(u => u.userId === memberId);
            if (u) enriched[memberId] = u.name;
          }
        }
        return { ...c, name: group?.name || c.name, avatar: group?.avatar || null, memberNames: enriched };
      }
      // Chat contigo mismo ("Tú"): tu nombre de chat propio y tu foto
      if (isSelfChat(c)) return { ...c, self: true, name: 'Tú', avatar: findUserById(userId)?.avatar || null };
      // Chat 1-a-1: nombre y avatar del otro participante
      const otherId = c.participants.find(p => p !== userId);
      const otherUser = otherId ? [...userStore.values()].find(u => u.userId === otherId) : null;
      let displayName = otherUser?.name || c.name || 'Usuario';
      // Si el nombre sigue siendo un userId (user_XXXXX), usar el teléfono formateado
      if (displayName.startsWith('user_')) {
        displayName = otherUser?.phone
          ? otherUser.phone
          : '+' + displayName.replace(/^user_/, '');
      }
      return { ...c, name: displayName, avatar: avatarFor(otherUser, userId) };
    })
    .sort((a, b) => b.lastTime - a.lastTime);
  return res.json({ chats: userChats });
});

/** DELETE /chats/:chatId — elimina el chat y todos sus mensajes */
router.delete('/chats/:chatId', (req, res) => {
  const { chatId } = req.params;
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  if (!chatId) return res.status(400).json({ error: 'chatId requerido' });
  if (!isChatMember(chatId, uid)) return res.status(403).json({ error: 'No perteneces a este chat' });
  chatStore2.delete(chatId);
  messageStore.delete(chatId);
  saveChats();
  saveMessages();
  return res.json({ ok: true });
});

// ════════════════════════════════════════════════════════════════
//  SUBIDA DE ARCHIVOS — almacenamiento en disco, URL permanente
// ════════════════════════════════════════════════════════════════

/** POST /upload-file — convierte base64 → archivo binario en /uploads, devuelve URL */
router.post('/upload-file', (req, res) => {
  if (!authUser(req, res, req.body?.userId)) return;
  const { data, fileName } = req.body || {};
  if (!data || !fileName) return res.status(400).json({ error: 'data y fileName requeridos' });
  // Límite: 15 MB en base64 ≈ 11 MB real
  if (data.length > 15_000_000) return res.status(413).json({ error: 'Archivo demasiado grande (máx ~10MB)' });
  try {
    const matches = data.match(/^data:([^;]+);base64,(.+)$/s);
    if (!matches) return res.status(400).json({ error: 'Formato de datos inválido (se espera data URL)' });
    const buffer  = Buffer.from(matches[2], 'base64');
    const ext     = path.extname(fileName).replace(/[^a-zA-Z0-9.]/g, '').toLowerCase();
    const safeName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
    fs.writeFileSync(path.join(UPLOADS_DIR, safeName), buffer);
    console.log(`[upload-file] Guardado: ${safeName} (${buffer.length} bytes)`);
    return res.json({ url: `/files/${safeName}` });
  } catch (err) {
    console.error('[upload-file] Error:', err.message);
    return res.status(500).json({ error: 'Error al guardar el archivo' });
  }
});

/**
 * POST /chat/upload?userId= — foto, vídeo o audio del chat en binario (cuerpo = archivo, Content-Type = su tipo).
 * Los vídeos de la cámara superan el límite de /upload-file (base64 en JSON, ~10 MB).
 */
const CHAT_UPLOAD_EXT = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/gif': '.gif',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/3gpp': '.3gp', 'video/quicktime': '.mov',
  'audio/webm': '.webm', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg', 'audio/mpeg': '.mp3',
};

// ── Archivos dentro de los mensajes ──────────────────────────────────────────
// Antes las notas de voz, fotos y vídeos iban DENTRO del mensaje en base64 (data:…): un chat llegaba a pesar 16 MB
// y la app lo descargaba entero al abrirlo y cada 5 s. Ahora se guardan como archivo en /uploads y el mensaje
// lleva solo `/files/<nombre>` (también si una app antigua sigue mandando data:). Al arrancar se migran los antiguos.
const DATA_URL_RE = /^data:([\w.+-]+\/[\w.+-]+)(?:;[^,;]*)*;base64,/;

/** data:…;base64 → archivo en /uploads (nombre = huella del contenido: el mismo archivo no se guarda dos veces) */
function externalizeDataUrl(u) {
  if (typeof u !== 'string' || !u.startsWith('data:')) return u;
  const m = u.slice(0, 200).match(DATA_URL_RE);
  const ext = m && CHAT_UPLOAD_EXT[m[1].toLowerCase()];
  if (!ext) return u;
  try {
    const buf = Buffer.from(u.slice(u.indexOf(',') + 1), 'base64');
    const name = `m_${crypto.createHash('sha1').update(buf).digest('hex').slice(0, 24)}${ext}`;
    const file = path.join(UPLOADS_DIR, name);
    if (!fs.existsSync(file)) fs.writeFileSync(file, buf);
    return `/files/${name}`;
  } catch (e) {
    console.warn('[files] no se pudo guardar un data: como archivo:', e.message);
    return u;
  }
}

// Dirección pública de /files/ (p. ej. https://oldface.app/api/files/): PUBLIC_FILES_URL, la de los mensajes ya
// guardados o, si no hay ninguna, la de la primera petición que llegue
let filesBase = process.env.PUBLIC_FILES_URL ? process.env.PUBLIC_FILES_URL.replace(/\/?$/, '/') : '';
if (!filesBase) {
  outer: for (const list of messageStore.values()) {
    for (const m of list) {
      const hit = String(m.url || '').match(/^(https?:\/\/[^\s?#]+\/files\/)[\w.-]+$/);
      if (hit) { filesBase = hit[1]; break outer; }
    }
  }
}
app.use((req, _res, next) => {
  if (!filesBase && req.get('host')) filesBase = `${req.protocol}://${req.get('host')}${req.path.startsWith('/api/') ? '/api' : ''}/files/`;
  next();
});
/** `/files/x` → URL completa (la app la usa tal cual en <img>/<audio>, también dentro del APK) */
const absFileUrl = (u) => (typeof u === 'string' && u.startsWith('/files/') && filesBase ? filesBase + u.slice(7) : u);

/** Migración única: mensajes antiguos con data: → archivos */
(function migrateInlineMedia() {
  let n = 0;
  for (const list of messageStore.values()) {
    for (const m of list) {
      const url = externalizeDataUrl(m.url);
      if (url !== m.url) { m.url = url; n++; }
      if (m.replyTo?.url) {
        const r = externalizeDataUrl(m.replyTo.url);
        if (r !== m.replyTo.url) { m.replyTo.url = r; n++; }
      }
    }
  }
  if (n) { saveMessages(); console.log(`[files] ${n} archivos sacados de los mensajes (messages.json más ligero)`); }
})();

router.post('/chat/upload', express.raw({ type: () => true, limit: '150mb' }), (req, res) => {
  if (!authUser(req, res, req.query.userId)) return;
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = CHAT_UPLOAD_EXT[type];
  if (!ext) return res.status(415).json({ error: 'Formato no admitido' });
  if (!Buffer.isBuffer(req.body) || req.body.length < 100) return res.status(400).json({ error: 'Archivo vacío' });
  const safeName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
  try {
    fs.writeFileSync(path.join(UPLOADS_DIR, safeName), req.body);
    res.json({ url: `/files/${safeName}` });
  } catch (err) {
    console.error('[chat/upload] Error:', err.message);
    res.status(500).json({ error: 'Error al guardar el archivo' });
  }
});

// Grabaciones de directos (live_*): solo con enlace FIRMADO que caduca, y solo se le da a quien puede verlas
// (contacto del emisor y, si es de pago, con pase). Así no se pueden pasar ni descargar sin permiso.
const FILE_LINK_TTL = 6 * 3600;
const fileSig = (name, exp) => crypto.createHmac('sha256', `files:${process.env.RTC_SECRET || ''}`).update(`${name}:${exp}`).digest('base64url').slice(0, 32);
/** `/files/x?e=…&s=…` (válido FILE_LINK_TTL; redondeado a la hora para que el navegador lo guarde en caché) */
function signedFileUrl(name) {
  const exp = (Math.floor(Date.now() / 3_600_000) + 1) * 3600 + FILE_LINK_TTL;
  return absFileUrl(`/files/${name}?e=${exp}&s=${fileSig(name, exp)}`);
}
function validFileSig(name, e, s) {
  const exp = Number(e);
  if (!exp || exp < Date.now() / 1000 || typeof s !== 'string') return false;
  const want = fileSig(name, exp);
  return s.length === want.length && crypto.timingSafeEqual(Buffer.from(s), Buffer.from(want));
}

/** GET /files/:filename — sirve archivos subidos por los usuarios (los de directos, solo con enlace firmado) */
router.get('/files/:filename', (req, res) => {
  const safeName = path.basename(req.params.filename); // evita path traversal
  if (safeName.startsWith('live_') && !validFileSig(safeName, req.query.e, req.query.s))
    return res.status(403).json({ error: 'Enlace caducado o sin permiso' });
  const filePath = path.join(UPLOADS_DIR, safeName);
  if (!fs.existsSync(filePath)) return res.status(404).json({ error: 'Archivo no encontrado' });
  // Cada archivo tiene un nombre único que nunca se reutiliza: el móvil puede guardarlo y no volver a pedirlo
  // (los de directos van con enlace firmado y caducan: esos no se guardan)
  if (safeName.startsWith('live_')) return res.sendFile(filePath);
  res.sendFile(filePath, { cacheControl: false, headers: { 'Cache-Control': 'private, max-age=2592000, immutable' } });
});

/** Texto de la vista previa del chat (lista de chats) */
function chatPreviewText(type, text, videoNote = false) {
  if (videoNote) return '⭕ Nota de vídeo';
  return type === 'audio' ? '🎤 Nota de voz' : type === 'location' ? '📍 Ubicación'
       : type === 'live_location' ? '📍 Ubicación en tiempo real' : type === 'image' ? '📷 Foto'
       : type === 'video' ? '🎥 Vídeo' : type === 'sticker' ? '🌟 Sticker' : text;
}

/** Mensaje tal como se entrega a las apps: las fotos/vídeos "ver una vez" nunca llevan su URL (se pide con /open) */
function publicMsg(m) {
  const out = { ...m, url: absFileUrl(m.url) };
  if (m.replyTo?.url) out.replyTo = { ...m.replyTo, url: absFileUrl(m.replyTo.url) };
  if (m.viewOnce) delete out.url;
  delete out.hiddenFor;   // a quién se le ocultó (p. ej. porque bloqueó a quien escribe) no se cuenta a nadie
  return out;
}

/** GET /messages/:chatId (los eliminados para todos antiguos tampoco se devuelven) */
router.get('/messages/:chatId', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  if (!isChatMember(req.params.chatId, uid)) return res.status(403).json({ error: 'No perteneces a este chat' });
  const list = (messageStore.get(req.params.chatId) || []).filter(m => !m.deleted);
  return res.json({ messages: list.filter(m => !(m.hiddenFor || []).includes(uid)).map(publicMsg) });
});

// ── "Ver una vez" ────────────────────────────────────────────────────────────
const VIEW_ONCE_KEEP_MS = 15 * 60 * 1000;   // tiempo para terminar de verla antes de borrar el archivo
const viewOnceFile = (url) => path.join(UPLOADS_DIR, path.basename(String(url || '').split('?')[0]));
/** ¿La han abierto ya todos los destinatarios? */
const viewOnceDone = (chatId, m) => chatMembers(chatId).filter(u => u && u !== m.senderId).every(u => (m.openedBy || []).includes(u));
/** Borra los archivos "ver una vez" que ya vio todo el mundo (pasado el margen) */
function sweepViewOnce() {
  let changed = false;
  for (const list of messageStore.values()) {
    for (const m of list) {
      if (!m.viewOnce || !m.url || !m.allOpenedAt || Date.now() - m.allOpenedAt < VIEW_ONCE_KEEP_MS) continue;
      try { fs.unlinkSync(viewOnceFile(m.url)); } catch { /* ya no estaba */ }
      m.url = null; changed = true;
    }
  }
  if (changed) saveMessages();
}
setInterval(sweepViewOnce, 5 * 60 * 1000).unref?.();
setTimeout(sweepViewOnce, 30 * 1000).unref?.();

/** POST /messages/:chatId/:messageId/open — { userId } → { url } una sola vez por destinatario */
router.post('/messages/:chatId/:messageId/open', (req, res) => {
  const { chatId, messageId } = req.params;
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const m = (messageStore.get(chatId) || []).find(x => x.id === messageId);
  if (!m || !m.viewOnce) return res.status(404).json({ error: 'Mensaje no encontrado' });
  if (!userId || !chatMembers(chatId).includes(userId)) return res.status(403).json({ error: 'No perteneces a este chat' });
  if (m.senderId === userId) return res.status(403).json({ error: 'Las fotos y vídeos de ver una vez solo los puede abrir quien los recibe' });
  if ((m.openedBy || []).includes(userId) || !m.url) return res.status(410).json({ error: 'Ya la abriste: solo se puede ver una vez' });
  m.openedBy = [...(m.openedBy || []), userId];
  if (viewOnceDone(chatId, m)) m.allOpenedAt = Date.now();
  saveMessages();
  notifyChatUpdate(chatId, userId, 'opened');
  res.json({ url: absFileUrl(m.url), type: m.type });
});

/** DELETE /messages/:chatId/:messageId — elimina un mensaje concreto */
router.delete('/messages/:chatId/:messageId', (req, res) => {
  const { chatId, messageId } = req.params;
  const { scope } = req.query;
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  if (!chatId || !messageId) return res.status(400).json({ error: 'chatId y messageId requeridos' });
  if (!isChatMember(chatId, userId)) return res.status(403).json({ error: 'No perteneces a este chat' });
  const msgs = messageStore.get(chatId) || [];
  const idx  = msgs.findIndex(m => m.id === messageId);
  if (idx === -1) return res.status(404).json({ error: 'Mensaje no encontrado' });
  if (scope === 'me') {
    if (!userId) return res.status(400).json({ error: 'userId requerido' });
    const m = msgs[idx];
    m.hiddenFor = [...new Set([...(m.hiddenFor || []), userId])];
    saveMessages();
    return res.json({ ok: true });
  }
  if (scope === 'all') {
    // Para todos: se borra sin dejar rastro ("Se eliminó este mensaje" ya no se muestra)
    const m = msgs[idx];
    if (!userId || m.senderId !== userId) return res.status(403).json({ error: 'Solo quien lo envió puede eliminarlo para todos' });
    msgs.splice(idx, 1);
    for (const x of msgs) if (x.replyTo?.id === messageId) x.replyTo = null;   // tampoco queda citado en las respuestas
    messageStore.set(chatId, msgs);
    saveMessages();
    if (idx === msgs.length && chatStore2.has(chatId)) {   // era el último → vista previa del anterior
      const c = chatStore2.get(chatId);
      const prev = [...msgs].reverse().find(x => !x.deleted);
      c.lastMessage = prev ? chatPreviewText(prev.type, prev.text, !!prev.videoNote) : '';
      chatStore2.set(chatId, c);
      saveChats();
    }
    notifyChatUpdate(chatId, userId, 'deleted');
    return res.json({ ok: true });
  }
  if (msgs[idx].senderId !== userId) return res.status(403).json({ error: 'Solo puedes eliminar tus mensajes' });
  msgs.splice(idx, 1);
  messageStore.set(chatId, msgs);
  saveMessages();
  return res.json({ ok: true });
});

/** POST /messages */
router.post('/messages', async (req, res) => {
  const { chatId, text, type = 'text', fileName, duration, live, viewOnce, urgent, videoNote } = req.body || {};
  const senderId = authUser(req, res, req.body?.senderId);   // el remitente es siempre el de la sesión
  if (!senderId) return;
  if (!chatId || !text) return res.status(400).json({ error: 'chatId, senderId y text son requeridos' });
  if (!isChatMember(chatId, senderId)) return res.status(403).json({ error: 'No perteneces a este chat' });
  // Bloqueos (solo chats 1 a 1): quien bloquea no escribe; lo de quien está bloqueado no le llega al otro
  const peerId = chatPeerOf(chatId, senderId);
  if (peerId && hasBlocked(senderId, peerId)) return res.status(403).json({ error: 'Has bloqueado a este contacto. Desbloquéalo para escribirle.' });
  const blockedByPeer = !!peerId && hasBlocked(peerId, senderId);
  // Fotos/audios en base64 (apps antiguas) → archivo; el mensaje solo guarda su dirección
  const url = externalizeDataUrl(req.body.url);
  const replyTo = req.body.replyTo && typeof req.body.replyTo === 'object'
    ? { ...req.body.replyTo, ...(req.body.replyTo.url ? { url: externalizeDataUrl(req.body.replyTo.url) } : {}) }
    : req.body.replyTo;
  // "Ver una vez": solo fotos y vídeos subidos al servidor (para poder borrarlos cuando se hayan visto)
  const once = !!viewOnce && (type === 'image' || type === 'video') && /\/files\/[\w.-]+$/.test(String(url || ''));
  // Urgente (en rojo; su aviso suena aunque el chat esté silenciado) y nota de vídeo (vídeo redondo de la cámara)
  if (urgent !== undefined && typeof urgent !== 'boolean') return res.status(400).json({ error: 'urgent debe ser true o false' });
  if (videoNote !== undefined && typeof videoNote !== 'boolean') return res.status(400).json({ error: 'videoNote debe ser true o false' });
  if (videoNote && (type !== 'video' || once || !/\/files\/[\w.-]+$/.test(String(url || ''))))
    return res.status(400).json({ error: 'La nota de vídeo tiene que ser un vídeo subido' });
  const isUrgent = urgent === true && !isSelfChat(chatStore2.get(chatId));   // en el chat "Tú" no tiene sentido

  const msg = {
    id:        `msg_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    chatId, senderId, text, type, url: url || null,
    replyTo:   replyTo || null,
    fileName:  fileName || null,
    ...(once ? { viewOnce: true, openedBy: [] } : {}),
    ...(isUrgent ? { urgent: true } : {}),
    ...(videoNote ? { videoNote: true } : {}),
    ...(blockedByPeer ? { hiddenFor: [peerId] } : {}),
    ...(Number(duration) > 0 ? { duration: Math.round(Number(duration)) } : {}),
    // Ubicación en tiempo real: hasta cuándo se comparte; la posición la va actualizando quien la envía
    ...(type === 'live_location' && live ? { live: {
      lat: Number(live.lat), lng: Number(live.lng), updatedAt: Date.now(),
      until: Math.min(Number(live.until) || 0, Date.now() + 8 * 3600 * 1000), stopped: false,
    } } : {}),
    // el VPS está en UTC: la hora se da en la de España (la app la recalcula con createdAt en la zona del móvil)
    time:      new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }),
    createdAt: Date.now(),
  };

  const list = messageStore.get(chatId) || [];
  list.push(msg);
  messageStore.set(chatId, list);
  saveMessages();

  if (chatStore2.has(chatId)) {
    const c = chatStore2.get(chatId);
    c.lastMessage = (isUrgent ? '🔴 ' : '') + chatPreviewText(type, text, !!videoNote);
    c.lastTime = Date.now();
    chatStore2.set(chatId, c);
    saveChats();
  }

  // Bloqueado por el otro: se guarda (quien escribe lo ve enviado) pero no se entrega ni avisa
  if (blockedByPeer) return res.json(publicMsg(msg));

  // ── Entrega en tiempo real por el servidor RTC propio ──────────────────
  const senderUser = [...userStore.values()].find(u => u.userId === senderId);
  const rtcRecipients = chatStore2.get(chatId)?.participants
    || chatId.replace(/^chat_/, '').split(/_(?=user_)/);
  for (const to of rtcRecipients) {
    if (to && to !== senderId) rtcEmit(to, 'chat:message', { ...publicMsg(msg), senderName: senderUser?.name || null });
  }

  // ── Enviar push FCM al destinatario ─────────────────────────────────────
  // chatId tiene formato: chat_userA_userB — extraer el ID que no es el remitente
  // Grupo: aviso a cada miembro con el nombre del grupo y de quien escribe
  const groupChat = chatStore2.get(chatId);
  if (groupChat?.isGroup) {
    for (const to of groupChat.participants || []) {
      if (to === senderId || (isMuted(to, chatId) && !isUrgent)) continue;   // silenciado: sin aviso (salvo urgente)
      const T = pushText(to);   // en el idioma de cada destinatario
      const gName = groupStore.get(groupChat.groupId)?.name || groupChat.name || T.group;
      const who = senderUser?.name || T.someone;
      const what = videoNote ? T.gVideoNote : type === 'audio' ? T.gAudio : type === 'location' || type === 'live_location' ? T.gLocation
                 : type === 'image' ? T.gImage : type === 'video' ? T.gVideo : type === 'sticker' ? T.gSticker
                 : text.length > 80 ? text.slice(0, 80) + '…' : text;
      pushToUser(to, isUrgent ? `${T.urgent} · ${gName}` : gName, `${who}: ${what}`,
        { chatId, senderId, ...(isUrgent ? { urgent: '1' } : {}) }, { message: true, urgent: isUrgent });
    }
    return res.json(publicMsg(msg));
  }

  try {
    const withoutPrefix = chatId.replace(/^chat_/, '');
    const parts = withoutPrefix.split(/_(?=user_)/);
    const recipientId = parts.find(p => p !== senderId);
    if (recipientId && (!isMuted(recipientId, chatId) || isUrgent)) {   // chat silenciado: sin aviso (salvo urgente)
      if (fcmTokensOf(recipientId).length) {
        // Buscar el nombre del remitente
        let senderName = 'OldFace';
        for (const u of userStore.values()) {
          if (u.userId === senderId) { senderName = u.name; break; }
        }
        const T = pushText(recipientId);   // en el idioma del destinatario
        const notifBody = videoNote ? T.videoNote
                        : type === 'audio' ? T.audio
                        : type === 'location' ? T.location
                        : type === 'live_location' ? T.live_location
                        : once ? (type === 'video' ? T.onceVideo : T.oncePhoto)
                        : type === 'image' ? T.image
                        : type === 'video' ? T.video
                        : type === 'sticker' ? T.sticker
                        : text.length > 80 ? text.slice(0, 80) + '…' : text;
        // No await — responder al cliente sin esperar el push
        pushToUser(recipientId, isUrgent ? `${T.urgent} · ${senderName}` : senderName, notifBody,
          { chatId, senderId, ...(isUrgent ? { urgent: '1' } : {}) }, { message: true, urgent: isUrgent });
      }
    }
  } catch { /* no bloquear la respuesta si falla el push */ }

  return res.json(publicMsg(msg));
});

const EDIT_WINDOW_MS = 15 * 60 * 1000;   // como WhatsApp: se puede editar durante 15 minutos

/** POST /messages/:chatId/:messageId/edit — { userId, text } — editar un mensaje de texto propio */
router.post('/messages/:chatId/:messageId/edit', (req, res) => {
  const { text } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const msg = (messageStore.get(req.params.chatId) || []).find(m => m.id === req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Mensaje no encontrado' });
  if (msg.senderId !== userId) return res.status(403).json({ error: 'Solo puedes editar tus mensajes' });
  if ((msg.type || 'text') !== 'text') return res.status(400).json({ error: 'Solo se pueden editar mensajes de texto' });
  if (Date.now() - (msg.createdAt || 0) > EDIT_WINDOW_MS) return res.status(410).json({ error: 'Ya no se puede editar (pasaron más de 15 minutos)' });
  const clean = String(text || '').trim().slice(0, 5000);
  if (!clean) return res.status(400).json({ error: 'El mensaje no puede quedar vacío' });
  msg.text = clean;
  msg.editedAt = Date.now();
  saveMessages();
  notifyChatUpdate(req.params.chatId, userId, 'edited');
  res.json({ message: msg });
});

/**
 * POST /messages/:chatId/:messageId/flags — { userId, pinned?, starred? }
 *   pinned: fijar arriba del chat para todos (máx. 3; al fijar un 4.º se quita el más antiguo)
 *   starred: destacar solo para este usuario
 */
router.post('/messages/:chatId/:messageId/flags', (req, res) => {
  const { pinned, starred } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const list = messageStore.get(req.params.chatId) || [];
  const msg = list.find(m => m.id === req.params.messageId);
  if (!msg) return res.status(404).json({ error: 'Mensaje no encontrado' });
  if (!userId || !chatMembers(req.params.chatId).includes(userId)) return res.status(403).json({ error: 'No perteneces a este chat' });
  if (typeof pinned === 'boolean') {
    msg.pinned = pinned;
    msg.pinnedAt = pinned ? Date.now() : null;
    if (pinned) {
      const pins = list.filter(m => m.pinned).sort((a, b) => (b.pinnedAt || 0) - (a.pinnedAt || 0));
      for (const old of pins.slice(3)) { old.pinned = false; old.pinnedAt = null; }
    }
    notifyChatUpdate(req.params.chatId, userId, 'pinned');
  }
  if (typeof starred === 'boolean') {
    const set = new Set(msg.starredBy || []);
    if (starred) set.add(userId); else set.delete(userId);
    msg.starredBy = [...set];
  }
  saveMessages();
  res.json({ message: msg });
});

/**
 * POST /messages/:chatId/:messageId/live — { senderId, lat, lng, stop } — nueva posición de una ubicación en
 * tiempo real (solo quien la comparte) o dejar de compartirla. Los demás la ven al refrescar los mensajes.
 */
let liveSaveTimer = null;
router.post('/messages/:chatId/:messageId/live', (req, res) => {
  const { lat, lng, stop } = req.body || {};
  const senderId = authUser(req, res, req.body?.senderId);
  if (!senderId) return;
  const msg = (messageStore.get(req.params.chatId) || []).find(m => m.id === req.params.messageId);
  if (!msg || msg.type !== 'live_location' || !msg.live) return res.status(404).json({ error: 'Mensaje no encontrado' });
  if (msg.senderId !== senderId) return res.status(403).json({ error: 'Solo quien comparte la ubicación puede actualizarla' });
  if (stop) {
    msg.live.stopped = true;
  } else {
    if (msg.live.stopped || Date.now() > msg.live.until) return res.status(410).json({ error: 'Ya no se comparte' });
    const la = Number(lat), ln = Number(lng);
    if (!Number.isFinite(la) || !Number.isFinite(ln) || Math.abs(la) > 90 || Math.abs(ln) > 180) return res.status(400).json({ error: 'Posición no válida' });
    msg.live.lat = la; msg.live.lng = ln;
  }
  msg.live.updatedAt = Date.now();
  notifyChatUpdate(req.params.chatId, senderId, 'live');
  // Guardar en disco como mucho cada 30 s (llegan posiciones a menudo)
  if (stop) { clearTimeout(liveSaveTimer); liveSaveTimer = null; saveMessages(); }
  else if (!liveSaveTimer) liveSaveTimer = setTimeout(() => { liveSaveTimer = null; saveMessages(); }, 30000);
  res.json({ live: msg.live });
});

// ════════════════════════════════════════════════════════════════
//  PRESENCIA (online / última vez)
// ════════════════════════════════════════════════════════════════

/** POST /presence — actualiza el lastSeen del usuario (heartbeat cada 30s) */
// La app manda un latido cada 25 s mientras está a la vista, y { away: true } al pasar a segundo plano o cerrarse
const ONLINE_WINDOW_MS = 75 * 1000;
router.post('/presence', (req, res) => {
  const { away } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  for (const [phone, u] of userStore.entries()) {
    if (u.userId === userId) { u.lastSeen = Date.now(); u.away = !!away; userStore.set(phone, u); break; }
  }
  return res.json({ success: true });
});

/** GET /stickers/:userId — stickers creados por el usuario */
router.get('/stickers/:userId', (req, res) => {
  const uid = authUser(req, res, req.params.userId);
  if (uid) res.json({ stickers: stickerStore.get(uid) || [] });
});

/** POST /stickers — { userId, url } (la imagen se sube antes con /chat/upload) */
router.post('/stickers', (req, res) => {
  const { url } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!/^https?:\/\/.+\/files\/[\w.-]+$/.test(String(url || ''))) return res.status(400).json({ error: 'Sticker no válido' });
  const list = [url, ...(stickerStore.get(userId) || []).filter(u => u !== url)].slice(0, 200);
  stickerStore.set(userId, list);
  saveStickers();
  res.json({ stickers: list });
});

/** DELETE /stickers/:userId?url= — quitar un sticker de la colección */
router.delete('/stickers/:userId', (req, res) => {
  const uid = authUser(req, res, req.params.userId);
  if (!uid) return;
  const list = (stickerStore.get(uid) || []).filter(u => u !== req.query.url);
  stickerStore.set(uid, list);
  saveStickers();
  res.json({ stickers: list });
});

/** GET /presence/:userId?viewerId= — online + lastSeen (oculto si su privacidad de "Última vez" no deja a viewerId) */
router.get('/presence/:userId', (req, res) => {
  const { userId } = req.params;
  const viewerId = authUser(req, res, req.query.viewerId);
  if (!viewerId) return;
  if (!canSeeLastSeen(userId, viewerId)) return res.json({ online: false, lastSeen: null, hidden: true });
  for (const u of userStore.values()) {
    if (u.userId === userId) {
      const lastSeen = u.lastSeen || u.lastLogin || 0;
      const online   = !u.away && Date.now() - lastSeen < ONLINE_WINDOW_MS;
      return res.json({ online, lastSeen });
    }
  }
  return res.json({ online: false, lastSeen: null });
});

// ════════════════════════════════════════════════════════════════
//  AVATAR DE USUARIO
// ════════════════════════════════════════════════════════════════

/** POST /user/avatar — guarda el avatar comprimido (base64) del usuario */
router.post('/user/avatar', (req, res) => {
  const { avatar } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!avatar) return res.status(400).json({ error: 'userId y avatar requeridos' });
  // Limite de seguridad: avatares comprimidos no deberían superar 50KB en base64
  if (avatar.length > 80_000) return res.status(400).json({ error: 'Avatar demasiado grande (máx 50KB)' });
  for (const [phone, u] of userStore.entries()) {
    if (u.userId === userId) { u.avatar = avatar; userStore.set(phone, u); saveUsers(); break; }
  }
  return res.json({ success: true });
});

/** GET /user/avatar/:userId?viewerId= — avatar de un usuario (null si su privacidad no deja verlo a viewerId) */
router.get('/user/avatar/:userId', (req, res) => {
  const u = findUserById(req.params.userId);
  // Con sesión manda la sesión. Sin ella solo llega la pantalla de llamada nativa de Android (no tiene el token):
  // ahí se sigue usando viewerId (pendiente: token de llamada en el aviso → APK nuevo)
  const viewerId = sessionUserId(req) || req.query.viewerId || null;
  if (u) return res.json({ avatar: avatarFor(u, viewerId) });
  return res.json({ avatar: null });
});

// ════════════════════════════════════════════════════════════════
//  CONFIRMACIONES DE LECTURA (✓✓ azul)
// ════════════════════════════════════════════════════════════════

/** POST /messages/:chatId/mark-read — marca todos los mensajes del chat como leídos por userId */
router.post('/messages/:chatId/mark-read', (req, res) => {
  const { chatId } = req.params;
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!isChatMember(chatId, userId)) return res.status(403).json({ error: 'No perteneces a este chat' });
  const msgs = messageStore.get(chatId) || [];
  let changed = false;
  msgs.forEach(m => {
    if (m.senderId !== userId) {
      if (!Array.isArray(m.readBy)) m.readBy = [];
      if (!m.readBy.includes(userId)) { m.readBy.push(userId); changed = true; }
    }
  });
  if (changed) { messageStore.set(chatId, msgs); saveMessages(); notifyChatUpdate(chatId, userId, 'read'); }
  return res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  ESTADOS (STORIES) — 24 horas
// ════════════════════════════════════════════════════════════════
// Cada estado guarda a quién se le muestra (`allowed`, calculado al publicar):
//   contacts → mis contactos · except → mis contactos menos `userIds` · only → solo `userIds`.
// "Mis contactos" = contactsOf() (agenda con OldFace + chats 1 a 1 en los que he escrito; los grupos no cuentan).
// Fotos y vídeos se suben antes con /chat/upload; aquí solo se guarda su URL.

const STORY_TTL_MS = 24 * 60 * 60 * 1000;
const STORY_LIMITS = { total: 20, video: 5, image: 15 };
// none → nadie (solo yo) · only → solo `userIds`. No hay "todos": la antigua opción 'all' pasa a 'contacts'.
const STORY_MODES = ['contacts', 'except', 'only', 'none'];
const storyPrivacyStore = new Map(Object.entries(loadJSON('story_privacy.json', {})));   // userId → { mode, userIds }
const saveStoryPrivacy = () => saveJSON('story_privacy.json', Object.fromEntries(storyPrivacyStore));

function cleanStoryPrivacy(p) {
  const mode = STORY_MODES.includes(p?.mode) ? p.mode : 'contacts';
  const userIds = !['except', 'only'].includes(mode) ? []
    : [...new Set((Array.isArray(p?.userIds) ? p.userIds : []).filter(id => typeof id === 'string' && findUserById(id)))].slice(0, 500);
  return { mode, userIds };
}

/** A quién se muestra un estado */
function storyAudience(userId, privacy) {
  if (privacy.mode === 'none') return [];
  if (privacy.mode === 'only') return privacy.userIds.filter(id => id !== userId);
  const base = contactsOf(userId);
  if (privacy.mode === 'except') for (const id of privacy.userIds) base.delete(id);
  return [...base];
}

/** Solo el autor y las personas de `allowed` (los estados sin `allowed` se recalculan al arrancar) */
const canSeeStory = (s, viewerId) => s.userId === viewerId || (!!viewerId && Array.isArray(s.allowed) && s.allowed.includes(viewerId));

/** Aviso al momento (2026-12-07): quien puede ver el estado (y su autor) vuelve a pedir la lista sin esperar */
function storiesChanged(story) {
  const to = [...new Set([story.userId, ...(Array.isArray(story.allowed) ? story.allowed : [])])];
  rtcEmit(to, 'stories:changed', { userId: story.userId });
}

const STORY_FILE_RE = /\/files\/([\w.-]+)$/;
/** Archivos de estados borrados/caducados: se eliminan más tarde si ningún mensaje los usa (respuestas a estados) */
const storyFileTrash = new Map();   // nombre de archivo → cuándo se dejó de usar
const storyFileName = (url) => String(url || '').match(STORY_FILE_RE)?.[1] || null;
function trashStoryFile(story) {
  for (const name of [storyFileName(story?.content), storyFileName(story?.thumb)]) if (name) storyFileTrash.set(name, Date.now());
}
function sweepStoryFiles() {
  if (!storyFileTrash.size) return;
  const live = new Set(storiesList.flatMap(s => [storyFileName(s.content), storyFileName(s.thumb)]).filter(Boolean));
  const referenced = (name) => {
    const tail = `/files/${name}`;
    for (const list of messageStore.values()) {
      for (const m of list) if (String(m.url || '').endsWith(tail) || String(m.replyTo?.url || '').endsWith(tail)) return true;
    }
    return false;
  };
  for (const [name, at] of storyFileTrash) {
    if (Date.now() - at < 60 * 60 * 1000) continue;            // margen de una hora
    storyFileTrash.delete(name);
    if (live.has(name) || referenced(name)) continue;
    try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(name))); } catch { /* ya no estaba */ }
  }
}

function pruneStories() {
  const now = Date.now();
  const expired = storiesList.filter(s => s.expiresAt <= now);
  if (!expired.length) return;
  expired.forEach(trashStoryFile);
  storiesList = storiesList.filter(s => s.expiresAt > now);
  saveStories();
}
setInterval(() => { pruneStories(); sweepStoryFiles(); }, 10 * 60 * 1000).unref?.();

/** Lo que ve cada uno: el autor, todo (quién lo vio y con quién lo compartió); los demás, solo si ya lo vieron */
function storyFor(s, viewerId) {
  const { allowed, viewers = [], privacy, ...rest } = s;
  if (s.userId === viewerId) return { ...rest, viewers, privacy: privacy || null, audienceCount: allowed ? allowed.length : null };
  return { ...rest, seen: viewers.includes(viewerId) };
}

/** GET /stories?userId= — estados activos que puede ver el usuario + nombre y foto de sus autores */
router.get('/stories', (req, res) => {
  const viewerId = authUser(req, res, req.query.userId);
  if (!viewerId) return;
  pruneStories();
  const visible = storiesList.filter(s => canSeeStory(s, viewerId));
  const authors = {};
  for (const s of visible) {
    if (authors[s.userId]) continue;
    const u = findUserById(s.userId);
    authors[s.userId] = { name: u?.name || s.userName, avatar: avatarFor(u, viewerId) };
  }
  return res.json({ stories: visible.map(s => storyFor(s, viewerId)), authors, limits: STORY_LIMITS });
});

/** GET /stories/privacy?userId= — privacidad habitual del usuario para sus estados */
router.get('/stories/privacy', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  return res.json(cleanStoryPrivacy(storyPrivacyStore.get(userId)));
});

/** PUT /stories/privacy — { userId, mode, userIds } guardar la privacidad habitual */
router.put('/stories/privacy', (req, res) => {
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const p = cleanStoryPrivacy(req.body);
  storyPrivacyStore.set(userId, p);
  saveStoryPrivacy();
  return res.json(p);
});

/**
 * POST /stories — { userId, userName, mediaType: text|image|video, content, bgColor, privacy? }
 * Máximo 20 estados activos: hasta 15 fotos y 5 vídeos. Sin `privacy` se usa la habitual del usuario.
 */
router.post('/stories', (req, res) => {
  const { userName, content, bgColor } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const mediaType = ['image', 'video'].includes(req.body?.mediaType) ? req.body.mediaType : 'text';
  if (!content) return res.status(400).json({ error: 'userId y content requeridos' });
  const author = findUserById(userId);
  if (!author) return res.status(401).json({ error: 'Usuario no válido' });
  if (mediaType === 'text' && String(content).length > 700) return res.status(400).json({ error: 'Texto demasiado largo' });
  if (mediaType !== 'text' && !STORY_FILE_RE.test(String(content)) && !String(content).startsWith(`data:${mediaType}/`))
    return res.status(400).json({ error: 'Archivo no válido' });

  pruneStories();
  const mine = storiesList.filter(s => s.userId === userId);
  if (mine.length >= STORY_LIMITS.total)
    return res.status(409).json({ error: `Ya tienes ${STORY_LIMITS.total} estados publicados (el máximo)` });
  if (mediaType === 'video' && mine.filter(s => s.mediaType === 'video').length >= STORY_LIMITS.video)
    return res.status(409).json({ error: `Máximo ${STORY_LIMITS.video} vídeos en tus estados` });
  if (mediaType === 'image' && mine.filter(s => s.mediaType === 'image').length >= STORY_LIMITS.image)
    return res.status(409).json({ error: `Máximo ${STORY_LIMITS.image} fotos en tus estados` });

  const privacy = cleanStoryPrivacy(req.body?.privacy || storyPrivacyStore.get(userId));
  if (privacy.mode === 'only' && privacy.userIds.length === 0)
    return res.status(400).json({ error: 'Elige al menos una persona para compartir' });
  const story = {
    id:        `story_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId, userName: author.name || userName || userId,
    mediaType,
    content,
    bgColor:   typeof bgColor === 'string' ? bgColor.slice(0, 20) : '#3D5A80',
    createdAt: Date.now(),
    expiresAt: Date.now() + STORY_TTL_MS,
    viewers:   [],
    privacy,
    allowed:   storyAudience(userId, privacy),
  };
  storiesList.unshift(story);
  saveStories();
  queueStoryMedia(story);
  storiesChanged(story);
  return res.status(201).json(storyFor(story, userId));
});

/** POST /stories/:storyId/view — registra que un usuario vio un estado */
router.post('/stories/:storyId/view', (req, res) => {
  const viewerId = authUser(req, res, req.body?.viewerId);
  if (!viewerId) return;
  const story = storiesList.find(s => s.id === req.params.storyId);
  if (story && viewerId && viewerId !== story.userId && canSeeStory(story, viewerId) && !story.viewers.includes(viewerId)) {
    story.viewers.push(viewerId);
    saveStories();
  }
  return res.json({ success: true });
});

/** GET /stories/:storyId/viewers?userId= — quién vio mi estado (solo el autor) */
router.get('/stories/:storyId/viewers', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const story = storiesList.find(s => s.id === req.params.storyId);
  if (!story || story.userId !== uid) return res.status(404).json({ error: 'Estado no encontrado' });
  return res.json({ viewers: story.viewers.map(id => ({ userId: id, name: findUserById(id)?.name || id })) });
});

/** DELETE /stories/:storyId — elimina un estado (solo el creador) */
router.delete('/stories/:storyId', (req, res) => {
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const idx = storiesList.findIndex(s => s.id === req.params.storyId && s.userId === userId);
  if (idx === -1) return res.status(404).json({ error: 'Estado no encontrado o sin permisos' });
  const gone = storiesList[idx];
  trashStoryFile(gone);
  storiesList.splice(idx, 1);
  saveStories();
  storiesChanged(gone);
  return res.json({ success: true });
});

// ── Estados más ligeros ─────────────────────────────────────────────────────────
// Al publicar una foto o un vídeo se crea una miniatura pequeña (`thumb`, para la lista y como primera imagen del
// vídeo) y el vídeo se pasa a 720p con el índice al principio, para que empiece a verse sin descargarlo entero.
// Mientras tanto el estado se ve con el archivo original. De uno en uno y con prioridad baja (llamadas, directos y
// Willy van primero). Si ffmpeg falla, todo sigue como estaba.
const storyMediaQueue = [];
let storyMediaBusy = false;

function runStoryFfmpeg(args, timeoutMs) {
  return new Promise((resolve) => {
    const p = require('child_process').spawn(FFMPEG, args, { stdio: 'ignore' });
    try { require('os').setPriority(p.pid, 15); } catch { /* sin permiso: prioridad normal */ }
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('close', (code) => { clearTimeout(t); resolve(code === 0); });
    p.on('error', () => { clearTimeout(t); resolve(false); });
  });
}

const fileSize = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
const dropFile = (f) => { try { fs.unlinkSync(f); } catch { /* ya no estaba */ } };

async function prepareStoryMedia(story) {
  const name = storyFileName(story.content);
  const input = name && path.join(UPLOADS_DIR, name);
  if (!input || !fs.existsSync(input)) { story.prepared = true; return; }
  const base = name.replace(/\.[^.]+$/, '');
  const isVideo = story.mediaType === 'video';
  const stillThere = () => storiesList.includes(story);

  // Miniatura: un JPG de 400 px
  if (!story.thumb) {
    const thumbName = `${base}_th.jpg`, thumb = path.join(UPLOADS_DIR, thumbName);
    const frame = (at) => runStoryFfmpeg(['-y', ...(at != null ? ['-ss', String(at)] : []), '-i', input,
      '-frames:v', '1', '-vf', 'scale=400:-2', '-q:v', '5', thumb], 60_000);
    const ok = (isVideo ? (await frame(0.5)) || (await frame(0)) : await frame(null)) && fileSize(thumb) > 0;
    if (ok && stillThere()) story.thumb = story.content.replace(name, thumbName);
    else if (ok) dropFile(thumb);
  }

  // Vídeo: 720p (lado corto), H.264 + AAC, índice al principio. Solo se usa si pesa menos que el original.
  if (isVideo && stillThere()) {
    const outName = `${base}_s.mp4`, out = path.join(UPLOADS_DIR, outName);
    const ok = await runStoryFfmpeg(['-y', '-i', input, '-map', '0:v:0', '-map', '0:a:0?',
      '-vf', "scale='if(gt(iw,ih),-2,min(720,iw))':'if(gt(iw,ih),min(720,ih),-2)'",
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '27', '-maxrate', '2500k', '-bufsize', '5000k', '-pix_fmt', 'yuv420p',
      '-c:a', 'aac', '-b:a', '96k', '-movflags', '+faststart', '-threads', '2', out], 5 * 60_000);
    if (ok && stillThere() && fileSize(out) > 0 && fileSize(out) < fileSize(input)) {
      storyFileTrash.set(name, Date.now());   // el original se borra luego (si nadie lo usa, p. ej. una respuesta)
      story.content = story.content.replace(name, outName);
    } else dropFile(out);
  }
  story.prepared = true;
}

function queueStoryMedia(story) {
  if (!FFMPEG || story.prepared || !['image', 'video'].includes(story.mediaType)) return;
  storyMediaQueue.push(story);
  if (storyMediaBusy) return;
  storyMediaBusy = true;
  (async () => {
    while (storyMediaQueue.length) {
      const s = storyMediaQueue.shift();
      if (!storiesList.includes(s)) continue;
      await prepareStoryMedia(s).catch((e) => console.error('[estados] No se pudo preparar el archivo:', e.message));
      // Ya tiene miniatura y vídeo ligero: los demás los piden en vez del original
      if (storiesList.includes(s)) { saveStories(); storiesChanged(s); }
    }
    storyMediaBusy = false;
  })();
}
// Al arrancar: los estados que aún no tienen miniatura ni vídeo ligero
setTimeout(() => storiesList.forEach(queueStoryMedia), 20_000).unref?.();

// ════════════════════════════════════════════════════════════════
//  PRIVACIDAD — quién ve mi última vez, mi foto de perfil y mis estados
// ════════════════════════════════════════════════════════════════
// Opciones: contacts (mis contactos) · except (mis contactos excepto `userIds`) · none (nadie). No hay "todos":
// en OldFace todo es privado y la antigua opción 'all' pasa a 'contacts'.
// "Mis contactos" = contactsOf(): los de mi agenda que usan OldFace (PUT /user/contacts) + con quien tengo un chat
// 1 a 1 en el que yo he escrito. Compartir un grupo NO hace a nadie contacto. La privacidad de los estados es la
// habitual de /stories/privacy.
const PRIVACY_MODES = ['contacts', 'except', 'none'];
const privacyStore  = new Map(Object.entries(loadJSON('user_privacy.json', {})));    // userId → { lastSeen, photo }
const savePrivacy   = () => saveJSON('user_privacy.json', Object.fromEntries(privacyStore));
const contactsStore = new Map(Object.entries(loadJSON('user_contacts.json', {})));   // userId → [userId] de su agenda
const saveContacts  = () => saveJSON('user_contacts.json', Object.fromEntries(contactsStore));

function cleanPrivacyRule(r) {
  const mode = PRIVACY_MODES.includes(r?.mode) ? r.mode : 'contacts';
  const userIds = mode !== 'except' ? []
    : [...new Set((Array.isArray(r?.userIds) ? r.userIds : []).filter(id => typeof id === 'string' && findUserById(id)))].slice(0, 500);
  return { mode, userIds };
}

/** Guarda los contactos de la agenda del usuario que usan OldFace */
function rememberContacts(userId, contactIds) {
  if (!Array.isArray(contactIds)) return;
  const ids = [...new Set(contactIds.slice(0, 3000).filter(id => typeof id === 'string' && id !== userId && findUserById(id)))];
  contactsStore.set(userId, ids);
  saveContacts();
}

/** PUT /user/contacts — { userId, phones } teléfonos de la agenda del móvil; se guardan los que usan OldFace */
router.put('/user/contacts', (req, res) => {
  const { userId, phones } = req.body || {};
  if (!userId || !verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida' });
  if (!Array.isArray(phones)) return res.status(400).json({ error: 'phones requerido' });
  const ids = phones.slice(0, 5000).map(p => userStore.get(normalizePhone(String(p)))?.userId).filter(Boolean);
  rememberContacts(userId, ids);
  res.json({ count: (contactsStore.get(userId) || []).length });
});

/** Estados publicados con "Todos" o antes de existir la privacidad: pasan a "Mis contactos" (se llama al arrancar) */
function closeOpenStories() {
  let changed = 0;
  for (const s of storiesList) {
    if (Array.isArray(s.allowed)) continue;
    s.privacy = cleanStoryPrivacy(s.privacy);
    s.allowed = storyAudience(s.userId, s.privacy);
    changed++;
  }
  if (changed) { saveStories(); console.log(`[privacidad] ${changed} estados abiertos pasan a "Mis contactos"`); }
}

/** ¿ownerId ha escrito en el chat? (que otro abra un chat contigo no le hace tu contacto) */
const hasWrittenIn = (chatId, ownerId) => (messageStore.get(chatId) || []).some(m => m.senderId === ownerId);

/** Contactos de ownerId: su agenda con OldFace + con quien tiene un chat 1 a 1 en el que él ha escrito */
function contactsOf(ownerId) {
  const set = new Set(contactsStore.get(ownerId) || []);
  for (const c of chatStore2.values()) {
    if (c.isGroup || c.participants?.length !== 2 || !c.participants.includes(ownerId)) continue;
    const other = c.participants.find(p => p !== ownerId);
    if (other && !set.has(other) && hasWrittenIn(c.id, ownerId)) set.add(other);
  }
  set.delete(ownerId);
  return set;
}

/** ¿viewerId es contacto de ownerId? (misma regla que contactsOf, sin recorrer todos los chats) */
function isContactOf(ownerId, viewerId) {
  if (!viewerId || viewerId === ownerId) return false;
  if ((contactsStore.get(ownerId) || []).includes(viewerId)) return true;
  const chatId = `chat_${[ownerId, viewerId].sort().join('_')}`;
  return chatStore2.has(chatId) && hasWrittenIn(chatId, ownerId);
}

/** ¿Puede viewerId ver el dato de ownerId protegido por `rule`? Sin saber quién mira, nunca. */
function privacyAllows(rule, ownerId, viewerId) {
  if (viewerId && viewerId === ownerId) return true;
  if (!viewerId || rule.mode === 'none') return false;
  if (!isContactOf(ownerId, viewerId)) return false;
  return rule.mode === 'contacts' || !rule.userIds.includes(viewerId);
}

const privacyRule = (userId, key) => cleanPrivacyRule(privacyStore.get(userId)?.[key]);
const canSeeLastSeen = (ownerId, viewerId) => privacyAllows(privacyRule(ownerId, 'lastSeen'), ownerId, viewerId);
/** Foto de perfil de `u` tal como la puede ver viewerId (null si su privacidad no se lo permite) */
const avatarFor = (u, viewerId) => (u?.avatar && privacyAllows(privacyRule(u.userId, 'photo'), u.userId, viewerId) ? u.avatar : null);

const privacyPublic = (userId) => ({
  lastSeen: privacyRule(userId, 'lastSeen'),
  photo:    privacyRule(userId, 'photo'),
  status:   cleanStoryPrivacy(storyPrivacyStore.get(userId)),
});

/** GET /user/privacy?userId= — { lastSeen, photo, status } (Authorization: Bearer <rtcToken>) */
router.get('/user/privacy', (req, res) => {
  const { userId } = req.query;
  if (!userId || !verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida' });
  res.json(privacyPublic(userId));
});

/** PUT /user/privacy — { userId, lastSeen?, photo?, status? } cambia una o varias opciones */
router.put('/user/privacy', (req, res) => {
  const { userId, lastSeen, photo, status } = req.body || {};
  if (!userId || !verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida' });
  let statusRule = null;
  if (status !== undefined) {
    statusRule = cleanStoryPrivacy(status);
    if (statusRule.mode === 'only' && !statusRule.userIds.length) return res.status(400).json({ error: 'Elige al menos una persona' });
  }
  const cur = { ...(privacyStore.get(userId) || {}) };
  if (lastSeen !== undefined) cur.lastSeen = cleanPrivacyRule(lastSeen);
  if (photo    !== undefined) cur.photo    = cleanPrivacyRule(photo);
  privacyStore.set(userId, cur);
  savePrivacy();
  if (statusRule) { storyPrivacyStore.set(userId, statusRule); saveStoryPrivacy(); }
  // Los demás vuelven a pedir la lista de chats (foto) y la presencia al momento
  for (const c of chatStore2.values()) {
    if (!c.participants?.includes(userId)) continue;
    for (const p of c.participants) if (p !== userId) rtcEmit(p, 'chat:update', { chatId: c.id, reason: 'privacy' });
  }
  res.json(privacyPublic(userId));
});

// ════════════════════════════════════════════════════════════════
//  ELIMINAR CUENTA — borra todos los datos del usuario y lo da de baja
// ════════════════════════════════════════════════════════════════
const FILE_NAME_RE = /\/files\/([\w.-]+)$/;
function unlinkUpload(url) {
  const m = String(url || '').split('?')[0].match(FILE_NAME_RE);
  if (m) { try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(m[1]))); } catch { /* ya no estaba */ } }
}

function deleteAccount(userId) {
  // Usuario (el almacén va por teléfono)
  for (const [phone, u] of [...userStore]) if (u.userId === userId) { userStore.delete(phone); otpStore.delete(phone); }

  // Chats 1 a 1: desaparecen enteros (con sus archivos) para los dos
  for (const [chatId, c] of [...chatStore2]) {
    if (c.isGroup || !c.participants?.includes(userId)) continue;
    for (const m of messageStore.get(chatId) || []) unlinkUpload(m.url);
    chatStore2.delete(chatId);
    messageStore.delete(chatId);
    for (const p of c.participants) if (p !== userId) rtcEmit(p, 'chat:update', { chatId, reason: 'deleted' });
  }

  // Grupos: sale de todos y se borran sus mensajes; el último en salir se lleva el grupo
  for (const g of [...groupStore.values()]) {
    if (!g.members.includes(userId)) continue;
    const chatId = groupChatId(g);
    g.members = g.members.filter(m => m !== userId);
    if (!g.members.length) {
      for (const m of messageStore.get(chatId) || []) unlinkUpload(m.url);
      groupStore.delete(g.id); groupCalls.delete(g.id); chatStore2.delete(chatId); messageStore.delete(chatId);
      continue;
    }
    if (g.adminId === userId) g.adminId = g.members[0];
    const msgs = messageStore.get(chatId) || [];
    for (const m of msgs) if (m.senderId === userId) unlinkUpload(m.url);
    const kept = msgs.filter(m => m.senderId !== userId);
    messageStore.set(chatId, kept);
    refreshMemberNames(g);
    g.updatedAt = Date.now();
    syncGroupChat(g);
    const c = chatStore2.get(chatId);
    if (c) { const last = kept[kept.length - 1]; c.lastMessage = last ? chatPreviewText(last.type, last.text, !!last.videoNote) : ''; }
    for (const m of g.members) rtcEmit(m, 'chat:update', { chatId, reason: 'group' });
  }
  // Rastros en mensajes de otros (leído, abierto, oculto, destacado)
  for (const list of messageStore.values()) {
    for (const m of list) {
      for (const k of ['readBy', 'openedBy', 'hiddenFor', 'starredBy']) if (Array.isArray(m[k])) m[k] = m[k].filter(id => id !== userId);
    }
  }

  // Estados propios (y sus archivos) y sus vistas en estados de otros
  for (const s of storiesList.filter(s => s.userId === userId)) unlinkUpload(s.content);
  storiesList = storiesList.filter(s => s.userId !== userId);
  for (const s of storiesList) {
    s.viewers = (s.viewers || []).filter(id => id !== userId);
    if (Array.isArray(s.allowed)) s.allowed = s.allowed.filter(id => id !== userId);
  }

  // Stickers, llamadas, directos, karaoke, encuestas, suscripción
  for (const url of stickerStore.get(userId) || []) unlinkUpload(url);
  stickerStore.delete(userId);
  callLogStore.delete(userId);
  for (const [id, d] of [...directoStore]) if (d.creatorId === userId) directoStore.delete(id);
  for (const r of [...liveRecStore.values()]) if (r.ownerId === userId) deleteLiveRecording(r);
  for (const r of liveRecStore.values()) {
    if (r.likedBy?.includes(userId)) r.likedBy = r.likedBy.filter(x => x !== userId);
    if (r.recComments?.some(c => c.userId === userId)) r.recComments = r.recComments.filter(c => c.userId !== userId);
  }
  saveLiveRecs();
  livePay.forgetUser(userId);
  for (const [id, r] of [...karaokeRecStore]) {
    if (r.userId !== userId) continue;
    unlinkUpload(r.audioUrl);
    karaokeRecStore.delete(id);
  }
  pollProfileStore.delete(userId);
  for (const votes of pollVoteStore.values()) if (votes && typeof votes === 'object') delete votes[userId];
  subStore.delete(userId);

  // Avisos, dispositivos, preferencias, privacidad y contactos
  for (const d of deviceStore.get(userId) || []) revokedStore.set(d.deviceId, { userId, at: Date.now() });
  deviceStore.delete(userId);
  fcmStore.delete(userId);
  fcmStore.delete(riderKey(userId));
  prefsStore.delete(userId);
  privacyStore.delete(userId);
  contactsStore.delete(userId);
  storyPrivacyStore.delete(userId);
  for (const [uid, list] of contactsStore) if (list.includes(userId)) contactsStore.set(uid, list.filter(id => id !== userId));
  for (const p of privacyStore.values()) {
    for (const k of ['lastSeen', 'photo']) if (p[k]?.userIds?.includes(userId)) p[k].userIds = p[k].userIds.filter(id => id !== userId);
  }
  for (const p of storyPrivacyStore.values()) if (p?.userIds?.includes(userId)) p.userIds = p.userIds.filter(id => id !== userId);

  saveUsers(); saveChats(); saveMessages(); saveGroups(); saveStories(); saveStickers(); saveCallLog(); saveDirectos();
  saveKaraokeRecs(); savePollProfiles(); savePollVotes(); saveSubs(); saveDevices(); saveFcm(); savePrefs(); savePrivacy();
  saveContacts(); saveStoryPrivacy();
  muteStore.delete(userId); reminderStore.delete(userId); saveMutes(); saveReminders();   // silencios y recordatorios
  forgetBlocks(userId);   // a quién bloqueó y en qué listas de bloqueados estaba
  ai.forgetUser(userId);   // contador de uso y acciones pendientes de Willy
  social.forgetUser(userId);   // canal, publicaciones, comentarios, seguidores y avisos de Social
  forgetInDelivery(userId);   // sus negocios de Comida a domicilio, con carta, fotos y documentos
  rtcEmit(userId, 'device:revoked', { deviceId: '*' });   // cierra la sesión en sus otros dispositivos abiertos
}

/** Cuenta eliminada → delivery-server borra sus negocios (si no responde, se reintenta durante unas horas) */
function forgetInDelivery(userId, attempt = 0) {
  const base = String(process.env.DELIVERY_INTERNAL_URL || '').replace(/\/+$/, '');
  if (!base || !process.env.RTC_SECRET) return;
  fetch(`${base}/delivery/api/internal/forget-user`, {
    method: 'POST', headers: { 'Content-Type': 'application/json', 'x-internal-secret': process.env.RTC_SECRET },
    body: JSON.stringify({ userId }), signal: AbortSignal.timeout(8000),
  }).then(r => { if (!r.ok) throw new Error(`HTTP ${r.status}`); }).catch(e => {
    console.error(`[delivery] no se pudieron borrar los negocios de ${userId}: ${e.message}`);
    if (attempt < 6) setTimeout(() => forgetInDelivery(userId, attempt + 1), 60_000 * 2 ** attempt).unref();
  });
}

/** POST /admin/delivery-token — sesión del panel de Comida a domicilio, para abrirlo dentro de /admin sin otra contraseña */
router.post('/admin/delivery-token', adminAuth, async (_req, res) => {
  const base = String(process.env.DELIVERY_INTERNAL_URL || '').replace(/\/+$/, '');
  if (!base || !process.env.RTC_SECRET) return res.status(503).json({ error: 'El servidor de Comida a domicilio no está configurado' });
  try {
    const r = await fetch(`${base}/delivery/api/internal/panel-token`, { method: 'POST', headers: { 'x-internal-secret': process.env.RTC_SECRET }, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error(`HTTP ${r.status}`);
    // DELIVERY_PUBLIC_URL solo en desarrollo: en producción está en el mismo dominio
    res.json({ token: (await r.json()).token, url: `${String(process.env.DELIVERY_PUBLIC_URL || '').replace(/\/+$/, '')}/delivery/admin/` });
  } catch (e) {
    console.error('[delivery] panel:', e.message);
    res.status(502).json({ error: 'El servidor de Comida a domicilio no responde' });
  }
});

/** POST /account/delete — { userId, confirm: 'DELETE' } (Authorization: Bearer <rtcToken>) */
router.post('/account/delete', (req, res) => {
  const { userId, confirm } = req.body || {};
  if (!userId || !verifyRtcToken(bearer(req), userId)) return res.status(401).json({ error: 'Sesión no válida. Vuelve a entrar en OldFace.' });
  if (confirm !== 'DELETE') return res.status(400).json({ error: 'Falta la confirmación' });
  if (!findUserById(userId)) return res.status(404).json({ error: 'La cuenta ya no existe' });
  deleteAccount(userId);
  console.log(`🗑️  Cuenta eliminada: ${userId}`);
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  GRUPOS
// ════════════════════════════════════════════════════════════════
// El chat de un grupo es `group_<groupId>` (y groupId ya empieza por "group_").
// Cualquier miembro puede añadir a otros; solo el administrador puede expulsar.

const groupChatId = (g) => `group_${g.id}`;
const isGroupMember = (g, userId) => !!g && !!userId && g.members.includes(userId);

/** Foto del grupo: imagen comprimida en base64 (como los avatares) o URL de un archivo subido */
function validGroupAvatar(a) {
  if (typeof a !== 'string') return false;
  if (a.startsWith('data:image/')) return a.length <= 200_000;
  return /^https?:\/\/\S+$/.test(a) && a.length < 500;
}

/** Copia los miembros/nombre/foto del grupo a su chat */
function syncGroupChat(g) {
  const chatId = groupChatId(g);
  const chat = chatStore2.get(chatId) || {
    id: chatId, isGroup: true, groupId: g.id, createdAt: g.createdAt, lastMessage: '', lastTime: Date.now(),
  };
  chat.participants = [...g.members];
  chat.name = g.name;
  chat.avatar = g.avatar || null;
  chatStore2.set(chatId, chat);
  saveChats();
}

function refreshMemberNames(g) {
  const names = {};
  for (const id of g.members) names[id] = findUserById(id)?.name || g.memberNames?.[id] || id;
  g.memberNames = names;
}

/** Datos del grupo que ve la app (con la llamada en curso, si la hay) */
function groupPublic(g) {
  const call = groupCalls.get(g.id);
  return {
    ...g,
    chatId: groupChatId(g),
    activeCall: call ? { roomId: call.roomId, callType: call.callType, startedBy: call.startedBy, startedAt: call.startedAt } : null,
  };
}

/** GET /groups?userId= — grupos en los que participa el usuario */
router.get('/groups', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const userGroups = [...groupStore.values()]
    .filter(g => g.members.includes(userId))
    .sort((a, b) => (chatStore2.get(groupChatId(b))?.lastTime || b.updatedAt) - (chatStore2.get(groupChatId(a))?.lastTime || a.updatedAt))
    .map(groupPublic);
  return res.json({ groups: userGroups });
});

/** GET /groups/:groupId?userId= — un grupo (solo para sus miembros) */
router.get('/groups/:groupId', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  if (!isGroupMember(g, uid)) return res.status(403).json({ error: 'No perteneces a este grupo' });
  refreshMemberNames(g);
  return res.json(groupPublic(g));
});

/** POST /groups — crea un grupo nuevo { adminId, name, members[], avatar? } */
router.post('/groups', (req, res) => {
  const { name, members, avatar } = req.body || {};
  const adminId = authUser(req, res, req.body?.adminId);
  if (!adminId) return;
  const cleanName = String(name || '').trim().slice(0, 50);
  if (!cleanName || !Array.isArray(members) || members.length < 1)
    return res.status(400).json({ error: 'adminId, name y members[] son requeridos' });

  const allMembers = [...new Set([adminId, ...members.filter(m => typeof m === 'string' && findUserById(m))])];
  if (allMembers.length < 2) return res.status(400).json({ error: 'Ninguno de los participantes está en OldFace' });

  const group = {
    id:          `group_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    name:        cleanName,
    adminId,
    members:     allMembers,
    memberNames: {},
    avatar:      validGroupAvatar(avatar) ? avatar : null,
    createdAt:   Date.now(),
    updatedAt:   Date.now(),
  };
  refreshMemberNames(group);
  groupStore.set(group.id, group);
  saveGroups();
  syncGroupChat(group);   // el chat del grupo vive en chatStore2 para unificar la lectura de mensajes
  for (const m of allMembers) if (m !== adminId) rtcEmit(m, 'chat:update', { chatId: groupChatId(group), reason: 'group' });

  return res.status(201).json(groupPublic(group));
});

/** PUT /groups/:groupId — { userId, name?, avatar? } cambia nombre y/o foto (cualquier miembro) */
router.put('/groups/:groupId', (req, res) => {
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  const { name, avatar } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!isGroupMember(g, userId)) return res.status(403).json({ error: 'No perteneces a este grupo' });
  const cleanName = typeof name === 'string' ? name.trim().slice(0, 50) : '';
  if (cleanName) g.name = cleanName;
  if (avatar === null) g.avatar = null;
  else if (avatar !== undefined) {
    if (!validGroupAvatar(avatar)) return res.status(400).json({ error: 'Imagen no válida o demasiado grande' });
    g.avatar = avatar;
  }
  g.updatedAt = Date.now();
  groupStore.set(g.id, g);
  saveGroups();
  syncGroupChat(g);
  return res.json(groupPublic(g));
});

/** POST /groups/:groupId/members — { requesterId, userIds[] } añade miembros (cualquier miembro puede) */
router.post('/groups/:groupId/members', (req, res) => {
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  const body = req.body || {};
  const requesterId = authUser(req, res, body.requesterId || body.adminId);
  if (!requesterId) return;
  if (!isGroupMember(g, requesterId)) return res.status(403).json({ error: 'No perteneces a este grupo' });
  const ids = [...new Set((Array.isArray(body.userIds) ? body.userIds : [body.userId])
    .filter(id => typeof id === 'string' && findUserById(id) && !g.members.includes(id)))];
  if (ids.length) {
    g.members.push(...ids);
    refreshMemberNames(g);
    g.updatedAt = Date.now();
    groupStore.set(g.id, g);
    saveGroups();
    syncGroupChat(g);
    for (const m of ids) rtcEmit(m, 'chat:update', { chatId: groupChatId(g), reason: 'group' });
  }
  return res.json({ ...groupPublic(g), added: ids.length });
});

/** DELETE /groups/:groupId/members/:userId — { requesterId } salir del grupo o expulsar (solo el administrador) */
router.delete('/groups/:groupId/members/:userId', (req, res) => {
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  const requesterId = authUser(req, res, req.body?.requesterId || req.query.requesterId);
  if (!requesterId) return;
  const targetId = req.params.userId;
  if (!isGroupMember(g, requesterId) || (targetId !== requesterId && g.adminId !== requesterId))
    return res.status(403).json({ error: 'Solo el administrador puede quitar miembros' });
  g.members = g.members.filter(m => m !== targetId);
  if (g.members.length === 0) {
    // Se fue el último: el grupo desaparece
    groupStore.delete(g.id);
    groupCalls.delete(g.id);
    chatStore2.delete(groupChatId(g));
    messageStore.delete(groupChatId(g));
    saveGroups(); saveChats(); saveMessages();
    return res.json({ success: true, deleted: true });
  }
  if (g.adminId === targetId) g.adminId = g.members[0];   // el administrador se fue → pasa al siguiente
  refreshMemberNames(g);
  g.updatedAt = Date.now();
  groupStore.set(g.id, g);
  saveGroups();
  syncGroupChat(g);
  return res.json({ success: true, group: groupPublic(g) });
});

// ── Llamadas de grupo ────────────────────────────────────────────────
// La sala de medios es `gcall__<groupId>__<inicio>`: así la app reconoce una llamada de grupo solo por el roomId
// (también cuando llega por la pantalla de llamada nativa de Android, que solo conserva el roomId).
// Cada uno entra y sale cuando quiere; la llamada sigue mientras quede alguien en la sala.
/** groupId → { roomId, callType, startedBy, startedAt, invited:Set } */
const groupCalls = new Map();
const GROUP_CALL_RING_MS = 60_000;   // lo que suena en los móviles; antes de eso no se da la llamada por vacía

/** Quién está en una sala del servidor RTC (null si no se puede saber) */
async function rtcRoomPeers(roomId) {
  const url = process.env.RTC_INTERNAL_URL, secret = process.env.RTC_SECRET;
  if (!url || !secret) return null;
  try {
    const r = await fetch(`${url}/rtc/internal/rooms/${encodeURIComponent(roomId)}`, {
      headers: { 'x-internal-secret': secret }, signal: AbortSignal.timeout(3000),
    });
    if (!r.ok) return null;
    return (await r.json()).peers || [];
  } catch { return null; }
}

/** Llamada en curso del grupo, comprobando que de verdad queda alguien en la sala */
async function activeGroupCall(groupId) {
  const call = groupCalls.get(groupId);
  if (!call) return null;
  const peers = await rtcRoomPeers(call.roomId);
  const age = Date.now() - call.startedAt;
  const empty = peers ? peers.length === 0 : age > 3 * 3600_000;
  if (empty && age > GROUP_CALL_RING_MS) {
    if (groupCalls.get(groupId) === call) groupCalls.delete(groupId);
    return null;
  }
  return { ...call, peers: peers || [] };
}

/** Hacer sonar la llamada en los móviles de `userIds` (señal en vivo + aviso push, como una llamada normal) */
function ringGroupCall(g, call, fromId, userIds) {
  const fromName = findUserById(fromId)?.name || fromId;
  for (const to of userIds) {
    if (!to || to === fromId) continue;
    call.invited.add(to);
    rtcEmit(to, 'signal', {
      from: fromId, fromName, type: 'call_invite', ts: Date.now(),
      payload: { callType: call.callType, callerName: fromName, roomId: call.roomId, groupId: g.id, groupName: g.name },
    });
    dataToUser(to, {
      type: 'call', callType: call.callType, callerId: fromId,
      // La pantalla nativa solo muestra este nombre: grupo + quién llama
      callerName: `${g.name} · ${fromName}`, calleeId: to,
      roomId: call.roomId, groupId: g.id, groupName: g.name, ts: Date.now(),
    });
  }
}

/** Dejar de hacer sonar (la llamada terminó sin que contestaran) */
function stopRingingGroupCall(call, fromId) {
  for (const to of call.invited) {
    if (to === fromId) continue;
    rtcEmit(to, 'signal', { from: fromId, type: 'call_cancel', ts: Date.now(), payload: { roomId: call.roomId } });
    dataToUser(to, { type: 'call_cancel', callerId: fromId, ts: Date.now() });
  }
}

/** GET /groups/:groupId/call?userId= — llamada en curso (o null) con quién está dentro */
router.get('/groups/:groupId/call', async (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  if (!isGroupMember(g, uid)) return res.status(403).json({ error: 'No perteneces a este grupo' });
  const call = await activeGroupCall(g.id);
  if (!call) return res.json({ call: null });
  return res.json({ call: { roomId: call.roomId, callType: call.callType, startedBy: call.startedBy, startedAt: call.startedAt,
                            peers: call.peers.map(p => ({ userId: p.userId, name: g.memberNames?.[p.userId] || p.name })) } });
});

/**
 * POST /groups/:groupId/call — { userId, callType: 'voice'|'video' }
 * Si ya hay una llamada en curso se devuelve esa (para unirse); si no, se crea y suena en los móviles del resto.
 */
router.post('/groups/:groupId/call', async (req, res) => {
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  const { callType } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!isGroupMember(g, userId)) return res.status(403).json({ error: 'No perteneces a este grupo' });
  const existing = await activeGroupCall(g.id);
  if (existing) return res.json({ roomId: existing.roomId, callType: existing.callType, groupName: g.name, joined: true });
  const call = {
    roomId: `gcall__${g.id}__${Date.now()}`,
    callType: callType === 'video' ? 'video' : 'voice',
    startedBy: userId, startedAt: Date.now(), invited: new Set(),
  };
  groupCalls.set(g.id, call);
  ringGroupCall(g, call, userId, g.members);
  return res.json({ roomId: call.roomId, callType: call.callType, groupName: g.name, joined: false });
});

/** POST /groups/:groupId/call/invite — { userId, inviteeIds[] } avisar a más gente durante la llamada */
router.post('/groups/:groupId/call/invite', (req, res) => {
  const g = groupStore.get(req.params.groupId);
  if (!g) return res.status(404).json({ error: 'Grupo no encontrado' });
  const { inviteeIds } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!isGroupMember(g, userId)) return res.status(403).json({ error: 'No perteneces a este grupo' });
  const call = groupCalls.get(g.id);
  if (!call) return res.status(404).json({ error: 'La llamada ya terminó' });
  const ids = (Array.isArray(inviteeIds) ? inviteeIds : []).filter(id => typeof id === 'string' && findUserById(id)).slice(0, 50);
  ringGroupCall(g, call, userId, ids);
  return res.json({ success: true, invited: ids.length });
});

/** POST /groups/:groupId/call/leave — { userId } salgo yo; si no queda nadie, la llamada termina y deja de sonar */
router.post('/groups/:groupId/call/leave', async (req, res) => {
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const g = groupStore.get(req.params.groupId);
  const call = g ? groupCalls.get(g.id) : null;
  if (!call || !isGroupMember(g, userId)) return res.json({ ended: false });
  const peers = await rtcRoomPeers(call.roomId);
  const others = (peers || []).filter(p => p.userId !== userId);
  if (peers && others.length === 0) {
    if (groupCalls.get(g.id) === call) groupCalls.delete(g.id);
    stopRingingGroupCall(call, userId);
    return res.json({ ended: true });
  }
  return res.json({ ended: false, remaining: others.length });
});

// Limpieza: llamadas que se quedaron vacías (p. ej. la app se cerró sin avisar)
setInterval(() => { for (const id of [...groupCalls.keys()]) activeGroupCall(id).catch(() => {}); }, 30_000).unref?.();

// ════════════════════════════════════════════════════════════════
//  REGISTRO DE LLAMADAS
// ════════════════════════════════════════════════════════════════

/** POST /call-log — Registra una llamada realizada o recibida */
router.post('/call-log', (req, res) => {
  const { contactId, contactName, type, duration, direction, timestamp } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (!contactId) return res.status(400).json({ error: 'userId y contactId son requeridos' });

  const entry = {
    id:          `call_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    userId, contactId,
    contactName: contactName || contactId,
    type:        type || 'voice',
    duration:    duration || 0,
    direction:   direction || 'outgoing',
    timestamp:   timestamp || Date.now(),
  };

  // Guardar en el log del llamante
  const myLog = callLogStore.get(userId) || [];
  myLog.unshift(entry);
  if (myLog.length > 100) myLog.length = 100;
  callLogStore.set(userId, myLog);

  // Si es saliente, guardar también en el log del destinatario como "incoming"
  if (direction === 'outgoing') {
    // Buscar el nombre del llamante para mostrárselo al destinatario
    const callerUser = [...userStore.values()].find(u => u.userId === userId);
    const contactEntry = {
      ...entry,
      userId:      contactId,
      contactId:   userId,
      contactName: callerUser?.name || userId,
      direction:   'incoming',
    };
    const contactLog = callLogStore.get(contactId) || [];
    contactLog.unshift(contactEntry);
    if (contactLog.length > 100) contactLog.length = 100;
    callLogStore.set(contactId, contactLog);
  }

  saveCallLog();
  return res.json({ success: true, id: entry.id });
});

/** GET /call-log?userId= — Obtiene el historial de llamadas de un usuario */
router.get('/call-log', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const log = callLogStore.get(userId) || [];
  return res.json({ calls: log });
});

/** DELETE /call-log?userId= — Borra todo el historial de llamadas del usuario */
router.delete('/call-log', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  callLogStore.set(userId, []);
  saveCallLog();
  return res.json({ success: true });
});

/** DELETE /call-log/:callId?userId= — Borra una llamada específica */
router.delete('/call-log/:callId', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const log = callLogStore.get(userId) || [];
  const idx = log.findIndex(c => c.id === req.params.callId);
  if (idx === -1) return res.status(404).json({ error: 'Llamada no encontrada' });
  log.splice(idx, 1);
  callLogStore.set(userId, log);
  saveCallLog();
  return res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  DIRECTOS
// ════════════════════════════════════════════════════════════════

// Quién emite: de momento solo las cuentas autorizadas en el Administrador (por email o userId); con el interruptor
// "Todos los usuarios" puede emitir cualquiera. Cada directo es SOLO para el emisor y sus contactos (los elegidos al
// crearlo o, si no eligió, todos); desde 2026-10-21 ya no hay directos públicos. Si tiene precio, el contacto necesita
// un PASE (pagado con tarjeta o con un código del emisor: payments/live.js). Las grabaciones (las hace el servidor RTC)
// siguen la misma regla y quedan en el canal del anfitrión; solo él las edita, publica/oculta o borra (y el Administrador).

const DEFAULT_BROADCASTERS = ['williamduarte0412@gmail.com'];
let liveSettings = loadJSON('live_settings.json', { mode: 'admin', broadcasters: DEFAULT_BROADCASTERS });
const saveLiveSettings = () => saveJSON('live_settings.json', liveSettings);
const liveRecStore = new Map(Object.entries(loadJSON('live_recordings.json', {})));   // id → grabación
const saveLiveRecs = () => saveJSON('live_recordings.json', Object.fromEntries(liveRecStore));
// Público (cualquier usuario con sesión, decidido 2026-11-10 con Social) o solo contactos
const LIVE_VISIBILITY = ['contacts', 'public'];
// Los directos y grabaciones con una visibilidad desconocida pasan a ser solo para contactos
(function contactsOnly() {
  let d = 0, r = 0;
  for (const x of directoStore.values()) if (!LIVE_VISIBILITY.includes(x.visibility)) { x.visibility = 'contacts'; d++; }
  for (const x of liveRecStore.values()) if (!LIVE_VISIBILITY.includes(x.visibility)) { x.visibility = 'contacts'; r++; }
  if (d) saveDirectos();
  if (r) saveLiveRecs();
  if (d || r) console.log(`[directos] ${d} directos y ${r} grabaciones pasan a "solo contactos"`);
})();

/** ¿Puede emitir directos? (modo "todos" o cuenta autorizada por email o userId) */
function canBroadcast(userId) {
  const u = findUserById(userId);
  if (!u) return false;
  if (liveSettings.mode === 'all') return true;
  const list = (liveSettings.broadcasters || []).map(s => String(s).trim().toLowerCase());
  return list.includes(String(u.email || '').toLowerCase()) || list.includes(userId.toLowerCase());
}

/** Sesión real (token firmado) del usuario que hace la petición; responde 401 si no la hay */
function requireSession(req, res) {
  const userId = req.body?.userId || req.query.userId;
  if (!userId || !verifyRtcToken(bearer(req), userId)) { res.status(401).json({ error: 'Sesión no válida' }); return null; }
  return userId;
}

/** Contactos elegidos (teléfonos o userIds) → userIds */
const pickedUserIds = (list) => (Array.isArray(list) ? list : [])
  .map(c => findUserById(c)?.userId || userStore.get(normalizePhone(String(c)))?.userId).filter(Boolean);

/**
 * Quién puede ver algo de `ownerId` compartido con `contacts`: los elegidos o, si no eligió, todos sus contactos.
 * Público → null (cualquier usuario con sesión).
 */
function audienceOf(ownerId, visibility, contacts) {
  if (visibility === 'public') return null;
  const set = contacts?.length ? new Set(pickedUserIds(contacts)) : contactsOf(ownerId);
  set.delete(ownerId);
  return set;
}
const directoAudience = (d) => audienceOf(d.creatorId, d.visibility, d.contacts);
function canSeeShared(ownerId, visibility, contacts, viewerId) {
  if (!viewerId || !findUserById(viewerId)) return false;
  if (ownerId === viewerId) return true;
  const aud = audienceOf(ownerId, visibility, contacts);
  // Lo público tampoco lo ve quien ha bloqueado al emisor (o al que ha bloqueado) en Social
  return aud === null ? !social.blockedEither(ownerId, viewerId) : aud.has(viewerId);
}
const canSeeDirecto = (d, viewerId) => canSeeShared(d.creatorId, d.visibility, d.contacts, viewerId);

// ── Precio y pase ──
const livePrice = (d) => Math.max(0, Number(d?.price) || 0);
/** Precio que pide el emisor: 0 (gratis) o entre MIN y MAX euros */
function cleanPrice(v) {
  const p = Math.round((Number(v) || 0) * 100) / 100;
  if (p < 0) return null;
  if (p === 0) return 0;
  if (p < livePay.MIN_PRICE || p > livePay.MAX_PRICE) return null;
  return p;
}
/** ¿Puede VER el contenido? (contacto y, si es de pago, con pase; el emisor siempre) */
const canWatchDirecto = (d, viewerId) => canSeeDirecto(d, viewerId)
  && (d.creatorId === viewerId || livePrice(d) === 0 || livePay.hasPass(d.id, viewerId));

/** A los demás no se les enseña con quién lo compartió el anfitrión */
const directoFor = (d, viewerId) => {
  const creator = findUserById(d.creatorId);
  const base = { ...d, visibility: cleanVisibility(d.visibility), creatorName: creator?.name || null, price: livePrice(d),
                 locked: !canWatchDirecto(d, viewerId) };
  return d.creatorId === viewerId ? base : { ...base, contacts: [] };
};
const cleanVisibility = (v) => (LIVE_VISIBILITY.includes(v) ? v : 'contacts');
const cleanText = (s, max) => String(s ?? '').replace(/[\u0000-\u0008\u000b-\u001f]/g, '').trim().slice(0, max);

// Pases, cobros con tarjeta, códigos de promoción, ganancias y retiradas (payments/live.js). Va aquí, antes de
// GET /directos/:id, para que /directos/pay/config, /directos/earnings… no se confundan con un id de directo.
const livePay = require('./payments/live')({
  router, authUser, requireSession: (req, res) => requireSession(req, res), adminAuth: (req, res, next) => adminAuth(req, res, next),
  loadJSON, saveJSON, secret: process.env.RTC_SECRET, findUserById: (id) => findUserById(id),
  notify: (userId, title, body) => pushToUser(userId, title, body, { type: 'live_pay' }),
  // Destino de un pago o código: solo si el usuario puede verlo (contacto); si no, null
  getTarget: (kind, id, viewerId) => {
    if (kind === 'recording') {
      const r = liveRecStore.get(id);
      if (!r || !canSeeRecording(r, viewerId)) return null;
      return { directoId: r.directoId, ownerId: r.ownerId, price: recordingPrice(r), title: r.title };
    }
    const d = directoStore.get(id);
    if (!d || !canSeeDirecto(d, viewerId)) return null;
    return { directoId: d.id, ownerId: d.creatorId, price: livePrice(d), title: d.title };
  },
});

/** GET /directos/permissions?userId= — ¿puede emitir este usuario? */
router.get('/directos/permissions', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  res.json({ canBroadcast: canBroadcast(uid), mode: liveSettings.mode });
});

/** GET /directos?userId= — directos que puede ver el usuario */
router.get('/directos', async (req, res) => {
  const viewerId = authUser(req, res, req.query.userId);
  if (!viewerId) return;
  const counts = await liveViewerCounts();
  const list = [...directoStore.values()].filter(d => canSeeDirecto(d, viewerId))
    .sort((a, b) => b.createdAt - a.createdAt)
    .map(d => ({ ...directoFor(d, viewerId), creatorAvatar: avatarFor(findUserById(d.creatorId), viewerId),
                 creatorFollowed: social.isFollowing(viewerId, d.creatorId),
                 ...(d.status === 'live' && counts ? { viewers: counts[d.id] || 0 } : {}) }));
  return res.json({ directos: list });
});

/** Espectadores de cada directo en marcha, según el servidor RTC (se recuerda 5 s; null si no se puede saber) */
let liveViewersCache = { at: 0, data: null };
async function liveViewerCounts() {
  const url = process.env.RTC_INTERNAL_URL, secret = process.env.RTC_SECRET;
  if (!url || !secret) return null;
  if (Date.now() - liveViewersCache.at < 5000) return liveViewersCache.data;
  let data = null;
  try {
    const r = await fetch(`${url}/rtc/internal/lives/viewers`, { headers: { 'x-internal-secret': secret }, signal: AbortSignal.timeout(1500) });
    if (r.ok) data = (await r.json()).viewers || {};
  } catch { /* sin datos: la lista sale igual, sin el contador */ }
  liveViewersCache = { at: Date.now(), data };
  return data;
}

/** POST /directos — { userId, title, description, scheduledAt, visibility, contacts, price } (Bearer) */
router.post('/directos', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  if (!canBroadcast(userId)) return res.status(403).json({ error: 'Tu cuenta no tiene permiso para hacer directos' });
  const title = cleanText(req.body.title, 120);
  if (!title) return res.status(400).json({ error: 'El nombre del directo es obligatorio' });
  const { scheduledAt, contacts } = req.body;
  const price = cleanPrice(req.body.price);
  if (price === null) return res.status(400).json({ error: `El precio debe ser 0 (gratis) o de ${livePay.MIN_PRICE} a ${livePay.MAX_PRICE} €` });
  const directo = {
    id:          `directo_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    creatorId:   userId, title, description: cleanText(req.body.description, 1000),
    scheduledAt: scheduledAt || null, visibility: cleanVisibility(req.body.visibility),
    contacts:    Array.isArray(contacts) ? contacts.slice(0, 3000) : [],
    price,       status: 'scheduled',
    createdAt:   Date.now(), viewerCount: 0,
  };
  directoStore.set(directo.id, directo);
  saveDirectos();
  return res.status(201).json(directoFor(directo, userId));
});

/** GET /directos/:id?userId= — un directo (no existe para quien no puede verlo) */
router.get('/directos/:id', (req, res, next) => {
  if (req.params.id === 'recordings') return next();   // GET /directos/recordings va más abajo
  // El servidor RTC pregunta en nombre de quien entra (secreto interno); la app, con su sesión
  const viewerId = isInternalRequest(req) ? (req.query.userId || null) : authUser(req, res, req.query.userId);
  if (!viewerId) return res.headersSent ? undefined : res.status(404).json({ error: 'Directo no encontrado' });
  const d = directoStore.get(req.params.id);
  if (!d || !canSeeDirecto(d, viewerId)) return res.status(404).json({ error: 'Directo no encontrado' });
  const creator = findUserById(d.creatorId);
  // canWatch: el servidor RTC solo deja entrar a ver (live:join / rtc:join) si es true
  return res.json({ ...directoFor(d, viewerId), creatorAvatar: avatarFor(creator, viewerId),
                    hostCanBroadcast: canBroadcast(d.creatorId), canWatch: canWatchDirecto(d, viewerId) });
});

/**
 * Avisa a su público de que un directo ha empezado. Si es público: a sus contactos y, en Social, a sus seguidores
 * (notificación solo a los que tienen la campana activada); nunca a todo OldFace.
 */
function notifyLiveStarted(d) {
  const hostName = findUserById(d.creatorId)?.name || 'Alguien';
  const aud = directoAudience(d);
  const to = aud === null ? [...contactsOf(d.creatorId)].filter(id => !social.blockedEither(d.creatorId, id)) : [...aud];
  for (const userId of to) {
    rtcEmit(userId, 'live:started', { directoId: d.id, title: d.title, hostName });
    const T = pushText(userId);
    pushToUser(userId, T.isLive(hostName), d.title || T.tapToWatch, { type: 'live', directoId: d.id });
  }
  if (aud === null) social.notifyLive(d, new Set(to));
}

/** PUT /directos/:id — { userId, …campos, status } solo el anfitrión (Bearer) */
router.put('/directos/:id', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  const d = directoStore.get(req.params.id);
  if (!d || d.creatorId !== userId) return res.status(404).json({ error: 'Directo no encontrado' });
  const { title, description, scheduledAt, visibility, contacts, price, status } = req.body;
  if (status !== undefined && !['scheduled', 'live', 'ended'].includes(status)) return res.status(400).json({ error: 'Estado no válido' });
  const goingLive = status === 'live' && d.status !== 'live';
  if (goingLive && !canBroadcast(userId)) return res.status(403).json({ error: 'Tu cuenta no tiene permiso para hacer directos' });
  if (price !== undefined && cleanPrice(price) === null)
    return res.status(400).json({ error: `El precio debe ser 0 (gratis) o de ${livePay.MIN_PRICE} a ${livePay.MAX_PRICE} €` });
  if (goingLive) d.startedAt = Date.now();
  if (status === 'ended' && d.status !== 'ended') d.endedAt = Date.now();
  if (title       !== undefined && cleanText(title, 120)) d.title = cleanText(title, 120);
  if (description !== undefined) d.description = cleanText(description, 1000);
  if (scheduledAt !== undefined) d.scheduledAt = scheduledAt || null;
  if (visibility  !== undefined) d.visibility  = cleanVisibility(visibility);
  if (contacts    !== undefined) d.contacts    = Array.isArray(contacts) ? contacts.slice(0, 3000) : [];
  if (price       !== undefined) d.price       = cleanPrice(price);
  if (status      !== undefined) d.status      = status;
  directoStore.set(d.id, d);
  saveDirectos();
  if (goingLive) notifyLiveStarted(d);
  return res.json(directoFor(d, userId));
});

/**
 * Invitar a contactos a un directo en marcha (2026-12-03): aviso al móvil "X te invita a su directo".
 * Solo el anfitrión, solo a sus contactos que ya pueden ver ese directo (no abre la puerta a nadie más) y como mucho
 * una invitación por persona y directo cada 10 minutos. Devuelve cuántos avisos se mandaron.
 */
const liveInvites = new Map();   // `${directoId}|${userId}` → hora de la última invitación (solo en memoria)
const LIVE_INVITE_GAP = 10 * 60_000;

/** GET /directos/:id/invitable — contactos del anfitrión que pueden ver este directo (para la hoja Invitar) */
router.get('/directos/:id/invitable', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  const d = directoStore.get(req.params.id);
  if (!d || d.creatorId !== userId) return res.status(404).json({ error: 'Directo no encontrado' });
  const list = [...contactsOf(userId)]
    .filter(id => id !== userId && canSeeDirecto(d, id) && !social.blockedEither(userId, id))
    .map(id => { const u = findUserById(id); return u ? { userId: id, name: u.name || 'OldFace', avatar: avatarFor(u, userId),
                                                          invited: Date.now() - (liveInvites.get(`${d.id}|${id}`) || 0) < LIVE_INVITE_GAP } : null; })
    .filter(Boolean)
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  return res.json({ contacts: list });
});

/** POST /directos/:id/invite — { userIds: [...] } (Bearer, solo el anfitrión y con el directo en vivo) */
router.post('/directos/:id/invite', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  const d = directoStore.get(req.params.id);
  if (!d || d.creatorId !== userId) return res.status(404).json({ error: 'Directo no encontrado' });
  if (d.status !== 'live') return res.status(400).json({ error: 'El directo no está en marcha' });
  const ids = Array.isArray(req.body?.userIds) ? [...new Set(req.body.userIds.filter(x => typeof x === 'string'))] : [];
  if (!ids.length || ids.length > 50) return res.status(400).json({ error: 'Elige entre 1 y 50 contactos' });
  const hostName = findUserById(userId)?.name || 'Alguien';
  const mine = contactsOf(userId);
  let sent = 0;
  for (const id of ids) {
    if (id === userId || !findUserById(id) || !mine.has(id)) continue;
    if (!canSeeDirecto(d, id) || social.blockedEither(userId, id)) continue;
    const key = `${d.id}|${id}`;
    if (Date.now() - (liveInvites.get(key) || 0) < LIVE_INVITE_GAP) continue;
    liveInvites.set(key, Date.now());
    const T = pushText(id);
    pushToUser(id, T.liveInvite(hostName), d.title || T.tapToWatch, { type: 'live', directoId: d.id });
    rtcEmit(id, 'live:started', { directoId: d.id, title: d.title, hostName });
    sent++;
  }
  return res.json({ sent });
});

/** DELETE /directos/:id?userId= — solo el anfitrión (Bearer); sus grabaciones se quedan en el canal */
router.delete('/directos/:id', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  const d = directoStore.get(req.params.id);
  if (!d || d.creatorId !== userId) return res.status(404).json({ error: 'Directo no encontrado' });
  directoStore.delete(req.params.id);
  saveDirectos();
  return res.json({ success: true });
});

// ── Grabaciones (canal de cada usuario) ─────────────────────────────
const canSeeRecording = (r, viewerId) => r.ownerId === viewerId
  || (r.published && !r.hiddenByAdmin && canSeeShared(r.ownerId, r.visibility, r.contacts, viewerId)
    // Dirigida a una zona (Publicar → Ubicación): fuera de ella solo la sigue viendo quien ya la había pagado
    && (social.inZone(r.zone, viewerId) || livePay.hasPass(r.directoId, viewerId)));
/** Precio de una grabación: el de su directo (si ya se borró, el que tenía al grabarse) */
const recordingPrice = (r) => livePrice(directoStore.get(r.directoId) || r);
const canWatchRecording = (r, viewerId) => canSeeRecording(r, viewerId)
  && (r.ownerId === viewerId || recordingPrice(r) === 0 || livePay.hasPass(r.directoId, viewerId));
/** Lo que ve cada uno: el vídeo (enlace firmado) solo si puede verlo; si no, la portada y el precio para pagarlo */
function recordingFor(r, viewerId) {
  const owner = findUserById(r.ownerId);
  const watch = canWatchRecording(r, viewerId);
  const { likedBy = [], recComments = [], ...rest } = r;
  const out = { ...rest, url: watch ? signedFileUrl(r.file) : null, poster: r.poster ? signedFileUrl(r.poster) : null,
                price: recordingPrice(r), locked: !watch, ownerName: owner?.name || 'OldFace', ownerAvatar: avatarFor(owner, viewerId),
                likes: likedBy.length, liked: likedBy.includes(viewerId), comments: recComments.length,
                ownerFollowed: social.isFollowing(viewerId, r.ownerId) };
  delete out.file;
  if (r.ownerId !== viewerId) { out.contacts = []; delete out.zone; }
  return out;
}

// ── Portadas: un fotograma del vídeo en JPG (sin ella Android enseña su imagen gris de "play") ──
const FFMPEG = process.env.FFMPEG_PATH === 'none' ? null : [process.env.FFMPEG_PATH,
  path.join(__dirname, '..', '..', 'rtc-server', 'node_modules', 'ffmpeg-static', process.platform === 'win32' ? 'ffmpeg.exe' : 'ffmpeg')]
  .find(p => p && fs.existsSync(p)) || null;
function ffmpegFrame(input, output, at) {
  return new Promise((resolve) => {
    const p = require('child_process').spawn(FFMPEG, ['-y', '-ss', String(at), '-i', input, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '4', output],
      { stdio: 'ignore' });
    const t = setTimeout(() => p.kill('SIGKILL'), 60_000);
    p.on('close', () => { clearTimeout(t); resolve(fs.existsSync(output) && fs.statSync(output).size > 0); });
    p.on('error', () => { clearTimeout(t); resolve(false); });
  });
}
async function makePoster(r) {
  if (!FFMPEG || r.poster) return;
  const input = path.join(UPLOADS_DIR, path.basename(r.file));
  if (!fs.existsSync(input)) return;
  const name = path.basename(r.file).replace(/\.(webm|mp4)$/, '.jpg');
  const output = path.join(UPLOADS_DIR, name);
  const ok = await ffmpegFrame(input, output, Math.min(1, Math.max(0, (r.duration || 2) / 2))) || await ffmpegFrame(input, output, 0);
  if (!ok || !liveRecStore.has(r.id)) return;
  r.poster = name;
  saveLiveRecs();
}
// Al arrancar: portadas de las grabaciones que aún no tienen (de una en una, sin prisa)
setTimeout(async () => {
  for (const r of [...liveRecStore.values()]) if (!r.poster) await makePoster(r).catch(() => {});
}, 15_000).unref?.();

/** Servidor RTC → backend: grabación terminada de un directo (secreto interno) */
router.post('/internal/live-recordings', (req, res) => {
  const hdr = req.get('x-internal-secret') || '';
  const secret = process.env.RTC_SECRET || '';
  if (!secret || hdr.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(hdr), Buffer.from(secret)))
    return res.status(401).json({ error: 'unauthorized' });
  const { liveId, hostId, file, size, duration, startedAt, endedAt } = req.body || {};
  if (!/^live_[\w-]+\.(webm|mp4)$/.test(String(file || ''))) return res.status(400).json({ error: 'Archivo no válido' });
  const d = directoStore.get(liveId);
  const ownerId = d?.creatorId || hostId;
  if (!findUserById(ownerId)) return res.status(400).json({ error: 'Anfitrión desconocido' });
  const rec = {
    id: `lrec_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    directoId: liveId, ownerId, file,
    title: d?.title || 'Directo', description: d?.description || '',
    visibility: 'contacts', contacts: d?.contacts || [], price: livePrice(d),
    size: Number(size) || 0, duration: Number(duration) || 0,
    startedAt: Number(startedAt) || null, endedAt: Number(endedAt) || Date.now(), createdAt: Date.now(),
    published: true, hiddenByAdmin: false, views: 0,
  };
  liveRecStore.set(rec.id, rec);
  saveLiveRecs();
  console.log(`[directos] grabación ${rec.id} de ${ownerId}: ${file} (${Math.round(rec.size / 1048576)} MB, ${rec.duration} s)`);
  res.status(201).json({ id: rec.id });
  makePoster(rec).catch(() => {});
});

/** GET /directos/recordings?userId=&ownerId= — grabaciones que puede ver el usuario (de un canal o de todos) */
router.get('/directos/recordings', (req, res) => {
  const viewerId = authUser(req, res, req.query.userId);
  if (!viewerId) return;
  const ownerId = req.query.ownerId || null;
  const list = [...liveRecStore.values()]
    .filter(r => (!ownerId || r.ownerId === ownerId) && canSeeRecording(r, viewerId))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 300).map(r => recordingFor(r, viewerId));
  const owner = ownerId ? findUserById(ownerId) : null;
  res.json({ recordings: list, channel: owner ? { userId: owner.userId, name: owner.name, avatar: avatarFor(owner, viewerId) } : null });
});

/** POST /directos/recordings/:id/view — { userId } una reproducción más */
router.post('/directos/recordings/:id/view', (req, res) => {
  const viewerId = authUser(req, res, req.body?.userId);
  if (!viewerId) return;
  const r = liveRecStore.get(req.params.id);
  if (!r || !canWatchRecording(r, viewerId)) return res.status(404).json({ error: 'Grabación no encontrada' });
  if (viewerId !== r.ownerId) { r.views = (r.views || 0) + 1; saveLiveRecs(); }
  res.json({ views: r.views || 0 });
});

// ── Me gusta y comentarios de las grabaciones (2026-12-02): solo quien puede VERLA (si es de pago, con pase) ──
const MAX_REC_COMMENTS = 2000;
function recLike(req, res, on) {
  const uid = authUser(req, res, req.body?.userId || req.query.userId);
  if (!uid) return;
  const r = liveRecStore.get(req.params.id);
  if (!r || !canWatchRecording(r, uid)) return res.status(404).json({ error: 'Grabación no encontrada' });
  const list = r.likedBy || [];
  const has = list.includes(uid);
  if (on && !has) { r.likedBy = [...list, uid]; saveLiveRecs(); }
  else if (!on && has) { r.likedBy = list.filter(x => x !== uid); saveLiveRecs(); }
  res.json({ liked: on, likes: (r.likedBy || []).length });
}
/** POST /directos/recordings/:id/like y DELETE — me gusta / quitarlo */
router.post('/directos/recordings/:id/like', (req, res) => recLike(req, res, true));
router.delete('/directos/recordings/:id/like', (req, res) => recLike(req, res, false));

const recCommentFor = (c, r, viewerId) => {
  const u = findUserById(c.userId);
  return { id: c.id, text: c.text, createdAt: c.createdAt, author: { userId: c.userId, name: u?.name || 'OldFace', avatar: avatarFor(u, viewerId) },
           mine: c.userId === viewerId, canDelete: c.userId === viewerId || r.ownerId === viewerId };
};
/** GET /directos/recordings/:id/comments — de más antiguo a más nuevo (sin los de quien me bloquea o bloqueo en Social) */
router.get('/directos/recordings/:id/comments', (req, res) => {
  const viewerId = authUser(req, res, req.query.userId);
  if (!viewerId) return;
  const r = liveRecStore.get(req.params.id);
  if (!r || !canWatchRecording(r, viewerId)) return res.status(404).json({ error: 'Grabación no encontrada' });
  const list = (r.recComments || []).filter(c => findUserById(c.userId) && !social.blockedEither(c.userId, viewerId));
  res.json({ comments: list.slice(-300).map(c => recCommentFor(c, r, viewerId)), total: list.length });
});
/** POST /directos/recordings/:id/comments — { text } */
router.post('/directos/recordings/:id/comments', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const r = liveRecStore.get(req.params.id);
  if (!r || !canWatchRecording(r, uid)) return res.status(404).json({ error: 'Grabación no encontrada' });
  const text = cleanText(req.body?.text, 500);
  if (!text) return res.status(400).json({ error: 'El comentario está vacío' });
  const list = r.recComments || [];
  if (list.length >= MAX_REC_COMMENTS) return res.status(429).json({ error: 'Esta grabación ya tiene demasiados comentarios' });
  const c = { id: `lrc_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`, userId: uid, text, createdAt: Date.now() };
  r.recComments = [...list, c];
  saveLiveRecs();
  res.status(201).json({ comment: recCommentFor(c, r, uid), comments: r.recComments.length });
});
/** DELETE /directos/recordings/:id/comments/:commentId — su autor o el dueño de la grabación */
router.delete('/directos/recordings/:id/comments/:commentId', (req, res) => {
  const uid = authUser(req, res, req.query.userId || req.body?.userId);
  if (!uid) return;
  const r = liveRecStore.get(req.params.id);
  const c = r && (r.recComments || []).find(x => x.id === req.params.commentId);
  if (!c || (c.userId !== uid && r.ownerId !== uid)) return res.status(404).json({ error: 'Comentario no encontrado' });
  r.recComments = r.recComments.filter(x => x.id !== c.id);
  saveLiveRecs();
  res.json({ success: true, comments: r.recComments.length });
});

/** PUT /directos/recordings/:id — { userId, title, description, published, visibility, contacts, zone } solo el dueño (Bearer) */
router.put('/directos/recordings/:id', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  const r = liveRecStore.get(req.params.id);
  if (!r || r.ownerId !== userId) return res.status(404).json({ error: 'Grabación no encontrada' });
  const { title, description, published, visibility, contacts, zone } = req.body;
  const cleanedZone = zone === undefined ? undefined : social.cleanZone(zone);
  if (cleanedZone?.error) return res.status(400).json({ error: cleanedZone.error });
  if (cleanedZone !== undefined) r.zone = cleanedZone;
  if (title !== undefined && cleanText(title, 120)) r.title = cleanText(title, 120);
  if (description !== undefined) r.description = cleanText(description, 1000);
  if (published !== undefined) r.published = !!published;
  if (visibility !== undefined) r.visibility = cleanVisibility(visibility);
  if (contacts !== undefined) r.contacts = Array.isArray(contacts) ? contacts.slice(0, 3000) : [];
  saveLiveRecs();
  res.json(recordingFor(r, userId));
});

function deleteLiveRecording(r) {
  liveRecStore.delete(r.id);
  saveLiveRecs();
  try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(r.file))); } catch { /* ya no estaba */ }
  if (r.poster) try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(r.poster))); } catch { /* ya no estaba */ }
}

/** DELETE /directos/recordings/:id?userId= — solo el dueño (Bearer); borra también el vídeo */
router.delete('/directos/recordings/:id', (req, res) => {
  const userId = requireSession(req, res);
  if (!userId) return;
  const r = liveRecStore.get(req.params.id);
  if (!r || r.ownerId !== userId) return res.status(404).json({ error: 'Grabación no encontrada' });
  deleteLiveRecording(r);
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  SOCIAL — canales, seguir, publicaciones, comentarios y moderación (social/index.js)
// ════════════════════════════════════════════════════════════════
/** ¿Algún mensaje o estado usa este archivo de /uploads? (entonces no se borra con la publicación) */
function fileInUse(name) {
  const tail = `/files/${name}`;
  if (storiesList.some(s => String(s.content || '').endsWith(tail) || String(s.thumb || '').endsWith(tail))) return true;
  for (const list of messageStore.values()) {
    for (const m of list) if (String(m.url || '').endsWith(tail) || String(m.replyTo?.url || '').endsWith(tail)) return true;
  }
  return false;
}
const social = require('./social')({
  router, authUser, adminAuth: (req, res, next) => adminAuth(req, res, next), loadJSON, saveJSON, findUserById: (id) => findUserById(id),
  isContactOf, contactsOf, pushToUser, userLang, rtcEmit, absFileUrl, uploadsDir: UPLOADS_DIR, ffmpeg: FFMPEG, fileInUse,
  // Las grabaciones de directos que el visitante puede ver también cuentan como vídeos y visualizaciones del canal
  channelExtras: (ownerId, viewerId) => {
    const recs = [...liveRecStore.values()].filter(r => r.ownerId === ownerId && canSeeRecording(r, viewerId));
    return { videos: recs.length, views: recs.reduce((n, r) => n + (r.views || 0), 0) };
  },
});

// ════════════════════════════════════════════════════════════════
//  ADMIN PANEL
// ════════════════════════════════════════════════════════════════
// Credenciales en .env (ADMIN_EMAIL / ADMIN_PASSWORD); sin ellas el login queda desactivado
const ADMIN_EMAIL    = (process.env.ADMIN_EMAIL || '').trim().toLowerCase();
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const sameSecret = (a, b) => {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
};
const adminSessions  = new Map(); // token → expiry (24h)

setInterval(() => {
  const now = Date.now();
  for (const [t, exp] of adminSessions.entries()) if (now > exp) adminSessions.delete(t);
}, 3_600_000);

function adminAuth(req, res, next) {
  const token = req.headers['x-admin-token'] || req.query.token;
  if (!token) return res.status(401).json({ error: 'No autenticado' });
  const exp = adminSessions.get(token);
  if (!exp || Date.now() > exp) { adminSessions.delete(token); return res.status(401).json({ error: 'Sesión expirada' }); }
  next();
}

// Sirve el HTML del dashboard (GET directo, sin /api/)
app.get('/admin', (_req, res) => res.sendFile(path.join(__dirname, 'admin.html')));

// Todos los endpoints admin bajo /api/admin/ para que Plesk/Nginx los proxee correctamente
router.post('/admin/login', (req, res) => {
  const { email, password } = req.body || {};
  if (!ADMIN_EMAIL || !ADMIN_PASSWORD)
    return res.status(503).json({ error: 'Acceso de administrador no configurado' });
  const okEmail = sameSecret(String(email || '').trim().toLowerCase(), ADMIN_EMAIL);
  const okPass  = sameSecret(password || '', ADMIN_PASSWORD);
  if (!okEmail || !okPass)
    return res.status(401).json({ error: 'Credenciales incorrectas' });
  const token = crypto.randomBytes(32).toString('hex');
  adminSessions.set(token, Date.now() + 24 * 60 * 60 * 1000);
  res.json({ token });
});

router.get('/admin/stats', adminAuth, (_req, res) => {
  const today = new Date().toDateString();
  let totalMessages = 0;
  for (const msgs of messageStore.values()) if (Array.isArray(msgs)) totalMessages += msgs.length;
  let activeToday = 0;
  for (const u of userStore.values()) if (u.lastSeen && new Date(u.lastSeen).toDateString() === today) activeToday++;
  let calls = 0;
  for (const c of callLogStore.values()) if (Array.isArray(c)) calls += c.length;
  let revenue = 0;
  const subList = [...subStore.values()];
  for (const s of subList) { if (s.plan === 'member') revenue += 1; else if (s.plan === 'premium') revenue += 50; }
  const memberCount  = subList.filter(s => s.plan === 'member').length;
  const premiumCount = subList.filter(s => s.plan === 'premium').length;
  const freeCount    = userStore.size - memberCount - premiumCount;
  res.json({
    users: userStore.size, activeToday, chats: chatStore2.size,
    totalMessages, calls, groups: groupStore.size, revenue,
    planCounts: { free: Math.max(0, freeCount), member: memberCount, premium: premiumCount }
  });
});

router.get('/admin/users', adminAuth, (_req, res) => {
  const list = [];
  for (const [userId, u] of userStore.entries()) {
    const sub = subStore.get(userId) || { plan: 'free', since: null };
    let msgCount = 0;
    for (const msgs of messageStore.values()) if (Array.isArray(msgs)) msgCount += msgs.filter(m => m.sender === userId).length;
    list.push({ id: userId, name: u.name || '—', phone: u.phone || '—', email: u.email || null, avatar: u.avatar || null,
                registeredAt: u.registeredAt || null, lastSeen: u.lastSeen || null,
                plan: sub.plan, planSince: sub.since || null, msgCount });
  }
  list.sort((a, b) => (b.registeredAt || 0) - (a.registeredAt || 0));
  res.json({ users: list });
});

router.post('/admin/users/:userId/plan', adminAuth, (req, res) => {
  const { userId } = req.params;
  const { plan } = req.body || {};
  if (!['free','member','premium'].includes(plan)) return res.status(400).json({ error: 'Plan inválido' });
  if (!userStore.has(userId)) return res.status(404).json({ error: 'Usuario no encontrado' });
  subStore.set(userId, { plan, since: Date.now() });
  saveSubs();
  res.json({ success: true });
});

/** PUT /admin/users/:userId/email { email } — soporte: quien ha perdido su email o nunca lo guardó */
router.put('/admin/users/:userId/email', adminAuth, (req, res) => {
  const user = userStore.get(req.params.userId), email = validEmail(req.body?.email);
  if (!user) return res.status(404).json({ error: 'Usuario no encontrado' });
  if (!email) return res.status(400).json({ error: 'Email no válido' });
  setAccountEmail(user, email);
  res.json({ success: true, email });
});

router.delete('/admin/users/:userId', adminAuth, (req, res) => {
  const { userId } = req.params;
  userStore.delete(userId); subStore.delete(userId);
  saveUsers(); saveSubs();
  res.json({ success: true });
});

router.get('/admin/chats', adminAuth, (_req, res) => {
  const list = [];
  for (const [id, c] of chatStore2.entries()) {
    const msgs = messageStore.get(id) || [];
    const lastMsg = msgs.length ? (msgs[msgs.length - 1]?.timestamp || null) : null;
    list.push({ id, participants: c.participants || [], msgCount: msgs.length, lastMsg });
  }
  list.sort((a, b) => (b.lastMsg || 0) - (a.lastMsg || 0));
  res.json({ chats: list });
});

router.get('/admin/calls', adminAuth, (_req, res) => {
  const all = [];
  for (const calls of callLogStore.values()) if (Array.isArray(calls)) all.push(...calls);
  all.sort((a, b) => (b.ts || b.timestamp || 0) - (a.ts || a.timestamp || 0));
  res.json({ calls: all.slice(0, 200) });
});

// ── Apps del menú emergente que se pueden ocultar (Social, Karaoke y Poll: ocultas hasta que el administrador las muestre) ──
const APP_FEATURES = ['social', 'karaoke', 'poll', 'delivery'];
const appFeatures = { social: false, karaoke: false, poll: false, delivery: false, ...loadJSON('app_features.json', {}) };
const saveAppFeatures = () => saveJSON('app_features.json', appFeatures);

/** GET /app/features — { social, karaoke, poll }: qué apps salen en el menú (público: no tiene datos de nadie) */
router.get('/app/features', (_req, res) => res.json(appFeatures));

/** GET /admin/features — lo mismo, para el panel */
router.get('/admin/features', adminAuth, (_req, res) => res.json(appFeatures));

/** PUT /admin/features — { social?: bool, karaoke?: bool, poll?: bool } mostrar u ocultar cada app */
router.put('/admin/features', adminAuth, (req, res) => {
  const body = req.body || {};
  const keys = Object.keys(body);
  if (!keys.length || keys.some(k => !APP_FEATURES.includes(k) || typeof body[k] !== 'boolean'))
    return res.status(400).json({ error: 'Datos no válidos' });
  for (const k of keys) appFeatures[k] = body[k];
  saveAppFeatures();
  res.json(appFeatures);
});

// ── Directos: quién puede emitir y registro de grabaciones ─────────
/** GET /admin/live/settings — { mode: 'admin'|'all', broadcasters: [email|userId] } */
router.get('/admin/live/settings', adminAuth, (_req, res) => {
  const broadcasters = (liveSettings.broadcasters || []).map(b => {
    const key = String(b).toLowerCase();
    const u = [...userStore.values()].find(x => String(x.email || '').toLowerCase() === key || x.userId.toLowerCase() === key);
    return { id: b, user: u ? { userId: u.userId, name: u.name, phone: u.phone } : null };
  });
  res.json({ mode: liveSettings.mode, broadcasters });
});

/** PUT /admin/live/settings — { mode?, broadcasters? } */
router.put('/admin/live/settings', adminAuth, (req, res) => {
  const { mode, broadcasters } = req.body || {};
  if (mode !== undefined) {
    if (!['admin', 'all'].includes(mode)) return res.status(400).json({ error: 'Modo no válido' });
    liveSettings.mode = mode;
  }
  if (broadcasters !== undefined) {
    if (!Array.isArray(broadcasters)) return res.status(400).json({ error: 'Lista no válida' });
    liveSettings.broadcasters = [...new Set(broadcasters.map(b => String(b).trim().toLowerCase()).filter(Boolean))].slice(0, 100);
  }
  saveLiveSettings();
  res.json({ mode: liveSettings.mode, broadcasters: liveSettings.broadcasters });
});

/** GET /admin/live/recordings — todas las grabaciones (también las ocultas) */
router.get('/admin/live/recordings', adminAuth, (_req, res) => {
  const list = [...liveRecStore.values()].sort((a, b) => b.createdAt - a.createdAt).map(r => {
    const owner = findUserById(r.ownerId);
    return { ...r, url: signedFileUrl(r.file), poster: r.poster ? signedFileUrl(r.poster) : null, price: recordingPrice(r),
             ownerName: owner?.name || r.ownerId, ownerPhone: owner?.phone || null };
  });
  res.json({ recordings: list, totalSize: list.reduce((n, r) => n + (r.size || 0), 0) });
});

/** PUT /admin/live/recordings/:id — { hidden } ocultar/mostrar (moderación) */
router.put('/admin/live/recordings/:id', adminAuth, (req, res) => {
  const r = liveRecStore.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Grabación no encontrada' });
  r.hiddenByAdmin = !!req.body?.hidden;
  saveLiveRecs();
  res.json({ success: true, hiddenByAdmin: r.hiddenByAdmin });
});

router.delete('/admin/live/recordings/:id', adminAuth, (req, res) => {
  const r = liveRecStore.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Grabación no encontrada' });
  deleteLiveRecording(r);
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  POLL — encuestas integradas (https://oldface.app/poll)
// ════════════════════════════════════════════════════════════════
const POLL_COUNTRIES = [
  'España', 'México', 'Argentina', 'Colombia', 'Chile', 'Perú', 'Venezuela', 'Ecuador',
  'Guatemala', 'Cuba', 'Bolivia', 'República Dominicana', 'Honduras', 'Paraguay', 'El Salvador',
  'Nicaragua', 'Costa Rica', 'Panamá', 'Uruguay', 'Puerto Rico', 'Estados Unidos', 'Otro',
];
const POLL_SEX = ['male', 'female', 'other', 'prefer_not_say'];

const findUserById = (userId) => [...userStore.values()].find(u => u.userId === userId) || null;

function slugify(s) {
  return String(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)/g, '');
}

/** draft | scheduled | active | closed */
function pollStatus(p, now = Date.now()) {
  if (!p.isPublished) return 'draft';
  if (!p.isActive || (p.endsAt && p.endsAt <= now)) return 'closed';
  if (p.startsAt > now) return 'scheduled';
  return 'active';
}

function pollResults(p) {
  const votes  = pollVoteStore.get(p.id) || {};
  const counts = {};
  for (const optId of Object.values(votes)) counts[optId] = (counts[optId] || 0) + 1;
  const total = Object.keys(votes).length;
  return {
    totalVotes: total,
    options: p.options.map(o => ({
      id: o.id, text: o.text,
      count: counts[o.id] || 0,
      percentage: total ? Math.round(((counts[o.id] || 0) / total) * 100) : 0,
    })),
  };
}

function pollDemographics(p) {
  const voterIds = Object.keys(pollVoteStore.get(p.id) || {});
  const sex = {}, age = {}, nationality = {}, postalCode = {};
  let withProfile = 0;
  for (const uid of voterIds) {
    const pr = pollProfileStore.get(uid);
    if (!pr) continue;
    withProfile++;
    sex[pr.sex] = (sex[pr.sex] || 0) + 1;
    const a = pr.age;
    const range = a < 18 ? '< 18' : a < 25 ? '18-24' : a < 35 ? '25-34' : a < 45 ? '35-44' : a < 55 ? '45-54' : '55+';
    age[range] = (age[range] || 0) + 1;
    nationality[pr.nationality] = (nationality[pr.nationality] || 0) + 1;
    postalCode[pr.postalCode] = (postalCode[pr.postalCode] || 0) + 1;
  }
  return { totalVoters: withProfile, sex, age, nationality, postalCode };
}

function serializePoll(p, userId, { withDemographics = false } = {}) {
  const cat = p.categoryId ? pollCatStore.get(p.categoryId) : null;
  const votes = pollVoteStore.get(p.id) || {};
  return {
    id: p.id, title: p.title, description: p.description, type: p.type,
    category: cat ? { id: cat.id, name: cat.name, icon: cat.icon } : null,
    country: p.country || null, videoUrl: p.videoUrl || null,
    startsAt: p.startsAt, endsAt: p.endsAt, createdAt: p.createdAt,
    isPublished: p.isPublished, isActive: p.isActive,
    status: pollStatus(p),
    ...pollResults(p),
    myVote: userId ? (votes[userId] || null) : null,
    ...(withDemographics ? { demographics: pollDemographics(p) } : {}),
  };
}

/** Valida y normaliza el cuerpo de creación/edición de encuesta (admin) */
function parsePollInput(body, existing = null) {
  const { title, description, type, options, categoryId, country, videoUrl, startsAt, endsAt, isPublished } = body || {};
  if (!title || !String(title).trim()) return { error: 'El título es obligatorio' };
  const pollType = type === 'YES_NO' ? 'YES_NO' : 'MULTIPLE';
  const texts = pollType === 'YES_NO'
    ? ['Sí', 'No']
    : (Array.isArray(options) ? options : []).map(o => String(typeof o === 'object' ? o.text : o || '').trim()).filter(Boolean);
  if (texts.length < 2)  return { error: 'Debe haber al menos 2 opciones' };
  if (texts.length > 10) return { error: 'Máximo 10 opciones' };
  if (new Set(texts.map(t => t.toLowerCase())).size !== texts.length) return { error: 'Hay opciones repetidas' };
  const start = startsAt ? new Date(startsAt).getTime() : (existing?.startsAt ?? Date.now());
  const end   = endsAt   ? new Date(endsAt).getTime()   : null;
  if (Number.isNaN(start) || (end !== null && Number.isNaN(end))) return { error: 'Fechas inválidas' };
  if (end !== null && end <= start) return { error: 'La fecha de fin debe ser posterior a la de inicio' };
  if (categoryId && !pollCatStore.has(categoryId)) return { error: 'Categoría no válida' };

  // Conservar IDs de opciones existentes cuando el texto no cambia (no romper votos)
  const prevOpts = existing?.options || [];
  const opts = texts.map((text, i) => {
    const same = prevOpts.find(o => o.text === text);
    return same ? { id: same.id, text } : { id: `opt_${Date.now()}_${i}_${crypto.randomBytes(2).toString('hex')}`, text };
  });

  return {
    data: {
      title: String(title).trim(),
      description: description ? String(description).trim() : '',
      type: pollType, options: opts,
      categoryId: categoryId || null,
      country: country || null,
      videoUrl: videoUrl ? String(videoUrl).trim() : null,
      startsAt: start, endsAt: end,
      isPublished: isPublished !== false,
    },
  };
}

// ── POLL: endpoints de usuario ────────────────────────────────────

/** GET /poll/meta — categorías y listas para formularios */
router.get('/poll/meta', (_req, res) => {
  const categories = [...pollCatStore.values()].sort((a, b) => a.name.localeCompare(b.name, 'es'));
  res.json({ categories, countries: POLL_COUNTRIES });
});

/** GET /poll/polls?userId= — encuestas visibles (activas + cerradas) */
router.get('/poll/polls', (req, res) => {
  const userId = authUser(req, res, req.query.userId);   // marca qué votó: solo lo suyo
  if (!userId) return;
  const visible = [...pollStore.values()]
    .map(p => serializePoll(p, userId))
    .filter(p => p.status === 'active' || p.status === 'closed');
  const active   = visible.filter(p => p.status === 'active').sort((a, b) => b.startsAt - a.startsAt);
  const finished = visible.filter(p => p.status === 'closed')
    .sort((a, b) => (b.endsAt || b.startsAt) - (a.endsAt || a.startsAt)).slice(0, 50);
  res.json({ current: active[0] || null, active: active.slice(1), finished });
});

/** GET /poll/polls/:id?userId= — detalle con resultados y demografía */
router.get('/poll/polls/:id', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const p = pollStore.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Encuesta no encontrada' });
  const status = pollStatus(p);
  if (status === 'draft' || status === 'scheduled') return res.status(404).json({ error: 'Encuesta no disponible' });
  res.json({ poll: serializePoll(p, userId, { withDemographics: true }) });
});

/** POST /poll/polls/:id/vote — { userId, optionId } */
router.post('/poll/polls/:id/vote', (req, res) => {
  const { optionId } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const p = pollStore.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Encuesta no encontrada' });
  if (pollStatus(p) !== 'active') return res.status(400).json({ error: 'Esta encuesta no acepta votos' });
  if (!pollProfileStore.has(userId)) return res.status(409).json({ error: 'Completa tu perfil para votar', needsProfile: true });
  if (!p.options.some(o => o.id === optionId)) return res.status(400).json({ error: 'Opción no válida' });

  const votes = pollVoteStore.get(p.id) || {};
  if (votes[userId]) return res.status(409).json({ error: 'Ya has votado en esta encuesta' });
  votes[userId] = optionId;
  pollVoteStore.set(p.id, votes);
  savePollVotes();
  res.json({ success: true, poll: serializePoll(p, userId, { withDemographics: true }) });
});

/** GET /poll/profile/:userId */
router.get('/poll/profile/:userId', (req, res) => {
  const uid = authUser(req, res, req.params.userId);   // edad, sexo y código postal: solo el propio usuario
  if (!uid) return;
  res.json({ profile: pollProfileStore.get(uid) || null });
});

/** POST /poll/profile — { userId, age, sex, postalCode, nationality } */
router.post('/poll/profile', (req, res) => {
  const { age, sex, postalCode, nationality } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  const ageNum = parseInt(age, 10);
  if (Number.isNaN(ageNum) || ageNum < 16 || ageNum > 120) return res.status(400).json({ error: 'La edad debe estar entre 16 y 120' });
  if (!POLL_SEX.includes(sex)) return res.status(400).json({ error: 'Sexo no válido' });
  if (!postalCode || !/^[A-Za-z0-9 -]{3,10}$/.test(String(postalCode).trim())) return res.status(400).json({ error: 'Código postal no válido' });
  if (!POLL_COUNTRIES.includes(nationality)) return res.status(400).json({ error: 'Nacionalidad no válida' });
  const profile = { age: ageNum, sex, postalCode: String(postalCode).trim().toUpperCase(), nationality, updatedAt: Date.now() };
  pollProfileStore.set(userId, profile);
  savePollProfiles();
  res.json({ success: true, profile });
});

/** GET /poll/history?userId= — encuestas en las que ha votado el usuario */
router.get('/poll/history', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const list = [...pollStore.values()]
    .filter(p => (pollVoteStore.get(p.id) || {})[userId])
    .map(p => serializePoll(p, userId))
    .sort((a, b) => b.startsAt - a.startsAt);
  res.json({ polls: list });
});

// ── POLL: endpoints de administración ─────────────────────────────

router.get('/admin/poll/stats', adminAuth, (_req, res) => {
  const all = [...pollStore.values()];
  const byStatus = { draft: 0, scheduled: 0, active: 0, closed: 0 };
  for (const p of all) byStatus[pollStatus(p)]++;
  let totalVotes = 0;
  for (const v of pollVoteStore.values()) totalVotes += Object.keys(v).length;
  res.json({ polls: all.length, ...byStatus, totalVotes, profiles: pollProfileStore.size, categories: pollCatStore.size });
});

router.get('/admin/poll/polls', adminAuth, (_req, res) => {
  const list = [...pollStore.values()].map(p => serializePoll(p, null)).sort((a, b) => b.createdAt - a.createdAt);
  res.json({ polls: list });
});

router.get('/admin/poll/polls/:id', adminAuth, (req, res) => {
  const p = pollStore.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Encuesta no encontrada' });
  res.json({ poll: { ...serializePoll(p, null, { withDemographics: true }), categoryId: p.categoryId } });
});

router.post('/admin/poll/polls', adminAuth, (req, res) => {
  const { data, error } = parsePollInput(req.body);
  if (error) return res.status(400).json({ error });
  const poll = {
    id: `poll_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
    ...data, isActive: true, createdAt: Date.now(), updatedAt: Date.now(),
  };
  pollStore.set(poll.id, poll);
  savePolls();
  res.status(201).json({ poll: serializePoll(poll, null) });
});

router.put('/admin/poll/polls/:id', adminAuth, (req, res) => {
  const p = pollStore.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Encuesta no encontrada' });
  const { data, error } = parsePollInput(req.body, p);
  if (error) return res.status(400).json({ error });
  // Si ya hay votos, no permitir cambiar las opciones (falsearía resultados)
  const votes = pollVoteStore.get(p.id) || {};
  const sameOptions = data.options.length === p.options.length && data.options.every((o, i) => o.id === p.options[i].id);
  if (Object.keys(votes).length && !sameOptions)
    return res.status(409).json({ error: 'La encuesta ya tiene votos: no se pueden cambiar las opciones' });
  Object.assign(p, data, { updatedAt: Date.now() });
  pollStore.set(p.id, p);
  savePolls();
  res.json({ poll: serializePoll(p, null) });
});

/** POST /admin/poll/polls/:id/toggle — abrir/cerrar manualmente */
router.post('/admin/poll/polls/:id/toggle', adminAuth, (req, res) => {
  const p = pollStore.get(req.params.id);
  if (!p) return res.status(404).json({ error: 'Encuesta no encontrada' });
  if (pollStatus(p) === 'closed') {
    p.isActive = true;
    if (p.endsAt && p.endsAt <= Date.now()) p.endsAt = null; // reabrir quita la fecha de fin vencida
  } else {
    p.isActive = false;
  }
  p.updatedAt = Date.now();
  savePolls();
  res.json({ poll: serializePoll(p, null) });
});

router.delete('/admin/poll/polls/:id', adminAuth, (req, res) => {
  if (!pollStore.delete(req.params.id)) return res.status(404).json({ error: 'Encuesta no encontrada' });
  pollVoteStore.delete(req.params.id);
  savePolls(); savePollVotes();
  res.json({ success: true });
});

router.get('/admin/poll/categories', adminAuth, (_req, res) => {
  const count = {};
  for (const p of pollStore.values()) if (p.categoryId) count[p.categoryId] = (count[p.categoryId] || 0) + 1;
  const list = [...pollCatStore.values()].map(c => ({ ...c, polls: count[c.id] || 0 }))
    .sort((a, b) => a.name.localeCompare(b.name, 'es'));
  res.json({ categories: list });
});

router.post('/admin/poll/categories', adminAuth, (req, res) => {
  const { name, icon } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'El nombre es obligatorio' });
  const cat = { id: `cat_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    name: String(name).trim(), slug: slugify(name), icon: icon ? String(icon).trim() : null, createdAt: Date.now() };
  pollCatStore.set(cat.id, cat);
  savePollCats();
  res.status(201).json({ category: cat });
});

router.put('/admin/poll/categories/:id', adminAuth, (req, res) => {
  const c = pollCatStore.get(req.params.id);
  if (!c) return res.status(404).json({ error: 'Categoría no encontrada' });
  const { name, icon } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'El nombre es obligatorio' });
  Object.assign(c, { name: String(name).trim(), slug: slugify(name), icon: icon ? String(icon).trim() : null });
  savePollCats();
  res.json({ category: c });
});

router.delete('/admin/poll/categories/:id', adminAuth, (req, res) => {
  if (!pollCatStore.delete(req.params.id)) return res.status(404).json({ error: 'Categoría no encontrada' });
  let changed = false;
  for (const p of pollStore.values()) if (p.categoryId === req.params.id) { p.categoryId = null; changed = true; }
  savePollCats();
  if (changed) savePolls();
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  KARAOKE — catálogo de canciones (pista instrumental + letra LRC)
// ════════════════════════════════════════════════════════════════
const songRecCount = (songId) => [...karaokeRecStore.values()].filter(r => r.songId === songId).length;
const songSummary = (s) => {
  const g = s.genreId ? karaokeGenreStore.get(s.genreId) : null;
  return {
    id: s.id, title: s.title, artist: s.artist, audioUrl: s.audioUrl, coverUrl: s.coverUrl || null,
    duration: s.duration || 0, lyricsUrl: `/karaoke/songs/${s.id}/lyrics`, createdAt: s.createdAt, updatedAt: s.updatedAt || s.createdAt,
    genre: g ? { id: g.id, name: g.name, icon: g.icon || null } : null,
    published: s.published !== false, featured: !!s.featured,
    recordings: songRecCount(s.id),
  };
};
const isKaraokeBanned = (userId) => karaokeBanStore.has(userId);

const recSummary = (r) => {
  const song = karaokeSongStore.get(r.songId);
  const u = [...userStore.values()].find(x => x.userId === r.userId);
  // Dúos: la parte A abre el dúo; quien se une (parte B) apunta a ella con duetOf
  const first = r.duetOf ? karaokeRecStore.get(r.duetOf) : null;
  const partner = first ? [...userStore.values()].find(x => x.userId === first.userId) : null;
  return {
    id: r.id, userId: r.userId, userName: u?.name || 'Usuario', userAvatar: u?.avatar || null,
    songId: r.songId, songTitle: song?.title || 'Canción', songArtist: song?.artist || '',
    coverUrl: song?.coverUrl || null, audioUrl: r.audioUrl, video: !!r.video, duration: r.duration || 0, createdAt: r.createdAt,
    score: Number.isFinite(r.score) ? r.score : null,
    duetPart: r.duetPart || null, duetOf: r.duetOf || null,
    partnerName: first ? (partner?.name || 'Usuario') : null,
    duetJoins: r.duetPart && !r.duetOf ? [...karaokeRecStore.values()].filter(x => x.duetOf === r.id).length : 0,
  };
};

/**
 * POST /karaoke/upload?userId= — sube la grabación en binario (cuerpo = archivo, Content-Type = su tipo).
 * Las grabaciones con vídeo superan el límite de /upload-file (base64 en JSON, ~10 MB).
 */
const KARAOKE_UPLOAD_EXT = {
  'video/webm': '.webm', 'video/mp4': '.mp4', 'audio/webm': '.webm', 'audio/mp4': '.m4a', 'audio/ogg': '.ogg',
};
router.post('/karaoke/upload', express.raw({ type: () => true, limit: '120mb' }), (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  if (isKaraokeBanned(userId)) return res.status(403).json({ error: 'Tu cuenta no puede usar el karaoke' });
  const type = String(req.headers['content-type'] || '').split(';')[0].trim().toLowerCase();
  const ext = KARAOKE_UPLOAD_EXT[type];
  if (!ext) return res.status(415).json({ error: 'Formato de grabación no admitido' });
  if (!Buffer.isBuffer(req.body) || req.body.length < 1000) return res.status(400).json({ error: 'Grabación vacía' });
  const safeName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}${ext}`;
  try {
    fs.writeFileSync(path.join(UPLOADS_DIR, safeName), req.body);
    console.log(`[karaoke/upload] ${safeName} (${req.body.length} bytes)`);
    res.json({ url: `/files/${safeName}`, video: type.startsWith('video/') });
  } catch (err) {
    console.error('[karaoke/upload] Error:', err.message);
    res.status(500).json({ error: 'Error al guardar la grabación' });
  }
});

/**
 * POST /karaoke/recordings — { userId, songId, audioUrl (de /karaoke/upload), video, duration, score,
 *                              duetPart ('A' abre un dúo), duetOf (id del dúo al que se une → parte B) }
 */
router.post('/karaoke/recordings', (req, res) => {
  const { songId, audioUrl, duration, video, score, duetPart, duetOf } = req.body || {};
  const userId = authUser(req, res, req.body?.userId);
  if (!userId) return;
  if (isKaraokeBanned(userId)) return res.status(403).json({ error: 'Tu cuenta no puede usar el karaoke' });
  if (!karaokeSongStore.has(songId)) return res.status(404).json({ error: 'Canción no encontrada' });
  if (!audioUrl || !/^\/files\/[\w.-]+$/.test(audioUrl)) return res.status(400).json({ error: 'Grabación no válida' });
  let duet = {};
  if (duetOf) {
    const first = karaokeRecStore.get(duetOf);
    if (!first || !first.duetPart || first.duetOf) return res.status(404).json({ error: 'Ese dúo ya no existe' });
    if (first.songId !== songId) return res.status(400).json({ error: 'El dúo es de otra canción' });
    duet = { duetOf, duetPart: first.duetPart === 'A' ? 'B' : 'A' };
  } else if (duetPart) {
    if (!['A', 'B'].includes(duetPart)) return res.status(400).json({ error: 'Parte del dúo no válida' });
    duet = { duetPart };
  }
  const n = Number(score);
  const rec = { id: `rec_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`, userId, songId, audioUrl, video: !!video,
                duration: Math.max(0, Number(duration) || 0), createdAt: Date.now(),
                ...(Number.isFinite(n) ? { score: Math.max(0, Math.min(100, Math.round(n))) } : {}), ...duet };
  karaokeRecStore.set(rec.id, rec);
  saveKaraokeRecs();
  res.status(201).json({ recording: recSummary(rec) });
});

/** GET /karaoke/recordings?userId= — grabaciones del usuario (sin userId no se lista nada) */
router.get('/karaoke/recordings', (req, res) => {
  const userId = authUser(req, res, req.query.userId);
  if (!userId) return;
  const list = [...karaokeRecStore.values()]
    .filter(r => r.userId === userId)
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(recSummary);
  res.json({ recordings: list });
});

/** GET /karaoke/duets?userId= — dúos abiertos (parte A grabada) míos o de mis contactos */
router.get('/karaoke/duets', (req, res) => {
  const viewerId = authUser(req, res, req.query.userId);
  if (!viewerId) return;
  const list = [...karaokeRecStore.values()]
    .filter(r => r.duetPart && !r.duetOf && karaokeSongStore.get(r.songId)?.published !== false)
    .filter(r => r.userId === viewerId || isContactOf(r.userId, viewerId))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 100).map(recSummary);
  res.json({ duets: list });
});

/** GET /karaoke/recordings/:id — una grabación (enlace para compartir) */
router.get('/karaoke/recordings/:id', (req, res) => {
  const r = karaokeRecStore.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Grabación no encontrada' });
  res.json({ recording: recSummary(r) });
});

router.delete('/karaoke/recordings/:id', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const r = karaokeRecStore.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Grabación no encontrada' });
  if (r.userId !== uid) return res.status(403).json({ error: 'Solo puedes borrar tus grabaciones' });
  karaokeRecStore.delete(r.id);
  saveKaraokeRecs();
  try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(r.audioUrl))); } catch { /* ya no estaba */ }
  res.json({ success: true });
});

/** GET /karaoke/songs — catálogo para la app */
router.get('/karaoke/songs', (_req, res) => {
  const list = [...karaokeSongStore.values()].filter(s => s.published !== false).map(songSummary)
    .sort((a, b) => a.title.localeCompare(b.title, 'es'));
  res.json({ songs: list });
});

/** GET /karaoke/genres — géneros para filtrar el catálogo en la app */
router.get('/karaoke/genres', (_req, res) => {
  res.json({ genres: [...karaokeGenreStore.values()].sort((a, b) => a.name.localeCompare(b.name, 'es')) });
});

/** GET /karaoke/songs/:id/lyrics — letra sincronizada (formato LRC) */
router.get('/karaoke/songs/:id/lyrics', (req, res) => {
  const s = karaokeSongStore.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Canción no encontrada' });
  res.type('text/plain; charset=utf-8').send(s.lyrics || '');
});

router.get('/admin/karaoke/songs', adminAuth, (_req, res) => {
  res.json({ songs: [...karaokeSongStore.values()].map(s => ({ ...songSummary(s), lines: (s.lyrics || '').split('\n').filter(l => /^\[\d/.test(l)).length })) });
});

/** POST /admin/karaoke/songs — { title, artist, audioUrl (de /upload-file), lyrics (LRC), duration } */
router.post('/admin/karaoke/songs', adminAuth, (req, res) => {
  const { title, artist, audioUrl, coverUrl, lyrics, duration, genreId, published, featured } = req.body || {};
  if (genreId && !karaokeGenreStore.has(genreId)) return res.status(400).json({ error: 'Género no válido' });
  if (!title || !String(title).trim()) return res.status(400).json({ error: 'El título es obligatorio' });
  if (!audioUrl || !/^\/files\/[\w.-]+$/.test(audioUrl)) return res.status(400).json({ error: 'Sube la pista de audio' });
  if (coverUrl && !/^\/files\/[\w.-]+$/.test(coverUrl)) return res.status(400).json({ error: 'Portada no válida' });
  const lrc = String(lyrics || '').replace(/\r/g, '');
  if (!/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(lrc)) return res.status(400).json({ error: 'La letra debe estar en formato LRC: [mm:ss.xx] texto' });
  const song = {
    id: `song_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`,
    title: String(title).trim().slice(0, 80), artist: String(artist || '').trim().slice(0, 60),
    audioUrl, coverUrl: coverUrl || null, lyrics: lrc.slice(0, 50000), duration: Math.max(0, Number(duration) || 0), createdAt: Date.now(),
    genreId: genreId || null, published: published !== false, featured: !!featured,
  };
  karaokeSongStore.set(song.id, song);
  saveKaraokeSongs();
  res.status(201).json({ song: songSummary(song) });
});

router.delete('/admin/karaoke/songs/:id', adminAuth, (req, res) => {
  const s = karaokeSongStore.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Canción no encontrada' });
  karaokeSongStore.delete(s.id);
  saveKaraokeSongs();
  // Borrar el archivo de audio si ninguna otra canción lo usa
  if (![...karaokeSongStore.values()].some(o => o.audioUrl === s.audioUrl)) {
    try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(s.audioUrl))); } catch { /* ya no estaba */ }
  }
  res.json({ success: true });
});

// ════════════════════════════════════════════════════════════════
//  KARAOKE — SUPERADMINISTRADOR (CRUD completo, requiere adminAuth)
// ════════════════════════════════════════════════════════════════
const FILE_URL_RE = /^\/files\/[\w.-]+$/;

/** Borra un archivo subido si ya no lo usa ninguna canción ni grabación */
function removeUploadIfUnused(url) {
  if (!url || !FILE_URL_RE.test(url)) return;
  const used = [...karaokeSongStore.values()].some(s => s.audioUrl === url || s.coverUrl === url)
            || [...karaokeRecStore.values()].some(r => r.audioUrl === url);
  if (!used) { try { fs.unlinkSync(path.join(UPLOADS_DIR, path.basename(url))); } catch { /* no estaba */ } }
}

/** Llamada al servidor RTC (salas en vivo) con el secreto interno */
async function rtcAdmin(method, p, body) {
  const url = process.env.RTC_INTERNAL_URL, secret = process.env.RTC_SECRET;
  if (!url || !secret) throw new Error('Servidor RTC no configurado');
  const r = await fetch(`${url}/rtc/internal/karaoke${p}`, {
    method, headers: { 'Content-Type': 'application/json', 'x-internal-secret': secret },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(5000),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || 'Error del servidor RTC');
  return d;
}

const userLabel = (userId) => {
  const u = findUserById(userId);
  return { userId, name: u?.name || userId, phone: u?.phone || null };
};

router.get('/admin/karaoke/stats', adminAuth, async (_req, res) => {
  const songs = [...karaokeSongStore.values()];
  const recs = [...karaokeRecStore.values()];
  let rooms = [];
  try { rooms = (await rtcAdmin('GET', '/rooms')).rooms || []; } catch { /* RTC caído: sin salas */ }
  const top = songs.map(s => ({ id: s.id, title: s.title, artist: s.artist, recordings: songRecCount(s.id) }))
    .sort((a, b) => b.recordings - a.recordings).slice(0, 5);
  const weekAgo = Date.now() - 7 * 86400000;
  res.json({
    songs: songs.length, published: songs.filter(s => s.published !== false).length,
    featured: songs.filter(s => s.featured).length, genres: karaokeGenreStore.size,
    recordings: recs.length, recordingsWeek: recs.filter(r => r.createdAt > weekAgo).length,
    singers: new Set(recs.map(r => r.userId)).size,
    rooms: rooms.length, listeners: rooms.reduce((n, r) => n + (r.listeners || 0), 0),
    bans: karaokeBanStore.size, top,
  });
});

/** GET /admin/karaoke/songs/:id — canción completa (con letra) para editar */
router.get('/admin/karaoke/songs/:id', adminAuth, (req, res) => {
  const s = karaokeSongStore.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Canción no encontrada' });
  res.json({ song: { ...songSummary(s), genreId: s.genreId || null, lyrics: s.lyrics || '' } });
});

/** PUT /admin/karaoke/songs/:id — edición parcial de cualquier campo (incluye reemplazar pista/portada) */
router.put('/admin/karaoke/songs/:id', adminAuth, (req, res) => {
  const s = karaokeSongStore.get(req.params.id);
  if (!s) return res.status(404).json({ error: 'Canción no encontrada' });
  const b = req.body || {};
  if (b.title !== undefined) {
    if (!String(b.title).trim()) return res.status(400).json({ error: 'El título es obligatorio' });
    s.title = String(b.title).trim().slice(0, 80);
  }
  if (b.artist !== undefined) s.artist = String(b.artist || '').trim().slice(0, 60);
  if (b.genreId !== undefined) {
    if (b.genreId && !karaokeGenreStore.has(b.genreId)) return res.status(400).json({ error: 'Género no válido' });
    s.genreId = b.genreId || null;
  }
  if (b.published !== undefined) s.published = !!b.published;
  if (b.featured !== undefined) s.featured = !!b.featured;
  if (b.duration !== undefined) s.duration = Math.max(0, Number(b.duration) || 0);
  if (b.lyrics !== undefined) {
    const lrc = String(b.lyrics || '').replace(/\r/g, '');
    if (!/\[\d{1,2}:\d{2}(?:[.:]\d{1,3})?\]/.test(lrc)) return res.status(400).json({ error: 'La letra debe estar en formato LRC: [mm:ss.xx] texto' });
    s.lyrics = lrc.slice(0, 50000);
  }
  const oldFiles = [];
  if (b.audioUrl !== undefined && b.audioUrl !== s.audioUrl) {
    if (!FILE_URL_RE.test(b.audioUrl || '')) return res.status(400).json({ error: 'Pista de audio no válida' });
    oldFiles.push(s.audioUrl); s.audioUrl = b.audioUrl;
  }
  if (b.coverUrl !== undefined && b.coverUrl !== s.coverUrl) {
    if (b.coverUrl && !FILE_URL_RE.test(b.coverUrl)) return res.status(400).json({ error: 'Portada no válida' });
    oldFiles.push(s.coverUrl); s.coverUrl = b.coverUrl || null;
  }
  s.updatedAt = Date.now();
  saveKaraokeSongs();
  oldFiles.forEach(removeUploadIfUnused);
  res.json({ song: songSummary(s) });
});

// ── Géneros ──
router.get('/admin/karaoke/genres', adminAuth, (_req, res) => {
  const count = {};
  for (const s of karaokeSongStore.values()) if (s.genreId) count[s.genreId] = (count[s.genreId] || 0) + 1;
  res.json({ genres: [...karaokeGenreStore.values()].map(g => ({ ...g, songs: count[g.id] || 0 })).sort((a, b) => a.name.localeCompare(b.name, 'es')) });
});
router.post('/admin/karaoke/genres', adminAuth, (req, res) => {
  const { name, icon } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ error: 'El nombre es obligatorio' });
  const g = { id: `gen_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`, name: String(name).trim().slice(0, 40), icon: icon ? String(icon).trim().slice(0, 8) : null, createdAt: Date.now() };
  karaokeGenreStore.set(g.id, g); saveKaraokeGenres();
  res.status(201).json({ genre: g });
});
router.put('/admin/karaoke/genres/:id', adminAuth, (req, res) => {
  const g = karaokeGenreStore.get(req.params.id);
  if (!g) return res.status(404).json({ error: 'Género no encontrado' });
  const { name, icon } = req.body || {};
  if (name !== undefined) { if (!String(name).trim()) return res.status(400).json({ error: 'El nombre es obligatorio' }); g.name = String(name).trim().slice(0, 40); }
  if (icon !== undefined) g.icon = icon ? String(icon).trim().slice(0, 8) : null;
  saveKaraokeGenres();
  res.json({ genre: g });
});
router.delete('/admin/karaoke/genres/:id', adminAuth, (req, res) => {
  if (!karaokeGenreStore.delete(req.params.id)) return res.status(404).json({ error: 'Género no encontrado' });
  let changed = false;
  for (const s of karaokeSongStore.values()) if (s.genreId === req.params.id) { s.genreId = null; changed = true; }
  saveKaraokeGenres(); if (changed) saveKaraokeSongs();
  res.json({ success: true });
});

// ── Grabaciones (todas) ──
router.get('/admin/karaoke/recordings', adminAuth, (req, res) => {
  const { userId, songId } = req.query;
  const list = [...karaokeRecStore.values()]
    .filter(r => (!userId || r.userId === userId) && (!songId || r.songId === songId))
    .sort((a, b) => b.createdAt - a.createdAt).slice(0, 500)
    .map(r => ({ ...recSummary(r), userPhone: findUserById(r.userId)?.phone || null }));
  res.json({ recordings: list });
});
router.delete('/admin/karaoke/recordings/:id', adminAuth, (req, res) => {
  const r = karaokeRecStore.get(req.params.id);
  if (!r) return res.status(404).json({ error: 'Grabación no encontrada' });
  karaokeRecStore.delete(r.id); saveKaraokeRecs();
  removeUploadIfUnused(r.audioUrl);
  res.json({ success: true });
});

// ── Salas en vivo (control remoto del servidor RTC) ──
router.get('/admin/karaoke/rooms', adminAuth, async (_req, res) => {
  try { res.json(await rtcAdmin('GET', '/rooms')); } catch (e) { res.status(502).json({ error: e.message }); }
});
router.post('/admin/karaoke/rooms/:id/close', adminAuth, async (req, res) => {
  try { res.json(await rtcAdmin('POST', `/${encodeURIComponent(req.params.id)}/close`)); } catch (e) { res.status(502).json({ error: e.message }); }
});
router.post('/admin/karaoke/rooms/:id/skip', adminAuth, async (req, res) => {
  try { res.json(await rtcAdmin('POST', `/${encodeURIComponent(req.params.id)}/skip`)); } catch (e) { res.status(502).json({ error: e.message }); }
});
router.delete('/admin/karaoke/rooms/:id/queue/:entryId', adminAuth, async (req, res) => {
  try { res.json(await rtcAdmin('POST', `/${encodeURIComponent(req.params.id)}/unqueue`, { entryId: req.params.entryId })); } catch (e) { res.status(502).json({ error: e.message }); }
});

// ── Bloqueos ──
router.get('/admin/karaoke/bans', adminAuth, (_req, res) => {
  res.json({ bans: [...karaokeBanStore.entries()].map(([userId, b]) => ({ ...userLabel(userId), ...b })).sort((a, b) => b.at - a.at) });
});
router.post('/admin/karaoke/bans', adminAuth, async (req, res) => {
  const { userId, reason } = req.body || {};
  if (!userId || !findUserById(userId)) return res.status(404).json({ error: 'Usuario no encontrado' });
  karaokeBanStore.set(userId, { reason: String(reason || '').trim().slice(0, 200), at: Date.now() });
  saveKaraokeBans();
  rtcAdmin('POST', '/bans', { userIds: [...karaokeBanStore.keys()] }).catch(() => {});
  res.status(201).json({ ban: { ...userLabel(userId), ...karaokeBanStore.get(userId) } });
});
router.delete('/admin/karaoke/bans/:userId', adminAuth, (req, res) => {
  if (!karaokeBanStore.delete(req.params.userId)) return res.status(404).json({ error: 'Ese usuario no está bloqueado' });
  saveKaraokeBans();
  rtcAdmin('POST', '/bans', { userIds: [...karaokeBanStore.keys()] }).catch(() => {});
  res.json({ success: true });
});

/** Servidor RTC → backend: lista de bloqueados al arrancar (secreto interno) */
router.get('/internal/karaoke/bans', (req, res) => {
  const hdr = req.get('x-internal-secret') || '';
  const secret = process.env.RTC_SECRET || '';
  if (!secret || hdr.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(hdr), Buffer.from(secret)))
    return res.status(401).json({ error: 'unauthorized' });
  res.json({ userIds: [...karaokeBanStore.keys()] });
});

/** Servicios propios (taxi) → backend: enviar un aviso push a un usuario de OldFace (secreto interno) */
router.post('/internal/push', async (req, res) => {
  const hdr = req.get('x-internal-secret') || '';
  const secret = process.env.RTC_SECRET || '';
  if (!secret || hdr.length !== secret.length || !crypto.timingSafeEqual(Buffer.from(hdr), Buffer.from(secret)))
    return res.status(401).json({ error: 'unauthorized' });
  const { userId, title, body, data, dataOnly, urgent, app: to } = req.body || {};
  const uid = to === 'riders' ? riderKey(userId) : String(userId || '');
  if (!fcmTokensOf(uid).length) return res.json({ success: false, reason: 'sin token FCM' });
  // Solo datos (ofertas de viaje del taxi): la app nativa muestra la pantalla "Nuevo servicio" aunque esté cerrada
  if (dataOnly) {
    await dataToUser(uid, data && typeof data === 'object' ? data : {}, 60000);
    return res.json({ success: true });
  }
  await pushToUser(uid, String(title || 'OldFace').slice(0, 120), String(body || '').slice(0, 300),
                   data && typeof data === 'object' ? data : {}, { urgent: urgent === true });
  res.json({ success: true });
});

// ── Android App Links: los enlaces https://oldface.app/directo/... abren la app instalada ──
// Huellas SHA-256 de los certificados con que se firma el APK. La primera es la clave de
// depuración con la que se compilan ahora los APK de prueba; para la versión de Play Store
// añadir su huella en .env: ANDROID_CERT_SHA256=AA:BB:...,CC:DD:...
// (express.static ignora las carpetas que empiezan por punto, por eso va como ruta explícita)
const ANDROID_CERTS = [
  'F2:86:7F:C0:C7:7E:F1:4D:B7:E1:A5:86:45:10:D6:95:88:0D:40:7F:0D:FE:53:AE:0D:1B:F1:8B:7A:50:18:48',
  ...String(process.env.ANDROID_CERT_SHA256 || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean),
];
app.get('/.well-known/assetlinks.json', (_req, res) => {
  res.json([{
    relation: ['delegate_permission/common.handle_all_urls'],
    target: { namespace: 'android_app', package_name: 'com.oldface.app', sha256_cert_fingerprints: [...new Set(ANDROID_CERTS)] },
  }]);
});

// ════════════════════════════════════════════════════════════════
//  SILENCIAR CHATS Y RECORDATORIOS
// ════════════════════════════════════════════════════════════════
// Silenciar: los mensajes de ese chat no avisan al usuario hasta `until` (0 = siempre); siguen llegando al chat.
// Recordatorios: aviso al propio usuario a la hora pedida (opcionalmente ligado a uno de sus chats).
const muteStore     = new Map(Object.entries(loadJSON('muted_chats.json', {})));   // userId → { chatId: until (ms, 0 = siempre) }
const saveMutes     = () => saveJSON('muted_chats.json', Object.fromEntries(muteStore));
const reminderStore = new Map(Object.entries(loadJSON('reminders.json', {})));     // userId → [{ id, text, at, chatId, createdAt, firedAt }]
const saveReminders = () => saveJSON('reminders.json', Object.fromEntries(reminderStore));
const MAX_REMINDERS = 100, REMINDER_MAX_AHEAD_MS = 366 * 86400000;

/** ¿Tiene `userId` silenciado este chat ahora mismo? */
function isMuted(userId, chatId) {
  const until = muteStore.get(userId)?.[chatId];
  return until === 0 || (typeof until === 'number' && until > Date.now());
}

/** GET /mutes?userId= — { muted: { chatId: until } } solo los silencios en vigor (0 = siempre) */
router.get('/mutes', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const muted = Object.fromEntries(Object.entries(muteStore.get(uid) || {}).filter(([chatId]) => isMuted(uid, chatId)));
  res.json({ muted });
});

/** PUT /mutes/:chatId — { userId, until } until: ms en el futuro, 0 = siempre, null = volver a avisar */
router.put('/mutes/:chatId', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const { chatId } = req.params;
  if (!isChatMember(chatId, uid)) return res.status(403).json({ error: 'No perteneces a este chat' });
  const until = req.body?.until;
  const mine = { ...(muteStore.get(uid) || {}) };
  for (const [id, u] of Object.entries(mine)) if (u !== 0 && u <= Date.now()) delete mine[id];   // limpiar caducados
  if (until === null) delete mine[chatId];
  else if (until === 0 || (Number.isFinite(until) && until > Date.now() && until - Date.now() <= REMINDER_MAX_AHEAD_MS)) mine[chatId] = until;
  else return res.status(400).json({ error: 'Duración del silencio no válida' });
  muteStore.set(uid, mine);
  saveMutes();
  res.json({ ok: true, chatId, until: mine[chatId] ?? null });
});

/** GET /reminders?userId= — recordatorios pendientes y los de las últimas 24 h */
router.get('/reminders', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const since = Date.now() - 86400000;
  res.json({ reminders: (reminderStore.get(uid) || []).filter(r => !r.firedAt || r.at > since).sort((a, b) => a.at - b.at) });
});

/** POST /reminders — { userId, text, at, chatId? } */
router.post('/reminders', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const text = String(req.body?.text || '').trim();
  const at = Number(req.body?.at);
  const chatId = req.body?.chatId || null;
  if (!text || text.length > 200) return res.status(400).json({ error: 'El recordatorio debe tener entre 1 y 200 caracteres' });
  if (!Number.isFinite(at) || at <= Date.now() || at - Date.now() > REMINDER_MAX_AHEAD_MS) return res.status(400).json({ error: 'La hora del recordatorio debe ser futura (como mucho dentro de un año)' });
  if (chatId && !isChatMember(chatId, uid)) return res.status(403).json({ error: 'No perteneces a este chat' });
  const list = (reminderStore.get(uid) || []).filter(r => !r.firedAt || r.at > Date.now() - 86400000);
  if (list.filter(r => !r.firedAt).length >= MAX_REMINDERS) return res.status(429).json({ error: `Como mucho ${MAX_REMINDERS} recordatorios pendientes` });
  const r = { id: `rem_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`, text, at: Math.round(at), chatId, createdAt: Date.now(), firedAt: null };
  list.push(r);
  reminderStore.set(uid, list);
  saveReminders();
  res.status(201).json({ reminder: r });
});

/** DELETE /reminders/:id?userId= */
router.delete('/reminders/:id', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  const list = reminderStore.get(uid) || [];
  if (!list.some(r => r.id === req.params.id)) return res.status(404).json({ error: 'Recordatorio no encontrado' });
  reminderStore.set(uid, list.filter(r => r.id !== req.params.id));
  saveReminders();
  res.json({ ok: true });
});

// ════════════════════════════════════════════════════════════════
//  BLOQUEOS, VACIAR CHAT Y CHAT "TÚ" (contigo mismo)
// ════════════════════════════════════════════════════════════════
// Bloquear (chats 1 a 1): quien bloquea no puede escribir ni llamar al otro; lo que el bloqueado le escribe se le
// guarda solo a él (oculto para quien bloquea, sin aviso) y sus llamadas no suenan. El bloqueado no se entera.
// Vaciar: oculta para mí todos los mensajes del chat (el otro los sigue viendo). "Tú": chat_<uid>_<uid>, notas
// propias; ahí llegan también los recordatorios.
const blockStore = new Map(Object.entries(loadJSON('user_blocks.json', {})));   // userId → [userId bloqueados]
const saveBlocks = () => saveJSON('user_blocks.json', Object.fromEntries(blockStore));
const MAX_BLOCKS = 1000;

/** ¿userId ha bloqueado a otherId? */
function hasBlocked(userId, otherId) {
  return !!userId && !!otherId && (blockStore.get(userId) || []).includes(otherId);
}

/** El otro participante de un chat 1 a 1 (null en grupos y en el chat contigo mismo) */
function chatPeerOf(chatId, uid) {
  if (String(chatId).startsWith('group_') || chatStore2.get(chatId)?.isGroup) return null;
  return chatMembers(chatId).find(p => p && p !== uid) || null;
}

const selfChatIdOf = (uid) => `chat_${uid}_${uid}`;
/** ¿Es el chat de un usuario consigo mismo? */
function isSelfChat(c) {
  const p = c?.participants || [];
  return !c?.isGroup && p.length === 2 && p[0] === p[1];
}

/** Crea (si falta) y devuelve el chat "Tú" del usuario */
function ensureSelfChat(uid) {
  const id = selfChatIdOf(uid);
  if (!chatStore2.has(id)) {
    chatStore2.set(id, { id, participants: [uid, uid], name: 'Tú', self: true, createdAt: Date.now(), lastMessage: '', lastTime: Date.now() });
    saveChats();
  }
  return chatStore2.get(id);
}

/** Al eliminar la cuenta: sus bloqueos y su rastro en los de los demás */
function forgetBlocks(userId) {
  blockStore.delete(userId);
  for (const [uid, list] of blockStore) if (list.includes(userId)) blockStore.set(uid, list.filter(id => id !== userId));
  saveBlocks();
}

/** GET /blocks?userId= — { blocked: [{ userId, name }] } a quién he bloqueado */
router.get('/blocks', (req, res) => {
  const uid = authUser(req, res, req.query.userId);
  if (!uid) return;
  res.json({ blocked: (blockStore.get(uid) || []).map(id => ({ userId: id, name: findUserById(id)?.name || null })) });
});

/** PUT /blocks/:otherId — { userId, blocked: true|false } bloquear o desbloquear a otro usuario */
router.put('/blocks/:otherId', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const { otherId } = req.params;
  const blocked = req.body?.blocked;
  if (typeof blocked !== 'boolean') return res.status(400).json({ error: 'blocked debe ser true o false' });
  if (otherId === uid || !findUserById(otherId)) return res.status(404).json({ error: 'Usuario no encontrado' });
  const list = (blockStore.get(uid) || []).filter(id => id !== otherId);
  if (blocked) {
    if (list.length >= MAX_BLOCKS) return res.status(429).json({ error: `Como mucho ${MAX_BLOCKS} bloqueados` });
    list.push(otherId);
  }
  if (list.length) blockStore.set(uid, list); else blockStore.delete(uid);
  saveBlocks();
  res.json({ ok: true, userId: otherId, blocked });
});

/** POST /chats/:chatId/clear — { userId } vaciar el chat solo para mí (el resto lo sigue viendo todo) */
router.post('/chats/:chatId/clear', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const { chatId } = req.params;
  if (!isChatMember(chatId, uid)) return res.status(403).json({ error: 'No perteneces a este chat' });
  let n = 0;
  for (const m of messageStore.get(chatId) || []) {
    if ((m.hiddenFor || []).includes(uid)) continue;
    m.hiddenFor = [...(m.hiddenFor || []), uid];
    n++;
  }
  if (n) saveMessages();
  res.json({ ok: true, cleared: n });
});

/** POST /chats/self — { userId } abre (o crea) tu chat contigo mismo */
router.post('/chats/self', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const c = ensureSelfChat(uid);
  res.json({ ...c, self: true, avatar: findUserById(uid)?.avatar || null });
});

/** El recordatorio también queda escrito en el chat "Tú" del usuario */
function reminderToSelfChat(uid, text) {
  const c = ensureSelfChat(uid);
  const msg = {
    id: `msg_${Date.now()}_${crypto.randomBytes(2).toString('hex')}`, chatId: c.id, senderId: uid,
    text: `⏰ ${text}`, type: 'text', url: null, replyTo: null, fileName: null, reminder: true,
    time: new Date().toLocaleTimeString('es', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Madrid' }),
    createdAt: Date.now(),
  };
  messageStore.set(c.id, [...(messageStore.get(c.id) || []), msg]);
  c.lastMessage = msg.text; c.lastTime = msg.createdAt;
  saveMessages(); saveChats();
  rtcEmit(uid, 'chat:update', { chatId: c.id, reason: 'reminder' });
}

/** Cada 30 s: avisa de los recordatorios que ya tocan (una sola vez) */
function fireReminders() {
  let changed = false;
  for (const [uid, list] of reminderStore) {
    for (const r of list) {
      if (r.firedAt || r.at > Date.now()) continue;
      r.firedAt = Date.now(); changed = true;
      const title = userLang(uid) === 'en' ? '⏰ Reminder' : '⏰ Recordatorio';
      pushToUser(uid, title, r.text, { type: 'reminder', reminderId: r.id, ...(r.chatId ? { chatId: r.chatId } : {}) });
      rtcEmit(uid, 'reminder', { id: r.id, text: r.text, chatId: r.chatId });
      try { if (findUserById(uid)) reminderToSelfChat(uid, r.text); } catch (e) { console.error('[recordatorios] chat Tú:', e.message); }
    }
  }
  if (changed) saveReminders();
}
setInterval(fireReminders, Number(process.env.REMINDER_TICK_MS) || 30_000).unref?.();

// ════════════════════════════════════════════════════════════════
//  EDITAR FOTOS Y VÍDEOS (antes y después de enviarlos, y en los estados)
// ════════════════════════════════════════════════════════════════
// Las fotos se editan en el móvil (sale un archivo nuevo). Los vídeos se editan aquí con ffmpeg: recortar, quitar el
// sonido, girar y poner encima una capa PNG (texto y dibujos hechos en el móvil). Siempre se crea un archivo NUEVO;
// el original no se toca. Luego el mensaje o el estado pasa a usar el archivo nuevo (sin marca de "editado").
const EDITABLE_FILE_RE = /^\d{10,}_[0-9a-f]{8}(?:_s)?\.(jpg|png|webp|gif|mp4|webm|3gp|mov)$/;   // subidas del chat/estados
const IMAGE_EXTS = new Set(['jpg', 'png', 'webp', 'gif']);
const VIDEO_EXTS = new Set(['mp4', 'webm', '3gp', 'mov']);
const MAX_EDIT_SECONDS = 15 * 60;
let videoEditChain = Promise.resolve();   // de uno en uno (protege la CPU de llamadas y directos)

/** Nombre del archivo editable de una URL /files/… (o null) y su tipo */
function editableFile(url) {
  const name = String(url || '').split('?')[0].match(FILE_NAME_RE)?.[1];
  if (!name || !EDITABLE_FILE_RE.test(name) || !fs.existsSync(path.join(UPLOADS_DIR, name))) return null;
  const ext = name.split('.').pop();
  return { name, kind: IMAGE_EXTS.has(ext) ? 'image' : VIDEO_EXTS.has(ext) ? 'video' : null };
}

function runFfmpeg(args, timeoutMs) {
  return new Promise((resolve) => {
    const p = require('child_process').spawn(FFMPEG, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', d => { err = (err + d).slice(-2000); });
    const t = setTimeout(() => p.kill('SIGKILL'), timeoutMs);
    p.on('close', (code) => { clearTimeout(t); resolve({ ok: code === 0, err }); });
    p.on('error', (e) => { clearTimeout(t); resolve({ ok: false, err: e.message }); });
  });
}

/**
 * POST /media/edit-video — { userId, url, start, end, mute, rotate: 0|90|180|270, overlay?: data:image/png, discardSource? }
 * → { url } del vídeo nuevo (MP4). discardSource: el original se borra si nadie lo usa (vídeo aún sin enviar).
 */
router.post('/media/edit-video', async (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  if (!FFMPEG) return res.status(503).json({ error: 'La edición de vídeos no está disponible ahora mismo' });
  const src = editableFile(req.body?.url);
  if (!src || src.kind !== 'video') return res.status(400).json({ error: 'Vídeo no válido' });
  const start = Number(req.body?.start) || 0, end = Number(req.body?.end);
  const rotate = Number(req.body?.rotate) || 0, mute = req.body?.mute === true;
  if (!(start >= 0) || !Number.isFinite(end) || end - start < 0.5 || end > MAX_EDIT_SECONDS + 1)
    return res.status(400).json({ error: 'Recorte del vídeo no válido' });
  if (![0, 90, 180, 270].includes(rotate)) return res.status(400).json({ error: 'Giro no válido' });
  let overlay = null;
  if (req.body?.overlay != null) {
    const m = String(req.body.overlay).match(/^data:image\/png;base64,([A-Za-z0-9+/=]+)$/);
    overlay = m ? Buffer.from(m[1], 'base64') : null;
    if (!overlay || overlay.length < 60 || overlay.length > 4 * 1024 * 1024) return res.status(400).json({ error: 'Capa de texto no válida' });
  }

  const outName = `${Date.now()}_${crypto.randomBytes(4).toString('hex')}.mp4`;
  const out = path.join(UPLOADS_DIR, outName);
  const ovPath = overlay ? path.join(UPLOADS_DIR, `tmp_${outName}.png`) : null;
  const job = videoEditChain.then(async () => {
    if (ovPath) fs.writeFileSync(ovPath, overlay);
    const rot = { 0: [], 90: ['transpose=1'], 180: ['transpose=1', 'transpose=1'], 270: ['transpose=2'] }[rotate];
    // Lado largo como mucho 1280 px (como los vídeos del chat)
    const base = [...rot, "scale='if(gt(iw,ih),min(1280,iw),-2)':'if(gt(iw,ih),-2,min(1280,ih))'", 'setsar=1'].join(',');
    const filter = ovPath ? `[0:v]${base}[b];[1:v][b]scale2ref=w=main_w:h=main_h[ov][b2];[b2][ov]overlay=0:0,format=yuv420p[v]` : `[0:v]${base},format=yuv420p[v]`;
    const args = ['-y', '-ss', String(start), '-i', path.join(UPLOADS_DIR, src.name), ...(ovPath ? ['-i', ovPath] : []),
      '-t', String(end - start), '-filter_complex', filter, '-map', '[v]', ...(mute ? ['-an'] : ['-map', '0:a:0?', '-c:a', 'aac', '-b:a', '128k']),
      '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '24', '-movflags', '+faststart', '-threads', '2', out];
    return runFfmpeg(args, 4 * 60_000);
  });
  videoEditChain = job.catch(() => {});
  const r = await job.catch((e) => ({ ok: false, err: e.message }));
  if (ovPath) dropFile(ovPath);
  if (!r.ok || fileSize(out) <= 0) {
    dropFile(out);
    console.error('[editar vídeo] ffmpeg falló:', String(r.err || '').split('\n').filter(Boolean).slice(-2).join(' | '));
    return res.status(500).json({ error: 'No se pudo editar el vídeo' });
  }
  // Vídeo aún sin enviar: el original (subido hace poco) ya no hace falta
  const fresh = Date.now() - Number(src.name.split('_')[0]) < 3600_000;
  if (req.body?.discardSource === true && fresh && !fileInUse(src.name)) dropFile(path.join(UPLOADS_DIR, src.name));
  res.json({ url: `/files/${outName}` });
});

/** POST /messages/:chatId/:messageId/media — { userId, url } cambiar la foto/vídeo de un mensaje mío (para los dos) */
router.post('/messages/:chatId/:messageId/media', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const { chatId, messageId } = req.params;
  if (!isChatMember(chatId, uid)) return res.status(403).json({ error: 'No perteneces a este chat' });
  const m = (messageStore.get(chatId) || []).find(x => x.id === messageId);
  if (!m || m.deleted || (m.hiddenFor || []).includes(uid)) return res.status(404).json({ error: 'Mensaje no encontrado' });
  if (m.senderId !== uid) return res.status(403).json({ error: 'Solo puedes editar tus fotos y vídeos' });
  if (!['image', 'video'].includes(m.type) || m.viewOnce) return res.status(400).json({ error: 'Este mensaje no se puede editar' });
  const f = editableFile(req.body?.url);
  if (!f || f.kind !== m.type) return res.status(400).json({ error: 'Archivo no válido' });
  const old = String(m.url || '').split('?')[0].match(FILE_NAME_RE)?.[1];
  m.url = `/files/${f.name}`;
  m.mediaEditedAt = Date.now();   // solo para refrescar; la app no muestra "editado"
  saveMessages();
  if (old && old !== f.name && !fileInUse(old)) dropFile(path.join(UPLOADS_DIR, old));
  notifyChatUpdate(chatId, uid, 'edited');
  res.json(publicMsg(m));
});

/** PUT /stories/:storyId/media — { userId, content } cambiar la foto/vídeo de un estado mío ya publicado */
router.put('/stories/:storyId/media', (req, res) => {
  const uid = authUser(req, res, req.body?.userId);
  if (!uid) return;
  const story = storiesList.find(s => s.id === req.params.storyId);
  if (!story || story.userId !== uid) return res.status(404).json({ error: 'Estado no encontrado o sin permisos' });
  if (!['image', 'video'].includes(story.mediaType)) return res.status(400).json({ error: 'Este estado no se puede editar' });
  const f = editableFile(req.body?.content);
  if (!f || f.kind !== story.mediaType) return res.status(400).json({ error: 'Archivo no válido' });
  trashStoryFile(story);   // el archivo anterior y su miniatura se borran luego si nadie los usa
  story.content = absFileUrl(`/files/${f.name}`);
  delete story.thumb;
  story.prepared = false;
  saveStories();
  queueStoryMedia(story);   // miniatura y versión ligera del archivo nuevo
  res.json(storyFor(story, uid));
});

// ── OldFace AI (Willy): rutas /ai/* con la sesión del usuario — ver ai/index.js ──
const ai = require('./ai')({
  router, authUser, dataDir: DATA_DIR, db,
  deps: { chatStore: chatStore2, groupStore, messageStore, findUserById, contactsOf, isChatMember, callLogStore,
          uploadsDir: UPLOADS_DIR, mediaAllowed: (uid) => prefsStore.get(String(uid))?.mediaAnalysis !== false },
});

// ── Montar router ─────────────────────────────────────────────────
app.use('/api', router);
app.use('/', router);

// ── Estático + fallback ───────────────────────────────────────────
const distPath = path.join(__dirname, '../frontend/dist');
app.use(express.static(distPath));
app.get('*', (_req, res) => res.sendFile(path.join(distPath, 'index.html')));

app.use((err, _req, res, _next) => {
  console.error('❌', err.message);
  res.status(500).json({ error: err.message });
});

closeOpenStories();

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\n🚀 OldFace Backend en http://0.0.0.0:${PORT}`);
  console.log(`📞 Servidor RTC propio: ${process.env.RTC_SECRET ? '✅' : '⚠️  RTC_SECRET no configurado'}`);
  console.log(`📱 Twilio: ${process.env.TWILIO_ACCOUNT_SID ? '✅' : '⚠️  modo desarrollo (OTP en logs)'}`);
  console.log(`💾 Datos en: ${DATA_DIR}`);
  console.log(`📡 Health: http://localhost:${PORT}/health\n`);
});

module.exports = app;
