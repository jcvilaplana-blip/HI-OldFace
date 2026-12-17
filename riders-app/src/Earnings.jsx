/**
 * Earnings — lo ganado hoy y en los últimos 7 días, su saldo con OldFace (Wallet) y las entregas hechas.
 */
import React, { useEffect, useState } from 'react';
import { deliveryApi, money } from '@oldface/utils/deliveryApi';
import { tr, LOCALE } from '@oldface/i18n';
import { Header, Body, Btn, Card, Center, Err, H, Spinner, C } from '@oldface/pages/delivery/ui.jsx';
import Wallet, { useWallet } from '@oldface/pages/delivery/Wallet.jsx';

export default function Earnings({ say }) {
  const state = useWallet('/rider/wallet');
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const load = async (before) => {
    setBusy(true); setError('');
    try { const x = await deliveryApi(`/rider/earnings?from=${new Date().setHours(0, 0, 0, 0)}&before=${before || ''}`); setD(o => (before ? { ...x, orders: [...o.orders, ...x.orders] } : x)); } catch (e) { setError(e.message); }
    setBusy(false);
  };
  useEffect(() => { load(); }, []); // eslint-disable-line
  const box = (title, x) => (
    <Card style={{ flex: 1, border: `1px solid ${C.line}` }}>
      <span style={{ fontSize: 14, color: C.muted }}>{title}</span><b style={{ display: 'block', fontSize: 26, lineHeight: 1.25 }}>{money(x.pay, d.currency)}</b>
      <span style={{ fontSize: 14, color: C.muted }}>{x.orders === 1 ? tr('1 entrega') : tr('{n} entregas', { n: x.orders })}</span>
    </Card>
  );
  return (
    <>
      <Header title={tr('Ganancias')} />
      {!d ? <Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={() => load()}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center> : (
        <Body>
          <div style={{ display: 'flex', gap: 12 }}>{box(tr('Hoy'), d.today)}{box(tr('Últimos 7 días'), d.week)}</div>
          {d.today.cash > 0 && <Card style={{ border: `1px solid ${C.line}`, marginTop: 12, display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15 }}><span>{tr('Efectivo que has cobrado hoy')}</span><b>{money(d.today.cash, d.cashCurrency)}</b></Card>}
          <H>{tr('Tu dinero')}</H>
          <Wallet base="/rider/wallet" state={state} say={say} debtText={tr('Es el efectivo que has cobrado a los clientes, menos lo que has ganado.')} />
          <H>{tr('Entregas')}</H>
          {d.orders.map(o => (
            <Card key={o.id} style={{ border: `1px solid ${C.line}`, marginBottom: 10, display: 'flex', alignItems: 'center', gap: 12 }}>
              <span style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 15.5 }}>{o.restaurant}</b><span style={{ fontSize: 13.5, color: C.muted }}>{o.code} · {new Date(o.updatedAt).toLocaleString(LOCALE, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span></span>
              <b style={{ fontSize: o.own ? 13.5 : 16, color: o.own ? C.muted : C.ok }}>{o.own ? tr('De tu restaurante') : `+${money((o.pay || 0) + o.tip, o.currency)}`}</b>
            </Card>
          ))}
          <Err>{error}</Err>
          {d.more && <Btn variant="soft" disabled={busy} onClick={() => load(d.orders[d.orders.length - 1].id)}>{tr('Ver más')}</Btn>}
          {!d.orders.length && <p style={{ textAlign: 'center', color: C.muted, padding: 24 }}>{tr('Aquí verás cada entrega y lo que has ganado.')}</p>}
        </Body>
      )}
    </>
  );
}
