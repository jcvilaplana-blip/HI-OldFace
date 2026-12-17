/**
 * Formularios del panel del restaurante: horario, datos (con dirección en el mapa y reparto) y documentos.
 */
import React, { useState } from 'react';
import { uploadPhoto, uploadDocument, documentBlob, parseMoney, centsToText } from '../../utils/deliveryApi';
import { tr, LOCALE } from '../../i18n';
import AddressPicker from './AddressPicker.jsx';
import { Body, Btn, Card, Field, Err, Note, H, Photo, Toggle, Chip, Overlay, FileButton, inputStyle, plain, C, BRAND, FILL, KIND_NAMES } from './ui.jsx';

const link = { ...plain, color: BRAND, fontWeight: 700, fontSize: 14, padding: '8px 4px' };

// ── Horario ──────────────────────────────────────────────────────────────────
const DAYS = [tr('Lunes'), tr('Martes'), tr('Miércoles'), tr('Jueves'), tr('Viernes'), tr('Sábado'), tr('Domingo')];
export function HoursTab({ r, call }) {
  const [hours, setHours] = useState(r.hours);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(hours) !== JSON.stringify(r.hours);
  const of = (day) => hours.filter(h => h.day === day);
  const setDay = (day, list) => setHours([...hours.filter(h => h.day !== day), ...list].sort((a, b) => a.day - b.day));
  const copyAll = () => setHours(DAYS.flatMap((_, day) => of(0).map(h => ({ ...h, day }))));
  const time = { ...inputStyle, width: 'auto', flex: 1, minWidth: 0, padding: '10px 8px' };
  return (
    <Body>
      <p style={{ fontSize: 14, color: C.muted, margin: '0 2px 12px', lineHeight: 1.45 }}>{tr('Solo recibirás pedidos dentro de este horario. Si cierras de madrugada, pon la hora tal cual (por ejemplo, de 20:00 a 02:00).')}</p>
      {DAYS.map((name, day) => {
        const list = of(day);
        return (
          <Card key={day} style={{ marginBottom: 10, boxShadow: 'none', border: `1px solid ${C.line}` }}>
            <Toggle on={!!list.length} label={name} help={list.length ? null : tr('Cerrado')} onChange={v => setDay(day, v ? [{ day, open: '13:00', close: '16:00' }] : [])} />
            {list.map((h, i) => (
              <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8 }}>
                <input type="time" aria-label={tr('Abre')} style={time} value={h.open} onChange={e => setDay(day, list.map((x, k) => (k === i ? { ...x, open: e.target.value } : x)))} />
                <span>–</span>
                <input type="time" aria-label={tr('Cierra')} style={time} value={h.close} onChange={e => setDay(day, list.map((x, k) => (k === i ? { ...x, close: e.target.value } : x)))} />
                {list.length > 1 && <button aria-label={tr('Quitar turno')} style={{ ...link, color: C.muted, padding: 8 }} onClick={() => setDay(day, list.filter((_, k) => k !== i))}>✕</button>}
              </div>
            ))}
            {list.length > 0 && (
              <div style={{ display: 'flex', gap: 14, marginTop: 4 }}>
                {list.length < 3 && <button style={link} onClick={() => setDay(day, [...list, { day, open: '20:00', close: '23:30' }])}>＋ {tr('Otro turno')}</button>}
                {day === 0 && <button style={link} onClick={copyAll}>{tr('Copiar a toda la semana')}</button>}
              </div>
            )}
          </Card>
        );
      })}
      <Btn disabled={!dirty || busy} style={{ position: 'sticky', bottom: 0 }} onClick={async () => {
        setBusy(true);
        const d = await call('/hours', 'PUT', { hours }, tr('Horario guardado'));
        if (d) setHours(d.restaurant.hours);
        setBusy(false);
      }}>{busy ? tr('Guardando…') : tr('Guardar horario')}</Btn>
    </Body>
  );
}

