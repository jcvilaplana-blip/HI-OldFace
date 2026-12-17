/**
 * deliveryLive — Comida a domicilio en tiempo real (delivery-server, /delivery/socket.io).
 * Solo dice qué ha cambiado; la pantalla vuelve a pedirlo por la API.
 *
 *   useDeliveryLive(fn, watch)   fn('order', { id, restaurantId, status }) · fn('restaurant', { id }) · fn('position', { id, lat, lng }) · fn('connect') al conectar o volver
 *                                fn('wallet', {}) cambió mi saldo, una retirada o el plan (restaurante o rider)
 *                                fn('support', {}) algo nuevo en Ayuda
 *                                (app de riders: fn('offer', { orderId }) · fn('rider', {}))
 *                                watch: id del restaurante cuya carta se está mirando
 */
import { useEffect, useRef } from 'react';
import { io } from 'socket.io-client';
import { useAuthStore } from '../store/authStore';
import { getRtcToken } from './rtcClient';
import { deliveryUrl } from './deliveryApi';

let socket = null, users = 0, closing = null;
function open() {
  clearTimeout(closing);
  users++;
  if (!socket) {
    const s = io(new URL(deliveryUrl('/'), window.location.href).origin, { path: '/delivery/socket.io', transports: ['websocket', 'polling'], reconnectionDelayMax: 10000,
      auth: (cb) => getRtcToken(useAuthStore.getState().user?.id).then(token => cb({ token })).catch(() => cb({})) });
    // Sesión rechazada: socket.io no insiste solo
    s.on('connect_error', () => { if (!s.active) setTimeout(() => { if (socket === s) s.connect(); }, 15000); });
    socket = s;
  }
  return socket;
}
function close() {
  if (--users === 0) closing = setTimeout(() => { socket?.disconnect(); socket = null; }, 2000);   // al pasar de una pantalla a otra no se corta
}

export function useDeliveryLive(fn, watch = null) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    const s = open();
    const heard = ['order', 'restaurant', 'position', 'offer', 'rider', 'wallet', 'support'].map(k => [k, (e) => ref.current(k, e)]);
    const connect = () => { if (watch) s.emit('watch', watch); ref.current('connect'); };
    heard.forEach(([k, f]) => s.on(k, f)); s.on('connect', connect);
    if (s.connected && watch) s.emit('watch', watch);
    return () => {
      heard.forEach(([k, f]) => s.off(k, f)); s.off('connect', connect);
      if (s.connected && watch) s.emit('watch', null);
      close();
    };
  }, [watch]);
}
