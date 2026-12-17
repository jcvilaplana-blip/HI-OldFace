/**
 * Ayuda: mis conversaciones con OldFace. La usan el cliente, el panel del restaurante y la app de riders.
 *   role: customer | restaurant | rider · restaurantId · order: { id, code } abre ya una conversación nueva sobre ese pedido · ticketId: abre esa
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { deliveryApi } from '../../utils/deliveryApi';
import { useDeliveryLive } from '../../utils/deliveryLive';
import { useBackClose } from '../../utils/backHandler';
import { tr, LOCALE } from '../../i18n';
import { Header, Body, Btn, Center, Chip, Err, Field, Spinner, inputStyle, plain, C, BRAND, FILL, SOFT } from './ui.jsx';

const TOPICS = { order: tr('Un pedido'), payment: tr('Pagos y saldo'), account: tr('Mi cuenta'), other: tr('Otra cosa') };
const when = (ms) => new Date(ms).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** ¿Hay respuestas sin leer? → número */
export function useUnreadHelp(role) {
  const [n, setN] = useState(0);
  const load = useCallback(() => { deliveryApi(`/app/support/unread?role=${role}`).then(d => setN(d.unread)).catch(() => { /* al próximo cambio */ }); }, [role]);
  useEffect(() => { load(); }, [load]);
  useDeliveryLive((what) => { if (what === 'support' || what === 'connect') load(); });
  return [n, load];
}
/** Fila "Ayuda" con el aviso de respuestas sin leer */
export function HelpRow({ role, onClick }) {
  const [n] = useUnreadHelp(role);
  return (
    <button onClick={onClick} style={{ ...plain, width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 14, background: C.card, border: `1px solid ${C.line}`, borderRadius: 16 }}>
      <span style={{ flex: 1 }}><b style={{ display: 'block', fontSize: 15.5 }}>{tr('Ayuda')}</b><span style={{ fontSize: 13.5, color: n ? BRAND : C.muted, fontWeight: n ? 700 : 400 }}>{n ? tr('Te hemos respondido') : tr('Escríbenos y te contestamos aquí')}</span></span>
      {n > 0 && <span style={{ minWidth: 20, height: 20, borderRadius: 10, background: '#b91c1c', color: 'white', fontSize: 12, fontWeight: 700, lineHeight: '20px', textAlign: 'center', padding: '0 5px' }}>{n}</span>}
      <span aria-hidden style={{ color: C.muted, fontSize: 20 }}>›</span>
    </button>
  );
}

export default function Support({ role = 'customer', restaurantId, order, ticketId, onClose }) {
  const [view, setView] = useState(ticketId ? Number(ticketId) : order ? 'new' : 'list');   // 'list' | 'new' | id
  const direct = view === (ticketId ? Number(ticketId) : order ? 'new' : null);              // se entró directo aquí: Atrás cierra
  const back = () => (view === 'list' || direct ? onClose() : setView('list'));
  useBackClose(true, back);
  return (
    <div style={{ position: 'fixed', inset: 0, zIndex: 30, background: C.bg, color: C.text, display: 'flex', flexDirection: 'column' }}>
      {view === 'list' ? <List role={role} onBack={back} open={setView} /> : view === 'new' ? <New role={role} restaurantId={restaurantId} order={order} onBack={back} onDone={setView} /> : <Thread key={view} id={view} onBack={back} />}
    </div>
  );
}

function List({ role, onBack, open }) {
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { deliveryApi(`/app/support?role=${role}`).then(d => { setList(d.tickets); setError(''); }).catch(e => setError(e.message)); }, [role]);
  useEffect(() => { load(); }, [load]);
  useDeliveryLive((what) => { if (what === 'support') load(); });
  return (
    <>
      <Header title={tr('Ayuda')} onBack={onBack} />
      {!list ? <Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center> : (
        <Body>
          <Btn onClick={() => open('new')}>{tr('Escribirnos')}</Btn>
          {list.length === 0 && <p style={{ textAlign: 'center', color: C.muted, padding: '28px 10px', lineHeight: 1.5 }}>{tr('Cuéntanos qué te pasa y te contestaremos aquí mismo.')}</p>}
          <div style={{ marginTop: 16 }}>
            {list.map(t => (
              <button key={t.id} onClick={() => open(t.id)} style={{ ...plain, width: '100%', display: 'flex', gap: 12, alignItems: 'center', padding: 14, marginBottom: 10, background: C.card, border: `1px solid ${t.unread ? BRAND : C.line}`, borderRadius: 16 }}>
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b style={{ display: 'block', fontSize: 15.5 }}>{t.order ? tr('Pedido {c}', { c: t.order.code }) : TOPICS[t.topic]}</b>
                  <span style={{ display: 'block', fontSize: 14, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.last?.sender === 'user' ? `${tr('Tú')}: ` : ''}{t.last?.body}</span>
                  <span style={{ fontSize: 13, color: C.muted }}>{when(t.updatedAt)}{t.status === 'closed' ? ` · ${tr('Cerrada')}` : ''}</span>
                </span>
                {t.unread && <b style={{ color: BRAND, fontSize: 13.5 }}>{tr('Nueva')}</b>}
              </button>
            ))}
          </div>
        </Body>
      )}
    </>
  );
}

