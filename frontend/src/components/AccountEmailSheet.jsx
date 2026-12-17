/**
 * AccountEmailSheet — Ajustes → Email para entrar: verlo y cambiarlo con un código enviado al email nuevo.
 */
import { useState } from 'react';
import { requestEmailChange, confirmEmailChange } from '../utils/account';
import { useThemeStore, DARK, LIGHT } from '../store/themeStore';
import { Sheet, PrimaryBtn } from './GroupSheets.jsx';
import { tr } from '../i18n';

export default function AccountEmailSheet({ email, onClose, onChanged }) {
  const { isDark } = useThemeStore();
  const T = isDark ? DARK : LIGHT;
  const [value, setValue] = useState('');
  const [code, setCode] = useState(null);      // null: todavía no se ha pedido
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const run = async (fn) => { if (busy) return; setBusy(true); setError(''); try { await fn(); } catch (e) { setError(tr(e.message)); } setBusy(false); };
  const ok = code === null ? /^\S+@\S+\.\S+$/.test(value.trim()) : code.length === 6;
  const go = () => ok && run(code === null
    ? async () => { await requestEmailChange(value.trim()); setCode(''); }
    : async () => { const r = await confirmEmailChange(code); onChanged(r.email); });
  const input = { width: '100%', boxSizing: 'border-box', padding: '13px 14px', borderRadius: 14, border: `2px solid ${T.borderStrong}`, fontSize: 16, color: T.textPrimary, background: T.bgInput, outline: 'none' };
  return (
    <Sheet T={T} isDark={isDark} title={email ? tr('Cambiar email') : tr('Añadir email')} onClose={onClose} onBack={code !== null ? () => { setCode(null); setError(''); } : undefined}>
      <form onSubmit={e => { e.preventDefault(); go(); }} style={{ padding: '4px 20px calc(var(--sab, 0px) + 24px)' }}>
        <p style={{ margin: '0 0 14px', fontSize: 14.5, lineHeight: 1.45, color: T.textSecondary }}>
          {code !== null ? tr('Escribe el código de 6 cifras que hemos enviado a {e}.', { e: value.trim() })
            : email ? tr('Ahora los códigos para entrar llegan a {e}. Escribe el email nuevo y te enviaremos un código para confirmarlo.', { e: email })
              : tr('Los códigos para entrar en tu cuenta llegarán solo a este email. Sin él no podrás volver a entrar si cambias de móvil.')}
        </p>
        {code === null
          ? <input type="email" autoComplete="email" aria-label={tr('Email nuevo')} placeholder={tr('Email nuevo')} value={value} maxLength={120} onChange={e => { setValue(e.target.value); setError(''); }} style={input} />
          : <input inputMode="numeric" autoComplete="one-time-code" aria-label={tr('Código')} autoFocus value={code} maxLength={6} onChange={e => { setCode(e.target.value.replace(/\D/g, '')); setError(''); }} style={{ ...input, textAlign: 'center', fontSize: 26, letterSpacing: 8, fontWeight: 700 }} />}
        {error && <p role="alert" style={{ margin: '10px 0 0', fontSize: 14, fontWeight: 700, color: isDark ? '#fca5a5' : '#b91c1c' }}>{error}</p>}
        <div style={{ marginTop: 16 }}><PrimaryBtn disabled={busy || !ok} onClick={e => { e.preventDefault(); go(); }}>{busy ? tr('Un momento…') : code === null ? tr('Enviar código') : tr('Confirmar')}</PrimaryBtn></div>
      </form>
    </Sheet>
  );
}
