/**
 * Publicar (Social) — pantalla completa con la barra de abajo a la vista ("Publicar" en rojo).
 *   · ¿Qué quieres compartir? (emoji, # y ubicación) · Texto · Foto · Vídeo · Reel · Grabación · Historia
 *   · Miniaturas con ✕ y "Añadir más" · Ubicación · Categoría · Audiencia · Permitir comentarios · Compartir en mi canal
 *   · Ubicación = dónde se verá: todo el mundo, un país, una provincia o un municipio (ZonePicker; lo aplica el servidor)
 *   · Guardar borrador (solo en este móvil: texto y opciones, no las fotos) · Publicar
 * Reel = un vídeo (sale en Reels y en "Reels" de Mi canal). Grabación = publicar en mi canal una grabación de un directo mío.
 * Historia = el creador de estados de siempre (onStory). Lo comprueba todo el servidor (rutas /social/posts y /directos/recordings).
 */
import React, { useState, useEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { useAuthStore } from '../store/authStore';
import { useBackClose } from '../utils/backHandler';
import * as api from '../utils/social';
import { listRecordings, saveRecording, formatDuration } from '../utils/directos';
import { Icon, ChannelAvatar, Sheet, SocialLogo } from './SocialUI.jsx';
import { ZonePicker } from './SocialZone.jsx';
import MediaEditor from './MediaEditor.jsx';
import { editVideo } from '../utils/mediaEdit';
import { tr } from '../i18n';

const DRAFT_KEY = 'oldface-social-draft';
const EMOJIS = ['😀', '😂', '😍', '🥰', '😎', '🤩', '😉', '😊', '🙌', '👏', '👍', '🙏', '🔥', '✨', '🎉', '❤️', '💪', '🌅', '🏖️', '⛰️', '✈️', '🍕', '🎵', '📸'];
const PINK = 'linear-gradient(135deg,#FF2E7E,#E3125F)';
// Botones de tipo (colores de la referencia)
const KINDS = [
  { id: 'text', icon: 'type', label: 'Texto', bg: 'linear-gradient(160deg,#FF4F8B,#E0115F)' },
  { id: 'photo', icon: 'image', label: 'Foto', bg: 'linear-gradient(160deg,#2FA4FF,#1677E8)' },
  { id: 'video', icon: 'playCircle', label: 'Vídeo', bg: 'linear-gradient(160deg,#FF4B4B,#E3123B)' },
  { id: 'reel', icon: 'reelCam', label: 'Reel', bg: 'linear-gradient(160deg,#B84CFF,#8A2BE2)' },
  { id: 'recording', icon: 'reels', label: 'Grabación', bg: 'linear-gradient(160deg,#C04CF0,#9B2FD6)' },
  { id: 'story', icon: 'ring', label: 'Historia', bg: 'linear-gradient(160deg,#9D5CFF,#7B3FF2)' },
];

function readDraft() {
  try { return JSON.parse(localStorage.getItem(DRAFT_KEY) || 'null'); } catch { return null; }
}

export function PublishScreen({ S, onClose, onPosted, onStory, onSearch, onNotes, unread, toast }) {
  const { user } = useAuthStore();
  useBackClose(true, () => !busyRef.current && onClose());
  const draft = useRef(readDraft()).current;
  const [text, setText] = useState(draft?.text || '');
  const [files, setFiles] = useState([]);           // [{ file, url, type, duration }]
  const [reel, setReel] = useState(false);
  const [rec, setRec] = useState(null);              // grabación elegida
  const [zone, setZone] = useState(draft?.zone || null);   // null = todo el mundo
  const [zoneOpen, setZoneOpen] = useState(false);
  const [category, setCategory] = useState(draft?.category || 'otros');
  const [visibility, setVisibility] = useState(draft?.visibility || 'public');
  const [allowComments, setAllowComments] = useState(draft?.allowComments ?? true);
  const [inChannel, setInChannel] = useState(draft?.inChannel ?? true);
  const [progress, setProgress] = useState('');
  const [emojis, setEmojis] = useState(false);
  const [recs, setRecs] = useState(null);            // hoja "Grabación"
  const busyRef = useRef(false);
  busyRef.current = !!progress;
  const input = useRef(null);
  const textRef = useRef(null);
  const filesRef = useRef(files);
  filesRef.current = files;
  useEffect(() => () => filesRef.current.forEach(f => f.url && URL.revokeObjectURL(f.url)), []);
  useEffect(() => { if (draft) toast?.(tr('Borrador recuperado')); }, []); // eslint-disable-line

  const choose = (accept) => { input.current.accept = accept; input.current.click(); };
  /** Sube en segundo plano (la promesa con la URL se guarda en el elemento) */
  const startUpload = (file, ready) => { const p = api.uploadMedia(file, ready); p.catch(() => {}); return p; };

  // ── Editar antes de publicar (como en Estado): foto → JPEG nuevo · vídeo → recorte, giro, sonido… en el servidor ──
  const [editing, setEditing] = useState(null);      // { key, type, src }
  const openEditor = (f) => setEditing({ key: f.key, type: f.type, src: URL.createObjectURL(f.file) });
  const closeEditor = () => { if (editing) URL.revokeObjectURL(editing.src); setEditing(null); };   // Atrás: lo hace MediaEditor
  const applyEdit = async (result) => {
    const ed = editing;
    closeEditor();
    if (ed.type === 'image' && result.blob) {
      const blob = result.blob;
      const ready = Promise.resolve(blob);
      const url = await api.thumbUrl(blob);
      setFiles(l => l.map(f => {
        if (f.key !== ed.key) return f;
        if (f.url) URL.revokeObjectURL(f.url);
        return { ...f, file: blob, ready, url, edited: true, up: startUpload(blob, ready) };
      }));
    } else if (ed.type === 'video') {
      setFiles(l => l.map(f => (f.key === ed.key ? { ...f, edits: result.edits, edited: !!result.edits } : f)));
    }
  };
  /**
   * Varias fotos y vídeos a la vez (2026-12-03): hasta 10 en total. Al publicar, las fotos van juntas en una
   * publicación y cada vídeo en la suya. Cada foto se prepara (más pequeña) en cuanto se elige y su vista previa es una
   * miniatura, para que todo vaya rápido.
   */
  const pick = (e) => {
    const chosen = [...(e.target.files || [])].filter(f => /^(image|video)\//.test(f.type));
    e.target.value = '';
    if (!chosen.length) return;
    setRec(null);
    const room = Math.max(0, 10 - files.length);
    if (chosen.length > room) toast?.(tr('Máximo 10 fotos o vídeos a la vez'));
    // Cada foto o vídeo empieza a subirse en cuanto se elige (2026-12-06): al pulsar Publicar ya está subido o casi
    const added = chosen.slice(0, room).map(f => (f.type.startsWith('video/')
      ? { key: `${Date.now()}_${Math.random()}`, file: f, url: URL.createObjectURL(f), type: 'video' }
      : { key: `${Date.now()}_${Math.random()}`, file: f, url: null, type: 'image', ready: api.shrinkImage(f) }))
      .map(it => ({ ...it, up: startUpload(it.file, it.ready) }));
    setFiles(l => [...l, ...added]);
    for (const it of added) {
      if (it.type !== 'image') continue;
      it.ready.catch(() => {});
      api.thumbUrl(it.file).then(url => setFiles(l => (l.some(x => x.key === it.key) ? l.map(x => (x.key === it.key ? { ...x, url } : x)) : (URL.revokeObjectURL(url), l))));
    }
    if (!added.some(x => x.type === 'video') && !files.some(x => x.type === 'video')) setReel(false);
  };
  const removeAt = (i) => {
    if (files[i].url) URL.revokeObjectURL(files[i].url);
    const left = files.filter((_, k) => k !== i);
    if (!left.some(x => x.type === 'video')) setReel(false);
    setFiles(left);
  };
  const setDuration = (url, d) => setFiles(l => l.map(f => (f.url === url ? { ...f, duration: d } : f)));

  const kind = (id) => {
    if (id === 'text') { textRef.current?.focus(); return; }
    if (id === 'photo') { setReel(false); choose('image/*'); return; }
    if (id === 'video') { setReel(false); choose('video/*'); return; }
    if (id === 'reel') { setReel(true); if (!files.some(f => f.type === 'video')) choose('video/*'); return; }
    if (id === 'recording') {
      setRecs([]);
      listRecordings(user?.id).then(d => setRecs((d.recordings || []).filter(r => r.ownerId === user?.id))).catch(e => { setRecs(null); toast?.(e.message); });
      return;
    }
    // Historia: el creador de estados se abre ENCIMA de Publicar; Atrás vuelve aquí (2026-12-06)
    if (id === 'story') onStory?.();
  };
  const insert = (s) => {
    const el = textRef.current;
    const at = el?.selectionStart ?? text.length;
    const next = text.slice(0, at) + s + text.slice(el?.selectionEnd ?? at);
    setText(next.slice(0, 2200));
    requestAnimationFrame(() => { el?.focus(); el?.setSelectionRange(at + s.length, at + s.length); });
  };

  const saveDraft = () => {
    try {
      localStorage.setItem(DRAFT_KEY, JSON.stringify({ text, zone, category, visibility, allowComments, inChannel }));
      toast?.(files.length || rec ? tr('Borrador guardado (las fotos y vídeos no se guardan)') : tr('Borrador guardado'));
    } catch { toast?.(tr('No se pudo guardar el borrador')); }
  };
  const canPublish = !progress && (rec || text.trim() || files.length);

  const publish = async () => {
    if (!canPublish) return;
    try {
      if (rec) {
        setProgress(tr('Publicando…'));
        const title = text.trim().split('\n')[0].slice(0, 120);
        await saveRecording(rec.id, { published: true, visibility, zone, ...(title ? { title } : {}) });
      } else {
        // Se suben hasta 3 a la vez
        const urls = new Array(files.length);
        let done = 0;
        const say = () => setProgress(files.length > 1 ? tr('Subiendo {i} de {n}…', { i: Math.min(done + 1, files.length), n: files.length }) : tr('Subiendo…'));
        say();
        let next = 0;
        const worker = async () => {
          while (next < files.length) {
            const k = next++;
            // Ya se estaba subiendo desde que se eligió; si aquella subida falló, se intenta otra vez
            urls[k] = await (files[k].up || Promise.reject()).catch(() => api.uploadMedia(files[k].file, files[k].ready));
            if (files[k].type === 'video' && files[k].edits) urls[k] = await editVideo(urls[k], files[k].edits, { discardSource: true });
            done++; say();
          }
        };
        await Promise.all([worker(), worker(), worker()]);
        // Las fotos juntas en una publicación; cada vídeo, en la suya (los APK de antes solo muestran un vídeo por publicación)
        const photos = urls.filter((_, k) => files[k].type === 'image');
        const videos = urls.filter((_, k) => files[k].type === 'video');
        const groups = [...(photos.length ? [photos] : []), ...videos.map(v => [v])];
        if (!groups.length) groups.push([]);
        for (let g = 0; g < groups.length; g++) {
          setProgress(groups.length > 1 ? tr('Publicando {i} de {n}…', { i: g + 1, n: groups.length }) : tr('Publicando…'));
          const isVid = videos.includes(groups[g][0]);
          const r = await api.createPost({ text: text.trim(), media: groups[g], category, visibility, zone,
                                           allowComments, inChannel, reel: reel && isVid });
          onPosted?.(r.post, r.authors);
        }
      }
      try { localStorage.removeItem(DRAFT_KEY); } catch { /* sin almacenamiento */ }
      toast?.(tr('¡Publicado!'));
      setProgress('');
      onClose();
    } catch (e) { toast?.(e.message); setProgress(''); }
  };

  const box = { background: S.isDark ? S.card : '#F7F8FB', border: `1px solid ${S.border}`, borderRadius: 16 };
  const pill = { minWidth: 0, width: '100%', boxSizing: 'border-box', padding: '6px 32px 6px 14px', borderRadius: 999, border: `1.5px solid ${S.isDark ? 'rgba(255,255,255,0.25)' : '#C9CFDA'}`,
                 background: 'transparent', color: S.text, fontSize: 14, fontFamily: 'inherit', outline: 'none', appearance: 'none', WebkitAppearance: 'none' };
  const chevron = <span style={{ position: 'absolute', right: 12, top: '50%', transform: 'translateY(-50%) rotate(90deg)', pointerEvents: 'none', color: S.text, display: 'flex' }}><Icon name="chevron" size={15} stroke={2.6} /></span>;
  const row = (icon, label, control, last) => (
    <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '7px 2px', borderBottom: last ? 'none' : `1px solid ${S.border}` }}>
      <span style={{ color: S.red, display: 'flex', width: 26, justifyContent: 'center' }}>{icon}</span>
      <span style={{ flex: 1, fontSize: 15.5, fontWeight: 500 }}>{label}</span>
      {control}
    </div>
  );
  const toggle = (on, set, label) => (
    <button role="switch" aria-checked={on} aria-label={label} onClick={() => set(!on)} style={{ width: 52, height: 30, borderRadius: 999, border: 'none', cursor: 'pointer', padding: 3, flexShrink: 0,
             background: on ? '#22C55E' : (S.isDark ? '#3A4660' : '#CBD2DD'), display: 'flex', justifyContent: on ? 'flex-end' : 'flex-start', transition: 'background .15s' }}>
      <span style={{ width: 24, height: 24, borderRadius: '50%', background: '#fff', boxShadow: '0 1px 3px rgba(0,0,0,0.3)' }} />
    </button>
  );
  const tile = 'calc((100% - 24px) / 4)';

  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 55, background: S.surface, color: S.text, overflowY: 'auto', paddingTop: 'var(--sat, 0px)',
                  paddingBottom: 'calc(96px + env(safe-area-inset-bottom, 0px))' }}>
      {/* Cabecera: logo · buscar y avisos; debajo ✕ · Publicar (como la referencia) */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 12px 4px' }}>
        <SocialLogo S={S} onClick={() => !progress && onClose()} />
        <span style={{ flex: 1 }} />
        <button onClick={onSearch} aria-label={tr('Buscar')} style={roundBtn(S)}><Icon name="search" size={20} /></button>
        <button onClick={onNotes} aria-label={tr('Avisos')} style={{ ...roundBtn(S), position: 'relative' }}>
          <Icon name="bell" size={20} />
          {unread > 0 && <span style={{ position: 'absolute', top: 5, right: 6, width: 9, height: 9, borderRadius: 9, background: S.red, border: `2px solid ${S.surface}` }} />}
        </button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '2px 12px 10px' }}>
        <button onClick={() => !progress && onClose()} aria-label={tr('Cerrar')} style={{ background: 'none', border: 'none', color: S.text, cursor: 'pointer', padding: 4, display: 'flex' }}>
          <Icon name="close" size={24} />
        </button>
        <span style={{ flex: 1, textAlign: 'center', fontSize: 21, fontWeight: 700, paddingRight: 32 }}>{tr('Publicar')}</span>
      </div>

      <div style={{ padding: '0 12px', display: 'flex', flexDirection: 'column', gap: 14 }}>
        {/* ¿Qué quieres compartir? */}
        <div style={{ ...box, padding: '12px 12px 8px', display: 'flex', gap: 10 }}>
          <ChannelAvatar author={{ name: user?.name, avatar: user?.avatar }} size={42} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <textarea ref={textRef} value={text} onChange={e => setText(e.target.value)} maxLength={2200} rows={2} placeholder={tr('¿Qué quieres compartir?')}
                      style={{ width: '100%', boxSizing: 'border-box', resize: 'none', border: 'none', background: 'transparent', color: S.text, fontSize: 15.5, outline: 'none', fontFamily: 'inherit', padding: '8px 0 0', minHeight: 48 }} />
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 14, color: S.text }}>
              <button onClick={() => setEmojis(v => !v)} aria-label={tr('Emoji')} style={iconBtn}><Icon name="smile" size={22} /></button>
              <button onClick={() => insert('#')} aria-label={tr('Etiqueta')} style={{ ...iconBtn, fontSize: 22, fontWeight: 600, lineHeight: 1, color: S.text }}>#</button>
              <button onClick={() => setZoneOpen(true)} aria-label={tr('Ubicación')} style={iconBtn}><Icon name="pin" size={22} /></button>
            </div>
            {emojis && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 4, paddingTop: 8 }}>
                {EMOJIS.map(e => <button key={e} onClick={() => insert(e)} style={{ ...iconBtn, fontSize: 22, width: 36, height: 36 }}>{e}</button>)}
              </div>
            )}
          </div>
        </div>

        {/* Texto · Foto · Vídeo · Reel · Grabación · Historia */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 5 }}>
          {KINDS.map(k => {
            const on = (k.id === 'reel' && reel) || (k.id === 'recording' && !!rec);
            return (
              <button key={k.id} onClick={() => kind(k.id)} style={{ background: k.bg, border: on ? '2.5px solid #fff' : 'none', borderRadius: 12, color: '#fff', cursor: 'pointer',
                       padding: '9px 0 7px', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4, minWidth: 0,
                       boxShadow: on ? `0 0 0 2px ${S.red}` : '0 3px 10px rgba(0,0,0,0.15)' }}>
                <Icon name={k.icon} size={25} stroke={1.8} />
                <span style={{ fontSize: 11.5, fontWeight: 500, whiteSpace: 'nowrap' }}>{tr(k.label)}</span>
              </button>
            );
          })}
        </div>

        {/* Miniaturas */}
        {(files.length > 0 || rec) && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {rec && (
              <Thumb tile={tile} onRemove={() => setRec(null)}>
                {rec.poster ? <img src={rec.poster} alt="" style={thumbImg} /> : <span style={{ ...thumbImg, background: '#000', display: 'block' }} />}
                <PlayBadge duration={rec.duration} />
              </Thumb>
            )}
            {files.map((f, i) => (
              <Thumb key={f.key} tile={tile} onRemove={() => removeAt(i)} onEdit={progress ? null : () => openEditor(f)} edited={f.edited}>
                {f.type === 'video'
                  ? <video src={f.url} muted playsInline preload="metadata" onLoadedMetadata={e => setDuration(f.url, Math.round(e.currentTarget.duration || 0))} style={{ ...thumbImg, background: '#000' }} />
                  : f.url ? <img src={f.url} alt="" style={thumbImg} /> : <span style={{ ...thumbImg, display: 'block', background: S.chip }} />}
                {f.type === 'video' && <PlayBadge duration={f.duration} />}
              </Thumb>
            ))}
            {!rec && files.length < 10 && (
              <button onClick={() => choose('image/*,video/*')} style={{ width: tile, aspectRatio: '1 / 1', borderRadius: 12, border: `1.5px dashed ${S.isDark ? 'rgba(255,255,255,0.45)' : '#9AA3B2'}`,
                       background: 'transparent', color: S.text, cursor: 'pointer', display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 4, fontSize: 12.5 }}>
                <Icon name="plus" size={24} />{tr('Añadir más')}
              </button>
            )}
          </div>
        )}
        <input ref={input} type="file" accept="image/*,video/*" multiple hidden onChange={pick} />

        {/* Opciones */}
        <div>
          {row(<Icon name="pin" size={22} fill={S.red} color={S.red} />, tr('Ubicación'),
            <div style={{ position: 'relative', width: '46%' }}>
              <button onClick={() => setZoneOpen(true)} style={{ ...pill, textAlign: 'left', cursor: 'pointer', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                {zone ? api.zoneLabel(zone) : tr('Todo el mundo')}
              </button>{chevron}
            </div>)}
          {!rec && row(<Icon name="grid" size={21} fill={S.red} color={S.red} />, tr('Categoría'),
            <div style={{ position: 'relative', width: '46%' }}>
              <select value={category} onChange={e => setCategory(e.target.value)} style={pill}>
                {api.CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
              </select>{chevron}
            </div>)}
          {row(<Icon name="users" size={22} fill={S.red} color={S.red} />, tr('Audiencia'),
            <div style={{ position: 'relative', width: '46%' }}>
              <select value={visibility} onChange={e => setVisibility(e.target.value)} style={pill}>
                <option value="public">{tr('Pública')}</option>
                <option value="contacts">{tr('Solo mis contactos')}</option>
              </select>{chevron}
            </div>)}
          {!rec && row(<Icon name="comment" size={22} fill={S.red} color={S.red} />, tr('Permitir comentarios'), toggle(allowComments, setAllowComments, tr('Permitir comentarios')))}
          {!rec && row(<Icon name="share" size={22} color={S.red} stroke={2.6} />, tr('Compartir en mi canal'), toggle(inChannel, setInChannel, tr('Compartir en mi canal')), true)}
        </div>

        {/* Guardar borrador · Publicar */}
        <div style={{ display: 'flex', gap: 10, paddingTop: 4 }}>
          <button onClick={saveDraft} disabled={!!progress} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '13px 8px', borderRadius: 14,
                   border: `1.5px solid ${S.isDark ? 'rgba(255,255,255,0.3)' : '#C9CFDA'}`, background: S.isDark ? 'transparent' : '#fff', color: S.text, fontSize: 15.5, cursor: 'pointer', whiteSpace: 'nowrap' }}>
            <Icon name="folder" size={21} />{tr('Guardar borrador')}
          </button>
          <button onClick={publish} disabled={!canPublish} style={{ flex: 1, minWidth: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 10, padding: '13px 8px', borderRadius: 14,
                   border: 'none', background: PINK, color: '#fff', fontSize: 17, fontWeight: 600, cursor: canPublish ? 'pointer' : 'default', opacity: canPublish ? 1 : 0.55,
                   boxShadow: '0 6px 18px rgba(227,18,95,0.35)', whiteSpace: 'nowrap', overflow: 'hidden' }}>
            <Icon name="send" size={20} color="#fff" />{progress || tr('Publicar')}
          </button>
        </div>
      </div>

      {/* Fuera de esta pantalla (zIndex 55): si no, la barra de abajo (60) tapaba los botones del editor */}
      {editing && createPortal(<MediaEditor kind={editing.type} src={editing.src} onCancel={closeEditor} onDone={applyEdit} />, document.body)}

      {zoneOpen && <ZonePicker S={S} title={tr('¿Dónde se verá?')} value={zone} allowWorld onClose={() => setZoneOpen(false)} onPick={(z) => { setZone(z); setZoneOpen(false); }} />}

      {recs && (
        <Sheet S={S} onClose={() => setRecs(null)} title={tr('Elige una grabación')}>
          {!recs.length && <p style={{ padding: 24, textAlign: 'center', color: S.muted }}>{tr('Todavía no tienes grabaciones de directos')}</p>}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10, padding: 14 }}>
            {recs.map(r => (
              <button key={r.id} onClick={() => { files.forEach(f => f.url && URL.revokeObjectURL(f.url)); setFiles([]); setReel(false); setRec(r); setRecs(null);
                                                  if (!text.trim() && r.title) setText(r.title); }}
                      style={{ background: 'none', border: 'none', padding: 0, textAlign: 'left', color: S.text, cursor: 'pointer', minWidth: 0 }}>
                <span style={{ position: 'relative', display: 'block', aspectRatio: '16 / 10', borderRadius: 12, overflow: 'hidden', background: '#000' }}>
                  {r.poster && <img src={r.poster} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />}
                  {r.duration ? <span style={{ position: 'absolute', right: 6, bottom: 6, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 12, padding: '2px 7px', borderRadius: 6 }}>{formatDuration(r.duration)}</span> : null}
                </span>
                <span style={{ display: 'block', marginTop: 5, fontSize: 13.5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{r.title || tr('Directo')}</span>
                <span style={{ display: 'block', fontSize: 12, color: S.sub }}>{r.published ? tr('Publicada') : tr('Sin publicar')}</span>
              </button>
            ))}
          </div>
        </Sheet>
      )}
    </div>
  );
}

