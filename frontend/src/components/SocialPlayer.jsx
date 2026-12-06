/**
 * Reproductor de grabaciones de directos (Social, 2026-12-02): vista normal con "Más directos" debajo y pantalla completa.
 *   · Vista normal: vídeo arriba (−10 s · pausa · +10 s, barra de tiempo y ⛶), canal con Seguir, me gusta, comentarios,
 *     compartir y ⋮; debajo "Más directos": los que están en vivo y el resto de grabaciones de la lista.
 *   · Pantalla completa: el vídeo entero con me gusta, comentarios, compartir y ⋮ a la derecha y los controles abajo.
 * Solo llega el enlace del vídeo si se puede ver (de pago: con pase → PaySheet). Me gusta y comentarios los comprueba el servidor.
 */
import React, { useState, useEffect, useRef, useCallback } from 'react';
import { useBackClose } from '../utils/backHandler';
import { useAuthStore } from '../store/authStore';
import * as social from '../utils/social';
import { listRecordings, countView, formatDuration, formatMoney, likeRecording, recordingComments, addRecordingComment, deleteRecordingComment } from '../utils/directos';
import { PaySheet } from './LivePay';
import { Icon, ChannelAvatar, CommentsSheet, Sheet, shareText, RED } from './SocialUI.jsx';
import { tr } from '../i18n';

const REC_COMMENTS = {
  list: (id) => recordingComments(id),
  add: (id, text) => addRecordingComment(id, text),
  remove: (id, c) => deleteRecordingComment(id, c.id),
};
const pad = (n) => String(Math.floor(n)).padStart(2, '0');
/** 754 → "00:12:34" */
const clock = (s) => { const v = Math.max(0, Math.floor(s || 0)); return `${pad(v / 3600)}:${pad((v % 3600) / 60)}:${pad(v % 60)}`; };

