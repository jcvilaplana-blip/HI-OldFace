/**
 * DirectoLivePage — Directo en vivo con el servidor RTC propio (mediasoup), estilo Instagram / TikTok.
 *
 *  · Anfitrión (creador del directo): emite cámara + micro, gestiona solicitudes e invitados, finaliza.
 *  · Espectadores: ven y oyen, comentan en el chat, envían likes (corazones), comparten,
 *    y pueden pedir subir al directo. Si el anfitrión acepta, emiten como invitados (pantalla dividida).
 *
 * Servidor: eventos live:* y salas de medios `live_<directoId>` (rtc-server/server.js).
 */
import React, { useEffect, useRef, useState, useCallback } from 'react';
import { useParams, useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { RtcCall } from '../utils/rtcCall';
import { ensureRtcConnected, rtcRequest, onRtc } from '../utils/rtcClient';
import { saveDirecto, formatMoney, listDirectos, invitableContacts, inviteContacts } from '../utils/directos';
import * as social from '../utils/social';
import { useBackClose } from '../utils/backHandler';
import { PaySheet } from '../components/LivePay';
import { ListRow } from '../components/SocialPlayer.jsx';
import { useSocialTheme, ChannelAvatar, Icon, Verified } from '../components/SocialUI.jsx';
import { tr, LOCALE } from '../i18n';

const BACKEND = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
const RED     = '#F0174B';   // el rojo de Social y Directos
const HEART_COLORS = ['#F0174B', '#FF2E63', '#E11D48', '#FF4D6D', '#F43F5E'];

/** Tiempo del directo en el reproductor: "00:12:34" */
const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const p = (n) => String(Math.floor(n)).padStart(2, '0'); return `${p(s / 3600)}:${p((s % 3600) / 60)}:${p(s % 60)}`; };
function fmtElapsed(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return h > 0 ? `${h}:${m}:${sec}` : `${m}:${sec}`;
}

// Al pasar a otro directo desde "Más directos" la página se monta de nuevo (sale del anterior y entra en el nuevo)
export default function DirectoLivePage() {
  const { directoId } = useParams();
  return <DirectoLive key={directoId} />;
}

