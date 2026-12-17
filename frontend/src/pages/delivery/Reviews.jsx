/**
 * Valoraciones: estrellas, valorar un pedido entregado (cliente) y lista de opiniones (ficha del restaurante y su panel).
 */
import React, { useEffect, useState } from 'react';
import { deliveryApi } from '../../utils/deliveryApi';
import { tr, LOCALE } from '../../i18n';
import { Btn, Card, Err, Spinner, inputStyle, plain, C, BRAND } from './ui.jsx';

const one = (n) => n.toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
const Star = ({ on, size }) => <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden fill={on ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.7" strokeLinejoin="round"><path d="M12 3l2.8 5.8 6.2.9-4.5 4.4 1.1 6.3L12 17.4l-5.6 3 1.1-6.3L3 9.7l6.2-.9z" /></svg>;
/** "★ 4,6 (12)" — nada si aún no tiene valoraciones */
export const Rating = ({ r, style }) => (r.reviews ? <span style={{ whiteSpace: 'nowrap', ...style }}><span aria-hidden style={{ color: C.warn }}>★</span> <b>{one(r.rating)}</b> ({r.reviews})</span> : null);
export const Stars = ({ n, size = 16 }) => <span role="img" aria-label={tr('{n} de 5 estrellas', { n })} style={{ display: 'inline-flex', gap: 2, color: C.warn }}>{[1, 2, 3, 4, 5].map(i => <Star key={i} on={i <= n} size={size} />)}</span>;

function StarInput({ label, value, onChange }) {
  return (
    <div role="radiogroup" aria-label={label} style={{ marginBottom: 12 }}>
      <span style={{ display: 'block', fontSize: 15, fontWeight: 700, marginBottom: 4 }}>{label}</span>
      <span style={{ display: 'flex', gap: 4, marginLeft: -6, color: C.warn }}>{[1, 2, 3, 4, 5].map(i => <button key={i} type="button" role="radio" aria-checked={value === i} aria-label={tr('{n} de 5 estrellas', { n: i })} onClick={() => onChange(i)} style={{ ...plain, color: C.warn, padding: 6, display: 'grid' }}><Star on={i <= value} size={32} /></button>)}</span>
    </div>
  );
}

/** En el detalle de un pedido entregado: valorar, o lo que ya se valoró */
export function RateCard({ o, onDone }) {
  const [stars, setStars] = useState(0);
  const [rider, setRider] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const card = { boxShadow: 'none', border: `1px solid ${C.line}`, marginBottom: 14 };
  if (o.review) return (
    <Card style={card}>
      <b style={{ display: 'block', marginBottom: 6 }}>{tr('Tu valoración')}</b><Stars n={o.review.stars} size={20} />
      {o.review.comment && <p style={{ margin: '6px 0 0', fontSize: 15, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{o.review.comment}</p>}
      {o.review.reply && <Reply text={o.review.reply} name={o.restaurant} />}
    </Card>
  );
  if (!o.canReview) return null;
  const send = async () => {
    setBusy(true); setError('');
    try { onDone((await deliveryApi(`/shop/orders/${o.id}/review`, { method: 'POST', body: { stars, riderStars: rider || undefined, comment } })).order); } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <Card style={{ ...card, border: `1.5px solid ${BRAND}` }}>
      <StarInput label={tr('¿Qué tal la comida?')} value={stars} onChange={setStars} />
      {stars > 0 && (
        <>
          {o.riderName && <StarInput label={tr('¿Y el reparto de {n}?', { n: o.riderName })} value={rider} onChange={setRider} />}
          <textarea aria-label={tr('Comentario (opcional)')} placeholder={tr('Comentario (opcional)')} rows={3} maxLength={500} value={comment} onChange={e => setComment(e.target.value)} style={{ ...inputStyle, resize: 'vertical' }} />
          <p style={{ margin: '6px 2px 12px', fontSize: 13.5, color: C.muted }}>{tr('Tu comentario se verá en el restaurante con tu nombre.')}</p>
          <Err>{error}</Err>
          <Btn disabled={busy} onClick={send}>{tr('Enviar valoración')}</Btn>
        </>
      )}
    </Card>
  );
}
const Reply = ({ text, name }) => <div style={{ marginTop: 10, paddingLeft: 12, borderLeft: `3px solid ${C.line}`, fontSize: 14.5, lineHeight: 1.45, overflowWrap: 'anywhere' }}><b style={{ display: 'block', fontSize: 13.5, color: C.muted }}>{name ? tr('Respuesta de {n}', { n: name }) : tr('Tu respuesta')}</b>{text}</div>;

/** url: de dónde se leen · onReply(id, texto): el restaurante puede contestar · name: quién responde (para el cliente) */
export function ReviewList({ url, onReply, name }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [edit, setEdit] = useState(null);        // { id, text }
  const [busy, setBusy] = useState(false);
  const load = async (before) => {
    setError('');
    try { const x = await deliveryApi(`${url}?before=${before || ''}`); setD(o => (before ? { ...x, reviews: [...o.reviews, ...x.reviews] } : x)); } catch (e) { setError(e.message); }
  };
  useEffect(() => { load(); }, [url]); // eslint-disable-line
  if (!d) return <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}>{error ? <><Err>{error}</Err><Btn style={{ width: 220 }} onClick={() => load()}>{tr('Reintentar')}</Btn></> : <Spinner />}</div>;
  const send = async () => {
    setBusy(true);
    if (await onReply(edit.id, edit.text)) { setD(o => ({ ...o, reviews: o.reviews.map(x => (x.id === edit.id ? { ...x, reply: edit.text.trim() } : x)) })); setEdit(null); }
    setBusy(false);
  };
  return (
    <>
      {d.reviews.length === 0 ? <p style={{ textAlign: 'center', color: C.muted, padding: '24px 10px', margin: 0 }}>{tr('Todavía no hay valoraciones.')}</p>
        : <p style={{ margin: '0 0 12px', fontSize: 15 }}><b style={{ fontSize: 30, marginRight: 8 }}>{one(d.rating)}</b><Stars n={Math.round(d.rating)} /> <span style={{ color: C.muted }}>{d.count === 1 ? tr('1 valoración') : tr('{n} valoraciones', { n: d.count })}</span></p>}
      {d.reviews.map(x => (
        <div key={x.id} style={{ padding: '14px 0', borderTop: `1px solid ${C.line}` }}>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}><b style={{ flex: 1, fontSize: 15 }}>{x.name || tr('Cliente')}</b><span style={{ fontSize: 13.5, color: C.muted }}>{new Date(x.at).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' })}</span></div>
          <div style={{ display: 'flex', gap: 10, alignItems: 'center', marginTop: 4 }}><Stars n={x.stars} />{x.code && <span style={{ fontSize: 13.5, color: C.muted }}>{tr('Pedido {c}', { c: x.code })}</span>}</div>
          {x.comment && <p style={{ margin: '6px 0 0', fontSize: 15, lineHeight: 1.45, overflowWrap: 'anywhere' }}>{x.comment}</p>}
          {x.reply && edit?.id !== x.id && <Reply text={x.reply} name={name} />}
          {onReply && edit?.id !== x.id && <button onClick={() => setEdit({ id: x.id, text: x.reply || '' })} style={{ ...plain, color: BRAND, fontWeight: 700, fontSize: 14.5, padding: '10px 0 0' }}>{x.reply ? tr('Cambiar respuesta') : tr('Responder')}</button>}
          {edit?.id === x.id && (
            <div style={{ marginTop: 10 }}>
              <textarea autoFocus aria-label={tr('Tu respuesta')} rows={3} maxLength={500} value={edit.text} onChange={e => setEdit({ ...edit, text: e.target.value })} style={{ ...inputStyle, resize: 'vertical' }} />
              <p style={{ margin: '6px 2px 10px', fontSize: 13.5, color: C.muted }}>{tr('La verán todos en la ficha de tu negocio.')}</p>
              <div style={{ display: 'flex', gap: 10 }}><Btn variant="soft" style={{ padding: 10 }} onClick={() => setEdit(null)}>{tr('Cancelar')}</Btn><Btn style={{ padding: 10 }} disabled={busy || !edit.text.trim()} onClick={send}>{tr('Publicar')}</Btn></div>
            </div>
          )}
        </div>
      ))}
      <Err>{error}</Err>
      {d.more && <Btn variant="soft" onClick={() => load(d.reviews[d.reviews.length - 1].at)}>{tr('Ver más')}</Btn>}
    </>
  );
}