const roundBtn = (S) => ({ width: 40, height: 40, borderRadius: '50%', border: 'none', cursor: 'pointer', flexShrink: 0, background: S.chip, color: S.text,
                           display: 'flex', alignItems: 'center', justifyContent: 'center' });
const iconBtn = { background: 'none', border: 'none', cursor: 'pointer', padding: 0, color: 'inherit', display: 'flex', alignItems: 'center', justifyContent: 'center' };
const thumbImg = { width: '100%', height: '100%', objectFit: 'cover', borderRadius: 12, display: 'block' };

function Thumb({ tile, onRemove, onEdit, edited, children }) {
  return (
    <div style={{ position: 'relative', width: tile, aspectRatio: '1 / 1' }}>
      {children}
      {onEdit && (
        <button onClick={onEdit} aria-label={tr('Editar')} style={{ position: 'absolute', top: 4, left: 4, width: 24, height: 24, borderRadius: '50%', border: '1.5px solid #fff',
                 background: edited ? '#22C55E' : 'rgba(0,0,0,0.75)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
          <Icon name="edit" size={12} color="#fff" stroke={2.6} />
        </button>
      )}
      <button onClick={onRemove} aria-label={tr('Quitar')} style={{ position: 'absolute', top: 4, right: 4, width: 22, height: 22, borderRadius: '50%', border: '1.5px solid #fff',
               background: 'rgba(0,0,0,0.75)', color: '#fff', cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 0 }}>
        <Icon name="close" size={12} color="#fff" stroke={3} />
      </button>
    </div>
  );
}

function PlayBadge({ duration }) {
  return (
    <>
      <span style={{ position: 'absolute', inset: 0, display: 'flex', alignItems: 'center', justifyContent: 'center', pointerEvents: 'none' }}>
        <span style={{ width: 34, height: 34, borderRadius: '50%', border: '2px solid #fff', background: 'rgba(0,0,0,0.35)', display: 'flex', alignItems: 'center', justifyContent: 'center', paddingLeft: 3, boxSizing: 'border-box' }}>
          <Icon name="play" size={14} color="#fff" fill="#fff" />
        </span>
      </span>
      {duration ? <span style={{ position: 'absolute', right: 5, bottom: 5, background: 'rgba(0,0,0,0.7)', color: '#fff', fontSize: 11.5, padding: '1px 6px', borderRadius: 6 }}>{formatDuration(duration)}</span> : null}
    </>
  );
}