// ── Datos ────────────────────────────────────────────────────────────────────
const MODES = [['oldface', tr('Riders de OldFace'), tr('Nosotros buscamos quién lo lleva')], ['own', tr('Mis repartidores'), tr('Lo lleva tu propio equipo')], ['both', tr('Los dos'), tr('Decides en cada pedido')]];
const pick = (r) => ({
  name: r.name, kind: r.kind, description: r.description || '', phone: r.phone || '', email: r.email || '', legalName: r.legalName || '', taxId: r.taxId || '', address: r.address || '', city: r.city || '',
  addressNote: r.addressNote || '', lat: r.lat, lng: r.lng, categories: r.categories, deliveryMode: r.deliveryMode, pickup: r.pickup, radiusKm: r.radiusKm, prepMin: r.prepMin,
  minOrder: centsToText(r.minOrder), ownFee: centsToText(r.ownFee),
});
export function DetailsTab({ r, boot, call, currency, country, say }) {
  const [f, setF] = useState(() => pick(r));
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [map, setMap] = useState(false);
  const set = (o) => setF(x => ({ ...x, ...o }));
  const input = (k, label, props = {}) => <Field label={label}><input style={inputStyle} value={f[k]} onChange={e => set({ [k]: e.target.value })} {...props} /></Field>;
  const dirty = JSON.stringify(f) !== JSON.stringify(pick(r));
  const sensitive = r.status === 'approved' && ['legalName', 'taxId', 'address', 'city', 'lat', 'lng'].some(k => f[k] !== pick(r)[k]);

  const photo = (key, max) => async (file) => {
    setBusy(key);
    try { await call('', 'PUT', { [key]: await uploadPhoto(r.id, file, max) }, tr('Foto guardada')); } catch (e) { say(e.message, true); }
    setBusy('');
  };
  const save = async () => {
    const minOrder = f.minOrder.trim() ? parseMoney(f.minOrder) : 0, ownFee = f.ownFee.trim() ? parseMoney(f.ownFee) : 0;
    if (Number.isNaN(minOrder) || Number.isNaN(ownFee)) return setError(tr('El precio no es válido. Escríbelo así: 8,50'));
    setBusy('save'); setError('');
    const { lat, lng, ...rest } = f;
    const d = await call('', 'PUT', { ...rest, ...(lat != null ? { lat, lng } : {}), minOrder, ownFee, radiusKm: Number(f.radiusKm), prepMin: Number(f.prepMin) }, tr('Datos guardados'));
    if (d) setF(pick(d.restaurant));
    setBusy('');
    return undefined;
  };
  return (
    <Body>
      <H style={{ marginTop: 0 }}>{tr('Fotos')}</H>
      <div style={{ display: 'flex', gap: 14 }}>
        {[['logo', tr('Logo'), 600, 88], ['cover', tr('Portada'), 1600, 88]].map(([k, name, max, size]) => (
          <FileButton key={k} onFile={photo(k, max)} disabled={!!busy} label={name} style={{ textAlign: 'center' }}>
            <Photo src={r[k]} size={size} icon="📷" />
            <span style={{ display: 'block', fontSize: 13, fontWeight: 700, color: BRAND, marginTop: 6 }}>{busy === k ? tr('Subiendo…') : name}</span>
          </FileButton>
        ))}
      </div>

      <H>{tr('Tu negocio')}</H>
      {input('name', tr('Nombre del negocio'), { maxLength: 80 })}
      <Field label={tr('Descripción')}><textarea style={{ ...inputStyle, resize: 'vertical' }} rows={3} maxLength={400} value={f.description} placeholder={tr('Qué cocinas y qué te hace diferente')} onChange={e => set({ description: e.target.value })} /></Field>
      <Field label={tr('Tipo de negocio')}><select style={inputStyle} value={f.kind} onChange={e => set({ kind: e.target.value })}>{boot.kinds.map(k => <option key={k} value={k}>{KIND_NAMES[k]}</option>)}</select></Field>
      <p style={{ fontSize: 12, fontWeight: 800, color: C.muted, margin: '4px 0 8px' }}>{tr('Tipos de comida (hasta {n})', { n: boot.limits.categories })}</p>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>
        {boot.categories.map(c => {
          const on = f.categories.includes(c.id);
          return <Chip key={c.id} on={on} disabled={!on && f.categories.length >= boot.limits.categories} onClick={() => set({ categories: on ? f.categories.filter(x => x !== c.id) : [...f.categories, c.id].sort((a, b) => a - b) })}>{c.icon} {tr(c.name)}</Chip>;
        })}
      </div>
      {input('phone', tr('Teléfono del negocio'), { inputMode: 'tel', maxLength: 30, placeholder: country.phone_code })}
      {input('email', tr('Email del negocio (opcional)'), { inputMode: 'email', maxLength: 120 })}

      <H>{tr('Titular')}</H>
      {input('legalName', tr('Nombre del titular o empresa'), { maxLength: 120 })}
      {input('taxId', tr('Número fiscal (NIF, CIF, RIF, EIN…)'), { maxLength: 40 })}

      <H>{tr('Dirección')}</H>
      <button onClick={() => setMap(true)} style={{ ...plain, width: '100%', background: C.card, border: `1.5px solid ${C.line}`, borderRadius: 14, padding: 14, marginBottom: 12, boxSizing: 'border-box' }}>
        <span style={{ display: 'block', fontWeight: 600, fontSize: 15 }}>📍 {f.address ? [f.address, f.city].filter(Boolean).join(', ') : tr('Elegir en el mapa')}</span>
        {f.address && <span style={{ display: 'block', fontSize: 13.5, color: BRAND, fontWeight: 700, marginTop: 4 }}>{tr('Cambiar')}</span>}
      </button>
      {input('addressNote', tr('Indicaciones para el rider (opcional)'), { maxLength: 200, placeholder: tr('Entrada por la puerta de atrás…') })}

      <H>{tr('Reparto')}</H>
      <div role="radiogroup" style={{ display: 'grid', gap: 8, marginBottom: 8 }}>
        {MODES.map(([k, name, help]) => (
          <button key={k} role="radio" aria-checked={f.deliveryMode === k} onClick={() => set({ deliveryMode: k })} style={{ ...plain, background: C.card, border: `1.5px solid ${f.deliveryMode === k ? BRAND : C.line}`, borderRadius: 14, padding: '11px 14px' }}>
            <span style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{name}</span><span style={{ fontSize: 13, color: C.muted }}>{help}</span>
          </button>
        ))}
      </div>
      <Toggle on={f.pickup} onChange={v => set({ pickup: v })} label={tr('Recogida en el local')} help={tr('El cliente puede ir a buscar su pedido')} />
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0 12px', marginTop: 8 }}>
        {input('minOrder', `${tr('Pedido mínimo')} (${currency})`, { inputMode: 'decimal', placeholder: tr('Sin mínimo') })}
        {f.deliveryMode !== 'oldface' && input('ownFee', `${tr('Envío con tu equipo')} (${currency})`, { inputMode: 'decimal', placeholder: tr('Gratis') })}
        {input('radiusKm', tr('Radio de reparto (km)'), { type: 'number', min: 0.5, max: 30, step: 0.5 })}
        {input('prepMin', tr('Preparación (minutos)'), { type: 'number', min: 5, max: 180 })}
      </div>
      {sensitive && <Note>{tr('Al cambiar el titular, el número fiscal o la dirección volveremos a revisar tu negocio y dejará de recibir pedidos mientras tanto.')}</Note>}
      <Err>{error}</Err>
      <Btn disabled={!dirty || !!busy} onClick={save} style={{ position: 'sticky', bottom: 0 }}>{busy === 'save' ? tr('Guardando…') : tr('Guardar datos')}</Btn>
      {map && <AddressPicker title={tr('Dirección del negocio')} boot={boot} country={country} value={f} onClose={() => setMap(false)} onPick={(p) => { set(p); setMap(false); }} />}
    </Body>
  );
}

