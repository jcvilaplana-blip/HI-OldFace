/**
 * reviews — valoraciones: solo quien pidió, una por pedido entregado y en los 30 días siguientes.
 * Las estrellas y el comentario del restaurante son públicos (con el nombre de pila); las del repartidor solo las ven él y el administrador.
 */
const { all, get, run, now } = require('./db');
const O = require('./orders');
const live = require('./realtime');
const { err, text, num, DAY } = require('./util');

const DAYS = 30;
const star = (v, name) => num(v, name, { min: 1, max: 5, int: true });
const average = (x) => ({ rating: x.a == null ? null : Math.round(x.a * 10) / 10, reviews: x.n });
const ratingOf = (id) => average(get('SELECT avg(stars) a, count(*) n FROM reviews WHERE restaurant_id = ? AND hidden = 0', id));
const riderRating = (id) => average(get('SELECT avg(rider_stars) a, count(rider_stars) n FROM reviews WHERE rider_id = ? AND hidden = 0', id));
/** La valoración de un pedido, para quien lo hizo */
function ofOrder(o) {
  const r = get('SELECT * FROM reviews WHERE order_id = ?', o.id);
  return { canReview: !r && o.status === 'delivered' && !!o.restaurant_id && o.updated_at > now() - DAYS * DAY, review: r ? { stars: r.stars, riderStars: r.rider_stars, comment: r.comment, reply: r.reply } : null };
}
/** o: un pedido de quien valora (lo comprueba quien llama) */
function add(o, b) {
  const { canReview, review } = ofOrder(o);
  if (review) throw err(409, 'Ya has valorado este pedido');
  if (!canReview) throw err(409, 'Este pedido ya no se puede valorar');
  const stars = star(b.stars, 'Estrellas'), riderStars = b.riderStars == null || !o.rider_id ? null : star(b.riderStars, 'Estrellas del repartidor'), comment = text(b.comment, 500) || null;
  run('INSERT INTO reviews (order_id, user_id, restaurant_id, rider_id, stars, rider_stars, comment, created_at) VALUES (?,?,?,?,?,?,?,?)', o.id, o.user_id, o.restaurant_id, o.rider_id, stars, riderStars, comment, now());
  O.toOwner(o, `⭐ Te han valorado con ${stars} de 5 (pedido ${o.code})`);
  live.restaurant({ id: o.restaurant_id });
}

// ── Listas, de la más nueva a la más antigua ─────────────────────────────────
const row = (r) => ({ id: r.order_id, name: String(r.customer_name || '').split(' ')[0].slice(0, 30) || null, stars: r.stars, comment: r.comment, reply: r.reply, at: r.created_at });
function page(where, params, before, fn) {
  const list = all(`SELECT v.*, o.customer_name, o.code, o.restaurant_name FROM reviews v JOIN orders o ON o.id = v.order_id WHERE ${where} AND v.created_at < ? ORDER BY v.created_at DESC LIMIT 31`, ...params, before || 1e15);
  return { reviews: list.slice(0, 30).map(fn), more: list.length > 30 };
}
const ofRestaurant = (id, before, fn) => ({ rating: ratingOf(id).rating, count: ratingOf(id).reviews, ...page('v.restaurant_id = ? AND v.hidden = 0', [id], before, fn) });
const list = (id, before) => ofRestaurant(id, before, row);
const forBusiness = (id, before) => ofRestaurant(id, before, r => ({ ...row(r), code: r.code }));
const forAdmin = ({ restaurant, hidden, before }) => page('(? = 0 OR v.restaurant_id = ?) AND (? = 0 OR v.hidden = 1)', [restaurant || 0, restaurant || 0, hidden ? 1 : 0], before,
  r => ({ ...row(r), name: r.customer_name, riderStars: r.rider_stars, hidden: !!r.hidden, code: r.code, restaurantId: r.restaurant_id, restaurant: r.restaurant_name }));

/** El restaurante contesta (y puede corregir su respuesta) */
function reply(restaurantId, orderId, b) {
  const body = text(b.reply, 500), v = get('SELECT v.reply, o.id, o.user_id, o.restaurant_name FROM reviews v JOIN orders o ON o.id = v.order_id WHERE v.order_id = ? AND v.restaurant_id = ? AND v.hidden = 0', orderId, restaurantId);
  if (!v) throw err(404, 'Valoración no encontrada');
  if (!body) throw err(400, 'Escribe la respuesta');
  run('UPDATE reviews SET reply = ?, reply_at = ? WHERE order_id = ?', body, now(), orderId);
  if (!v.reply) O.toCustomer(v, 'El restaurante ha respondido a tu valoración.');
}
function hide(orderId, hidden) {
  const v = get('SELECT restaurant_id FROM reviews WHERE order_id = ?', orderId);
  if (!v) throw err(404, 'Valoración no encontrada');
  run('UPDATE reviews SET hidden = ? WHERE order_id = ?', hidden, orderId);
  if (v.restaurant_id) live.restaurant({ id: v.restaurant_id });
}
/** Cuenta eliminada: se queda el número de estrellas, sin nada de lo que escribió */
const forgetUser = (userId) => run('UPDATE reviews SET user_id = NULL, comment = NULL, reply = NULL WHERE user_id = ?', userId);

module.exports = { ratingOf, riderRating, ofOrder, add, list, forBusiness, forAdmin, reply, hide, forgetUser };
