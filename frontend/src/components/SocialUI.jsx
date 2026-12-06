/**
 * Social — piezas comunes de la pantalla Social y de los canales.
 *
 *   useSocialTheme()      → colores de Social (rojo de marca de Social y Directos; claro u oscuro según Ajustes)
 *   ChannelAvatar · Verified · Icon · Sheet · Toast · Segmented · BottomBar
 *   PostCard              → publicación del muro (fotos en carrusel o vídeo, me gusta, comentarios, compartir, guardar)
 *   PostMenu              → opciones de una publicación (editar quién la ve, borrar, guardar, denunciar, bloquear)
 *   MediaViewer           → fotos a pantalla completa
 *   ReelsViewer           → vídeos verticales a pantalla completa (desliza arriba / abajo)
 *   CommentsSheet · NotificationsSheet · VideoTile · PhotoTile (Publicar: SocialComposer.jsx)
 *
 * El chat sigue con el azul de OldFace; Social y Directos usan el rojo (decidido 2026-11-10).
 */
import React, { useState, useEffect, useRef, useCallback, useLayoutEffect } from 'react';
import { Capacitor } from '@capacitor/core';
import { useThemeStore } from '../store/themeStore';
import { useBackClose } from '../utils/backHandler';
import * as api from '../utils/social';
import { formatDuration } from '../utils/directos';
import { tr } from '../i18n';

export const RED = '#F0174B';
const DARK_S = { isDark: true, bg: '#0B1424', surface: '#111C31', card: '#15213A', border: 'rgba(255,255,255,0.08)', text: '#F1F5F9',
                 sub: '#A3B1C6', muted: '#6B7A90', chip: '#1A2742', time: '#8FB3E0', red: RED, redSoft: 'rgba(240,23,75,0.16)', overlay: 'rgba(3,8,18,0.72)' };
const LIGHT_S = { isDark: false, bg: '#ECEFF5', surface: '#FFFFFF', card: '#FFFFFF', border: '#E6EAF1', text: '#111827',
                  sub: '#5B6474', muted: '#9AA3B2', chip: '#F1F3F8', time: '#3E5A82', red: RED, redSoft: '#FFE4EA', overlay: 'rgba(15,23,42,0.45)' };
export function useSocialTheme() {
  const { isDark } = useThemeStore();
  return isDark ? DARK_S : LIGHT_S;
}

export const SHARE_BASE = 'https://oldface.app/social';
export async function shareText(text) {
  try {
    if (Capacitor.isNativePlatform()) { const { Share } = await import('@capacitor/share'); await Share.share({ text }); return 'shared'; }
    if (navigator.share) { await navigator.share({ text }); return 'shared'; }
    await navigator.clipboard.writeText(text);
    return 'copied';
  } catch { return null; }
}

// ── Iconos (trazo, heredan el color) ──
const PATHS = {
  heart: 'M20.8 4.6a5.5 5.5 0 00-7.8 0L12 5.7l-1-1.1a5.5 5.5 0 00-7.8 7.8l1 1.1L12 21l7.8-7.5 1-1.1a5.5 5.5 0 000-7.8z',
  comment: 'M21 11.5a8.4 8.4 0 01-9 8.4 8.6 8.6 0 01-3.8-.9L3 20.5l1.5-4.6A8.4 8.4 0 1121 11.5z',
  share: 'M14 5l7 7-7 7M21 12H9a6 6 0 00-6 6v1',
  bookmark: 'M19 21l-7-5-7 5V5a2 2 0 012-2h10a2 2 0 012 2z',
  dots: 'M12 5h.01M12 12h.01M12 19h.01',
  search: 'M11 19a8 8 0 100-16 8 8 0 000 16zM21 21l-4.3-4.3',
  bell: 'M18 8a6 6 0 10-12 0c0 7-3 9-3 9h18s-3-2-3-9M13.7 21a2 2 0 01-3.4 0',
  plus: 'M12 5v14M5 12h14',
  plusCircle: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 8v8M8 12h8',
  compass: 'M12 22a10 10 0 100-20 10 10 0 000 20zM16.2 7.8l-2.1 6.3-6.3 2.1 2.1-6.3z',
  user: 'M20 21v-2a4 4 0 00-4-4H8a4 4 0 00-4 4v2M12 11a4 4 0 100-8 4 4 0 000 8z',
  users: 'M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8',
  live: 'M12 14a2 2 0 100-4 2 2 0 000 4zM16.2 7.8a6 6 0 010 8.4M7.8 16.2a6 6 0 010-8.4M19.1 4.9a10 10 0 010 14.2M4.9 19.1a10 10 0 010-14.2',
  play: 'M7 4l13 8-13 8z',
  back: 'M15 19l-7-7 7-7',
  chevron: 'M9 5l7 7-7 7',
  close: 'M18 6L6 18M6 6l12 12',
  globe: 'M12 22a10 10 0 100-20 10 10 0 000 20zM2 12h20M12 2a15 15 0 010 20M12 2a15 15 0 000 20',
  lock: 'M5 11h14v10H5zM8 11V7a4 4 0 018 0v4',
  home: 'M3 10.5L12 3l9 7.5V20a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1z',
  reels: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2zM3 8h18M8 3l3 5M14 3l3 5M10 12v5l4-2.5z',
  image: 'M3 5a2 2 0 012-2h14a2 2 0 012 2v14a2 2 0 01-2 2H5a2 2 0 01-2-2zM8.5 10a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM21 15l-5-5L5 21',
  grid: 'M3 3h7v7H3zM14 3h7v7h-7zM14 14h7v7h-7zM3 14h7v7H3z',
  sort: 'M7 4v16M7 4L4 7M7 4l3 3M17 20V4M17 20l-3-3M17 20l3-3',
  trash: 'M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6',
  flag: 'M4 22V4M4 4h13l-2 4 2 4H4',
  block: 'M12 22a10 10 0 100-20 10 10 0 000 20zM4.9 4.9l14.2 14.2',
  edit: 'M12 20h9M16.5 3.5a2.1 2.1 0 013 3L7 19l-4 1 1-4z',
  check: 'M20 6L9 17l-5-5',
  camera: 'M23 19a2 2 0 01-2 2H3a2 2 0 01-2-2V8a2 2 0 012-2h4l2-3h6l2 3h4a2 2 0 012 2zM12 17a4 4 0 100-8 4 4 0 000 8z',
  send: 'M22 2L11 13M22 2l-7 20-4-9-9-4z',
  volume: 'M11 5L6 9H2v6h4l5 4zM15.5 8.5a5 5 0 010 7M19 5a10 10 0 010 14',
  mute: 'M11 5L6 9H2v6h4l5 4zM23 9l-6 6M17 9l6 6',
  eye: 'M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8zM12 15a3 3 0 100-6 3 3 0 000 6z',
  video: 'M23 7l-7 5 7 5zM1 5h15v14H1z',
  playCircle: 'M12 22a10 10 0 100-20 10 10 0 000 20zM10 8l6 4-6 4z',
  type: 'M4 7V4h16v3M9 20h6M12 4v16',
  file: 'M14 3H6a2 2 0 00-2 2v14a2 2 0 002 2h12a2 2 0 002-2V9zM14 3v6h6M8 13h8M8 17h6',
  info: 'M12 22a10 10 0 100-20 10 10 0 000 20zM12 16v-4M12 8h.01',
  gear: 'M12 15a3 3 0 100-6 3 3 0 000 6zM19.4 15a1.7 1.7 0 00.3 1.8l.1.1a2 2 0 11-2.8 2.8l-.1-.1a1.7 1.7 0 00-1.8-.3 1.7 1.7 0 00-1 1.5V21a2 2 0 11-4 0v-.1a1.7 1.7 0 00-1.1-1.5 1.7 1.7 0 00-1.8.3l-.1.1a2 2 0 11-2.8-2.8l.1-.1a1.7 1.7 0 00.3-1.8 1.7 1.7 0 00-1.5-1H3a2 2 0 110-4h.1a1.7 1.7 0 001.5-1.1 1.7 1.7 0 00-.3-1.8l-.1-.1a2 2 0 112.8-2.8l.1.1a1.7 1.7 0 001.8.3H9a1.7 1.7 0 001-1.5V3a2 2 0 114 0v.1a1.7 1.7 0 001 1.5 1.7 1.7 0 001.8-.3l.1-.1a2 2 0 112.8 2.8l-.1.1a1.7 1.7 0 00-.3 1.8V9a1.7 1.7 0 001.5 1H21a2 2 0 110 4h-.1a1.7 1.7 0 00-1.5 1z',
  reelCam: 'M3 6a2 2 0 012-2h14a2 2 0 012 2v12a2 2 0 01-2 2H5a2 2 0 01-2-2zM12 15.5a3.5 3.5 0 100-7 3.5 3.5 0 000 7zM12 12h.01M7 4v2M17 4v2',
  ring: 'M12 21a9 9 0 100-18 9 9 0 000 18z',
  smile: 'M12 22a10 10 0 100-20 10 10 0 000 20zM8 14s1.5 2 4 2 4-2 4-2M9 9h.01M15 9h.01',
  pin: 'M12 22s7-6.2 7-12a7 7 0 10-14 0c0 5.8 7 12 7 12zM12 12.5a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  folder: 'M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2z',
};
export function Icon({ name, size = 22, color = 'currentColor', fill = 'none', stroke = 2 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill={fill} stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={PATHS[name]} />
    </svg>
  );
}

