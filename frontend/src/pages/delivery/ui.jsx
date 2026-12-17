/**
 * Piezas visuales de Comida a domicilio: el aspecto común de OldFace (azul de marca, claro y oscuro).
 * Los colores son las variables --dl-* de index.css: siguen el tema sin volver a pintar.
 * BRAND = texto, iconos y bordes · FILL = fondos con texto blanco (en oscuro no son el mismo azul).
 */
import React, { useEffect, useRef, useState } from 'react';
import { tr } from '../../i18n';
import { useBackClose } from '../../utils/backHandler';
import { deliveryUrl } from '../../utils/deliveryApi';

export { Toast } from '../taxi/ui.jsx';
export const BRAND = 'var(--dl-brand)';
export const FILL = '#3D5A80';
export const SOFT = 'var(--dl-soft)';
export const C = { bg: 'var(--dl-bg)', card: 'var(--dl-card)', text: 'var(--dl-text)', muted: 'var(--dl-muted)', line: 'var(--dl-line)', ok: 'var(--dl-ok)', warn: 'var(--dl-warn)', danger: 'var(--dl-danger)' };
export const inputStyle = { width: '100%', padding: '12px 14px', borderRadius: 12, border: `1.5px solid ${C.line}`, fontSize: 15, background: C.card, color: C.text, outline: 'none', boxSizing: 'border-box', fontFamily: 'inherit' };

