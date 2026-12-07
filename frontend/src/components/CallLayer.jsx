/**
 * CallLayer — la llamada sigue mientras se usa el resto de la app (2026-12-07).
 *
 * Antes las pantallas de llamada eran rutas normales: al salir de ellas (para chatear) se desmontaban y la
 * llamada se colgaba. Ahora CallPage, VideoCallPage y GroupCallPage se montan aquí, fuera de las rutas de la app:
 *   · en su ruta (/call/…, /video-call/…, /group-call/…) se ven a pantalla completa, como siempre;
 *   · al minimizar (flecha de arriba o Atrás) la app vuelve a la pantalla anterior y la llamada sigue oculta,
 *     con una burbuja flotante (nombre y tiempo; en videollamada, el vídeo del otro) para volver a ella.
 * Cuando la llamada termina, la pantalla avisa con su navigate(-1) (useCallNavigate) y se desmonta.
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import { Routes, Route, useLocation, useNavigate } from 'react-router-dom';
import { create } from 'zustand';
import { tr } from '../i18n';
import { NEON } from './callTheme.js';
import CallPage      from '../pages/CallPage.jsx';
import VideoCallPage from '../pages/VideoCallPage.jsx';
import GroupCallPage from '../pages/GroupCallPage.jsx';

export const CALL_PATH = /^\/(call|video-call|group-call)\//;

/** Llamada en curso: dónde está (held), lo que enseña la burbuja (info) y la que acaba de terminar (ended) */
export const useOngoingCall = create((set) => ({
  held: null,     // location de la pantalla de la llamada
  info: null,     // { title, startedAt, stream }
  ended: null,    // pathname de la llamada que terminó (no se vuelve a montar mientras sigamos en esa ruta)
  hold: (loc) => set({ held: { pathname: loc.pathname, search: loc.search, hash: loc.hash, state: loc.state, key: loc.key }, ended: null }),
  setInfo: (p) => set(s => ({ info: { ...(s.info || {}), ...p } })),
  finish: () => set(s => ({ held: null, info: null, ended: s.held?.pathname || null })),
  clearEnded: () => set({ ended: null }),
}));

const CallScreenCtx = createContext(null);

/** Volver a la pantalla anterior (o a Chats si se llegó a la llamada desde un aviso) */
function goBack(navigate) {
  if ((window.history.state?.idx || 0) > 0) navigate(-1);
  else navigate('/', { replace: true });
}

/**
 * navigate para las pantallas de llamada: navigate(-1) = "la llamada ha terminado" → se desmonta la pantalla y
 * solo se vuelve atrás si estaba a la vista (minimizada, el usuario sigue donde estaba, p. ej. en un chat).
 */
export function useCallNavigate() {
  const navigate = useNavigate();
  const ctx = useContext(CallScreenCtx);
  const visibleRef = useRef(true);
  visibleRef.current = ctx ? ctx.visible : true;
  return useCallback((to, opts) => {
    if (to === -1 && ctx) {
      const wasVisible = visibleRef.current;
      useOngoingCall.getState().finish();
      if (wasVisible) goBack(navigate);
      return undefined;
    }
    return navigate(to, opts);
  }, [navigate, ctx]);
}

/** Minimizar la llamada: vuelve a la pantalla anterior y la llamada sigue */
export function useMinimizeCall() {
  const navigate = useNavigate();
  return useCallback(() => goBack(navigate), [navigate]);
}

/** Lo que enseña la burbuja (nombre, cuándo empezó y, en videollamada, el vídeo del otro) */
export function useCallInfo(info) {
  const { title, startedAt, stream } = info;
  useEffect(() => { useOngoingCall.getState().setInfo({ title, startedAt, stream }); }, [title, startedAt, stream]);
}

