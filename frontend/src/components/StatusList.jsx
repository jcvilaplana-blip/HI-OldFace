/**
 * StatusList — Estados (24 h) en formato vertical.
 *
 *   <StatusList compact onSeeAll={…} />  → pestaña Chats: "Mi estado" + los 3 más recientes y "Ver todos"
 *   <StatusList />                       → pestaña Estados: Mi estado, Recientes y Vistos
 *
 *  · Hasta 20 estados activos por persona: 15 fotos y 5 vídeos como máximo (lo comprueba también el backend).
 *  · Privacidad de cada estado: mis contactos · mis contactos excepto… · solo compartir con…
 *    (se puede guardar como la habitual). El backend solo entrega cada estado a quien puede verlo.
 *  · Fotos y vídeos se suben como archivo (/chat/upload), no en base64.
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useChatStore } from '../store/chatStore';
import Avatar from './Avatar.jsx';
import { cardStyle } from './NeonAvatar.jsx';
import { matches } from './SearchBox.jsx';
import { useCandidates, PeoplePicker, Sheet, PrimaryBtn } from './GroupSheets.jsx';
import { tr, LOCALE } from '../i18n';
import MediaEditor from './MediaEditor.jsx';
import { editVideo, editedFile, replaceStoryMedia } from '../utils/mediaEdit';
import { scaleImage } from '../utils/social';
import { useBackClose } from '../utils/backHandler';
import { onRtc } from '../utils/rtcClient';

const BACKEND = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
const BRAND = '#3D5A80';
const COLORS = ['#3D5A80', '#e11d48', '#059669', '#d97706', '#7c3aed', '#0284c7', '#db2777'];
const DEFAULT_LIMITS = { total: 20, video: 5, image: 15 };
const MAX_VIDEO_MB = 60;
const IMAGE_SECS = 5;

const mediaSrc = (c) => (String(c || '').startsWith('/files/') ? `${BACKEND}${c}` : c);

function timeAgo(ts) {
  const m = Math.floor((Date.now() - ts) / 60000);
  if (m < 1) return tr('ahora mismo');
  if (m < 60) return tr('hace {m} min', { m });
  const d = new Date(ts);
  const hm = d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
  return new Date().toDateString() === d.toDateString() ? tr('hoy, {time}', { time: hm }) : tr('ayer, {time}', { time: hm });
}

function privacyLabel(p, short = false) {
  if (!p || p.mode === 'contacts' || p.mode === 'all') return tr('Mis contactos');
  if (p.mode === 'none') return tr('Nadie');
  const n = p.userIds?.length || 0;
  if (p.mode === 'except') return short ? tr('Contactos excepto {n}', { n }) : tr('Mis contactos excepto {n} persona{p1}', { n, p1: n === 1 ? '' : 's' });
  return short ? `Solo ${n}` : tr('Solo {n} persona{p1}', { n, p1: n === 1 ? '' : 's' });
}

/** Foto → JPEG de hasta 1280 px (Blob); se descodifica fuera del hilo principal si se puede (más rápido, 2026-12-03) */
const compressImage = (file, max = 1280) => scaleImage(file, max, 0.82);

async function uploadFile(blob, userId) {
  const res = await fetch(`${BACKEND}/chat/upload?userId=${encodeURIComponent(userId)}`, {
    method: 'POST', headers: { 'Content-Type': (blob.type || 'application/octet-stream').split(';')[0] }, body: blob,
  });
  const d = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(d.error || tr('No se pudo subir el archivo'));
  return d.url.startsWith('http') ? d.url : `${BACKEND}${d.url}`;
}

// ══ Carga rápida ═════════════════════════════════════════════════════════════
// La última lista se guarda en memoria y se pide al abrir la app (prefetchStories desde la pantalla principal):
// al entrar en Estados se ve al instante y después se actualiza. Las fotos se precargan para que salgan sin espera.
const storyCache = new Map();   // userId → { stories, authors, limits }
const warmed = new Set();       // fotos ya precargadas
const warmVideos = [];          // los últimos vídeos que se están precargando (como mucho 2)

function warmImage(src) {
  if (!src || warmed.has(src) || warmed.size > 200) return;
  warmed.add(src);
  const img = new Image();
  img.decoding = 'async';
  img.src = src;
}

/** Precarga un estado: la miniatura (si la hay), la foto o el principio del vídeo */
function preloadStory(story, withVideo = false) {
  if (story?.thumb) warmImage(mediaSrc(story.thumb));
  if (story?.mediaType === 'image') { warmImage(mediaSrc(story.content)); return; }
  if (story?.mediaType !== 'video' || !withVideo) return;
  const src = mediaSrc(story.content);
  if (!src || warmVideos.some(v => v.dataset.src === src)) return;
  const v = document.createElement('video');
  v.preload = 'auto'; v.muted = true; v.playsInline = true;
  v.dataset.src = src; v.src = src; v.load();
  warmVideos.push(v);
  if (warmVideos.length > 2) { const old = warmVideos.shift(); old.removeAttribute('src'); old.load(); }
}

/** Pide los estados y los deja en memoria (devuelve los datos, o null si falla) */
export function prefetchStories(userId) {
  if (!userId) return Promise.resolve(null);
  return fetch(`${BACKEND}/stories?userId=${encodeURIComponent(userId)}`)
    .then(r => (r.ok ? r.json() : null))
    .then(d => {
      if (!d) return null;
      const data = { stories: d.stories || [], authors: d.authors || {}, limits: d.limits || DEFAULT_LIMITS };
      storyCache.set(userId, data);
      // Miniaturas de todos (pequeñas) y la foto entera solo de los primeros: 40 fotos a la vez atascaban la conexión
      // y lo primero que se abre tardaba más (2026-12-07)
      data.stories.slice(0, 40).forEach((s, i) => (i < 6 ? preloadStory(s) : s.thumb && warmImage(mediaSrc(s.thumb))));
      return data;
    })
    .catch(() => null);
}

