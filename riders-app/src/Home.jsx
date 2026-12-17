/**
 * Home — conectarse y, con un pedido, sus pasos: ir al restaurante, recogerlo, llevarlo y entregarlo con el código del cliente.
 */
import React, { useState } from 'react';
import { money } from '@oldface/utils/deliveryApi';
import { openNavigation } from '@oldface/utils/taxiApi';
import { tr, LANG, LOCALE } from '@oldface/i18n';
import TaxiMap from '@oldface/pages/taxi/TaxiMap.jsx';
import { Header, Body, Btn, Card, Chip, Err, Field, Note, Overlay, Spinner, Confirm, inputStyle, plain, C, BRAND, SOFT, FILL, VEHICLES, telHref } from '@oldface/pages/delivery/ui.jsx';
import { isNative } from './native';

const OK = 'riders-ubicacion';   // ya ha leído para qué se usa su ubicación
const readOk = () => { try { return localStorage.getItem(OK) === '1'; } catch { return false; } };
const clock = (ms) => new Date(ms).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });

export default function Home({ d, r, options, call, connect, pos, noPush, setTab }) {
  const [busy, setBusy] = useState(false);
  const [why, setWhy] = useState(false);
  const run = async (fn) => { setBusy(true); await fn(); setBusy(false); };
  const start = () => (readOk() ? run(connect) : setWhy(true));
  const map = (h, x) => <div style={{ position: 'relative', height: h, borderRadius: 16, overflow: 'hidden', background: SOFT, marginBottom: 14 }}><TaxiMap config={options.map} lang={LANG} driver={pos} driverIcon={VEHICLES[r.vehicle][0]} {...x} /></div>;
  const expired = r.documents.some(x => x.expired || x.status === 'rejected');
  return (
    <>
      <Header title={r.online ? tr('Conectado') : tr('Desconectado')} subtitle={r.name} right={<span aria-hidden style={{ width: 14, height: 14, borderRadius: '50%', background: r.online ? '#4ADE80' : 'rgba(255,255,255,.4)' }} />} />
      <Body>
        {options.maintenance && <Note>{tr('Estamos haciendo mejoras. Volvemos enseguida.')}</Note>}
        {r.status === 'suspended' && <Note tone="bad"><b>{tr('Tu cuenta está suspendida')}.</b> {r.statusNote}</Note>}
        {expired && <Note tone="bad">{tr('Tienes un documento caducado o rechazado.')} <button onClick={() => setTab('me')} style={{ ...plain, fontWeight: 800, textDecoration: 'underline' }}>{tr('Revisar documentos')}</button></Note>}
        {noPush && <Note>{tr('Activa las notificaciones de Riders OldFace en los ajustes del móvil: sin ellas no te enterarás de los pedidos con la pantalla apagada.')}</Note>}
        {d.wallet?.blocked && <Note tone="bad">{tr('Has llegado al máximo de efectivo que puedes tener. Hasta que pagues a OldFace solo recibirás pedidos ya pagados.')} <button onClick={() => setTab('money')} style={{ ...plain, fontWeight: 800, textDecoration: 'underline' }}>{tr('Pagar')}</button></Note>}
        {d.orders.map(o => <Job key={o.id} o={o} call={call} map={map} pos={pos} />)}
        {!d.orders.length && r.status === 'approved' && (
          <>
            {r.online ? (
              <>
                {pos && map('46vh', { center: pos, follow: true })}
                <Card style={{ display: 'flex', alignItems: 'center', gap: 14, border: `1px solid ${C.line}`, marginBottom: 14 }}><Spinner /><span style={{ fontSize: 15, lineHeight: 1.4 }}><b style={{ display: 'block', fontSize: 16 }}>{tr('Buscando pedidos cerca de ti')}</b><span style={{ color: C.muted }}>{tr('Puedes bloquear el móvil: te avisaremos.')}</span></span></Card>
                <Btn variant="ghost" disabled={busy} onClick={() => run(() => call('/online', 'PUT', { online: false }))}>{tr('Desconectarme')}</Btn>
              </>
            ) : (
              <div style={{ textAlign: 'center', padding: '7vh 8px 0' }}>
                <button onClick={start} disabled={busy} style={{ ...plain, width: 190, height: 190, borderRadius: '50%', background: FILL, color: 'white', textAlign: 'center', fontSize: 22, fontWeight: 800, boxShadow: '0 0 0 12px var(--dl-soft)', opacity: busy ? 0.6 : 1 }}><span aria-hidden style={{ display: 'block', fontSize: 44, marginBottom: 4 }}>{VEHICLES[r.vehicle][0]}</span>{busy ? tr('Conectando…') : tr('Conectarme')}</button>
                <p style={{ margin: '34px auto 0', maxWidth: 320, fontSize: 15, color: C.muted, lineHeight: 1.45 }}>{tr('Conéctate para recibir pedidos cerca de ti. Puedes parar cuando quieras.')}</p>
              </div>
            )}
          </>
        )}
      </Body>
      {why && (
        <Overlay title={tr('Tu ubicación')} onClose={() => setWhy(false)} footer={<Btn onClick={() => { try { localStorage.setItem(OK, '1'); } catch { /* sin almacenamiento */ } setWhy(false); run(connect); }}>{tr('Entendido, conectarme')}</Btn>}>
          <Body>
            <p style={{ fontSize: 52, textAlign: 'center', margin: '10px 0' }} aria-hidden>📍</p>
            <p style={{ fontSize: 16, lineHeight: 1.5, margin: '0 0 14px' }}>{tr('Riders OldFace recoge tu ubicación para ofrecerte pedidos cercanos y para que el cliente vea por dónde va el suyo, también con la app cerrada o la pantalla apagada, mientras estés conectado.')}</p>
            <p style={{ fontSize: 16, lineHeight: 1.5, margin: '0 0 14px' }}>{tr('Solo guardamos tu última posición y la borramos al desconectarte. El cliente la ve únicamente mientras llevas su pedido.')}</p>
            {isNative && <p style={{ fontSize: 15, lineHeight: 1.5, color: C.muted }}>{tr('Ahora el móvil te pedirá permiso: elige "Mientras se usa la app".')}</p>}
          </Body>
        </Overlay>
      )}
    </>
  );
}

