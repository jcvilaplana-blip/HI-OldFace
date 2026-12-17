/**
 * SettingsPage — Ajustes de usuario estilo WhatsApp
 * Avatar, nombre, estado, teléfono, notificaciones, privacidad, etc.
 */
import React, { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../store/authStore';
import { useThemeStore, DARK, LIGHT } from '../store/themeStore';
import Avatar from '../components/Avatar.jsx';
import { usePrefsStore, MESSAGE_TONES, LOCK_AFTER } from '../store/prefsStore';
import { playTone } from '../utils/sounds';
import { biometricAvailable, verifyBiometric } from '../components/AppLock.jsx';
import LinkedDevicesSheet from '../components/LinkedDevicesSheet.jsx';
import { openAvatar } from '../components/AvatarViewer.jsx';
import { useCandidates, PeoplePicker, Sheet, PrimaryBtn } from '../components/GroupSheets.jsx';
import { getPrivacy, savePrivacy, privacyModeLabel, getAccountEmail } from '../utils/account';
import AccountEmailSheet from '../components/AccountEmailSheet.jsx';
import { tr, getLanguageChoice, setLanguageChoice } from '../i18n';

const BRAND   = '#3D5A80';
const BACKEND = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';

/** Recorta y comprime la imagen a 150×150 JPEG < 30KB */
function compressAvatar(file) {
  return new Promise((resolve) => {
    const reader = new FileReader();
    reader.onload = (ev) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        canvas.width  = 150;
        canvas.height = 150;
        const ctx = canvas.getContext('2d');
        // Recorte cuadrado centrado
        const side = Math.min(img.width, img.height);
        const sx   = (img.width  - side) / 2;
        const sy   = (img.height - side) / 2;
        ctx.drawImage(img, sx, sy, side, side, 0, 0, 150, 150);
        resolve(canvas.toDataURL('image/jpeg', 0.75));
      };
      img.src = ev.target.result;
    };
    reader.readAsDataURL(file);
  });
}