export function RecordingPlayer({ S, list, index = 0, lives = [], toast, onClose, onOpenChannel, onOpenLive, onChanged }) {
  const { user } = useAuthStore();
  const [items, setItems] = useState(list);
  const [idx, setIdx] = useState(Math.max(0, index));
  const [full, setFull] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [time, setTime] = useState(0);
  const [dur, setDur] = useState(0);
  const [controls, setControls] = useState(true);
  const [paying, setPaying] = useState(null);
  const [commentsFor, setCommentsFor] = useState(null);
  const [menu, setMenu] = useState(false);
  const [follow, setFollow] = useState({});        // ownerId → true (seguido en esta pantalla)
  const video = useRef(null);
  const listRef = useRef(null);   // lista "Más directos" (lo único que se desplaza)
  const hideTimer = useRef(null);
  const counted = useRef(new Set());
  const r = items[idx];

  useBackClose(true, () => (full ? setFull(false) : onClose()));

  const update = useCallback((rec) => {
    setItems(l => l.map(x => (x.id === rec.id ? { ...x, ...rec } : x)));
    onChanged?.(rec);
  }, [onChanged]);

  // Controles: se ven al tocar y se esconden solos mientras se reproduce
  const poke = useCallback(() => {
    setControls(true);
    clearTimeout(hideTimer.current);
    hideTimer.current = setTimeout(() => setControls(false), 3000);
  }, []);
  useEffect(() => () => clearTimeout(hideTimer.current), []);
  useEffect(() => { setTime(0); setDur(r?.duration || 0); setPlaying(false); setControls(true); }, [r?.id]); // eslint-disable-line

  if (!r) return null;
  const toggle = () => {
    const v = video.current;
    if (!v) return;
    if (v.paused) v.play().catch(() => {}); else v.pause();
    poke();
  };
  const seek = (d) => { const v = video.current; if (v) { v.currentTime = Math.max(0, Math.min((v.duration || dur) - 0.2, v.currentTime + d)); } poke(); };
  const onPlay = () => {
    setPlaying(true);
    poke();
    if (!counted.current.has(r.id)) { counted.current.add(r.id); countView(r.id); }
  };
  const like = async () => {
    const on = !r.liked;
    update({ id: r.id, liked: on, likes: Math.max(0, (r.likes || 0) + (on ? 1 : -1)) });
    try { const d = await likeRecording(r.id, on); update({ id: r.id, liked: d.liked, likes: d.likes }); }
    catch (e) { update({ id: r.id, liked: !on, likes: r.likes || 0 }); toast?.(e.message); }
  };
  const share = async () => {
    const res = await shareText(`${r.title || tr('Directo')} — ${r.ownerName}\nhttps://oldface.app/social/canal/${encodeURIComponent(r.ownerId)}`);
    if (res === 'copied') toast?.(tr('Enlace copiado'));
  };
  const followOwner = async () => {
    try { await social.follow(r.ownerId); setFollow(f => ({ ...f, [r.ownerId]: true })); toast?.(tr('Ahora sigues a {name}', { name: r.ownerName })); }
    catch (e) { toast?.(e.message); }
  };
  const unlocked = async () => {
    const rec = paying;
    setPaying(null);
    try { const { recordings: fresh = [] } = await listRecordings(rec.ownerId); const x = fresh.find(y => y.id === rec.id); if (x) update(x); }
    catch { /* se verá al volver a entrar */ }
  };
  const canFollow = r.ownerId !== user?.id && !r.ownerFollowed && !follow[r.ownerId];
  const others = items.map((x, i) => ({ x, i })).filter(o => o.i !== idx);
  const pct = dur ? Math.min(100, (time / dur) * 100) : 0;

  const videoEl = r.locked || !r.url ? (
    <div style={{ position: 'absolute', inset: 0, background: r.poster ? `#000 url("${r.poster}") center/cover` : '#000', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 10 }}>
      <span style={{ position: 'absolute', inset: 0, backdropFilter: 'blur(10px)', WebkitBackdropFilter: 'blur(10px)', background: 'rgba(0,0,0,0.35)' }} />
      <span style={{ position: 'relative', display: 'flex' }}><Icon name="lock" size={34} color="#fff" /></span>
      {r.locked && <button onClick={() => setPaying(r)} style={{ position: 'relative', background: RED, color: '#fff', border: 'none', borderRadius: 999, padding: '10px 20px', fontWeight: 700, fontSize: 14, cursor: 'pointer' }}>
        {tr('Ver por {p0}', { p0: formatMoney(r.price) })}</button>}
    </div>
  ) : (
    <video key={r.id} ref={video} src={r.url} poster={r.poster || undefined} autoPlay playsInline preload="auto"
           onPlay={onPlay} onPause={() => { setPlaying(false); setControls(true); }} onEnded={() => { setPlaying(false); setControls(true); }}
           onTimeUpdate={e => setTime(e.currentTarget.currentTime)} onLoadedMetadata={e => setDur(e.currentTarget.duration || r.duration || 0)}
           onClick={poke} style={{ position: 'absolute', inset: 0, width: '100%', height: '100%', objectFit: 'contain', background: '#000' }} />
  );
  const roundCtl = (size, children, onClick, label) => (
    <button onClick={(e) => { e.stopPropagation(); onClick(); }} aria-label={label} style={{ width: size, height: size, borderRadius: '50%', border: 'none', cursor: 'pointer', color: '#fff',
             background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>{children}</button>
  );
  const centerControls = !r.locked && r.url && (controls || !playing) && (
    <div style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: full ? 40 : 34, pointerEvents: 'none' }}>
      <span style={{ pointerEvents: 'auto' }}>{roundCtl(46, <Skip back />, () => seek(-10), tr('Atrás 10 segundos'))}</span>
      <span style={{ pointerEvents: 'auto' }}>{roundCtl(62, playing ? <PauseIcon /> : <Icon name="play" size={26} color="#fff" fill="#fff" />, toggle, playing ? tr('Pausa') : tr('Reproducir'))}</span>
      <span style={{ pointerEvents: 'auto' }}>{roundCtl(46, <Skip />, () => seek(10), tr('Adelante 10 segundos'))}</span>
    </div>
  );
  const bar = !r.locked && r.url && (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
      <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap' }}>{clock(time)}</span>
      <input type="range" min={0} max={Math.max(1, dur)} step={0.5} value={Math.min(time, dur || 0)} aria-label={tr('Posición del vídeo')}
             onChange={e => { const v = video.current; if (v) v.currentTime = Number(e.target.value); setTime(Number(e.target.value)); poke(); }}
             style={{ flex: 1, accentColor: RED, height: 4, background: `linear-gradient(90deg, ${RED} ${pct}%, rgba(255,255,255,0.35) ${pct}%)`, borderRadius: 4, appearance: 'none', WebkitAppearance: 'none', cursor: 'pointer' }} />
      <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums', whiteSpace: 'nowrap', opacity: 0.85 }}>{clock(dur)}</span>
      <button onClick={() => { setFull(f => !f); poke(); }} aria-label={full ? tr('Salir de pantalla completa') : tr('Pantalla completa')}
              style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 0, display: 'flex' }}><FullIcon exit={full} /></button>
    </div>
  );
  const views = <span style={{ position: 'absolute', right: 10, top: 10, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 12.5, fontWeight: 600, padding: '4px 9px', borderRadius: 8,
                               display: 'flex', alignItems: 'center', gap: 5, zIndex: 2 }}><Icon name="eye" size={14} />{social.compact(r.views || 0)}</span>;
  const sheets = (
    <>
      {commentsFor && <CommentsSheet S={S} post={commentsFor} toast={toast} source={REC_COMMENTS} onClose={() => setCommentsFor(null)}
        onOpenChannel={(uid) => { setCommentsFor(null); onOpenChannel?.(uid); }} onCount={(n) => update({ id: commentsFor.id, comments: n })} />}
      {menu && (
        <Sheet S={S} onClose={() => setMenu(false)} title={r.title || tr('Directo')}>
          <MenuRow S={S} icon="user" text={tr('Ver canal')} onClick={() => { setMenu(false); onOpenChannel?.(r.ownerId); }} />
          <MenuRow S={S} icon="share" text={tr('Compartir')} onClick={() => { setMenu(false); share(); }} />
          {r.url && <MenuRow S={S} icon="playCircle" text={full ? tr('Salir de pantalla completa') : tr('Pantalla completa')} onClick={() => { setMenu(false); setFull(f => !f); }} />}
        </Sheet>
      )}
      {paying && <PaySheet kind="recording" id={paying.id} price={paying.price} title={paying.title} ownerName={paying.ownerName}
        onClose={() => setPaying(null)} onUnlocked={unlocked} />}
    </>
  );

  // ── Pantalla completa ──
  if (full) {
    const side = (icon, label, onClick, color = '#fff', fill = 'none') => (
      <button onClick={onClick} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: 0,
               textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}>
        <Icon name={icon} size={28} color={color} fill={fill} /><span style={{ fontSize: 12 }}>{label}</span>
      </button>
    );
    return (
      <div style={{ position: 'fixed', inset: 0, zIndex: 700, background: '#000', color: '#fff', overflow: 'hidden' }} onClick={poke}>
        {videoEl}
        <div style={{ position: 'absolute', top: 0, left: 0, right: 0, height: 120, background: 'linear-gradient(rgba(0,0,0,0.6), transparent)', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, height: 200, background: 'linear-gradient(transparent, rgba(0,0,0,0.7))', pointerEvents: 'none' }} />
        <div style={{ position: 'absolute', top: 'calc(var(--sat, 0px) + 12px)', left: 14, right: 14, display: 'flex', alignItems: 'center', gap: 10, zIndex: 3 }}>
          <ChannelAvatar author={{ name: r.ownerName, avatar: r.ownerAvatar }} size={40} ring ringBg="#000" onClick={() => onOpenChannel?.(r.ownerId)} />
          <div style={{ flex: 1, minWidth: 0, textShadow: '0 1px 3px rgba(0,0,0,0.8)' }}>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 15.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.ownerName}</p>
            <p style={{ margin: 0, fontSize: 12.5, opacity: 0.85, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</p>
          </div>
          <button onClick={(e) => { e.stopPropagation(); setFull(false); }} aria-label={tr('Cerrar')} style={{ background: 'none', border: 'none', color: '#fff', cursor: 'pointer', padding: 2, display: 'flex' }}>
            <Icon name="close" size={26} />
          </button>
        </div>
        {centerControls}
        <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', right: 12, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 110px)', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 18, zIndex: 3 }}>
          {side('heart', social.compact(r.likes || 0), like, r.liked ? RED : '#fff', r.liked ? RED : 'none')}
          {side('comment', social.compact(r.comments || 0), () => setCommentsFor(r))}
          {side('share', tr('Compartir'), share)}
          {side('dots', '', () => setMenu(true))}
        </div>
        <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', left: 14, right: 14, bottom: 'calc(env(safe-area-inset-bottom, 0px) + 18px)', zIndex: 3 }}>{bar}</div>
        {sheets}
      </div>
    );
  }

  // ── Vista normal: vídeo arriba y "Más directos" debajo ──
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 700, background: S.bg, color: S.text, overflow: 'hidden', paddingTop: 'var(--sat, 0px)', display: 'flex', flexDirection: 'column' }}>
      {/* Arriba fijo (2026-12-03): cabecera, vídeo, canal y botones; solo se desplaza la lista de debajo */}
      <div style={{ flexShrink: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 12px', background: S.surface }}>
        <button onClick={onClose} aria-label={tr('Atrás')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 2, display: 'flex' }}><Icon name="back" size={24} /></button>
        <span style={{ flex: 1 }} />
        <button onClick={share} aria-label={tr('Compartir')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', display: 'flex' }}><Icon name="share" size={22} /></button>
        <button onClick={() => setMenu(true)} aria-label={tr('Opciones')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', display: 'flex' }}><Icon name="dots" size={22} stroke={3} /></button>
      </div>
      <div onClick={poke} style={{ position: 'relative', width: '100%', aspectRatio: '16 / 10', background: '#000', color: '#fff', overflow: 'hidden' }}>
        {videoEl}
        {views}
        {centerControls}
        {(controls || !playing) && <div onClick={e => e.stopPropagation()} style={{ position: 'absolute', left: 10, right: 10, bottom: 8, zIndex: 2 }}>{bar}</div>}
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px 8px' }}>
        <ChannelAvatar author={{ name: r.ownerName, avatar: r.ownerAvatar }} size={46} ring ringBg={S.bg} onClick={() => onOpenChannel?.(r.ownerId)} />
        <div style={{ flex: 1, minWidth: 0, cursor: 'pointer' }} onClick={() => onOpenChannel?.(r.ownerId)}>
          <p style={{ margin: 0, fontWeight: 700, fontSize: 16, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.ownerName}</p>
          <p style={{ margin: 0, fontSize: 13, color: S.sub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title}</p>
        </div>
        {canFollow && <button onClick={followOwner} style={{ background: RED, color: '#fff', border: 'none', borderRadius: 999, padding: '9px 20px', fontWeight: 700, fontSize: 14, cursor: 'pointer',
                                                         boxShadow: '0 6px 16px rgba(240,23,75,0.35)' }}>{tr('Seguir')}</button>}
      </div>
      <div style={{ display: 'flex', gap: 8, padding: '2px 14px 6px', alignItems: 'center' }}>
        <button onClick={like} style={pillBtn(S)}><Icon name="heart" size={17} color={RED} fill={r.liked ? RED : 'none'} />{social.compact(r.likes || 0)}</button>
        <button onClick={() => setCommentsFor(r)} style={pillBtn(S)}><Icon name="comment" size={17} />{social.compact(r.comments || 0)}</button>
        <button onClick={share} style={pillBtn(S)}><Icon name="share" size={17} />{tr('Compartir')}</button>
        <span style={{ flex: 1 }} />
        <button onClick={() => setMenu(true)} aria-label={tr('Opciones')} style={{ ...pillBtn(S), padding: '8px 10px' }}><Icon name="dots" size={17} stroke={3} /></button>
      </div>

      <p style={{ margin: '16px 14px 8px', fontSize: 17, fontWeight: 700 }}>{tr('Más directos')}</p>
      </div>
      <div ref={listRef} style={{ flex: 1, minHeight: 0, overflowY: 'auto', WebkitOverflowScrolling: 'touch', overscrollBehavior: 'contain' }}>
      {!lives.length && !others.length && <p style={{ margin: '0 14px', color: S.muted, fontSize: 14 }}>{tr('Ahora mismo no hay más directos')}</p>}
      {lives.map(d => (
        <ListRow key={`l${d.id}`} S={S} live onClick={() => onOpenLive?.(d)} badge={tr('EN VIVO')} viewers={d.viewers}
                 thumb={d.creatorAvatar} name={d.creatorName} sub={d.title} locked={d.locked} price={d.price} />
      ))}
      {others.map(({ x, i }) => (
        <ListRow key={x.id} S={S} onClick={() => setIdx(i)} thumb={x.poster} duration={x.duration} views={x.views}
                 name={x.ownerName} sub={x.title} locked={x.locked} price={x.price} />
      ))}
      <div style={{ height: 'calc(24px + env(safe-area-inset-bottom, 0px))' }} />
      </div>
      {sheets}
    </div>
  );
}

const pillBtn = (S) => ({ display: 'flex', alignItems: 'center', gap: 6, background: S.isDark ? S.card : S.chip, color: S.text, border: `1px solid ${S.border}`, borderRadius: 999,
                          padding: '8px 14px', fontSize: 13.5, cursor: 'pointer', whiteSpace: 'nowrap' });

function MenuRow({ S, icon, text, onClick }) {
  return (
    <button onClick={onClick} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', background: 'none', border: 'none',
             borderBottom: `1px solid ${S.border}`, color: S.text, fontSize: 15, cursor: 'pointer', textAlign: 'left' }}><Icon name={icon} size={20} />{text}</button>
  );
}

/** Fila de "Más directos": miniatura 16:10 (EN VIVO y espectadores, o la duración), nombre y título */
export function ListRow({ S, onClick, thumb, badge, viewers, duration, views, name, sub, locked, price, live, onMore }) {
  return (
    <div style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '7px 14px' }}>
      <button onClick={onClick} style={{ position: 'relative', width: 132, flexShrink: 0, aspectRatio: '16 / 10', borderRadius: 10, overflow: 'hidden', border: 'none', padding: 0, cursor: 'pointer',
               background: live ? 'linear-gradient(135deg,#7A1030,#F0174B 55%,#FF8A3D)' : '#000' }}>
        {thumb && <img src={thumb} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', filter: live ? 'blur(2px) brightness(0.85)' : locked ? 'blur(6px)' : 'none' }} />}
        {!thumb && live && <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: 30 }}>{(name || '?')[0].toUpperCase()}</span>}
        {badge && <span style={{ position: 'absolute', right: 6, top: 6, background: RED, color: '#fff', fontSize: 10.5, fontWeight: 600, padding: '2px 6px', borderRadius: 5 }}>{badge}</span>}
        {viewers != null && <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(0,0,0,0.65)', color: '#fff', fontSize: 11, padding: '2px 6px', borderRadius: 5, display: 'flex', alignItems: 'center', gap: 3 }}>
          <Icon name="eye" size={12} />{social.compact(viewers)}</span>}
        {duration ? <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 11, padding: '2px 6px', borderRadius: 5 }}>{formatDuration(duration)}</span> : null}
        {locked && <span style={{ position: 'absolute', left: 6, bottom: 6, background: 'rgba(0,0,0,0.65)', color: '#fff', fontSize: 11, padding: '2px 6px', borderRadius: 5 }}>🔒 {formatMoney(price)}</span>}
      </button>
      <button onClick={onClick} style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', padding: 0, textAlign: 'left', color: S.text, cursor: 'pointer' }}>
        <span style={{ display: 'block', fontWeight: 600, fontSize: 14.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</span>
        <span style={{ display: 'block', fontSize: 12.5, color: S.sub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</span>
        {views != null && <span style={{ display: 'block', fontSize: 12, color: S.muted }}>{tr('{n} vistas', { n: social.compact(views) })}</span>}
      </button>
      {onMore && <button onClick={onMore} aria-label={tr('Opciones')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 0, display: 'flex' }}><Icon name="dots" size={18} stroke={3} /></button>}
    </div>
  );
}

function PauseIcon() {
  return <svg width="26" height="26" viewBox="0 0 24 24" fill="#fff"><rect x="6" y="4" width="4" height="16" rx="1" /><rect x="14" y="4" width="4" height="16" rx="1" /></svg>;
}
function Skip({ back = false }) {
  return (
    <svg width="30" height="30" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" style={{ transform: back ? 'scaleX(-1)' : 'none' }}>
      <path d="M20 12a8 8 0 11-2.3-5.6M20 4v4h-4" />
      <text x="12" y="15.5" textAnchor="middle" fontSize="7.5" fill="#fff" stroke="none" fontWeight="700" style={{ transform: back ? 'scaleX(-1)' : 'none', transformOrigin: '12px 12px' }}>10</text>
    </svg>
  );
}
function FullIcon({ exit = false }) {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
      <path d={exit ? 'M8 3v3a2 2 0 01-2 2H3M21 8h-3a2 2 0 01-2-2V3M3 16h3a2 2 0 012 2v3M16 21v-3a2 2 0 012-2h3' : 'M3 8V5a2 2 0 012-2h3M16 3h3a2 2 0 012 2v3M21 16v3a2 2 0 01-2 2h-3M8 21H5a2 2 0 01-2-2v-3'} />
    </svg>
  );
}

