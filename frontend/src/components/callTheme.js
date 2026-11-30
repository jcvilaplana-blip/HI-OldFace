/**
 * Aspecto "neón azul" de las pantallas de llamada y videollamada (2026-11-30).
 * Solo estilos: CallPage y VideoCallPage los comparten para verse iguales.
 */

/** Fondo azul oscuro con resplandor en el centro */
export const NEON_BG = 'radial-gradient(ellipse 90% 60% at 50% 42%, #0E3B7E 0%, #08214A 45%, #030B1F 100%)';

/** Azul del brillo */
export const NEON = '#4FA3FF';

/** Aro luminoso alrededor de la foto del contacto */
export const neonAvatar = (size) => ({
  width: size, height: size, borderRadius: '50%', overflow: 'hidden', position: 'relative', zIndex: 2,
  border: `3px solid ${NEON}`, background: '#0A2550',
  boxShadow: `0 0 0 7px rgba(79,163,255,0.14), 0 0 34px rgba(79,163,255,0.85), inset 0 0 18px rgba(79,163,255,0.45)`,
  display: 'flex', alignItems: 'center', justifyContent: 'center',
});

/** Ondas que salen del aro mientras suena */
export const neonPulse = (inset, delay = 0) => ({
  position: 'absolute', inset, borderRadius: '50%', border: '2px solid rgba(79,163,255,0.45)',
  boxShadow: '0 0 18px rgba(79,163,255,0.35)', animation: `ocPulse 2.4s ease-out infinite ${delay}s`,
});

/** Barra de controles en forma de píldora con borde luminoso */
export const neonBar = {
  background: 'rgba(6,20,48,0.82)',
  border: '1.5px solid rgba(79,163,255,0.6)',
  borderRadius: 60,
  boxShadow: '0 0 24px rgba(79,163,255,0.45), inset 0 0 14px rgba(79,163,255,0.18)',
  backdropFilter: 'blur(8px)', WebkitBackdropFilter: 'blur(8px)',
};

/** Botón redondo de la barra (activo = encendido/resaltado) */
export const neonBtn = ({ active, disabled, size = 52 }) => ({
  width: size, height: size, borderRadius: '50%', flexShrink: 0,
  border: `1px solid ${active ? 'rgba(140,196,255,0.9)' : 'rgba(120,180,255,0.35)'}`,
  background: active ? 'rgba(79,163,255,0.35)' : 'rgba(255,255,255,0.06)',
  boxShadow: active ? '0 0 14px rgba(79,163,255,0.6)' : 'none',
  cursor: disabled ? 'default' : 'pointer', opacity: disabled ? 0.4 : 1,
  display: 'flex', alignItems: 'center', justifyContent: 'center', transition: 'background 0.15s, box-shadow 0.15s',
});

/** Botón rojo de colgar */
export const hangupBtn = (size = 64) => ({
  width: size, height: size, borderRadius: '50%', flexShrink: 0,
  background: 'radial-gradient(circle at 50% 35%, #FF5A5A, #E11D2E)', border: '2px solid rgba(255,140,140,0.6)',
  cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
  boxShadow: '0 0 22px rgba(239,68,68,0.75)',
});

/** Botón redondo pequeño de la cabecera (volver, Bluetooth, añadir…) */
export const headBtn = (active = false) => ({
  width: 40, height: 40, borderRadius: '50%', flexShrink: 0, cursor: 'pointer',
  border: `1px solid ${active ? 'rgba(140,196,255,0.9)' : 'rgba(120,180,255,0.35)'}`,
  background: active ? 'rgba(79,163,255,0.4)' : 'rgba(6,20,48,0.55)',
  boxShadow: active ? '0 0 12px rgba(79,163,255,0.7)' : 'none',
  display: 'flex', alignItems: 'center', justifyContent: 'center',
});