function DirectoLive() {
  const { directoId } = useParams();
  const navigate      = useNavigate();
  const { user }      = useAuthStore();
  const S             = useSocialTheme();

  const callRef     = useRef(null);
  const cleanedRef  = useRef(false);
  const chatEndRef  = useRef(null);
  const unsubsRef   = useRef([]);

  const [directo,   setDirecto]   = useState(null);
  const [status,    setStatus]    = useState('loading'); // loading | live | notStarted | ended | locked | error
  const [paying,    setPaying]    = useState(false);     // directo de pago: hoja para pagar o canjear un código
  const [errMsg,    setErrMsg]    = useState('');
  const [hostAway,  setHostAway]  = useState(false);
  const [startedAt, setStartedAt] = useState(null);
  const [now,       setNow]       = useState(Date.now());

  const [chat,      setChat]      = useState([]);
  const [likes,     setLikes]     = useState(0);
  const [viewers,   setViewers]   = useState(0);
  const [guests,    setGuests]    = useState([]);       // [{ userId, name }]
  const [streams,   setStreams]   = useState({});       // userId → { stream, name, videoOff }
  const [localStream, setLocalStream] = useState(null);
  const [hearts,    setHearts]    = useState([]);       // [{ id, x, color }]
  const [text,      setText]      = useState('');

  const [requests,  setRequests]  = useState([]);       // anfitrión: [{ userId, name }]
  const [showRequests, setShowRequests] = useState(false);
  const [requested, setRequested] = useState(false);    // espectador: solicitud enviada
  const [approved,  setApproved]  = useState(false);    // espectador: aceptado, puede subir
  const [onStage,   setOnStage]   = useState(false);    // invitado emitiendo
  const [micOn,     setMicOn]     = useState(true);
  const [camOn,     setCamOn]     = useState(true);
  const [needsTap,  setNeedsTap]  = useState(false);    // el navegador bloqueó el audio automático
  const [toast,     setToast]     = useState('');
  // Espectadores: primero el reproductor con "Más directos" debajo; pantalla completa al pulsar ⛶ (el anfitrión, siempre)
  const [full,      setFull]      = useState(false);
  const [others,    setOthers]    = useState([]);       // otros directos en vivo que puedo ver
  const [creatorCh, setCreatorCh] = useState(null);     // canal de Social del anfitrión (para Seguir)
  const [menuOpen,  setMenuOpen]  = useState(false);    // ••• de la pantalla completa
  const [inviteOpen, setInviteOpen] = useState(false);  // anfitrión: hoja Invitar (viendo ahora y mis contactos)
  const [invitePrompt, setInvitePrompt] = useState(false); // espectador: aviso "te invitan a subir"
  const [confirmEnd, setConfirmEnd] = useState(false);  // anfitrión: ¿finalizar el directo?
  const [emojiOpen, setEmojiOpen] = useState(false);    // emojis rápidos al comentar
  const [paused,    setPaused]    = useState(false);    // reproductor: imagen parada (el directo sigue)

  const isHost = !!directo && directo.creatorId === user?.id;
  const hostId = directo?.creatorId;
  useBackClose(status === 'live' && full && !!directo && !isHost, () => setFull(false));

  const showToast = (msg) => { setToast(msg); setTimeout(() => setToast(''), 2800); };

  // ── Arranque ───────────────────────────────────────────────────────────────
  useEffect(() => {
    start();
    return () => cleanup();
  }, []); // eslint-disable-line

  useEffect(() => {
    if (status !== 'live') return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [status]);

  useEffect(() => { chatEndRef.current?.scrollIntoView({ block: 'end' }); }, [chat]);

  // ── Al volver de segundo plano (2026-12-07) ─────────────────────────────────
  // Si Android cortó la cámara o el micro de quien emite, se abren otra vez (los demás dejaban de ver la imagen
  // congelada); y los vídeos que el WebView pausó vuelven a reproducirse (salvo si el espectador los paró).
  const pausedRef = useRef(false);
  pausedRef.current = paused;
  useEffect(() => {
    if (status !== 'live') return;
    const onVisible = async () => {
      if (document.hidden) return;
      window.OldFaceAudio?.enableSpeaker();
      const call = callRef.current;
      if (call?.localStream) {
        const s = await call.recoverMedia();
        if (s && callRef.current === call) setLocalStream(s);
      }
      if (!pausedRef.current) document.querySelectorAll('video[data-live]').forEach(v => v.play().catch(() => {}));
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [status]);

  /** Quien emite: aviso fijo de Android para que la cámara y el micro sigan con la app minimizada */
  const serviceRef = useRef(false);
  const startService = (title) => {
    serviceRef.current = true;
    window.OldFaceAudio?.startCallService?.(true, title || tr('Directo en OldFace'));
  };

  const spawnHearts = useCallback((n = 1) => {
    const items = Array.from({ length: Math.min(n, 5) }, () => ({
      id: `${Date.now()}_${Math.random()}`,
      x: Math.round(Math.random() * 40) - 20,
      color: HEART_COLORS[Math.floor(Math.random() * HEART_COLORS.length)],
    }));
    setHearts(h => [...h.slice(-30), ...items]);
    setTimeout(() => setHearts(h => h.filter(x => !items.includes(x))), 2600);
  }, []);

  const applyLiveState = (live) => {
    setChat(live.chat || []);
    setLikes(live.likes || 0);
    setViewers(live.viewers || 0);
    setGuests(live.guests || []);
    setStartedAt(live.startedAt || Date.now());
  };

  const start = async () => {
    try {
      setStatus('loading');
      // El servidor solo lo da si soy el anfitrión o uno de sus contactos
      const res = await fetch(`${BACKEND}/directos/${encodeURIComponent(directoId)}?userId=${encodeURIComponent(user?.id || '')}`);
      if (!res.ok) throw new Error(tr('Directo no encontrado'));
      const d = await res.json();
      setDirecto(d);
      const amHost = d.creatorId === user?.id;
      setFull(amHost);
      if (!amHost) social.getChannel(d.creatorId).then(setCreatorCh).catch(() => setCreatorCh(null));
      listDirectos().then(l => setOthers(l.filter(x => x.status === 'live' && x.id !== d.id))).catch(() => {});
      // De pago y sin pase: primero pagar o canjear un código (el servidor RTC tampoco dejaría entrar)
      if (!amHost && d.locked) { setStatus('locked'); setPaying(true); return; }

      await ensureRtcConnected(user);
      subscribe(amHost);

      let live;
      if (amHost) {
        // Solo las cuentas con permiso pueden emitir: si no, el servidor lo rechaza aquí
        if (d.status !== 'live') await saveDirecto(directoId, { status: 'live' });
        ({ live } = await rtcRequest('live:start', { liveId: directoId }));
      } else {
        try {
          ({ live } = await rtcRequest('live:join', { liveId: directoId }));
        } catch {
          setStatus(d.status === 'ended' ? 'ended' : 'notStarted');
          return;
        }
      }
      applyLiveState(live);

      const call = new RtcCall({
        roomId: `live_${directoId}`,
        video: true,
        publish: amHost,
        onPeerStream: (id, stream, { name }) =>
          setStreams(s => ({ ...s, [id]: { stream, name, videoOff: s[id]?.videoOff || false } })),
        onPeerLeft: (id) => setStreams(s => { const n = { ...s }; delete n[id]; return n; }),
        onPeerMedia: (id, { kind, paused }) => {
          if (kind === 'video') setStreams(s => s[id] ? { ...s, [id]: { ...s[id], videoOff: paused } } : s);
        },
      });
      callRef.current = call;
      await call.join();
      if (amHost) { setLocalStream(call.localStream); startService(d.title); }
      window.OldFaceAudio?.enableSpeaker();
      setStatus('live');
    } catch (err) {
      console.error('[Directo] error:', err);
      setErrMsg(err?.message || tr('Error desconocido'));
      setStatus('error');
    }
  };

  const subscribe = (amHost) => {
    unsubsRef.current.forEach(u => u());
    const mine = (p) => p?.liveId === directoId;
    unsubsRef.current = [
      onRtc('live:chat',    (p) => { if (mine(p)) setChat(c => [...c.slice(-99), p.msg]); }),
      onRtc('live:like',    (p) => { if (mine(p)) { setLikes(p.likes); if (p.from !== user?.id) spawnHearts(p.n || 1); } }),
      onRtc('live:viewers', (p) => { if (mine(p)) setViewers(p.viewers); }),
      // "Fulano se ha unido" (2026-12-06): línea propia en los comentarios (solo en esta pantalla, no se guarda)
      onRtc('live:joined',  (p) => {
        if (!mine(p) || p.userId === user?.id) return;
        setChat(c => [...c.slice(-99), { id: `join_${p.userId}_${Date.now()}`, joined: true, userId: p.userId, name: p.name || tr('Alguien') }]);
      }),
      onRtc('live:guests',  (p) => { if (mine(p)) setGuests(p.guests || []); }),
      onRtc('live:ended',   (p) => { if (mine(p)) { cleanup(); setStatus('ended'); } }),
      onRtc('live:hostAway', (p) => { if (mine(p)) setHostAway(true); }),
      onRtc('live:hostBack', (p) => { if (mine(p)) setHostAway(false); }),
      onRtc('live:approved', (p) => { if (mine(p)) { setApproved(true); setRequested(false); setInvitePrompt(true); } }),
      onRtc('live:rejected', (p) => { if (mine(p)) { setRequested(false); showToast(tr('El anfitrión no ha aceptado tu solicitud')); } }),
      onRtc('live:removed',  (p) => { if (mine(p)) leaveStage(true); }),
      ...(amHost ? [onRtc('live:joinRequest', (p) => {
        if (!mine(p)) return;
        setRequests(r => r.some(x => x.userId === p.userId) ? r : [...r, { userId: p.userId, name: p.name }]);
        showToast(tr('{name} quiere unirse al directo', { name: p.name }));
      })] : []),
    ];
  };

  const cleanup = () => {
    if (cleanedRef.current) return;
    cleanedRef.current = true;
    unsubsRef.current.forEach(u => u());
    unsubsRef.current = [];
    rtcRequest('live:leave', { liveId: directoId }).catch(() => {});
    callRef.current?.leave();
    callRef.current = null;
    if (serviceRef.current) { serviceRef.current = false; window.OldFaceAudio?.setCallActive?.(false); }
    window.OldFaceAudio?.setSpeaker();
  };

  // ── Acciones ──────────────────────────────────────────────────────────────
  const sendChat = async (e) => {
    e?.preventDefault();
    const t = text.trim();
    if (!t) return;
    setText('');
    try { await rtcRequest('live:chat', { liveId: directoId, text: t }); }
    catch (err) { showToast(err.message); }
  };

  const like = () => {
    spawnHearts(1);
    setLikes(l => l + 1);
    rtcRequest('live:like', { liveId: directoId, count: 1 }).then(r => setLikes(r.likes)).catch(() => {});
  };

  const share = async () => {
    const url = `https://oldface.app/directo/${directoId}/live`;
    const title = directo?.title || tr('Directo en OldFace');
    const msg = tr('🔴 {p0} está en directo en OldFace: {title}', { p0: directo?.creatorName || 'Alguien', title });
    try {
      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.isNativePlatform()) {
        const { Share } = await import('@capacitor/share');
        await Share.share({ title, text: msg, url, dialogTitle: tr('Compartir directo') });
        return;
      }
    } catch { /* web */ }
    try {
      if (navigator.share) { await navigator.share({ title, text: msg, url }); return; }
      await navigator.clipboard.writeText(`${msg}\n${url}`);
      showToast(tr('Enlace copiado'));
    } catch { /* cancelado */ }
  };

  const requestJoin = async () => {
    try { await rtcRequest('live:requestJoin', { liveId: directoId }); setRequested(true); showToast(tr('Solicitud enviada al anfitrión')); }
    catch (err) { showToast(err.message); }
  };

  const goOnStage = async () => {
    try {
      await rtcRequest('live:goOnStage', { liveId: directoId });
      const s = await callRef.current.publish({ video: true });
      setLocalStream(s);
      startService(directo?.title);
      setOnStage(true);
      setApproved(false);
      setMicOn(true); setCamOn(true);
    } catch (err) { showToast(err.message); }
  };

  const leaveStage = async (removedByHost = false) => {
    await callRef.current?.unpublish();
    if (serviceRef.current) { serviceRef.current = false; window.OldFaceAudio?.setCallActive?.(false); window.OldFaceAudio?.enableSpeaker(); }
    setLocalStream(null);
    setOnStage(false);
    setApproved(false);
    if (removedByHost) showToast(tr('Has salido del escenario'));
    else rtcRequest('live:removeGuest', { liveId: directoId }).catch(() => {});
  };

  const approve = async (r) => {
    try { await rtcRequest('live:approveGuest', { liveId: directoId, guestId: r.userId }); }
    catch (err) { showToast(err.message); }
    setRequests(rs => rs.filter(x => x.userId !== r.userId));
  };
  const reject = (r) => {
    rtcRequest('live:rejectGuest', { liveId: directoId, guestId: r.userId }).catch(() => {});
    setRequests(rs => rs.filter(x => x.userId !== r.userId));
  };
  const removeGuest = (g) => rtcRequest('live:removeGuest', { liveId: directoId, guestId: g.userId }).catch(() => {});

  const toggleMic = () => { const n = !micOn; setMicOn(n); callRef.current?.setMic(n); };
  const toggleCam = () => { const n = !camOn; setCamOn(n); callRef.current?.setCamera(n); };
  const flipCam   = async () => {
    try { setLocalStream(await callRef.current.switchCamera()); } catch { setLocalStream(callRef.current?.localStream); showToast(tr('No se pudo cambiar de cámara')); }
  };

  const endLive = async () => {
    try { await rtcRequest('live:end', { liveId: directoId }); } catch {}
    try { await saveDirecto(directoId, { status: 'ended' }); } catch {}
    cleanup();
    navigate(-1);
  };

  const close = () => { cleanup(); navigate(-1); };
  const togglePause = () => {
    const next = !paused;
    document.querySelectorAll('video[data-live]').forEach(v => { if (next) v.pause(); else v.play().catch(() => {}); });
    setPaused(next);
  };

  // ── Escenario: anfitrión + invitados ──────────────────────────────────────
  // Solo la cámara frontal se ve en espejo (la trasera, tal cual)
  const frontCam = callRef.current?.facingMode !== 'environment';
  const stage = [];
  if (hostId) {
    stage.push(isHost
      ? { id: hostId, name: tr('Tú'), stream: localStream, local: true, mirror: frontCam, videoOff: !camOn }
      : { id: hostId, name: directo?.creatorName || tr('Anfitrión'), ...(streams[hostId] || {}) });
  }
  for (const g of guests) {
    if (g.userId === hostId) continue;
    if (g.userId === user?.id) {
      if (onStage) stage.push({ id: g.userId, name: tr('Tú'), stream: localStream, local: true, mirror: frontCam, videoOff: !camOn });
    } else {
      stage.push({ id: g.userId, name: g.name, ...(streams[g.userId] || {}) });
    }
  }

  // ── Render ────────────────────────────────────────────────────────────────
  if (status !== 'live') {
    return (
      <>
        <FullMessage
          status={status} errMsg={errMsg} isHost={isHost} directo={directo}
          onRetry={() => { cleanedRef.current = false; start(); }} onBack={close} onPay={() => setPaying(true)}
        />
        {status === 'locked' && paying && directo && (
          <PaySheet kind="directo" id={directo.id} price={directo.price} title={directo.title} ownerName={directo.creatorName}
            onClose={() => setPaying(false)}
            onUnlocked={() => { setPaying(false); cleanedRef.current = false; start(); }} />
        )}
      </>
    );
  }

  const follow = async () => {
    try {
      const r = await social.follow(creatorCh.userId);
      setCreatorCh(c => ({ ...c, followed: true, followers: r.followers }));
      showToast(tr('Ahora sigues a {name}', { name: creatorCh.name }));
    } catch (err) { showToast(err.message); }
  };
  const canFollow = !isHost && !!creatorCh && !creatorCh.followed && !creatorCh.blockedByMe;
  const hostName = creatorCh?.name || directo?.creatorName || tr('Directo');
  const openHostChannel = creatorCh ? () => { cleanup(); navigate(`/social/canal/${encodeURIComponent(creatorCh.userId)}`); } : undefined;

  const stageGrid = (
    <div style={{
      position: 'absolute', inset: 0, display: 'grid', gap: 3,
      gridTemplateColumns: stage.length > 2 ? '1fr 1fr' : '1fr',
      gridTemplateRows: stage.length >= 2 ? '1fr 1fr' : '1fr',
    }}>
      {stage.map(p => (
        <StageTile key={p.id} {...p} showName={stage.length > 1}
          onRemove={isHost && p.id !== hostId ? () => removeGuest({ userId: p.id }) : null}
          onAutoplayBlocked={() => setNeedsTap(true)} />
      ))}
    </div>
  );
  const tapForSound = needsTap && (
    <button onClick={() => { document.querySelectorAll('video[data-live]').forEach(v => { if (!v.dataset.local) { v.muted = false; v.play().catch(() => {}); } }); setNeedsTap(false); }}
      style={{ position: 'absolute', top: '45%', left: '50%', transform: 'translate(-50%, -50%)', zIndex: 6, background: 'white', color: '#111', border: 'none', borderRadius: 24, padding: '12px 20px', fontWeight: 800, fontSize: 14 }}>{tr('🔊 Toca para activar el sonido')}</button>
  );
  const heartsLayer = (
    <div style={{ position: 'absolute', right: 18, bottom: full ? 150 : 50, width: 60, height: full ? 320 : 200, pointerEvents: 'none', zIndex: 6 }}>
      {hearts.map(h => (
        <span key={h.id} style={{ position: 'absolute', bottom: 0, left: 18 + h.x, fontSize: 28, color: h.color, animation: 'liveHeart 2.5s ease-out forwards' }}>❤</span>
      ))}
    </div>
  );
  const awayNote = hostAway && !isHost && (
    <div style={{ position: 'absolute', top: '40%', left: 0, right: 0, textAlign: 'center', zIndex: 4 }}>
      <span style={{ background: 'rgba(0,0,0,0.6)', color: 'white', padding: '10px 16px', borderRadius: 14, fontSize: 13, fontWeight: 700 }}>{tr('El anfitrión se ha desconectado un momento…')}</span>
    </div>
  );
  const toastEl = toast && (
    <div style={{ position: 'fixed', top: 'calc(var(--sat, 0px) + 70px)', left: '50%', transform: 'translateX(-50%)', zIndex: 30, background: 'rgba(17,24,39,0.92)', color: 'white', padding: '10px 16px', borderRadius: 20, fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap' }}>
      {toast}
    </div>
  );
  const keyframes = (
    <style>{`
      @keyframes liveHeart {
        0%   { transform: translateY(0) scale(0.6); opacity: 0; }
        10%  { opacity: 1; transform: translateY(-20px) scale(1.1); }
        100% { transform: translateY(-300px) scale(0.9); opacity: 0; }
      }
    `}</style>
  );

  // ── Reproductor con "Más directos" debajo (espectadores) ──
  if (!full) {
    const chipBtn = { display: 'flex', alignItems: 'center', gap: 6, background: S.isDark ? S.card : S.chip, color: S.text, border: `1px solid ${S.border}`, borderRadius: 999, padding: '8px 14px', fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap' };
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 50, background: S.bg, color: S.text, overflowY: 'auto' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 'calc(var(--sat, 0px) + 8px) 14px 8px', background: S.surface }}>
          <button onClick={close} aria-label={tr('Atrás')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 2 }}><Icon name="back" size={24} /></button>
          <div style={{ flex: 1 }} />
          <button onClick={share} aria-label={tr('Compartir')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer' }}><Icon name="share" size={22} /></button>
        </div>
        <div style={{ position: 'relative', width: '100%', aspectRatio: stage.length > 1 ? '1 / 1' : '16 / 10', background: '#000', overflow: 'hidden', color: 'white' }}>
          {stageGrid}
          <span style={{ position: 'absolute', left: 10, top: 10, background: RED, fontSize: 11, fontWeight: 900, padding: '4px 9px', borderRadius: 6, zIndex: 3 }}>{tr('EN VIVO')}</span>
          <span style={{ position: 'absolute', right: 10, top: 10, background: 'rgba(0,0,0,0.55)', fontSize: 12, fontWeight: 700, padding: '4px 10px', borderRadius: 8, display: 'flex', alignItems: 'center', gap: 4, zIndex: 3 }}><EyeIcon /> {viewers}</span>
          <button onClick={togglePause} aria-label={paused ? tr('Reproducir') : tr('Pausa')} style={{ ...iconBtn(58), position: 'absolute', left: '50%', top: '50%', transform: 'translate(-50%, -50%)', zIndex: 3, background: 'rgba(0,0,0,0.35)' }}>
            {paused ? <svg width="24" height="24" viewBox="0 0 24 24" fill="white"><path d="M7 4l13 8-13 8z"/></svg>
              : <svg width="24" height="24" viewBox="0 0 24 24" fill="white"><rect x="6" y="4" width="4" height="16" rx="1"/><rect x="14" y="4" width="4" height="16" rx="1"/></svg>}
          </button>
          <div style={{ position: 'absolute', left: 10, right: 10, bottom: 8, display: 'flex', alignItems: 'center', gap: 10, zIndex: 3, fontSize: 12, fontWeight: 600 }}>
            <span style={{ fontVariantNumeric: 'tabular-nums', textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}>{clock(now - (startedAt || now))}</span>
            <span style={{ flex: 1, height: 3, borderRadius: 3, background: RED }} />
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}><span style={{ width: 8, height: 8, borderRadius: '50%', background: RED }} />{tr('En vivo')}</span>
            <button onClick={() => setFull(true)} aria-label={tr('Pantalla completa')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 0, display: 'flex' }}><FullIcon /></button>
          </div>
          {awayNote}
          {tapForSound}
          {heartsLayer}
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px' }}>
          <ChannelAvatar author={{ name: hostName, avatar: creatorCh?.avatar || directo?.creatorAvatar }} size={48} ring ringBg={S.bg} onClick={openHostChannel} />
          <div style={{ flex: 1, minWidth: 0, cursor: openHostChannel ? 'pointer' : 'default' }} onClick={openHostChannel}>
            <p style={{ margin: 0, fontWeight: 800, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hostName}</p>
            <p style={{ margin: 0, fontSize: 13, color: S.sub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{directo?.title}</p>
          </div>
          {canFollow && <button onClick={follow} style={{ background: RED, color: 'white', border: 'none', borderRadius: 999, padding: '9px 18px', fontWeight: 800, fontSize: 14, cursor: 'pointer', boxShadow: '0 6px 16px rgba(240,23,75,0.35)' }}>{tr('Seguir')}</button>}
        </div>
        <div style={{ display: 'flex', gap: 8, padding: '0 14px 4px', alignItems: 'center' }}>
          {/* El anfitrión ve el total de corazones pero no se los pone a sí mismo */}
          <button onClick={isHost ? undefined : like} style={{ ...chipBtn, cursor: isHost ? 'default' : 'pointer' }}><span style={{ color: RED }}>❤</span> {social.compact(likes)}</button>
          <button onClick={() => setFull(true)} style={chipBtn}><Icon name="comment" size={16} /> {chat.filter(m => !m.joined).length}</button>
          <button onClick={share} style={chipBtn}><Icon name="share" size={16} /> {tr('Compartir')}</button>
          <span style={{ flex: 1 }} />
          <button onClick={() => { setFull(true); setMenuOpen(true); }} aria-label={tr('Más opciones')} style={{ ...chipBtn, padding: '8px 10px' }}><Icon name="dots" size={16} stroke={3} /></button>
          {approved && !onStage && <button onClick={() => { setFull(true); goOnStage(); }} style={{ ...chipBtn, background: '#22c55e', color: 'white', border: 'none' }}>{tr('Subir al directo')}</button>}
        </div>
        <p style={{ margin: '18px 14px 8px', fontSize: 18, fontWeight: 800 }}>{tr('Más directos')}</p>
        {!others.length && <p style={{ margin: '0 14px', color: S.muted, fontSize: 14 }}>{tr('Ahora mismo no hay más directos')}</p>}
        {others.map(o => (
          <ListRow key={o.id} S={S} live onClick={() => navigate(`/directo/${encodeURIComponent(o.id)}/live`, { replace: true })} badge={tr('EN VIVO')}
                   viewers={o.viewers} thumb={o.creatorAvatar} name={o.creatorName} sub={o.title} locked={o.locked} price={o.price} />
        ))}
        <div style={{ height: 'calc(24px + env(safe-area-inset-bottom, 0px))' }} />
        {toastEl}
        {keyframes}
      </div>
    );
  }

  // ── Pantalla completa (quien emite y quien mira; aspecto de la referencia 2026-12-02) ──
  const multi = stage.length > 1;
  const top = 'max(env(safe-area-inset-top, 12px), 12px)';
  const elapsed = fmtElapsed(now - (startedAt || now));
  const hostAvatar = isHost ? user?.avatar : (creatorCh?.avatar || directo?.creatorAvatar);
  const hostLabel = isHost ? (user?.name || tr('Tú')) : hostName;
  const menuRow = (key, icon, label, onPress, color) => (
    <button key={key} onClick={() => { setMenuOpen(false); onPress(); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '14px 4px', background: 'none', border: 'none',
             borderBottom: '1px solid rgba(255,255,255,0.08)', color: color || 'white', fontSize: 15, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}>
      <span style={{ width: 26, display: 'flex', justifyContent: 'center' }}>{icon}</span>{label}
    </button>
  );
  const svg = (d, fill = 'none') => <svg width="22" height="22" viewBox="0 0 24 24" fill={fill} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;
  // Botón redondo con su nombre debajo (columna derecha y barra de abajo)
  const roundLabeled = (key, icon, label, onPress, { bg = 'rgba(0,0,0,0.38)', border = '1.5px solid rgba(255,255,255,0.55)', size = 44, badge = 0, off = false } = {}) => (
    <button key={key} type="button" onClick={onPress} aria-label={label} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: 0, flexShrink: 0,
             display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, fontSize: 11.5, fontWeight: 600, textShadow: '0 1px 3px rgba(0,0,0,0.7)' }}>
      <span style={{ position: 'relative', width: size, height: size, borderRadius: '50%', background: off ? 'rgba(239,68,68,0.85)' : bg, border,
                     display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>
        {icon}
        {badge > 0 && <span style={{ position: 'absolute', top: -5, right: -5, background: RED, borderRadius: 10, minWidth: 18, height: 18, fontSize: 11, fontWeight: 800,
                                     display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px', textShadow: 'none' }}>{badge}</span>}
      </span>
      {label}
    </button>
  );
  const sideBtn = (key, icon, label, onPress, off) => roundLabeled(key, icon, label, onPress, { border: 'none', off });
  const hostBar = isHost;   // anfitrión: abajo el comentario y Finalizar (2026-12-06)

  return (
    <div style={{ position: 'fixed', inset: 0, background: multi ? '#0B1020' : '#000', zIndex: 50, overflow: 'hidden', color: 'white' }}>

      {/* Escenario: solo quien emite → toda la pantalla · con invitados → cuadrícula 2×2 arriba */}
      {multi ? (
        <div style={{ position: 'absolute', top: `calc(${top} + 56px)`, left: 8, right: isHost || onStage ? 70 : 8, height: '50%', display: 'grid', gap: 6,
                      gridTemplateColumns: '1fr 1fr', gridTemplateRows: stage.length > 2 ? '1fr 1fr' : '1fr' }}>
          {stage.map(p => (
            <StageTile key={p.id} {...p} showName rounded
              onRemove={isHost && p.id !== hostId ? () => removeGuest({ userId: p.id }) : null}
              onAutoplayBlocked={() => setNeedsTap(true)} />
          ))}
        </div>
      ) : stageGrid}

      {/* Degradados para legibilidad */}
      <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 130, background: 'linear-gradient(rgba(0,0,0,0.55), transparent)', pointerEvents: 'none' }} />
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: '48%', background: 'linear-gradient(transparent, rgba(0,0,0,0.75))', pointerEvents: 'none' }} />

      {/* ── Cabecera: quién emite y sus espectadores (con invitados, solo EN VIVO · 👁 · tiempo) ── */}
      <div style={{ position: 'absolute', top, left: 12, right: 12, display: 'flex', alignItems: 'center', gap: 8, zIndex: 5 }}>
        {!multi && !isHost && (
          <div onClick={openHostChannel} style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0, flex: 1, cursor: openHostChannel ? 'pointer' : 'default' }}>
            <ChannelAvatar author={{ name: hostLabel, avatar: hostAvatar }} size={42} ring ringBg="#000" />
            <div style={{ minWidth: 0, textShadow: '0 1px 4px rgba(0,0,0,0.6)' }}>
              <p style={{ margin: 0, fontSize: 16, fontWeight: 700, display: 'flex', alignItems: 'center', gap: 5, minWidth: 0 }}>
                <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{hostLabel}</span>
                {creatorCh?.verified && <Verified size={16} />}
              </p>
              <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85, whiteSpace: 'nowrap' }}>{tr('{n} espectadores', { n: social.compact(viewers) })}</p>
            </div>
          </div>
        )}
        {canFollow && !multi && (
          <button onClick={follow} style={{ background: RED, color: 'white', border: 'none', borderRadius: 999, padding: '6px 12px', fontWeight: 700, fontSize: 12, cursor: 'pointer', flexShrink: 0 }}>{tr('Seguir')}</button>
        )}
        <span style={headPill(RED)}>{tr('EN VIVO')}</span>
        {(multi || isHost) && <span style={{ ...headPill('rgba(0,0,0,0.45)'), display: 'flex', alignItems: 'center', gap: 5 }}><EyeIcon /> {social.compact(viewers)}</span>}
        <span style={headPill('rgba(0,0,0,0.45)')}>{elapsed}</span>
        {(multi || isHost) && <div style={{ flex: 1 }} />}
        {isHost && (
          <button onClick={() => setMenuOpen(true)} aria-label={tr('Más opciones')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: 2, display: 'flex', flexShrink: 0 }}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="white"><circle cx="12" cy="5" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="12" cy="19" r="2"/></svg>
          </button>
        )}
        <button onClick={close} aria-label={tr('Cerrar')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: 2, display: 'flex', flexShrink: 0 }}>
          {svg('M18 6L6 18M6 6l12 12')}
        </button>
      </div>

      {awayNote}
      {tapForSound}
      {heartsLayer}

      {/* ── Columna derecha (quien emite o está en el escenario; referencia 2026-12-03): todo a mano, nada escondido en ••• ── */}
      {(isHost || onStage) && (
        <div style={{ position: 'absolute', right: 8, top: `calc(${top} + 60px)`, zIndex: 6, display: 'flex', flexDirection: 'column', gap: 12, alignItems: 'center' }}>
          {sideBtn('flip', svg('M20 7h-3l-2-3H9L7 7H4a2 2 0 00-2 2v9a2 2 0 002 2h16a2 2 0 002-2V9a2 2 0 00-2-2zM9 13a3 3 0 015-2.2M15 13a3 3 0 01-5 2.2'), tr('Girar'), flipCam)}
          {sideBtn('mic', svg(micOn ? 'M12 1a3 3 0 00-3 3v8a3 3 0 006 0V4a3 3 0 00-3-3zM19 10v2a7 7 0 01-14 0v-2M12 19v4M8 23h8' : 'M1 1l22 22M9 9v3a3 3 0 005.1 2.1M15 9.3V4a3 3 0 00-5.9-.6M17 17a7 7 0 01-12-5v-2M19 10v2a7 7 0 01-.1 1.2M12 19v4M8 23h8'),
            micOn ? tr('Micrófono') : tr('Sin micro'), toggleMic, !micOn)}
          {sideBtn('cam', svg(camOn ? 'M23 7l-7 5 7 5zM1 5h15v14H1z' : 'M1 1l22 22M16 16v1a2 2 0 01-2 2H3a2 2 0 01-2-2V7a2 2 0 012-2h2m5.7 0H14a2 2 0 012 2v3.3l1 1L23 7v10'),
            camOn ? tr('Cámara') : tr('Sin cámara'), toggleCam, !camOn)}
          {isHost && sideBtn('invite', svg('M15 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M8 11a4 4 0 100-8 4 4 0 000 8zM17 11l3 3-3 3M20 14h-6'), tr('Invitar'), () => setInviteOpen(true))}
          {/* Solicitudes aquí, entre Invitar y Compartir (2026-12-06: la barra de escribir tiene más sitio) */}
          {isHost && roundLabeled('req', svg('M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8'), tr('Solicitudes'),
            () => setShowRequests(true), { border: 'none', badge: requests.length })}
          {sideBtn('share', svg('M15 5l6 6-6 6M21 11H10a7 7 0 00-7 7v1'), tr('Compartir'), share)}
        </div>
      )}

      {/* ── Comentarios: foto y burbuja con el nombre en color ── */}
      <div style={{
        position: 'absolute', left: 10, right: 70, bottom: `calc(env(safe-area-inset-bottom, 0px) + ${(emojiOpen ? 52 : 0) + (hostBar ? 92 : 76)}px)`,
        maxHeight: multi ? '26vh' : '36vh', overflowY: 'auto', zIndex: 5, scrollbarWidth: 'none',
        WebkitMaskImage: 'linear-gradient(transparent, black 16%)', maskImage: 'linear-gradient(transparent, black 16%)',
      }}>
        {chat.map(m => (m.joined ? (
          <div key={m.id} style={{ margin: '0 0 8px' }}>
            <span style={{ display: 'inline-flex', alignItems: 'center', gap: 6, background: 'rgba(0,0,0,0.38)', borderRadius: 14, padding: '4px 11px', fontSize: 13, opacity: 0.95 }}>
              <span style={{ fontWeight: 600, color: nameColor(m.name) }}>{m.name}</span>{tr('se ha unido')} 👋
            </span>
          </div>
        ) : (
          <div key={m.id} style={{ display: 'flex', alignItems: 'center', gap: 8, margin: '0 0 8px' }}>
            <span style={{ width: 34, height: 34, borderRadius: '50%', flexShrink: 0, background: gradientFor(m.name), display: 'flex', alignItems: 'center', justifyContent: 'center',
                           fontWeight: 800, fontSize: 14, border: '2px solid rgba(255,255,255,0.85)' }}>{(m.name || '?')[0].toUpperCase()}</span>
            <span style={{ minWidth: 0, background: 'rgba(0,0,0,0.45)', borderRadius: 18, padding: '6px 12px', fontSize: 14, lineHeight: 1.35, wordBreak: 'break-word' }}>
              <span style={{ fontWeight: 600, color: m.userId === hostId ? '#FF8FB1' : nameColor(m.name), marginRight: 8 }}>{m.userId === user?.id ? tr('Tú') : m.name}</span>
              {m.text}
            </span>
          </div>
        )))}
        <div ref={chatEndRef} />
      </div>

      {/* ── Emojis rápidos ── */}
      {emojiOpen && (
        <div style={{ position: 'absolute', left: 12, right: 12, bottom: `calc(env(safe-area-inset-bottom, 0px) + ${hostBar ? 86 : 72}px)`, zIndex: 8, display: 'flex', gap: 4, overflowX: 'auto',
                      background: 'rgba(0,0,0,0.55)', borderRadius: 16, padding: '6px 8px', scrollbarWidth: 'none' }}>
          {LIVE_EMOJIS.map(e => <button key={e} type="button" onClick={() => setText(t => (t + e).slice(0, 200))} style={{ background: 'none', border: 'none', fontSize: 24, cursor: 'pointer', padding: 2 }}>{e}</button>)}
        </div>
      )}

      {/* ── Barra inferior: escribir un comentario · ••• · me gusta ── */}
      <form onSubmit={sendChat} style={{
        position: 'absolute', left: 12, right: 12, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 14px)',
        display: 'flex', gap: hostBar ? 6 : 10, alignItems: 'center', zIndex: 7,
      }}>
        <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(20,28,48,0.75)', border: '1px solid rgba(255,255,255,0.28)', borderRadius: 26, padding: '0 6px 0 12px' }}>
          <button type="button" onClick={() => setEmojiOpen(v => !v)} aria-label={tr('Emoji')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', padding: 0, display: 'flex' }}>
            {svg('M12 22a10 10 0 100-20 10 10 0 000 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01')}
          </button>
          <input value={text} onChange={e => setText(e.target.value)} maxLength={200} placeholder={tr('Escribe un comentario…')} enterKeyHint="send"
                 style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', color: 'white', padding: '12px 0', fontSize: 15, outline: 'none' }} />
          {text.trim() && (
            <button type="submit" aria-label={tr('Enviar')} style={{ ...iconBtn(36), background: RED }}>
              <svg width="16" height="16" viewBox="0 0 24 24" fill="white"><path d="M2 21l21-9L2 3v7l15 2-15 2z"/></svg>
            </button>
          )}
        </div>
        {/* Anfitrión: solo Finalizar (Invitar y Solicitudes, en la columna derecha; Más, en el ⋮ de arriba) */}
        {hostBar && <>
          {roundLabeled('end', <span style={{ width: 16, height: 16, borderRadius: 3, background: 'white' }} />, tr('Finalizar'), () => setConfirmEnd(true),
            { bg: RED, border: 'none', size: 52 })}
        </>}
        {!hostBar && <button type="button" onClick={() => setMenuOpen(true)} aria-label={tr('Más opciones')} style={{ position: 'relative', width: 44, height: 44, borderRadius: '50%', flexShrink: 0,
                 border: '1.5px solid rgba(255,255,255,0.6)', background: 'rgba(0,0,0,0.35)', color: 'white', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <svg width="20" height="20" viewBox="0 0 24 24" fill="white"><circle cx="5" cy="12" r="2"/><circle cx="12" cy="12" r="2"/><circle cx="19" cy="12" r="2"/></svg>
          {isHost && requests.length > 0 && (
            <span style={{ position: 'absolute', top: -4, right: -4, background: RED, borderRadius: 10, minWidth: 18, height: 18, fontSize: 11, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '0 5px' }}>{requests.length}</span>
          )}
          {!isHost && approved && !onStage && <span style={{ position: 'absolute', top: -2, right: -2, width: 12, height: 12, borderRadius: '50%', background: '#22c55e' }} />}
        </button>}
        {!isHost && (
          <button type="button" onClick={like} aria-label={tr('Me gusta')} style={{ background: 'none', border: 'none', color: 'white', cursor: 'pointer', display: 'flex', padding: 0, flexShrink: 0 }}>
            <svg width="34" height="34" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z"/></svg>
          </button>
        )}
      </form>

      {/* ── ••• Más: unirse/subir/bajar, compartir y salir de pantalla completa (micro, cámara, girar, solicitudes y finalizar ya están fuera) ── */}
      {menuOpen && (
        <div onClick={() => setMenuOpen(false)} style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end' }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', background: '#111827', borderRadius: '22px 22px 0 0', padding: '8px 16px calc(env(safe-area-inset-bottom, 0px) + 16px)', maxHeight: '70vh', overflowY: 'auto' }}>
            {!isHost && !onStage && !approved && menuRow('join', <span style={{ fontSize: 20 }}>🙋</span>, requested ? tr('Solicitud enviada') : tr('Pedir unirse al directo'), requested ? () => {} : requestJoin)}
            {!isHost && approved && !onStage && menuRow('stage', <span style={{ fontSize: 20 }}>🎤</span>, tr('Subir al directo'), goOnStage, '#4ade80')}
            {onStage && menuRow('down', svg('M12 5v14M19 12l-7 7-7-7'), tr('Bajar del directo'), () => leaveStage(false))}
            {menuRow('share', svg('M18 8a3 3 0 100-6 3 3 0 000 6zM6 15a3 3 0 100-6 3 3 0 000 6zM18 22a3 3 0 100-6 3 3 0 000 6zM8.6 13.5l6.8 4M15.4 6.5l-6.8 4'), tr('Compartir'), share)}
            {!isHost && menuRow('list', svg('M8 3v3a2 2 0 01-2 2H3M21 8h-3a2 2 0 01-2-2V3M3 16h3a2 2 0 012 2v3M16 21v-3a2 2 0 012-2h3'), tr('Salir de pantalla completa'), () => setFull(false))}
          </div>
        </div>
      )}

      {/* ── Invitar (anfitrión): a subir a quien ya lo ve, o aviso al móvil a mis contactos ── */}
      {inviteOpen && <InviteSheet liveId={directoId} onClose={() => setInviteOpen(false)} showToast={showToast} />}

      {/* ── Espectador: el anfitrión le invita a subir (o ha aceptado su solicitud) ── */}
      {invitePrompt && approved && !onStage && !isHost && (
        <div style={{ position: 'absolute', left: 16, right: 16, top: '38%', zIndex: 15, background: 'rgba(17,24,39,0.94)', borderRadius: 20, padding: 18,
                      boxShadow: '0 12px 40px rgba(0,0,0,0.5)', textAlign: 'center' }}>
          <p style={{ margin: '0 0 4px', fontSize: 28 }}>🎤</p>
          <p style={{ margin: '0 0 14px', fontSize: 16, fontWeight: 700 }}>{tr('{name} te invita a subir al directo', { name: hostName })}</p>
          <div style={{ display: 'flex', gap: 10 }}>
            <button onClick={() => setInvitePrompt(false)} style={{ ...pill('rgba(255,255,255,0.14)'), flex: 1, padding: '11px 0' }}>{tr('Ahora no')}</button>
            <button onClick={() => { setInvitePrompt(false); goOnStage(); }} style={{ ...pill('#22c55e'), flex: 1, padding: '11px 0' }}>{tr('Subir al directo')}</button>
          </div>
        </div>
      )}

      {/* ── ¿Finalizar? (el botón rojo está a mano: se confirma para no cortar el directo sin querer) ── */}
      {confirmEnd && (
        <div onClick={() => setConfirmEnd(false)} style={{ position: 'absolute', inset: 0, zIndex: 25, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 340, background: '#111827', borderRadius: 20, padding: 20, textAlign: 'center' }}>
            <p style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 700 }}>{tr('¿Finalizar el directo?')}</p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setConfirmEnd(false)} style={{ ...pill('rgba(255,255,255,0.14)'), flex: 1, padding: '11px 0' }}>{tr('Cancelar')}</button>
              <button onClick={() => { setConfirmEnd(false); endLive(); }} style={{ ...pill(RED), flex: 1, padding: '11px 0' }}>{tr('Finalizar')}</button>
            </div>
          </div>
        </div>
      )}

      {/* ── Solicitudes (anfitrión) ── */}
      {showRequests && (
        <div onClick={() => setShowRequests(false)} style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end' }}>
          <div onClick={e => e.stopPropagation()} style={{ width: '100%', background: '#111827', borderRadius: '22px 22px 0 0', padding: '18px 16px calc(env(safe-area-inset-bottom, 0px) + 20px)', maxHeight: '60vh', overflowY: 'auto' }}>
            <p style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 800 }}>{tr('Solicitudes para unirse')}</p>
            {requests.length === 0 && <p style={{ opacity: 0.6, fontSize: 13 }}>{tr('Nadie ha pedido unirse todavía. Los espectadores lo piden desde •••.')}</p>}
            {requests.map(r => (
              <div key={r.userId} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
                <div style={{ width: 38, height: 38, borderRadius: '50%', background: gradientFor(r.name), display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800 }}>{r.name?.[0]?.toUpperCase()}</div>
                <p style={{ flex: 1, margin: 0, fontWeight: 700 }}>{r.name}</p>
                <button onClick={() => reject(r)} style={pill('rgba(255,255,255,0.12)')}>{tr('Rechazar')}</button>
                <button onClick={() => approve(r)} style={pill('#22c55e')}>{tr('Aceptar')}</button>
              </div>
            ))}
            {guests.length > 0 && (
              <>
                <p style={{ margin: '16px 0 8px', fontSize: 13, fontWeight: 800, opacity: 0.8 }}>{tr('En el directo contigo')}</p>
                {guests.map(g => (
                  <div key={g.userId} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 0' }}>
                    <p style={{ flex: 1, margin: 0 }}>{g.name}</p>
                    <button onClick={() => removeGuest(g)} style={pill(RED)}>{tr('Quitar')}</button>
                  </div>
                ))}
              </>
            )}
          </div>
        </div>
      )}

      {toastEl}
      {keyframes}
    </div>
  );
}

