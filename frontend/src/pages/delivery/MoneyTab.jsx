/**
 * MoneyTab — pestaña Dinero del restaurante: su saldo (Wallet) y el plan que paga a OldFace.
 * La cuota sale del saldo; si no llega, se añade con tarjeta o transferencia lo que falta.
 */
import React, { useState } from 'react';
import { money } from '../../utils/deliveryApi';
import { tr, LOCALE } from '../../i18n';
import { Body, Btn, Card, Confirm, H, Note, C, BRAND } from './ui.jsx';
import Wallet, { useWallet, DepositSheet } from './Wallet.jsx';

const date = (ms) => new Date(ms).toLocaleDateString(LOCALE, { day: 'numeric', month: 'long' });

export default function MoneyTab({ r, boot, call, say, currency }) {
  const base = `/business/${r.id}/wallet`, state = useWallet(base), { w, setW } = state;
  const [ask, setAsk] = useState(null);
  const [need, setNeed] = useState(0);
  const priceOf = (p) => (currency === 'EUR' ? p.price_eur : p.price_usd);
  const sub = w?.subscription, current = r.planId;
  const plans = boot.plans.filter(p => !(p.price_eur || p.price_usd) || (['EUR', 'USD'].includes(currency) && priceOf(p) > 0));
  const choose = async (p) => {
    if (priceOf(p) && sub?.planId !== p.id && w.balance < priceOf(p)) { setNeed(priceOf(p) - w.balance); return; }
    const d = await call('/plan', 'PUT', { planId: p.id }, tr('Guardado'));
    if (d?.wallet) setW(d.wallet);
  };
  const top = r.status === 'approved' && w && plans.length > 1 && (
    <>
      <H>{tr('Tu plan')}</H>
      {sub?.late && <Note tone="bad">{tr('No hay saldo para renovar tu plan. Añade saldo en los próximos días para no perderlo.')}</Note>}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(230px, 1fr))', gap: 10 }}>
        {plans.map(p => {
          const on = p.id === current, price = priceOf(p), leaving = !price && sub?.cancel;
          return (
            <Card key={p.id} style={{ border: `1.5px solid ${on ? BRAND : C.line}`, display: 'flex', flexDirection: 'column', gap: 4 }}>
              <span style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b style={{ fontSize: 16.5 }}>{p.name}</b>{on && <b style={{ fontSize: 13.5, color: BRAND }}>{tr('El tuyo')}</b>}</span>
              <span style={{ fontSize: 15 }}>{price ? tr('{p} al mes', { p: money(price, currency) }) : tr('Sin cuota')} · {tr('{n} % por pedido', { n: p.commission })}</span>
              <span style={{ fontSize: 14, color: C.muted, lineHeight: 1.4, flex: 1 }}>{p.perks}</span>
              {on && sub && <span style={{ fontSize: 14, fontWeight: 700 }}>{sub.cancel ? tr('Termina el {d}', { d: date(sub.renewsAt) }) : tr('Se renueva el {d}', { d: date(sub.renewsAt) })}</span>}
              {leaving && <span style={{ fontSize: 14, fontWeight: 700 }}>{tr('Empieza el {d}', { d: date(sub.renewsAt) })}</span>}
              {on && sub?.cancel && <Btn variant="soft" style={{ marginTop: 8, padding: 10 }} onClick={() => choose(p)}>{tr('Seguir con este plan')}</Btn>}
              {!on && !leaving && <Btn variant={price ? 'primary' : 'soft'} style={{ marginTop: 8, padding: 10 }} onClick={() => setAsk(p)}>{tr('Elegir')}</Btn>}
            </Card>
          );
        })}
      </div>
    </>
  );
  return (
    <Body>
      <Wallet base={base} state={state} say={say} top={top} debtText={tr('Es la comisión de los pedidos que has cobrado tú. Se va descontando de tus próximas ventas.')} />
      {ask && <Confirm safe text={priceOf(ask) ? tr('¿Pagar {p} de tu saldo y pasar al plan {n}? Se renueva cada mes y puedes dejarlo cuando quieras.', { p: money(priceOf(ask), currency), n: ask.name }) : sub ? tr('Seguirás con tu plan hasta el {d} y después pasarás al plan {n}.', { d: date(sub.renewsAt), n: ask.name }) : tr('¿Pasar al plan {n}?', { n: ask.name })}
        yes={tr('Elegir')} onClose={() => setAsk(null)} onYes={() => choose(ask)} />}
      {need > 0 && <DepositSheet w={w} base={base} amount={need} onClose={() => setNeed(0)} onDone={(x, msg) => { setW(x); setNeed(0); say(`${msg}. ${tr('Cuando tengas saldo suficiente, elige el plan.')}`); }} />}
    </Body>
  );
}
