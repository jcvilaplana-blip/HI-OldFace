/**
 * Wallet — dinero de un restaurante o de un rider: saldo, retiradas, ingresos, datos para cobrar y movimientos.
 * La usan el panel del restaurante (base /business/:id/wallet) y la app de riders (base /rider/wallet).
 * Saldo positivo: OldFace se lo debe. Negativo: lo debe él (por ejemplo, el efectivo que ha cobrado).
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { deliveryApi, money, parseMoney, centsToText } from '../../utils/deliveryApi';
import { useDeliveryLive } from '../../utils/deliveryLive';
import { useBackClose } from '../../utils/backHandler';
import { tr, LANG, LOCALE } from '../../i18n';
import CardPay from '../taxi/CardPay.jsx';
import { Body, Btn, Card, Chip, Err, Field, H, Note, Overlay, Spinner, inputStyle, plain, C, BRAND } from './ui.jsx';

const KIND = { sale: tr('venta'), commission: tr('comisión'), delivery: tr('entrega'), tip: tr('propina'), collected: tr('cobrado al cliente'), refund: tr('devolución al cliente'), plan: tr('Cuota del plan'),
  withdrawal: tr('Retirada'), withdrawal_back: tr('Retirada devuelta'), deposit: tr('Ingreso'), adjust: tr('Ajuste de OldFace') };
const STATE = { pending: [tr('En camino'), C.warn], paid: [tr('Hecho'), C.ok], rejected: [tr('No realizado'), C.danger] };
const day = (ms) => new Date(ms).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const signed = (n, cur) => `${n > 0 ? '+' : ''}${money(n, cur)}`;

/** Ventana de la tarjeta por encima de todo. onCancel también con Atrás */
export function CardWindow({ card, title, note, onPaid, onCancel }) {
  useBackClose(true, onCancel);
  return <div style={{ position: 'fixed', inset: 0, zIndex: 70 }}><CardPay card={card} lang={LANG} title={title} note={note} payLabel={tr('Pagar {p0}', { p0: money(card.amount, card.currency) })} onPaid={onPaid} onCancel={onCancel} /></div>;
}

/** Los apuntes de un mismo pedido van juntos en una línea */
function group(entries) {
  const out = [];
  for (const e of entries) {
    const last = out[out.length - 1];
    if (e.orderId && last?.orderId === e.orderId && e.kind !== 'refund' && last.kind !== 'refund') { last.amount += e.amount; last.parts.push(e); } else out.push({ ...e, parts: [e] });
  }
  return out;
}

export function useWallet(base) {
  const [w, setW] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(async () => { try { setW((await deliveryApi(base)).wallet); setError(''); } catch (e) { setError(e.message); } }, [base]);
  useEffect(() => { load(); }, [load]);
  useDeliveryLive((what) => { if (what === 'wallet' || what === 'connect') load(); });
  return { w, setW, error, load };
}