// ── Documentos ───────────────────────────────────────────────────────────────
/** Lo usan el restaurante y la app de riders (base: de quién son los documentos en la API) */
export function DocumentsTab({ r, setR, boot, say, base = `/business/${r.id}` }) {
  const [view, setView] = useState(null);      // { url, name }
  const [busy, setBusy] = useState(null);
  const [dates, setDates] = useState({});
  const locked = r.status === 'suspended';
  const closeView = () => { URL.revokeObjectURL(view.url); setView(null); };

  const upload = (t) => async (file) => {
    setBusy(t.id);
    try { const d = await uploadDocument(base, t.key, dates[t.id], file); setR(d.restaurant || d.rider); setDates(x => ({ ...x, [t.id]: '' })); say(tr('Documento enviado')); } catch (e) { say(e.message, true); }
    setBusy(null);
  };
  const open = async (t, d) => {
    if (d.pdf) {   // el WebView de Android no enseña PDF: en el móvil solo se confirma que está subido
      const { Capacitor } = await import('@capacitor/core');
      if (Capacitor.isNativePlatform()) return say(tr('Es un PDF: ya lo tenemos. Desde el ordenador puedes abrirlo.'));
    }
    const w = d.pdf ? window.open('', '_blank') : null;
    try {
      const url = URL.createObjectURL(await documentBlob(base, d.id));
      if (d.pdf) { if (w) w.location = url; setTimeout(() => URL.revokeObjectURL(url), 60000); } else setView({ url, name: tr(t.name) });
    } catch (e) { w?.close(); say(e.message, true); }
    return undefined;
  };
  return (
    <Body>
      <Note tone="info">🔒 {tr('Tus documentos son privados: solo los ves tú y el equipo de OldFace que los revisa.')}</Note>
      {boot.documentTypes.map(t => {
        const d = r.documents.find(x => x.type_id === t.id);
        const state = !d ? null : d.expired ? ['bad', tr('Caducado')] : d.status === 'approved' ? ['ok', tr('Aprobado')] : d.status === 'rejected' ? ['bad', tr('Rechazado')] : ['warn', tr('En revisión')];
        const again = !d || d.expired || d.status === 'rejected';
        return (
          <Card key={t.id} style={{ marginBottom: 12, boxShadow: 'none', border: `1px solid ${C.line}` }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'flex-start' }}>
              <div>
                <p style={{ margin: 0, fontWeight: 700, fontSize: 15.5 }}>{tr(t.name)}{!t.required && <span style={{ color: C.muted, fontWeight: 500 }}> · {tr('Opcional')}</span>}</p>
                <p style={{ margin: '3px 0 0', fontSize: 13.5, color: C.muted }}>{tr(t.help)}</p>
              </div>
              {state && <span style={{ fontSize: 13, fontWeight: 700, whiteSpace: 'nowrap', color: { ok: C.ok, bad: C.danger, warn: C.warn }[state[0]] }}>{state[1]}</span>}
            </div>
            {d?.status === 'rejected' && d.note && <p style={{ margin: '8px 0 0', fontSize: 14, color: C.danger }}>{d.note}</p>}
            {d?.expires_at && <p style={{ margin: '8px 0 0', fontSize: 13.5 }}>{tr('Válido hasta el {f}', { f: new Date(`${d.expires_at}T12:00`).toLocaleDateString(LOCALE) })}</p>}
            {!locked && t.has_expiry && (
              <div style={{ marginTop: 10 }}><Field label={again ? tr('Válido hasta') : tr('Para cambiarlo, pon la nueva fecha')}>
                <input type="date" style={inputStyle} min={new Date().toISOString().slice(0, 10)} value={dates[t.id] || ''} onChange={e => setDates({ ...dates, [t.id]: e.target.value })} />
              </Field></div>
            )}
            <div style={{ display: 'flex', gap: 10, marginTop: 10 }}>
              {d && <Btn variant="soft" onClick={() => open(t, d)}>{tr('Ver')}</Btn>}
              {!locked && (
                <FileButton accept="image/*,application/pdf" onFile={upload(t)} disabled={busy !== null || (t.has_expiry && !dates[t.id])}
                  style={{ width: '100%', textAlign: 'center', padding: '13px 10px', borderRadius: 14, fontWeight: 700, fontSize: 15, boxSizing: 'border-box', background: again ? FILL : C.card, color: again ? 'white' : BRAND, border: `1.5px solid ${again ? FILL : BRAND}` }}>
                  {busy === t.id ? tr('Subiendo…') : d ? tr('Cambiar') : tr('Subir foto o PDF')}
                </FileButton>
              )}
              {!locked && window.Capacitor?.isNativePlatform?.() && (
                <FileButton capture label={tr('Hacer una foto')} onFile={upload(t)} disabled={busy !== null || (t.has_expiry && !dates[t.id])} style={{ padding: '10px 16px', borderRadius: 14, fontSize: 20, background: C.card, border: `1.5px solid ${BRAND}` }}>📷</FileButton>
              )}
            </div>
          </Card>
        );
      })}
      {view && <Overlay title={view.name} onClose={closeView}><div style={{ flex: 1, overflow: 'auto', display: 'grid', placeItems: 'center', background: '#0F1420' }}><img src={view.url} alt={view.name} style={{ maxWidth: '100%' }} /></div></Overlay>}
    </Body>
  );
}
