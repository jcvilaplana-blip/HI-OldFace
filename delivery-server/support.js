/**
 * support — ayuda: conversaciones de clientes, restaurantes y riders con el administrador.
 * Cada uno solo ve las suyas. Puede ir ligada a un pedido suyo (o de su negocio, o que lleve él).
 */
const { all, get, run, tx, now } = require('./db');
const live = require('./realtime');
const push = require('./push');
const { err, text, oneOf, idOf, limit, DAY } = require('./util');

const TOPICS = ['order', 'payment', 'account', 'other'];
const brief = (t) => ({ id: t.id, role: t.role, topic: t.topic, status: t.status, unread: !!t.unread_user, createdAt: t.created_at, updatedAt: t.updated_at, order: t.order_id ? get('SELECT id, code FROM orders WHERE id = ?', t.order_id) ?? null : null,
  last: get('SELECT body, sender FROM ticket_messages WHERE ticket_id = ? ORDER BY id DESC LIMIT 1', t.id) ?? null });
const messages = (id) => all('SELECT id, sender, body, at FROM ticket_messages WHERE ticket_id = ? ORDER BY id DESC LIMIT 300', id).reverse();
function bodyOf(b) {
  const msg = text(b?.message, 2000);
  if (!msg) throw err(400, 'Escribe tu mensaje');
  return msg;
}
const message = (id, sender, body) => run('INSERT INTO ticket_messages (ticket_id, sender, body, at) VALUES (?,?,?,?)', id, sender, body, now());

// ── Quien pregunta ───────────────────────────────────────────────────────────
/** La app de riders solo enseña las de su papel de rider, y la de OldFace las demás */
const side = (role) => `role ${role === 'rider' ? '=' : '<>'} 'rider'`;
const list = (userId, role) => all(`SELECT * FROM tickets WHERE user_id = ? AND ${side(role)} ORDER BY updated_at DESC LIMIT 50`, userId).map(brief);
const unread = (userId, role) => get(`SELECT count(*) n FROM tickets WHERE user_id = ? AND unread_user = 1 AND ${side(role)}`, userId).n;
function mine(userId, id) {
  const t = get('SELECT * FROM tickets WHERE id = ? AND user_id = ?', id, userId);
  if (!t) throw err(404, 'Conversación no encontrada');
  return t;
}
function open(userId, id) {
  const t = mine(userId, id);
  if (t.unread_user) run('UPDATE tickets SET unread_user = 0 WHERE id = ?', id);
  return { ...brief({ ...t, unread_user: 0 }), messages: messages(id) };
}
const use = (userId) => { if (!limit(`help:${userId}`, 60, DAY)) throw err(429, 'Has escrito muchos mensajes hoy. Vuelve a intentarlo mañana.'); };
/** Con qué nombre escribe y si el pedido es suyo, según su papel */
function writer(userId, role, b, order) {
  if (role === 'rider') {
    const r = get('SELECT id, name FROM riders WHERE user_id = ?', userId);
    if (!r) throw err(403, 'Todavía no eres rider');
    return { name: r.name, ok: order?.rider_id === r.id };
  }
  if (role === 'restaurant') {
    const r = get('SELECT id, name FROM restaurants WHERE id = ? AND owner_id = ?', idOf(b.restaurantId), userId);
    if (!r) throw err(404, 'Negocio no encontrado');
    return { name: r.name, restaurantId: r.id, ok: order?.restaurant_id === r.id };
  }
  return { name: order?.customer_name || get('SELECT customer_name n FROM orders WHERE user_id = ? ORDER BY id DESC LIMIT 1', userId)?.n, ok: order?.user_id === userId };
}
function create(userId, b) {
  const role = oneOf(b.role ?? 'customer', ['customer', 'restaurant', 'rider'], 'Quién escribe'), topic = oneOf(b.topic, TOPICS, 'Motivo'), body = bodyOf(b);
  const order = b.orderId == null ? null : get('SELECT * FROM orders WHERE id = ?', idOf(b.orderId)), w = writer(userId, role, b, order);
  if (b.orderId != null && (!order || !w.ok)) throw err(404, 'Pedido no encontrado');
  if (get("SELECT count(*) n FROM tickets WHERE user_id = ? AND status = 'open'", userId).n >= 10) throw err(409, 'Ya tienes varias conversaciones abiertas. Escribe en una de ellas.');
  use(userId);
  const id = tx(() => {
    const t = now(), tid = Number(run('INSERT INTO tickets (user_id, role, name, order_id, restaurant_id, topic, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)', userId, role, w.name || null, order?.id ?? null, w.restaurantId ?? null, topic, t, t).lastInsertRowid);
    message(tid, 'user', body);
    return tid;
  });
  live.support();
  return open(userId, id);
}
/** Si ya estaba cerrada, escribir la vuelve a abrir */
function write(userId, id, b) {
  mine(userId, id);
  const body = bodyOf(b);
  use(userId);
  tx(() => { message(id, 'user', body); run("UPDATE tickets SET status = 'open', unread_admin = 1, updated_at = ? WHERE id = ?", now(), id); });
  live.support();
  return open(userId, id);
}

// ── Administrador ────────────────────────────────────────────────────────────
const adminRow = (t) => ({ ...brief(t), unread: !!t.unread_admin, name: t.name, userId: t.user_id, restaurantId: t.restaurant_id });
const waiting = () => get("SELECT count(*) n FROM tickets WHERE unread_admin = 1 AND status = 'open'").n;
const adminList = (status) => all('SELECT * FROM tickets WHERE status = ? ORDER BY unread_admin DESC, updated_at DESC LIMIT 200', oneOf(status, ['open', 'closed'], 'Estado')).map(adminRow);
function load(id) {
  const t = get('SELECT * FROM tickets WHERE id = ?', id);
  if (!t) throw err(404, 'Conversación no encontrada');
  return t;
}
function adminOpen(id) {
  const t = load(id);
  if (t.unread_admin) { run('UPDATE tickets SET unread_admin = 0 WHERE id = ?', id); live.support(); }
  return { ...adminRow({ ...t, unread_admin: 0 }), messages: messages(id) };
}
function answer(id, b) {
  const t = load(id), body = bodyOf(b);
  tx(() => { message(id, 'admin', body); run("UPDATE tickets SET status = 'open', unread_user = 1, unread_admin = 0, updated_at = ? WHERE id = ?", now(), id); });
  push.notify(t.user_id, t.role === 'rider' ? 'Riders OldFace' : 'Ayuda de OldFace', 'Te hemos respondido. Toca para leerlo.', { ticketId: String(id) }, t.role === 'rider' ? { app: 'riders' } : {});
  live.support(t.user_id);
  return adminOpen(id);
}
function setStatus(id, status) {
  const t = load(id);
  run('UPDATE tickets SET status = ?, unread_admin = 0 WHERE id = ?', oneOf(status, ['open', 'closed'], 'Estado'), id);
  live.support(t.user_id);
  return adminOpen(id);
}
const forgetUser = (userId) => { if (run('DELETE FROM tickets WHERE user_id = ?', userId).changes) live.support(); };

module.exports = { list, unread, open, create, write, waiting, adminList, adminOpen, answer, setStatus, forgetUser };