/** top: lo que va entre el saldo y los movimientos (planes del restaurante, ganancias del rider) */
export default function Wallet({ base, state, say, top, debtText }) {
  const { w, setW, error, load } = state;
  const [sheet, setSheet] = useState('');      // withdraw | deposit | account
  const [older, setOlder] = useState({ list: [], more: null });
  const newest = w?.entries[0]?.id;
  useEffect(() => setOlder({ list: [], more: null }), [newest]);
  if (!w) return <div style={{ display: 'grid', placeItems: 'center', padding: 50 }}>{error ? <div style={{ textAlign: 'center' }}><Err>{error}</Err><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></div> : <Spinner />}</div>;
  const cur = w.currency, entries = [...w.entries, ...older.list], more = older.more ?? w.more, debt = w.balance < 0;
  const onMore = async () => { try { const x = (await deliveryApi(`${base}?before=${entries[entries.length - 1].id}`)).wallet; setOlder(o => ({ list: [...o.list, ...x.entries], more: x.more })); } catch (e) { say(e.message, true); } };
  const done = (x, msg) => { setW(x); setSheet(''); if (msg) say(msg); };
  const line = { display: 'flex', alignItems: 'center', gap: 12 };
  return (
    <>
      <Card style={{ border: `1px solid ${debt ? C.danger : C.line}`, padding: 18 }}>
        <span style={{ fontSize: 14.5, color: C.muted }}>{debt ? tr('Debes a OldFace') : tr('Tu saldo')}</span>
        <b style={{ display: 'block', fontSize: 34, lineHeight: 1.2, color: debt ? C.danger : C.text }}>{money(Math.abs(w.balance), cur)}</b>
        <p style={{ margin: '4px 0 14px', fontSize: 14, color: C.muted, lineHeight: 1.45 }}>{debt ? debtText : w.balance < w.minPayout ? tr('Podrás retirarlo a partir de {p}.', { p: money(w.minPayout, cur) }) : tr('Puedes retirarlo cuando quieras.')}</p>
        <div style={{ display: 'flex', gap: 10 }}>
          {!debt && <Btn disabled={w.balance < w.minPayout} onClick={() => setSheet(w.account ? 'withdraw' : 'account')}>{tr('Retirar')}</Btn>}
          <Btn variant={debt ? 'primary' : 'soft'} onClick={() => setSheet('deposit')}>{debt ? tr('Pagar') : tr('Añadir saldo')}</Btn>
        </div>
      </Card>
      <Card style={{ border: `1px solid ${C.line}`, marginTop: 12, ...line }}>
        <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 15 }}>{w.method === 'mobile' ? tr('Tu Pago Móvil') : tr('Cuenta para cobrar')}</b><span style={{ fontSize: 14, color: w.account ? C.muted : C.warn }}>{w.account ? w.account.hint : tr('Sin poner')}</span></span>
        <button style={{ ...plain, color: BRAND, fontWeight: 700, fontSize: 14.5, padding: 8 }} onClick={() => setSheet('account')}>{w.account ? tr('Cambiar') : tr('Añadir')}</button>
      </Card>
      {w.transfers.filter(t => t.status === 'pending' || t.createdAt > Date.now() - 14 * 86400000).map(t => (
        <Card key={t.id} style={{ border: `1px solid ${C.line}`, marginTop: 10, ...line }}>
          <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 15 }}>{t.kind === 'out' ? tr('Retirada') : tr('Ingreso')} · {money(t.amount, t.currency)}</b>
            <span style={{ fontSize: 13.5, color: C.muted }}>{day(t.createdAt)}{t.note && t.status === 'rejected' ? ` · ${t.note}` : t.hint ? ` · ${t.hint}` : t.reference ? ` · ${t.reference}` : ''}</span></span>
          <b style={{ fontSize: 13.5, color: STATE[t.status][1] }}>{t.kind === 'in' && t.status === 'pending' ? tr('Por confirmar') : STATE[t.status][0]}</b>
        </Card>
      ))}
      {top}
      <H>{tr('Movimientos')}</H>
      {group(entries).map(e => (
        <div key={e.id} style={{ ...line, padding: '11px 2px', borderBottom: `1px solid ${C.line}`, alignItems: 'flex-start' }}>
          <span style={{ flex: 1, minWidth: 0 }}>
            <b style={{ display: 'block', fontSize: 15 }}>{e.orderId ? tr('Pedido {c}', { c: e.code || '' }) : KIND[e.kind]}</b>
            <span style={{ display: 'block', fontSize: 13.5, color: C.muted, lineHeight: 1.45 }}>{e.orderId ? e.parts.slice().reverse().map(p => `${KIND[p.kind]} ${signed(p.amount, e.currency)}`).join(' · ') : e.note}{e.orderId && e.note ? ` · ${e.note}` : ''}</span>
            <span style={{ fontSize: 13, color: C.muted }}>{day(e.at)}</span>
          </span>
          <b style={{ fontSize: 15.5, whiteSpace: 'nowrap', color: e.amount > 0 ? C.ok : C.text }}>{signed(e.amount, e.currency)}</b>
        </div>
      ))}
      {!entries.length && <p style={{ textAlign: 'center', color: C.muted, padding: 20 }}>{tr('Aquí verás cada pedido y cada pago.')}</p>}
      {more && <Btn variant="soft" style={{ marginTop: 12 }} onClick={onMore}>{tr('Ver más')}</Btn>}
      {sheet === 'account' && <AccountSheet w={w} base={base} onClose={() => setSheet('')} onDone={x => done(x, tr('Guardado'))} />}
      {sheet === 'withdraw' && <WithdrawSheet w={w} base={base} onClose={() => setSheet('')} onDone={x => done(x, tr('Retirada pedida. Te avisaremos cuando esté hecha.'))} />}
      {sheet === 'deposit' && <DepositSheet w={w} base={base} onClose={() => setSheet('')} onDone={done} />}
    </>
  );
}

function AccountSheet({ w, base, onClose, onDone }) {
  const [f, setF] = useState({ holder: '', iban: '', bank: '', account: '', routing: '', phone: '', doc: '' });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const input = (k, label, x = {}) => <Field label={label}><input style={inputStyle} value={f[k]} maxLength={80} autoComplete="off" onChange={e => setF({ ...f, [k]: e.target.value })} {...x} /></Field>;
  const save = async () => { setBusy(true); setError(''); try { onDone((await deliveryApi(`${base}/account`, { method: 'PUT', body: f })).wallet); } catch (e) { setError(e.message); setBusy(false); } };
  return (
    <Overlay title={w.method === 'mobile' ? tr('Tu Pago Móvil') : tr('Cuenta para cobrar')} onClose={onClose} footer={<Btn disabled={busy} onClick={save}>{tr('Guardar')}</Btn>}>
      <Body>
        <p style={{ margin: '0 0 16px', fontSize: 15, lineHeight: 1.45 }}>{w.method === 'mobile' && base.startsWith('/business') ? tr('Aquí te llegará tu dinero. Tus clientes también verán estos datos para pagarte con Pago Móvil.') : tr('Aquí te llegará tu dinero. Guardamos estos datos cifrados y solo enseñamos el final.')}</p>
        {input('holder', tr('Titular'), { autoComplete: 'name' })}
        {w.method === 'iban' && input('iban', 'IBAN', { placeholder: 'ES00 0000 0000 0000 0000 0000', autoCapitalize: 'characters' })}
        {w.method !== 'iban' && input('bank', tr('Banco'))}
        {w.method === 'bank' && <>{input('account', tr('Número de cuenta'))}{input('routing', tr('Código del banco (routing o similar, si tiene)'))}</>}
        {w.method === 'mobile' && <>{input('phone', tr('Teléfono'), { inputMode: 'tel', placeholder: '0414 000 0000' })}{input('doc', tr('Cédula o RIF'), { placeholder: 'V-12345678' })}</>}
        <Err>{error}</Err>
      </Body>
    </Overlay>
  );
}

