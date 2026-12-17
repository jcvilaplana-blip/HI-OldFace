/**
 * OrdersTab — pedidos del restaurante: aceptar, preparar, repartir y entregar. En el móvil, una lista por estados;
 * en tablet y PC, columnas. useBoard los trae en vivo y hace sonar la alarma mientras haya alguno sin responder.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { deliveryApi, money } from '../../utils/deliveryApi';
import { useDeliveryLive } from '../../utils/deliveryLive';
import { tr, LOCALE } from '../../i18n';
import { Body, Btn, Card, Field, Err, Note, Toggle, Chip, Overlay, Spinner, inputStyle, plain, C, BRAND, SOFT, VEHICLES, telHref } from './ui.jsx';
import TeamSheet from './TeamSheet.jsx';
import { distance } from './shared.jsx';

const MIN = 60000;
const clock = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });
const MUTE = 'oldface-delivery-mute';
const readMute = () => { try { return localStorage.getItem(MUTE) === '1'; } catch { return false; } };

/** Pedidos en marcha de un negocio: en vivo, con repaso cada 30 s por si se pierde la conexión */
export function useBoard(id, enabled) {
  const [board, setBoard] = useState(null);
  const [error, setError] = useState('');
  const [muted, setMutedState] = useState(readMute);
  const setMuted = (v) => { setMutedState(v); try { localStorage.setItem(MUTE, v ? '1' : '0'); } catch { /* sin almacenamiento */ } };
  const turn = useRef(0);
  const load = useCallback(async () => {
    if (!enabled) return;
    const mine = ++turn.current;
    try {
      const d = await deliveryApi(`/business/${id}/orders?from=${new Date().setHours(0, 0, 0, 0)}`);
      if (mine === turn.current) { setBoard(d); setError(''); }
    } catch (e) { if (mine === turn.current) setError(e.message); }
  }, [id, enabled]);
  useEffect(() => {
    load();
    const go = () => { if (!document.hidden) load(); };
    const t = setInterval(load, 30000);   // también en segundo plano: en el ordenador del local la pestaña puede estar tapada
    document.addEventListener('visibilitychange', go);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', go); };
  }, [load]);
  useDeliveryLive((what, e) => { if (what === 'connect' || (what === 'order' && e.restaurantId === Number(id))) load(); });

  const waiting = board?.orders.filter(o => o.status === 'placed').length || 0, ring = waiting > 0 && !muted;
  useEffect(() => {
    if (!ring) return undefined;
    const audio = new Audio('/sounds/urgent.wav');
    const play = () => { audio.currentTime = 0; audio.play().catch(() => { /* el navegador no deja sonar hasta que se toca la página */ }); };
    play();
    const t = setInterval(play, 5000);
    return () => { clearInterval(t); audio.pause(); };
  }, [ring]);
  return { board, error, load, waiting, muted, setMuted };
}

const GROUPS = [['placed', tr('Nuevos')], ['preparing', tr('En la cocina')], ['ready', tr('Listos')], ['picked_up', tr('En reparto')]];
// Se mandan en español: el cliente los ve en su idioma
const REASONS = ['Falta algún producto', 'Hay demasiado trabajo ahora mismo', 'Cerramos en breve', 'No podemos llegar a esa dirección'];