export function Verified({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-label={tr('Verificado')} style={{ flexShrink: 0 }}>
      <path fill="#1D9BF0" d="M12 1l2.6 2.2 3.4-.4.9 3.3 3 1.7-1.3 3.2 1.3 3.2-3 1.7-.9 3.3-3.4-.4L12 23l-2.6-2.2-3.4.4-.9-3.3-3-1.7 1.3-3.2L2.1 9.8l3-1.7.9-3.3 3.4.4z" />
      <path d="M7.5 12.3l3 3 6-6" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

const GRADS = ['#F0174B,#FF7A59', '#7C3AED,#EC4899', '#0EA5E9,#6366F1', '#10B981,#0EA5E9', '#F59E0B,#EF4444'];
export function ChannelAvatar({ author, size = 40, ring = false, ringBg = '#fff', onClick }) {
  const name = author?.name || '?';
  const g = GRADS[[...name].reduce((n, ch) => n + ch.charCodeAt(0), 0) % GRADS.length];
  const inner = author?.avatar
    ? <img src={author.avatar} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', borderRadius: '50%', display: 'block' }} />
    : <span style={{ width: '100%', height: '100%', borderRadius: '50%', display: 'flex', alignItems: 'center', justifyContent: 'center',
                     background: `linear-gradient(135deg,${g})`, color: '#fff', fontWeight: 800, fontSize: size * 0.4 }}>{name.trim()[0]?.toUpperCase()}</span>;
  return (
    <span onClick={onClick} style={{ width: size, height: size, borderRadius: '50%', flexShrink: 0, display: 'inline-block', cursor: onClick ? 'pointer' : 'default',
                                     padding: ring ? 3 : 0, background: ring ? `linear-gradient(135deg,${RED},#FF7A59)` : 'transparent', boxSizing: 'border-box' }}>
      <span style={{ display: 'block', width: '100%', height: '100%', borderRadius: '50%', padding: ring ? 3 : 0, background: ring ? ringBg : 'transparent', boxSizing: 'border-box' }}>
        {inner}
      </span>
    </span>
  );
}

/** Hoja que sube desde abajo (Atrás la cierra) */
export function Sheet({ S, onClose, title, children, full = false, footer }) {
  useBackClose(true, onClose);
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 800, background: S.overlay, display: 'flex', alignItems: 'flex-end' }}>
      <div onClick={e => e.stopPropagation()} style={{ width: '100%', maxWidth: 640, margin: '0 auto', background: S.surface, color: S.text,
           borderRadius: '22px 22px 0 0', maxHeight: full ? '94vh' : '86vh', height: full ? '94vh' : 'auto', display: 'flex', flexDirection: 'column',
           paddingBottom: 'env(safe-area-inset-bottom, 0px)', boxSizing: 'border-box' }}>
        <div style={{ display: 'flex', alignItems: 'center', padding: '14px 16px 10px', gap: 10, borderBottom: `1px solid ${S.border}` }}>
          <p style={{ flex: 1, margin: 0, fontWeight: 800, fontSize: 17 }}>{title}</p>
          <button onClick={onClose} aria-label={tr('Cerrar')} style={{ background: S.chip, border: 'none', borderRadius: '50%', width: 34, height: 34, color: S.text, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="close" size={18} />
          </button>
        </div>
        <div style={{ flex: 1, overflowY: 'auto', overscrollBehavior: 'contain' }}>{children}</div>
        {footer}
      </div>
    </div>
  );
}

export function Toast({ text }) {
  if (!text) return null;
  return (
    <div style={{ position: 'fixed', left: '50%', bottom: 'calc(96px + env(safe-area-inset-bottom, 0px))', transform: 'translateX(-50%)', zIndex: 950,
                  background: 'rgba(17,24,39,0.92)', color: '#fff', padding: '10px 16px', borderRadius: 14, fontSize: 13, fontWeight: 600, maxWidth: '86vw', textAlign: 'center' }}>{text}</div>
  );
}
export function useToast() {
  const [text, setText] = useState('');
  const timer = useRef(null);
  const show = useCallback((t) => { setText(t); clearTimeout(timer.current); timer.current = setTimeout(() => setText(''), 2400); }, []);
  useEffect(() => () => clearTimeout(timer.current), []);
  return [text, show];
}

/** Público / Privado (rojo = elegido) */
export function Segmented({ S, value, options, onChange, small = false }) {
  return (
    <div style={{ display: 'inline-flex', background: S.isDark ? S.surface : S.chip, border: `1px solid ${S.border}`, borderRadius: 999, padding: 2, flexShrink: 0 }}>
      {options.map(o => (
        <button key={o.id} onClick={() => onChange(o.id)} style={{ border: 'none', cursor: 'pointer', borderRadius: 999, fontWeight: 500,
                 padding: small ? '4px 10px' : '7px 18px', fontSize: small ? 12 : 14,
                 background: value === o.id ? S.red : 'transparent', color: value === o.id ? '#fff' : S.text,
                 boxShadow: value === o.id ? '0 3px 10px rgba(240,23,75,0.35)' : 'none' }}>{o.label}</button>
      ))}
    </div>
  );
}

/** Logo de la cabecera de Social (2026-12-03): círculo blanco con la F, "OldFace" y, si se pasa, el subtítulo */
export function SocialLogo({ S, subtitle, onClick }) {
  return (
    <button onClick={onClick} aria-label="OldFace" style={{ display: 'flex', alignItems: 'center', gap: 10, background: 'none', border: 'none', padding: 0, cursor: 'pointer',
             color: S.text, minWidth: 0, textAlign: 'left' }}>
      <span style={{ width: 46, height: 46, borderRadius: '50%', background: '#fff', boxShadow: '0 2px 10px rgba(0,0,0,0.12)', display: 'flex',
                     alignItems: 'center', justifyContent: 'center', flexShrink: 0 }}>
        <img src="/logo-oldface.png" alt="" style={{ width: 34, height: 34, objectFit: 'contain' }} />
      </span>
      <span style={{ minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 22, fontWeight: 800, letterSpacing: -0.4, lineHeight: 1.1 }}>OldFace</span>
        {subtitle && <span style={{ display: 'block', fontSize: 12.5, color: S.sub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{subtitle}</span>}
      </span>
    </button>
  );
}

/** Barra inferior de Social: Explorar · Publicar · Mensajes · Mi canal; "Inicio" (vuelve a Para ti) solo si se pasa onHome (Mi canal y Publicar) */
export function BottomBar({ S, active, onHome, onExplore, onPublish, onMessages, onChannel }) {
  const item = (id, icon, label, onClick) => {
    const on = active === id;
    return (
      <button key={id} onClick={onClick} aria-current={on ? 'page' : undefined} style={{ flex: 1, background: 'none', border: 'none', cursor: 'pointer', display: 'flex', flexDirection: 'column',
               alignItems: 'center', gap: 3, padding: '8px 0 9px', position: 'relative', color: on ? S.red : S.text, minWidth: 0 }}>
        {id === 'publish' && on
          ? <span style={{ width: 30, height: 30, borderRadius: '50%', background: S.red, color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', boxShadow: '0 3px 10px rgba(240,23,75,0.4)' }}>
              <Icon name="plus" size={20} stroke={2.6} /></span>
          : <Icon name={icon} size={28} stroke={1.7} />}
        <span style={{ fontSize: 13, fontWeight: on ? 600 : 400, whiteSpace: 'nowrap' }}>{label}</span>
        {on && id !== 'publish' && <span style={{ position: 'absolute', bottom: 3, width: 54, height: 3, borderRadius: 3, background: S.red }} />}
      </button>
    );
  };
  return (
    <div style={{ position: 'fixed', left: 0, right: 0, bottom: 0, zIndex: 60, background: S.surface, borderTop: `1px solid ${S.border}`,
                  display: 'flex', paddingBottom: 'env(safe-area-inset-bottom, 0px)', boxShadow: S.isDark ? 'none' : '0 -4px 16px rgba(15,23,42,0.05)' }}>
      {onHome && item('home', 'home', tr('Inicio'), onHome)}
      {item('explore', 'compass', tr('Explorar'), onExplore)}
      {item('publish', 'plusCircle', tr('Publicar'), onPublish)}
      {item('messages', 'comment', tr('Mensajes'), onMessages)}
      {item('channel', 'user', tr('Mi canal'), onChannel)}
    </div>
  );
}

// ── Publicación ──
export const postTitle = (p) => (p.text || '').split('\n')[0].slice(0, 80);

export function PostCard({ S, post, author, onOpenChannel, onOpenComments, onOpenMedia, onOpenVideo, onMenu, onChanged, toast }) {
  const [p, setP] = useState(post);
  useEffect(() => setP(post), [post]);
  const [index, setIndex] = useState(0);
  const strip = useRef(null);
  const update = (patch) => { const n = { ...p, ...patch }; setP(n); onChanged?.(n); };

  const toggleLike = async () => {
    const on = !p.liked;
    update({ liked: on, likes: Math.max(0, p.likes + (on ? 1 : -1)) });
    try { const r = await api.like(p.id, on); update({ liked: r.liked, likes: r.likes }); }
    catch (e) { update({ liked: !on, likes: p.likes }); toast?.(e.message); }
  };
  const toggleSave = async () => {
    const on = !p.saved;
    update({ saved: on });
    try { await api.save(p.id, on); toast?.(on ? tr('Guardado') : tr('Quitado de guardados')); }
    catch (e) { update({ saved: !on }); toast?.(e.message); }
  };
  const share = async () => {
    const r = await shareText(`${p.text ? `${postTitle(p)}\n` : ''}${SHARE_BASE}?post=${p.id}`);
    if (r === 'copied') toast?.(tr('Enlace copiado'));
    if (r) api.share(p.id).then(d => update({ shares: d.shares })).catch(() => {});
  };
  const media = p.media || [];
  const video = media[0]?.type === 'video' ? media[0] : null;
  const open = () => onOpenChannel?.(p.userId);
  // Claro: tarjeta blanca redondeada · Oscuro: plana sobre el fondo con una línea entre publicaciones
  const box = S.isDark
    ? { background: 'transparent', borderBottom: `1px solid ${S.border}`, padding: '12px 0 2px' }
    : { background: S.card, margin: '10px 8px', borderRadius: 18, boxShadow: '0 2px 12px rgba(15,23,42,0.07)', padding: '12px 0 2px', overflow: 'hidden' };

  return (
    <article style={box}>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, padding: '0 10px 0 12px' }}>
        <ChannelAvatar author={author} size={46} onClick={open} />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div onClick={open} style={{ display: 'flex', alignItems: 'center', gap: 6, minWidth: 0, cursor: 'pointer', minHeight: 24 }}>
            <span style={{ fontWeight: 800, fontSize: 16, color: S.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{author?.name || 'OldFace'}</span>
            {author?.verified && <Verified size={17} />}
            <span style={{ fontSize: 13, color: S.time, whiteSpace: 'nowrap', marginLeft: 4 }}>{api.ago(p.createdAt)}</span>
            <span title={p.visibility === 'public' ? tr('Público') : tr('Solo mis contactos')} style={{ color: S.time, display: 'flex', flexShrink: 0 }}>
              <Icon name={p.visibility === 'public' ? 'globe' : 'users'} size={12} />
            </span>
          </div>
          {p.hiddenByAdmin && <p style={{ margin: '2px 0 0', color: S.red, fontWeight: 700, fontSize: 12 }}>{tr('Retirada por OldFace')}</p>}
          {p.text && <p style={{ margin: '3px 0 0', color: S.text, fontSize: 14.5, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{p.text}</p>}
          {p.location && <p style={{ margin: '3px 0 0', color: S.time, fontSize: 12.5, display: 'flex', alignItems: 'center', gap: 3 }}><Icon name="pin" size={13} />{p.location}</p>}
        </div>
        <button onClick={() => onMenu?.(p)} aria-label={tr('Opciones')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: '2px 4px' }}>
          <Icon name="dots" size={22} stroke={3} />
        </button>
      </div>
      <div style={{ height: 10 }} />

      {video && (
        <div onClick={() => onOpenVideo?.(p)} style={{ position: 'relative', margin: '0 8px', borderRadius: 16, overflow: 'hidden', background: '#000', aspectRatio: '16 / 10', cursor: 'pointer' }}>
          {video.thumb ? <img src={video.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            : <video src={video.url} preload="metadata" muted playsInline style={{ width: '100%', height: '100%', objectFit: 'cover' }} />}
          <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <span style={{ width: 64, height: 64, borderRadius: '50%', background: 'rgba(0,0,0,0.35)', border: '2.5px solid rgba(255,255,255,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', paddingLeft: 4, boxSizing: 'border-box' }}>
              <Icon name="play" size={26} color="#fff" fill="#fff" />
            </span>
          </span>
          {video.duration ? <span style={badge({ left: 10, bottom: 10, fontSize: 15, padding: '5px 10px' })}>{formatDuration(video.duration)}</span> : null}
          <span style={badge({ right: 10, bottom: 10, borderRadius: 999, padding: '6px 12px', fontSize: 12.5 })}>{tr('{n} reproducciones', { n: api.compact(p.views) })}</span>
        </div>
      )}
      {!video && media.length === 1 && (
        <img src={media[0].url} alt="" onClick={() => onOpenMedia?.(p, 0)} loading="lazy"
             style={{ display: 'block', width: 'calc(100% - 16px)', margin: '0 8px', borderRadius: 16, maxHeight: '70vh', objectFit: 'cover', cursor: 'zoom-in', background: S.chip }} />
      )}
      {/* De 2 a 4 fotos: todas en una fila */}
      {!video && media.length > 1 && media.length < 5 && (
        <div style={{ display: 'grid', gridTemplateColumns: `repeat(${media.length}, minmax(0, 1fr))`, gap: 6, padding: '0 8px' }}>
          {media.map((m, i) => (
            <img key={i} src={m.thumb || m.url} alt="" loading="lazy" onClick={() => onOpenMedia?.(p, i)}
                 style={{ width: '100%', height: { 2: 220, 3: 170, 4: 140 }[media.length], objectFit: 'cover', borderRadius: 12, cursor: 'zoom-in', background: S.chip, display: 'block' }} />
          ))}
        </div>
      )}
      {/* 5 fotos o más: carrusel a todo el ancho con el contador */}
      {!video && media.length >= 5 && (
        <div style={{ position: 'relative', margin: '0 8px', borderRadius: 16, overflow: 'hidden' }}>
          <div ref={strip} onScroll={() => { const el = strip.current; if (el) setIndex(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))); }}
               style={{ display: 'flex', overflowX: 'auto', scrollSnapType: 'x mandatory', scrollbarWidth: 'none' }}>
            {media.map((m, i) => (
              <img key={i} src={m.url} alt="" loading="lazy" onClick={() => onOpenMedia?.(p, i)}
                   style={{ flex: '0 0 100%', width: '100%', height: 'min(calc((100vw - 16px) * 9 / 16), 360px)', objectFit: 'cover', scrollSnapAlign: 'center', cursor: 'zoom-in', background: S.chip }} />
            ))}
          </div>
          <span style={badge({ right: 10, top: 10, borderRadius: 999, padding: '4px 11px', fontSize: 13 })}>{Math.min(index + 1, media.length)}/{media.length}</span>
        </div>
      )}

      <div style={{ display: 'flex', alignItems: 'center', gap: 26, padding: '12px 16px 12px', color: S.text }}>
        <button onClick={toggleLike} style={actionBtn(S.text)} aria-label={tr('Me gusta')}>
          <Icon name="heart" size={27} fill={p.liked ? S.red : 'none'} color={p.liked ? S.red : S.text} />
          <span>{api.compact(p.likes)}</span>
        </button>
        <button onClick={() => onOpenComments?.(p)} style={actionBtn(S.text)} aria-label={tr('Comentarios')}>
          <Icon name="comment" size={26} /><span>{api.compact(p.comments)}</span>
        </button>
        <button onClick={share} style={actionBtn(S.text)} aria-label={tr('Compartir')}>
          <Icon name="share" size={26} /><span>{api.compact(p.shares || 0)}</span>
        </button>
        <span style={{ flex: 1 }} />
        <button onClick={toggleSave} style={actionBtn(p.saved ? S.red : S.text)} aria-label={tr('Guardar')}>
          <Icon name="bookmark" size={26} fill={p.saved ? S.red : 'none'} color={p.saved ? S.red : S.text} />
        </button>
      </div>
    </article>
  );
}
const badge = (pos) => ({ position: 'absolute', ...pos, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 12, fontWeight: 700, padding: '4px 9px', borderRadius: 8 });
const actionBtn = (color) => ({ background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 8, color, fontSize: 15, fontWeight: 600, padding: 0 });

/** Opciones de una publicación (mías: quién la ve y borrar; de otros: canal, guardar, denunciar, bloquear) */
export function PostMenu({ S, post, author, onClose, onChanged, onDeleted, onOpenChannel, onBlocked, toast }) {
  const [step, setStep] = useState('menu');   // menu | report | confirmDelete | confirmBlock
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const run = async (fn) => { setBusy(true); try { await fn(); } catch (e) { toast?.(e.message); } finally { setBusy(false); } };
  const row = (icon, text, onClick, danger) => (
    <button key={text} onClick={onClick} disabled={busy} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', background: 'none',
             border: 'none', borderBottom: `1px solid ${S.border}`, color: danger ? S.red : S.text, fontSize: 15, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}>
      <Icon name={icon} size={20} />{text}
    </button>
  );
  const REASONS = [tr('Spam'), tr('Contenido sexual'), tr('Violencia o acoso'), tr('Información falsa'), tr('Otro motivo')];
  return (
    <Sheet S={S} onClose={onClose} title={step === 'report' ? tr('Denunciar') : author?.name || tr('Opciones')}>
      {step === 'menu' && post.mine && <>
        {row(post.visibility === 'public' ? 'users' : 'globe', post.visibility === 'public' ? tr('Cambiar a: Solo mis contactos') : tr('Cambiar a: Público'),
          () => run(async () => { const r = await api.updatePost(post.id, { visibility: post.visibility === 'public' ? 'contacts' : 'public' }); onChanged?.(r.post); toast?.(tr('Guardado')); onClose(); }))}
        {row('comment', post.allowComments === false ? tr('Permitir comentarios') : tr('Desactivar comentarios'),
          () => run(async () => { const r = await api.updatePost(post.id, { allowComments: post.allowComments === false }); onChanged?.(r.post); toast?.(tr('Guardado')); onClose(); }))}
        {row('user', post.inChannel === false ? tr('Mostrar en mi canal') : tr('Quitar de mi canal'),
          () => run(async () => { const r = await api.updatePost(post.id, { inChannel: post.inChannel === false }); onChanged?.(r.post); toast?.(tr('Guardado')); onClose(); }))}
        {row('trash', tr('Eliminar publicación'), () => setStep('confirmDelete'), true)}
      </>}
      {step === 'menu' && !post.mine && <>
        {row('user', tr('Ver canal'), () => { onClose(); onOpenChannel?.(post.userId); })}
        {row('bookmark', post.saved ? tr('Quitar de guardados') : tr('Guardar'),
          () => run(async () => { await api.save(post.id, !post.saved); onChanged?.({ ...post, saved: !post.saved }); onClose(); }))}
        {row('flag', tr('Denunciar'), () => setStep('report'), true)}
        {row('block', tr('Bloquear a {name}', { name: author?.name || '' }), () => setStep('confirmBlock'), true)}
      </>}
      {step === 'confirmDelete' && (
        <Confirm S={S} text={tr('¿Eliminar esta publicación? Se borrarán también sus fotos o su vídeo.')} ok={tr('Eliminar')} busy={busy}
          onCancel={() => setStep('menu')} onOk={() => run(async () => { await api.deletePost(post.id); onDeleted?.(post.id); toast?.(tr('Publicación eliminada')); onClose(); })} />
      )}
      {step === 'confirmBlock' && (
        <Confirm S={S} text={tr('No veréis vuestras publicaciones, canales ni directos públicos, y dejaréis de seguiros. Puedes desbloquear cuando quieras desde su canal.')}
          ok={tr('Bloquear')} busy={busy} onCancel={() => setStep('menu')}
          onOk={() => run(async () => { await api.block(post.userId); onBlocked?.(post.userId); toast?.(tr('Usuario bloqueado')); onClose(); })} />
      )}
      {step === 'report' && (
        <div style={{ padding: 16 }}>
          <p style={{ margin: '0 0 12px', color: S.sub, fontSize: 14 }}>{tr('¿Por qué denuncias esta publicación? OldFace la revisará.')}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            {REASONS.map(r => (
              <button key={r} onClick={() => setReason(r)} style={{ border: `1px solid ${reason === r ? S.red : S.border}`, background: reason === r ? S.redSoft : 'transparent',
                       color: reason === r ? S.red : S.text, borderRadius: 999, padding: '8px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer' }}>{r}</button>
            ))}
          </div>
          <PrimaryBtn S={S} disabled={!reason || busy} onClick={() => run(async () => { await api.report('post', post.id, reason); toast?.(tr('Gracias. Lo revisaremos.')); onClose(); })}>
            {tr('Enviar denuncia')}
          </PrimaryBtn>
        </div>
      )}
    </Sheet>
  );
}

export function Confirm({ S, text, ok, busy, onCancel, onOk }) {
  return (
    <div style={{ padding: 18 }}>
      <p style={{ margin: '0 0 18px', color: S.text, fontSize: 15, lineHeight: 1.5 }}>{text}</p>
      <div style={{ display: 'flex', gap: 10 }}>
        <button onClick={onCancel} style={{ flex: 1, padding: 13, borderRadius: 14, border: `1px solid ${S.border}`, background: 'transparent', color: S.text, fontWeight: 700, cursor: 'pointer' }}>{tr('Cancelar')}</button>
        <PrimaryBtn S={S} disabled={busy} onClick={onOk} style={{ flex: 1 }}>{ok}</PrimaryBtn>
      </div>
    </div>
  );
}

export function PrimaryBtn({ S, children, onClick, disabled, style }) {
  return (
    <button onClick={onClick} disabled={disabled} style={{ width: '100%', padding: 13, borderRadius: 14, border: 'none', background: S.red, color: '#fff', fontSize: 15,
             fontWeight: 800, cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.5 : 1, boxShadow: '0 6px 18px rgba(240,23,75,0.35)', ...style }}>{children}</button>
  );
}

/** Fotos a pantalla completa (desliza a los lados; amplía con dos dedos o con doble toque) */
export function MediaViewer({ post, start = 0, onClose }) {
  useBackClose(true, onClose);
  const box = useRef(null);
  const [i, setI] = useState(start);
  const [zoomed, setZoomed] = useState(false);
  useLayoutEffect(() => { if (box.current) box.current.scrollLeft = start * box.current.clientWidth; }, []); // eslint-disable-line
  useEffect(() => { api.countView(post.id); }, [post.id]);
  const media = post.media || [];
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 900, background: '#000' }}>
      <div ref={box} onScroll={() => { const el = box.current; if (el) setI(Math.round(el.scrollLeft / Math.max(1, el.clientWidth))); }}
           style={{ position: 'absolute', inset: 0, display: 'flex', overflowX: zoomed ? 'hidden' : 'auto', scrollSnapType: 'x mandatory', scrollbarWidth: 'none' }}>
        {media.map((m, k) => (
          <div key={k} style={{ flex: '0 0 100%', height: '100%', scrollSnapAlign: 'center', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden' }}>
            {m.type === 'video' ? <video src={m.url} poster={m.thumb || undefined} controls autoPlay playsInline style={{ maxWidth: '100%', maxHeight: '100%' }} />
              : <ZoomImage src={m.url} active={k === i} onZoom={setZoomed} />}
          </div>
        ))}
      </div>
      <button onClick={onClose} aria-label={tr('Cerrar')} style={roundDark({ top: 'calc(var(--sat, 0px) + 12px)', left: 12 })}><Icon name="close" color="#fff" /></button>
      {media.length > 1 && <span style={badge({ top: 'calc(var(--sat, 0px) + 18px)', right: 14 })}>{i + 1}/{media.length}</span>}
    </div>
  );
}
/** Foto que se amplía con dos dedos (hasta ×4), se mueve con un dedo cuando está ampliada y con doble toque amplía o vuelve */
function ZoomImage({ src, active, onZoom }) {
  const el = useRef(null);
  const cur = useRef({ s: 1, x: 0, y: 0 });
  const [t, setT] = useState(cur.current);
  const zoomCb = useRef(onZoom);
  zoomCb.current = onZoom;
  const apply = useCallback((n) => {
    const node = el.current;
    const s = Math.min(4, Math.max(1, n.s));
    const mx = node ? (node.clientWidth * (s - 1)) / 2 : 0;
    const my = node ? (node.clientHeight * (s - 1)) / 2 : 0;
    const v = s === 1 ? { s: 1, x: 0, y: 0 } : { s, x: Math.max(-mx, Math.min(mx, n.x ?? 0)), y: Math.max(-my, Math.min(my, n.y ?? 0)) };
    cur.current = v;
    setT(v);
    zoomCb.current?.(s > 1.01);
  }, []);
  // Al pasar a otra foto, esta vuelve a su tamaño
  useEffect(() => { if (!active && cur.current.s !== 1) apply({ s: 1 }); }, [active, apply]);
  useEffect(() => {
    const node = el.current;
    if (!node) return undefined;
    let g = null;
    let lastTap = 0;
    const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
    const pan = (p) => ({ px: p.clientX, py: p.clientY, ...cur.current });
    const start = (e) => {
      if (e.touches.length === 2) { g = { d: dist(e.touches[0], e.touches[1]), ...cur.current }; return; }
      if (e.touches.length !== 1) return;
      const now = Date.now();
      if (now - lastTap < 300) {
        e.preventDefault();
        lastTap = 0;
        const r = node.getBoundingClientRect();
        const tx = e.touches[0].clientX - (r.left + r.width / 2);
        const ty = e.touches[0].clientY - (r.top + r.height / 2);
        apply(cur.current.s > 1 ? { s: 1 } : { s: 2.5, x: -tx * 1.5, y: -ty * 1.5 });
        g = null;
        return;
      }
      lastTap = now;
      g = cur.current.s > 1 ? pan(e.touches[0]) : null;
    };
    const move = (e) => {
      if (!g) return;
      if (e.touches.length === 2 && g.d) { e.preventDefault(); apply({ s: g.s * (dist(e.touches[0], e.touches[1]) / g.d), x: g.x, y: g.y }); }
      else if (e.touches.length === 1 && g.px != null) { e.preventDefault(); apply({ s: g.s, x: g.x + e.touches[0].clientX - g.px, y: g.y + e.touches[0].clientY - g.py }); }
    };
    const end = (e) => { g = e.touches.length === 1 && cur.current.s > 1 ? pan(e.touches[0]) : null; };
    node.addEventListener('touchstart', start, { passive: false });
    node.addEventListener('touchmove', move, { passive: false });
    node.addEventListener('touchend', end);
    node.addEventListener('touchcancel', end);
    return () => {
      node.removeEventListener('touchstart', start);
      node.removeEventListener('touchmove', move);
      node.removeEventListener('touchend', end);
      node.removeEventListener('touchcancel', end);
    };
  }, [apply]);
  return (
    <img ref={el} src={src} alt="" draggable={false}
         style={{ maxWidth: '100%', maxHeight: '100%', objectFit: 'contain', touchAction: t.s > 1 ? 'none' : 'pan-x',
                  transform: `translate(${t.x}px, ${t.y}px) scale(${t.s})`, transition: 'none', userSelect: 'none' }} />
  );
}

const roundDark = (pos) => ({ position: 'absolute', ...pos, zIndex: 3, width: 40, height: 40, borderRadius: '50%', border: 'none', background: 'rgba(0,0,0,0.45)',
                              display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' });

/** Vídeos verticales a pantalla completa (Reels). `posts` son publicaciones de vídeo; `authors` sus canales */
export function ReelsViewer({ posts, authors, startIndex = 0, onClose, onOpenChannel, onOpenComments, onChanged, toast, emptyText }) {
  useBackClose(true, onClose);
  const [active, setActive] = useState(startIndex);
  const [muted, setMuted] = useState(false);
  const box = useRef(null);
  useLayoutEffect(() => { if (box.current) box.current.scrollTop = startIndex * box.current.clientHeight; }, []); // eslint-disable-line
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 700, background: '#000' }}>
      <div ref={box} onScroll={() => { const el = box.current; if (!el) return; const k = Math.round(el.scrollTop / Math.max(1, el.clientHeight)); if (k !== active) setActive(k); }}
           style={{ position: 'absolute', inset: 0, overflowY: 'auto', scrollSnapType: 'y mandatory', overscrollBehavior: 'contain', scrollbarWidth: 'none' }}>
        {posts.map((p, k) => (
          <Reel key={p.id} post={p} author={authors[p.userId]} active={k === active} next={k === active + 1} near={Math.abs(k - active) <= 1} muted={muted} onMuted={setMuted}
                onOpenChannel={onOpenChannel} onOpenComments={onOpenComments} onChanged={onChanged} toast={toast} />
        ))}
        {!posts.length && <p style={{ color: '#fff', textAlign: 'center', marginTop: '45vh', padding: 20 }}>{emptyText || tr('Todavía no hay vídeos')}</p>}
      </div>
      <button onClick={onClose} aria-label={tr('Cerrar')} style={roundDark({ top: 'calc(var(--sat, 0px) + 12px)', left: 12 })}><Icon name="back" color="#fff" /></button>
    </div>
  );
}

function Reel({ post, author, active, next, near, muted, onMuted, onOpenChannel, onOpenComments, onChanged, toast }) {
  const video = useRef(null);
  const [p, setP] = useState(post);
  const [paused, setPaused] = useState(false);
  const [followed, setFollowed] = useState(false);
  const [time, setTime] = useState({ at: 0, total: 0 });   // barra para adelantar
  const [seeking, setSeeking] = useState(false);
  useEffect(() => setP(post), [post]);
  const m = p.media[0] || {};
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (active) { v.currentTime = 0; v.play().catch(() => {}); setPaused(false); api.countView(p.id); }
    else v.pause();
  }, [active]); // eslint-disable-line
  const update = (patch) => { const n = { ...p, ...patch }; setP(n); onChanged?.(n); };
  const like = async () => {
    const on = !p.liked;
    update({ liked: on, likes: Math.max(0, p.likes + (on ? 1 : -1)) });
    try { const r = await api.like(p.id, on); update({ liked: r.liked, likes: r.likes }); } catch (e) { toast?.(e.message); }
  };
  const follow = async () => {
    try { await api.follow(p.userId); setFollowed(true); toast?.(tr('Ahora sigues a {name}', { name: author?.name || '' })); } catch (e) { toast?.(e.message); }
  };
  const toggle = () => { const v = video.current; if (!v) return; if (v.paused) { v.play().catch(() => {}); setPaused(false); } else { v.pause(); setPaused(true); } };
  const side = (icon, text, onClick, color = '#fff', fill = 'none') => (
    <button onClick={onClick} style={{ background: 'none', border: 'none', color: '#fff', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, cursor: 'pointer', fontSize: 12, fontWeight: 700, textShadow: '0 1px 3px rgba(0,0,0,0.6)' }}>
      <Icon name={icon} size={32} color={color} fill={fill} />{text}
    </button>
  );
  return (
    <div style={{ height: '100%', width: '100%', scrollSnapAlign: 'start', position: 'relative', overflow: 'hidden' }}>
      {near ? <video ref={video} src={m.url} poster={m.thumb || undefined} loop playsInline muted={muted} preload={active || next ? 'auto' : 'metadata'} onClick={toggle}
                     onLoadedMetadata={e => setTime(x => ({ ...x, total: e.currentTarget.duration || 0 }))}
                     onTimeUpdate={e => { if (!seeking) setTime({ at: e.currentTarget.currentTime, total: e.currentTarget.duration || 0 }); }}
                     style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
        : m.thumb ? <img src={m.thumb} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', filter: 'blur(8px)' }} /> : null}
      {paused && <span onClick={toggle} style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="play" size={70} color="#fff" fill="rgba(255,255,255,0.85)" /></span>}
      <div style={{ position: 'absolute', right: 10, bottom: 'calc(110px + env(safe-area-inset-bottom, 0px))', display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'center' }}>
        {side('heart', api.compact(p.likes), like, p.liked ? RED : '#fff', p.liked ? RED : 'none')}
        {side('comment', api.compact(p.comments), () => onOpenComments?.(p))}
        {side('share', tr('Compartir'), async () => { if (await shareText(`${postTitle(p)}\n${SHARE_BASE}?post=${p.id}`) === 'copied') toast?.(tr('Enlace copiado')); })}
        {side(muted ? 'mute' : 'volume', '', () => onMuted(!muted))}
      </div>
      <div style={{ position: 'absolute', left: 0, right: 70, bottom: 0, padding: '60px 14px calc(36px + env(safe-area-inset-bottom, 0px))',
                    background: 'linear-gradient(transparent, rgba(0,0,0,0.75))', color: '#fff' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8 }}>
          <ChannelAvatar author={author} size={40} onClick={() => onOpenChannel?.(p.userId)} />
          <span onClick={() => onOpenChannel?.(p.userId)} style={{ fontWeight: 800, fontSize: 15, cursor: 'pointer' }}>{author?.name}</span>
          {author?.verified && <Verified />}
          {!p.mine && !followed && !author?.followed && (
            <button onClick={follow} style={{ marginLeft: 6, background: RED, color: '#fff', border: 'none', borderRadius: 999, padding: '6px 14px', fontWeight: 800, fontSize: 13, cursor: 'pointer' }}>{tr('Seguir')}</button>
          )}
        </div>
        {p.text && <p style={{ margin: 0, fontSize: 14, lineHeight: 1.4, maxHeight: 60, overflow: 'hidden' }}>{p.text}</p>}
        <p style={{ margin: '6px 0 0', fontSize: 12, opacity: 0.8 }}>{tr('{n} reproducciones', { n: api.compact(p.views) })} · {api.ago(p.createdAt)}</p>
      </div>
      {/* Barra para adelantar o atrasar (2026-12-03) */}
      {active && time.total > 0 && (
        <div style={{ position: 'absolute', left: 12, right: 12, bottom: 'calc(4px + env(safe-area-inset-bottom, 0px))', display: 'flex', alignItems: 'center', gap: 8, color: '#fff', fontSize: 11.5, fontWeight: 600, textShadow: '0 1px 3px rgba(0,0,0,0.7)' }}>
          <span>{formatDuration(Math.round(time.at))}</span>
          <input type="range" min={0} max={time.total} step={0.1} value={Math.min(time.at, time.total)} aria-label={tr('Avanzar o retroceder')}
                 onPointerDown={() => setSeeking(true)} onPointerUp={() => setSeeking(false)} onTouchEnd={() => setSeeking(false)}
                 onChange={e => { const v = video.current; const s = Number(e.target.value); if (v) v.currentTime = s; setTime(x => ({ ...x, at: s })); }}
                 style={{ flex: 1, accentColor: RED, height: 4, cursor: 'pointer' }} />
          <span>{formatDuration(Math.round(time.total))}</span>
        </div>
      )}
    </div>
  );
}

/** Comentarios de una publicación (o de otra cosa con `source`: { list(id), add(id, text), remove(id, comment) }, p. ej. una grabación) */
const POST_COMMENTS = { list: api.comments, add: api.addComment, remove: (_id, c) => api.deleteComment(c.id) };
export function CommentsSheet({ S, post, onClose, onCount, onOpenChannel, toast, source = POST_COMMENTS }) {
  const [list, setList] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    source.list(post.id).then(d => setList(d.comments)).catch(e => { setList([]); toast?.(e.message); });
  }, [post.id]); // eslint-disable-line
  const send = async () => {
    const t = text.trim();
    if (!t || busy) return;
    setBusy(true);
    try { const r = await source.add(post.id, t); setList(l => [...(l || []), r.comment]); setText(''); onCount?.(r.comments); }
    catch (e) { toast?.(e.message); }
    finally { setBusy(false); }
  };
  const remove = async (c) => {
    try { await source.remove(post.id, c); setList(l => { const n = l.filter(x => x.id !== c.id); onCount?.(n.length); return n; }); }
    catch (e) { toast?.(e.message); }
  };
  return (
    <Sheet S={S} onClose={onClose} title={tr('Comentarios')} full
      footer={post.allowComments === false
        ? <p style={{ margin: 0, padding: '14px 16px', borderTop: `1px solid ${S.border}`, color: S.muted, fontSize: 14, textAlign: 'center' }}>{tr('Los comentarios están desactivados')}</p>
        : <div style={{ display: 'flex', gap: 8, padding: '10px 12px', borderTop: `1px solid ${S.border}` }}>
          <input value={text} onChange={e => setText(e.target.value)} onKeyDown={e => e.key === 'Enter' && send()} maxLength={500}
                 placeholder={tr('Escribe un comentario…')} style={{ flex: 1, minWidth: 0, padding: '12px 16px', borderRadius: 999, border: `1px solid ${S.border}`, background: S.chip, color: S.text, fontSize: 15, outline: 'none' }} />
          <button onClick={send} disabled={!text.trim() || busy} aria-label={tr('Enviar')} style={{ width: 46, height: 46, flexShrink: 0, borderRadius: '50%', border: 'none', background: S.red, color: '#fff', cursor: 'pointer', opacity: text.trim() ? 1 : 0.5, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <Icon name="send" size={20} color="#fff" />
          </button>
        </div>
      }>
      {list === null && <p style={{ padding: 20, color: S.muted }}>{tr('Cargando…')}</p>}
      {list?.length === 0 && <p style={{ padding: 24, color: S.muted, textAlign: 'center' }}>{tr('Sé el primero en comentar')}</p>}
      {list?.map(c => (
        <div key={c.id} style={{ display: 'flex', gap: 10, padding: '12px 16px' }}>
          <ChannelAvatar author={c.author} size={36} onClick={() => { onClose(); onOpenChannel?.(c.author?.userId); }} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <span style={{ fontWeight: 800, fontSize: 13.5 }}>{c.author?.name}</span>
              {c.author?.verified && <Verified size={14} />}
              <span style={{ fontSize: 12, color: S.muted }}>{api.ago(c.createdAt)}</span>
            </div>
            <p style={{ margin: '2px 0 0', fontSize: 14.5, lineHeight: 1.4, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>{c.text}</p>
          </div>
          {c.canDelete && <button onClick={() => remove(c)} aria-label={tr('Borrar comentario')} style={{ background: 'none', border: 'none', color: S.muted, cursor: 'pointer', alignSelf: 'flex-start' }}><Icon name="trash" size={17} /></button>}
        </div>
      ))}
    </Sheet>
  );
}

export const chip = (S, on) => ({ border: on ? '1px solid transparent' : `1px solid ${S.border}`, background: on ? S.red : S.surface, color: on ? '#fff' : S.text, borderRadius: 999,
                                  padding: '7px 13px', fontSize: 13, fontWeight: 700, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
                                  boxShadow: on ? '0 4px 12px rgba(240,23,75,0.3)' : 'none' });

/** Avisos de Social */
export function NotificationsSheet({ S, onClose, onOpenChannel, onOpenPost, onOpenLive }) {
  const [list, setList] = useState(null);
  useEffect(() => {
    api.notifications().then(d => { setList(d.notifications); if (d.unread) api.readNotifications().catch(() => {}); }).catch(() => setList([]));
  }, []);
  const TEXT = { follow: tr('ha empezado a seguirte'), like: tr('le ha gustado tu publicación'), comment: tr('ha comentado tu publicación'),
                 post: tr('ha publicado algo nuevo'), live: tr('está en directo') };
  const open = (n) => {
    onClose();
    if (n.type === 'follow') onOpenChannel?.(n.fromId);
    else if (n.type === 'live') onOpenLive?.(n.directoId);
    else if (n.postId) onOpenPost?.(n.postId);
  };
  return (
    <Sheet S={S} onClose={onClose} title={tr('Avisos')} full>
      {list === null && <p style={{ padding: 20, color: S.muted }}>{tr('Cargando…')}</p>}
      {list?.length === 0 && <p style={{ padding: 30, textAlign: 'center', color: S.muted }}>{tr('Aquí verás quién te sigue, le gusta o comenta lo tuyo')}</p>}
      {list?.map(n => (
        <button key={n.id} onClick={() => open(n)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 16px', border: 'none', textAlign: 'left',
                 background: n.read ? 'transparent' : S.redSoft, borderBottom: `1px solid ${S.border}`, color: S.text, cursor: 'pointer' }}>
          <ChannelAvatar author={n.from} size={42} />
          <span style={{ flex: 1, fontSize: 14, lineHeight: 1.35 }}>
            <b>{n.from?.name}</b> {TEXT[n.type] || ''}
            <span style={{ display: 'block', fontSize: 12, color: S.muted, marginTop: 2 }}>{api.ago(n.at)}</span>
          </span>
          {n.type === 'live' && <span style={{ background: RED, color: '#fff', fontSize: 11, fontWeight: 800, padding: '3px 8px', borderRadius: 6 }}>{tr('EN VIVO')}</span>}
        </button>
      ))}
    </Sheet>
  );
}

/** Miniatura de vídeo con duración, título y visitas (cuadrículas y filas de Explorar).
 *  viewers: 👁 espectadores de un directo · onMore: ⋮ junto al título (opciones) */
export function VideoTile({ S, thumb, duration, title, meta, onClick, width, badgeText, locked, avatar, viewers, onMore }) {
  const back = !thumb && avatar?.avatar;     // directo sin portada: su foto, difuminada
  return (
    <div style={{ width, flexShrink: 0, minWidth: 0 }}>
      <div onClick={onClick} style={{ position: 'relative', aspectRatio: '16 / 10', borderRadius: 12, overflow: 'hidden', cursor: 'pointer',
                                       background: badgeText ? 'linear-gradient(135deg,#7A1030,#F0174B 55%,#FF8A3D)' : S.chip }}>
        {(thumb || back) && <img src={thumb || back} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block',
                                       filter: locked ? 'blur(6px)' : back ? 'blur(2px) brightness(0.85)' : 'none', transform: back ? 'scale(1.08)' : 'none' }} />}
        {!thumb && !back && !badgeText && <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: S.muted }}><Icon name="play" size={30} /></span>}
        {badgeText && <span style={{ position: 'absolute', left: 6, top: 6, background: RED, color: '#fff', fontSize: 12, fontWeight: 600, padding: '3px 8px', borderRadius: 7 }}>{badgeText}</span>}
        {viewers != null && <span style={{ position: 'absolute', right: 6, top: 6, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 12, fontWeight: 600, padding: '3px 8px',
                                           borderRadius: 7, display: 'flex', alignItems: 'center', gap: 4 }}><Icon name="eye" size={14} />{api.compact(viewers)}</span>}
        {locked && <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={28} color="#fff" /></span>}
        {avatar && <span style={{ position: 'absolute', left: 6, bottom: 6, right: 6, display: 'flex', alignItems: 'center', gap: 5, color: '#fff', fontWeight: 600, fontSize: 13,
                                  textShadow: '0 1px 3px rgba(0,0,0,0.8)', minWidth: 0 }}>
          <span style={{ border: '1.5px solid #fff', borderRadius: '50%', display: 'flex', flexShrink: 0 }}><ChannelAvatar author={avatar} size={24} /></span>
          <span style={{ whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{avatar.name}</span>{avatar.verified && <Verified size={14} />}
        </span>}
        {duration ? <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 12.5, fontWeight: 600, padding: '2px 7px', borderRadius: 6 }}>{formatDuration(duration)}</span> : null}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 2, marginTop: 6 }}>
        <div onClick={onClick} style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
          <p style={{ margin: 0, fontSize: 13, fontWeight: 500, color: S.text, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title || tr('Vídeo')}</p>
          {meta && <p style={{ margin: '2px 0 0', fontSize: 12, color: S.time, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{meta}</p>}
        </div>
        {onMore && <button onClick={onMore} aria-label={tr('Opciones')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: '0 0 0 2px', flexShrink: 0, display: 'flex' }}>
          <Icon name="dots" size={18} stroke={3} />
        </button>}
      </div>
    </div>
  );
}

