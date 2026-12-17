/**
 * native — lo que depende del móvil: avisos, ubicación (también con la pantalla apagada) y vibración.
 *
 *   startPush(onEvent, granted, onTap)  pide permiso, apunta este móvil en los avisos de riders y llama a onEvent al llegar o tocar uno (onTap: sus datos)
 *   trackRider(onPos, onError)  posición mientras está conectado; la manda al servidor → función para parar
 */
import { Capacitor, CapacitorHttp, registerPlugin } from '@capacitor/core';
import { useAuthStore } from '@oldface/store/authStore';
import { getRtcToken } from '@oldface/utils/rtcClient';
import { getDeviceId } from '@oldface/utils/devices';
import { deliveryUrl } from '@oldface/utils/deliveryApi';
import { watchPosition } from '@oldface/utils/taxiApi';
import { tr } from '@oldface/i18n';

const BACKEND = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
export const isNative = Capacitor.isNativePlatform();
const pause = (ms) => new Promise(r => setTimeout(r, ms));

/** Guarda el token de avisos. Si falla (sin red) se reintenta: sin él no llegan los pedidos */
async function register(token) {
  const userId = useAuthStore.getState().user?.id;
  if (!userId || !token) return;
  for (let i = 0; i < 5; i++) {
    const ok = await fetch(`${BACKEND}/register-fcm-token`, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId, token, deviceId: getDeviceId(), app: 'riders' }) }).then(r => r.ok).catch(() => false);
    if (ok) return;
    await pause(2000 * 2 ** i);
  }
}
/** → función para dejar de escuchar. granted(bool): si el usuario ha dado permiso */
export function startPush(onEvent, granted, onTap) {
  if (!isNative) return () => {};
  const subs = [];
  (async () => {
    const { PushNotifications } = await import('@capacitor/push-notifications');
    subs.push(await PushNotifications.addListener('registration', t => register(t.value)),
      await PushNotifications.addListener('pushNotificationReceived', onEvent),
      await PushNotifications.addListener('pushNotificationActionPerformed', a => { onEvent(); onTap?.(a.notification?.data || {}); }));
    const p = await PushNotifications.requestPermissions();
    granted?.(p.receive === 'granted');
    if (p.receive === 'granted') await PushNotifications.register();
  })().catch(e => console.error('[avisos]', e?.message));
  return () => subs.forEach(s => s.remove());
}

let plugin = null;
export function trackRider(onPos, onError) {
  let stopped = false, stop = () => {};
  let pos = null, sent = { t: 0, lat: 0, lng: 0 };
  async function send() {
    if (!pos || stopped) return;
    // Cada 10 s, o antes si se ha movido más de unos 30 m
    const moved = Math.abs(pos.lat - sent.lat) + Math.abs(pos.lng - sent.lng) > 0.0003;
    if (Date.now() - sent.t < (moved ? 3000 : 10000)) return;
    sent = { t: Date.now(), ...pos };
    try {
      const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${await getRtcToken(useAuthStore.getState().user?.id)}` }, url = deliveryUrl('/delivery/api/rider/location');
      // HTTP nativo: en segundo plano el WebView frena sus propias peticiones
      if (isNative) await CapacitorHttp.post({ url, headers, data: pos }); else await fetch(url, { method: 'POST', headers, body: JSON.stringify(pos) });
    } catch { /* sin conexión: lo reintenta la siguiente */ }
  }
  const got = (p) => { pos = { lat: p.lat, lng: p.lng }; onPos(pos); send(); };
  // Solo se avisa si falta el permiso: un corte momentáneo del GPS se arregla solo
  const denied = (e) => { if (e?.code === 'NOT_AUTHORIZED' || e?.code === 1) onError?.(new Error(tr('Permite la ubicación a Riders OldFace en los ajustes del móvil'))); };
  const beat = setInterval(send, 30000);   // parado, el navegador no da posiciones nuevas
  (async () => {
    if (!isNative) stop = watchPosition(got, denied);
    else {
      plugin ||= registerPlugin('BackgroundGeolocation');
      const id = await plugin.addWatcher({ backgroundTitle: tr('Riders OldFace: estás conectado'), backgroundMessage: tr('Compartiendo tu ubicación para recibir pedidos. Desconéctate en la app para pararlo.'), requestPermissions: true, stale: false, distanceFilter: 0 },
        (loc, error) => {
          if (error) { denied(error); return; }
          got({ lat: loc.latitude, lng: loc.longitude });
        });
      stop = () => plugin.removeWatcher({ id });
    }
    if (stopped) stop();
  })().catch(e => onError?.(e));
  return () => { stopped = true; clearInterval(beat); stop(); };
}
export const buzz = (pattern) => { try { navigator.vibrate?.(pattern); } catch { /* sin vibración */ } };