export default function OrdersTab({ r, call, currency, live, wide, say }) {
  const { board, error, load, waiting, muted, setMuted } = live;
  const [history, setHistory] = useState(false);
  const [reject, setReject] = useState(null);
  const [assign, setAssign] = useState(null);
  const [busy, setBusy] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => { const t = setInterval(() => tick(n => n + 1), 15000); return () => clearInterval(t); }, []);   // cuentas atrás
  const act = async (o, action, extra) => {
    setBusy(o.id);
    try { await deliveryApi(`/business/${r.id}/orders/${o.id}`, { method: 'PUT', body: { action, ...extra } }); } catch (e) { say(e.message, true); }
    await load();
    setBusy(0);
  };
  if (!board) return <div style={{ flex: 1, display: 'grid', placeItems: 'center' }}>{error ? <div style={{ textAlign: 'center' }}><Err>{error}</Err><Btn onClick={load}>{tr('Reintentar')}</Btn></div> : <Spinner />}</div>;
  const groups = GROUPS.map(([k, t]) => [k, t, board.orders.filter(o => o.status === k)]);
  const ticket = (o) => <Ticket key={o.id} o={o} r={r} currency={currency} busy={busy === o.id} limit={board.acceptMinutes} act={act} onReject={() => setReject(o)} onAssign={() => setAssign(o)} />;
  return (
    <Body max={wide ? 1500 : 720}>
      <Err>{error}</Err>
      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
        {r.status === 'approved' && (
          <Card style={{ flex: '1 1 260px', boxShadow: 'none', border: `1px solid ${C.line}`, padding: '8px 14px' }}>
            <Toggle on={r.accepting} onChange={v => call('', 'PUT', { accepting: v })} label={r.accepting ? tr('Aceptando pedidos') : tr('En pausa')}
              help={!r.accepting ? tr('No recibirás pedidos hasta que lo actives') : r.openNow ? tr('Dentro de tu horario') : tr('Ahora estás fuera de tu horario')} />
          </Card>
        )}
        <Card style={{ flex: '1 1 260px', boxShadow: 'none', border: `1px solid ${C.line}`, display: 'flex', alignItems: 'center', gap: 12, padding: '10px 14px' }}>
          <span style={{ flex: 1, fontSize: 14, color: C.muted, lineHeight: 1.4 }}>
            <b style={{ display: 'block', fontSize: 16, color: C.text }}>{tr('Hoy')}: {money(board.today.sales, currency)}</b>
            {board.today.orders === 1 ? tr('1 entregado') : tr('{n} entregados', { n: board.today.orders })} · {tr('para ti {p}', { p: money(board.today.net, currency) })}
          </span>
          <button onClick={() => setHistory(true)} style={{ ...plain, color: BRAND, fontWeight: 700, fontSize: 14.5, padding: 8 }}>{tr('Historial')}</button>
        </Card>
      </div>
      {board.refundsDue > 0 && <Note tone="bad">{tr('Tienes que devolver un Pago Móvil a un cliente.')} <button onClick={() => setHistory(true)} style={{ ...plain, fontWeight: 800, textDecoration: 'underline' }}>{tr('Ver')}</button></Note>}
      {waiting > 0 && <button onClick={() => setMuted(!muted)} style={{ ...plain, color: BRAND, fontWeight: 700, fontSize: 14, padding: '2px 2px 12px' }}>{muted ? tr('🔕 Alarma apagada. Activar') : tr('🔔 Silenciar la alarma')}</button>}
      {!board.orders.length ? (
        <div style={{ textAlign: 'center', padding: '8vh 20px' }}>
          <span aria-hidden style={{ fontSize: 54 }}>🍳</span>
          <p style={{ fontSize: 18, fontWeight: 800, margin: '10px 0 6px' }}>{tr('No hay pedidos en marcha')}</p>
          <p style={{ color: C.muted, fontSize: 14.5, margin: 0, lineHeight: 1.45 }}>{tr('Deja esta pantalla abierta: cuando entre uno sonará una alarma.')}</p>
        </div>
      ) : wide ? (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 14, alignItems: 'start' }}>
          {groups.map(([k, t, list]) => <section key={k}><Title n={list.length}>{t}</Title>{list.map(ticket)}</section>)}
        </div>
      ) : groups.filter(g => g[2].length).map(([k, t, list]) => <section key={k} style={{ marginBottom: 20 }}><Title n={list.length}>{t}</Title>{list.map(ticket)}</section>)}
      {history && <History id={r.id} currency={currency} onClose={() => setHistory(false)} />}
      {assign && <TeamSheet id={r.id} order={assign} onClose={() => { setAssign(null); load(); }} onPick={async (riderId) => { setAssign(null); await act(assign, 'assign', { riderId }); }} />}
      {reject && <RejectSheet o={reject} onClose={() => setReject(null)} onDone={async (reason) => { await act(reject, 'reject', { reason }); setReject(null); }} />}
    </Body>
  );
}
const Title = ({ children, n }) => <h2 style={{ fontSize: 16, fontWeight: 800, margin: '0 2px 10px' }}>{children} <span style={{ color: C.muted, fontWeight: 600 }}>{n}</span></h2>;
const typeText = (o) => (o.type === 'pickup' ? tr('Recoge en el local') : o.courier === 'own' ? tr('Lo repartes tú') : o.courier === 'oldface' ? tr('Rider de OldFace') : tr('A domicilio'));