/**
 * Galería de directos (2 columnas), la de Social y la de Directo (2026-12-06, se movió aquí para usarla en las dos):
 * miniatura (EN VIVO y 👁, o duración) con la foto de quien emite; debajo nombre, título y Seguir.
 */
export function GalleryTile({ S, live, thumb, badge, viewers, duration, locked, avatar, name, sub, onClick, onFollow }) {
  return (
    <div style={{ minWidth: 0 }}>
      <div onClick={onClick} style={{ position: 'relative', aspectRatio: '16 / 11', borderRadius: 12, overflow: 'hidden', cursor: 'pointer',
                                       background: live ? 'linear-gradient(135deg,#7A1030,#F0174B 55%,#FF8A3D)' : '#000' }}>
        {thumb && <img src={thumb} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block',
                                                                  filter: locked ? 'blur(6px)' : live ? 'blur(2px) brightness(0.85)' : 'none', transform: live ? 'scale(1.08)' : 'none' }} />}
        {badge && <span style={{ position: 'absolute', left: 6, top: 6, background: RED, color: '#fff', fontSize: 11.5, fontWeight: 600, padding: '3px 7px', borderRadius: 6 }}>{badge}</span>}
        {viewers != null && <span style={{ position: 'absolute', right: 6, top: 6, background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 11.5, padding: '3px 7px', borderRadius: 6,
                                           display: 'flex', alignItems: 'center', gap: 3 }}><Icon name="eye" size={13} />{social.compact(viewers)}</span>}
        {duration ? <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 11.5, padding: '2px 6px', borderRadius: 5 }}>{formatDuration(duration)}</span> : null}
        {locked && <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Icon name="lock" size={26} color="#fff" /></span>}
        <span style={{ position: 'absolute', left: 6, bottom: 6, border: '1.5px solid #fff', borderRadius: '50%', display: 'flex' }}><ChannelAvatar author={avatar} size={26} /></span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 6 }}>
        <div onClick={onClick} style={{ flex: 1, minWidth: 0, cursor: 'pointer' }}>
          <p style={{ margin: 0, fontSize: 14, fontWeight: 600, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{name}</p>
          <p style={{ margin: 0, fontSize: 12, color: S.sub, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{sub}</p>
        </div>
        {onFollow && <button onClick={onFollow} style={{ background: RED, color: '#fff', border: 'none', borderRadius: 999, padding: '5px 11px', fontSize: 12, fontWeight: 600, cursor: 'pointer', flexShrink: 0 }}>{tr('Seguir')}</button>}
      </div>
    </div>
  );
}

export const GalleryGrid = ({ children }) => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: '14px 10px', padding: '0 14px' }}>{children}</div>
);
