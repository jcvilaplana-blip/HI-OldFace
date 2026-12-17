/**
 * TeamSheet — repartidores propios del restaurante: código para que se unan desde la app Riders OldFace, lista y quitar.
 * Con `order`: elegir quién lleva ese pedido → onPick(riderId | null).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { deliveryApi } from '../../utils/deliveryApi';
import { useDeliveryLive } from '../../utils/deliveryLive';
import { tr } from '../../i18n';
import { Body, Btn, Card, Confirm, Err, H, Overlay, Spinner, plain, C, BRAND, SOFT, VEHICLES, telHref } from './ui.jsx';

export default function TeamSheet({ id, order, onClose, onPick }) {
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(null);      // { text, yes, path, method }
  const [copied, setCopied] = useState(false);
  const load = useCallback((path = '/riders', method = 'GET') => deliveryApi(`/business/${id}${path}`, { method }).then(x => { setD(x); setError(''); }).catch(e => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useDeliveryLive((what, e) => { if (what === 'restaurant' && e.id === Number(id)) load(); });   // alguien se ha unido
  const shown = d && `${d.code.slice(0, 4)}-${d.code.slice(4)}`;
  const share = async () => {
    const text = tr('Únete a mis repartidores: instala la app "Riders OldFace", regístrate y escribe este código en Perfil: {c}', { c: shown });
    try { if (navigator.share) return await navigator.share({ text }); } catch { return undefined; /* lo ha cerrado */ }
    try { await navigator.clipboard.writeText(text); setCopied(true); } catch { setError(tr('No se ha podido copiar')); }
    return undefined;
  };
  const list = d?.riders.filter(r => !order || r.approved);
  return (
    <Overlay title={order ? tr('¿Quién lleva {c}?', { c: order.code }) : tr('Mis repartidores')} onClose={onClose}>
      <Body>
        <Err>{error}</Err>
        {!d ? !error && <div style={{ display: 'grid', placeItems: 'center', padding: 30 }}><Spinner /></div> : (
          <>
            {list.map(r => {
              const info = !r.approved ? tr('OldFace todavía está revisando sus documentos') : r.busy === 1 ? tr('Lleva 1 pedido') : r.busy ? tr('Lleva {n} pedidos', { n: r.busy }) : r.online ? tr('Conectado') : tr('Desconectado');
              const body = (
                <>
                  <span aria-hidden style={{ width: 42, height: 42, borderRadius: '50%', background: SOFT, display: 'grid', placeItems: 'center', fontSize: 21, flexShrink: 0 }}>{VEHICLES[r.vehicle]?.[0]}</span>
                  <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 15.5 }}>{r.name}</b><span style={{ fontSize: 13.5, color: r.online ? C.ok : C.muted }}>{info}</span></span>
                </>
              );
              const row = { display: 'flex', alignItems: 'center', gap: 12, padding: 12, background: C.card, border: `1.5px solid ${order?.rider?.id === r.id ? BRAND : C.line}`, borderRadius: 16, marginBottom: 10 };
              if (order) return <button key={r.id} onClick={() => onPick(r.id)} style={{ ...plain, ...row, width: '100%', boxSizing: 'border-box' }}>{body}</button>;
              return (
                <div key={r.id} style={row}>{body}
                  <a href={telHref(r.phone)} style={{ color: BRAND, fontWeight: 700, fontSize: 14, padding: 8, textDecoration: 'none' }}>{tr('Llamar')}</a>
                  <button style={{ ...plain, color: C.danger, fontWeight: 700, fontSize: 14, padding: 8 }} onClick={() => setAsk({ text: tr('¿Quitar a {n} de tus repartidores?', { n: r.name }), yes: tr('Quitar'), path: `/riders/${r.id}`, method: 'DELETE' })}>{tr('Quitar')}</button>
                </div>
              );
            })}
            {order?.rider && <Btn variant="soft" onClick={() => onPick(null)}>{tr('Que no lo lleve nadie de momento')}</Btn>}
            {!list.length && <p style={{ textAlign: 'center', color: C.muted, fontSize: 15, padding: '18px 10px', margin: 0, lineHeight: 1.45 }}>{order ? tr('Todavía no tienes repartidores aprobados. También puedes llevarlo sin la app: pulsa "Sale a repartir".') : tr('Todavía no tienes repartidores en la app.')}</p>}
            <H>{tr('Añadir repartidores')}</H>
            <Card style={{ border: `1px solid ${C.line}` }}>
              <p style={{ margin: 0, fontSize: 14.5, lineHeight: 1.45, color: C.muted }}>{tr('Que instalen la app "Riders OldFace", se registren y escriban este código en su perfil.')}</p>
              <p style={{ margin: '12px 0', textAlign: 'center', fontSize: 28, fontWeight: 800, letterSpacing: 3, color: BRAND }}>{shown}</p>
              <Btn onClick={share}>{copied ? tr('Copiado') : tr('Compartir código')}</Btn>
              <button style={{ ...plain, display: 'block', margin: '8px auto 0', padding: 10, color: BRAND, fontWeight: 700, fontSize: 14 }} onClick={() => setAsk({ text: tr('El código de ahora dejará de valer. Quien ya está en tu equipo sigue en él.'), yes: tr('Cambiar código'), path: '/riders/code', method: 'POST' })}>{tr('Cambiar código')}</button>
            </Card>
          </>
        )}
      </Body>
      {ask && <Confirm text={ask.text} yes={ask.yes} onClose={() => setAsk(null)} onYes={() => load(ask.path, ask.method)} />}
    </Overlay>
  );
}
