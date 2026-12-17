/**
 * Register — alta del rider: sus datos, sus documentos y enviar a revisión. RiderForm también sirve para cambiar los datos.
 */
import React, { useState } from 'react';
import { useAuthStore } from '@oldface/store/authStore';
import { tr } from '@oldface/i18n';
import { money } from '@oldface/utils/deliveryApi';
import { DocumentsTab } from '@oldface/pages/delivery/BusinessForms.jsx';
import { Header, Body, Btn, Card, Field, Err, Note, Overlay, H, Badge, inputStyle, plain, C, BRAND, VEHICLES } from '@oldface/pages/delivery/ui.jsx';

const MOTOR = ['motorbike', 'car'];
export function RiderForm({ r, options, call, onDone, children }) {
  const user = useAuthStore(s => s.user);
  const region = String(navigator.language || '').split('-')[1];
  const [f, setF] = useState(() => (r ? { name: r.name, phone: r.phone, country: r.country, city: r.city, vehicle: r.vehicle, plate: r.plate || '' }
    : { name: user?.name && user.name !== 'Usuario' ? user.name : '', phone: user?.phone || '', country: (options.countries.find(c => c.code === region) || options.countries[0])?.code || '', city: '', vehicle: 'motorbike', plate: '' }));
  const [busy, setBusy] = useState(false);
  const set = (o) => setF(x => ({ ...x, ...o })), c = options.countries.find(x => x.code === f.country);
  const input = (k, label, props) => <Field label={label}><input style={inputStyle} value={f[k]} onChange={e => set({ [k]: e.target.value })} {...props} /></Field>;
  const again = r?.status === 'approved' && ['name', 'country', 'vehicle', 'plate'].some(k => f[k] !== (r[k] || ''));
  return (
    <Body>
      {children}
      {input('name', tr('Nombre y apellidos'), { maxLength: 80, autoComplete: 'name' })}
      {input('phone', tr('Teléfono'), { type: 'tel', maxLength: 30, autoComplete: 'tel' })}
      <Field label={tr('País donde vas a repartir')}><select style={inputStyle} value={f.country} onChange={e => set({ country: e.target.value })}>{options.countries.map(x => <option key={x.code} value={x.code}>{x.name}</option>)}</select></Field>
      {input('city', tr('Municipio'), { maxLength: 80 })}
      <p style={{ fontSize: 12.5, fontWeight: 700, color: C.muted, margin: '4px 0 8px' }}>{tr('¿Con qué repartes?')}</p>
      <div role="radiogroup" style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(96px, 1fr))', gap: 8, marginBottom: 14 }}>
        {options.vehicles.map(v => (
          <button key={v} type="button" role="radio" aria-checked={f.vehicle === v} onClick={() => set({ vehicle: v })} style={{ ...plain, textAlign: 'center', padding: '12px 6px', borderRadius: 14, background: C.card, border: `1.5px solid ${f.vehicle === v ? BRAND : C.line}`, fontSize: 14, fontWeight: 700 }}>
            <span aria-hidden style={{ display: 'block', fontSize: 26 }}>{VEHICLES[v][0]}</span>{VEHICLES[v][1]}
          </button>
        ))}
      </div>
      {MOTOR.includes(f.vehicle) && input('plate', tr('Matrícula'), { maxLength: 20, style: { ...inputStyle, textTransform: 'uppercase' } })}
      {!r && c && <Note tone="info">{tr('En {c} ganas {b} por entrega y {k} más por cada kilómetro.', { c: c.name, b: money(c.base, c.currency), k: money(c.perKm, c.currency) })}</Note>}
      {again && <Note>{tr('Al cambiar el nombre, el país o el vehículo volveremos a revisar tu cuenta y no podrás repartir mientras tanto.')}</Note>}
      <Btn disabled={busy || f.name.trim().length < 2 || !f.phone.trim() || !f.city.trim() || (MOTOR.includes(f.vehicle) && !f.plate.trim())} onClick={async () => { setBusy(true); const ok = await call('', r ? 'PUT' : 'POST', f); setBusy(false); if (ok) onDone?.(); }}>{busy ? tr('Guardando…') : r ? tr('Guardar') : tr('Continuar')}</Btn>
    </Body>
  );
}
export function DocumentsSheet({ r, options, setRider, say, onClose }) {
  return <Overlay title={tr('Documentos')} onClose={onClose}><DocumentsTab r={r} setR={setRider} boot={{ ...options, documentTypes: r.documentTypes }} say={say} base="/rider" /></Overlay>;
}