export default function CallLayer() {
  const location = useLocation();
  const navigate = useNavigate();
  const { held, info, ended } = useOngoingCall();
  const onCallPath = CALL_PATH.test(location.pathname);

  // Entrar en una llamada → se guarda dónde está; salir de la ruta de una que terminó → se olvida
  useEffect(() => {
    if (ended && location.pathname !== ended) useOngoingCall.getState().clearEnded();
    if (onCallPath && location.pathname !== ended && held?.pathname !== location.pathname) useOngoingCall.getState().hold(location);
  }, [location, onCallPath, held, ended]);

  const active = held || (onCallPath && location.pathname !== ended ? location : null);
  const visible = !!active && onCallPath && location.pathname === active.pathname;

  // Al volver a la llamada: los vídeos que el WebView pausó mientras estaban ocultos vuelven a reproducirse
  useEffect(() => {
    if (visible) document.querySelectorAll('video[data-rtc], audio[data-peer]').forEach(v => v.play?.().catch(() => {}));
  }, [visible]);

  const ctxValue = useMemo(() => ({ visible }), [visible]);
  if (!active) return null;
  const open =() => navigate(active.pathname + (active.search || ''), { state: active.state });

  return (
    <>
      <div style={{ display: visible ? 'block' : 'none' }} aria-hidden={!visible}>
        <CallScreenCtx.Provider value={ctxValue}>
          <Routes location={active}>
            <Route path="/video-call/:userId" element={<VideoCallPage />} />
            <Route path="/call/:userId"        element={<CallPage />} />
            <Route path="/group-call/:groupId" element={<GroupCallPage />} />
          </Routes>
        </CallScreenCtx.Provider>
      </div>
      {!visible && <CallBubble info={info} onOpen={open} />}
    </>
  );
}

/** Burbuja flotante de la llamada minimizada: se puede arrastrar arriba y abajo; al tocarla se vuelve a la llamada */
function CallBubble({ info, onOpen }) {
  const [now, setNow] = useState(Date.now());
  const [top, setTop] = useState(() => Math.round(window.innerHeight * 0.32));
  const drag = useRef(null);
  const videoRef = useRef(null);
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t); }, []);
  const stream = info?.stream && info.stream.getVideoTracks().some(t => t.readyState === 'live') ? info.stream : null;
  useEffect(() => {
    const v = videoRef.current;
    if (v && stream && v.srcObject !== stream) { v.srcObject = stream; v.play().catch(() => {}); }
  }, [stream]);

  const secs = info?.startedAt ? Math.max(0, Math.floor((now - info.startedAt) / 1000)) : null;
  const time = secs == null ? tr('En llamada') : `${String(Math.floor(secs / 60)).padStart(2, '0')}:${String(secs % 60).padStart(2, '0')}`;

  const onDown = (e) => { drag.current = { y: e.clientY, top, moved: false }; e.currentTarget.setPointerCapture?.(e.pointerId); };
  const onMove = (e) => {
    const d = drag.current;
    if (!d) return;
    if (Math.abs(e.clientY - d.y) > 6) d.moved = true;
    if (d.moved) setTop(Math.min(window.innerHeight - 190, Math.max(60, d.top + e.clientY - d.y)));
  };
  const onUp = () => { const d = drag.current; drag.current = null; if (d && !d.moved) onOpen(); };

  return (
    <div role="button" aria-label={tr('Volver a la llamada')} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp}
      style={{ position: 'fixed', right: 10, top, zIndex: 1200, width: stream ? 96 : 74, borderRadius: 18, overflow: 'hidden', touchAction: 'none',
               background: 'rgba(3,11,31,0.92)', border: `1.5px solid ${NEON}`, boxShadow: '0 0 18px rgba(79,163,255,0.6)', cursor: 'pointer',
               display: 'flex', flexDirection: 'column', alignItems: 'center', userSelect: 'none' }}>
      {stream ? (
        <video ref={videoRef} autoPlay playsInline muted style={{ width: '100%', height: 128, objectFit: 'cover', background: '#000', display: 'block' }} />
      ) : (
        <div style={{ width: 44, height: 44, marginTop: 9, borderRadius: '50%', background: '#16a34a', display: 'flex', alignItems: 'center', justifyContent: 'center',
                      boxShadow: '0 0 12px rgba(22,163,74,0.7)', animation: 'ocPulse 2.4s ease-out infinite' }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="white"><path d="M6.6 10.8a15.5 15.5 0 006.6 6.6l2.2-2.2a1 1 0 011-.25 11.4 11.4 0 003.6.57 1 1 0 011 1V20a1 1 0 01-1 1A17 17 0 013 4a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.45.57 3.57a1 1 0 01-.25 1z"/></svg>
        </div>
      )}
      <span style={{ color: 'white', fontSize: 11, fontWeight: 700, padding: '5px 6px 0', maxWidth: '100%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
        {info?.title || tr('Llamada')}
      </span>
      <span style={{ color: '#86efac', fontSize: 11.5, fontWeight: 800, padding: '1px 6px 7px', fontVariantNumeric: 'tabular-nums' }}>{time}</span>
    </div>
  );
}
