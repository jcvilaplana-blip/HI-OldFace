/**
 * SocialChannelPage — canal de un usuario (/social/canal/:key, key = userId o @usuario). Aspecto de "Mi canal" (2026-12-02).
 *   · Cabecera (logo, buscar, avisos, ⋮) · portada (Editar portada) · foto (cámara) · nombre, @usuario y descripción.
 *   · Mío: Editar canal · Administrar canal (ganancias, directos, guardados, bloqueados) · Iniciar directo (si puede emitir).
 *     De otro: Seguir y campana.
 *   · Seguidores · Publicaciones · Visualizaciones (· Ganancias, solo en el mío).
 *   · Mis contenidos: Todas · Vídeos · Fotos · Textos · Reels · Mis directos (grabaciones y directos), cuadrícula de 3 con ⋮.
 * Solo se ve lo que el servidor deja ver (públicos y, si soy su contacto, lo de "Solo mis contactos").
 */
import React, { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { useNavigate, useParams, useLocation } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { useBackClose } from '../utils/backHandler';
import * as api from '../utils/social';
import { listDirectos, listRecordings, getPermissions, getEarnings, formatMoney, formatDuration } from '../utils/directos';
import { RecordingEditSheet } from '../components/LiveRecordings';
import { RecordingPlayer } from '../components/SocialPlayer.jsx';
import { PaySheet, EarningsSheet } from '../components/LivePay';
import {
  useSocialTheme, useToast, Toast, Icon, ChannelAvatar, Verified, BottomBar, PostCard, PostMenu, MediaViewer, ReelsViewer, CommentsSheet,
  PostDetail, Sheet, Confirm, PrimaryBtn, postTitle, shareText, chip, SHARE_BASE, RED, SocialLogo,
} from '../components/SocialUI.jsx';
import { PublishScreen } from '../components/SocialComposer.jsx';
import { tr } from '../i18n';

export default function SocialChannelPage() {
  const S = useSocialTheme();
  const navigate = useNavigate();
  const { key } = useParams();
  const { user } = useAuthStore();
  const [toastText, toast] = useToast();

  const [ch, setCh] = useState(null);
  const [missing, setMissing] = useState(false);
  const [filter, setFilter] = useState('all');        // all | video | photo | text | reel | live
  const [posts, setPosts] = useState(null);           // todas las publicaciones que puedo ver
  const [authors, setAuthors] = useState({});
  const [recs, setRecs] = useState([]);
  const [lives, setLives] = useState([]);
  const [canLive, setCanLive] = useState(false);      // ¿mi cuenta puede emitir directos?
  const [earned, setEarned] = useState(null);         // ganancias de mis directos de pago

  const [menuOpen, setMenuOpen] = useState(false);
  const [adminOpen, setAdminOpen] = useState(false);
  const [editOpen, setEditOpen] = useState(false);
  const [composer, setComposer] = useState(false);
  const [savedOpen, setSavedOpen] = useState(false);
  const [blockedOpen, setBlockedOpen] = useState(false);
  const [earningsOpen, setEarningsOpen] = useState(false);
  const [listOf, setListOf] = useState(null);         // 'followers' | 'following'
  const [postMenu, setPostMenu] = useState(null);
  const [recEdit, setRecEdit] = useState(null);
  const [commentsFor, setCommentsFor] = useState(null);
  const [media, setMedia] = useState(null);
  const [reels, setReels] = useState(null);
  const [recFeed, setRecFeed] = useState(null);
  const [detail, setDetail] = useState(null);
  const [paying, setPaying] = useState(null);
  const [uploading, setUploading] = useState('');
  const avatarInput = useRef(null), coverInput = useRef(null);

  const loadChannel = useCallback(async () => {
    try {
      const c = key === user?.id ? await api.getMe() : await api.getChannel(key);
      setCh(c); setMissing(false);
      return c;
    } catch { setMissing(true); return null; }
  }, [key, user?.id]);

  const loadContent = useCallback(async (c) => {
    if (!c || c.blockedByMe) { setPosts([]); setRecs([]); setLives([]); return; }
    const all = [];
    let auth = {};
    for (let page = 0; page != null && page < 10;) {
      const d = await api.channelPosts(c.userId, { page }).catch(() => ({ posts: [], authors: {}, next: null }));
      all.push(...d.posts); auth = { ...auth, ...d.authors }; page = d.next;
    }
    setPosts(all); setAuthors(auth);
    listRecordings(c.userId).then(d => setRecs(d.recordings || [])).catch(() => setRecs([]));
    listDirectos().then(l => setLives(l.filter(d => d.creatorId === c.userId && d.status !== 'ended'))).catch(() => setLives([]));
    if (c.isMe) {
      getPermissions().then(p => setCanLive(!!p.canBroadcast)).catch(() => setCanLive(false));
      getEarnings().then(e => setEarned(e.earned || 0)).catch(() => setEarned(0));
    }
  }, []);

  useEffect(() => {
    setCh(null); setPosts(null); setFilter('all');
    loadChannel().then(loadContent);
  }, [loadChannel, loadContent]);

  const isMe = !!ch?.isMe;
  // Atrás → Para ti (2026-12-03): si venimos de Social se vuelve atrás; si no, se va a /social
  const location = useLocation();
  const back = () => (location.state?.fromSocial ? navigate(-1) : navigate('/social', { replace: true }));
  useBackClose(!location.state?.fromSocial, back);   // botón Atrás de Android, igual
  const openChannel = (uid) => uid && uid !== ch?.userId && navigate(`/social/canal/${encodeURIComponent(uid)}`);

  // ── Seguir y campana ──
  const [busy, setBusy] = useState(false);
  const follow = async (bell) => {
    if (busy) return;
    setBusy(true);
    try {
      if (ch.followed && bell === undefined) { const r = await api.unfollow(ch.userId); setCh(c => ({ ...c, followed: false, bell: false, followers: r.followers })); }
      else { const r = await api.follow(ch.userId, bell); setCh(c => ({ ...c, followed: true, bell: r.bell, followers: r.followers }));
             if (bell !== undefined) toast(r.bell ? tr('Te avisaremos de lo que publique y de sus directos') : tr('Avisos desactivados')); }
    } catch (e) { toast(e.message); }
    finally { setBusy(false); }
  };

  // ── Foto y portada del canal (las cambio desde aquí mismo) ──
  const changeImage = async (file, field) => {
    if (!file) return;
    setUploading(tr('Subiendo…'));
    try { const url = await api.uploadMedia(file); const c = await api.saveMe({ [field]: url }); setCh(x => ({ ...x, ...c })); toast(tr('Guardado')); }
    catch (e) { toast(e.message); }
    finally { setUploading(''); }
  };

  // ── Mis contenidos: publicaciones (vídeo, foto, texto, reel), grabaciones y directos ──
  const items = useMemo(() => {
    const ps = (posts || []).map(p => {
      const m = p.media?.[0];
      return { kind: !m ? 'text' : m.type === 'video' ? (p.reel ? 'reel' : 'video') : 'photo', id: p.id, at: p.createdAt, post: p };
    });
    const rs = recs.map(r => ({ kind: 'rec', id: r.id, at: r.createdAt, rec: r }));
    const ls = lives.map(d => ({ kind: 'live', id: d.id, at: d.createdAt || 0, live: d }));
    return [...ls, ...[...ps, ...rs].sort((a, b) => b.at - a.at)];
  }, [posts, recs, lives]);
  const shown = items.filter(x => (filter === 'all' ? true : filter === 'live' ? x.kind === 'rec' || x.kind === 'live' : x.kind === filter));
  const openItem = (x) => {
    if (x.kind === 'video' || x.kind === 'reel') {
      const list = items.filter(y => y.kind === x.kind).map(y => y.post);
      setReels({ posts: list, index: list.indexOf(x.post) });
    } else if (x.kind === 'photo' || x.kind === 'text') setDetail({ post: x.post, authors: { ...authors, [ch.userId]: authors[ch.userId] || ch } });
    else if (x.kind === 'rec') { const list = items.filter(y => y.kind === 'rec').map(y => y.rec); setRecFeed({ list, index: list.indexOf(x.rec) }); }
    else if (x.live.status === 'live') (x.live.locked ? setPaying(x.live) : navigate(`/directo/${x.live.id}/live`));
    else if (isMe) navigate('/directo');
  };
  const itemMore = (x) => (x.post ? () => setPostMenu(x.post) : x.kind === 'rec' && isMe ? () => setRecEdit(x.rec) : x.kind === 'live' && isMe ? () => navigate('/directo') : null);

  const replacePost = (p) => setPosts(l => (l || []).map(x => (x.id === p.id ? { ...x, ...p } : x)));
  const cardProps = {
    S, toast, onOpenChannel: openChannel, onChanged: replacePost, onMenu: setPostMenu, onOpenComments: setCommentsFor,
    onOpenMedia: (post, index) => setMedia({ post, index }),
    onOpenVideo: (post) => { const list = (posts || []).filter(x => x.media?.[0]?.type === 'video'); setReels({ posts: list, index: list.indexOf(post) }); },
  };

  if (missing) {
    return (
      <div style={{ height: '100dvh', overflowY: 'auto', background: S.bg, color: S.text, paddingTop: 'var(--sat, 0px)' }}>
        <button onClick={back} aria-label={tr('Atrás')} style={{ margin: 12, background: 'none', border: 'none', color: S.text, cursor: 'pointer' }}><Icon name="back" size={26} /></button>
        <p style={{ textAlign: 'center', marginTop: 80, color: S.sub }}>{tr('Este canal no existe o no está disponible')}</p>
      </div>
    );
  }

  const FILTERS = [['all', 'grid', tr('Todas')], ['video', 'playCircle', tr('Vídeos')], ['photo', 'image', tr('Fotos')],
                   ['text', 'file', tr('Textos')], ['reel', 'reels', tr('Reels')], ['live', 'live', isMe ? tr('Mis directos') : tr('Directos')]];
  const smallBtn = (on) => ({ display: 'flex', alignItems: 'center', gap: 4, padding: '5px 8px', borderRadius: 999, fontSize: 11.5, flexShrink: 0, cursor: 'pointer', whiteSpace: 'nowrap',
                              border: on ? 'none' : `1.5px solid ${S.isDark ? 'rgba(255,255,255,0.4)' : '#C9CFDA'}`, background: on ? S.red : 'transparent', color: on ? '#fff' : S.text,
                              boxShadow: on ? '0 4px 12px rgba(240,23,75,0.35)' : 'none' });

  return (
    <div style={{ height: '100dvh', overflowY: 'auto', WebkitOverflowScrolling: 'touch', background: S.surface, color: S.text, paddingBottom: 'calc(92px + env(safe-area-inset-bottom, 0px))' }}>
      {/* Cabecera: atrás (canal de otro), buscar, avisos y opciones */}
      <div style={{ position: 'sticky', top: 0, zIndex: 20, background: S.surface, paddingTop: 'var(--sat, 0px)' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px 8px' }}>
          {!isMe && <button onClick={back} aria-label={tr('Atrás')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 0, display: 'flex' }}><Icon name="back" size={24} /></button>}
          <SocialLogo S={S} onClick={() => navigate('/social')} />
          <span style={{ flex: 1 }} />
          <button onClick={() => navigate('/social', { state: { search: true } })} aria-label={tr('Buscar')} style={headBtn(S)}><Icon name="search" size={19} /></button>
          <button onClick={() => navigate('/social', { state: { notes: true } })} aria-label={tr('Avisos')} style={{ ...headBtn(S), position: 'relative' }}>
            <Icon name="bell" size={19} />
            {ch?.unread > 0 && <span style={{ position: 'absolute', top: 5, right: 6, width: 9, height: 9, borderRadius: 9, background: S.red, border: `2px solid ${S.surface}` }} />}
          </button>
          <button onClick={() => setMenuOpen(true)} aria-label={tr('Opciones')} style={headBtn(S)}><Icon name="dots" size={19} stroke={3} /></button>
        </div>
      </div>

      {/* Portada */}
      <div style={{ position: 'relative', margin: '0 10px', height: 124, borderRadius: 14, overflow: 'hidden',
                    background: ch?.cover ? `url("${ch.cover}") center/cover` : `linear-gradient(135deg, ${RED}, #7C3AED)` }}>
        {isMe && (
          <button onClick={() => coverInput.current?.click()} disabled={!!uploading} style={{ position: 'absolute', right: 8, bottom: 8, display: 'flex', alignItems: 'center', gap: 6, padding: '6px 11px',
                   borderRadius: 999, border: 'none', background: 'rgba(0,0,0,0.55)', color: '#fff', fontSize: 12.5, cursor: 'pointer' }}>
            <Icon name="camera" size={15} color="#fff" />{uploading || tr('Editar portada')}
          </button>
        )}
      </div>

      {/* Foto, nombre y botones */}
      <div style={{ padding: '0 12px' }}>
        <div style={{ display: 'flex', alignItems: 'flex-end', gap: 6, marginTop: -42 }}>
          <span style={{ position: 'relative', flexShrink: 0 }}>
            <ChannelAvatar author={ch ? { ...ch, avatar: ch.avatar || (isMe ? user?.avatar : null) } : null} size={86} ring ringBg={S.surface} />
            {isMe && (
              <button onClick={() => avatarInput.current?.click()} aria-label={tr('Cambiar foto del canal')} style={{ position: 'absolute', right: 0, bottom: 2, width: 30, height: 30, borderRadius: '50%',
                       border: `2px solid ${S.surface}`, background: 'rgba(17,24,39,0.85)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
                <Icon name="camera" size={15} color="#fff" />
              </button>
            )}
          </span>
          {ch && (
            <div style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-end', gap: 5, paddingBottom: 2 }}>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <h1 style={{ margin: 0, fontSize: 17, fontWeight: 800, letterSpacing: -0.3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{ch.name}</h1>
                  {ch.verified && <Verified size={17} />}
                </div>
                <p style={{ margin: 0, color: S.sub, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>@{ch.handle}</p>
              </div>
              {isMe && (
                <div style={{ display: 'flex', gap: 5, flexShrink: 0 }}>
                  <button onClick={() => setEditOpen(true)} style={smallBtn(false)}><Icon name="edit" size={13} />{tr('Editar canal')}</button>
                  <button onClick={() => setAdminOpen(true)} style={smallBtn(true)}><Icon name="gear" size={13} />{tr('Administrar canal')}</button>
                </div>
              )}
              {!isMe && !ch.blockedByMe && (
                <div style={{ display: 'flex', gap: 6, flexShrink: 0 }}>
                  <button onClick={() => follow()} disabled={busy} style={{ ...smallBtn(!ch.followed), padding: '8px 18px', fontSize: 13.5 }}>{ch.followed ? tr('Siguiendo') : tr('Seguir')}</button>
                  <button onClick={() => follow(!ch.bell)} disabled={busy} aria-label={tr('Avisos de este canal')}
                          style={{ width: 36, height: 36, borderRadius: '50%', border: `1.5px solid ${ch.bell ? S.red : S.border}`, background: ch.bell ? S.redSoft : 'transparent',
                                   color: ch.bell ? S.red : S.text, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                    <Icon name="bell" size={17} fill={ch.bell ? S.red : 'none'} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
        {ch && (
          <>
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10, marginTop: 8 }}>
              <p style={{ flex: 1, margin: 0, fontSize: 13.5, lineHeight: 1.45, whiteSpace: 'pre-wrap', color: ch.bio ? S.text : S.muted }}>
                {ch.bio || (isMe ? tr('Añade una descripción en Editar canal') : '')}
              </p>
              {isMe && <button onClick={() => setEditOpen(true)} aria-label={tr('Editar canal')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 0 }}><Icon name="edit" size={17} /></button>}
            </div>
            <div style={{ display: 'flex', marginTop: 12 }}>
              <Stat S={S} n={api.compact(ch.followers)} text={tr('Seguidores')} onClick={() => setListOf('followers')} />
              <Stat S={S} n={api.compact(ch.posts)} text={tr('Publicaciones')} border onClick={() => setFilter('all')} />
              <Stat S={S} n={api.compact(ch.views)} text={tr('Visualizaciones')} border />
              {isMe && <Stat S={S} n={earned == null ? '…' : formatMoney(earned)} text={<>{tr('Ganancias')} <Icon name="info" size={12} /></>} border onClick={() => setEarningsOpen(true)} />}
            </div>
            {isMe && canLive && (
              <button onClick={() => navigate('/directo')} style={{ width: '100%', marginTop: 14, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 12, padding: '13px 0',
                       borderRadius: 16, border: 'none', background: 'linear-gradient(135deg,#FF2E7E,#E3125F)', color: '#fff', fontSize: 18, fontWeight: 600, cursor: 'pointer',
                       boxShadow: '0 8px 22px rgba(227,18,95,0.35)' }}>
                <Icon name="live" size={24} />{tr('Iniciar directo')}
              </button>
            )}
          </>
        )}
      </div>
      <input ref={avatarInput} type="file" accept="image/*" hidden onChange={e => { changeImage(e.target.files?.[0], 'avatar'); e.target.value = ''; }} />
      <input ref={coverInput} type="file" accept="image/*" hidden onChange={e => { changeImage(e.target.files?.[0], 'cover'); e.target.value = ''; }} />

      {ch?.blockedByMe && (
        <div style={{ padding: 30, textAlign: 'center' }}>
          <p style={{ color: S.sub, marginBottom: 14 }}>{tr('Has bloqueado este canal. No veis vuestras publicaciones ni directos.')}</p>
          <button onClick={async () => { try { await api.unblock(ch.userId); const c = await loadChannel(); loadContent(c); toast(tr('Desbloqueado')); } catch (e) { toast(e.message); } }}
                  style={{ ...chip(S, true), padding: '10px 22px' }}>{tr('Desbloquear')}</button>
        </div>
      )}

      {ch && !ch.blockedByMe && (
        <>
          <p style={{ margin: '18px 12px 10px', fontSize: 19, fontWeight: 700 }}>{isMe ? tr('Mis contenidos') : tr('Contenidos')}</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, padding: '0 12px' }}>
            {FILTERS.map(([id, icon, text]) => {
              const on = filter === id;
              return (
                <button key={id} onClick={() => setFilter(id)} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 7, padding: '9px 4px', borderRadius: 12, cursor: 'pointer',
                         fontSize: 14, minWidth: 0, whiteSpace: 'nowrap', border: on ? 'none' : `1px solid ${S.isDark ? 'rgba(255,255,255,0.12)' : 'transparent'}`,
                         background: on ? S.red : (S.isDark ? S.card : '#FDE8EE'), color: on ? '#fff' : S.text, boxShadow: on ? '0 4px 12px rgba(240,23,75,0.35)' : 'none' }}>
                  <span style={{ color: on ? '#fff' : S.red, display: 'flex' }}><Icon name={icon} size={18} /></span>{text}
                </button>
              );
            })}
          </div>
          {posts === null && <p style={{ textAlign: 'center', color: S.muted }}>{tr('Cargando…')}</p>}
          {posts !== null && !shown.length && (
            <p style={{ textAlign: 'center', color: S.muted, padding: 24 }}>{isMe ? tr('Aquí saldrá lo que publiques con el botón Publicar') : tr('Este canal todavía no tiene nada aquí')}</p>
          )}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: '12px 8px', padding: '14px 12px 10px' }}>
            {shown.map(x => <ContentTile key={`${x.kind}${x.id}`} S={S} item={x} isMe={isMe} onClick={() => openItem(x)} onMore={itemMore(x)} />)}
          </div>
        </>
      )}

      <BottomBar S={S} active={composer ? 'publish' : isMe ? 'channel' : null} onHome={() => navigate('/social')}
        onExplore={() => navigate('/social?view=explore')} onPublish={() => setComposer(true)}
        onMessages={() => navigate('/')}
        onChannel={() => { setComposer(false); if (isMe) window.scrollTo({ top: 0, behavior: 'smooth' }); else navigate(`/social/canal/${encodeURIComponent(user?.id)}`); }} />

      {menuOpen && ch && <ChannelMenu S={S} ch={ch} toast={toast} onClose={() => setMenuOpen(false)} onEdit={() => setEditOpen(true)} onSaved={() => setSavedOpen(true)}
        onBlocked={async () => { const c = await loadChannel(); loadContent(c); }} />}
      {adminOpen && ch && <AdminSheet S={S} ch={ch} toast={toast} onClose={() => setAdminOpen(false)} onEdit={() => setEditOpen(true)} onSaved={() => setSavedOpen(true)}
        onEarnings={() => setEarningsOpen(true)} onBlocked={() => setBlockedOpen(true)} onDirectos={() => navigate('/directo')} />}
      {editOpen && ch && <EditChannelSheet S={S} ch={ch} user={user} toast={toast} onClose={() => setEditOpen(false)} onSaved={(c) => setCh(x => ({ ...x, ...c }))} />}
      {composer && <PublishScreen S={S} toast={toast} onClose={() => setComposer(false)}
        onStory={() => navigate('/social', { state: { story: true } })} onSearch={() => navigate('/social', { state: { search: true } })}
        onNotes={() => navigate('/social', { state: { notes: true } })}
        onPosted={(post, a) => { if (isMe) { setPosts(l => [post, ...(l || [])]); setAuthors(x => ({ ...x, ...a })); } }} />}
      {savedOpen && <SavedSheet S={S} toast={toast} onClose={() => setSavedOpen(false)} onOpenPost={(post, a) => { setSavedOpen(false); setDetail({ post, authors: a }); }} />}
      {blockedOpen && <BlockedSheet S={S} toast={toast} onClose={() => setBlockedOpen(false)} />}
      {earningsOpen && <EarningsSheet onClose={() => { setEarningsOpen(false); getEarnings().then(e => setEarned(e.earned || 0)).catch(() => {}); }} />}
      {recEdit && <RecordingEditSheet rec={recEdit} onClose={() => setRecEdit(null)}
        onSaved={(r) => { setRecs(l => l.map(x => (x.id === r.id ? { ...x, ...r } : x))); setRecEdit(null); }}
        onDeleted={(id) => { setRecs(l => l.filter(x => x.id !== id)); setRecEdit(null); }} />}
      {listOf && ch && <FollowListSheet S={S} ch={ch} initial={listOf} onClose={() => setListOf(null)} onOpenChannel={(uid) => { setListOf(null); openChannel(uid); }} />}
      {postMenu && <PostMenu S={S} post={postMenu} author={authors[postMenu.userId] || ch} toast={toast} onClose={() => setPostMenu(null)}
        onChanged={replacePost} onDeleted={(id) => setPosts(l => l.filter(x => x.id !== id))} onOpenChannel={openChannel}
        onBlocked={async () => { const c = await loadChannel(); loadContent(c); }} />}
      {commentsFor && <CommentsSheet S={S} post={commentsFor} toast={toast} onClose={() => setCommentsFor(null)} onOpenChannel={openChannel}
        onCount={(n) => replacePost({ id: commentsFor.id, comments: n })} />}
      {media && <MediaViewer post={media.post} start={media.index} onClose={() => setMedia(null)} />}
      {reels && <ReelsViewer posts={reels.posts} authors={{ ...authors, [ch.userId]: authors[ch.userId] || ch }} startIndex={Math.max(0, reels.index)} toast={toast}
        onClose={() => setReels(null)} onOpenChannel={(uid) => { setReels(null); openChannel(uid); }} onOpenComments={setCommentsFor} onChanged={replacePost} />}
      {recFeed && <RecordingPlayer S={S} list={recFeed.list} index={Math.max(0, recFeed.index)} toast={toast}
        lives={lives.filter(d => d.status === 'live')} onClose={() => setRecFeed(null)}
        onOpenChannel={(uid) => { setRecFeed(null); openChannel(uid); }}
        onOpenLive={(d) => { setRecFeed(null); d.locked ? setPaying(d) : navigate(`/directo/${d.id}/live`); }}
        onChanged={(r) => setRecs(l => l.map(x => (x.id === r.id ? { ...x, ...r } : x)))} />}
      {detail && <PostDetail S={S} detail={detail} onClose={() => setDetail(null)}
        cardProps={{ ...cardProps, onChanged: (p) => { replacePost(p); setDetail(d => ({ ...d, post: { ...d.post, ...p } })); } }} />}
      {paying && <PaySheet kind="directo" id={paying.id} price={paying.price} title={paying.title} ownerName={paying.creatorName}
        onClose={() => setPaying(null)} onUnlocked={() => { const d = paying; setPaying(null); navigate(`/directo/${d.id}/live`); }} />}
      <Toast text={toastText} />
    </div>
  );
}

const headBtn = (S) => ({ width: 38, height: 38, borderRadius: '50%', border: 'none', cursor: 'pointer', flexShrink: 0, background: S.chip, color: S.text,
                          display: 'flex', alignItems: 'center', justifyContent: 'center' });

function Stat({ S, n, text, border, onClick }) {
  return (
    <button onClick={onClick} style={{ flex: 1, minWidth: 0, background: 'none', border: 'none', borderLeft: border ? `1px solid ${S.border}` : 'none', color: S.text,
             cursor: onClick ? 'pointer' : 'default', padding: '2px 2px' }}>
      <span style={{ display: 'block', fontSize: 19, fontWeight: 700, whiteSpace: 'nowrap' }}>{n}</span>
      <span style={{ fontSize: 12, color: S.sub, display: 'inline-flex', alignItems: 'center', gap: 3, whiteSpace: 'nowrap' }}>{text}</span>
    </button>
  );
}

/** Una miniatura de "Mis contenidos": vídeo, reel, foto, texto, grabación o directo, con su título y ⋮ */
function ContentTile({ S, item, isMe, onClick, onMore }) {
  const p = item.post, r = item.rec, d = item.live;
  const m = p?.media?.[0];
  const thumb = m ? (m.thumb || (m.type === 'image' ? m.url : null)) : r?.poster || null;
  const playable = item.kind === 'video' || item.kind === 'reel' || item.kind === 'rec';
  const duration = m?.duration || r?.duration || null;
  const title = p ? (postTitle(p) || { video: tr('Vídeo'), reel: tr('Reel'), photo: tr('Foto'), text: tr('Texto') }[item.kind])
    : r ? (r.title || tr('Directo')) : d.title;
  const tag = (pos, bg, children) => (
    <span style={{ position: 'absolute', ...pos, background: bg, color: '#fff', fontSize: 10.5, padding: '2px 6px', borderRadius: 5, display: 'flex', alignItems: 'center' }}>{children}</span>
  );
  return (
    <div style={{ minWidth: 0 }}>
      <div onClick={onClick} style={{ position: 'relative', aspectRatio: '16 / 11', borderRadius: 10, overflow: 'hidden', cursor: 'pointer',
                                       background: item.kind === 'live' ? 'linear-gradient(135deg,#7A1030,#F0174B 55%,#FF8A3D)' : item.kind === 'text' ? (S.isDark ? S.card : '#F3F5FA') : '#000' }}>
        {thumb && <img src={thumb} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block', filter: r?.locked ? 'blur(6px)' : 'none' }} />}
        {item.kind === 'text' && <span style={{ position: 'absolute', inset: 0, padding: 8, fontSize: 11.5, lineHeight: 1.35, color: S.text, overflow: 'hidden', whiteSpace: 'pre-wrap' }}>{p.text}</span>}
        {playable && (
          <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            <span style={{ width: 32, height: 32, borderRadius: '50%', background: 'rgba(0,0,0,0.55)', border: '1.5px solid rgba(255,255,255,0.9)', display: 'flex', alignItems: 'center', justifyContent: 'center', paddingLeft: 3, boxSizing: 'border-box' }}>
              <Icon name="play" size={13} color="#fff" fill="#fff" />
            </span>
          </span>
        )}
        {duration ? tag({ right: 5, bottom: 5 }, 'rgba(0,0,0,0.7)', formatDuration(duration)) : null}
        {item.kind === 'live' && tag({ left: 5, top: 5 }, d.status === 'live' ? RED : 'rgba(0,0,0,0.6)', d.status === 'live' ? tr('EN VIVO') : tr('Programado'))}
        {item.kind === 'rec' && r.price > 0 && tag({ left: 5, top: 5 }, 'rgba(0,0,0,0.65)', `🔒 ${String(r.price).replace('.', ',')} €`)}
        {item.kind === 'reel' && <span style={{ position: 'absolute', left: 5, top: 5, color: '#fff', display: 'flex' }}><Icon name="reels" size={15} /></span>}
        {p?.media?.length > 1 && <span style={{ position: 'absolute', right: 5, top: 5, color: '#fff', display: 'flex' }}><Icon name="grid" size={14} /></span>}
        {isMe && p && p.inChannel === false && tag({ left: 5, bottom: 5 }, 'rgba(0,0,0,0.65)', tr('Solo tú'))}
      </div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 2, marginTop: 5 }}>
        <span onClick={onClick} style={{ flex: 1, minWidth: 0, fontSize: 12.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis', cursor: 'pointer' }}>{title}</span>
        {onMore && <button onClick={onMore} aria-label={tr('Opciones')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 0, display: 'flex', flexShrink: 0 }}>
          <Icon name="dots" size={16} stroke={3} /></button>}
      </div>
    </div>
  );
}

/** Administrar canal: ganancias, directos y grabaciones, editar, guardados, bloqueados y compartir */
function AdminSheet({ S, ch, toast, onClose, onEdit, onSaved, onEarnings, onBlocked, onDirectos }) {
  const row = (icon, text, sub, fn) => (
    <button key={text} onClick={() => { onClose(); fn(); }} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '13px 18px', background: 'none', border: 'none',
             borderBottom: `1px solid ${S.border}`, color: S.text, cursor: 'pointer', textAlign: 'left' }}>
      <span style={{ color: S.red, display: 'flex' }}><Icon name={icon} size={21} /></span>
      <span style={{ flex: 1, minWidth: 0 }}>
        <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{text}</span>
        {sub && <span style={{ display: 'block', fontSize: 12.5, color: S.sub, marginTop: 1 }}>{sub}</span>}
      </span>
      <Icon name="chevron" size={16} />
    </button>
  );
  const share = async () => { const r = await shareText(`${ch.name} (@${ch.handle}) en OldFace\n${SHARE_BASE}/canal/${ch.handle}`); if (r === 'copied') toast(tr('Enlace copiado')); };
  return (
    <Sheet S={S} onClose={onClose} title={tr('Administrar canal')}>
      {row('info', tr('Ganancias y retiradas'), tr('Lo que has ganado con tus directos de pago'), onEarnings)}
      {row('live', tr('Mis directos y grabaciones'), tr('Emitir, programar, precio y quién los ve'), onDirectos)}
      {row('edit', tr('Editar canal'), tr('Foto, portada, nombre, @usuario y descripción'), onEdit)}
      {row('bookmark', tr('Mis guardados'), null, onSaved)}
      {row('block', tr('Bloqueados'), tr('Canales que has bloqueado en Social'), onBlocked)}
      {row('share', tr('Compartir canal'), null, share)}
    </Sheet>
  );
}

/** Canales que he bloqueado en Social (desbloquear) */
function BlockedSheet({ S, toast, onClose }) {
  const [list, setList] = useState(null);
  useEffect(() => { api.blocked().then(d => setList(d.users || [])).catch(e => { toast(e.message); setList([]); }); }, [toast]);
  const unblock = async (u) => {
    try { await api.unblock(u.userId); setList(l => l.filter(x => x.userId !== u.userId)); toast(tr('Desbloqueado')); } catch (e) { toast(e.message); }
  };
  return (
    <Sheet S={S} onClose={onClose} title={tr('Bloqueados')} full>
      {!list && <p style={{ padding: 20, color: S.muted }}>{tr('Cargando…')}</p>}
      {list?.length === 0 && <p style={{ padding: 30, textAlign: 'center', color: S.muted }}>{tr('No has bloqueado a nadie')}</p>}
      {list?.map(u => (
        <div key={u.userId} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', borderBottom: `1px solid ${S.border}` }}>
          <ChannelAvatar author={u} size={42} />
          <span style={{ flex: 1, minWidth: 0, fontWeight: 600 }}>{u.name}{u.handle ? <span style={{ display: 'block', fontSize: 12.5, color: S.sub, fontWeight: 400 }}>@{u.handle}</span> : null}</span>
          <button onClick={() => unblock(u)} style={{ ...chip(S, false), padding: '7px 14px' }}>{tr('Desbloquear')}</button>
        </div>
      ))}
    </Sheet>
  );
}

/** ⋮ del canal: mío → editar, guardados, compartir; de otro → compartir, denunciar, bloquear */
function ChannelMenu({ S, ch, toast, onClose, onEdit, onSaved, onBlocked }) {
  const [step, setStep] = useState('menu');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const share = async () => { const r = await shareText(`${ch.name} (@${ch.handle}) en OldFace\n${SHARE_BASE}/canal/${ch.handle}`); if (r === 'copied') toast(tr('Enlace copiado')); onClose(); };
  const row = (icon, text, onClick, danger) => (
    <button key={text} onClick={onClick} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', background: 'none', border: 'none',
             borderBottom: `1px solid ${S.border}`, color: danger ? S.red : S.text, fontSize: 15, fontWeight: 600, cursor: 'pointer', textAlign: 'left' }}>
      <Icon name={icon} size={20} />{text}
    </button>
  );
  const run = async (fn) => { setBusy(true); try { await fn(); } catch (e) { toast(e.message); } finally { setBusy(false); } };
  const REASONS = [tr('Spam'), tr('Suplanta a otra persona'), tr('Contenido inapropiado'), tr('Otro motivo')];
  return (
    <Sheet S={S} onClose={onClose} title={step === 'report' ? tr('Denunciar canal') : ch.name}>
      {step === 'menu' && ch.isMe && <>
        {row('edit', tr('Editar canal'), () => { onClose(); onEdit(); })}
        {row('bookmark', tr('Mis guardados'), () => { onClose(); onSaved(); })}
        {row('share', tr('Compartir canal'), share)}
      </>}
      {step === 'menu' && !ch.isMe && <>
        {row('share', tr('Compartir canal'), share)}
        {row('flag', tr('Denunciar canal'), () => setStep('report'), true)}
        {ch.blockedByMe
          ? row('block', tr('Desbloquear'), () => run(async () => { await api.unblock(ch.userId); toast(tr('Desbloqueado')); onClose(); onBlocked(); }))
          : row('block', tr('Bloquear a {name}', { name: ch.name }), () => setStep('block'), true)}
      </>}
      {step === 'block' && (
        <Confirm S={S} busy={busy} ok={tr('Bloquear')} onCancel={() => setStep('menu')}
          text={tr('No veréis vuestras publicaciones, canales ni directos públicos, y dejaréis de seguiros. Puedes desbloquear cuando quieras desde su canal.')}
          onOk={() => run(async () => { await api.block(ch.userId); toast(tr('Usuario bloqueado')); onClose(); onBlocked(); })} />
      )}
      {step === 'report' && (
        <div style={{ padding: 16 }}>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>
            {REASONS.map(r => <button key={r} onClick={() => setReason(r)} style={chip(S, reason === r)}>{r}</button>)}
          </div>
          <PrimaryBtn S={S} disabled={!reason || busy} onClick={() => run(async () => { await api.report('channel', ch.userId, reason); toast(tr('Gracias. Lo revisaremos.')); onClose(); })}>
            {tr('Enviar denuncia')}
          </PrimaryBtn>
        </div>
      )}
    </Sheet>
  );
}