function Items({ o }) {
  return o.items.map((i, n) => (
    <div key={n} style={{ display: 'flex', gap: 10, padding: '6px 0', fontSize: 15.5 }}>
      <b>{i.qty}×</b>
      <span style={{ flex: 1, minWidth: 0 }}>{i.name}
        {i.options.length > 0 && <span style={{ display: 'block', fontSize: 14, color: C.muted }}>{i.options.map(x => x.name).join(', ')}</span>}
        {i.note && <b style={{ display: 'block', fontSize: 14, color: C.warn }}>{i.note}</b>}
      </span>
    </div>
  ));
}

function Ticket({ o, r, currency, busy, limit, act, onReject, onAssign }) {
  const [minutes, setMinutes] = useState(Math.max(5, Math.min(180, r.prepMin)));
  const [courier, setCourier] = useState('oldface');
  const t = Date.now(), left = Math.ceil((o.createdAt + limit * MIN - t) / MIN), late = o.status === 'preparing' && o.readyAt < t;
  const when = { placed: left > 1 ? tr('Quedan {n} min para responder', { n: left }) : tr('Queda menos de 1 min para responder'), preparing: late ? tr('Tenía que estar a las {h}', { h: clock(o.readyAt) }) : tr('Para las {h}', { h: clock(o.readyAt) }),
    ready: tr('Listo desde las {h}', { h: clock(o.readyAt) }), picked_up: tr('Llega sobre las {h}', { h: clock(o.etaAt) }) }[o.status];
  const step = { ...plain, width: 40, height: 40, borderRadius: '50%', background: SOFT, color: BRAND, fontSize: 21, fontWeight: 700, textAlign: 'center', flexShrink: 0 };
  const link = { color: BRAND, fontWeight: 700, textDecoration: 'none' };
  const change = o.cashFrom ? o.cashFrom - o.totalLocal : 0;
  const mineToDeliver = o.type === 'delivery' && o.courier !== 'oldface';
  return (
    <article aria-label={tr('Pedido {c}', { c: o.code })} style={{ background: C.card, border: `1.5px solid ${o.status === 'placed' || late ? BRAND : C.line}`, borderRadius: 18, padding: 14, marginBottom: 12 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, alignItems: 'baseline' }}>
        <b style={{ fontSize: 17 }}>{o.code}</b><span style={{ fontSize: 14, color: C.muted }}>{typeText(o)}</span>
      </div>
      <p style={{ fontSize: 14, fontWeight: 700, margin: '2px 0 8px', color: late || (o.status === 'placed' && left <= 3) ? C.danger : C.muted }}>{when}</p>
      <div style={{ borderTop: `1px solid ${C.line}`, borderBottom: `1px solid ${C.line}`, padding: '4px 0' }}><Items o={o} /></div>
      {o.note && <p style={{ fontSize: 14.5, margin: '8px 0 0' }}><b>{tr('Nota')}:</b> {o.note}</p>}
      <p style={{ fontSize: 14.5, margin: '8px 0 0', lineHeight: 1.5 }}>
        {o.payment === 'card' ? <b style={{ color: C.ok }}>{o.status === 'placed' ? tr('Con tarjeta: se cobra al aceptar') : tr('Pagado con tarjeta')}</b>
          : o.payment === 'mobile' ? <b style={{ color: o.status === 'placed' ? C.warn : C.ok }}>{o.status === 'placed' ? tr('Pago Móvil de {p} · referencia {r}', { p: money(o.totalLocal, o.currency), r: o.payRef }) : tr('Pagado con Pago Móvil')}</b>
            : <>{o.type === 'pickup' || o.courier === 'own' ? tr('Cobrar {p} en efectivo', { p: money(o.totalLocal, o.currency) }) : tr('El cliente paga {p} en efectivo', { p: money(o.totalLocal, o.currency) })}{change > 0 ? ` · ${tr('cambio de {p}', { p: money(change, o.currency) })}` : ''}</>}
        {o.payment === 'mobile' && o.status === 'placed' && <span style={{ display: 'block', fontSize: 14 }}>{tr('Comprueba en tu banco que ha llegado antes de aceptar.')}</span>}
        <span style={{ display: 'block', color: C.muted, fontSize: 13.5 }}>{tr('Para ti {p}', { p: money(o.net, currency) })}{o.tip > 0 && o.courier === 'own' ? ` · ${tr('con {p} de propina para quien lo lleva', { p: money(o.tip, currency) })}` : ''}</span>
      </p>
      <p style={{ fontSize: 14.5, margin: '8px 0 0', lineHeight: 1.5 }}>
        <b>{o.customer || tr('Cliente')}</b>{o.phone && <> · <a href={`tel:${o.phone.replace(/[^\d+]/g, '')}`} style={link}>{tr('Llamar')}</a></>}
        {mineToDeliver && o.address && (
          <span style={{ display: 'block' }}>{[o.address, o.addressNote].filter(Boolean).join(' · ')}{o.km ? ` · ${distance(Math.round(o.km * 10) / 10)}` : ''}{' '}
            <a target="_blank" rel="noopener noreferrer" style={link} href={`https://www.openstreetmap.org/?mlat=${o.lat}&mlon=${o.lng}#map=17/${o.lat}/${o.lng}`}>{tr('Ver mapa')}</a></span>
        )}
      </p>
      {o.rider && (
        <p style={{ fontSize: 14.5, margin: '10px 0 0', padding: '10px 12px', borderRadius: 12, background: SOFT, lineHeight: 1.45 }}>
          <span aria-hidden>{VEHICLES[o.rider.vehicle]?.[0]}</span> <b>{o.rider.name}</b> · <a href={telHref(o.rider.phone)} style={link}>{tr('Llamar')}</a>
          <span style={{ display: 'block', color: C.muted, fontSize: 13.5 }}>{o.status === 'picked_up' ? tr('Va de camino al cliente') : o.rider.arrived ? tr('Ya está en tu local') : o.rider.km != null ? tr('Viene a recogerlo · a {d}', { d: distance(o.rider.km) }) : tr('Viene a recogerlo')}</span>
          {o.issue && <b style={{ display: 'block', color: C.danger }}>{tr('Problema')}: {o.issue}</b>}
        </p>
      )}
      <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
        {o.status === 'placed' && (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <span style={{ flex: 1, fontSize: 14.5 }}>{tr('Tiempo de cocina')}</span>
              <button style={step} aria-label={tr('5 minutos menos')} disabled={minutes <= 5} onClick={() => setMinutes(Math.max(5, minutes - 5))}>−</button>
              <b style={{ minWidth: 58, textAlign: 'center' }} aria-live="polite">{minutes} min</b>
              <button style={step} aria-label={tr('5 minutos más')} disabled={minutes >= 180} onClick={() => setMinutes(Math.min(180, minutes + 5))}>+</button>
            </div>
            {o.type === 'delivery' && r.deliveryMode === 'both' && (
              <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
                <Chip on={courier === 'oldface'} onClick={() => setCourier('oldface')}>{tr('Rider de OldFace')}</Chip><Chip on={courier === 'own'} onClick={() => setCourier('own')}>{tr('Lo reparto yo')}</Chip>
              </div>
            )}
            <Btn disabled={busy} onClick={() => act(o, 'accept', { minutes, courier })}>{o.payment === 'mobile' ? tr('El pago ha llegado: aceptar') : tr('Aceptar pedido')}</Btn>
          </>
        )}
        {o.status === 'preparing' && (
          <>
            <Btn disabled={busy} onClick={() => act(o, 'ready')}>{tr('Ya está listo')}</Btn>
            <Btn variant="soft" disabled={busy} onClick={() => act(o, 'delay', { minutes: 10 })}>{tr('Necesito 10 min más')}</Btn>
          </>
        )}
        {o.status === 'ready' && (o.type === 'pickup' ? <Btn disabled={busy} onClick={() => act(o, 'delivered')}>{tr('Entregado al cliente')}</Btn>
          : o.courier === 'own' ? <Btn variant={o.rider ? 'soft' : 'primary'} disabled={busy} onClick={() => act(o, 'out')}>{tr('Sale a repartir')}</Btn>
            : o.rider ? null : <><span style={{ fontSize: 14, color: C.muted, lineHeight: 1.4 }}>{tr('Esperando a un rider de OldFace. Si tienes prisa, puedes llevarlo tú.')}</span><Btn variant="ghost" disabled={busy} onClick={() => act(o, 'out')}>{tr('Lo reparto yo')}</Btn></>)}
        {['preparing', 'ready'].includes(o.status) && mineToDeliver && <Btn variant="ghost" disabled={busy} onClick={onAssign}>{o.rider ? tr('Cambiar de repartidor') : tr('Asignar a un repartidor')}</Btn>}
        {o.status === 'picked_up' && o.courier === 'own' && <Btn disabled={busy} onClick={() => act(o, 'delivered')}>{tr('Entregado')}</Btn>}
        {o.status !== 'picked_up' && <button disabled={busy} onClick={onReject} style={{ ...plain, color: C.danger, fontWeight: 700, fontSize: 14.5, padding: 6, textAlign: 'center' }}>{o.status === 'placed' ? tr('Rechazar') : tr('Cancelar pedido')}</button>}
      </div>
    </article>
  );
}

