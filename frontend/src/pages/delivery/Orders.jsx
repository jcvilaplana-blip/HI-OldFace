/**
 * Pedidos del cliente: lista, seguimiento de uno, cancelar y repetir. Cuenta: direcciones y mis negocios.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { deliveryApi, money } from '../../utils/deliveryApi';
import { useDeliveryLive } from '../../utils/deliveryLive';
import { useDeliveryStore } from '../../store/deliveryStore';
import { tr, LOCALE } from '../../i18n';
import { Header, Body, Btn, Card, Center, Spinner, Err, H, Note, Photo, Confirm, plain, C, BRAND, SOFT, VEHICLES, telHref } from './ui.jsx';
import TaxiMap from '../taxi/TaxiMap.jsx';
import { useShop, post, price, AddressList, ShopTabs } from './shared.jsx';
import { MyBusinesses } from './Businesses.jsx';
import { RateCard } from './Reviews.jsx';
import Support, { HelpRow } from './Support.jsx';

const STATUS = {
  placed: [tr('Esperando al restaurante'), tr('Te avisaremos en cuanto lo acepte.')],
  preparing: [tr('En preparación'), tr('El restaurante ha aceptado tu pedido.')], ready: [tr('Listo'), ''], picked_up: [tr('En camino'), tr('Va hacia tu dirección.')],
  delivered: [tr('Entregado'), tr('¡Que aproveche!')], cancelled: [tr('Cancelado'), tr('Cancelaste este pedido.')], rejected: [tr('No se pudo hacer'), ''],
};
const when = (ms) => new Date(ms).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
/** Repetir: se llena el carrito con lo mismo; el servidor pone el precio de hoy y avisa de lo que ya no haya */
function useRepeat() {
  const navigate = useNavigate(), replace = useDeliveryStore(s => s.replace);
  return (o) => {
    replace({ id: o.restaurantId, name: o.restaurant }, o.items.map(i => ({ productId: i.productId, name: i.name, qty: i.qty, unit: i.unit, options: i.options, note: i.note })), o.type);
    navigate('/comida/carrito');
  };
}

export function OrdersPage() {
  const navigate = useNavigate(), repeat = useRepeat();
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); deliveryApi('/shop/orders').then(d => setList(d.orders)).catch(e => setError(e.message)); }, []);
  useEffect(load, [load]);
  useDeliveryLive((what) => { if (what !== 'restaurant') load(); });
  const row = (o) => (
    <Card key={o.id} style={{ marginBottom: 12, boxShadow: 'none', border: `1px solid ${o.active ? BRAND : C.line}` }}>
      <button onClick={() => navigate(`/comida/pedido/${o.id}`)} style={{ ...plain, display: 'flex', gap: 12, width: '100%', alignItems: 'center' }}>
        <Photo src={o.logo} size={52} />
        <span style={{ flex: 1, minWidth: 0 }}>
          <span style={{ display: 'block', fontWeight: 700, fontSize: 16 }}>{o.restaurant}</span>
          <span style={{ display: 'block', fontSize: 13.5, color: o.active ? BRAND : C.muted, fontWeight: o.active ? 700 : 400 }}>{STATUS[o.status][0]}{o.active ? '' : ` · ${when(o.createdAt)}`}</span>
          <span style={{ display: 'block', fontSize: 13.5, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{o.items.map(i => `${i.qty}× ${i.name}`).join(', ')}</span>
        </span>
        <b style={{ fontSize: 15 }}>{money(o.totalLocal, o.currency)}</b>
      </button>
      {!o.active && o.restaurantId && <div style={{ display: 'flex', gap: 10, marginTop: 12 }}>{o.canReview && <Btn style={{ padding: 10 }} onClick={() => navigate(`/comida/pedido/${o.id}`)}>{tr('Valorar')}</Btn>}<Btn variant="soft" style={{ padding: 10 }} onClick={() => repeat(o)}>{tr('Repetir pedido')}</Btn></div>}
    </Card>
  );
  const active = list?.filter(o => o.active) || [], past = list?.filter(o => !o.active) || [];
  return (
    <>
      <Header title={tr('Mis pedidos')} />
      {list?.length ? <Body>{active.length > 0 && <><H style={{ marginTop: 0 }}>{tr('En marcha')}</H>{active.map(row)}</>}{past.length > 0 && <><H style={active.length ? null : { marginTop: 0 }}>{tr('Anteriores')}</H>{past.map(row)}</>}</Body>
        : <Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></> : !list ? <Spinner />
          : <><span aria-hidden style={{ fontSize: 56 }}>🧾</span><p style={{ fontSize: 18, fontWeight: 800, margin: 0, color: C.text }}>{tr('Aún no has pedido nada')}</p><Btn style={{ width: 240 }} onClick={() => navigate('/comida')}>{tr('Ver restaurantes')}</Btn></>}</Center>}
      <ShopTabs />
    </>
  );
}