/** Editar mi canal: foto, portada, nombre, @usuario y descripción */
function EditChannelSheet({ S, ch, user, toast, onClose, onSaved }) {
  const [name, setName] = useState(ch.name);
  const [handle, setHandle] = useState(ch.handle);
  const [bio, setBio] = useState(ch.bio || '');
  const [avatar, setAvatar] = useState(undefined);   // undefined = sin cambios · string = nueva · null = quitar
  const [cover, setCover] = useState(undefined);
  const [busy, setBusy] = useState('');
  const avatarInput = useRef(null), coverInput = useRef(null);
  const upload = async (file, set) => {
    if (!file) return;
    setBusy(tr('Subiendo…'));
    try { set(await api.uploadMedia(file)); } catch (e) { toast(e.message); } finally { setBusy(''); }
  };
  const save = async () => {
    setBusy(tr('Guardando…'));
    try {
      const fields = {};
      if (name.trim() !== ch.name) fields.name = name.trim();
      if (handle.trim().replace(/^@/, '').toLowerCase() !== ch.handle) fields.handle = handle.trim();
      if (bio.trim() !== (ch.bio || '')) fields.bio = bio.trim();
      if (avatar !== undefined) fields.avatar = avatar;
      if (cover !== undefined) fields.cover = cover;
      if (Object.keys(fields).length) onSaved(await api.saveMe(fields));
      toast(tr('Guardado'));
      onClose();
    } catch (e) { toast(e.message); setBusy(''); }
  };
  const shownAvatar = avatar === undefined ? ch.avatar : avatar;
  const shownCover = cover === undefined ? ch.cover : cover;
  const field = { width: '100%', boxSizing: 'border-box', padding: '12px 14px', borderRadius: 12, border: `1px solid ${S.border}`, background: S.chip, color: S.text, fontSize: 15, outline: 'none', fontFamily: 'inherit' };
  return (
    <Sheet S={S} onClose={() => !busy && onClose()} title={tr('Editar canal')} full
      footer={<div style={{ padding: 12, borderTop: `1px solid ${S.border}` }}><PrimaryBtn S={S} disabled={!!busy || !name.trim()} onClick={save}>{busy || tr('Guardar')}</PrimaryBtn></div>}>
      <div onClick={() => coverInput.current?.click()} style={{ height: 120, margin: 16, borderRadius: 16, cursor: 'pointer', position: 'relative', overflow: 'hidden',
           background: shownCover ? `url("${shownCover}") center/cover` : `linear-gradient(135deg, ${RED}, #7C3AED)` }}>
        <span style={{ position: 'absolute', right: 10, bottom: 10, background: 'rgba(0,0,0,0.55)', color: '#fff', borderRadius: 999, padding: '6px 12px', fontSize: 12.5, fontWeight: 700, display: 'flex', gap: 6, alignItems: 'center' }}>
          <Icon name="camera" size={15} color="#fff" />{tr('Cambiar portada')}
        </span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '0 16px 12px' }}>
        <ChannelAvatar author={{ name, avatar: shownAvatar }} size={80} onClick={() => avatarInput.current?.click()} />
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, alignItems: 'flex-start' }}>
          <button onClick={() => avatarInput.current?.click()} style={chip(S, true)}>{tr('Cambiar foto del canal')}</button>
          {user?.avatar && <button onClick={() => setAvatar(user.avatar)} style={chip(S, false)}>{tr('Usar mi foto de perfil')}</button>}
          {shownAvatar && <button onClick={() => setAvatar(null)} style={{ background: 'none', border: 'none', color: S.muted, fontSize: 12.5, cursor: 'pointer', padding: 0 }}>{tr('Quitar foto')}</button>}
        </div>
      </div>
      <p style={{ margin: '0 16px 12px', fontSize: 12.5, color: S.sub, lineHeight: 1.45 }}>{tr('La foto y la portada del canal las puede ver cualquier usuario de OldFace. Tu foto de perfil del chat sigue con su privacidad.')}</p>
      <input ref={avatarInput} type="file" accept="image/*" hidden onChange={e => { upload(e.target.files?.[0], setAvatar); e.target.value = ''; }} />
      <input ref={coverInput} type="file" accept="image/*" hidden onChange={e => { upload(e.target.files?.[0], setCover); e.target.value = ''; }} />
      <div style={{ padding: '0 16px 20px', display: 'flex', flexDirection: 'column', gap: 12 }}>
        <label style={{ fontSize: 12, fontWeight: 800, color: S.sub }}>{tr('NOMBRE')}<input value={name} onChange={e => setName(e.target.value)} maxLength={60} style={{ ...field, marginTop: 6 }} /></label>
        <label style={{ fontSize: 12, fontWeight: 800, color: S.sub }}>{tr('NOMBRE DE USUARIO')}
          <input value={handle} onChange={e => setHandle(e.target.value.toLowerCase().replace(/[^a-z0-9._@]/g, ''))} maxLength={25} style={{ ...field, marginTop: 6 }} />
        </label>
        <label style={{ fontSize: 12, fontWeight: 800, color: S.sub }}>{tr('DESCRIPCIÓN')}
          <textarea value={bio} onChange={e => setBio(e.target.value)} maxLength={300} rows={3} style={{ ...field, marginTop: 6, resize: 'none' }}
                    placeholder={tr('Ej.: Música · Fitness · Buena vibra')} />
        </label>
      </div>
    </Sheet>
  );
}

