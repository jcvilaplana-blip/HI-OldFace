/**
 * Offer — pedido nuevo a pantalla completa, con alarma y cuenta atrás: cuánto se gana, desde dónde y hasta qué distancia.
 */
import React, { useEffect, useRef, useState } from 'react';
import { money } from '@oldface/utils/deliveryApi';
import { tr, LANG, LOCALE } from '@oldface/i18n';
import { distance } from '@oldface/pages/delivery/shared.jsx';
import TaxiMap from '@oldface/pages/taxi/TaxiMap.jsx';
import { Btn, bar, C, SOFT, FILL, VEHICLES } from '@oldface/pages/delivery/ui.jsx';
import { buzz } from './native';

const km = (v) => distance(Math.round((v || 0) * 10) / 10);
export default function Offer({ o, vehicle, options, pos, call, onAccept, onEnd }) {
  const total = useRef(Math.max(1, o.until - Date.now()));
  const [left, setLeft] = useState(total.current);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    const audio = new Audio('/sounds/urgent.wav');
    const ring = () => { audio.currentTime = 0; audio.play().catch(() => { /* el navegador no deja sonar hasta que se toca la página */ }); buzz([400, 150, 400]); };
    ring();
    const r = setInterval(ring, 4000), t = setInterval(() => setLeft(Math.max(0, o.until - Date.now())), 250);
    return () => { clearInterval(r); clearInterval(t); audio.pause(); buzz(0); };
  }, [o.until]);
  useEffect(() => { if (left <= 0) onEnd(); }, [left <= 0]); // eslint-disable-line
  const go = (what) => async () => { setBusy(true); const ok = await call(`/offers/${o.orderId}/${what}`, 'POST'); setBusy(false); if (ok && what === 'accept') onAccept(); };
  const box = (k, v) => <div style={{ flex: 1, background: SOFT, borderRadius: 14, padding: '10px 12px' }}><span style={{ display: 'block', fontSize: 13, color: C.muted }}>{k}</span><b style={{ fontSize: 17 }}>{v}</b></div>;
  return (
    <div role="alertdialog" aria-label={tr('Pedido nuevo')} style={{ position: 'fixed', inset: 0, zIndex: 50, background: C.bg, display: 'flex', flexDirection: 'column' }}>
      <div style={{ ...bar, textAlign: 'center', padding: 'calc(var(--sat) + 12px) 16px 14px' }}>
        <p style={{ margin: 0, fontSize: 15, fontWeight: 700, opacity: 0.9 }}>{tr('Pedido nuevo')}</p>
        <p style={{ margin: '2px 0 0', fontSize: 38, fontWeight: 900, lineHeight: 1.1 }}>{money(o.pay + o.tip, o.currency)}</p>
        {o.tip > 0 && <p style={{ margin: '2px 0 0', fontSize: 15 }}>{tr('Incluye {p} de propina', { p: money(o.tip, o.currency) })}</p>}
      </div>
      <div role="timer" aria-label={tr('Quedan {n} segundos', { n: Math.ceil(left / 1000) })} style={{ height: 6, background: C.line, flexShrink: 0 }}><div style={{ height: '100%', width: `${(left / total.current) * 100}%`, background: left < 10000 ? '#b91c1c' : '#EE6C4D', transition: 'width .25s linear' }} /></div>
      <div style={{ flex: 1, position: 'relative', minHeight: 120, background: SOFT }}><TaxiMap config={options.map} lang={LANG} center={o} pickup={o} driver={pos} driverIcon={VEHICLES[vehicle][0]} fit={pos ? 'both' : null} /></div>
      <div style={{ background: C.card, padding: '16px 16px calc(var(--sab) + 16px)', maxWidth: 720, width: '100%', margin: '0 auto', boxSizing: 'border-box' }}>
        <b style={{ display: 'block', fontSize: 19 }}>{o.restaurant}</b>
        <span style={{ display: 'block', fontSize: 14.5, color: C.muted, margin: '2px 0 12px' }}>{o.address} · {o.readyAt <= Date.now() ? tr('Ya está listo') : tr('Listo a las {h}', { h: new Date(o.readyAt).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) })}</span>
        <div style={{ display: 'flex', gap: 10 }}>{box(tr('Hasta el restaurante'), km(o.toRestaurantKm))}{box(tr('Hasta el cliente'), km(o.deliveryKm))}</div>
        <p style={{ fontSize: 14.5, margin: '12px 2px 14px' }}>{o.cash ? tr('Cobras {p} en efectivo al cliente', { p: money(o.cash, o.cashCurrency) }) : tr('Ya está pagado: no cobras nada al cliente.')}</p>
        <Btn disabled={busy || left <= 0} onClick={go('accept')} style={{ fontSize: 18, padding: '16px', background: busy ? undefined : FILL }}>{tr('Aceptar')} · {Math.ceil(left / 1000)} s</Btn>
        <Btn variant="soft" disabled={busy} onClick={go('reject')} style={{ marginTop: 10 }}>{tr('Rechazar')}</Btn>
      </div>
    </div>
  );
}
