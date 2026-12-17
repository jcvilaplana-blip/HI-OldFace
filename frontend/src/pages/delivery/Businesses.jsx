/**
 * Mis negocios (en Cuenta) y registro de uno nuevo.
 */
import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { deliveryApi } from '../../utils/deliveryApi';
import { tr } from '../../i18n';
import { Header, Body, Btn, Card, Field, Spinner, Err, H, Photo, Badge, Chip, inputStyle, plain, C, KIND_NAMES } from './ui.jsx';

export function MyBusinesses() {
  const navigate = useNavigate();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => { deliveryApi('/business').then(d => setList(d.restaurants)).catch(e => setError(e.message)); }, []);
  return (
    <>
      <H>{tr('Mis negocios')}</H>
      <Err>{error}</Err>
      {!list && !error && <div style={{ display: 'grid', placeItems: 'center', padding: 20 }}><Spinner /></div>}
      {list?.map(r => (
        <button key={r.id} onClick={() => navigate(`/comida/negocio/${r.id}`)} style={{ ...plain, width: '100%', display: 'flex', alignItems: 'center', gap: 12, background: C.card, border: `1px solid ${C.line}`, borderRadius: 18, padding: 12, marginBottom: 10 }}>
          <Photo src={r.logo} size={52} icon="🏪" />
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 700, fontSize: 16, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{r.name}</span>
            <span style={{ display: 'block', fontSize: 13, color: C.muted }}>{[KIND_NAMES[r.kind], r.city].filter(Boolean).join(' · ')}</span>
          </span>
          <Badge status={r.status} />
        </button>
      ))}
      {list && (
        <Card style={{ padding: 18, border: `1px solid ${C.line}`, boxShadow: 'none' }}>
          <p style={{ fontSize: 17, fontWeight: 800, margin: 0 }}>{list.length ? tr('¿Tienes otro local?') : tr('¿Tienes un restaurante?')}</p>
          <p style={{ fontSize: 14, color: C.muted, margin: '6px 0 14px', lineHeight: 1.45 }}>{tr('Regístralo, sube tu carta y tus documentos y empieza a vender en OldFace.')}</p>
          <Btn onClick={() => navigate('/comida/nuevo')}>{tr('Registrar mi negocio')}</Btn>
        </Card>
      )}
    </>
  );
}

export function NewBusiness({ boot }) {
  const navigate = useNavigate();
  const [name, setName] = useState('');
  const [kind, setKind] = useState('restaurant');
  const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const [country, setCountry] = useState(() => {
    const region = String(navigator.language || '').split('-')[1];
    return (boot.countries.find(c => c.code === region) || boot.countries[0])?.code || '';
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const c = boot.countries.find(x => x.code === country);
  const create = async () => {
    setBusy(true); setError('');
    try {
      const { restaurant } = await deliveryApi('/business', { method: 'POST', body: { name, kind, country, timezone: tz } });
      navigate(`/comida/negocio/${restaurant.id}`, { replace: true });
    } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <>
      <Header title={tr('Registrar mi negocio')} onBack={() => navigate('/comida/cuenta', { replace: true })} />
      <Body>
        <Field label={tr('Nombre del negocio')}><input style={inputStyle} value={name} onChange={e => setName(e.target.value)} maxLength={80} autoFocus /></Field>
        <p style={{ fontSize: 12, fontWeight: 800, color: C.muted, margin: '16px 0 8px' }}>{tr('Tipo de negocio')}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>
          {boot.kinds.map(k => <Chip key={k} on={k === kind} onClick={() => setKind(k)}>{KIND_NAMES[k]}</Chip>)}
        </div>
        <Field label={tr('País')}>
          <select style={inputStyle} value={country} onChange={e => setCountry(e.target.value)}>{boot.countries.map(x => <option key={x.code} value={x.code}>{tr(x.name)}</option>)}</select>
        </Field>
        {c && (
          <p style={{ fontSize: 13.5, color: C.muted, margin: '0 2px 18px', lineHeight: 1.45 }}>
            {c.currency === c.price_currency ? tr('Pondrás tus precios en {m}.', { m: c.currency })
              : tr('Pondrás tus precios en {m} y los clientes los verán en {n} con la tasa del día.', { m: c.price_currency, n: c.currency })}
          </p>
        )}
        <Err>{error}</Err>
        <Btn onClick={create} disabled={busy || name.trim().length < 2}>{busy ? tr('Un momento…') : tr('Continuar')}</Btn>
      </Body>
    </>
  );
}