export function Card({ children, style }) {
  return <div style={{ background: C.card, borderRadius: 16, padding: 14, ...style }}>{children}</div>;
}
export function Center({ children }) {
  return <div style={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', gap: 14, padding: 24, textAlign: 'center', color: C.muted }}>{children}</div>;
}
export function Field({ label, children }) {
  return <label style={{ display: 'block', marginBottom: 12 }}><span style={{ display: 'block', fontSize: 12.5, fontWeight: 700, color: C.muted, marginBottom: 5 }}>{label}</span>{children}</label>;
}
export function Screen({ children }) {
  return <div style={{ position: 'fixed', inset: 0, display: 'flex', flexDirection: 'column', background: C.bg, color: C.text }}>{children}</div>;
}
/** Barra de arriba: azul de OldFace con texto blanco (azul noche en oscuro) */
export const bar = { background: 'var(--dl-head)', color: 'white', borderBottom: '1px solid var(--dl-head-line)', paddingTop: 'var(--sat)', flexShrink: 0 };
export function Header({ title, subtitle, onBack, right }) {
  return (
    <div style={{ ...bar, zIndex: 5 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '8px 14px', minHeight: 44 }}>
        {onBack && (
          <button onClick={onBack} aria-label={tr('Volver')} style={{ ...plain, width: 40, height: 40, marginLeft: -8, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 19l-7-7 7-7" /></svg>
          </button>
        )}
        <div style={{ minWidth: 0, flex: 1 }}>
          <p style={{ fontSize: 18, fontWeight: 900, margin: 0, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{title}</p>
          {subtitle && <p style={{ fontSize: 12.5, margin: 0, opacity: 0.8 }}>{subtitle}</p>}
        </div>
        {right}
      </div>
    </div>
  );
}
export const plain = { background: 'none', border: 'none', padding: 0, cursor: 'pointer', color: 'inherit', font: 'inherit', textAlign: 'left' };

export function Btn({ children, onClick, disabled, variant = 'primary', style }) {
  const v = {
    primary: { background: FILL, color: 'white', border: `1.5px solid ${FILL}` },
    ghost: { background: C.card, color: BRAND, border: `1.5px solid ${BRAND}` },
    soft: { background: SOFT, color: BRAND, border: `1.5px solid ${SOFT}` },
    danger: { background: C.card, color: C.danger, border: `1.5px solid ${C.danger}` },
  }[variant];
  return (
    <button type="button" onClick={onClick} disabled={disabled} style={{ ...v, width: '100%', padding: '13px 16px', borderRadius: 14, fontSize: 15.5, fontWeight: 700,
      cursor: disabled ? 'default' : 'pointer',
      ...(disabled ? { background: 'var(--dl-off)', borderColor: 'var(--dl-off)', color: C.muted } : {}), ...style }}>{children}</button>
  );
}
export const Spinner = ({ size = 28 }) => <div style={{ width: size, height: size, border: `3px solid ${C.line}`, borderTopColor: BRAND, borderRadius: '50%', animation: 'spin 0.8s linear infinite' }} />;

/** Columna centrada y con desplazamiento: en el móvil ocupa todo; en tablet y PC no se estira de más */
export function Body({ children, max = 720 }) {
  return <div style={{ flex: 1, overflowY: 'auto', minHeight: 0 }}><div style={{ maxWidth: max, margin: '0 auto', padding: '16px 16px calc(var(--sab) + 28px)' }}>{children}</div></div>;
}
export const H = ({ children, style }) => <p style={{ fontSize: 16, fontWeight: 800, margin: '22px 2px 10px', ...style }}>{children}</p>;
export const Err = ({ children }) => (children ? <p role="alert" style={{ color: C.danger, fontWeight: 700, fontSize: 14, margin: '10px 2px' }}>{children}</p> : null);
export const Note = ({ children, tone = 'warn' }) => (
  <div style={{ background: { warn: 'var(--dl-warn-bg)', ok: 'var(--dl-ok-bg)', bad: 'var(--dl-bad-bg)', info: SOFT }[tone], color: { warn: 'var(--dl-warn-fg)', ok: 'var(--dl-ok-fg)', bad: 'var(--dl-bad-fg)', info: C.text }[tone],
                borderRadius: 14, padding: '12px 14px', fontSize: 14, lineHeight: 1.45, marginBottom: 14 }}>{children}</div>
);

export function Toggle({ on, onChange, label, help, disabled }) {
  return (
    <button type="button" role="switch" aria-checked={on} disabled={disabled} onClick={() => onChange(!on)}
      style={{ ...plain, display: 'flex', alignItems: 'center', gap: 12, width: '100%', padding: '8px 0', opacity: disabled ? 0.5 : 1 }}>
      <span style={{ flex: 1 }}>
        <span style={{ display: 'block', fontSize: 15, fontWeight: 600 }}>{label}</span>
        {help && <span style={{ display: 'block', fontSize: 12.5, color: C.muted }}>{help}</span>}
      </span>
      <span style={{ width: 46, height: 28, borderRadius: 14, background: on ? '#15803d' : 'var(--dl-knob)', position: 'relative', flexShrink: 0, transition: 'background .15s' }}>
        <span style={{ position: 'absolute', top: 3, left: on ? 21 : 3, width: 22, height: 22, borderRadius: '50%', background: '#fff', transition: 'left .15s', boxShadow: '0 1px 3px rgba(0,0,0,.3)' }} />
      </span>
    </button>
  );
}
export function Chip({ on, onClick, children, disabled }) {
  return (
    <button type="button" aria-pressed={!!on} disabled={disabled} onClick={onClick} style={{ padding: '9px 14px', borderRadius: 20, fontSize: 14, fontWeight: 600, cursor: 'pointer', whiteSpace: 'nowrap',
      background: on ? FILL : C.card, color: on ? 'white' : C.text, border: `1.5px solid ${on ? FILL : C.line}`, opacity: disabled ? 0.45 : 1 }}>{children}</button>
  );
}
/** Pantalla por encima de la actual (editor de plato, mapa…): se cierra también con Atrás */
export function Overlay({ title, onClose, children, footer }) {
  useBackClose(true, onClose);
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 30, background: C.bg, display: 'flex', flexDirection: 'column' }}>
      <Header title={title} onBack={onClose} />
      {children}
      {footer && (
        <div style={{ background: C.card, borderTop: `1px solid ${C.line}`, flexShrink: 0 }}>
          <div style={{ maxWidth: 720, margin: '0 auto', padding: '10px 16px calc(var(--sab) + 10px)' }}>{footer}</div>
        </div>
      )}
    </div>
  );
}
/** Pregunta antes de borrar algo. onYes puede ser asíncrona */
export function Confirm({ text, yes, safe, onYes, onClose }) {
  const [busy, setBusy] = useState(false);
  useBackClose(true, onClose);
  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 60, background: 'rgba(15,23,42,.6)', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div role="alertdialog" aria-label={text} onClick={e => e.stopPropagation()} style={{ background: C.card, borderRadius: 20, padding: 20, width: '100%', maxWidth: 360 }}>
        <p style={{ margin: '0 0 18px', fontSize: 16, fontWeight: 600, lineHeight: 1.4 }}>{text}</p>
        <div style={{ display: 'flex', gap: 10 }}>
          <Btn variant="soft" onClick={onClose} disabled={busy}>{tr('Cancelar')}</Btn>
          <Btn variant={safe ? undefined : 'danger'} disabled={busy} onClick={async () => { setBusy(true); try { await onYes(); } finally { onClose(); } }}>{yes}</Btn>
        </div>
      </div>
    </div>
  );
}
/** Botón que abre la galería (capture: la cámara) y entrega el archivo (multiple: la lista de archivos) */
export function FileButton({ onFile, accept = 'image/*', multiple, capture, children, style, disabled, label }) {
  const ref = useRef(null);
  return (
    <>
      <button type="button" aria-label={label} disabled={disabled} onClick={() => ref.current?.click()} style={{ ...plain, opacity: disabled ? 0.6 : 1, ...style }}>{children}</button>
      <input ref={ref} type="file" accept={accept} multiple={multiple} capture={capture ? 'environment' : undefined} hidden onChange={e => { const f = [...(e.target.files || [])]; e.target.value = ''; if (f.length) onFile(multiple ? f : f[0]); }} />
    </>
  );
}
export function Photo({ src, size = 64, icon = '🍽️', radius = 14 }) {
  const [bad, setBad] = useState(false);
  useEffect(() => setBad(false), [src]);
  return (
    <div style={{ width: size, height: size, borderRadius: radius, background: SOFT, overflow: 'hidden', flexShrink: 0, display: 'grid', placeItems: 'center', fontSize: size * 0.42 }}>
      {src && !bad ? <img src={deliveryUrl(src)} alt="" loading="lazy" onError={() => setBad(true)} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span aria-hidden>{icon}</span>}
    </div>
  );
}
export const STATUS = {
  draft: { label: tr('Sin terminar'), bg: 'var(--dl-soft)', fg: C.text },
  pending: { label: tr('En revisión'), bg: 'var(--dl-warn-bg)', fg: 'var(--dl-warn-fg)' },
  approved: { label: tr('Aprobado'), bg: 'var(--dl-ok-bg)', fg: 'var(--dl-ok-fg)' },
  rejected: { label: tr('Hay que corregir'), bg: 'var(--dl-bad-bg)', fg: 'var(--dl-bad-fg)' },
  suspended: { label: tr('Suspendido'), bg: 'var(--dl-bad-bg)', fg: 'var(--dl-bad-fg)' },
};
export const Badge = ({ status, children }) => {
  const s = STATUS[status];
  return <span style={{ background: s.bg, color: s.fg, borderRadius: 10, padding: '3px 9px', fontSize: 12, fontWeight: 700, whiteSpace: 'nowrap' }}>{children || s.label}</span>;
};
export const VEHICLES = { motorbike: ['🛵', tr('Moto')], bike: ['🚲', tr('Bicicleta')], scooter: ['🛴', tr('Patinete')], car: ['🚗', tr('Coche')], foot: ['🚶', tr('A pie')] };
export const telHref = (p) => `tel:${String(p).replace(/[^\d+]/g, '')}`;
export const KIND_NAMES = { restaurant: tr('Restaurante'), fast_food: tr('Comida rápida'), cafe: tr('Cafetería'), bakery: tr('Panadería o pastelería'), other: tr('Otro') };
