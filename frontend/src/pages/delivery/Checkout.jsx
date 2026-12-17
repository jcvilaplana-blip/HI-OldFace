/**
 * Checkout — carrito y confirmación del pedido. El total siempre es el que calcula el servidor (/shop/quote).
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore } from '../../store/authStore';
import { useDeliveryStore } from '../../store/deliveryStore';
import { deliveryApi, money, parseMoney, centsToText } from '../../utils/deliveryApi';
import { tr } from '../../i18n';
import { Header, Body, Btn, Card, Center, Spinner, Overlay, Field, Err, Note, H, Chip, inputStyle, plain, C, BRAND, FILL } from './ui.jsx';
import { CardWindow } from './Wallet.jsx';
import { useShop, post, price, closedText, Stepper, AddressList, addressTitle, LABELS } from './shared.jsx';

const PROBLEMS = { gone: tr('Ya no está en la carta'), unavailable: tr('Agotado'), options: tr('Sus opciones han cambiado: quítalo y añádelo otra vez') };
/** Por qué no vale el código escrito */
const promoProblem = (p, c) => ({ unknown: tr('Ese código no existe o ha caducado'), gone: tr('Ese código ya se ha agotado'), used: tr('Ya has usado este código'), first: tr('Es solo para el primer pedido'), delivery: tr('Solo vale para pedidos a domicilio'), min: tr('Este código es para pedidos desde {p}', { p: price(p.minOrder || 0, c) }) }[p.why]);
const PAY = 'oldface-delivery-pay', TIPS = [0, 100, 200, 300];
const lastPay = () => { try { return localStorage.getItem(PAY) || 'cash'; } catch { return 'cash'; } };
const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`);

/** Un dato para pegar en la app del banco */
function Copy({ k, v }) {
  const [ok, setOk] = useState(false);
  const copy = async () => { try { await navigator.clipboard.writeText(v); setOk(true); setTimeout(() => setOk(false), 1500); } catch { /* sin permiso: se lee igual */ } };
  return <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '4px 0', fontSize: 15 }}><span style={{ color: C.muted, width: 110, flexShrink: 0 }}>{k}</span><b style={{ flex: 1, minWidth: 0, overflowWrap: 'anywhere' }}>{v}</b><button onClick={copy} aria-label={tr('Copiar {k}', { k })} style={{ ...plain, color: BRAND, fontWeight: 700, fontSize: 14, padding: 6 }}>{ok ? tr('Copiado') : tr('Copiar')}</button></div>;
}

export default function Checkout() {
  const navigate = useNavigate();
  const { address } = useShop();
  const user = useAuthStore(s => s.user);
  const cart = useDeliveryStore();
  const { restaurant, items, type } = cart;
  const [quote, setQuote] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tick, setTick] = useState(0);
  const [sheet, setSheet] = useState(false);
  const [f, setF] = useState({ name: user?.name || '', phone: user?.phone || '', note: '', cash: '', ref: '', tip: '' });
  const [code, setCode] = useState('');            // código de promoción que se está usando
  const [typing, setTyping] = useState(null);      // lo que se escribe en su campo (null: cerrado)
  const [tip, setTip] = useState(0);               // en la moneda de los precios · -1: otra cantidad (f.tip)
  const [pay, setPay] = useState(lastPay);
  const [card, setCard] = useState(null);          // ventana de la tarjeta abierta
  const [sending, setSending] = useState(false);
  const [notice, setNotice] = useState('');
  const key = useRef(newKey());      // la misma mientras no cambie nada: reintentar no duplica el pedido
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });

  const typed = parseMoney(f.tip || '0'), tipCents = type === 'delivery' ? (tip < 0 ? (typed <= 5000 ? typed : 0) : tip) : 0;
  const payload = restaurant && { restaurantId: restaurant.id, type, tip: tipCents || 0, promoCode: code || undefined, addressId: type === 'delivery' ? address?.id : undefined, items: items.map(i => ({ productId: i.productId, name: i.name, qty: i.qty, options: i.options.map(o => o.id), note: i.note })) };
  const sig = JSON.stringify(payload);
  useEffect(() => {
    if (!payload) return undefined;
    let alive = true;
    key.current = newKey();
    setLoading(true); setError('');
    const t = setTimeout(() => {
      post('/quote', payload).then(d => { if (alive) { setQuote(d.quote); setLoading(false); } }).catch(e => { if (alive) { setError(e.message); setLoading(false); } });
    }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [sig, tick]); // eslint-disable-line

  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/comida', { replace: true }));
  if (!restaurant || !items.length) return (
    <>
      <Header title={tr('Tu carrito')} onBack={back} />
      <Center><span aria-hidden style={{ fontSize: 56 }}>🛍️</span><p style={{ fontSize: 18, fontWeight: 800, margin: 0, color: C.text }}>{tr('Tu carrito está vacío')}</p><Btn style={{ width: 240 }} onClick={() => navigate('/comida', { replace: true })}>{tr('Ver restaurantes')}</Btn></Center>
    </>
  );
  const r = quote?.restaurant, c = r || { currency: 'EUR', rate: 1 }, b = quote?.blockers || [];
  // La última forma de pago que usó, si este restaurante la admite
  const method = quote?.payments.includes(pay) ? pay : 'cash', mobile = quote?.mobile;
  const cash = method === 'cash' && f.cash.trim() ? parseMoney(f.cash) : null;
  const blocker = b.includes('items') ? tr('Quita los platos que ya no están disponibles') : b.includes('address') ? tr('Elige una dirección de entrega') : b.includes('far') ? tr('No reparte en esa dirección')
    : b.includes('min') ? tr('Te faltan {p} para el pedido mínimo', { p: price(r.minOrder - quote.subtotal, r) }) : b.includes('pickup') ? tr('No se puede recoger en este local') : b.includes('closed') ? closedText(r) : '';

  const done = (order) => { navigate(`/comida/pedido/${order.id}`, { replace: true, state: { fresh: true } }); cart.clear(); };
  /** Con la tarjeta confirmada el servidor lo comprueba y crea el pedido */
  const paid = async () => done((await post(`/checkouts/${card.id}/confirm`, { key: key.current })).order);
  const leaveCard = () => { deliveryApi(`/shop/checkouts/${card.id}`, { method: 'DELETE' }).catch(() => { /* caduca solo */ }); key.current = newKey(); setCard(null); };
  const send = async () => {
    setNotice('');
    if (!f.name.trim()) return setNotice(tr('Escribe tu nombre'));
    if (!/^\+?[\d\s().-]{6,30}$/.test(f.phone.trim())) return setNotice(tr('El teléfono no es válido'));
    if (cash !== null && (Number.isNaN(cash) || cash < quote.totalLocal)) return setNotice(tr('Con esa cantidad no llega para pagar el pedido'));
    if (method === 'mobile' && f.ref.replace(/\D/g, '').length < 6) return setNotice(tr('Haz el Pago Móvil y escribe su referencia (al menos 6 números)'));
    setSending(true);
    try { localStorage.setItem(PAY, method); } catch { /* sin almacenamiento */ }
    try {
      const d = await post('/orders', { ...payload, key: key.current, name: f.name, phone: f.phone, note: f.note, payment: method, cashFrom: cash ?? undefined, payRef: method === 'mobile' ? f.ref : undefined, totalLocal: quote.totalLocal });
      if (d.order) done(d.order); else { setCard(d.checkout); setSending(false); }
    } catch (e) {
      setNotice(e.message); setSending(false);
      if (e.data?.blocker) setTick(tick + 1);      // algo ha cambiado: se enseña el precio nuevo
    }
    return undefined;
  };
  const row = (k, v, strong) => <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '5px 0', fontSize: strong ? 18 : 15, fontWeight: strong ? 800 : 400 }}><span>{k}</span><span>{v}</span></div>;
  return (
    <>
      <Header title={tr('Tu carrito')} subtitle={restaurant.name} onBack={back} />
      <Body>
        {error && !quote && <div style={{ textAlign: 'center', padding: 20 }}><p style={{ fontWeight: 600 }}>{error}</p><Btn style={{ width: 200 }} onClick={() => setTick(tick + 1)}>{tr('Reintentar')}</Btn><button style={{ ...plain, display: 'block', margin: '14px auto', color: C.danger, fontWeight: 700 }} onClick={cart.clear}>{tr('Vaciar carrito')}</button></div>}
        {!quote && !error && <div style={{ display: 'grid', placeItems: 'center', padding: 50 }}><Spinner /></div>}
        {quote && (
          <div style={{ opacity: loading ? 0.6 : 1 }}>
            <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}`, padding: '4px 14px' }}>
              {items.map((i, n) => {
                const l = quote.lines[n]?.productId === i.productId ? quote.lines[n] : null;
                return (
                  <div key={i.key} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 0', borderTop: n ? `1px solid ${C.line}` : 'none' }}>
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <p style={{ margin: 0, fontWeight: 700, fontSize: 15.5 }}>{i.name}</p>
                      {(i.options.length > 0 || i.note) && <p style={{ margin: '2px 0 0', fontSize: 13.5, color: C.muted }}>{[...i.options.map(o => o.name), i.note && `"${i.note}"`].filter(Boolean).join(', ')}</p>}
                      {l?.problem ? <p style={{ margin: '3px 0 0', fontSize: 13.5, color: C.danger, fontWeight: 700 }}>{PROBLEMS[l.problem]}</p> : <p style={{ margin: '3px 0 0', fontSize: 14.5 }}>{l ? price(l.total, c) : '…'}</p>}
                    </div>
                    {l?.problem ? <button style={{ ...plain, color: C.danger, fontWeight: 700, padding: 10 }} onClick={() => cart.setQty(i.key, 0)}>{tr('Quitar')}</button> : <Stepper qty={i.qty} min={0} onChange={v => cart.setQty(i.key, v)} />}
                  </div>
                );
              })}
            </Card>
            <button style={{ ...plain, color: BRAND, fontWeight: 700, padding: '12px 4px' }} onClick={() => navigate(`/comida/r/${restaurant.id}`)}>＋ {tr('Añadir más platos')}</button>

            <H style={{ marginTop: 12 }}>{tr('Entrega')}</H>
            {(r.pickup || type === 'pickup') && <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}><Chip on={type === 'delivery'} onClick={() => cart.setType('delivery')}>{tr('A domicilio')}</Chip><Chip on={type === 'pickup'} onClick={() => cart.setType('pickup')}>{tr('Recoger en el local')}</Chip></div>}
            <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}` }}>
              {type === 'delivery' ? (
                <button onClick={() => setSheet(true)} style={{ ...plain, display: 'flex', gap: 12, alignItems: 'center', width: '100%' }}>
                  <span aria-hidden style={{ fontSize: 24 }}>{address ? LABELS[address.label][0] : '📍'}</span>
                  <span style={{ flex: 1, minWidth: 0 }}><span style={{ display: 'block', fontWeight: 700 }}>{address ? addressTitle(address) : tr('Elige una dirección de entrega')}</span>{address && <span style={{ fontSize: 13.5, color: C.muted }}>{address.note || tr('Añade piso y puerta si hace falta')}</span>}</span>
                  <span style={{ color: BRAND, fontWeight: 700, fontSize: 14 }}>{tr('Cambiar')}</span>
                </button>
              ) : <p style={{ margin: 0, fontSize: 15 }}>{tr('Pasa a buscarlo a {n}', { n: restaurant.name })}</p>}
              <p style={{ margin: '10px 0 0', fontSize: 14, color: C.muted }}>{type === 'delivery' ? tr('Llega en unos {n} min', { n: quote.etaMin }) : tr('Listo en unos {n} min', { n: quote.etaMin })}</p>
            </Card>

            <H>{tr('Tus datos')}</H>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(200px, 1fr))', gap: '0 12px' }}>
              <Field label={tr('Nombre')}><input style={inputStyle} value={f.name} maxLength={80} autoComplete="name" onChange={set('name')} /></Field>
              <Field label={tr('Teléfono')}><input style={inputStyle} value={f.phone} maxLength={30} inputMode="tel" autoComplete="tel" onChange={set('phone')} /></Field>
            </div>
            <Field label={type === 'delivery' ? tr('Nota para la entrega (opcional)') : tr('Nota para el restaurante (opcional)')}><input style={inputStyle} value={f.note} maxLength={200} onChange={set('note')} /></Field>

            {type === 'delivery' && (
              <>
                <H>{tr('Propina para el repartidor')}</H>
                <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{TIPS.map(t => <Chip key={t} on={tip === t} onClick={() => setTip(t)}>{t ? price(t, c) : tr('Sin propina')}</Chip>)}<Chip on={tip < 0} onClick={() => setTip(-1)}>{tr('Otra')}</Chip></div>
                {tip < 0 && <div style={{ marginTop: 10 }}><Field label={tr('Cantidad ({c})', { c: c.priceCurrency })}><input style={inputStyle} value={f.tip} autoFocus inputMode="decimal" maxLength={6} onChange={set('tip')} /></Field>{!(typed <= 5000) && <Err>{tr('Escribe una cantidad de hasta {p}', { p: money(5000, c.priceCurrency) })}</Err>}</div>}
                <p style={{ margin: '8px 2px 0', fontSize: 13.5, color: C.muted }}>{tr('Es entera para quien te lo lleva.')}</p>
              </>
            )}

            <H>{tr('Pago')}</H>
            {quote.payments.length > 1 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>{quote.payments.map(m => <Chip key={m} on={method === m} onClick={() => setPay(m)}>{{ cash: tr('Efectivo'), card: tr('Tarjeta'), mobile: 'Pago Móvil' }[m]}</Chip>)}</div>}
            <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}` }}>
              {method === 'cash' && (
                <>
                  <p style={{ margin: '0 0 12px', fontWeight: 700, fontSize: 15.5 }}>💶 {type === 'delivery' ? tr('En efectivo, al recibirlo') : tr('En efectivo, al recogerlo')}</p>
                  <Field label={tr('¿Con cuánto vas a pagar? (opcional, para llevar cambio)')}><input style={inputStyle} value={f.cash} inputMode="decimal" maxLength={10} placeholder={money(quote.totalLocal, c.currency)} onChange={set('cash')} /></Field>
                </>
              )}
              {method === 'card' && <p style={{ margin: 0, fontSize: 15, lineHeight: 1.5 }}><b style={{ display: 'block' }}>💳 {tr('Con tarjeta')}</b><span style={{ color: C.muted }}>{tr('Solo se cobra cuando el restaurante acepta tu pedido.')}</span></p>}
              {method === 'mobile' && mobile && (
                <>
                  <p style={{ margin: '0 0 10px', fontSize: 15, lineHeight: 1.5 }}>{tr('Haz un Pago Móvil de {p} al restaurante y escribe aquí la referencia.', { p: money(quote.totalLocal, c.currency) })}</p>
                  {[[tr('Banco'), mobile.bank], [tr('Teléfono'), mobile.phone], [tr('Cédula o RIF'), mobile.doc], [tr('Titular'), mobile.holder], [tr('Importe'), centsToText(quote.totalLocal)]].map(([k, v]) => <Copy key={k} k={k} v={v} />)}
                  <div style={{ marginTop: 12 }}><Field label={tr('Referencia del Pago Móvil')}><input style={inputStyle} value={f.ref} inputMode="numeric" maxLength={20} onChange={set('ref')} /></Field></div>
                </>
              )}
            </Card>

            <H>{tr('Código de promoción')}</H>
            {code ? (
              <Card style={{ boxShadow: 'none', border: `1px solid ${quote.promoProblem ? C.danger : C.line}`, display: 'flex', gap: 12, alignItems: 'center' }}>
                <span style={{ flex: 1, minWidth: 0, fontSize: 15 }}><b style={{ letterSpacing: 1 }}>{code}</b><span style={{ display: 'block', fontSize: 14, color: quote.promoProblem ? C.danger : C.ok, fontWeight: 600 }}>{quote.promoProblem ? promoProblem(quote.promoProblem, c) : tr('Aplicado')}</span></span>
                <button style={{ ...plain, color: C.danger, fontWeight: 700, fontSize: 14.5, padding: 8 }} onClick={() => setCode('')}>{tr('Quitar')}</button>
              </Card>
            ) : typing === null ? <button style={{ ...plain, color: BRAND, fontWeight: 700, padding: '4px 2px' }} onClick={() => setTyping('')}>{tr('Tengo un código')}</button> : (
              <form style={{ display: 'flex', gap: 10 }} onSubmit={e => { e.preventDefault(); if (typing.trim()) { setCode(typing.replace(/\s+/g, '').toUpperCase()); setTyping(null); } }}>
                <input autoFocus aria-label={tr('Código de promoción')} value={typing} maxLength={24} autoCapitalize="characters" autoComplete="off" onChange={e => setTyping(e.target.value.toUpperCase())} style={{ ...inputStyle, flex: 1, minWidth: 0, letterSpacing: 1 }} />
                <button type="submit" disabled={!typing.trim()} style={{ ...plain, background: FILL, color: 'white', fontWeight: 700, borderRadius: 14, padding: '0 18px', opacity: typing.trim() ? 1 : 0.5 }}>{tr('Aplicar')}</button>
              </form>
            )}

            <H>{tr('Resumen')}</H>
            <Card style={{ boxShadow: 'none', border: `1px solid ${C.line}` }}>
              {row(tr('Platos'), price(quote.subtotal, c))}
              {type === 'delivery' && row(tr('Envío'), quote.fee ? price(quote.fee, c) : tr('Gratis'))}
              {quote.tip > 0 && row(tr('Propina'), price(quote.tip, c))}
              {quote.discount > 0 && row(<span style={{ color: C.ok, fontWeight: 700 }}>{quote.promo.code ? tr('Código {c}', { c: quote.promo.code }) : tr('Promoción')}</span>, <span style={{ color: C.ok, fontWeight: 700 }}>{price(-quote.discount, c)}</span>)}
              {row(tr('Total'), money(quote.totalLocal, c.currency), true)}
              {c.currency !== c.priceCurrency && <p style={{ margin: '4px 0 0', fontSize: 13.5, color: C.muted, textAlign: 'right' }}>{tr('Equivale a {p}', { p: money(quote.total, c.priceCurrency) })}</p>}
            </Card>
          </div>
        )}
      </Body>
      {quote && (
        <div style={{ background: C.card, borderTop: `1px solid ${C.line}`, padding: '10px 16px calc(var(--sab) + 10px)' }}>
          <div style={{ maxWidth: 688, margin: '0 auto' }}>
            {blocker ? <Note>{blocker}</Note> : quote.promoProblem && <Note>{tr('Quita el código para poder pedir')}</Note>}
            <Err>{notice || (error && quote ? error : '')}</Err>
            <Btn disabled={sending || loading || !!error || !!b.length || !!quote.promoProblem || (tip < 0 && !(typed <= 5000))} onClick={send}>{sending ? tr('Enviando pedido…') : tr('Pedir · {p}', { p: money(quote.totalLocal, c.currency) })}</Btn>
          </div>
        </div>
      )}
      {card && <CardWindow card={card} title={tr('Pagar el pedido')} note={tr('Solo se cobra cuando el restaurante acepta tu pedido.')} onPaid={paid} onCancel={leaveCard} />}
      {sheet && <Overlay title={tr('¿Dónde te lo llevamos?')} onClose={() => setSheet(false)}><Body><AddressList onPick={() => setSheet(false)} /></Body></Overlay>}
    </>
  );
}
