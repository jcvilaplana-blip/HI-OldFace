/**
 * SocialPage — la red social de OldFace (/social).
 *   · Arriba: logo (vuelve a Para ti), buscador, avisos y mi canal. Pestañas Para ti · Reels · Siguiendo · Directos.
 *   · Historias: los estados de siempre (con su privacidad), en fila.
 *   · Para ti / Siguiendo: muro de publicaciones. Reels: vídeos verticales a pantalla completa.
 *   · Directos: galería "Todos los directos" (En vivo ahora · Grabaciones, con Seguir); las grabaciones se abren en
 *     RecordingPlayer (SocialPlayer.jsx: vídeo con controles, "Más directos" debajo y pantalla completa).
 *   · Explorar (barra de abajo): categorías, en vivo, grabaciones, vídeos y fotos, cada uno con Público / Privado.
 * Público = cualquier usuario de OldFace · Privado = de mis contactos. Todo lo filtra el servidor.
 * /social?post=ID abre una publicación (enlaces compartidos y avisos).
 */
import React, { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { useThemeStore, DARK, LIGHT } from '../store/themeStore';
import { useBackClose } from '../utils/backHandler';
import { onRtc } from '../utils/rtcClient';
import * as api from '../utils/social';
import { listDirectos, listRecordings, formatDuration } from '../utils/directos';
import StatusList from '../components/StatusList.jsx';
import { RecordingPlayer, GalleryTile, GalleryGrid } from '../components/SocialPlayer.jsx';
import { PaySheet } from '../components/LivePay';
import {
  useSocialTheme, useToast, Toast, Icon, ChannelAvatar, Verified, Segmented, BottomBar, PostCard, PostMenu, MediaViewer,
  ReelsViewer, CommentsSheet, NotificationsSheet, VideoTile, PhotoTile, PostDetail, Sheet, postTitle, chip, shareText, RED, SocialLogo,
} from '../components/SocialUI.jsx';
import { PublishScreen } from '../components/SocialComposer.jsx';
import { MyZoneSheet, ZoneBanner } from '../components/SocialZone.jsx';
import { tr } from '../i18n';

const EMPTY = { posts: [], authors: {}, next: 0, loading: false, loaded: false };
const ZONE_HIDE = 'oldface-social-zone-hide';   // hasta cuándo no se enseña el aviso de la ubicación
const SCOPES = [{ id: 'public', label: tr('Público') }, { id: 'contacts', label: tr('Privado') }];

export default function SocialPage() {
  const S = useSocialTheme();
  const navigate = useNavigate();
  const location = useLocation();
  const { user } = useAuthStore();
  const { isDark } = useThemeStore();
  const T = isDark ? DARK : LIGHT;
  const [toastText, toast] = useToast();

  const [view, setView] = useState(new URLSearchParams(location.search).get('view') === 'explore' ? 'explore' : 'home');
  const [tab, setTab] = useState('foryou');            // foryou | following | directos
  const [me, setMe] = useState(null);
  const [lists, setLists] = useState({ foryou: EMPTY, following: EMPTY });

  // Hojas y visores
  const [composer, setComposer] = useState(false);
  const [commentsFor, setCommentsFor] = useState(null);
  const [menuFor, setMenuFor] = useState(null);
  const [media, setMedia] = useState(null);             // { post, index }
  const [reels, setReels] = useState(null);             // { posts, authors, index }
  const [notesOpen, setNotesOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [detail, setDetail] = useState(null);           // { post, authors }
  const [extraAuthors, setExtraAuthors] = useState({}); // autores de Explorar (menú ⋮ de un vídeo)
  const [storySignal, setStorySignal] = useState(0);    // Publicar → Historia abre el creador de estados

  // Atrás desde Explorar, Siguiendo o Directos → Para ti (2026-12-03)
  useBackClose(view === 'explore' || tab !== 'foryou', () => { setView('home'); setTab('foryou'); });
  const scroller = useRef(null);
  const goHome = () => { setView('home'); setTab('foryou'); scroller.current?.scrollTo({ top: 0, behavior: 'smooth' }); };
  const newStory = useCallback(() => { setView('home'); setTab('foryou'); setStorySignal(n => n + 1); }, []);
  // Desde Mi canal: Publicar → Historia, Buscar y Avisos llegan aquí con { story | search | notes: true }
  useEffect(() => {
    const st = location.state;
    if (!st) return;
    if (st.publish) setComposer(true);   // Mi canal → Publicar → Historia: debajo queda Publicar
    if (st.story) newStory();
    if (st.search) setSearchOpen(true);
    if (st.notes) { setNotesOpen(true); setMe(m => (m ? { ...m, unread: 0 } : m)); }
    navigate(location.pathname + location.search, { replace: true, state: null });
  }, [location.state]); // eslint-disable-line

  const openChannel = useCallback((uid) => uid && navigate(`/social/canal/${encodeURIComponent(uid)}`, { state: { fromSocial: true } }), [navigate]);
  const openLive = useCallback((id) => id && navigate(`/directo/${encodeURIComponent(id)}/live`), [navigate]);

  // Mi canal (se crea la primera vez) y avisos sin leer
  const loadMe = useCallback(() => api.getMe().then(setMe).catch(e => toast(e.message)), [toast]);
  useEffect(() => { loadMe(); }, [loadMe]);
  useEffect(() => onRtc('social:notification', (d) => setMe(m => (m ? { ...m, unread: d?.unread ?? (m.unread || 0) + 1 } : m))), []);

  // Enlace a una publicación
  const openPost = useCallback(async (id) => {
    try { const d = await api.getPost(id); setDetail(d); } catch (e) { toast(e.message); }
  }, [toast]);
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('post');
    if (id) openPost(id);
  }, [location.search, openPost]);

  // ── Muro ──
  const listsRef = useRef(lists);
  listsRef.current = lists;
  const load = useCallback(async (which, reset = false) => {
    const page = reset ? 0 : listsRef.current[which].next ?? 0;
    setLists(l => ({ ...l, [which]: { ...l[which], loading: true } }));
    try {
      const d = await api.feed(which, page);
      setLists(l => {
        const prev = reset ? EMPTY : l[which];
        const seen = new Set(prev.posts.map(p => p.id));
        return { ...l, [which]: { posts: [...prev.posts, ...d.posts.filter(p => !seen.has(p.id))], authors: { ...prev.authors, ...d.authors },
                                  next: d.next, loading: false, loaded: true } };
      });
    } catch (e) {
      toast(e.message);
      // next: null → no se vuelve a pedir sola en bucle (se reintenta al cambiar de pestaña o al volver a entrar)
      setLists(l => ({ ...l, [which]: { ...l[which], loading: false, loaded: !!l[which].posts.length, next: null } }));
    }
  }, [toast]);
  useEffect(() => { if ((tab === 'foryou' || tab === 'following') && !lists[tab].loaded) load(tab, true); }, [tab]); // eslint-disable-line

  // ── Publicaciones nuevas al momento (2026-12-07) ──
  // El servidor avisa ('social:new') a seguidores y contactos que pueden verla. Arriba del todo se cargan solas; si
  // estoy más abajo leyendo, sale "Nuevas publicaciones" para no mover lo que miro. Al volver a la app, lo mismo.
  const [fresh, setFresh] = useState(false);
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const refreshFeed = useCallback(() => {
    setFresh(false);
    const which = tabRef.current === 'following' ? 'following' : 'foryou';
    // La otra lista se vuelve a pedir cuando se abra
    setLists(l => ({ ...l, [which === 'foryou' ? 'following' : 'foryou']: { ...l[which === 'foryou' ? 'following' : 'foryou'], loaded: false } }));
    load(which, true);
    scroller.current?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [load]);
  const newPosts = useCallback(() => {
    if ((scroller.current?.scrollTop || 0) < 80 && tabRef.current !== 'directos') refreshFeed();
    else setFresh(true);
  }, [refreshFeed]);
  useEffect(() => onRtc('social:new', newPosts), [newPosts]);

  // ── Mi zona (2026-12-17): para ver lo publicado solo para mi país, provincia o municipio ──
  const [zoneBusy, setZoneBusy] = useState(false);
  const [zoneChecked, setZoneChecked] = useState(false);   // el aviso no sale hasta saber si el GPS ya la ha dado
  const [zonePick, setZonePick] = useState(false);
  const [zoneHidden, setZoneHidden] = useState(() => { try { return Date.now() < Number(localStorage.getItem(ZONE_HIDE) || 0); } catch { return false; } });
  const zoneReady = useRef(false);
  const applyZone = useCallback((zone, before) => {
    setMe(m => (m ? { ...m, zone } : m));
    if (api.zoneLabel(zone) !== api.zoneLabel(before)) newPosts();   // ha cambiado lo que puedo ver
  }, [newPosts]);
  useEffect(() => {
    if (!me || zoneReady.current) return;
    zoneReady.current = true;
    api.refreshMyZone(me.zone).then(z => { if (z !== me.zone) applyZone(z, me.zone); }).catch(() => {}).finally(() => setZoneChecked(true));
  }, [me, applyZone]);
  const activateZone = async () => {
    setZoneBusy(true);
    try { applyZone(await api.saveZoneHere(), me?.zone); } catch (e) { toast(e.message); } finally { setZoneBusy(false); }
  };
  const hideZoneBanner = () => {
    setZoneHidden(true);
    try { localStorage.setItem(ZONE_HIDE, String(Date.now() + 7 * 86_400_000)); } catch { /* sin almacenamiento */ }
  };
  useEffect(() => {
    let hiddenAt = 0;
    const onVis = () => {
      if (document.hidden) { hiddenAt = Date.now(); return; }
      if (!hiddenAt || Date.now() - hiddenAt < 20_000 || tabRef.current === 'directos') return;
      const which = tabRef.current === 'following' ? 'following' : 'foryou';
      // Solo si de verdad hay algo nuevo arriba
      api.feed(which, 0).then(d => {
        const have = new Set(listsRef.current[which].posts.map(p => p.id));
        if (d.posts.some(p => !have.has(p.id))) newPosts();
      }).catch(() => {});
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [newPosts]);

  const replacePost = useCallback((p) => setLists(l => Object.fromEntries(Object.entries(l).map(([k, v]) =>
    [k, { ...v, posts: v.posts.map(x => (x.id === p.id ? { ...x, ...p } : x)) }]))), []);
  const removePost = useCallback((id) => setLists(l => Object.fromEntries(Object.entries(l).map(([k, v]) =>
    [k, { ...v, posts: v.posts.filter(x => x.id !== id) }]))), []);
  const removeAuthor = useCallback((uid) => setLists(l => Object.fromEntries(Object.entries(l).map(([k, v]) =>
    [k, { ...v, posts: v.posts.filter(x => x.userId !== uid) }]))), []);

  const openReels = async () => {
    try {
      const d = await api.feed('reels');
      setReels({ posts: d.posts, authors: d.authors, index: 0 });
    } catch (e) { toast(e.message); }
  };
  const openVideo = (p, list, authors) => {
    const vids = list.filter(x => x.media?.[0]?.type === 'video');
    setReels({ posts: vids, authors, index: Math.max(0, vids.findIndex(x => x.id === p.id)) });
  };

  const current = lists[tab] || EMPTY;
  const cardProps = (authors, list) => ({
    S, toast, onOpenChannel: openChannel, onChanged: replacePost, onMenu: setMenuFor, onOpenComments: setCommentsFor,
    onOpenMedia: (post, index) => setMedia({ post, index }), onOpenVideo: (post) => openVideo(post, list, authors),
  });
  const authorsAll = useMemo(() => ({ ...lists.foryou.authors, ...lists.following.authors, ...(detail?.authors || {}), ...(reels?.authors || {}), ...extraAuthors }),
    [lists, detail, reels, extraAuthors]);

  // Cargar más al llegar al final
  const sentinel = useRef(null);
  useEffect(() => {
    const el = sentinel.current;
    if (!el || view !== 'home' || tab === 'directos') return undefined;
    const io = new IntersectionObserver((entries) => {
      if (entries[0].isIntersecting && current.next != null && !current.loading && current.loaded) load(tab);
    }, { rootMargin: '600px' });
    io.observe(el);
    return () => io.disconnect();
  }, [view, tab, current.next, current.loading, current.loaded, load]);

  return (
    <div ref={scroller} style={{ height: '100dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch', background: S.bg, color: S.text, paddingBottom: 'calc(92px + env(safe-area-inset-bottom, 0px))', '--social-bg': S.bg }}>
      {/* Cabecera */}
      <div style={{ position: 'sticky', top: 0, zIndex: 50, background: S.surface, paddingTop: 'var(--sat, 0px)', borderBottom: `1px solid ${S.border}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px 4px' }}>
          <SocialLogo S={S} subtitle={tr('Tu red social y directos')} onClick={goHome} />
          <div style={{ flex: 1 }} />
          <RoundIcon S={S} label={tr('Buscar')} onClick={() => setSearchOpen(true)}><Icon name="search" size={21} /></RoundIcon>
          <RoundIcon S={S} label={tr('Avisos')} onClick={() => { setNotesOpen(true); setMe(m => (m ? { ...m, unread: 0 } : m)); }}>
            <Icon name="bell" size={21} />
            {me?.unread > 0 && <span style={{ position: 'absolute', top: 6, right: 7, minWidth: 9, height: 9, borderRadius: 9, background: RED, border: `2px solid ${S.surface}` }} />}
          </RoundIcon>
          <button onClick={() => openChannel(user?.id)} aria-label={tr('Mi canal')} style={{ background: 'none', border: 'none', padding: 0, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 1 }}>
            <span style={{ position: 'relative', display: 'flex' }}>
              <ChannelAvatar author={me ? { ...me, avatar: me.avatar || user?.avatar || null } : { name: user?.name }} size={46} ring ringBg={S.surface} />
              <span style={{ position: 'absolute', right: -3, bottom: -2, width: 19, height: 19, borderRadius: '50%', background: RED, color: '#fff',
                             border: `2px solid ${S.surface}`, display: 'flex', alignItems: 'center', justifyContent: 'center', boxSizing: 'content-box' }}>
                <Icon name="video" size={10} fill="#fff" stroke={1.5} />
              </span>
            </span>
            <span style={{ fontSize: 10.5, color: S.sub, fontWeight: 700 }}>{tr('Tú')}</span>
          </button>
        </div>
        <div style={{ display: 'flex', padding: '0 4px' }}>
          {[['foryou', 'home', tr('Para ti')], ['reels', 'reels', tr('Reels')], ['following', 'users', tr('Siguiendo')], ['directos', 'live', tr('Directos')]].map(([id, icon, text]) => {
            const on = view === 'home' && tab === id;
            return (
              <button key={id} onClick={() => { setView('home'); if (id === 'reels') openReels(); else setTab(id); }}
                      style={{ flex: 1, background: 'none', border: 'none', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6,
                               padding: '10px 2px 11px', color: on ? S.red : S.text, fontWeight: on ? 800 : 600, fontSize: 14, position: 'relative' }}>
                <Icon name={icon} size={19} fill={on && id === 'foryou' ? S.red : 'none'} />{text}
                {on && <span style={{ position: 'absolute', bottom: 0, left: '12%', right: '12%', height: 3, borderRadius: 3, background: S.red }} />}
              </button>
            );
          })}
        </div>
      </div>

      {me && !me.zone && !zoneHidden && zoneChecked && !(view === 'home' && tab === 'directos') && (
        <ZoneBanner S={S} busy={zoneBusy} onActivate={activateZone} onChoose={() => setZonePick(true)} onDismiss={hideZoneBanner} />
      )}

      {view === 'home' && tab !== 'directos' && (
        <>
          {fresh && (
            <div style={{ position: 'sticky', top: 'calc(var(--sat, 0px) + 124px)', zIndex: 45, height: 0, display: 'flex', justifyContent: 'center' }}>
              <button onClick={refreshFeed} style={{ marginTop: 10, background: RED, color: '#fff', border: 'none', borderRadius: 20, padding: '8px 16px',
                       fontWeight: 800, fontSize: 13.5, boxShadow: '0 4px 14px rgba(0,0,0,0.25)', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 6 }}>
                ↑ {tr('Nuevas publicaciones')}
              </button>
            </div>
          )}
          <div style={{ background: S.surface, borderBottom: `1px solid ${S.border}`, padding: '10px 0 8px' }}>
            <StatusList row user={user} T={T} isDark={isDark} accent={RED} createSignal={storySignal} onCreateHandled={() => setStorySignal(0)} />
          </div>
          {current.posts.map(p => (
            <PostCard key={p.id} post={p} author={current.authors[p.userId]} {...cardProps(current.authors, current.posts)} />
          ))}
          {current.loaded && !current.posts.length && (
            <Empty S={S} icon={tab === 'following' ? 'users' : 'image'}
              title={tab === 'following' ? tr('Todavía no sigues a nadie') : tr('Aún no hay publicaciones')}
              text={tab === 'following' ? tr('Busca canales en Explorar y pulsa Seguir para ver aquí lo que publican.') : tr('Sé el primero: pulsa Publicar y comparte una foto o un vídeo.')}
              action={tab === 'following' ? [tr('Explorar'), () => setView('explore')] : [tr('Publicar'), () => setComposer(true)]} />
          )}
          {current.loading && <p style={{ textAlign: 'center', color: S.muted, padding: 20 }}>{tr('Cargando…')}</p>}
          <div ref={sentinel} style={{ height: 1 }} />
        </>
      )}

      {view === 'home' && tab === 'directos' && <DirectosTab S={S} me={user?.id} toast={toast} onOpenChannel={openChannel} onOpenLive={openLive} onGoDirecto={() => navigate('/directo')} />}

      {view === 'explore' && (
        <ExploreView S={S} toast={toast}
          stories={<div style={{ background: S.surface, borderBottom: `1px solid ${S.border}`, padding: '10px 0 8px' }}><StatusList row user={user} T={T} isDark={isDark} accent={RED} /></div>}
onOpenChannel={openChannel} onOpenLive={openLive}
          onOpenPost={(post, authors) => setDetail({ post, authors })}
          onOpenVideo={(post, list, authors) => openVideo(post, list, authors)}
          onSeeDirectos={() => { setView('home'); setTab('directos'); }}
          onMenu={(post, authors) => { setExtraAuthors(a => ({ ...a, ...authors })); setMenuFor(post); }} />
      )}

      {/* "Inicio" solo en Publicar (y en Mi canal); en Para ti y Explorar no (2026-12-06) */}
      <BottomBar S={S} active={composer ? 'publish' : view === 'explore' ? 'explore' : null}
        onHome={composer ? () => { setComposer(false); goHome(); } : undefined}
        onExplore={() => { setComposer(false); setView('explore'); }} onPublish={() => setComposer(true)}
        onMessages={() => navigate('/')} onChannel={() => openChannel(user?.id)} />

      {composer && <PublishScreen S={S} toast={toast} unread={me?.unread || 0} onClose={() => setComposer(false)} onStory={newStory}
        onSearch={() => setSearchOpen(true)} onNotes={() => { setNotesOpen(true); setMe(m => (m ? { ...m, unread: 0 } : m)); }}
        onPosted={(post, authors) => setLists(l => ({ ...l, foryou: { ...l.foryou, posts: [post, ...l.foryou.posts], authors: { ...l.foryou.authors, ...authors } } }))} />}
      {zonePick && <MyZoneSheet S={S} value={me?.zone} toast={toast} onClose={() => setZonePick(false)} onSaved={(z) => applyZone(z, me?.zone)} />}
      {commentsFor && <CommentsSheet S={S} post={commentsFor} toast={toast} onClose={() => setCommentsFor(null)} onOpenChannel={openChannel}
        onCount={(n) => replacePost({ id: commentsFor.id, comments: n })} />}
      {menuFor && <PostMenu S={S} post={menuFor} author={authorsAll[menuFor.userId]} toast={toast} onClose={() => setMenuFor(null)}
        onChanged={(p) => { replacePost(p); if (detail?.post.id === p.id) setDetail(d => ({ ...d, post: { ...d.post, ...p } })); }}
        onDeleted={(id) => { removePost(id); if (detail?.post.id === id) setDetail(null); }}
        onBlocked={(uid) => { removeAuthor(uid); setDetail(null); }} onOpenChannel={openChannel} />}
      {media && <MediaViewer post={media.post} start={media.index} onClose={() => setMedia(null)} />}
      {reels && <ReelsViewer posts={reels.posts} authors={reels.authors} startIndex={reels.index} toast={toast} onClose={() => setReels(null)}
        onOpenChannel={(uid) => { setReels(null); openChannel(uid); }} onOpenComments={setCommentsFor} onChanged={replacePost}
        emptyText={tr('Todavía no hay vídeos. ¡Publica el primero!')} />}
      {notesOpen && <NotificationsSheet S={S} onClose={() => setNotesOpen(false)} onOpenChannel={openChannel} onOpenPost={openPost} onOpenLive={openLive} />}
      {searchOpen && <SearchOverlay S={S} toast={toast} onClose={() => setSearchOpen(false)} onOpenChannel={openChannel}
        onOpenPost={(post, authors) => setDetail({ post, authors })} />}
      {detail && <PostDetail S={S} detail={detail} onClose={() => { setDetail(null); if (location.search.includes('post=')) navigate('/social', { replace: true }); }}
        cardProps={cardProps(detail.authors, [detail.post])} />}
      <Toast text={toastText} />
    </div>
  );
}

function RoundIcon({ S, label, onClick, children }) {
  return (
    <button onClick={onClick} aria-label={label} style={{ position: 'relative', width: 40, height: 40, borderRadius: '50%', border: 'none', cursor: 'pointer', flexShrink: 0,
             background: S.chip, color: S.text, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>{children}</button>
  );
}

function Empty({ S, icon, title, text, action }) {
  return (
    <div style={{ textAlign: 'center', padding: '44px 28px', color: S.sub }}>
      <span style={{ display: 'inline-flex', width: 70, height: 70, borderRadius: '50%', background: S.redSoft, color: S.red, alignItems: 'center', justifyContent: 'center', marginBottom: 12 }}>
        <Icon name={icon} size={32} />
      </span>
      <p style={{ margin: '0 0 6px', fontWeight: 800, fontSize: 17, color: S.text }}>{title}</p>
      <p style={{ margin: '0 0 16px', fontSize: 14, lineHeight: 1.5 }}>{text}</p>
      {action && <button onClick={action[1]} style={{ ...chip(S, true), padding: '10px 22px', fontSize: 14 }}>{action[0]}</button>}
    </div>
  );
}

function SectionHead({ S, icon, iconColor, title, right, onAll }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6, padding: '16px 10px 10px 12px' }}>
      <span style={{ color: iconColor || S.text, display: 'flex', flexShrink: 0 }}><Icon name={icon} size={23} /></span>
      <p style={{ margin: 0, flex: 1, minWidth: 0, fontSize: 15.5, fontWeight: 600, letterSpacing: -0.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</p>
      {right}
      {onAll && <button onClick={onAll} style={{ background: 'none', border: 'none', color: S.red, fontWeight: 500, fontSize: 13, letterSpacing: -0.2, cursor: 'pointer', whiteSpace: 'nowrap',
                                              padding: '0 0 0 2px', display: 'flex', alignItems: 'center', gap: 0, flexShrink: 0 }}>
        {tr('Ver todas')}<Icon name="chevron" size={15} stroke={2.6} /></button>}
    </div>
  );
}

/** Opciones ⋮ de un directo o una grabación: ver el canal y compartir el enlace del directo */
function TileMenu({ S, item, toast, onClose, onOpenChannel }) {
  const row = (icon, text, fn) => (
    <button onClick={fn} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', background: 'none', border: 'none',
             borderBottom: `1px solid ${S.border}`, color: S.text, fontSize: 15, cursor: 'pointer', textAlign: 'left' }}><Icon name={icon} size={20} />{text}</button>
  );
  return (
    <Sheet S={S} onClose={onClose} title={item.title || tr('Opciones')}>
      {item.ownerId && row('user', tr('Ver canal'), () => { onClose(); onOpenChannel(item.ownerId); })}
      {item.link && row('share', tr('Compartir enlace'), async () => {
        const r = await shareText(`${item.title ? `${item.title}
` : ''}${item.link}`);
        if (r === 'copied') toast(tr('Enlace copiado'));
        onClose();
      })}
    </Sheet>
  );
}

const Row = ({ children }) => (
  <div style={{ display: 'flex', gap: 10, overflowX: 'auto', padding: '0 14px 4px', scrollbarWidth: 'none' }}>{children}</div>
);

const liveMeta = (d) => d.description || (d.status === 'live' ? tr('En vivo ahora') : tr('Programado'));
const recMeta = (r) => `${tr('{n} vistas', { n: api.compact(r.views || 0) })} • ${api.ago(r.createdAt)}`;
const postMeta = (p) => `${tr('{n} vistas', { n: api.compact(p.views || 0) })} • ${api.ago(p.createdAt)}`;
const liveAvatar = (d) => ({ name: d.creatorName, avatar: d.creatorAvatar || null });
const liveLink = (d) => `https://oldface.app/directo/${encodeURIComponent(d.id)}/live`;
const liveItem = (d) => ({ title: d.title, ownerId: d.creatorId, link: liveLink(d) });
const recItem = (r) => ({ title: r.title, ownerId: r.ownerId });
/** 3 miniaturas por fila, como en la referencia */
const W3 = 'min(calc((100vw - 44px) / 3), 210px)';
/** Botones de categoría pequeños */
const catChip = (S, on) => ({ ...chip(S, on), padding: '6px 10px', fontSize: 12, fontWeight: 500, boxShadow: on ? '0 3px 10px rgba(240,23,75,0.3)' : 'none',
                               background: on ? S.red : (S.isDark ? S.surface : '#fff'), display: 'inline-flex', alignItems: 'center', gap: 5 });

/** Pestaña Directos = galería "Todos los directos": En vivo ahora · Grabaciones, 2 columnas con Seguir */
function DirectosTab({ S, me, toast, onOpenChannel, onOpenLive, onGoDirecto }) {
  const [live, setLive] = useState(null);
  const [recs, setRecs] = useState(null);
  const [which, setWhich] = useState('live');          // live | recs
  const [player, setPlayer] = useState(null);          // índice de la grabación abierta
  const [paying, setPaying] = useState(null);
  const [followed, setFollowed] = useState({});        // userId → true (seguido desde aquí)
  const load = useCallback(() => {
    listDirectos().then(l => setLive(l.filter(d => d.status === 'live'))).catch(e => { setLive([]); toast(e.message); });
    listRecordings().then(d => setRecs(d.recordings || [])).catch(() => setRecs([]));
  }, [toast]);
  useEffect(() => { load(); const off = onRtc('live:started', load); return off; }, [load]);
  const watch = (d) => (d.locked ? setPaying(d) : onOpenLive(d.id));
  const follow = async (uid, name) => {
    try { await api.follow(uid); setFollowed(f => ({ ...f, [uid]: true })); toast(tr('Ahora sigues a {name}', { name })); } catch (e) { toast(e.message); }
  };
  const canFollow = (uid, already) => uid && uid !== me && !already && !followed[uid];
  const list = which === 'live' ? live : recs;
  return (
    <>
      <p style={{ margin: '14px 14px 10px', fontSize: 21, fontWeight: 700 }}>{tr('Todos los directos')}</p>
      <div style={{ display: 'flex', gap: 8, padding: '0 14px 12px' }}>
        {[['live', tr('En vivo ahora')], ['recs', tr('Grabaciones')]].map(([id, text]) => (
          <button key={id} onClick={() => setWhich(id)} style={{ flex: 1, border: which === id ? 'none' : `1px solid ${S.border}`, borderRadius: 999, padding: '9px 6px', cursor: 'pointer', fontSize: 14,
                   background: which === id ? S.red : (S.isDark ? S.card : S.chip), color: which === id ? '#fff' : S.text,
                   boxShadow: which === id ? '0 4px 12px rgba(240,23,75,0.35)' : 'none' }}>{text}</button>
        ))}
      </div>
      {list === null && <p style={{ padding: '0 14px', color: S.muted }}>{tr('Cargando…')}</p>}
      {list?.length === 0 && <p style={{ padding: '0 14px', color: S.muted, fontSize: 14 }}>{which === 'live' ? tr('Ahora mismo no hay nadie en directo') : tr('Todavía no hay grabaciones')}</p>}
      <Grid>
        {which === 'live' && (live || []).map(d => (
          <GalleryTile key={d.id} S={S} live thumb={d.creatorAvatar} badge={tr('EN VIVO')} viewers={d.viewers} locked={d.locked}
                       avatar={liveAvatar(d)} name={d.creatorName} sub={d.title} onClick={() => watch(d)}
                       onFollow={canFollow(d.creatorId, d.creatorFollowed) ? () => follow(d.creatorId, d.creatorName) : null} />
        ))}
        {which === 'recs' && (recs || []).map((r, i) => (
          <GalleryTile key={r.id} S={S} thumb={r.poster} duration={r.duration} locked={r.locked}
                       avatar={{ name: r.ownerName, avatar: r.ownerAvatar }} name={r.ownerName} sub={r.title} onClick={() => setPlayer(i)}
                       onFollow={canFollow(r.ownerId, r.ownerFollowed) ? () => follow(r.ownerId, r.ownerName) : null} />
        ))}
      </Grid>
      <div style={{ padding: 20, textAlign: 'center' }}>
        <button onClick={onGoDirecto} style={{ ...chip(S, true), padding: '11px 22px', fontSize: 14 }}>🔴 {tr('Ir a Directo (emitir y mis grabaciones)')}</button>
      </div>
      {player != null && recs && <RecordingPlayer S={S} list={recs} index={player} lives={live || []} toast={toast} onClose={() => setPlayer(null)}
        onOpenChannel={(id) => { setPlayer(null); onOpenChannel(id); }} onOpenLive={(d) => { setPlayer(null); watch(d); }}
        onChanged={(r) => setRecs(l => l.map(x => (x.id === r.id ? { ...x, ...r } : x)))} />}
      {paying && <PaySheet kind="directo" id={paying.id} price={paying.price} title={paying.title} ownerName={paying.creatorName}
        onClose={() => setPaying(null)} onUnlocked={() => { const d = paying; setPaying(null); onOpenLive(d.id); }} />}
    </>
  );
}

// Tarjeta y cuadrícula de la galería: GalleryTile y GalleryGrid (SocialPlayer.jsx), compartidas con Directo
const Grid = GalleryGrid;

/** Explorar: categorías, en vivo, grabaciones, vídeos y fotos (3 por fila, cada sección con Público / Privado) */
function ExploreView({ S, stories, toast, onOpenChannel, onOpenLive, onOpenPost, onOpenVideo, onSeeDirectos, onMenu }) {
  const [category, setCategory] = useState('');
  const [live, setLive] = useState([]);
  const [recs, setRecs] = useState([]);
  const [recScope, setRecScope] = useState('public');
  const [vidScope, setVidScope] = useState('public');
  const [photoScope, setPhotoScope] = useState('public');
  const [videos, setVideos] = useState(null);
  const [photos, setPhotos] = useState(null);
  const [feed, setFeed] = useState(null);
  const [all, setAll] = useState(null);         // { type, scope } cuadrícula completa
  const [cats, setCats] = useState(false);      // todas las categorías
  const [menu, setMenu] = useState(null);       // ⋮ de un directo o una grabación
  useEffect(() => {
    listDirectos().then(l => setLive(l.filter(d => d.status === 'live'))).catch(() => {});
    listRecordings().then(d => setRecs(d.recordings || [])).catch(() => {});
  }, []);
  useEffect(() => { api.explore({ scope: vidScope, category }).then(d => setVideos(d)).catch(e => toast(e.message)); }, [vidScope, category, toast]);
  useEffect(() => { api.explore({ scope: photoScope, category }).then(d => setPhotos(d)).catch(() => {}); }, [photoScope, category]);
  const shownRecs = recs.filter(r => (recScope === 'public' ? r.visibility === 'public' : r.visibility !== 'public'));
  const none = <p style={{ padding: '0 14px', margin: 0, color: S.muted, fontSize: 14 }}>{tr('Nada por aquí todavía')}</p>;
  return (
    <div>
      {stories}
      <SectionHead S={S} icon="grid" iconColor={S.red} title={tr('Categorías')} onAll={() => setCats(true)} />
      <Row>
        <button onClick={() => setCategory('')} style={catChip(S, !category)}><Icon name="grid" size={13} />{tr('Todas')}</button>
        {api.CATEGORIES.map(c => <button key={c.id} onClick={() => setCategory(c.id === category ? '' : c.id)} style={catChip(S, category === c.id)}>{c.icon} {c.label}</button>)}
      </Row>

      <SectionHead S={S} icon="live" iconColor={S.red} title={tr('En vivo ahora')} onAll={onSeeDirectos} />
      {!live.length && <p style={{ padding: '0 14px', margin: 0, color: S.muted, fontSize: 14 }}>{tr('Ahora mismo no hay nadie en directo')}</p>}
      <Row>
        {live.map(d => (
          <VideoTile key={d.id} S={S} width={W3} title={d.title} badgeText={tr('EN VIVO')} locked={d.locked} viewers={d.viewers}
                     avatar={liveAvatar(d)} onClick={() => (d.locked ? onSeeDirectos() : onOpenLive(d.id))} onMore={() => setMenu(liveItem(d))} />
        ))}
      </Row>

      <SectionHead S={S} icon="playCircle" title={tr('Grabaciones de directos')} onAll={onSeeDirectos}
        right={<Segmented S={S} small value={recScope} options={SCOPES} onChange={setRecScope} />} />
      {!shownRecs.length && none}
      <Row>
        {shownRecs.slice(0, 12).map(r => (
          <VideoTile key={r.id} S={S} width={W3} thumb={r.poster} duration={r.duration} title={r.title} meta={recMeta(r)} locked={r.locked}
                     onClick={() => setFeed({ list: shownRecs, index: shownRecs.indexOf(r) })} onMore={() => setMenu(recItem(r))} />
        ))}
      </Row>

      <SectionHead S={S} icon="playCircle" title={tr('Vídeos recientes')} onAll={() => setAll({ type: 'video', scope: vidScope })}
        right={<Segmented S={S} small value={vidScope} options={SCOPES} onChange={setVidScope} />} />
      {videos && !videos.videos.length && none}
      <Row>
        {(videos?.videos || []).map(p => (
          <VideoTile key={p.id} S={S} width={W3} thumb={p.media[0].thumb} duration={p.media[0].duration} title={postTitle(p) || videos.authors[p.userId]?.name}
                     meta={postMeta(p)} onClick={() => onOpenVideo(p, videos.videos, videos.authors)} onMore={() => onMenu(p, videos.authors)} />
        ))}
      </Row>

      <SectionHead S={S} icon="image" iconColor={S.red} title={tr('Fotos recientes')} onAll={() => setAll({ type: 'photo', scope: photoScope })}
        right={<Segmented S={S} small value={photoScope} options={SCOPES} onChange={setPhotoScope} />} />
      {photos && !photos.photos.length && none}
      <Row>
        {(photos?.photos || []).map(p => <PhotoTile key={p.id} S={S} post={p} width={W3} ratio="16 / 10" onClick={() => onOpenPost(p, photos.authors)} />)}
      </Row>
      <div style={{ height: 20 }} />

      {feed && <RecordingPlayer S={S} list={feed.list} index={feed.index} lives={live} toast={toast} onClose={() => setFeed(null)}
        onOpenChannel={(id) => { setFeed(null); onOpenChannel(id); }} onOpenLive={(d) => { setFeed(null); d.locked ? onSeeDirectos() : onOpenLive(d.id); }}
        onChanged={(r) => setRecs(l => l.map(x => (x.id === r.id ? { ...x, ...r } : x)))} />}
      {all && <AllGrid S={S} toast={toast} type={all.type} scope={all.scope} category={category} onClose={() => setAll(null)}
        onOpenPost={onOpenPost} onOpenVideo={onOpenVideo} />}
      {menu && <TileMenu S={S} item={menu} toast={toast} onClose={() => setMenu(null)} onOpenChannel={onOpenChannel} />}
      {cats && (
        <Sheet S={S} onClose={() => setCats(false)} title={tr('Todas las categorías')}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, padding: 16 }}>
            {[{ id: '', label: tr('Todas'), icon: '▦' }, ...api.CATEGORIES].map(c => (
              <button key={c.id || 'all'} onClick={() => { setCategory(c.id); setCats(false); }}
                      style={{ ...catChip(S, category === c.id), padding: '12px 14px', fontSize: 14.5, justifyContent: 'flex-start', borderRadius: 14 }}>
                <span style={{ fontSize: 18 }}>{c.icon}</span>{c.label}
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}

/** "Ver todas": cuadrícula completa de vídeos o fotos con más al bajar */
function AllGrid({ S, toast, type, scope, category, onClose, onOpenPost, onOpenVideo }) {
  useBackClose(true, onClose);
  const [data, setData] = useState({ posts: [], authors: {}, next: 0 });
  const [busy, setBusy] = useState(false);
  const more = useCallback(async () => {
    if (busy || data.next == null) return;
    setBusy(true);
    try {
      const d = await api.explore({ scope, category, type, page: data.next });
      setData(x => ({ posts: [...x.posts, ...d.posts], authors: { ...x.authors, ...d.authors }, next: d.next }));
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  }, [busy, data.next, scope, category, type, toast]);
  useEffect(() => { more(); }, []); // eslint-disable-line
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 600, background: S.bg, overflowY: 'auto', paddingTop: 'var(--sat, 0px)' }}
         onScroll={(e) => { const el = e.currentTarget; if (el.scrollTop + el.clientHeight > el.scrollHeight - 400) more(); }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', position: 'sticky', top: 0, background: S.bg, zIndex: 2 }}>
        <button onClick={onClose} aria-label={tr('Atrás')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer' }}><Icon name="back" size={26} /></button>
        <p style={{ margin: 0, fontWeight: 800, fontSize: 18 }}>{type === 'video' ? tr('Vídeos recientes') : tr('Fotos recientes')} · {scope === 'public' ? tr('Público') : tr('Privado')}</p>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: type === 'video' ? 'repeat(2, minmax(0,1fr))' : 'repeat(3, minmax(0,1fr))', gap: type === 'video' ? '14px 10px' : 4, padding: '0 14px 30px' }}>
        {data.posts.map(p => (type === 'video'
          ? <VideoTile key={p.id} S={S} thumb={p.media[0].thumb} duration={p.media[0].duration} title={postTitle(p) || data.authors[p.userId]?.name} meta={postMeta(p)}
                       onClick={() => onOpenVideo(p, data.posts, data.authors)} />
          : <PhotoTile key={p.id} S={S} post={p} onClick={() => onOpenPost(p, data.authors)} />))}
      </div>
      {!busy && !data.posts.length && <p style={{ textAlign: 'center', color: S.muted }}>{tr('Nada por aquí todavía')}</p>}
      {busy && <p style={{ textAlign: 'center', color: S.muted }}>{tr('Cargando…')}</p>}
    </div>
  );
}

/** Buscador: canales (nombre o @usuario) y publicaciones */
function SearchOverlay({ S, toast, onClose, onOpenChannel, onOpenPost }) {
  useBackClose(true, onClose);
  const [text, setText] = useState('');
  const [res, setRes] = useState(null);
  useEffect(() => {
    const t = text.trim();
    if (t.length < 2) { setRes(null); return undefined; }
    const id = setTimeout(() => api.search(t).then(setRes).catch(e => toast(e.message)), 300);
    return () => clearTimeout(id);
  }, [text, toast]);
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 650, background: S.bg, overflowY: 'auto', paddingTop: 'var(--sat, 0px)' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', position: 'sticky', top: 0, background: S.surface, borderBottom: `1px solid ${S.border}` }}>
        <button onClick={onClose} aria-label={tr('Atrás')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer' }}><Icon name="back" size={26} /></button>
        <input autoFocus value={text} onChange={e => setText(e.target.value)} placeholder={tr('Buscar canales o publicaciones')}
               style={{ flex: 1, minWidth: 0, padding: '11px 16px', borderRadius: 999, border: 'none', background: S.chip, color: S.text, fontSize: 15, outline: 'none' }} />
      </div>
      {!res && <p style={{ padding: 24, textAlign: 'center', color: S.muted }}>{tr('Escribe al menos 2 letras')}</p>}
      {res && !res.channels.length && !res.posts.length && <p style={{ padding: 24, textAlign: 'center', color: S.muted }}>{tr('Sin resultados')}</p>}
      {res?.channels.map(c => (
        <button key={c.userId} onClick={() => { onClose(); onOpenChannel(c.userId); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px',
                 background: 'none', border: 'none', borderBottom: `1px solid ${S.border}`, color: S.text, cursor: 'pointer', textAlign: 'left' }}>
          <ChannelAvatar author={c} size={46} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 800 }}>{c.name}{c.verified && <Verified size={15} />}</span>
            <span style={{ fontSize: 12.5, color: S.sub }}>@{c.handle} · {tr('{n} seguidores', { n: api.compact(c.followers) })}</span>
          </span>
          {c.followed && <span style={{ fontSize: 12, color: S.red, fontWeight: 800 }}>{tr('Siguiendo')}</span>}
        </button>
      ))}
      {res?.posts.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 4, padding: 12 }}>
          {res.posts.map(p => (p.media.length
            ? <PhotoTile key={p.id} S={S} post={p} onClick={() => onOpenPost(p, res.authors)} />
            : <button key={p.id} onClick={() => onOpenPost(p, res.authors)} style={{ aspectRatio: '1 / 1', borderRadius: 12, border: 'none', background: S.card, color: S.text, padding: 8, fontSize: 12, overflow: 'hidden', cursor: 'pointer', textAlign: 'left' }}>{p.text}</button>))}
        </div>
      )}
    </div>
  );
}