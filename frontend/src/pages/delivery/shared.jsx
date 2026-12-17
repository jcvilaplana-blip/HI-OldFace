/**
 * Piezas del lado del cliente: datos comunes (contexto), precios en su moneda, direcciones y barra inferior.
 */
import React, { createContext, useContext, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { deliveryApi, money } from '../../utils/deliveryApi';
import { useDeliveryStore } from '../../store/deliveryStore';
import { tr, LOCALE } from '../../i18n';
import AddressPicker from './AddressPicker.jsx';
import { Field, Err, Chip, Btn, Confirm, inputStyle, plain, C, BRAND, SOFT } from './ui.jsx';

/** { boot, addresses, setAddresses, address } */
export const ShopContext = createContext(null);
export const useShop = () => useContext(ShopContext);
export const post = (path, body) => deliveryApi(`/shop${path}`, { method: 'POST', body });

/** Importe del restaurante (céntimos de su moneda) → texto en la moneda del cliente. c: { currency, rate } */
export const price = (cents, c) => money(Math.round(cents * (c.rate || 1)), c.currency);
export const distance = (km) => `${km.toLocaleString(LOCALE)} km`;
export const DAYS = [tr('lunes'), tr('martes'), tr('miércoles'), tr('jueves'), tr('viernes'), tr('sábado'), tr('domingo')];
export function closedText(r) {
  if (r.paused) return tr('En pausa por ahora');
  if (!r.opensAt) return tr('Cerrado');
  return r.opensAt.today ? tr('Abre a las {h}', { h: r.opensAt.time }) : tr('Abre el {d} a las {h}', { d: DAYS[r.opensAt.day], h: r.opensAt.time });
}

/** Una promoción en pocas palabras: "20 % de descuento desde 15 €". c: { currency, rate } */
export function offerText(p, c) {
  const what = p.kind === 'percent' ? tr('{n} % de descuento', { n: p.value }) : p.kind === 'amount' ? tr('{p} de descuento', { p: price(p.value, c) }) : tr('Envío gratis');
  return [what, p.minOrder > 0 && tr('desde {p}', { p: price(p.minOrder, c) }), p.maxDiscount && tr('(hasta {p})', { p: price(p.maxDiscount, c) }), p.firstOrder && tr('en tu primer pedido')].filter(Boolean).join(' ');
}

export const LABELS = { home: ['🏠', tr('Casa')], work: ['💼', tr('Trabajo')], other: ['📍', tr('Otra')] };
export const addressTitle = (a) => (a.label === 'other' ? a.address : `${LABELS[a.label][1]} · ${a.address}`);

/** Añadir o cambiar una dirección de entrega (mapa + piso y puerta) */
export function AddressForm({ value, locate, onClose, onSaved }) {
  const { boot, setAddresses } = useShop();
  const setAddress = useDeliveryStore(s => s.setAddress);
  const [label, setLabel] = useState(value?.label || 'home');
  const [note, setNote] = useState(value?.note || '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const region = String(navigator.language || '').split('-')[1];
  const country = boot.countries.find(c => c.code === region) || boot.countries[0] || {};
  const save = async (p) => {
    setBusy(true); setError('');
    try {
      const d = await deliveryApi(`/shop/addresses${value?.id ? `/${value.id}` : ''}`, { method: value?.id ? 'PUT' : 'POST', body: { ...p, label, note } });
      setAddresses(d.addresses); setAddress(d.addressId);
      (onSaved || onClose)(d.addressId);
    } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <AddressPicker title={value?.id ? tr('Cambiar dirección') : tr('¿Dónde te lo llevamos?')} boot={boot} country={country} value={value || { address: '', city: '', lat: null, lng: null }} locate={locate}
      onClose={onClose} onPick={save} busy={busy} extra={(
        <>
          <Field label={tr('Piso, puerta, timbre…')}><input style={inputStyle} value={note} maxLength={200} onChange={e => setNote(e.target.value)} /></Field>
          <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>{Object.entries(LABELS).map(([k, [icon, name]]) => <Chip key={k} on={label === k} onClick={() => setLabel(k)}>{icon} {name}</Chip>)}</div>
          <Err>{error}</Err>
        </>
      )} />
  );
}

/** Hoja para elegir entre mis direcciones o añadir otra. manage: también cambiar y borrar */
export function AddressList({ onPick, manage }) {
  const { addresses, setAddresses, address } = useShop();
  const setAddress = useDeliveryStore(s => s.setAddress);
  const [form, setForm] = useState(null);
  const [ask, setAsk] = useState(null);
  const [error, setError] = useState('');
  const act = { ...plain, color: BRAND, fontWeight: 700, fontSize: 14, padding: 10 };
  return (
    <>
      {addresses.map(a => (
        <div key={a.id} style={{ display: 'flex', alignItems: 'center', background: C.card, border: `1.5px solid ${address?.id === a.id ? BRAND : C.line}`, borderRadius: 16, marginBottom: 10 }}>
          <button aria-pressed={address?.id === a.id} onClick={() => { setAddress(a.id); onPick?.(a); }} style={{ ...plain, flex: 1, minWidth: 0, display: 'flex', gap: 12, alignItems: 'center', padding: '12px 14px' }}>
            <span aria-hidden style={{ fontSize: 22 }}>{LABELS[a.label][0]}</span>
            <span style={{ minWidth: 0 }}>
              <span style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{a.label === 'other' ? a.address : LABELS[a.label][1]}</span>
              <span style={{ display: 'block', fontSize: 13.5, color: C.muted }}>{[a.label === 'other' ? a.city : a.address, a.note].filter(Boolean).join(' · ')}</span>
            </span>
          </button>
          {manage && <button style={act} onClick={() => setForm(a)}>{tr('Cambiar')}</button>}
          {manage && <button style={{ ...act, color: C.danger }} onClick={() => setAsk(a)}>{tr('Borrar')}</button>}
        </div>
      ))}
      <Err>{error}</Err>
      <Btn variant="ghost" onClick={() => setForm({})}>＋ {tr('Añadir dirección')}</Btn>
      {form && <AddressForm value={form.id ? form : null} locate={!form.id} onClose={() => setForm(null)} onSaved={() => { setForm(null); onPick?.(); }} />}
      {ask && <Confirm text={tr('¿Borrar la dirección "{a}"?', { a: ask.address })} yes={tr('Borrar')} onClose={() => setAsk(null)}
        onYes={async () => { try { setAddresses((await deliveryApi(`/shop/addresses/${ask.id}`, { method: 'DELETE' })).addresses); } catch (e) { setError(e.message); } }} />}
    </>
  );
}

const TABS = [['/comida', tr('Inicio'), 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9z'], ['/comida/pedidos', tr('Pedidos'), 'M6 3h12a1 1 0 011 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 011-1zM9 8h6M9 12h6'],
  ['/comida/cuenta', tr('Cuenta'), 'M12 12a4 4 0 100-8 4 4 0 000 8zM4 21c0-4 3.6-6 8-6s8 2 8 6']];
export function ShopTabs() {
  const navigate = useNavigate(), { pathname } = useLocation();
  return (
    <nav style={{ display: 'flex', background: C.card, borderTop: `1px solid ${C.line}`, paddingBottom: 'var(--sab)', flexShrink: 0, justifyContent: 'center' }}>
      {TABS.map(([to, label, d]) => {
        const on = pathname.replace(/\/$/, '') === to;
        return (
          <button key={to} onClick={() => !on && navigate(to, { replace: pathname !== '/comida' })} aria-current={on ? 'page' : undefined}
            style={{ ...plain, flex: 1, maxWidth: 200, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 3, padding: '8px 0 6px', fontSize: 11.5, fontWeight: 700, color: on ? 'var(--dl-tab)' : C.muted }}>
            <span style={{ display: 'grid', padding: '2px 16px', borderRadius: 14, background: on ? SOFT : 'none' }}><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg></span>{label}
          </button>
        );
      })}
    </nav>
  );
}
export function Stepper({ qty, onChange, min = 1 }) {
  const b = (off) => ({ ...plain, width: 36, height: 36, borderRadius: '50%', background: SOFT, color: BRAND, fontSize: 20, fontWeight: 700, textAlign: 'center', opacity: off ? 0.4 : 1 });
  return (
    <span style={{ display: 'inline-flex', alignItems: 'center', gap: 10, flexShrink: 0 }}>
      <button aria-label={tr('Quitar uno')} disabled={qty <= min} style={b(qty <= min)} onClick={() => onChange(qty - 1)}>−</button>
      <b style={{ minWidth: 20, textAlign: 'center' }} aria-live="polite">{qty}</b>
      <button aria-label={tr('Añadir uno')} disabled={qty >= 20} style={b(qty >= 20)} onClick={() => onChange(qty + 1)}>+</button>
    </span>
  );
}