/** Mis guardados */
function SavedSheet({ S, toast, onClose, onOpenPost }) {
  const [data, setData] = useState(null);
  useEffect(() => { api.saved().then(setData).catch(e => { toast(e.message); setData({ posts: [], authors: {} }); }); }, [toast]);
  return (
    <Sheet S={S} onClose={onClose} title={tr('Mis guardados')} full>
      {!data && <p style={{ padding: 20, color: S.muted }}>{tr('Cargando…')}</p>}
      {data && !data.posts.length && <p style={{ padding: 30, textAlign: 'center', color: S.muted }}>{tr('Pulsa el marcador de una publicación para guardarla aquí')}</p>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0,1fr))', gap: 4, padding: 8 }}>
        {data?.posts.map(p => {
          const m = p.media[0];
          return (
            <button key={p.id} onClick={() => onOpenPost(p, data.authors)} style={{ aspectRatio: '1 / 1', border: 'none', borderRadius: 10, overflow: 'hidden', padding: 0, cursor: 'pointer',
                     background: m ? `#000 url("${m.thumb || m.url}") center/cover` : S.chip, color: S.text, fontSize: 12, textAlign: 'left' }}>
              {!m && <span style={{ display: 'block', padding: 8 }}>{p.text.slice(0, 80)}</span>}
            </button>
          );
        })}
      </div>
    </Sheet>
  );
}