export default function SettingsPage() {
  const navigate = useNavigate();
  const { user, setUser, logout } = useAuthStore();
  const { theme, setTheme } = useThemeStore();
  const isDark = theme === 'dark';

  const [editName, setEditName] = useState(false);
  const [editStatus, setEditStatus] = useState(false);
  const [name, setName] = useState(user?.name || '');
  const [status, setStatus] = useState(user?.status || tr('¡Hola! Estoy usando OldFace 👋'));
  const [avatarSrc, setAvatarSrc] = useState(user?.avatar || null);
  const [saving, setSaving] = useState(false);
  const [showDevices, setShowDevices] = useState(false);
  const [email, setEmail] = useState(undefined);   // undefined: aún no se sabe · null: la cuenta no tiene
  const [showEmail, setShowEmail] = useState(false);
  useEffect(() => { getAccountEmail().then(setEmail).catch(() => { /* sin conexión: no se enseña */ }); }, []);
  const fileRef = useRef(null);

  // ── Avatar upload — comprime a 150×150 JPEG y guarda en backend + localStorage ──
  const handleAvatarChange = async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 10 * 1024 * 1024) { alert(tr('La imagen no puede superar 10MB')); return; }
    try {
      const compressed = await compressAvatar(file);
      setAvatarSrc(compressed);
      setUser({ ...user, avatar: compressed });
      // Guardar en backend para que otros usuarios puedan ver la foto
      fetch(`${BACKEND}/user/avatar`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ userId: user.id, avatar: compressed }),
      }).catch(() => {});
    } catch {
      alert(tr('No se pudo procesar la imagen'));
    }
  };

  // ── Save name ──
  const saveName = async () => {
    if (!name.trim()) return;
    setSaving(true);
    await new Promise(r => setTimeout(r, 400)); // simula guardado
    setUser({ ...user, name: name.trim() });
    setSaving(false);
    setEditName(false);
  };

  // ── Save status ──
  const saveStatus = async () => {
    setSaving(true);
    await new Promise(r => setTimeout(r, 300));
    setUser({ ...user, status: status.trim() });
    setSaving(false);
    setEditStatus(false);
  };

  // ── Logout ──
  const handleLogout = () => {
    if (window.confirm(tr('¿Seguro que quieres cerrar sesión?'))) {
      usePrefsStore.getState().disableLock();   // el bloqueo es de esta sesión
      logout();
      navigate('/login', { replace: true });
    }
  };

  // Estilos dinámicos según tema
  const bg       = isDark ? 'linear-gradient(160deg, #293241 0%, #141A2A 100%)' : undefined;
  const cardBg   = isDark ? '#2F3A4D' : 'white';
  const labelClr = isDark ? '#98C1D9' : '#6b7280';
  const textClr  = isDark ? '#E0FBFC' : '#1f2937';
  const borderClr= isDark ? 'rgba(255,255,255,0.07)' : '#f9fafb';

  return (
    <div className="flex flex-col h-screen overflow-hidden" style={{ background: bg, backgroundColor: isDark ? undefined : '#f9fafb' }}>
      {/* ── Header ── */}
      <div
        className="flex-shrink-0 px-4 pb-4"
        style={{ backgroundColor: isDark ? '#222A38' : BRAND, paddingTop: 'var(--sat)', borderBottom: isDark ? '1px solid rgba(255,255,255,0.07)' : 'none' }}
      >
        <div className="flex items-center gap-3 pt-2">
          <button onClick={() => navigate(-1)} className="text-white p-1 -ml-1 active:opacity-70">
            <svg className="w-6 h-6" fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M15 19l-7-7 7-7" />
            </svg>
          </button>
          <h1 className="text-white font-black text-xl">{tr('Ajustes')}</h1>
        </div>
      </div>

      <div className="flex-1 overflow-y-auto scroll-hide">
        {/* ── Perfil card ── */}
        <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
          {/* Avatar section */}
          <div className="flex flex-col items-center pt-8 pb-6 px-4" style={{ background: isDark ? `linear-gradient(to bottom, rgba(119,189,148,0.12), ${cardBg})` : `linear-gradient(to bottom, ${BRAND}15, white)` }}>
            <div className="relative mb-4">
              {avatarSrc ? (
                <img
                  src={avatarSrc}
                  alt={tr('Avatar')}
                  onClick={() => openAvatar(avatarSrc, user?.name)}
                  className="w-24 h-24 rounded-full object-cover border-4 border-white shadow-lg cursor-pointer"
                />
              ) : (
                <div
                  className="w-24 h-24 rounded-full flex items-center justify-center border-4 border-white shadow-lg"
                  style={{ backgroundColor: BRAND }}
                >
                  <span className="text-white text-4xl font-black">
                    {(user?.name || 'U')[0].toUpperCase()}
                  </span>
                </div>
              )}
              {/* Camera button */}
              <button
                onClick={() => fileRef.current?.click()}
                className="absolute bottom-0 right-0 w-9 h-9 rounded-full flex items-center justify-center shadow-md active:opacity-80 border-2 border-white"
                style={{ backgroundColor: BRAND }}
              >
                <svg className="w-5 h-5 text-white" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 9a2 2 0 012-2h.93a2 2 0 001.664-.89l.812-1.22A2 2 0 0110.07 4h3.86a2 2 0 011.664.89l.812 1.22A2 2 0 0018.07 7H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9z" />
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 13a3 3 0 11-6 0 3 3 0 016 0z" />
                </svg>
              </button>
              <input ref={fileRef} type="file" accept="image/*" className="hidden" onChange={handleAvatarChange} />
            </div>
            <p className="text-xs font-medium" style={{ color: labelClr }}>{tr('Toca la cámara para cambiar tu foto')}</p>
          </div>

          {/* Nombre */}
          <div className="px-5 py-4" style={{ borderTop: `1px solid ${borderClr}` }}>
            <p className="text-xs font-bold mb-1.5" style={{ color: BRAND }}>{tr('TU NOMBRE')}</p>
            {editName ? (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={name}
                  onChange={e => setName(e.target.value)}
                  maxLength={40}
                  autoFocus
                  className="flex-1 font-semibold text-base outline-none border-b-2 pb-1 bg-transparent"
                  style={{ borderBottomColor: BRAND, color: textClr }}
                />
                <button onClick={saveName} disabled={saving}
                  className="text-sm font-bold px-3 py-1 rounded-xl text-white active:opacity-80"
                  style={{ backgroundColor: BRAND }}
                >
                  {saving ? '...' : tr('Guardar')}
                </button>
                <button onClick={() => { setEditName(false); setName(user?.name || ''); }}
                  className="text-sm font-semibold px-2 py-1"
                  style={{ color: labelClr }}
                >{tr('Cancelar')}</button>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <p className="font-semibold text-base" style={{ color: textClr }}>{user?.name || tr('Sin nombre')}</p>
                <button onClick={() => setEditName(true)} className="p-1.5 rounded-lg">
                  <svg className="w-4 h-4" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </button>
              </div>
            )}
          </div>

          {/* Estado / Info */}
          <div className="px-5 py-4" style={{ borderTop: `1px solid ${borderClr}` }}>
            <p className="text-xs font-bold mb-1.5" style={{ color: BRAND }}>{tr('ESTADO')}</p>
            {editStatus ? (
              <div className="flex items-start gap-2">
                <textarea
                  value={status}
                  onChange={e => setStatus(e.target.value)}
                  maxLength={120}
                  rows={2}
                  autoFocus
                  className="flex-1 font-medium text-sm outline-none border-b-2 pb-1 resize-none bg-transparent"
                  style={{ borderBottomColor: BRAND, color: textClr }}
                />
                <div className="flex flex-col gap-1 flex-shrink-0">
                  <button onClick={saveStatus} disabled={saving}
                    className="text-xs font-bold px-3 py-1 rounded-xl text-white"
                    style={{ backgroundColor: BRAND }}
                  >
                    {saving ? '...' : 'OK'}
                  </button>
                  <button onClick={() => { setEditStatus(false); setStatus(user?.status || ''); }}
                    className="text-xs font-semibold px-2 py-1"
                    style={{ color: labelClr }}
                  >
                    ✕
                  </button>
                </div>
              </div>
            ) : (
              <div className="flex items-center justify-between">
                <p className="font-medium text-sm flex-1 pr-2" style={{ color: labelClr }}>{user?.status || tr('¡Hola! Estoy usando OldFace 👋')}</p>
                <button onClick={() => setEditStatus(true)} className="p-1.5 rounded-lg flex-shrink-0">
                  <svg className="w-4 h-4" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
                    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 5H6a2 2 0 00-2 2v11a2 2 0 002 2h11a2 2 0 002-2v-5m-1.414-9.414a2 2 0 112.828 2.828L11.828 15H9v-2.828l8.586-8.586z" />
                  </svg>
                </button>
              </div>
            )}
          </div>

          {/* Teléfono (solo lectura) */}
          <div className="px-5 py-4" style={{ borderTop: `1px solid ${borderClr}` }}>
            <p className="text-xs font-bold mb-1.5" style={{ color: BRAND }}>{tr('TELÉFONO')}</p>
            <p className="font-semibold text-base" style={{ color: textClr }}>{user?.phone || '—'}</p>
          </div>

          {/* Email al que llegan los códigos para entrar */}
          {email !== undefined && (
            <button onClick={() => setShowEmail(true)} className="w-full flex items-center px-5 py-4 text-left" style={{ borderTop: `1px solid ${borderClr}` }}>
              <span className="flex-1 min-w-0">
                <span className="block text-xs font-bold mb-1.5" style={{ color: BRAND }}>{tr('EMAIL PARA ENTRAR')}</span>
                <span className="block font-semibold text-base truncate" style={{ color: email ? textClr : '#ef4444' }}>{email || tr('Sin email: añádelo para no perder tu cuenta')}</span>
              </span>
              <span className="text-sm font-bold flex-shrink-0 pl-3" style={{ color: isDark ? '#98C1D9' : BRAND }}>{email ? tr('Cambiar') : tr('Añadir')}</span>
            </button>
          )}
        </div>

        {/* ── Dispositivos vinculados (ordenador / tablet con la misma cuenta) ── */}
        <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
          <button onClick={() => setShowDevices(true)} className="w-full flex items-center gap-3 px-5 py-4 text-left">
            <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0" style={{ backgroundColor: isDark ? 'rgba(152,193,217,0.15)' : '#E3EDF2' }}>
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke={isDark ? '#98C1D9' : BRAND} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <rect x="2" y="4" width="14" height="10" rx="2"/><path d="M6 18h6M9 14v4"/><rect x="17" y="8" width="5" height="12" rx="1"/>
              </svg>
            </span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-sm" style={{ color: textClr }}>{tr('Dispositivos vinculados')}</span>
              <span className="block text-xs mt-0.5" style={{ color: labelClr }}>{tr('Usa OldFace en el ordenador o en una tablet')}</span>
            </span>
            <svg className="w-4 h-4" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>
        {showEmail && <AccountEmailSheet email={email} onClose={() => setShowEmail(false)} onChanged={e => { setEmail(e); setShowEmail(false); }} />}
        {showDevices && <LinkedDevicesSheet onClose={() => setShowDevices(false)} />}

        {/* ── Recordatorios (aviso a la hora elegida; también los propone Willy) ── */}
        <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
          <button onClick={() => navigate('/reminders')} className="w-full flex items-center gap-3 px-5 py-4 text-left">
            <span className="w-10 h-10 rounded-xl flex items-center justify-center flex-shrink-0 text-xl" style={{ backgroundColor: isDark ? 'rgba(152,193,217,0.15)' : '#E3EDF2' }}>⏰</span>
            <span className="flex-1 min-w-0">
              <span className="block font-semibold text-sm" style={{ color: textClr }}>{tr('Recordatorios')}</span>
              <span className="block text-xs mt-0.5" style={{ color: labelClr }}>{tr('Te avisamos a la hora que elijas')}</span>
            </span>
            <svg className="w-4 h-4" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          </button>
        </div>

        {/* ── Willy: analizar mis fotos, vídeos, audios y documentos (para encontrarlos por su contenido) ── */}
        <MediaAnalysisCard userId={user?.id} cardBg={cardBg} textClr={textClr} labelClr={labelClr} />

        {/* ── Sección: Sonidos (tono de mensaje) ── */}
        <ToneSection userId={user?.id} cardBg={cardBg} textClr={textClr} labelClr={labelClr} borderClr={borderClr} isDark={isDark} />

        {/* ── Sección: Bloqueo de la app (PIN + huella/cara) ── */}
        <LockSection cardBg={cardBg} textClr={textClr} labelClr={labelClr} borderClr={borderClr} isDark={isDark} />

        {/* ── Sección: Privacidad ── */}
        <PrivacySection user={user} isDark={isDark} cardBg={cardBg} textClr={textClr} labelClr={labelClr} borderClr={borderClr} />

        {/* ── Sección: Apariencia ── */}
        <AppearanceSection isDark={isDark} setTheme={setTheme} cardBg={cardBg} textClr={textClr} borderClr={borderClr} />

        {/* ── Sección: Idioma ── */}
        <LanguageSection cardBg={cardBg} textClr={textClr} labelClr={labelClr} borderClr={borderClr} isDark={isDark} />

        {/* ── Sección: Almacenamiento ── */}
        <SettingsSection title={tr('Almacenamiento y datos')} icon="💾" cardBg={cardBg} textClr={textClr} labelClr={labelClr} borderClr={borderClr} items={[
          { label: tr('Uso de red'), value: '—' },
          { label: tr('Descarga automática'), value: 'WiFi' },
        ]} />

        {/* ── Sección: Ayuda ── */}
        <HelpSection navigate={navigate} cardBg={cardBg} textClr={textClr} labelClr={labelClr} borderClr={borderClr} />

        {/* ── Cerrar sesión ── */}
        <div className="mx-4 mb-8 mt-2">
          <button
            onClick={handleLogout}
            className="w-full py-4 rounded-2xl font-bold text-base transition-colors shadow-sm"
            style={{
              color: '#ef4444',
              backgroundColor: isDark ? 'rgba(239,68,68,0.08)' : 'white',
              border: isDark ? '1.5px solid rgba(239,68,68,0.25)' : '2px solid #fee2e2',
            }}
          >{tr('Cerrar sesión')}</button>
        </div>
      </div>
    </div>
  );
}