// ══ Lista ════════════════════════════════════════════════════════════════════
/** createSignal: cada vez que cambia (> 0) se abre el creador de estados (Publicar → Historia en Social) */
export default function StatusList({ user, T, isDark, compact = false, onSeeAll, query = '', row = false, accent = BRAND, createSignal = 0, onCreateHandled }) {
  const cached = storyCache.get(user?.id);
  const [stories, setStories]   = useState(cached?.stories || []);
  const [authors, setAuthors]   = useState(cached?.authors || {});
  const [limits, setLimits]     = useState(cached?.limits || DEFAULT_LIMITS);
  const [creating, setCreating] = useState(false);
  // onCreateHandled pone la señal a 0: así no se vuelve a abrir solo al volver a montar la lista (p. ej. Explorar → Para ti)
  useEffect(() => { if (createSignal > 0) { setCreating(true); onCreateHandled?.(); } }, [createSignal]); // eslint-disable-line
  const [viewer, setViewer]     = useState(null);   // { queue: [userId], ui, idx }

  const fetchStories = useCallback(() => {
    prefetchStories(user?.id).then(d => {
      if (!d) return;
      setStories(d.stories); setAuthors(d.authors); setLimits(d.limits);
    });
  }, [user?.id]);

  useEffect(() => {
    fetchStories();
    const iv = setInterval(fetchStories, 30_000);
    // Al momento (2026-12-07): el servidor avisa de estados nuevos, preparados o borrados; y al volver a la app
    let t = null;
    const soon = () => { clearTimeout(t); t = setTimeout(fetchStories, 400); };
    const off = onRtc('stories:changed', soon);
    const onVis = () => { if (!document.hidden) soon(); };
    document.addEventListener('visibilitychange', onVis);
    return () => { clearInterval(iv); clearTimeout(t); off?.(); document.removeEventListener('visibilitychange', onVis); };
  }, [fetchStories]);

  // Mis estados y los de los demás, agrupados por persona (del más antiguo al más nuevo, como se ven)
  const mine = useMemo(() => stories.filter(s => s.userId === user?.id).sort((a, b) => a.createdAt - b.createdAt), [stories, user?.id]);
  const people = useMemo(() => {
    const map = new Map();
    for (const s of stories) {
      if (s.userId === user?.id) continue;
      if (!map.has(s.userId)) map.set(s.userId, []);
      map.get(s.userId).push(s);
    }
    return [...map.entries()].map(([userId, list]) => {
      list.sort((a, b) => a.createdAt - b.createdAt);
      return {
        userId, stories: list, latest: list[list.length - 1],
        name: authors[userId]?.name || list[0].userName || userId, avatar: authors[userId]?.avatar || null,
        allSeen: list.every(s => s.seen),
      };
    }).sort((a, b) => b.latest.createdAt - a.latest.createdAt);
  }, [stories, authors, user?.id]);
  // Buscador de la cabecera (pestaña Estados): por nombre de la persona
  const found  = people.filter(p => matches(query, p.name));
  const recent = found.filter(p => !p.allSeen);
  const seen   = found.filter(p => p.allSeen);

  const storiesOf = useCallback((uid) => (uid === user?.id ? mine : people.find(p => p.userId === uid)?.stories || []), [mine, people, user?.id]);

  const open = (uid, list) => {
    const queue = list.map(p => p.userId);
    const ui = Math.max(0, queue.indexOf(uid));
    const own = storiesOf(uid);
    const firstUnseen = uid === user?.id ? 0 : Math.max(0, own.findIndex(s => !s.seen));
    setViewer({ queue: queue.length ? queue : [uid], ui, idx: firstUnseen });
  };

  const counts = {
    total: mine.length,
    image: mine.filter(s => s.mediaType === 'image').length,
    video: mine.filter(s => s.mediaType === 'video').length,
  };
  const full = counts.total >= limits.total;

  const shownRecent = compact ? [...recent, ...seen].slice(0, 3) : recent;
  const hidden = compact ? people.length - shownRecent.length : 0;

  const modals = (
    <>
      {creating && (
        <StatusCreator user={user} T={T} isDark={isDark} counts={counts} limits={limits}
          onClose={() => setCreating(false)}
          onPublished={() => { setCreating(false); fetchStories(); }} />
      )}

      {viewer && (
        <StatusViewer user={user} viewer={viewer} setViewer={setViewer} storiesOf={storiesOf}
          authors={authors} onChanged={fetchStories} onClose={() => { setViewer(null); fetchStories(); }} />
      )}
    </>
  );

  // En fila (Social): "Tu historia" y un círculo por persona, los no vistos primero
  if (row) {
    const ordered = [...recent, ...seen];
    const bubble = (key, label, ringColor, onClick, avatar, plus) => (
      <button key={key} onClick={onClick} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', width: 68, flexShrink: 0,
               display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 5 }}>
        <span style={{ position: 'relative', width: 62, height: 62, borderRadius: '50%', padding: 3, boxSizing: 'border-box',
                       background: ringColor ? (ringColor === accent ? `linear-gradient(135deg, ${accent}, #FF7A59, #A855F7)` : ringColor) : 'transparent',
                       border: plus ? `2px solid ${accent}` : 'none' }}>
          <span style={{ display: 'flex', width: '100%', height: '100%', borderRadius: '50%', padding: ringColor ? 2 : 0, boxSizing: 'border-box',
                         background: isDark ? '#111C31' : '#fff', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {plus ? <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke={accent} strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg> : avatar}
          </span>
        </span>
        <span style={{ fontSize: 11.5, color: T.textPrimary, maxWidth: 66, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{label}</span>
      </button>
    );
    return (
      <>
        <div style={{ display: 'flex', gap: 6, overflowX: 'auto', padding: '0 10px', scrollbarWidth: 'none' }}>
          {/* "Tu historia" (2026-12-06): sin historias → "+" para crear; con historias → ese mismo círculo las muestra y
              lleva debajo una cámara para añadir más (ya no hay un círculo "Tú" aparte) */}
          {mine.length > 0 ? (
            <div key="me" style={{ position: 'relative', flexShrink: 0 }}>
              {bubble('me', tr('Tu historia'), accent, () => open(user.id, [{ userId: user.id }]),
                <Thumb story={mine[mine.length - 1]} name={user?.name} avatar={user?.avatar || null} />)}
              <button onClick={() => !full && setCreating(true)} aria-label={tr('Añadir a tu historia')}
                style={{ position: 'absolute', right: 0, top: 41, width: 25, height: 25, borderRadius: '50%', padding: 0,
                         background: accent, border: `2px solid ${isDark ? '#111C31' : '#fff'}`, cursor: full ? 'default' : 'pointer', opacity: full ? 0.5 : 1,
                         display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'border-box' }}>
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
                  <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/>
                </svg>
              </button>
            </div>
          ) : bubble('new', tr('Tu historia'), null, () => setCreating(true), null, true)}
          {ordered.map(p => bubble(p.userId, p.name.split(' ')[0], p.allSeen ? (isDark ? 'rgba(255,255,255,0.18)' : '#CBD5E1') : accent,
            () => open(p.userId, ordered), <Thumb story={p.latest} name={p.name} avatar={p.avatar} />))}
        </div>
        {modals}
      </>
    );
  }

  return (
    <>
      <div style={{ paddingBottom: 4 }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '4px 18px 8px' }}>
          <p style={{ flex: 1, margin: 0, fontSize: 12, fontWeight: 800, letterSpacing: '0.6px', color: T.textSecondary }}>{tr('MI ESTADO')}</p>
          {compact && people.length > 0 && (
            <button onClick={onSeeAll} style={{ background: 'none', border: 'none', color: BRAND, fontSize: 12, fontWeight: 800, cursor: 'pointer', padding: 0 }}>{tr('Ver todos ›')}</button>
          )}
        </div>

        {/* Mi estado */}
        <Row T={T} isDark={isDark}
          onClick={() => (mine.length ? open(user.id, [{ userId: user.id }]) : setCreating(true))}
          left={<Ring T={T} count={mine.length} seen={false} empty={!mine.length}>
            <Avatar name={user?.name} src={user?.avatar || null} size="lg" />
          </Ring>}
          title={tr('Mi estado')}
          sub={mine.length
            ? tr('{length} de {total} · {p2}', { length: mine.length, total: limits.total, p2: timeAgo(mine[mine.length - 1].createdAt) })
            : tr('Toca para añadir un estado')}
          right={
            <button onClick={(e) => { e.stopPropagation(); if (!full) setCreating(true); }} disabled={full} aria-label={tr('Nuevo estado')}
              style={{ width: 46, height: 46, borderRadius: '50%', cursor: full ? 'default' : 'pointer', opacity: full ? 0.4 : 1,
                       border: isDark ? '1px solid rgba(127,163,209,0.35)' : 'none',
                       background: isDark ? 'rgba(61,90,128,0.3)' : '#E3EDF2', display: 'flex', alignItems: 'center', justifyContent: 'center',
                       boxShadow: isDark ? '0 0 12px rgba(61,90,128,0.55)' : '0 2px 8px rgba(41,50,65,0.08)' }}>
              <svg width="21" height="21" viewBox="0 0 24 24" fill="none" stroke={isDark ? '#E0FBFC' : BRAND} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/>
              </svg>
            </button>
          } />

        {!compact && recent.length > 0 && <SectionTitle T={T}>{tr('ESTADOS RECIENTES')}</SectionTitle>}
        {shownRecent.map(p => (
          <Row key={p.userId} T={T} isDark={isDark} onClick={() => open(p.userId, shownRecent)}
            left={<Ring T={T} count={p.stories.length} seen={p.allSeen}><Thumb story={p.latest} name={p.name} avatar={p.avatar} /></Ring>}
            title={p.name} sub={timeAgo(p.latest.createdAt)} />
        ))}

        {!compact && seen.length > 0 && <SectionTitle T={T}>{tr('ESTADOS VISTOS')}</SectionTitle>}
        {!compact && seen.map(p => (
          <Row key={p.userId} T={T} isDark={isDark} onClick={() => open(p.userId, seen)}
            left={<Ring T={T} count={p.stories.length} seen><Thumb story={p.latest} name={p.name} avatar={p.avatar} /></Ring>}
            title={p.name} sub={timeAgo(p.latest.createdAt)} />
        ))}

        {compact && hidden > 0 && (
          <button onClick={onSeeAll}
            style={{ width: '100%', background: 'none', border: 'none', padding: '8px 16px 10px', textAlign: 'left', color: BRAND, fontWeight: 800, fontSize: 13, cursor: 'pointer' }}>{tr('Ver')}{' '}{hidden}{' '}{tr('estado')}{hidden === 1 ? '' : 's'}{' '}{tr('más')}</button>
        )}
        {!compact && people.length > 0 && found.length === 0 && (
          <p style={{ margin: 0, padding: '14px 16px 18px', fontSize: 13, color: T.textMuted }}>{tr('Ningún estado coincide con «{q}»', { q: query.trim() })}</p>
        )}
        {!compact && people.length === 0 && (
          <p style={{ margin: 0, padding: '14px 16px 18px', fontSize: 13, color: T.textMuted, lineHeight: 1.5 }}>{tr('Aquí verás los estados de tus contactos. Duran 24 horas.')}</p>
        )}
      </div>

      {modals}
    </>
  );
}

function SectionTitle({ T, children }) {
  return <p style={{ margin: '14px 18px 8px', fontSize: 12, fontWeight: 800, letterSpacing: '0.6px', color: T.textSecondary }}>{children}</p>;
}

function Row({ T, isDark, left, title, sub, right, onClick }) {
  return (
    <div onClick={onClick} role="button"
      style={{ ...cardStyle(T, isDark), display: 'flex', alignItems: 'center', gap: 14, padding: '10px 14px', margin: '0 12px 8px', cursor: 'pointer' }}>
      {left}
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: 0, fontSize: 16, fontWeight: 600, color: T.textPrimary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{title}</p>
        <p style={{ margin: '3px 0 0', fontSize: 13, color: T.textSecondary, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{sub}</p>
      </div>
      {right}
    </div>
  );
}

/** Aro alrededor de la foto: un trozo por estado (degradado de colores sin ver, gris visto, discontinuo vacío) */
let ringSeq = 0;
function Ring({ T, count, seen, empty, children }) {
  const size = 60, r = 28, c = 2 * Math.PI * r;
  const n = Math.max(1, Math.min(count || 1, 20));
  const gap = n > 1 ? 4 : 0;
  const seg = c / n - gap;
  const [gid] = React.useState(() => `of-st-${++ringSeq}`);
  const lit = !(empty || seen);
  return (
    <div style={{ position: 'relative', width: size, height: size, flexShrink: 0,
                  borderRadius: '50%', boxShadow: lit ? '0 0 12px rgba(236,72,153,0.35)' : 'none' }}>
      <svg width={size} height={size} style={{ position: 'absolute', inset: 0, transform: 'rotate(-90deg)' }}>
        <defs>
          <linearGradient id={gid} x1="0" y1="0" x2="1" y2="1">
            <stop offset="0%" stopColor="#F59E0B" />
            <stop offset="35%" stopColor="#EF4444" />
            <stop offset="65%" stopColor="#EC4899" />
            <stop offset="100%" stopColor="#4F7CC4" />
          </linearGradient>
        </defs>
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={lit ? 3 : 2.5}
          stroke={empty ? BRAND : seen ? T.textMuted : `url(#${gid})`}
          strokeDasharray={empty ? '4 4' : `${seg} ${gap}`} strokeLinecap={n > 1 ? 'round' : 'butt'} />
      </svg>
      <div style={{ position: 'absolute', inset: 5, borderRadius: '50%', overflow: 'hidden', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {children}
      </div>
      {empty && (
        <span style={{ position: 'absolute', right: 0, bottom: 0, width: 20, height: 20, borderRadius: '50%', background: BRAND,
                       border: `2px solid ${T.bgSurface}`, display: 'flex', alignItems: 'center', justifyContent: 'center',
                       color: 'white', fontSize: 14, fontWeight: 900, lineHeight: 1 }}>+</span>
      )}
    </div>
  );
}

/** Miniatura del último estado de una persona */
function Thumb({ story, name, avatar }) {
  const fill = { width: '100%', height: '100%', objectFit: 'cover', display: 'block' };
  // Miniatura pequeña del servidor (los estados antiguos no la tienen: foto entera o fotograma del vídeo)
  if (story?.thumb) return <img src={mediaSrc(story.thumb)} alt="" decoding="async" style={fill} />;
  if (story?.mediaType === 'image') return <img src={mediaSrc(story.content)} alt="" decoding="async" style={fill} />;
  if (story?.mediaType === 'video') return <video src={`${mediaSrc(story.content)}#t=0.5`} muted playsInline preload="metadata" style={fill} />;
  if (story?.mediaType === 'text') {
    return (
      <div style={{ ...fill, background: story.bgColor || BRAND, display: 'flex', alignItems: 'center', justifyContent: 'center',
                    color: 'white', fontSize: 9, fontWeight: 800, textAlign: 'center', padding: 4, boxSizing: 'border-box', overflow: 'hidden', lineHeight: 1.15 }}>
        {String(story.content).slice(0, 28)}
      </div>
    );
  }
  return <Avatar name={name} src={avatar} size="lg" />;
}

// ══ Crear estados ════════════════════════════════════════════════════════════
function StatusCreator({ user, T, isDark, counts, limits, onClose, onPublished }) {
  const [text, setText]         = useState('');
  const [color, setColor]       = useState(COLORS[0]);
  const [queue, setQueue]       = useState([]);   // [{ type, blob, preview }]
  const [privacy, setPrivacy]   = useState({ mode: 'contacts', userIds: [] });
  const [remember, setRemember] = useState(false);
  const [showPrivacy, setShowPrivacy] = useState(false);
  const [busy, setBusy]         = useState('');
  const [error, setError]       = useState('');
  const photoRef = useRef(null);
  const videoRef = useRef(null);
  const camPhotoRef = useRef(null);   // hacer la foto / grabar el vídeo con la cámara
  const camVideoRef = useRef(null);
  const [editIdx, setEditIdx] = useState(null);   // elemento de la lista que se está editando
  const queueRef = useRef(queue);
  queueRef.current = queue;
  // Atrás de Android: cierra la privacidad o el creador y se queda en la pantalla de debajo (p. ej. Publicar)
  useBackClose(true, () => { if (showPrivacy) setShowPrivacy(false); else if (!busy) onClose(); });

  // Privacidad habitual
  useEffect(() => {
    fetch(`${BACKEND}/stories/privacy?userId=${encodeURIComponent(user.id)}`)
      .then(r => (r.ok ? r.json() : null)).then(p => p && setPrivacy(p)).catch(() => {});
  }, [user.id]);

  useEffect(() => () => queueRef.current.forEach(q => URL.revokeObjectURL(q.preview)), []);

  const qImages = queue.filter(q => q.type === 'image').length;
  const qVideos = queue.filter(q => q.type === 'video').length;
  const qTotal  = queue.length + (text.trim() ? 1 : 0);
  const left = {
    total: limits.total - counts.total - qTotal,
    image: limits.image - counts.image - qImages,
    video: limits.video - counts.video - qVideos,
  };
  const canPhoto = left.total > 0 && left.image > 0;
  const canVideo = left.total > 0 && left.video > 0;

  /** Empieza a subir un archivo en segundo plano (la promesa con su URL se guarda en el elemento de la lista) */
  const startUpload = (blob) => { const p = uploadFile(blob, user.id); p.catch(() => {}); return p; };

  const addFiles = async (files, kind) => {
    setError('');
    const room = Math.max(0, Math.min(left.total, kind === 'image' ? left.image : left.video));
    const picked = [...files];
    if (picked.length > room) setError(kind === 'image'
      ? tr('Solo puedes añadir {room} foto{p1} más (máximo {image} fotos y {total} estados)', { room, p1: room === 1 ? '' : 's', image: limits.image, total: limits.total })
      : tr('Solo puedes añadir {room} vídeo{p1} más (máximo {video} vídeos y {total} estados)', { room, p1: room === 1 ? '' : 's', video: limits.video, total: limits.total }));
    // Las fotos se preparan todas a la vez y se van añadiendo en orden (antes, una detrás de otra).
    // Cada una empieza a subirse en cuanto está lista (2026-12-06): al pulsar Publicar ya está subida o casi.
    const chosen = picked.slice(0, room);
    const ready = chosen.map(f => (kind === 'video' ? null : compressImage(f).catch(e => e)));
    for (const [k, f] of chosen.entries()) {
      try {
        if (kind === 'video') {
          if (f.size > MAX_VIDEO_MB * 1024 * 1024) { setError(tr('Un vídeo supera los {MAX_VIDEO_MB} MB y no se ha añadido', { MAX_VIDEO_MB })); continue; }
          setQueue(q => [...q, { type: 'video', blob: f, preview: URL.createObjectURL(f), up: startUpload(f) }]);
        } else {
          const b = await ready[k];
          if (b instanceof Error) throw b;
          setQueue(q => [...q, { type: 'image', blob: b, preview: URL.createObjectURL(b), up: startUpload(b) }]);
        }
      } catch (err) { setError(err.message); }
    }
  };

  const removeItem = (i) => setQueue(q => { URL.revokeObjectURL(q[i].preview); return q.filter((_, k) => k !== i); });

  // Editar antes de publicar: foto → el JPEG editado sustituye al elegido · vídeo → instrucciones para el servidor
  const applyEdit = (result) => {
    const i = editIdx;
    setQueue(q => q.map((item, k) => {
      if (k !== i) return item;
      if (item.type === 'image' && result.blob) { URL.revokeObjectURL(item.preview); return { ...item, blob: result.blob, preview: URL.createObjectURL(result.blob), up: startUpload(result.blob) }; }
      if (item.type === 'video') return { ...item, edits: result.edits };
      return item;
    }));
    setEditIdx(null);
  };

  const post = async (body) => {
    const res = await fetch(`${BACKEND}/stories`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ userId: user.id, userName: user.name, privacy, ...body }),
    });
    const d = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(d.error || tr('No se pudo publicar'));
  };

  const publish = async () => {
    if (privacy.mode === 'only' && !privacy.userIds.length) { setError(tr('Elige con quién compartirlo')); return; }
    setError('');
    try {
      if (remember) {
        await fetch(`${BACKEND}/stories/privacy`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: user.id, ...privacy }),
        }).catch(() => {});
      }
      if (text.trim()) {
        setBusy(tr('Publicando…'));
        await post({ mediaType: 'text', content: text.trim(), bgColor: color });
        setText('');
      }
      const items = [...queue];
      for (let i = 0; i < items.length; i++) {
        setBusy(tr('Subiendo {p0} de {length}…', { p0: i + 1, length: items.length }));
        // Ya se estaba subiendo desde que se eligió; si aquella subida falló, se intenta otra vez
        let url = await (items[i].up || Promise.reject()).catch(() => uploadFile(items[i].blob, user.id));
        if (items[i].type === 'video' && items[i].edits) {
          setBusy(tr('Editando el vídeo {p0} de {length}…', { p0: i + 1, length: items.length }));
          url = await editVideo(url, items[i].edits, { discardSource: true });
        }
        await post({ mediaType: items[i].type, content: url });
        URL.revokeObjectURL(items[i].preview);
        setQueue(q => q.slice(1));   // ya publicado: si algo falla después, no se repite
      }
      onPublished();
    } catch (err) {
      setError(err.message);
      setBusy('');
    }
  };

  const nothing = !text.trim() && queue.length === 0;
  // Aspecto "neón azul" (2026-11-30): tarjetas con borde y brillo azul, en claro y en oscuro
  const ICON = isDark ? '#8CC4FF' : '#2F6FC4';
  const neonCard = isDark
    ? { background: 'rgba(14,40,90,0.55)', border: '1px solid rgba(79,163,255,0.45)', boxShadow: '0 0 10px rgba(79,163,255,0.22)' }
    : { background: '#F2F7FF', border: '1px solid rgba(61,130,220,0.28)', boxShadow: '0 2px 10px rgba(61,110,180,0.10)' };
  const tileBtn = (label, enabled, onClick, icon) => (
    <button onClick={onClick} disabled={!enabled || !!busy}
      style={{ flex: 1, padding: '12px 6px', borderRadius: 14, ...neonCard, cursor: enabled ? 'pointer' : 'default', opacity: enabled ? 1 : 0.4,
               color: T.textPrimary, fontWeight: 800, fontSize: 13,
               display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={ICON} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">{icon}</svg>
      {label}
    </button>
  );

  return (
    <>
      <Sheet T={T} isDark={isDark} glow title={tr('Nuevo estado')} onClose={() => !busy && onClose()}
        subtitle={tr('Fotos {p0}/{image} · Vídeos {p2}/{video} · Total {p4}/{total}', { p0: counts.image + qImages, image: limits.image, p2: counts.video + qVideos, video: limits.video, p4: counts.total + qTotal, total: limits.total })}
        footer={<>
          {error && <p style={{ fontSize: 12, color: '#ef4444', margin: '0 0 8px', fontWeight: 600 }}>{error}</p>}
          <button onClick={publish} disabled={!!busy || nothing}
            style={{ width: '100%', padding: 15, borderRadius: 28, cursor: busy || nothing ? 'default' : 'pointer', color: 'white', fontWeight: 800, fontSize: 15,
                     background: 'linear-gradient(135deg, #1E5FD0, #3B8CFF 55%, #1E5FD0)', border: '1px solid rgba(140,196,255,0.7)',
                     opacity: busy || nothing ? 0.5 : 1, boxShadow: busy || nothing ? 'none' : '0 0 20px rgba(59,140,255,0.55)' }}>
            {busy || tr('Publicar')}
          </button>
          <p style={{ fontSize: 11, color: T.textMuted, textAlign: 'center', margin: '8px 0 0' }}>{tr('Los estados desaparecen a las 24 horas')}</p>
        </>}>
        <div style={{ padding: '14px 18px 4px', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <textarea value={text} onChange={e => setText(e.target.value)} placeholder={tr('Escribe un estado de texto (opcional)…')} maxLength={300} rows={3}
            disabled={!text.trim() && left.total <= 0}
            style={{ width: '100%', boxSizing: 'border-box', padding: 12, borderRadius: 14,
                     border: `1.5px solid ${isDark ? 'rgba(79,163,255,0.5)' : 'rgba(61,130,220,0.3)'}`,
                     boxShadow: isDark ? 'inset 0 0 10px rgba(79,163,255,0.15)' : '0 2px 10px rgba(61,110,180,0.08)',
                     background: text.trim() ? color : T.bgInput, color: text.trim() ? 'white' : T.textPrimary, fontSize: 15, fontWeight: text.trim() ? 700 : 500,
                     resize: 'none', outline: 'none', fontFamily: 'inherit' }} />
          {text.trim() && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
              {COLORS.map(c => (
                <button key={c} onClick={() => setColor(c)} aria-label={tr('Color de fondo')}
                  style={{ width: 28, height: 28, borderRadius: '50%', background: c, cursor: 'pointer',
                           border: color === c ? '3px solid white' : '2px solid transparent', outline: color === c ? `2px solid ${c}` : 'none' }} />
              ))}
            </div>
          )}

          {queue.length > 0 && (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8 }}>
              {queue.map((q, i) => (
                <div key={q.preview} style={{ position: 'relative', aspectRatio: '1', borderRadius: 12, overflow: 'hidden', background: '#000' }}>
                  {q.type === 'video'
                    ? <video src={q.preview} muted playsInline preload="metadata" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    : <img src={q.preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
                  {!busy && (
                    <button onClick={() => removeItem(i)} aria-label={tr('Quitar')}
                      style={{ position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.6)',
                               color: 'white', fontSize: 13, cursor: 'pointer', lineHeight: 1 }}>×</button>
                  )}
                  {q.type === 'video' && (
                    <span style={{ position: 'absolute', left: 4, bottom: 4, background: 'rgba(0,0,0,0.6)', color: 'white', fontSize: 10, fontWeight: 800,
                                   padding: '1px 5px', borderRadius: 5 }}>{q.edits ? tr('✓ Editado') : tr('▶ Vídeo')}</span>
                  )}
                  {!busy && (
                    <button onClick={() => setEditIdx(i)} aria-label={tr('Editar')}
                      style={{ position: 'absolute', top: 4, left: 4, width: 24, height: 24, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.6)',
                               cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z"/></svg>
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}

          <div style={{ display: 'flex', gap: 8 }}>
            {tileBtn(tr('Fotos ({p0})', { p0: Math.max(0, Math.min(left.image, left.total)) }), canPhoto, () => photoRef.current?.click(),
              <><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></>)}
            {tileBtn(tr('Vídeos ({p0})', { p0: Math.max(0, Math.min(left.video, left.total)) }), canVideo, () => videoRef.current?.click(),
              <><path d="M23 7l-7 5 7 5V7z"/><rect x="1" y="5" width="15" height="14" rx="2"/></>)}
          </div>
          {/* O directamente con la cámara (luego se puede editar con el lápiz de cada uno) */}
          <div style={{ display: 'flex', gap: 8 }}>
            {tileBtn(tr('Hacer foto'), canPhoto, () => camPhotoRef.current?.click(),
              <><path d="M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2z"/><circle cx="12" cy="13" r="4"/></>)}
            {tileBtn(tr('Grabar vídeo'), canVideo, () => camVideoRef.current?.click(),
              <><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4" fill={BRAND}/></>)}
          </div>

          {/* Quién puede verlo */}
          <button onClick={() => setShowPrivacy(true)} disabled={!!busy}
            style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 14, ...neonCard,
                     cursor: 'pointer', textAlign: 'left' }}>
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke={ICON} strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0110 0v4"/>
            </svg>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 12, color: T.textSecondary, fontWeight: 600 }}>{tr('Quién puede verlo')}</span>
              <span style={{ display: 'block', fontSize: 14, color: T.textPrimary, fontWeight: 800 }}>{privacyLabel(privacy)}</span>
            </span>
            <svg width="18" height="18" fill="none" stroke={T.textMuted} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>
          </button>
        </div>

        <input ref={photoRef} type="file" accept="image/*" multiple hidden
          onChange={e => { const f = e.target.files; if (f?.length) addFiles(f, 'image'); e.target.value = ''; }} />
        <input ref={videoRef} type="file" accept="video/*" multiple hidden
          onChange={e => { const f = e.target.files; if (f?.length) addFiles(f, 'video'); e.target.value = ''; }} />
        <input ref={camPhotoRef} type="file" accept="image/*" capture="environment" hidden
          onChange={e => { const f = e.target.files; if (f?.length) addFiles(f, 'image'); e.target.value = ''; }} />
        <input ref={camVideoRef} type="file" accept="video/*" capture="environment" hidden
          onChange={e => { const f = e.target.files; if (f?.length) addFiles(f, 'video'); e.target.value = ''; }} />
      </Sheet>

      {editIdx != null && queue[editIdx] && (
        <MediaEditor kind={queue[editIdx].type} src={queue[editIdx].preview}
          onCancel={() => setEditIdx(null)} onDone={applyEdit} />
      )}

      {showPrivacy && (
        <PrivacySheet T={T} isDark={isDark} user={user} initial={privacy} remember={remember}
          onClose={() => setShowPrivacy(false)}
          onDone={(p, rem) => { setPrivacy(p); setRemember(rem); setShowPrivacy(false); }} />
      )}
    </>
  );
}

// ══ Privacidad de un estado ══════════════════════════════════════════════════
function PrivacySheet({ T, isDark, user, initial, remember: initRemember, onClose, onDone }) {
  const { candidates, loading } = useCandidates(user?.id);
  const [mode, setMode]         = useState(initial.mode);
  const [except, setExcept]     = useState(new Set(initial.mode === 'except' ? initial.userIds : []));
  const [only, setOnly]         = useState(new Set(initial.mode === 'only' ? initial.userIds : []));
  const [picking, setPicking]   = useState(null);   // 'except' | 'only'
  const [remember, setRemember] = useState(initRemember);

  const toggle = (setFn) => (id) => setFn(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const result = () => ({ mode, userIds: mode === 'except' ? [...except] : mode === 'only' ? [...only] : [] });

  if (picking) {
    const sel = picking === 'except' ? except : only;
    return (
      <Sheet T={T} isDark={isDark} z={620} onClose={() => setPicking(null)} onBack={() => setPicking(null)}
        title={picking === 'except' ? tr('Ocultar estado a…') : tr('Compartir solo con…')}
        subtitle={sel.size ? `${sel.size} elegida${sel.size === 1 ? '' : 's'}` : tr('Elige personas')}
        footer={<PrimaryBtn onClick={() => setPicking(null)}>{tr('Listo')}</PrimaryBtn>}>
        <PeoplePicker T={T} isDark={isDark} people={candidates} selected={sel} loading={loading}
          onToggle={toggle(picking === 'except' ? setExcept : setOnly)}
          emptyText={tr('No hay contactos en OldFace todavía')} />
      </Sheet>
    );
  }

  const option = (key, title, sub, pickable) => {
    const on = mode === key;
    return (
      <div onClick={() => { setMode(key); if (pickable && !(key === 'except' ? except.size : only.size)) setPicking(key); }} role="radio" aria-checked={on}
        style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', cursor: 'pointer', borderBottom: `1px solid ${T.border}` }}>
        <span style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${on ? BRAND : T.borderStrong}`, flexShrink: 0,
                       display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
          {on && <span style={{ width: 11, height: 11, borderRadius: '50%', background: BRAND }} />}
        </span>
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontSize: 15, fontWeight: 800, color: T.textPrimary }}>{title}</span>
          <span style={{ display: 'block', fontSize: 12, color: T.textSecondary }}>{sub}</span>
        </span>
        {pickable && (
          <button onClick={(e) => { e.stopPropagation(); setMode(key); setPicking(key); }}
            style={{ background: 'none', border: 'none', color: BRAND, fontWeight: 800, fontSize: 13, cursor: 'pointer' }}>{tr('Elegir')}</button>
        )}
      </div>
    );
  };

  const invalid = mode === 'only' && only.size === 0;
  return (
    <Sheet T={T} isDark={isDark} z={600} title={tr('Quién puede ver este estado')} onClose={onClose}
      footer={<>
        <label style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '0 0 12px', fontSize: 13, color: T.textPrimary, fontWeight: 600, cursor: 'pointer' }}>
          <input type="checkbox" checked={remember} onChange={e => setRemember(e.target.checked)} style={{ width: 18, height: 18, accentColor: BRAND }} />{tr('Usar siempre esta opción (privacidad habitual)')}</label>
        <PrimaryBtn disabled={invalid} onClick={() => onDone(result(), remember)}>{invalid ? tr('Elige al menos una persona') : tr('Aceptar')}</PrimaryBtn>
      </>}>
      {option('contacts', tr('Mis contactos'), tr('Tus contactos de la agenda y con quien has escrito por chat'))}
      {option('except', tr('Mis contactos excepto…'), except.size ? tr('Oculto a {size} persona{p1}', { size: except.size, p1: except.size === 1 ? '' : 's' }) : tr('Elige a quién ocultarlo'), true)}
      {option('only', tr('Solo compartir con…'), only.size ? `${only.size} persona${only.size === 1 ? '' : 's'}` : tr('Elige con quién compartirlo'), true)}
      {option('none', tr('Nadie'), tr('Solo lo verás tú'))}
      <p style={{ margin: 0, padding: '12px 18px', fontSize: 12, color: T.textMuted, lineHeight: 1.5 }}>{tr('Solo quien elijas verá el estado. Cambiar esta opción no afecta a los estados ya publicados.')}</p>
    </Sheet>
  );
}

// ══ Visor a pantalla completa ════════════════════════════════════════════════
function StatusViewer({ user, viewer, setViewer, storiesOf, authors, onChanged, onClose }) {
  const navigate = useNavigate();
  const { persistMessage, createOrGetChat } = useChatStore();
  const [replyText, setReplyText] = useState('');
  const [replySent, setReplySent] = useState(false);
  const [paused, setPaused]       = useState(false);
  const [viewersList, setViewersList] = useState(null);   // autor: quién lo vio
  const [confirmDel, setConfirmDel] = useState(false);
  const [editing, setEditing]     = useState(false);   // autor: editar la foto/vídeo ya publicado
  const [editBusy, setEditBusy]   = useState('');
  const timerRef   = useRef(null);
  const markedRef  = useRef(new Set());

  const uid = viewer.queue[viewer.ui];
  const list = storiesOf(uid);
  const story = list[Math.min(viewer.idx, list.length - 1)];
  const isMine = uid === user.id;
  const name = isMine ? tr('Mi estado') : (authors[uid]?.name || story?.userName || '');

  const close = useCallback(() => {
    clearTimeout(timerRef.current);
    onClose();
  }, [onClose]);

  // Atrás de Android: primero cierra lo abierto dentro del visor y después el visor, y se queda en la pantalla de
  // debajo (Para ti, Explorar, Estados…). Antes metía una entrada falsa en el historial y en Social acababa en
  // OldFace (2026-12-06).
  useBackClose(true, () => {
    if (confirmDel) setConfirmDel(false);
    else if (viewersList) setViewersList(null);
    else close();
  });

  const resetPanel = () => { setReplyText(''); setReplySent(false); setViewersList(null); setPaused(false); };
  const isLast = viewer.idx >= list.length - 1 && !viewer.queue.slice(viewer.ui + 1).some(u => storiesOf(u).length);

  const goNext = () => {
    if (isLast) { close(); return; }
    resetPanel();
    setViewer(v => {
      const cur = storiesOf(v.queue[v.ui]);
      if (v.idx < cur.length - 1) return { ...v, idx: v.idx + 1 };
      // Siguiente persona: empieza por su primer estado sin ver
      for (let u = v.ui + 1; u < v.queue.length; u++) {
        const l = storiesOf(v.queue[u]);
        if (l.length) return { ...v, ui: u, idx: Math.max(0, l.findIndex(s => !s.seen)) };
      }
      return v;
    });
  };
  const goPrev = () => {
    resetPanel();
    setViewer(v => {
      if (v.idx > 0) return { ...v, idx: v.idx - 1 };
      for (let u = v.ui - 1; u >= 0; u--) {
        const l = storiesOf(v.queue[u]);
        if (l.length) return { ...v, ui: u, idx: l.length - 1 };
      }
      return v;
    });
  };

  // Sin estados (p. ej. borré el último) → cerrar
  useEffect(() => { if (!story) close(); }, [story, close]);

  // Precargar el siguiente estado (de esta persona o de la siguiente) para que salga sin espera
  useEffect(() => {
    if (viewer.idx < list.length - 1) { preloadStory(list[viewer.idx + 1], true); return; }
    for (let u = viewer.ui + 1; u < viewer.queue.length; u++) {
      const l = storiesOf(viewer.queue[u]);
      if (l.length) { preloadStory(l[Math.max(0, l.findIndex(s => !s.seen))], true); return; }
    }
  }, [story?.id]); // eslint-disable-line

  // Marcar como visto al mostrarlo
  useEffect(() => {
    if (!story || isMine || story.seen || markedRef.current.has(story.id)) return;
    markedRef.current.add(story.id);
    fetch(`${BACKEND}/stories/${story.id}/view`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ viewerId: user.id }),
    }).catch(() => {});
  }, [story?.id]); // eslint-disable-line

  // Avance automático de fotos y textos (los vídeos avanzan al terminar)
  const stopped = paused || !!viewersList || confirmDel || editing;
  useEffect(() => {
    clearTimeout(timerRef.current);
    if (!story || story.mediaType === 'video' || stopped) return;
    timerRef.current = setTimeout(goNext, IMAGE_SECS * 1000);
    return () => clearTimeout(timerRef.current);
  }, [story?.id, stopped, isLast]); // eslint-disable-line

  if (!story) return null;

  const sendReply = async () => {
    const t = replyText.trim();
    if (!t) return;
    const chatId = `chat_${[user.id, uid].sort().join('_')}`;
    const replyTo = {
      senderName: story.userName,
      type: story.mediaType === 'text' ? 'text' : story.mediaType,
      url: story.mediaType === 'text' ? null : mediaSrc(story.content),
      text: story.mediaType === 'text' ? story.content : tr('Estado de {userName}', { userName: story.userName }),
    };
    try {
      await createOrGetChat(user.id, uid, story.userName);
      await persistMessage(chatId, user.id, t, 'text', null, replyTo);
      setReplyText(''); setReplySent(true); setPaused(false);
      setTimeout(() => setReplySent(false), 2500);
    } catch { /* silencioso */ }
  };

  const showViewers = async () => {
    setViewersList([]);
    try {
      const r = await fetch(`${BACKEND}/stories/${story.id}/viewers?userId=${encodeURIComponent(user.id)}`);
      const d = await r.json();
      setViewersList(d.viewers || []);
    } catch { setViewersList([]); }
  };

  const del = async () => {
    await fetch(`${BACKEND}/stories/${story.id}`, {
      method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId: user.id }),
    }).catch(() => {});
    setConfirmDel(false);
    if (viewer.idx > 0 && viewer.idx >= list.length - 1) setViewer(v => ({ ...v, idx: v.idx - 1 }));
    onChanged();
  };

  // Estado ya publicado: el archivo editado sustituye al anterior (los que ya lo vieron siguen contando)
  const saveEdit = async (result) => {
    setEditBusy(story.mediaType === 'video' ? tr('Editando el vídeo…') : tr('Guardando…'));
    try {
      const url = await editedFile(story.mediaType, result, mediaSrc(story.content));
      if (url) { await replaceStoryMedia(story.id, url); onChanged(); }
      setEditing(false);
    } catch (e) { alert(e.message || tr('No se pudo guardar')); }
    setEditBusy('');
  };

  const isMedia = story.mediaType === 'image' || story.mediaType === 'video';
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 700, background: isMedia ? '#000' : (story.bgColor || BRAND), display: 'flex', flexDirection: 'column' }}>
      {/* Barras de progreso */}
      <div style={{ position: 'absolute', top: 'calc(var(--sat, 0px) + 8px)', left: 0, right: 0, display: 'flex', gap: 3, padding: '0 10px', zIndex: 10 }}>
        {list.map((s, i) => {
          const current = i === viewer.idx;
          const animate = current && story.mediaType !== 'video' && !stopped;
          return (
            <div key={s.id} style={{ flex: 1, height: 3, borderRadius: 2, background: 'rgba(255,255,255,0.35)', overflow: 'hidden' }}>
              <div key={`${story.id}-${stopped}`}
                style={{ height: '100%', background: 'white',
                         width: i < viewer.idx || (current && !animate) ? '100%' : current ? undefined : '0%',
                         opacity: current && !animate ? 0.7 : 1,
                         animation: animate ? `stProg ${IMAGE_SECS}s linear forwards` : 'none' }} />
            </div>
          );
        })}
      </div>

      {/* Cabecera */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '0 12px 10px', paddingTop: 'calc(var(--sat, 0px) + 22px)', zIndex: 5,
                    background: 'linear-gradient(to bottom, rgba(0,0,0,0.5), transparent)' }}>
        <button onClick={close} aria-label={tr('Cerrar')} style={{ background: 'none', border: 'none', cursor: 'pointer', padding: 4 }}>
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round"><path d="M15 19l-7-7 7-7"/></svg>
        </button>
        <Avatar name={isMine ? user.name : name} src={isMine ? user.avatar || null : authors[uid]?.avatar || null} size="sm" />
        <div style={{ flex: 1, minWidth: 0 }}>
          <p style={{ margin: 0, color: 'white', fontWeight: 800, fontSize: 15, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</p>
          <p style={{ margin: 0, color: 'rgba(255,255,255,0.7)', fontSize: 11 }}>
            {timeAgo(story.createdAt)}{list.length > 1 ? ` · ${viewer.idx + 1}/${list.length}` : ''}
            {isMine ? ` · ${privacyLabel(story.privacy, true)}` : ''}
          </p>
        </div>
        {isMine && isMedia && (
          <button onClick={() => setEditing(true)} aria-label={tr('Editar estado')}
            style={{ background: 'rgba(255,255,255,0.22)', border: 'none', borderRadius: 18, padding: '6px 12px', color: 'white', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>{tr('Editar')}</button>
        )}
        {isMine && (
          <button onClick={() => setConfirmDel(true)} aria-label={tr('Eliminar estado')}
            style={{ background: 'rgba(239,68,68,0.85)', border: 'none', borderRadius: 18, padding: '6px 12px', color: 'white', fontWeight: 800, fontSize: 12, cursor: 'pointer' }}>{tr('Eliminar')}</button>
        )}
      </div>

      {/* Contenido: tocar a la izquierda = anterior, a la derecha = siguiente */}
      <div style={{ flex: 1, minHeight: 0, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        {/* Mientras llega la foto o arranca el vídeo se ve ya su miniatura */}
        {story.mediaType === 'image' && <img key={story.id} src={mediaSrc(story.content)} alt=""
          style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain',
                   ...(story.thumb ? { background: `url("${mediaSrc(story.thumb)}") center / contain no-repeat` } : {}) }} />}
        {story.mediaType === 'video' && (
          <video key={story.id} src={mediaSrc(story.content)} poster={story.thumb ? mediaSrc(story.thumb) : undefined}
            autoPlay playsInline preload="auto" onEnded={goNext}
            style={{ maxWidth: '100%', maxHeight: '100%' }} />
        )}
        {story.mediaType === 'text' && (
          <p style={{ color: 'white', fontSize: 26, fontWeight: 800, textAlign: 'center', lineHeight: 1.35, padding: '0 28px', textShadow: '0 2px 8px rgba(0,0,0,0.25)',
                      wordBreak: 'break-word' }}>
            {story.content}
          </p>
        )}
        <div onClick={goPrev} style={{ position: 'absolute', left: 0, top: 0, bottom: 0, width: '33%' }} />
        <div onClick={goNext} style={{ position: 'absolute', right: 0, top: 0, bottom: 0, width: '67%' }} />
      </div>

      {/* Pie: autor → vistas; otros → responder */}
      {isMine ? (
        <div style={{ padding: '12px 16px', paddingBottom: 'calc(var(--sab, 0px) + 16px)', display: 'flex', justifyContent: 'center', zIndex: 6 }}>
          <button onClick={showViewers}
            style={{ display: 'flex', alignItems: 'center', gap: 8, background: 'rgba(0,0,0,0.45)', border: 'none', borderRadius: 20, padding: '9px 18px',
                     color: 'white', fontWeight: 800, fontSize: 13, cursor: 'pointer' }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round"><path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z"/><circle cx="12" cy="12" r="3"/></svg>
            {story.viewers?.length || 0}{' '}{tr('vista')}{story.viewers?.length === 1 ? '' : 's'}
            {story.audienceCount != null && <span style={{ fontWeight: 600, opacity: 0.75 }}>{' '}{tr('· de')}{' '}{story.audienceCount}</span>}
          </button>
        </div>
      ) : (
        <div style={{ padding: '10px 14px', paddingBottom: 'calc(var(--sab, 0px) + 14px)', background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'center', gap: 8, zIndex: 6 }}>
          {replySent ? (
            <p style={{ flex: 1, margin: 0, textAlign: 'center', color: 'white', fontWeight: 700, fontSize: 14, padding: '10px 0' }}>{tr('✓ Respuesta enviada')}</p>
          ) : (
            <>
              <input value={replyText} onChange={e => setReplyText(e.target.value)}
                onFocus={() => setPaused(true)} onBlur={() => !replyText.trim() && setPaused(false)}
                onKeyDown={e => { if (e.key === 'Enter') sendReply(); }}
                placeholder={tr('Responder a {p0}…', { p0: name.split(' ')[0] })}
                style={{ flex: 1, background: 'rgba(255,255,255,0.15)', border: '1px solid rgba(255,255,255,0.3)', borderRadius: 24,
                         padding: '10px 16px', color: 'white', fontSize: 14, outline: 'none', fontFamily: 'inherit' }} />
              <button onClick={sendReply} disabled={!replyText.trim()} aria-label={tr('Enviar')}
                style={{ width: 42, height: 42, borderRadius: '50%', border: 'none', flexShrink: 0, cursor: replyText.trim() ? 'pointer' : 'default',
                         background: replyText.trim() ? BRAND : 'rgba(255,255,255,0.2)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                <svg width="18" height="18" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24"><path d="M12 19l9 2-9-18-9 18 9-2zm0 0v-8"/></svg>
              </button>
            </>
          )}
        </div>
      )}

      {/* Quién lo ha visto */}
      {viewersList && (
        <div onClick={() => setViewersList(null)} style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(0,0,0,0.45)', display: 'flex', alignItems: 'flex-end' }}>
          <div onClick={e => e.stopPropagation()}
            style={{ width: '100%', maxHeight: '60%', background: '#1a2340', borderRadius: '20px 20px 0 0', overflowY: 'auto',
                     paddingBottom: 'calc(var(--sab, 0px) + 12px)' }}>
            <p style={{ margin: 0, padding: '16px 18px 8px', color: 'white', fontWeight: 800, fontSize: 15 }}>{tr('Visto por')}{' '}{viewersList.length}
            </p>
            {viewersList.length === 0 && <p style={{ margin: 0, padding: '6px 18px 16px', color: 'rgba(255,255,255,0.55)', fontSize: 13 }}>{tr('Todavía nadie')}</p>}
            {viewersList.map(v => (
              <button key={v.userId}
                onClick={() => { close(); navigate(`/chat/${v.userId}`, { state: { chat: { id: v.userId, name: v.name, participantId: v.userId } } }); }}
                style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '9px 18px', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}>
                <Avatar name={v.name} size="sm" />
                <span style={{ color: 'white', fontSize: 14, fontWeight: 600 }}>{v.name}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Confirmar borrado */}
      {confirmDel && (
        <div onClick={() => setConfirmDel(false)} style={{ position: 'absolute', inset: 0, zIndex: 20, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 24 }}>
          <div onClick={e => e.stopPropagation()} style={{ background: '#1a2340', borderRadius: 18, padding: '20px 18px 14px', width: '100%', maxWidth: 320 }}>
            <p style={{ margin: '0 0 16px', color: 'white', fontWeight: 800, fontSize: 16 }}>{tr('¿Eliminar este estado?')}</p>
            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => setConfirmDel(false)} style={{ flex: 1, padding: 11, borderRadius: 12, border: '1px solid rgba(255,255,255,0.3)', background: 'transparent', color: 'white', fontWeight: 800, cursor: 'pointer' }}>{tr('Cancelar')}</button>
              <button onClick={del} style={{ flex: 1, padding: 11, borderRadius: 12, border: 'none', background: '#ef4444', color: 'white', fontWeight: 800, cursor: 'pointer' }}>{tr('Eliminar')}</button>
            </div>
          </div>
        </div>
      )}

      {/* Editar el estado ya publicado */}
      {editing && (
        <MediaEditor kind={story.mediaType} src={mediaSrc(story.content)} busy={editBusy}
          onCancel={() => { if (!editBusy) setEditing(false); }} onDone={saveEdit} />
      )}

      <style>{'@keyframes stProg { from { width: 0% } to { width: 100% } }'}</style>
    </div>
  );
}