/** Seguidores / Siguiendo */
function FollowListSheet({ S, ch, initial, onClose, onOpenChannel }) {
  const [which, setWhich] = useState(initial);
  const [list, setList] = useState(null);
  useEffect(() => {
    setList(null);
    (which === 'followers' ? api.followers(ch.userId) : api.following(ch.userId)).then(d => setList(d.channels)).catch(() => setList([]));
  }, [which, ch.userId]);
  return (
    <Sheet S={S} onClose={onClose} title={ch.name} full>
      <div style={{ display: 'flex', borderBottom: `1px solid ${S.border}` }}>
        {[['followers', tr('Seguidores')], ['following', tr('Siguiendo')]].map(([id, text]) => (
          <button key={id} onClick={() => setWhich(id)} style={{ flex: 1, background: 'none', border: 'none', padding: 12, cursor: 'pointer', fontWeight: 800, fontSize: 14,
                   color: which === id ? S.red : S.sub, borderBottom: `3px solid ${which === id ? S.red : 'transparent'}` }}>{text}</button>
        ))}
      </div>
      {!list && <p style={{ padding: 20, color: S.muted }}>{tr('Cargando…')}</p>}
      {list?.length === 0 && <p style={{ padding: 30, textAlign: 'center', color: S.muted }}>{tr('Nadie todavía')}</p>}
      {list?.map(c => (
        <button key={c.userId} onClick={() => onOpenChannel(c.userId)} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '10px 16px', background: 'none',
                 border: 'none', borderBottom: `1px solid ${S.border}`, color: S.text, cursor: 'pointer', textAlign: 'left' }}>
          <ChannelAvatar author={c} size={44} />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'flex', alignItems: 'center', gap: 5, fontWeight: 800 }}>{c.name}{c.verified && <Verified size={15} />}</span>
            <span style={{ fontSize: 12.5, color: S.sub }}>@{c.handle}</span>
          </span>
          {c.followed && <span style={{ fontSize: 12, color: S.red, fontWeight: 800 }}>{tr('Siguiendo')}</span>}
        </button>
      ))}
    </Sheet>
  );
}