function WithdrawSheet({ w, base, onClose, onDone }) {
  const [text, setText] = useState(centsToText(w.balance));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const amount = parseMoney(text), good = amount >= w.minPayout && amount <= w.balance;
  const send = async () => { setBusy(true); setError(''); try { onDone((await deliveryApi(`${base}/withdraw`, { method: 'POST', body: { amount } })).wallet); } catch (e) { setError(e.message); setBusy(false); } };
  return (
    <Overlay title={tr('Retirar')} onClose={onClose} footer={<Btn disabled={busy || !good} onClick={send}>{good ? tr('Retirar {p}', { p: money(amount, w.currency) }) : tr('Retirar')}</Btn>}>
      <Body>
        <Field label={tr('Cantidad')}><input style={{ ...inputStyle, fontSize: 24, fontWeight: 800 }} value={text} inputMode="decimal" maxLength={10} onChange={e => setText(e.target.value)} /></Field>
        <p style={{ margin: 0, fontSize: 14.5, color: C.muted, lineHeight: 1.5 }}>{tr('Tienes {a}. Mínimo {b}.', { a: money(w.balance, w.currency), b: money(w.minPayout, w.currency) })}<br />{tr('Se envía a {h}.', { h: w.account.hint })}</p>
        <Err>{error}</Err>
      </Body>
    </Overlay>
  );
}

/** Ingresar: con tarjeta (al momento) o por transferencia (lo confirma OldFace). amount: lo que falta, si se sabe */
export function DepositSheet({ w, base, amount: need, onClose, onDone }) {
  const [text, setText] = useState(centsToText(need || Math.max(0, -w.balance)));
  const [how, setHow] = useState(w.card ? 'card' : 'transfer');
  const [ref, setRef] = useState('');
  const [card, setCard] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const amount = parseMoney(text), can = w.card || w.payInfo, good = amount >= 100 && (how === 'card' || ref.trim().length >= 4);
  const send = async () => {
    setBusy(true); setError('');
    try {
      const d = await deliveryApi(`${base}/${how === 'card' ? 'card' : 'deposit'}`, { method: 'POST', body: { amount, reference: ref } });
      if (!alive.current) return;
      if (how === 'card') setCard(d.card); else onDone(d.wallet, tr('Anotado. Te avisaremos cuando lo confirmemos.'));
    } catch (e) { setError(e.message); }
    setBusy(false);
  };
  return (
    <Overlay title={w.balance < 0 ? tr('Pagar a OldFace') : tr('Añadir saldo')} onClose={onClose} footer={can && <Btn disabled={busy || !good} onClick={send}>{how === 'card' ? tr('Continuar') : tr('Ya he hecho el pago')}</Btn>}>
      <Body>
        {!can ? <Note>{tr('Aún no hay datos para ingresar en tu país. Contacta con soporte.')}</Note> : (
          <>
            <Field label={tr('Cantidad')}><input style={{ ...inputStyle, fontSize: 24, fontWeight: 800 }} value={text} inputMode="decimal" maxLength={10} placeholder={money(0, w.currency)} onChange={e => setText(e.target.value)} /></Field>
            {w.card && w.payInfo && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}><Chip on={how === 'card'} onClick={() => setHow('card')}>{tr('Con tarjeta')}</Chip><Chip on={how === 'transfer'} onClick={() => setHow('transfer')}>{tr('Por transferencia')}</Chip></div>}
            {how === 'card' ? <p style={{ margin: 0, fontSize: 14.5, color: C.muted }}>{tr('Se suma a tu saldo al momento.')}</p> : (
              <>
                <Note tone="info"><span style={{ whiteSpace: 'pre-wrap' }}>{w.payInfo}</span></Note>
                <Field label={tr('Referencia del pago')}><input style={inputStyle} value={ref} maxLength={60} onChange={e => setRef(e.target.value)} /></Field>
                <p style={{ margin: 0, fontSize: 14.5, color: C.muted, lineHeight: 1.45 }}>{tr('Haz primero el pago y escribe aquí su referencia. Se suma a tu saldo cuando lo comprobemos.')}</p>
              </>
            )}
          </>
        )}
        <Err>{error}</Err>
      </Body>
      {card && <CardWindow card={card} title={tr('Añadir saldo')} onCancel={() => setCard(null)} onPaid={async () => { onDone((await deliveryApi(`${base}/card/${card.id}/confirm`, { method: 'POST', body: {} })).wallet, tr('Pago recibido')); }} />}
    </Overlay>
  );
}
