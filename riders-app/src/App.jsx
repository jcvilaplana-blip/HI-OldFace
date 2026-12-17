/**
 * Riders OldFace — sesión, datos en vivo, ubicación mientras está conectado y las tres secciones (Inicio, Ganancias, Perfil).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuthStore } from '@oldface/store/authStore';
import '@oldface/store/themeStore';
import { deliveryApi } from '@oldface/utils/deliveryApi';
import { useDeliveryLive } from '@oldface/utils/deliveryLive';
import { currentPosition } from '@oldface/utils/taxiApi';
import { heartbeat } from '@oldface/utils/devices';
import { handleBack } from '@oldface/utils/backHandler';
import { tr } from '@oldface/i18n';
import { Screen, Header, Center, Btn, Spinner, Toast, plain, C, SOFT } from '@oldface/pages/delivery/ui.jsx';
import Support from '@oldface/pages/delivery/Support.jsx';
import { isNative, startPush, trackRider } from './native';
import Login from './Login.jsx';
import Home from './Home.jsx';
import Register from './Register.jsx';
import Offer from './Offer.jsx';
import Earnings from './Earnings.jsx';
import Profile from './Profile.jsx';

export default function App() {
  const userId = useAuthStore(s => s.user?.id);
  return <Screen>{userId ? <Rider key={userId} /> : <Login />}</Screen>;
}

const TABS = [['home', tr('Inicio'), 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9z'], ['money', tr('Ganancias'), 'M3 7h18v12H3zM3 11h18M16 15h2M6 7V5h12v2'], ['me', tr('Perfil'), 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.6-6 8-6s8 2 8 6']];

function Rider() {
  const [d, setD] = useState(null);             // { rider, orders, offer, options }
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);
  const [tab, setTab] = useState('home');
  const [pos, setPos] = useState(null);
  const [noPush, setNoPush] = useState(false);
  const [ticket, setTicket] = useState(null);    // conversación de Ayuda abierta desde un aviso
  const turn = useRef(0);
  const say = useCallback((msg, err) => setToast({ msg, err }), []);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 3200); return () => clearTimeout(t); }, [toast]);

  // La hora del servidor y la del móvil pueden no coincidir: el plazo de la oferta se cuenta desde que llega
  const put = useCallback((x) => setD(o => ({ ...o, ...x, offer: x.offer ? { ...x.offer, until: Date.now() + x.offer.leftMs } : null })), []);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    try { const x = await deliveryApi('/rider'); if (mine === turn.current) { put(x); setError(''); } } catch (e) { if (mine === turn.current) setError(e.message); }
  }, [put]);
  /** Llama al servidor y pinta la respuesta → true, o false si falla (avisa) */
  const call = useCallback(async (path, method, body, okMsg) => {
    try { const x = await deliveryApi(`/rider${path}`, { method, body }); turn.current++; put(x); if (okMsg) say(okMsg); return true; }
    catch (e) { say(e.message, true); load(); return false; }
  }, [put, load, say]);

  useEffect(() => {
    load();
    const go = () => { if (!document.hidden) load(); };
    const t = setInterval(go, 20000);            // repaso por si falla la conexión en vivo
    document.addEventListener('visibilitychange', go);
    heartbeat().then(revoked => { if (revoked) useAuthStore.getState().logout(); });
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', go); };
  }, [load]);
  useDeliveryLive((what) => { if (!['restaurant', 'position', 'support'].includes(what)) load(); });
  useEffect(() => startPush(load, ok => setNoPush(!ok), d => { if (/^\d+$/.test(d.ticketId || '')) setTicket(d.ticketId); }), [load]);

  // Ubicación: solo conectado o con un pedido entre manos
  const on = !!d?.rider && (d.rider.online || d.orders.length > 0);
  useEffect(() => (on ? trackRider(setPos, e => say(e.message, true)) : setPos(null)) || undefined, [on, say]);

  // Atrás de Android: cierra lo abierto, vuelve a Inicio o deja la app en segundo plano
  const tabRef = useRef(tab); tabRef.current = tab;
  useEffect(() => {
    if (!isNative) return undefined;
    let sub;
    import('@capacitor/app').then(async ({ App: A }) => { sub = await A.addListener('backButton', () => { if (handleBack()) return; if (tabRef.current !== 'home') setTab('home'); else A.minimizeApp(); }); });
    return () => sub?.remove();
  }, []);

  if (!d) return <><Header title="Riders OldFace" /><Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center></>;
  const p = { d, r: d.rider, options: d.options, call, load, say, pos, setTab, noPush, setRider: (rider) => setD(o => ({ ...o, rider })) };
  const connect = async () => { try { return await call('/online', 'PUT', { online: true, ...await currentPosition() }); } catch (e) { say(e.message, true); return false; } };
  const working = d.rider && ['approved', 'suspended'].includes(d.rider.status);
  return (
    <>
      {tab === 'home' && (working ? <Home {...p} connect={connect} /> : <Register {...p} />)}
      {tab === 'money' && <Earnings {...p} />}
      {tab === 'me' && <Profile {...p} />}
      {d.rider && (
        <nav style={{ display: 'flex', justifyContent: 'center', background: C.card, borderTop: `1px solid ${C.line}`, paddingBottom: 'var(--sab)', flexShrink: 0 }}>
          {TABS.map(([k, label, path]) => (
            <button key={k} onClick={() => setTab(k)} aria-current={k === tab ? 'page' : undefined} style={{ ...plain, flex: 1, maxWidth: 200, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '8px 0 6px', fontSize: 11.5, fontWeight: 700, color: k === tab ? 'var(--dl-tab)' : C.muted }}>
              <span style={{ display: 'grid', padding: '2px 16px', borderRadius: 14, background: k === tab ? SOFT : 'none' }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={path} /></svg></span>{label}
            </button>
          ))}
        </nav>
      )}
      {ticket && <Support key={ticket} role="rider" ticketId={ticket} onClose={() => setTicket(null)} />}
      {d.offer && <Offer key={d.offer.orderId} o={d.offer} vehicle={d.rider.vehicle} options={d.options} pos={pos} call={call} onAccept={() => setTab('home')} onEnd={load} />}
      <Toast msg={toast?.msg} err={toast?.err} />
    </>
  );
}
