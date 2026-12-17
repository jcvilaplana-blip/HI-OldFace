/**
 * AddressPicker — elegir una dirección: se busca, se usa la ubicación del móvil o se mueve el mapa hasta la puerta; el texto
 * se puede corregir a mano. Lo usan el restaurante (dónde está) y el cliente (dónde se lo llevan; `extra`: campos añadidos).
 */
import React, { useEffect, useRef, useState } from 'react';
import { deliveryApi } from '../../utils/deliveryApi';
import { currentPosition } from '../../utils/taxiApi';
import { tr, LANG } from '../../i18n';
import TaxiMap from '../taxi/TaxiMap.jsx';
import { Btn, Field, Overlay, inputStyle, plain, C } from './ui.jsx';

export default function AddressPicker({ title, boot, country, value, onClose, onPick, extra, locate, busy }) {
  const start = value.lat != null ? { lat: value.lat, lng: value.lng } : { lat: country.lat ?? 40.42, lng: country.lng ?? -3.7 };
  const [center, setCenter] = useState(start);
  const [point, setPoint] = useState(value.lat != null ? start : null);
  const [address, setAddress] = useState(value.address);
  const [city, setCity] = useState(value.city);
  const [q, setQ] = useState('');
  const [found, setFound] = useState([]);
  const [error, setError] = useState('');
  const skip = useRef(false);      // el mapa se ha movido porque se eligió una dirección de la lista: no se cambia el texto
  const first = useRef(true);
  const seq = useRef(0);          // última búsqueda
  const rev = useRef(0);          // último movimiento del mapa

  useEffect(() => {
    if (q.trim().length < 3) { setFound([]); return undefined; }
    const n = ++seq.current;
    const t = setTimeout(() => {
      deliveryApi('/app/maps/search', { method: 'POST', body: { q: q.trim(), ...center } })
        .then(d => { if (n === seq.current) { setFound(d.places); setError(d.places.length ? '' : tr('Sin resultados')); } })
        .catch(e => { if (n === seq.current) setError(e.message); });
    }, 350);
    return () => clearTimeout(t);
  }, [q]); // eslint-disable-line

  const moved = async (lat, lng) => {
    if (first.current) { first.current = false; if (value.lat == null) return; }
    setPoint({ lat, lng });
    if (skip.current) { skip.current = false; return; }
    if (value.lat != null && Math.abs(lat - value.lat) + Math.abs(lng - value.lng) < 1e-5) return;
    const n = ++rev.current;
    try {
      const { place } = await deliveryApi('/app/maps/reverse', { method: 'POST', body: { lat, lng } });
      if (place && n === rev.current) { setAddress(place.address); if (place.city) setCity(place.city); }
    } catch { /* se escribe a mano */ }
  };
  const choose = (p) => {
    seq.current++; rev.current++;
    skip.current = true; first.current = false;
    setAddress(p.address); setCity(p.city || ''); setPoint({ lat: p.lat, lng: p.lng }); setCenter({ lat: p.lat, lng: p.lng });
    setFound([]); setQ(''); setError('');
  };
  const here = async () => {
    setError('');
    try { const p = await currentPosition(); first.current = false; setCenter(p); moved(p.lat, p.lng); } catch (e) { setError(e.message); }
  };
  useEffect(() => { if (locate) here(); }, []); // eslint-disable-line
  return (
    <Overlay title={title} onClose={onClose} footer={(
      <>
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 10 }}>
          <Field label={tr('Dirección')}><input style={inputStyle} value={address} maxLength={200} onChange={e => setAddress(e.target.value)} /></Field>
          <Field label={tr('Municipio')}><input style={inputStyle} value={city} maxLength={80} onChange={e => setCity(e.target.value)} /></Field>
        </div>
        {extra}
        <Btn disabled={busy || !point || !address.trim() || !city.trim()} onClick={() => onPick({ ...point, address: address.trim(), city: city.trim() })}>{point ? tr('Usar esta dirección') : tr('Busca tu dirección o mueve el mapa')}</Btn>
      </>
    )}>
      <div style={{ flex: 1, position: 'relative', minHeight: 0 }}>
        <TaxiMap config={boot.map} lang={LANG} center={center} centerPin onCenterChange={moved} />
        <div style={{ position: 'absolute', top: 12, left: 12, right: 12, zIndex: 3, maxWidth: 560, margin: '0 auto' }}>
          <div style={{ display: 'flex', gap: 8 }}>
            <input style={{ ...inputStyle, boxShadow: '0 2px 10px rgba(0,0,0,.12)' }} placeholder={tr('Calle, número y municipio')} aria-label={tr('Buscar dirección')} value={q} onChange={e => setQ(e.target.value)} />
            <button onClick={here} aria-label={tr('Usar mi ubicación')} style={{ ...plain, width: 48, background: C.card, borderRadius: 12, textAlign: 'center', fontSize: 20, boxShadow: '0 2px 10px rgba(0,0,0,.12)', flexShrink: 0 }}>🎯</button>
          </div>
          {(found.length > 0 || error) && (
            <div style={{ background: C.card, borderRadius: 14, marginTop: 8, boxShadow: '0 6px 20px rgba(0,0,0,.18)', maxHeight: 260, overflowY: 'auto' }}>
              {found.map((p, i) => <button key={i} onClick={() => choose(p)} style={{ ...plain, display: 'block', width: '100%', padding: '12px 14px', fontSize: 14.5, borderTop: i ? `1px solid ${C.line}` : 'none' }}>{p.address}</button>)}
              {error && <p style={{ margin: 0, padding: '12px 14px', fontSize: 14, color: C.muted }}>{error}</p>}
            </div>
          )}
        </div>
      </div>
    </Overlay>
  );
}