function New({ role, restaurantId, order, onBack, onDone }) {
  const [topic, setTopic] = useState(order ? 'order' : '');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const send = async () => {
    setBusy(true); setError('');
    try { onDone((await deliveryApi('/app/support', { method: 'POST', body: { role, restaurantId: restaurantId ?? undefined, orderId: order?.id, topic, message } })).ticket.id); } catch (e) { setError(e.message); setBusy(false); }
  };
  return (
    <>
      <Header title={tr('Escribirnos')} subtitle={order ? tr('Pedido {c}', { c: order.code }) : null} onBack={onBack} />
      <Body>
        {!order && <><p style={{ fontWeight: 700, fontSize: 15, margin: '0 0 10px' }}>{tr('¿Sobre qué es?')}</p><div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 18 }}>{Object.entries(TOPICS).map(([k, n]) => <Chip key={k} on={topic === k} onClick={() => setTopic(k)}>{n}</Chip>)}</div></>}
        <Field label={tr('Qué ha pasado')}><textarea rows={6} maxLength={2000} value={message} onChange={e => setMessage(e.target.value)} style={{ ...inputStyle, resize: 'vertical' }} /></Field>
        <Err>{error}</Err>
        <Btn disabled={busy || !topic || !message.trim()} onClick={send}>{tr('Enviar')}</Btn>
      </Body>
    </>
  );
}

function Thread({ id, onBack }) {
  const [t, setT] = useState(null);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const end = useRef(null);
  const load = useCallback(() => { deliveryApi(`/app/support/${id}`).then(d => { setT(d.ticket); setError(''); }).catch(e => setError(e.message)); }, [id]);
  useEffect(() => { load(); }, [load]);
  useDeliveryLive((what) => { if (what === 'support' || what === 'connect') load(); });
  useEffect(() => { end.current?.scrollIntoView({ block: 'end' }); }, [t?.messages.length]);
  const send = async () => {
    setBusy(true); setError('');
    try { setT((await deliveryApi(`/app/support/${id}`, { method: 'POST', body: { message: text } })).ticket); setText(''); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  return (
    <>
      <Header title={t ? (t.order ? tr('Pedido {c}', { c: t.order.code }) : TOPICS[t.topic]) : tr('Ayuda')} subtitle={t?.status === 'closed' ? tr('Cerrada') : null} onBack={onBack} />
      {!t ? <Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center> : (
        <>
          <Body>
            {t.messages.map(m => {
              const me = m.sender === 'user';
              return (
                <div key={m.id} style={{ display: 'flex', justifyContent: me ? 'flex-end' : 'flex-start', marginBottom: 10 }}>
                  <div style={{ maxWidth: '82%', padding: '10px 14px', borderRadius: 18, background: me ? FILL : SOFT, color: me ? 'white' : C.text, fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>
                    {m.body}<span style={{ display: 'block', fontSize: 12, marginTop: 4, opacity: 0.8 }}>{me ? '' : 'OldFace · '}{when(m.at)}</span>
                  </div>
                </div>
              );
            })}
            {t.status === 'closed' && <p style={{ textAlign: 'center', color: C.muted, fontSize: 14 }}>{tr('Hemos cerrado esta conversación. Si escribes, se abre otra vez.')}</p>}
            <div ref={end} />
          </Body>
          <div style={{ background: C.card, borderTop: `1px solid ${C.line}`, padding: '10px 14px calc(var(--sab) + 10px)' }}>
            <div style={{ maxWidth: 692, margin: '0 auto' }}>
              <Err>{error}</Err>
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-end' }}>
                <textarea aria-label={tr('Tu mensaje')} placeholder={tr('Tu mensaje')} rows={Math.min(5, Math.max(1, text.split('\n').length))} maxLength={2000} value={text} onChange={e => setText(e.target.value)} style={{ ...inputStyle, flex: 1, minWidth: 0, resize: 'none' }} />
                <Btn style={{ width: 'auto' }} disabled={busy || !text.trim()} onClick={send}>{tr('Enviar')}</Btn>
              </div>
            </div>
          </div>
        </>
      )}
    </>
  );
}