const LIVE_EMOJIS = ['❤️', '😍', '🔥', '👏', '😂', '🙌', '😮', '🎉', '💯', '😎', '🥰', '👍'];
// Color del nombre en los comentarios (siempre el mismo para cada nombre)
const NAME_COLORS = ['#FF4F8B', '#4FB3FF', '#C77DFF', '#FFA24F', '#2DD4BF', '#FACC15', '#60A5FA', '#F472B6'];
const nameColor = (name = '') => NAME_COLORS[[...String(name || '?')].reduce((n, ch) => n + ch.charCodeAt(0), 0) % NAME_COLORS.length];
const headPill = (bg) => ({ background: bg, fontSize: 13, fontWeight: 600, padding: '5px 11px', borderRadius: 9, whiteSpace: 'nowrap', flexShrink: 0 });

/** Logo "OldFace · DIRECTO" (cabecera de la lista y de la pantalla completa con invitados) */
export function DirectoBrand({ color = 'white', size = 44 }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 9, minWidth: 0 }}>
      <span style={{ width: size, height: size, borderRadius: '50%', background: 'white', boxShadow: '0 2px 10px rgba(0,0,0,0.18)', display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <img src="/emblema-directos.png" alt="" style={{ width: size * 0.7, height: size * 0.7, objectFit: 'contain' }} />
      </span>
      <span style={{ lineHeight: 1.05, color, textShadow: color === 'white' ? '0 1px 4px rgba(0,0,0,0.5)' : 'none' }}>
        <span style={{ display: 'block', fontSize: 19, fontWeight: 900, letterSpacing: -0.3 }}>OldFace</span>
        <span style={{ display: 'block', fontSize: 11.5, fontWeight: 800, letterSpacing: 1.2 }}>{tr('DIRECTO')}</span>
      </span>
    </div>
  );
}