export default function Register({ r, options, call, setRider, say }) {
  const [open, setOpen] = useState('');
  const [busy, setBusy] = useState(false);
  if (!r) {
    return (
      <>
        <Header title="Riders OldFace" subtitle={tr('Crea tu cuenta de rider')} right={<button onClick={() => useAuthStore.getState().logout()} style={{ ...plain, fontSize: 14, fontWeight: 700, padding: 8 }}>{tr('Salir')}</button>} />
        <RiderForm options={options} call={call}><p style={{ margin: '0 2px 16px', fontSize: 15, color: C.muted, lineHeight: 1.45 }}>{tr('Primero tus datos. Después te pediremos los documentos y los revisaremos.')}</p></RiderForm>
      </>
    );
  }
  const missing = r.documentTypes.filter(t => t.required && !r.documents.some(d => d.type_id === t.id && d.status !== 'rejected' && !d.expired)).length;
  const steps = [['details', tr('Tus datos'), [VEHICLES[r.vehicle][1], r.plate, r.city].filter(Boolean).join(' · ')], ['documents', tr('Documentos'), missing === 1 ? tr('Falta 1') : missing ? tr('Faltan {n}', { n: missing }) : tr('Todos subidos')]];
  const done = steps.every(([k]) => r.checklist[k]);
  return (
    <>
      <Header title="Riders OldFace" subtitle={r.name} right={<Badge status={r.status} />} />
      <Body>
        {r.status === 'pending' && <Note>{tr('Estamos revisando tus documentos. Te avisaremos en cuanto puedas empezar.')}</Note>}
        {r.status === 'rejected' && <Note tone="bad"><b>{tr('Hay algo que corregir')}:</b> {r.statusNote}</Note>}
        <H style={{ marginTop: 4 }}>{r.status === 'pending' ? tr('Lo que nos has enviado') : tr('Dos pasos para empezar a repartir')}</H>
        <Card style={{ padding: 0, border: `1px solid ${C.line}`, overflow: 'hidden' }}>
          {steps.map(([k, title, help], i) => {
            const ok = r.checklist[k];
            return (
              <button key={k} onClick={() => setOpen(k)} style={{ ...plain, width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 14, borderTop: i ? `1px solid ${C.line}` : 'none' }}>
                <span aria-label={ok ? tr('Hecho') : tr('Pendiente')} style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 14, fontWeight: 800, background: ok ? '#15803d' : C.card, color: ok ? 'white' : C.muted, border: `2px solid ${ok ? '#15803d' : C.line}` }}>{ok ? '✓' : i + 1}</span>
                <span style={{ flex: 1 }}><b style={{ display: 'block', fontSize: 15.5 }}>{title}</b><span style={{ fontSize: 13.5, color: C.muted }}>{help}</span></span>
                <span aria-hidden style={{ color: C.muted, fontSize: 20 }}>›</span>
              </button>
            );
          })}
        </Card>
        {r.status !== 'pending' && <Btn style={{ marginTop: 16 }} disabled={busy || !done} onClick={async () => { setBusy(true); await call('/submit', 'POST', null, tr('Enviado a revisión')); setBusy(false); }}>{tr('Enviar a revisión')}</Btn>}
      </Body>
      {open === 'details' && <Overlay title={tr('Tus datos')} onClose={() => setOpen('')}><RiderForm r={r} options={options} call={call} onDone={() => setOpen('')} /></Overlay>}
      {open === 'documents' && <DocumentsSheet r={r} options={options} setRider={setRider} say={say} onClose={() => setOpen('')} />}
    </>
  );
}