function RejectSheet({ o, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Overlay title={o.status === 'placed' ? tr('Rechazar {c}', { c: o.code }) : tr('Cancelar {c}', { c: o.code })} onClose={onClose}
      footer={<Btn variant="danger" disabled={busy || !reason.trim()} onClick={async () => { setBusy(true); await onDone(reason.trim()); }}>{tr('Confirmar y avisar al cliente')}</Btn>}>
      <Body>
        <p style={{ fontSize: 15, margin: '0 0 12px', lineHeight: 1.45 }}>{tr('¿Por qué no puedes hacerlo? El cliente verá el motivo.')}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>{REASONS.map(x => <Chip key={x} on={reason === x} onClick={() => setReason(x)}>{tr(x)}</Chip>)}</div>
        <Field label={tr('Otro motivo')}><input style={inputStyle} value={REASONS.includes(reason) ? '' : reason} maxLength={200} onChange={e => setReason(e.target.value)} /></Field>
      </Body>
    </Overlay>
  );
}

const DONE = { delivered: [tr('Entregado'), C.ok], cancelled: [tr('Cancelado por el cliente'), C.muted], rejected: [tr('No realizado'), C.danger] };
function History({ id, currency, onClose }) {
  const [list, setList] = useState([]);
  const [more, setMore] = useState(null);   // null: cargando
  const [error, setError] = useState('');
  const [openId, setOpenId] = useState(0);
  const giveBack = async (o) => {
    setError('');
    try { const d = await deliveryApi(`/business/${id}/orders/${o.id}`, { method: 'PUT', body: { action: 'refunded' } }); setList(l => l.map(x => (x.id === o.id ? d.order : x))); } catch (e) { setError(e.message); }
  };
  const load = async (before) => {
    setMore(null); setError('');
    try {
      const d = await deliveryApi(`/business/${id}/orders/history?before=${before || ''}`);
      setList(l => (before ? [...l, ...d.orders] : d.orders)); setMore(d.orders.length === 30);
    } catch (e) { setError(e.message); setMore(true); }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line
  return (
    <Overlay title={tr('Historial')} onClose={onClose}>
      <Body>
        {list.map(o => (
          <div key={o.id} style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, marginBottom: 10 }}>
            <button onClick={() => setOpenId(openId === o.id ? 0 : o.id)} aria-expanded={openId === o.id} style={{ ...plain, width: '100%', display: 'flex', gap: 12, padding: 14, alignItems: 'center' }}>
              <span style={{ flex: 1, minWidth: 0 }}>
                <b style={{ display: 'block', fontSize: 15.5 }}>{o.code}{o.customer ? ` · ${o.customer}` : ''}</b>
                <span style={{ fontSize: 13.5, color: C.muted }}>{new Date(o.createdAt).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · <span style={{ color: DONE[o.status][1], fontWeight: 700 }}>{DONE[o.status][0]}</span>{o.payStatus === 'refund_due' && <b style={{ display: 'block', color: C.danger }}>{tr('Tienes que devolver el Pago Móvil')}</b>}</span>
              </span>
              <b style={{ fontSize: 15 }}>{money(o.total, currency)}</b>
            </button>
            {openId === o.id && (
              <div style={{ padding: '0 14px 14px', fontSize: 14.5, lineHeight: 1.5 }}>
                <Items o={o} />
                {o.cancelReason && <p style={{ margin: '6px 0 0' }}><b>{tr('Motivo')}:</b> {tr(o.cancelReason)}</p>}
                {o.status === 'delivered' && <p style={{ margin: '6px 0 0', color: C.muted }}>{tr('Platos')} {money(o.subtotal, currency)} · {tr('comisión')} {money(o.commissionAmount, currency)}{o.courier === 'own' && o.fee ? ` · ${tr('envío')} ${money(o.fee, currency)}` : ''}{o.discountBy === 'restaurant' && o.discount > 0 ? ` · ${tr('tu promoción')} ${money(-o.discount, currency)}` : ''}</p>}
                {o.status === 'delivered' && <b>{tr('Para ti {p}', { p: money(o.net, currency) })}</b>}
                {o.refunded > 0 && <p style={{ margin: '6px 0 0' }}>{tr('Devuelto al cliente: {p}', { p: money(o.refunded, currency) })}</p>}
                {o.payStatus === 'refund_due' && (
                  <div style={{ marginTop: 10 }}><p style={{ margin: '0 0 10px' }}>{tr('El cliente pagó {p} (referencia {r}). Devuélveselo y márcalo aquí.', { p: money(o.totalLocal, o.currency), r: o.payRef })}{o.phone ? <> <a href={telHref(o.phone)} style={{ color: BRAND, fontWeight: 700, textDecoration: 'none' }}>{tr('Llamar')}</a></> : null}</p><Btn onClick={() => giveBack(o)}>{tr('Ya lo he devuelto')}</Btn></div>
                )}
              </div>
            )}
          </div>
        ))}
        <Err>{error}</Err>
        {more === null ? <div style={{ display: 'grid', placeItems: 'center', padding: 20 }}><Spinner /></div> : more ? <Btn variant="soft" onClick={() => load(list[list.length - 1]?.id)}>{error ? tr('Reintentar') : tr('Ver más')}</Btn>
          : !list.length && <p style={{ textAlign: 'center', color: C.muted, padding: 30 }}>{tr('Aquí verás los pedidos terminados.')}</p>}
      </Body>
    </Overlay>
  );
}