// ── Cabecera de tarjeta (mismo estilo que SettingsSection) ──
function CardTitle({ children, labelClr, borderClr }) {
  return (
    <div className="px-5 py-3" style={{ borderBottom: `1px solid ${borderClr}` }}>
      <p className="text-xs font-black tracking-wider uppercase" style={{ color: labelClr }}>{children}</p>
    </div>
  );
}

/**
 * Willy puede buscar por lo que hay DENTRO de los archivos que envío (lo que se ve en fotos y vídeos, lo que digo en
 * audios, el texto de documentos). Activado por defecto; al desactivarlo el servidor borra lo ya analizado.
 */
function MediaAnalysisCard({ userId, cardBg, textClr, labelClr }) {
  const [on, setOn] = useState(null);
  useEffect(() => {
    if (!userId) return;
    fetch(`${BACKEND}/user/prefs?userId=${encodeURIComponent(userId)}`).then(r => (r.ok ? r.json() : null))
      .then(p => setOn(p ? p.mediaAnalysis !== false : true)).catch(() => setOn(true));
  }, [userId]);
  const toggle = async () => {
    const next = !on;
    setOn(next);
    try {
      const r = await fetch(`${BACKEND}/user/prefs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ userId, mediaAnalysis: next }) });
      if (!r.ok) throw new Error();
    } catch { setOn(!next); }
  };
  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <div className="flex items-center gap-3 px-5 py-4">
        <span className="flex-1 min-w-0">
          <span className="block font-semibold text-sm" style={{ color: textClr }}>{tr('Willy: buscar dentro de mis archivos')}</span>
          <span className="block text-xs mt-0.5" style={{ color: labelClr }}>
            {tr('Analiza en nuestro servidor lo que se ve en las fotos y vídeos que envías, lo que dices en tus audios y el texto de tus documentos, para que Willy los encuentre. Si lo desactivas, se borra lo analizado.')}
          </span>
        </span>
        {on !== null && <Toggle on={on} onPress={toggle} label={tr('Willy: buscar dentro de mis archivos')} />}
      </div>
    </div>
  );
}

function Toggle({ on, onPress, label }) {
  return (
    <button onClick={onPress} aria-label={label} aria-pressed={on}
      className="relative w-12 h-6 rounded-full transition-colors duration-200 flex items-center flex-shrink-0"
      style={{ backgroundColor: on ? BRAND : 'rgba(120,140,170,0.3)' }}>
      <span className="absolute w-5 h-5 bg-white rounded-full shadow-sm transition-transform duration-200"
        style={{ transform: on ? 'translateX(26px)' : 'translateX(2px)' }} />
    </button>
  );
}

// ── Sonidos: tono de los mensajes nuevos (desplegable; suena al elegirlo y con ▶) ──
function ToneSection({ userId, cardBg, textClr, labelClr, borderClr, isDark }) {
  const tone = usePrefsStore(s => s.messageTone);
  const setTone = usePrefsStore(s => s.setMessageTone);
  const silent = tone === 'ninguno';
  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <CardTitle labelClr={labelClr} borderClr={borderClr}>{tr('🔔 Sonidos · Tono de mensaje')}</CardTitle>
      <div className="flex items-center gap-3 px-5 pt-4 pb-2">
        <div className="relative flex-1 min-w-0">
          <select value={tone} aria-label={tr('Tono de mensaje')}
            onChange={e => { setTone(e.target.value, userId); playTone(e.target.value); }}
            className="w-full appearance-none font-semibold text-sm rounded-xl pl-4 pr-10 py-3 outline-none"
            style={{ backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3EDF2', color: textClr, border: 'none', colorScheme: isDark ? 'dark' : 'light' }}>
            {MESSAGE_TONES.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
          </select>
          <svg className="w-4 h-4 absolute right-3 top-1/2 -translate-y-1/2 pointer-events-none" style={{ color: labelClr }}
            fill="none" stroke="currentColor" viewBox="0 0 24 24">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M19 9l-7 7-7-7" />
          </svg>
        </div>
        <button onClick={() => playTone(tone)} disabled={silent} aria-label={tr('Escuchar el tono')}
          className="w-11 h-11 rounded-xl flex items-center justify-center flex-shrink-0 active:opacity-80"
          style={{ backgroundColor: BRAND, opacity: silent ? 0.4 : 1 }}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="white"><path d="M8 5v14l11-7z" /></svg>
        </button>
      </div>
      <p className="px-5 pb-4 pt-1 text-xs" style={{ color: labelClr }}>{tr('Suena al recibir un mensaje, también con la app cerrada. Las llamadas usan el tono de llamada del móvil.')}</p>
    </div>
  );
}

// ── Privacidad: quién ve mi última vez, mi foto de perfil y mis estados ──
const PRIVACY_ROWS = [
  { key: 'lastSeen', label: 'Última vez', title: 'Quién puede ver mi última vez',
    hint: 'Quien no pueda verla tampoco verá cuándo estás en línea.' },
  { key: 'photo',    label: 'Foto de perfil', title: 'Quién puede ver mi foto de perfil',
    hint: 'Quien no pueda verla verá la inicial de tu nombre.' },
  { key: 'status',   label: 'Estado', title: 'Quién puede ver mis estados',
    hint: 'Se aplica a los estados que publiques a partir de ahora.' },
];

function PrivacySection({ user, isDark, cardBg, textClr, labelClr, borderClr }) {
  const [privacy, setPrivacy] = useState(null);
  const [error, setError]     = useState('');
  const [editing, setEditing] = useState(null);   // fila de PRIVACY_ROWS
  const [readReceipts, setReadReceipts] = useState(true);

  useEffect(() => { getPrivacy().then(setPrivacy).catch(e => setError(e.message)); }, []);

  const save = async (key, rule) => {
    const prev = privacy;
    setEditing(null);
    setPrivacy(p => ({ ...p, [key]: rule }));
    try { setPrivacy(await savePrivacy({ [key]: rule })); setError(''); }
    catch (e) { setPrivacy(prev); setError(e.message); }
  };

  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <CardTitle labelClr={labelClr} borderClr={borderClr}>🔒 {tr('Privacidad')}</CardTitle>
      {PRIVACY_ROWS.map(row => (
        <button key={row.key} onClick={() => privacy && setEditing(row)} disabled={!privacy}
          className="w-full flex items-center justify-between gap-3 px-5 py-4 text-left"
          style={{ borderBottom: `1px solid ${borderClr}` }}>
          <span className="font-semibold text-sm" style={{ color: textClr }}>{tr(row.label)}</span>
          <span className="flex items-center gap-1.5 min-w-0">
            <span className="text-sm font-medium truncate" style={{ color: labelClr }}>
              {privacy ? privacyModeLabel(privacy[row.key]) : '…'}
            </span>
            <svg className="w-4 h-4 flex-shrink-0" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          </span>
        </button>
      ))}
      <div className="flex items-center justify-between px-5 py-4">
        <p className="font-semibold text-sm" style={{ color: textClr }}>{tr('Confirmación de lectura')}</p>
        <Toggle on={readReceipts} label={tr('Confirmación de lectura')} onPress={() => setReadReceipts(v => !v)} />
      </div>
      {error && <p className="px-5 pb-4 text-xs font-semibold" style={{ color: '#ef4444' }}>{error}</p>}

      {editing && privacy && (
        <PrivacyOptionSheet user={user} isDark={isDark} row={editing} rule={privacy[editing.key]}
          onClose={() => setEditing(null)} onSave={(rule) => save(editing.key, rule)} />
      )}
    </div>
  );
}

/** Hoja con las opciones: Mis contactos · Mis contactos excepto… · Nadie (en OldFace no hay "Todos") */
function PrivacyOptionSheet({ user, isDark, row, rule, onClose, onSave }) {
  const T = isDark ? DARK : LIGHT;
  const { candidates, loading } = useCandidates(user?.id);
  const [mode, setMode]       = useState(rule.mode);
  const [except, setExcept]   = useState(new Set(rule.mode === 'except' ? rule.userIds : []));
  const [picking, setPicking] = useState(false);

  const toggle = (id) => setExcept(prev => { const n = new Set(prev); n.has(id) ? n.delete(id) : n.add(id); return n; });

  if (picking) {
    return (
      <Sheet T={T} isDark={isDark} z={620} onClose={() => setPicking(false)} onBack={() => setPicking(false)}
        title={tr('Mis contactos excepto…')}
        subtitle={except.size ? tr('{n} elegidas', { n: except.size }) : tr('Elige a quién ocultarlo')}
        footer={<PrimaryBtn onClick={() => setPicking(false)}>{tr('Listo')}</PrimaryBtn>}>
        <PeoplePicker T={T} isDark={isDark} people={candidates} selected={except} loading={loading} onToggle={toggle}
          emptyText={tr('No hay contactos en OldFace todavía')} />
      </Sheet>
    );
  }

  const options = [
    { key: 'contacts', title: tr('Mis contactos'),          sub: tr('Tus contactos de la agenda y con quien has escrito por chat') },
    { key: 'except',   title: tr('Mis contactos excepto…'), sub: except.size ? tr('Oculto a {size} persona{p1}', { size: except.size, p1: except.size === 1 ? '' : 's' }) : tr('Elige a quién ocultarlo'), pickable: true },
    { key: 'none',     title: tr('Nadie'),                  sub: tr('No lo verá nadie') },
    // "Solo compartir con…" solo existe en los estados y se elige al publicar uno
    ...(rule.mode === 'only' ? [{ key: 'only', title: tr('Solo compartir con…'), sub: tr('{n} elegidas', { n: rule.userIds.length }) }] : []),
  ];
  const invalid = mode === 'except' && except.size === 0;
  const result = () => ({ mode, userIds: mode === 'except' ? [...except] : mode === 'only' ? rule.userIds : [] });

  return (
    <Sheet T={T} isDark={isDark} z={600} title={tr(row.title)} onClose={onClose}
      footer={<PrimaryBtn disabled={invalid} onClick={() => onSave(result())}>
        {invalid ? tr('Elige al menos una persona') : tr('Guardar')}
      </PrimaryBtn>}>
      {options.map(o => {
        const on = mode === o.key;
        return (
          <div key={o.key} role="radio" aria-checked={on}
            onClick={() => { setMode(o.key); if (o.pickable && !except.size) setPicking(true); }}
            style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '14px 18px', cursor: 'pointer', borderBottom: `1px solid ${T.border}` }}>
            <span style={{ width: 22, height: 22, borderRadius: '50%', border: `2px solid ${on ? BRAND : T.borderStrong}`, flexShrink: 0,
                           display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {on && <span style={{ width: 11, height: 11, borderRadius: '50%', background: BRAND }} />}
            </span>
            <span style={{ flex: 1, minWidth: 0 }}>
              <span style={{ display: 'block', fontSize: 15, fontWeight: 800, color: T.textPrimary }}>{o.title}</span>
              <span style={{ display: 'block', fontSize: 12, color: T.textSecondary }}>{o.sub}</span>
            </span>
            {o.pickable && (
              <button onClick={(e) => { e.stopPropagation(); setMode(o.key); setPicking(true); }}
                style={{ background: 'none', border: 'none', color: BRAND, fontWeight: 800, fontSize: 13, cursor: 'pointer' }}>{tr('Elegir')}</button>
            )}
          </div>
        );
      })}
      <p style={{ margin: 0, padding: '12px 18px', fontSize: 12, color: T.textMuted, lineHeight: 1.5 }}>{tr(row.hint)}</p>
    </Sheet>
  );
}

// ── Ayuda: centro de ayuda, términos y privacidad, eliminar cuenta ──
function HelpSection({ navigate, cardBg, textClr, labelClr, borderClr }) {
  const chevron = (
    <svg className="w-4 h-4 flex-shrink-0" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
    </svg>
  );
  const link = (label, to, color = textClr) => (
    <button onClick={() => navigate(to)} className="w-full flex items-center justify-between px-5 py-4 text-left"
      style={{ borderBottom: `1px solid ${borderClr}` }}>
      <span className="font-semibold text-sm" style={{ color }}>{label}</span>
      {chevron}
    </button>
  );
  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <CardTitle labelClr={labelClr} borderClr={borderClr}>❓ {tr('Ayuda')}</CardTitle>
      {link(tr('Centro de ayuda'), '/help')}
      {link(tr('Términos y política de privacidad'), '/legal')}
      {link(tr('Eliminar cuenta'), '/delete-account', '#ef4444')}
      <div className="flex items-center justify-between px-5 py-4">
        <p className="font-semibold text-sm" style={{ color: textClr }}>{tr('Información de la app')}</p>
        <span className="text-sm font-medium" style={{ color: labelClr }}>v1.0.0</span>
      </div>
    </div>
  );
}

// ── Bloqueo de la app: PIN de 4-6 cifras + huella/cara + cuándo se bloquea ──
function LockSection({ cardBg, textClr, labelClr, borderClr, isDark }) {
  const lock = usePrefsStore(s => s.lock);
  const { setLockOption, disableLock } = usePrefsStore.getState();
  const [pinSheet, setPinSheet] = useState(false);   // false | 'enable' | 'change'
  const [bioOk, setBioOk] = useState(false);

  useEffect(() => { biometricAvailable().then(setBioOk); }, []);

  const toggleBio = async () => {
    if (lock.biometric) { setLockOption({ biometric: false }); return; }
    try { await verifyBiometric(tr('Activar huella o cara')); setLockOption({ biometric: true }); } catch { /* canceló */ }
  };

  const row = (children, last) => (
    <div className="flex items-center justify-between gap-3 px-5 py-4" style={{ borderBottom: last ? 'none' : `1px solid ${borderClr}` }}>
      {children}
    </div>
  );

  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <CardTitle labelClr={labelClr} borderClr={borderClr}>{tr('🔒 Bloqueo de la app')}</CardTitle>
      {row(<>
        <div className="min-w-0">
          <p className="font-semibold text-sm" style={{ color: textClr }}>{tr('Bloquear con PIN')}</p>
          <p className="text-xs mt-0.5" style={{ color: labelClr }}>{tr('Pide el PIN al abrir OldFace')}</p>
        </div>
        <Toggle on={lock.enabled} label={tr('Bloquear con PIN')} onPress={() => (lock.enabled ? disableLock() : setPinSheet('enable'))} />
      </>, !lock.enabled)}

      {lock.enabled && <>
        {bioOk && row(<>
          <div className="min-w-0">
            <p className="font-semibold text-sm" style={{ color: textClr }}>{tr('Desbloquear con huella o cara')}</p>
            <p className="text-xs mt-0.5" style={{ color: labelClr }}>{tr('El PIN sigue sirviendo siempre')}</p>
          </div>
          <Toggle on={lock.biometric} label={tr('Desbloquear con huella o cara')} onPress={toggleBio} />
        </>)}
        <div className="px-5 py-4" style={{ borderBottom: `1px solid ${borderClr}` }}>
          <p className="font-semibold text-sm mb-2" style={{ color: textClr }}>{tr('Bloquear automáticamente')}</p>
          <div className="flex flex-wrap gap-2">
            {LOCK_AFTER.map(o => (
              <button key={o.secs} onClick={() => setLockOption({ after: o.secs })}
                className="px-3 py-1.5 rounded-full text-xs font-bold"
                style={lock.after === o.secs
                  ? { backgroundColor: BRAND, color: 'white' }
                  : { backgroundColor: isDark ? 'rgba(255,255,255,0.08)' : '#E3EDF2', color: textClr }}>
                {o.label}
              </button>
            ))}
          </div>
        </div>
        {row(<>
          <p className="font-semibold text-sm" style={{ color: textClr }}>{tr('Cambiar PIN')}</p>
          <button onClick={() => setPinSheet('change')} className="text-sm font-bold" style={{ color: BRAND }}>{tr('Cambiar')}</button>
        </>, true)}
      </>}

      {pinSheet && <PinSheet mode={pinSheet} onClose={() => setPinSheet(false)} />}
    </div>
  );
}

/** Elegir PIN: se escribe dos veces (4-6 cifras) */
function PinSheet({ mode, onClose }) {
  const setPin = usePrefsStore(s => s.setPin);
  const [first, setFirst] = useState(null);
  const [pin, setPinVal] = useState('');
  const [error, setError] = useState('');

  const confirmStep = first !== null;
  const submit = async () => {
    if (pin.length < 4) { setError(tr('El PIN debe tener entre 4 y 6 cifras')); return; }
    if (!confirmStep) { setFirst(pin); setPinVal(''); setError(''); return; }
    if (pin !== first) { setError(tr('Los PIN no coinciden. Vuelve a empezar.')); setFirst(null); setPinVal(''); return; }
    await setPin(pin);
    onClose();
  };

  const { theme } = useThemeStore();
  const T = theme === 'dark' ? DARK : LIGHT;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 400, background: 'rgba(0,0,0,0.55)', display: 'flex', alignItems: 'flex-end' }}>
      <div onClick={e => e.stopPropagation()}
        style={{ width: '100%', background: T.bgSurface, borderRadius: '22px 22px 0 0', padding: 22, paddingBottom: 'calc(var(--sab, 0px) + 22px)' }}>
        <p style={{ margin: 0, fontWeight: 800, fontSize: 17, color: T.textPrimary }}>
          {mode === 'change' ? tr('Nuevo PIN') : tr('Crea tu PIN')}
        </p>
        <p style={{ margin: '4px 0 16px', fontSize: 13, color: T.textSecondary }}>
          {confirmStep ? tr('Escríbelo otra vez para confirmarlo') : tr('Entre 4 y 6 cifras. Lo pediremos al abrir OldFace.')}
        </p>
        <input
          type="password" inputMode="numeric" autoComplete="off" autoFocus maxLength={6} value={pin}
          onChange={e => { setPinVal(e.target.value.replace(/\D/g, '').slice(0, 6)); setError(''); }}
          onKeyDown={e => { if (e.key === 'Enter') submit(); }}
          aria-label="PIN"
          style={{ width: '100%', fontSize: 28, letterSpacing: 12, textAlign: 'center', padding: '10px 0', borderRadius: 14,
                   border: `2px solid ${error ? '#ef4444' : T.borderStrong}`, outline: 'none', color: T.textPrimary, background: T.bgInput }}
        />
        <p style={{ minHeight: 18, margin: '8px 0', color: '#ef4444', fontSize: 13, fontWeight: 600 }}>{error}</p>
        <div style={{ display: 'flex', gap: 10 }}>
          <button onClick={onClose} style={{ flex: 1, padding: 13, borderRadius: 14, border: 'none', background: T.bgHover, color: T.textPrimary, fontWeight: 700, fontSize: 15 }}>{tr('Cancelar')}</button>
          <button onClick={submit} style={{ flex: 1, padding: 13, borderRadius: 14, border: 'none', background: BRAND, color: 'white', fontWeight: 800, fontSize: 15 }}>
            {confirmStep ? tr('Guardar') : tr('Siguiente')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Componente reutilizable de sección ──
function SettingsSection({ title, icon, items, cardBg, textClr, labelClr, borderClr }) {
  const [toggles, setToggles] = useState(() => {
    const t = {};
    items.forEach((item, i) => { if (item.toggle) t[i] = item.defaultOn ?? true; });
    return t;
  });

  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <div className="px-5 py-3" style={{ borderBottom: `1px solid ${borderClr}` }}>
        <p className="text-xs font-black tracking-wider uppercase" style={{ color: labelClr }}>
          {icon} {title}
        </p>
      </div>
      {items.map((item, i) => (
        <div
          key={i}
          className="flex items-center justify-between px-5 py-4"
          style={{ borderBottom: i < items.length - 1 ? `1px solid ${borderClr}` : 'none' }}
        >
          <p className="font-semibold text-sm" style={{ color: textClr }}>{item.label}</p>
          {item.toggle && (
            <button
              onClick={() => setToggles(t => ({ ...t, [i]: !t[i] }))}
              className="relative w-12 h-6 rounded-full transition-colors duration-200 flex items-center"
              style={{ backgroundColor: toggles[i] ? '#3D5A80' : 'rgba(120,140,170,0.3)' }}
            >
              <span
                className="absolute w-5 h-5 bg-white rounded-full shadow-sm transition-transform duration-200"
                style={{ transform: toggles[i] ? 'translateX(26px)' : 'translateX(2px)' }}
              />
            </button>
          )}
          {item.value && (
            <span className="text-sm font-medium" style={{ color: labelClr }}>{item.value}</span>
          )}
          {item.action && (
            <svg className="w-4 h-4" style={{ color: labelClr }} fill="none" stroke="currentColor" viewBox="0 0 24 24">
              <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.5} d="M9 5l7 7-7 7" />
            </svg>
          )}
        </div>
      ))}
    </div>
  );
}

// ── Sección Idioma: Automático (el del móvil) / Español / English — al cambiarlo se recarga la app ──
function LanguageSection({ cardBg, textClr, labelClr, borderClr, isDark }) {
  const current = getLanguageChoice();
  const options = [
    { key: 'auto', label: tr('Automático'), sub: tr('El del móvil') },
    { key: 'es',   label: 'Español',        sub: 'ES' },
    { key: 'en',   label: 'English',        sub: 'EN' },
  ];
  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      <div className="px-5 py-3" style={{ borderBottom: `1px solid ${borderClr}` }}>
        <p className="text-xs font-black tracking-wider uppercase" style={{ color: labelClr }}>{tr('🌐 Idioma')}</p>
      </div>
      <div className="px-5 py-4 flex gap-3">
        {options.map(o => {
          const on = current === o.key;
          return (
            <button key={o.key} onClick={() => { if (!on) setLanguageChoice(o.key); }}
              className="flex-1 rounded-2xl py-3 px-2 text-center transition-all duration-200"
              style={{
                border: on ? `2px solid ${BRAND}` : '2px solid rgba(120,140,170,0.2)',
                background: on ? (isDark ? 'rgba(61,90,128,0.25)' : '#E3EDF2') : 'transparent',
              }}>
              <span className="block text-sm font-extrabold" style={{ color: on ? (isDark ? '#9FC0E6' : BRAND) : textClr }}>{o.label}</span>
              <span className="block text-[10px] mt-0.5" style={{ color: labelClr }}>{o.sub}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// ── Sección Apariencia: tarjetas visuales Oscuro / Claro ──
function AppearanceSection({ isDark, setTheme, cardBg, textClr, labelClr, borderClr }) {
  return (
    <div className="mx-4 mt-4 rounded-3xl shadow-sm overflow-hidden" style={{ backgroundColor: cardBg }}>
      {/* Título */}
      <div className="px-5 py-3" style={{ borderBottom: `1px solid ${borderClr}` }}>
        <p className="text-xs font-black tracking-wider uppercase" style={{ color: labelClr }}>{tr('🎨 Apariencia')}</p>
      </div>

      {/* Tarjetas de modo */}
      <div className="px-5 py-5 flex gap-4">

        {/* ── Tarjeta OSCURO (opcional; se muestra después de Claro) ── */}
        <button
          onClick={() => setTheme('dark')}
          className="flex-1 rounded-2xl overflow-hidden transition-all duration-200"
          style={{
            order: 1,
            border: isDark ? '2px solid #3D5A80' : '2px solid rgba(120,140,170,0.2)',
            boxShadow: isDark ? '0 0 0 1px rgba(119,189,148,0.3), 0 6px 20px rgba(0,0,0,0.4)' : '0 2px 8px rgba(0,0,0,0.15)',
          }}
        >
          {/* Preview oscuro */}
          <div style={{ background: 'linear-gradient(160deg, #293241 0%, #141A2A 100%)', padding: '10px 10px 8px' }}>
            {/* Mini header */}
            <div style={{ height: 8, borderRadius: 4, width: '60%', background: '#222A38', marginBottom: 6 }} />
            {/* Mini burbujas */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
              <div style={{ height: 7, width: '55%', borderRadius: 6, background: 'linear-gradient(135deg,#293241,#3D5A80)' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 4 }}>
              <div style={{ height: 7, width: '45%', borderRadius: 6, background: '#0c2a5e' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <div style={{ height: 7, width: '40%', borderRadius: 6, background: 'linear-gradient(135deg,#293241,#3D5A80)' }} />
            </div>
          </div>
          {/* Label */}
          <div style={{ padding: '8px 10px 10px', background: cardBg }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: isDark ? '#3D5A80' : textClr }}>{tr('Oscuro')}</span>
              {isDark && (
                <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#3D5A80', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path d="M2 5l2.5 2.5L8 3" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </span>
              )}
            </div>
            <p style={{ fontSize: 10, color: labelClr, marginTop: 2 }}>{tr('Opcional')}</p>
          </div>
        </button>

        {/* ── Tarjeta CLARO (por defecto) ── */}
        <button
          onClick={() => setTheme('light')}
          className="flex-1 rounded-2xl overflow-hidden transition-all duration-200"
          style={{
            border: !isDark ? '2px solid #3D5A80' : '2px solid rgba(120,140,170,0.2)',
            boxShadow: !isDark ? '0 0 0 1px rgba(119,189,148,0.3), 0 6px 20px rgba(0,0,0,0.2)' : '0 2px 8px rgba(0,0,0,0.15)',
          }}
        >
          {/* Preview claro */}
          <div style={{ background: '#f9fafb', padding: '10px 10px 8px' }}>
            {/* Mini header */}
            <div style={{ height: 8, borderRadius: 4, width: '60%', background: '#3D5A80', marginBottom: 6 }} />
            {/* Mini burbujas */}
            <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 4 }}>
              <div style={{ height: 7, width: '55%', borderRadius: 6, background: '#D5E6F0' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-start', marginBottom: 4 }}>
              <div style={{ height: 7, width: '45%', borderRadius: 6, background: 'white', boxShadow: '0 1px 3px rgba(0,0,0,0.1)' }} />
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <div style={{ height: 7, width: '40%', borderRadius: 6, background: '#D5E6F0' }} />
            </div>
          </div>
          {/* Label */}
          <div style={{ padding: '8px 10px 10px', background: cardBg }}>
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <span style={{ fontSize: 12, fontWeight: 800, color: !isDark ? '#3D5A80' : textClr }}>{tr('Claro')}</span>
              {!isDark && (
                <span style={{ width: 18, height: 18, borderRadius: '50%', background: '#3D5A80', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                  <svg width="10" height="10" viewBox="0 0 10 10" fill="none">
                    <path d="M2 5l2.5 2.5L8 3" stroke="white" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"/>
                  </svg>
                </span>
              )}
            </div>
            <p style={{ fontSize: 10, color: labelClr, marginTop: 2 }}>{tr('Por defecto')}</p>
          </div>
        </button>
      </div>
    </div>
  );
}