/** Una publicación sola a pantalla completa (enlace, aviso, foto de Explorar, del buscador o de un canal) */
export function PostDetail({ S, detail, onClose, cardProps }) {
  useBackClose(true, onClose);
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 620, background: S.bg, overflowY: 'auto', paddingTop: 'var(--sat, 0px)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', position: 'sticky', top: 0, background: S.surface, zIndex: 2, borderBottom: `1px solid ${S.border}` }}>
        <button onClick={onClose} aria-label={tr('Atrás')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer' }}><Icon name="back" size={26} /></button>
        <p style={{ margin: 0, fontWeight: 800, fontSize: 17 }}>{tr('Publicación')}</p>
      </div>
      <PostCard post={detail.post} author={detail.authors?.[detail.post.userId]} {...cardProps} />
    </div>
  );
}

export function PhotoTile({ S, post, onClick, width, ratio = '1 / 1' }) {
  const m = post.media[0];
  return (
    <div onClick={onClick} style={{ width, flexShrink: 0, position: 'relative', aspectRatio: ratio, borderRadius: 12, overflow: 'hidden', background: S.chip, cursor: 'pointer' }}>
      <img src={m.thumb || m.url} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
      {post.media.length > 1 && <span style={{ position: 'absolute', right: 6, top: 6 }}><Icon name="grid" size={16} color="#fff" /></span>}
    </div>
  );
}