const GRADS = ['#F0174B,#FF7A59', '#7C3AED,#EC4899', '#0EA5E9,#6366F1', '#10B981,#0EA5E9', '#F59E0B,#EF4444'];
export const gradientFor = (name = '') => `linear-gradient(135deg, ${GRADS[[...String(name || '?')].reduce((n, ch) => n + ch.charCodeAt(0), 0) % GRADS.length]})`;

function FullIcon({ exit = false }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d={exit ? 'M8 3v3a2 2 0 01-2 2H3M21 8h-3a2 2 0 01-2-2V3M3 16h3a2 2 0 012 2v3M16 21v-3a2 2 0 012-2h3' : 'M3 8V5a2 2 0 012-2h3M16 3h3a2 2 0 012 2v3M21 16v3a2 2 0 01-2 2h-3M8 21H5a2 2 0 01-2-2v-3'} />
    </svg>
  );
}

// ── Componentes ───────────────────────────────────────────────────────────────
function StageTile({ stream, name, local, mirror, videoOff, showName, rounded, onRemove, onAutoplayBlocked }) {
  const ref = useRef(null);
  useEffect(() => {
    const v = ref.current;
    if (!v || !stream || v.srcObject === stream) return;
    v.srcObject = stream;
    v.play().catch(() => {
      // Autoplay con sonido bloqueado (navegador): reproducir silenciado y pedir un toque
      if (!local) { v.muted = true; v.play().catch(() => {}); onAutoplayBlocked?.(); }
    });
  }, [stream]); // eslint-disable-line
  return (
    <div style={{ position: 'relative', background: '#111827', overflow: 'hidden', minHeight: 0, borderRadius: rounded ? 14 : 0 }}>
      {stream && (
        <video ref={ref} data-live data-local={local ? '1' : undefined} autoPlay playsInline muted={!!local}
          style={{ width: '100%', height: '100%', objectFit: 'cover', transform: local && mirror ? 'scaleX(-1)' : 'none', visibility: videoOff ? 'hidden' : 'visible' }} />
      )}
      {(!stream || videoOff) && (
        <div style={{ position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
          <div style={{ width: 96, height: 96, borderRadius: '50%', background: 'rgba(255,255,255,0.12)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40, fontWeight: 900 }}>
            {name?.[0]?.toUpperCase() || '?'}
          </div>
          {!stream && <p style={{ margin: 0, fontSize: 12, opacity: 0.7 }}>{tr('Conectando…')}</p>}
        </div>
      )}
      {showName && (
        <span style={{ position: 'absolute', left: 10, bottom: 8, fontSize: 14.5, fontWeight: 600, textShadow: '0 1px 4px rgba(0,0,0,0.85)',
                       display: 'flex', alignItems: 'center', gap: 5 }}>
          {name}
        </span>
      )}
      {onRemove && (
        <button onClick={onRemove} style={{ position: 'absolute', right: 10, top: 10, ...pill('rgba(239,68,68,0.85)') }}>{tr('Quitar')}</button>
      )}
    </div>
  );
}

function FullMessage({ status, errMsg, isHost, directo, onRetry, onBack, onPay }) {
  const texts = {
    locked:     { title: tr('Directo de pago'), sub: directo ? tr('Para verlo: {p0} (o un código del emisor)', { p0: formatMoney(directo.price) }) : '' },
    loading:    { title: isHost ? tr('Iniciando tu directo…') : tr('Entrando al directo…'), sub: '' },
    notStarted: { title: tr('El directo aún no ha empezado'), sub: directo?.scheduledAt ? tr('Programado: {p0}', { p0: new Date(directo.scheduledAt).toLocaleString(LOCALE, { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }) }) : tr('Vuelve en un rato') },
    ended:      { title: tr('El directo ha terminado'), sub: tr('Gracias por acompañar') },
    error:      { title: tr('No se pudo conectar al directo'), sub: errMsg },
  }[status] || { title: '', sub: '' };
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 50, background: 'linear-gradient(to bottom, #1e1035, #293241)', color: 'white', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 16, padding: 32, textAlign: 'center' }}>
      <div style={{ position: 'relative', width: 80, height: 80 }}>
        {status === 'loading' && <div style={{ position: 'absolute', inset: 0, borderRadius: '50%', background: 'rgba(239,68,68,0.3)', animation: 'liveRipple 1.5s ease-in-out infinite' }} />}
        <div style={{ position: 'relative', width: 80, height: 80, borderRadius: '50%', background: 'white', opacity: status === 'error' ? 0.6 : 1, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          <img src="/emblema-directos.png" alt="" style={{ width: 56, height: 56, objectFit: 'contain' }} />
        </div>
      </div>
      <p style={{ fontSize: 19, fontWeight: 900, margin: 0 }}>{texts.title}</p>
      {texts.sub && <p style={{ fontSize: 13, opacity: 0.65, margin: 0 }}>{texts.sub}</p>}
      {status === 'error' && <button onClick={onRetry} style={{ ...pill(RED), padding: '12px 26px', fontSize: 14 }}>{tr('Reintentar')}</button>}
      {status === 'locked' && <button onClick={onPay} style={{ ...pill(RED), padding: '12px 26px', fontSize: 14 }}>🔒 {tr('Ver por {p0}', { p0: formatMoney(directo?.price) })}</button>}
      <button onClick={onBack} style={{ ...pill('rgba(255,255,255,0.12)'), padding: '10px 24px', fontSize: 13 }}>{tr('Volver')}</button>
      <style>{'@keyframes liveRipple { 0%,100% { transform:scale(1); opacity:0.5 } 50% { transform:scale(1.6); opacity:0 } }'}</style>
    </div>
  );
}

function EyeIcon() {
  return <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>;
}

function iconBtn(size) {
  return { width: size, height: size, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.4)', color: 'white', fontSize: 16, fontWeight: 800, display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer', flexShrink: 0 };
}

function pill(bg) {
  return { background: bg, color: 'white', border: 'none', borderRadius: 18, padding: '7px 14px', fontSize: 12, fontWeight: 800, cursor: 'pointer' };
}

/**
 * Hoja Invitar del anfitrión (2026-12-03):
 *   · Viendo ahora: quien ya está viendo el directo → "Invitar a subir" (le sale un aviso para subir al escenario).
 *   · Mis contactos: los que pueden ver este directo → aviso al móvil "X te invita a su directo".
 * Los permisos los comprueba el servidor (solo el anfitrión, solo su público).
 */
function InviteSheet({ liveId, onClose, showToast }) {
  useBackClose(true, onClose);
  const [tab, setTab] = useState('viewers');
  const [viewersList, setViewersList] = useState(null);
  const [contacts, setContacts] = useState(null);
  const [picked, setPicked] = useState(() => new Set());
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    rtcRequest('live:viewersList', { liveId }).then(r => setViewersList(r.viewers || [])).catch(() => setViewersList([]));
    invitableContacts(liveId).then(setContacts).catch(e => { setContacts([]); showToast(e.message); });
  }, [liveId]); // eslint-disable-line
  const inviteViewer = async (v) => {
    try {
      await rtcRequest('live:approveGuest', { liveId, guestId: v.userId });
      setViewersList(l => l.map(x => (x.userId === v.userId ? { ...x, invited: true } : x)));
      showToast(tr('Invitación enviada a {name}', { name: v.name }));
    } catch (e) { showToast(e.message); }
  };
  const sendContacts = async () => {
    if (!picked.size || busy) return;
    setBusy(true);
    try {
      const r = await inviteContacts(liveId, [...picked]);
      setContacts(l => l.map(x => (picked.has(x.userId) ? { ...x, invited: true } : x)));
      setPicked(new Set());
      showToast(r.sent ? tr('Invitación enviada a {n} contactos', { n: r.sent }) : tr('Ya los habías invitado hace poco'));
    } catch (e) { showToast(e.message); }
    finally { setBusy(false); }
  };
  const toggle = (id) => setPicked(s => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const initial = (name) => (
    <div style={{ width: 38, height: 38, borderRadius: '50%', background: gradientFor(name), display: 'flex', alignItems: 'center', justifyContent: 'center', fontWeight: 800, flexShrink: 0 }}>
      {(name || '?')[0].toUpperCase()}
    </div>
  );
  const rowStyle = { display: 'flex', alignItems: 'center', gap: 10, padding: '10px 0', borderBottom: '1px solid rgba(255,255,255,0.08)' };
  return (
    <div onClick={onClose} style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'flex-end' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', background: '#111827', borderRadius: '22px 22px 0 0', padding: '18px 16px calc(env(safe-area-inset-bottom, 0px) + 16px)',
                                                   maxHeight: '70vh', display: 'flex', flexDirection: 'column' }}>
        <p style={{ margin: '0 0 12px', fontSize: 16, fontWeight: 800 }}>{tr('Invitar')}</p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          {[['viewers', tr('Viendo ahora')], ['contacts', tr('Mis contactos')]].map(([id, text]) => (
            <button key={id} onClick={() => setTab(id)} style={{ ...pill(tab === id ? RED : 'rgba(255,255,255,0.1)'), flex: 1, padding: '9px 0', fontSize: 13 }}>{text}</button>
          ))}
        </div>
        <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          {tab === 'viewers' && <>
            {viewersList === null && <p style={{ opacity: 0.6, fontSize: 13 }}>{tr('Cargando…')}</p>}
            {viewersList?.length === 0 && <p style={{ opacity: 0.6, fontSize: 13 }}>{tr('Ahora mismo no hay nadie más viendo tu directo')}</p>}
            {viewersList?.map(v => (
              <div key={v.userId} style={rowStyle}>
                {initial(v.name)}
                <p style={{ flex: 1, minWidth: 0, margin: 0, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{v.name}</p>
                {v.invited ? <span style={{ fontSize: 12, opacity: 0.7 }}>{tr('Invitado')}</span>
                  : <button onClick={() => inviteViewer(v)} style={pill('#22c55e')}>{tr('Invitar a subir')}</button>}
              </div>
            ))}
          </>}
          {tab === 'contacts' && <>
            {contacts === null && <p style={{ opacity: 0.6, fontSize: 13 }}>{tr('Cargando…')}</p>}
            {contacts?.length === 0 && <p style={{ opacity: 0.6, fontSize: 13 }}>{tr('No tienes contactos que puedan ver este directo')}</p>}
            {contacts?.map(ct => (
              <div key={ct.userId} onClick={() => !ct.invited && toggle(ct.userId)} style={{ ...rowStyle, cursor: ct.invited ? 'default' : 'pointer' }}>
                {ct.avatar ? <img src={ct.avatar} alt="" style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover', flexShrink: 0 }} /> : initial(ct.name)}
                <p style={{ flex: 1, minWidth: 0, margin: 0, fontWeight: 700, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ct.name}</p>
                {ct.invited ? <span style={{ fontSize: 12, opacity: 0.7 }}>{tr('Invitado')}</span>
                  : <span style={{ width: 22, height: 22, borderRadius: 6, border: '2px solid rgba(255,255,255,0.6)', background: picked.has(ct.userId) ? RED : 'transparent',
                                   display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14 }}>{picked.has(ct.userId) ? '✓' : ''}</span>}
              </div>
            ))}
          </>}
        </div>
        {tab === 'contacts' && contacts?.length > 0 && (
          <button onClick={sendContacts} disabled={!picked.size || busy} style={{ marginTop: 12, padding: 13, borderRadius: 14, border: 'none', background: RED, color: 'white', fontWeight: 800,
                   fontSize: 15, cursor: picked.size ? 'pointer' : 'default', opacity: picked.size && !busy ? 1 : 0.5 }}>
            {picked.size ? tr('Enviar invitación ({n})', { n: picked.size }) : tr('Elige a quién invitar')}
          </button>
        )}
      </div>
    </div>
  );
}