/** Quién trae el pedido: mapa en directo cuando ya viene, cómo llamarle y el código que hay que darle */
function RiderCard({ o }) {
  const { boot } = useShop(), r = o.rider, moving = r.lat != null && r.to?.lat != null;
  return (
    <>
      {o.deliveryCode && (
        <div style={{ background: SOFT, borderRadius: 16, padding: '14px 16px', marginBottom: 12, display: 'flex', alignItems: 'center', gap: 14 }}>
          <span style={{ flex: 1, fontSize: 14.5, lineHeight: 1.4 }}><b style={{ display: 'block', fontSize: 15.5 }}>{tr('Código de entrega')}</b>{tr('Díselo al repartidor solo cuando tengas el pedido en la mano.')}</span>
          <b style={{ fontSize: 30, letterSpacing: 4, color: BRAND }}>{o.deliveryCode}</b>
        </div>
      )}
      <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}`, marginBottom: 12, padding: 0, overflow: 'hidden' }}>
        {moving && <div style={{ position: 'relative', height: 230, background: SOFT }}><TaxiMap config={boot.map} lang={LOCALE.slice(0, 2)} center={r} driver={r} driverIcon={VEHICLES[r.vehicle]?.[0]} dropoff={r.to} fit="rider" padding={{ top: 30, bottom: 30 }} follow /></div>}
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}>
          <span aria-hidden style={{ width: 44, height: 44, borderRadius: '50%', background: SOFT, display: 'grid', placeItems: 'center', fontSize: 22, flexShrink: 0 }}>{VEHICLES[r.vehicle]?.[0]}</span>
          <span style={{ flex: 1, minWidth: 0, fontSize: 14 }}><b style={{ display: 'block', fontSize: 16 }}>{r.name}</b><span style={{ color: C.muted }}>{r.door ? tr('Está en tu puerta') : [VEHICLES[r.vehicle]?.[1], r.plate].filter(Boolean).join(' · ')}</span></span>
          <a href={telHref(r.phone)} style={{ color: BRAND, fontWeight: 700, fontSize: 15, textDecoration: 'none', padding: 10 }}>{tr('Llamar')}</a>
        </div>
      </Card>
    </>
  );
}

/** Cómo se paga y en qué punto está, en una frase */
function payText(o) {
  const ended = ['cancelled', 'rejected'].includes(o.status);
  if (o.payment === 'card') return { held: ended ? tr('No se te cobra nada.') : tr('Con tarjeta: se cobrará cuando el restaurante acepte.'), paid: ended ? tr('Te estamos devolviendo el dinero a la tarjeta.') : tr('Pagado con tarjeta'), void: tr('No se te ha cobrado nada.'), refunded: tr('Te hemos devuelto el dinero. Llegará a tu tarjeta en unos días.') }[o.payStatus];
  if (o.payment === 'mobile') return { sent: tr('Pago Móvil con referencia {r}: el restaurante lo está comprobando.', { r: o.payRef }), paid: tr('Pagado con Pago Móvil'), refund_due: tr('El restaurante tiene que devolverte el Pago Móvil. Si tarda, llámale o escribe a soporte.'), refunded: tr('El restaurante te ha devuelto el Pago Móvil.') }[o.payStatus];
  return `${tr('En efectivo')}${o.cashFrom ? ` · ${tr('pagas con {p}', { p: money(o.cashFrom, o.currency) })}` : ''}`;
}

export function OrderPage() {
  const { id } = useParams(), navigate = useNavigate(), repeat = useRepeat(), { state } = useLocation();
  const [o, setO] = useState(null);
  const [error, setError] = useState('');
  const [ask, setAsk] = useState(false);
  const [help, setHelp] = useState(false);
  const load = useCallback(() => deliveryApi(`/shop/orders/${id}`).then(d => { setO(d.order); setError(''); }).catch(e => setError(e.message)), [id]);
  useEffect(() => { load(); }, [load]);
  useDeliveryLive((what, e) => {
    if (what === 'connect' || (what === 'order' && e.id === Number(id))) load();
    if (what === 'position' && e.id === Number(id)) setO(x => (x?.rider ? { ...x, rider: { ...x.rider, lat: e.lat, lng: e.lng, to: x.rider.to || { lat: null } } } : x));
  });
  // En marcha: cambia al momento (tiempo real); además se repasa cada 30 s y al volver a la app, por si falla la conexión
  useEffect(() => {
    if (o && !o.active) return undefined;
    const go = () => { if (!document.hidden) load(); };
    const t = setInterval(go, 30000);
    document.addEventListener('visibilitychange', go);
    return () => { clearInterval(t); document.removeEventListener('visibilitychange', go); };
  }, [load, o?.active]); // eslint-disable-line
  const back = () => (state?.fresh || !(window.history.state?.idx > 0) ? navigate('/comida/pedidos', { replace: true }) : navigate(-1));
  if (!o) return <><Header title={tr('Pedido')} onBack={back} /><Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center></>;

  const ended = ['cancelled', 'rejected'].includes(o.status);
  const steps = o.type === 'pickup' ? ['placed', 'preparing', 'ready', 'delivered'] : ['placed', 'preparing', 'picked_up', 'delivered'];
  // La hora que dio el restaurante; si ya ha pasado, no se enseña una hora vieja
  const soon = o.active && o.etaAt && o.etaAt > Date.now() && (o.type === 'delivery' || o.status === 'preparing') ? new Date(o.etaAt).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' }) : null;
  const at = steps.indexOf(o.status === 'ready' && o.type === 'delivery' ? 'preparing' : o.status);
  const hint = o.status === 'rejected' ? (o.cancelReason ? tr(o.cancelReason) : '') : o.status === 'ready' ? (o.type === 'pickup' ? tr('Ya puedes ir a buscarlo.') : o.rider ? tr('{n} lo va a recoger.', { n: o.rider.name }) : tr('Esperando al repartidor.')) : o.status === 'picked_up' && o.rider?.door ? tr('Está en tu puerta') : STATUS[o.status][1];
  const row = (k, v, strong) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', fontSize: strong ? 17 : 15, fontWeight: strong ? 800 : 400 }}><span>{k}</span><span>{v}</span></div>;
  return (
    <>
      <Header title={o.restaurant} subtitle={tr('Pedido {c}', { c: o.code })} onBack={back} />
      <Body>
        <p style={{ fontSize: 24, fontWeight: 800, margin: '4px 2px 2px' }} aria-live="polite">{STATUS[o.status][0]}</p>
        {soon && !o.rider?.door && <p style={{ fontSize: 17, fontWeight: 700, margin: '2px 2px 4px', color: BRAND }}>{o.type === 'delivery' ? tr('Llega sobre las {h}', { h: soon }) : tr('Estará listo sobre las {h}', { h: soon })}</p>}
        <p style={{ fontSize: 15, color: C.muted, margin: '0 2px 16px' }}>{hint}{o.active && o.status === 'placed' ? ` ${o.type === 'pickup' ? tr('Listo en unos {n} min', { n: o.etaMin }) : tr('Llega en unos {n} min', { n: o.etaMin })}.` : ''}</p>
        {!ended && <div role="img" aria-label={STATUS[o.status][0]} style={{ display: 'flex', gap: 6, marginBottom: 20 }}>{steps.map((s, i) => <span key={s} style={{ flex: 1, height: 6, borderRadius: 3, background: i <= at ? BRAND : C.line }} />)}</div>}
        {o.status === 'placed' && <Note tone="info">{tr('Puedes cancelarlo gratis mientras el restaurante no lo acepte.')}</Note>}
        <Err>{error}</Err>
        {o.rider && <RiderCard o={o} />}
        <RateCard o={o} onDone={setO} />

        <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}` }}>
          {o.items.map((i, n) => (
            <div key={n} style={{ display: 'flex', gap: 10, padding: '7px 0', fontSize: 15 }}>
              <b>{i.qty}×</b>
              <span style={{ flex: 1 }}>{i.name}{(i.options.length > 0 || i.note) && <span style={{ display: 'block', fontSize: 13.5, color: C.muted }}>{[...i.options.map(x => x.name), i.note && `"${i.note}"`].filter(Boolean).join(', ')}</span>}</span>
              <span>{price(i.total, o)}</span>
            </div>
          ))}
          <div style={{ borderTop: `1px solid ${C.line}`, marginTop: 8, paddingTop: 8 }}>
            {row(tr('Platos'), price(o.subtotal, o))}
            {o.type === 'delivery' && row(tr('Envío'), o.fee ? price(o.fee, o) : tr('Gratis'))}
            {o.tip > 0 && row(tr('Propina'), price(o.tip, o))}
            {o.discount > 0 && row(o.promoCode ? tr('Código {c}', { c: o.promoCode }) : tr('Promoción'), price(-o.discount, o))}
            {row(tr('Total'), money(o.totalLocal, o.currency), true)}
            {o.refunded > 0 && o.payStatus !== 'refunded' && row(tr('Devuelto'), money(-o.refunded, o.currency))}
            <p style={{ margin: '2px 0 0', fontSize: 13.5, color: C.muted }}>{payText(o)}</p>
          </div>
        </Card>
        <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}`, marginTop: 12, fontSize: 15, lineHeight: 1.5 }}>
          <b>{o.type === 'delivery' ? tr('Entregar en') : tr('Recoger en')}</b><br />
          {o.type === 'delivery' ? [o.address, o.addressNote].filter(Boolean).join(' · ') : o.restaurantAddress}
          {o.note && <><br /><span style={{ color: C.muted }}>"{o.note}"</span></>}
          <br /><span style={{ color: C.muted, fontSize: 13.5 }}>{when(o.createdAt)}</span>
        </Card>
        <div style={{ display: 'grid', gap: 10, marginTop: 16 }}>
          {(o.active || o.payStatus === 'refund_due') && o.restaurantPhone && <a href={`tel:${o.restaurantPhone.replace(/[^\d+]/g, '')}`} style={{ textAlign: 'center', padding: '13px 16px', borderRadius: 14, fontWeight: 700, color: BRAND, border: `1.5px solid ${BRAND}`, background: C.card, textDecoration: 'none' }}>{tr('Llamar al restaurante')}</a>}
          {o.status === 'placed' && <Btn variant="danger" onClick={() => setAsk(true)}>{tr('Cancelar pedido')}</Btn>}
          {!o.active && o.restaurantId && <Btn onClick={() => repeat(o)}>{tr('Repetir pedido')}</Btn>}
          <Btn variant="soft" onClick={() => setHelp(true)}>{tr('Ayuda con este pedido')}</Btn>
        </div>
      </Body>
      {help && <Support order={{ id: o.id, code: o.code }} onClose={() => setHelp(false)} />}
      {ask && <Confirm text={tr('¿Cancelar este pedido?')} yes={tr('Sí, cancelar')} onClose={() => setAsk(false)} onYes={async () => { try { setO((await post(`/orders/${o.id}/cancel`)).order); } catch (e) { await load(); setError(e.message); } }} />}
    </>
  );
}

export function AccountPage() {
  const navigate = useNavigate();
  return (
    <>
      <Header title={tr('Cuenta')} />
      <Body>
        <H style={{ marginTop: 0 }}>{tr('Mis direcciones')}</H>
        <AddressList manage />
        <MyBusinesses />
        <div style={{ marginTop: 22 }}><HelpRow role="customer" onClick={() => navigate('/comida/ayuda')} /></div>
      </Body>
      <ShopTabs />
    </>
  );
}
