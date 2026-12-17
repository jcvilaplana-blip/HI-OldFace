/**
 * Login — entrar con la cuenta de OldFace: teléfono y email, y el código que llega al correo.
 */
import React, { useEffect, useState } from 'react';
import { useAuthStore } from '@oldface/store/authStore';
import { deviceInfo } from '@oldface/utils/devices';
import { tr } from '@oldface/i18n';
import { Btn, Card, Err, Field, inputStyle, plain, bar, C, BRAND } from '@oldface/pages/delivery/ui.jsx';

const BACKEND = import.meta.env.VITE_BACKEND_URL || 'http://localhost:3001';
/** +34 si no se escribe el prefijo, como en OldFace */
const normalize = (v) => { const s = v.replace(/[\s().-]/g, ''); return s.startsWith('+') ? s : s.startsWith('00') ? `+${s.slice(2)}` : `+34${s}`; };
async function post(path, body) {
  let r;
  try { r = await fetch(`${BACKEND}${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }); } catch { throw new Error(tr('Error de conexión')); }
  const d = await r.json().catch(() => ({}));
  if (d.code === 'other-email') throw new Error(tr('Ese no es el email de esta cuenta. Usa el que guardaste: {h}. Si ya no lo tienes, escribe a contacto@oldface.app.', { h: d.hint }));
  if (!r.ok) throw new Error(d.error ? tr(d.error) : tr('Error de conexión'));
  return d;
}

export default function Login() {
  const [phone, setPhone] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState(null);      // null: todavía no se ha pedido
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [wait, setWait] = useState(0);
  useEffect(() => { if (!wait) return undefined; const t = setTimeout(() => setWait(wait - 1), 1000); return () => clearTimeout(t); }, [wait]);
  const run = async (fn) => { setBusy(true); setError(''); try { await fn(); } catch (e) { setError(e.message); } setBusy(false); };
  const send = () => run(async () => { await post('/send-otp', { phone: normalize(phone), email: email.trim() }); setCode(''); setWait(60); });
  const enter = () => run(async () => {
    const d = await post('/verify-otp', { phone: normalize(phone), code: code.trim(), ...deviceInfo() });
    const s = useAuthStore.getState();
    s.setRtcToken(d.rtcToken);
    s.setUser({ id: d.userId, name: d.user?.name || '', phone: d.user?.phone || normalize(phone), avatar: d.user?.avatar || null });
  });
  const ready = phone.replace(/\D/g, '').length >= 8 && /\S+@\S+\.\S+/.test(email);
  return (
    <div style={{ flex: 1, overflowY: 'auto' }}>
      <div style={{ ...bar, padding: 'calc(var(--sat) + 36px) 24px 72px', textAlign: 'center' }}>
        <img src="/logo-oldface.png" alt="" width="92" height="92" style={{ objectFit: 'contain', display: 'inline-block' }} />
        <h1 style={{ fontSize: 26, fontWeight: 900, margin: '10px 0 4px' }}>Riders OldFace</h1>
        <p style={{ margin: 0, fontSize: 15, opacity: 0.9 }}>{tr('Reparte cuando quieras y gana con cada entrega')}</p>
      </div>
      <form onSubmit={e => { e.preventDefault(); if (!busy) (code === null ? send : enter)(); }} style={{ maxWidth: 440, margin: '-44px auto 0', padding: '0 16px calc(var(--sab) + 28px)' }}>
        <Card style={{ padding: 20, border: `1px solid ${C.line}` }}>
          {code === null ? (
            <>
              <p style={{ margin: '0 0 16px', fontSize: 15, color: C.muted, lineHeight: 1.45 }}>{tr('Entra con tu cuenta de OldFace. Si no tienes, la creamos ahora con tu teléfono.')}</p>
              <Field label={tr('Teléfono')}><input style={inputStyle} type="tel" autoComplete="tel" value={phone} maxLength={25} placeholder="+34 600 000 000" onChange={e => setPhone(e.target.value)} /></Field>
              <Field label={tr('Email donde recibir el código')}><input style={inputStyle} type="email" autoComplete="email" value={email} maxLength={120} onChange={e => setEmail(e.target.value)} /></Field>
              <Err>{error}</Err>
              <Btn onClick={send} disabled={busy || !ready}>{busy ? tr('Enviando…') : tr('Recibir código')}</Btn>
            </>
          ) : (
            <>
              <p style={{ margin: '0 0 16px', fontSize: 15, color: C.muted, lineHeight: 1.45 }}>{tr('Escribe el código de 6 cifras que hemos enviado a {e}.', { e: email.trim() })}</p>
              <input aria-label={tr('Código')} autoFocus inputMode="numeric" autoComplete="one-time-code" maxLength={6} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} style={{ ...inputStyle, textAlign: 'center', fontSize: 28, letterSpacing: 8, fontWeight: 700, marginBottom: 14 }} />
              <Err>{error}</Err>
              <Btn onClick={enter} disabled={busy || code.length < 6}>{busy ? tr('Entrando…') : tr('Entrar')}</Btn>
              <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: 8 }}>
                <button type="button" style={{ ...plain, padding: 10, color: BRAND, fontWeight: 700, fontSize: 14 }} onClick={() => { setCode(null); setError(''); }}>{tr('Cambiar datos')}</button>
                <button type="button" disabled={busy || wait > 0} style={{ ...plain, padding: 10, color: wait ? C.muted : BRAND, fontWeight: 700, fontSize: 14 }} onClick={send}>{wait ? tr('Otro código en {n} s', { n: wait }) : tr('Enviar otro código')}</button>
              </div>
            </>
          )}
        </Card>
        <button type="submit" hidden />
      </form>
    </div>
  );
}