const RELEASE = ['Se me ha averiado el vehículo', 'El restaurante tarda demasiado', 'Me ha surgido un imprevisto'], ISSUE = ['No abre nadie', 'La dirección está mal', 'He tenido un accidente', 'El cliente no quiere el pedido'];
function Job({ o, call, map, pos }) {
  const [busy, setBusy] = useState(false);
  const [code, setCode] = useState('');
  const [ask, setAsk] = useState('');          // release | issue | pickup
  const run = async (action, extra, msg) => { setBusy(true); const ok = await call(`/orders/${o.id}`, 'PUT', { action, ...extra }, msg); setBusy(false); return ok; };
  const going = o.status !== 'picked_up', to = going ? o.pickup : o.customer, name = going ? o.restaurant : o.customer.name;
  const link = { flex: 1, textAlign: 'center', padding: '12px 10px', borderRadius: 14, fontWeight: 700, fontSize: 15, color: BRAND, background: SOFT, textDecoration: 'none' };
  return (
    <article aria-label={tr('Pedido {c}', { c: o.code })} style={{ marginBottom: 22 }}>
      <div style={{ display: 'flex', gap: 6, marginBottom: 12 }} role="img" aria-label={going ? tr('Paso 1 de 2: recoger') : tr('Paso 2 de 2: entregar')}>{[true, !going].map((x, i) => <span key={i} style={{ flex: 1, height: 6, borderRadius: 3, background: x ? BRAND : C.line }} />)}</div>
      {to?.lat != null && map(220, { center: to, dropoff: to, fit: pos ? `${o.status}-${o.id}` : null })}
      <Card style={{ border: `1px solid ${C.line}` }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 14, color: C.muted }}><span>{going ? tr('Recoge el pedido') : tr('Entrega el pedido')}</span><b>{o.code}</b></div>
        <b style={{ display: 'block', fontSize: 20, margin: '4px 0 2px' }}>{name}</b>
        {to && <p style={{ margin: 0, fontSize: 15, lineHeight: 1.45 }}>{[to.address, to.note && going ? to.note : null, to.addressNote].filter(Boolean).join(' · ')}</p>}
        {going && <p style={{ margin: '4px 0 0', fontSize: 15, fontWeight: 700, color: o.status === 'ready' ? C.ok : C.muted }}>{o.status === 'ready' ? tr('Ya está listo') : tr('Listo sobre las {h}', { h: clock(o.readyAt) })}</p>}
        {!going && o.customer.note && <p style={{ margin: '6px 0 0', fontSize: 15 }}><b>{tr('Nota')}:</b> {o.customer.note}</p>}
        <div style={{ display: 'flex', gap: 10, margin: '12px 0' }}>
          {to?.lat != null && <button style={{ ...plain, ...link, background: FILL, color: 'white' }} onClick={() => openNavigation(to.lat, to.lng, name)}>{tr('Cómo llegar')}</button>}
          {to?.phone && <a href={telHref(to.phone)} style={link}>{tr('Llamar')}</a>}
        </div>
        {going ? (
          <div style={{ borderTop: `1px solid ${C.line}`, paddingTop: 10, fontSize: 15, lineHeight: 1.6 }}>
            {o.items.map((i, n) => <div key={n}><b>{i.qty}×</b> {i.name}{i.options.length > 0 && <span style={{ color: C.muted }}> ({i.options.join(', ')})</span>}</div>)}
            <p style={{ margin: '8px 0 0', fontSize: 14, color: C.muted }}>{o.own ? tr('Es un pedido de tu restaurante.') : tr('No pagas nada al recogerlo.')} {o.cash ? tr('Cobras {p} en efectivo al cliente', { p: money(o.cash, o.cashCurrency) }) : tr('Ya está pagado: no cobras nada al cliente.')}</p>
          </div>
        ) : (
          <div style={{ background: 'var(--dl-ok-bg)', color: 'var(--dl-ok-fg)', borderRadius: 14, padding: '12px 14px', fontSize: 15 }}>
            <b style={{ fontSize: 18 }}>{o.cash ? tr('Cobra {p} en efectivo', { p: money(o.cash, o.cashCurrency) }) : tr('Ya está pagado')}</b>
            {o.tip > 0 && !o.own && <span style={{ display: 'block' }}>{tr('Te ha dejado {p} de propina', { p: money(o.tip, o.currency) })}</span>}
            {o.cashFrom > 0 && <span style={{ display: 'block' }}>{tr('Paga con {a}: devuélvele {b}', { a: money(o.cashFrom, o.cashCurrency), b: money(o.change, o.cashCurrency) })}</span>}
          </div>
        )}
        {o.issue && <Err>{tr('Has avisado de un problema')}: {tr(o.issue)}. {tr('Soporte lo está mirando.')}</Err>}
        <div style={{ display: 'grid', gap: 10, marginTop: 14 }}>
          {going && !o.arrived && <Btn disabled={busy} onClick={() => run('arrived')}>{tr('He llegado al restaurante')}</Btn>}
          {going && o.arrived && <Btn disabled={busy} onClick={() => setAsk('pickup')}>{tr('Ya tengo el pedido')}</Btn>}
          {going && <button disabled={busy} onClick={() => setAsk('release')} style={{ ...plain, textAlign: 'center', color: C.danger, fontWeight: 700, fontSize: 15, padding: 8 }}>{tr('No puedo llevarlo')}</button>}
          {!going && !o.door && <Btn disabled={busy} onClick={() => run('door', null, tr('Hemos avisado al cliente'))}>{tr('Estoy en la puerta')}</Btn>}
          {!going && (
            <form onSubmit={e => { e.preventDefault(); if (code.length === 4 && !busy) run('deliver', { code }, tr('¡Entregado!')); }}>
              <Field label={tr('Código que te dice el cliente')}><input inputMode="numeric" autoComplete="off" maxLength={4} value={code} onChange={e => setCode(e.target.value.replace(/\D/g, ''))} style={{ ...inputStyle, textAlign: 'center', fontSize: 28, letterSpacing: 10, fontWeight: 800 }} /></Field>
              <Btn variant={o.door ? 'primary' : 'soft'} disabled={busy || code.length < 4} onClick={() => run('deliver', { code }, tr('¡Entregado!'))}>{tr('Entregar pedido')}</Btn>
              <button type="submit" hidden />
            </form>
          )}
          {!going && <button disabled={busy} onClick={() => setAsk('issue')} style={{ ...plain, textAlign: 'center', color: C.danger, fontWeight: 700, fontSize: 15, padding: 8 }}>{tr('Tengo un problema')}</button>}
        </div>
      </Card>
      {ask === 'pickup' && <Confirm safe text={tr('¿Has comprobado que el pedido {c} está completo?', { c: o.code })} yes={tr('Sí, ya lo tengo')} onClose={() => setAsk('')} onYes={() => run('pickup')} />}
      {['release', 'issue'].includes(ask) && <ReasonSheet title={ask === 'release' ? tr('No puedo llevarlo') : tr('Tengo un problema')} text={ask === 'release' ? tr('Buscaremos a otro rider. Cuéntanos qué ha pasado.') : tr('Se lo diremos a soporte para que te ayude. Quédate con el pedido mientras tanto.')}
        list={ask === 'release' ? RELEASE : ISSUE} yes={ask === 'release' ? tr('Dejar el pedido') : tr('Avisar a soporte')} onClose={() => setAsk('')} onDone={async (reason) => { await run(ask, { reason }, ask === 'issue' ? tr('Soporte ya lo sabe') : null); setAsk(''); }} />}
    </article>
  );
}
// Los motivos se mandan en español: los leen el restaurante y soporte
function ReasonSheet({ title, text, list, yes, onClose, onDone }) {
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <Overlay title={title} onClose={onClose} footer={<Btn variant="danger" disabled={busy || !reason.trim()} onClick={async () => { setBusy(true); await onDone(reason.trim()); }}>{yes}</Btn>}>
      <Body>
        <p style={{ fontSize: 15.5, margin: '0 0 14px', lineHeight: 1.45 }}>{text}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 16 }}>{list.map(x => <Chip key={x} on={reason === x} onClick={() => setReason(x)}>{tr(x)}</Chip>)}</div>
        <Field label={tr('Otro motivo')}><input style={inputStyle} value={list.includes(reason) ? '' : reason} maxLength={200} onChange={e => setReason(e.target.value)} /></Field>
      </Body>
    </Overlay>
  );
}
