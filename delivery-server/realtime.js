/**
 * realtime — Socket.IO de Comida a domicilio (path /delivery/socket.io). Solo avisa de QUÉ ha cambiado (sin datos
 * personales): cada pantalla vuelve a pedir lo suyo por la API, que es la que comprueba los permisos.
 *
 * Salas: u:<userId> (cliente, dueño de un negocio o rider) · r:<id> (quien mira la carta de un restaurante) · admins (panel)
 * Hacia las apps: 'order' { id, restaurantId, status } · 'restaurant' { id } · 'offer' { orderId } y 'rider' {} (al rider)
 *   'wallet' {} (a su dueño: saldo, retiradas o plan) · 'money' {} (al panel) · 'support' {} (al panel y a quien preguntó)
 *   'position' { id, lat, lng } por dónde va el pedido: solo al cliente que lo espera     Desde la app: 'watch' <restaurantId|null>
 */
const { Server } = require('socket.io');
const { verifyAppToken, verifyPanelToken } = require('./auth');
const { get } = require('./db');

let io = null;
function init(server) {
  io = new Server(server, { path: '/delivery/socket.io', cors: { origin: '*' }, maxHttpBufferSize: 10_000 });
  io.use((socket, next) => {
    const { token, adminToken } = socket.handshake.auth || {};
    if (adminToken) { socket.data.admin = verifyPanelToken(adminToken); return next(socket.data.admin ? undefined : new Error('unauthorized')); }
    socket.data.userId = verifyAppToken(token);
    next(socket.data.userId ? undefined : new Error('unauthorized'));
  });
  io.on('connection', (socket) => {
    if (socket.data.admin) return socket.join('admins');
    socket.join(`u:${socket.data.userId}`);
    return socket.on('watch', (id) => {
      for (const room of socket.rooms) if (room.startsWith('r:')) socket.leave(room);
      if (Number.isSafeInteger(id) && id > 0) socket.join(`r:${id}`);
    });
  });
}
const emit = (rooms, event, data) => { if (rooms.length) io?.to(rooms).emit(event, data); };
const riderUser = (o) => (o.rider_id ? get('SELECT user_id FROM riders WHERE id = ?', o.rider_id)?.user_id : null);
/** Cambió un pedido: se enteran el cliente, el dueño del negocio, el rider y el panel */
const order = (o, ownerId) => emit([...new Set([o.user_id, ownerId, riderUser(o)].filter(Boolean).map(u => `u:${u}`)), 'admins'], 'order', { id: o.id, restaurantId: o.restaurant_id, status: o.status });
/** Cambió un negocio (carta, horario, estado): quien lo está mirando, el panel y, si lo cambió el administrador, su dueño */
const restaurant = (r, { owner = false } = {}) => emit([`r:${r.id}`, 'admins', ...(owner ? [`u:${r.owner_id}`] : [])], 'restaurant', { id: r.id });

/** Cambió la ficha, los documentos o la conexión de un rider */
const rider = (r) => { emit([`u:${r.user_id}`], 'rider', {}); emit(['admins'], 'rider', { id: r.id }); };
/** Al rider le ha llegado (o ya no tiene) una oferta */
const offer = (userId, orderId) => emit([`u:${userId}`], 'offer', { orderId });
/** Hay algo nuevo en Dinero (panel) */
const money = () => emit(['admins'], 'money', {});
/** Cambió el saldo, una retirada o el plan de alguien */
const wallet = (userId) => { emit([`u:${userId}`], 'wallet', {}); money(); };
/** Algo nuevo en Ayuda: al panel y, si se dice, a quien preguntó */
const support = (userId) => emit(['admins', ...(userId ? [`u:${userId}`] : [])], 'support', {});
const position = (o, p) => { if (o.user_id) emit([`u:${o.user_id}`], 'position', { id: o.id, lat: p.lat, lng: p.lng }); };

module.exports = { init, order, restaurant, rider, offer, position, wallet, money, support };
