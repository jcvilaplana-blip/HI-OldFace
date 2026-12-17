/**
 * Growth — herramientas del restaurante publicado: estadísticas, promociones y valoraciones (pantallas que se abren desde Inicio).
 */
import React, { useCallback, useEffect, useState } from 'react';
import { deliveryApi, money, parseMoney, centsToText } from '../../utils/deliveryApi';
import { tr, LOCALE } from '../../i18n';
import { Body, Btn, Card, Chip, Confirm, Err, Field, H, Overlay, Spinner, Toggle, inputStyle, plain, C, BRAND } from './ui.jsx';
import { ReviewList, Rating } from './Reviews.jsx';
import Support, { HelpRow } from './Support.jsx';
import { offerText } from './shared.jsx';

/** Las filas de Inicio y la pantalla que abre cada una */
export default function GrowthRows({ r, currency, say }) {
  const [open, setOpen] = useState('');
  const row = (k, title, help, right) => <button key={k} onClick={() => setOpen(k)} style={{ ...plain, width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 14, borderTop: k === 'stats' ? 'none' : `1px solid ${C.line}` }}><span style={{ flex: 1 }}><b style={{ display: 'block', fontSize: 15.5 }}>{title}</b><span style={{ fontSize: 13.5, color: C.muted }}>{help}</span></span>{right}<span aria-hidden style={{ color: C.muted, fontSize: 20 }}>›</span></button>;
  const p = { r, currency, say, onClose: () => setOpen('') };
  return (
    <>
      <Card style={{ padding: 0, overflow: 'hidden', border: `1px solid ${C.line}`, marginBottom: 12 }}>
        {row('stats', tr('Estadísticas'), tr('Ventas, pedidos y tus platos más pedidos'))}
        {row('promos', tr('Promociones'), tr('Descuentos y códigos para tus clientes'))}
        {row('reviews', tr('Valoraciones'), tr('Lo que opinan tus clientes'))}
      </Card>
      <HelpRow role="restaurant" onClick={() => setOpen('help')} />
      {open === 'stats' && <Stats {...p} />}
      {open === 'promos' && <Promos {...p} />}
      {open === 'reviews' && <Overlay title={tr('Valoraciones')} onClose={p.onClose}><Body><ReviewList url={`/business/${r.id}/reviews`} onReply={async (id, reply) => { try { await deliveryApi(`/business/${r.id}/reviews/${id}`, { method: 'PUT', body: { reply } }); say(tr('Respuesta publicada')); return true; } catch (e) { say(e.message, true); return false; } }} /></Body></Overlay>}
      {open === 'help' && <Support role="restaurant" restaurantId={r.id} onClose={p.onClose} />}
    </>
  );
}

// ── Estadísticas ─────────────────────────────────────────────────────────────
const dayName = (d, opts = { day: 'numeric', month: 'short' }) => new Date(`${d}T12:00:00`).toLocaleDateString(LOCALE, opts);
/** Barras de ventas por día (por semanas si son 90 días). Al tocar o pasar por una se ve su detalle encima */
function SalesBars({ byDay, currency }) {
  const [at, setAt] = useState(null);
  const size = byDay.length > 30 ? 7 : 1, bars = [];
  for (let end = byDay.length; end > 0; end -= size) {
    const part = byDay.slice(Math.max(0, end - size), end);
    bars.unshift({ from: part[0].day, to: part[part.length - 1].day, orders: part.reduce((n, x) => n + x.orders, 0), sales: part.reduce((n, x) => n + x.sales, 0) });
  }
  const top = Math.max(...bars.map(b => b.sales), 1), best = bars.findIndex(b => b.sales === top), i = at ?? (best < 0 ? bars.length - 1 : best), b = bars[i];
  const name = (x) => (x.from === x.to ? dayName(x.from, { weekday: 'long', day: 'numeric', month: 'long' }) : tr('Del {a} al {b}', { a: dayName(x.from), b: dayName(x.to) }));
  const orders = (n) => (n === 1 ? tr('1 pedido') : tr('{n} pedidos', { n }));
  return (
    <Card style={{ border: `1px solid ${C.line}` }}>
      <p aria-live="polite" style={{ margin: '0 0 14px', fontSize: 14, color: C.muted, lineHeight: 1.4 }}>{at === null ? (size > 1 ? tr('Tu mejor semana') : tr('Tu mejor día')) : name(b)}<b style={{ display: 'block', fontSize: 20, color: C.text }}>{money(b.sales, currency)}</b>{at === null ? `${name(b)} · ` : ''}{orders(b.orders)}</p>
      <div onMouseLeave={() => setAt(null)} style={{ display: 'flex', alignItems: 'stretch', height: 150, borderBottom: `1px solid ${C.line}` }}>
        {bars.map((x, n) => (
          <button key={x.from} type="button" aria-label={`${name(x)}: ${money(x.sales, currency)}, ${orders(x.orders)}`} onMouseEnter={() => setAt(n)} onFocus={() => setAt(n)} onClick={() => setAt(n)}
            style={{ ...plain, flex: 1, minWidth: 0, display: 'flex', alignItems: 'flex-end', justifyContent: 'center', padding: '0 1px' }}>
            <span style={{ width: '100%', maxWidth: 24, height: `${x.sales ? Math.max(2, x.sales / top * 100) : 0}%`, background: BRAND, opacity: n === i ? 1 : 0.5, borderRadius: '4px 4px 0 0' }} />
          </button>
        ))}
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12.5, color: C.muted, marginTop: 6 }}><span>{dayName(bars[0].from)}</span><span>{dayName(bars[bars.length - 1].to)}</span></div>
    </Card>
  );
}
function Stats({ r, currency, onClose }) {
  const [days, setDays] = useState(30);
  const [d, setD] = useState(null);
  const [error, setError] = useState('');
  const load = useCallback(() => { setError(''); deliveryApi(`/business/${r.id}/stats?days=${days}`).then(setD).catch(e => setError(e.message)); }, [r.id, days]);
  useEffect(() => { load(); }, [load]);
  const box = (k, v, help) => <Card key={k} style={{ border: `1px solid ${C.line}` }}><span style={{ fontSize: 13.5, color: C.muted }}>{k}</span><b style={{ display: 'block', fontSize: 21, lineHeight: 1.3 }}>{v}</b>{help && <span style={{ fontSize: 13, color: C.muted }}>{help}</span>}</Card>;
  return (
    <Overlay title={tr('Estadísticas')} onClose={onClose}>
      <Body>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>{[7, 30, 90].map(n => <Chip key={n} on={days === n} onClick={() => setDays(n)}>{tr('{n} días', { n })}</Chip>)}</div>
        {error ? <div style={{ textAlign: 'center', padding: 20 }}><Err>{error}</Err><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></div> : !d ? <div style={{ display: 'grid', placeItems: 'center', padding: 50 }}><Spinner /></div> : (
          <div style={{ opacity: d.days === days ? 1 : 0.5 }}>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(145px, 1fr))', gap: 10, marginBottom: 14 }}>
              {box(tr('Ventas'), money(d.sales, currency), tr('Platos, sin el envío'))}{box(tr('Para ti'), money(d.net, currency), tr('Sin la comisión'))}
              {box(tr('Pedidos entregados'), d.orders, d.customers === 1 ? tr('de 1 cliente') : tr('de {n} clientes', { n: d.customers }))}{box(tr('Gasto medio'), money(d.average, currency), tr('por pedido'))}
              {box(tr('No realizados'), d.lost, tr('cancelados o rechazados'))}{box(tr('Valoración'), d.reviews ? <Rating r={d} /> : '—', tr('desde que empezaste'))}
            </div>
            {d.orders ? (
              <>
                <H>{d.days > 30 ? tr('Ventas por semana') : tr('Ventas por día')}</H>
                <SalesBars key={d.days} byDay={d.byDay} currency={currency} />
                <H>{tr('Platos más pedidos')}</H>
                <Card style={{ border: `1px solid ${C.line}`, padding: '4px 14px' }}>{d.dishes.map((x, i) => <div key={x.name} style={{ display: 'flex', gap: 12, padding: '10px 0', fontSize: 15, borderTop: i ? `1px solid ${C.line}` : 'none' }}><b style={{ minWidth: 34 }}>{x.qty}×</b><span style={{ flex: 1, minWidth: 0 }}>{x.name}</span><span style={{ color: C.muted }}>{money(x.total, currency)}</span></div>)}</Card>
              </>
            ) : <p style={{ textAlign: 'center', color: C.muted, padding: 20 }}>{tr('Aún no hay pedidos entregados en estos días.')}</p>}
          </div>
        )}
      </Body>
    </Overlay>
  );
}

// ── Promociones ──────────────────────────────────────────────────────────────
const day = (ms) => new Date(ms).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short', year: 'numeric' });
function Promos({ r, currency, say, onClose }) {
  const [list, setList] = useState(null);
  const [edit, setEdit] = useState(null);        // promoción, o {} para una nueva
  const [drop, setDrop] = useState(null);
  const [error, setError] = useState('');
  const base = `/business/${r.id}/promos`, load = useCallback(() => { deliveryApi(`/business/${r.id}/promos`).then(d => { setList(d.promos); setError(''); }).catch(e => setError(e.message)); }, [r.id]);
  useEffect(() => { load(); }, [load]);
  const c = { currency };
  const body = (p) => ({ kind: p.kind, value: p.value, code: p.code, title: p.title, minOrder: p.minOrder, maxDiscount: p.maxDiscount, startsAt: p.startsAt, endsAt: p.endsAt, maxUses: p.maxUses, perUser: p.perUser, firstOrder: p.firstOrder, active: p.active });
  const toggle = async (p) => { try { setList((await deliveryApi(`${base}/${p.id}`, { method: 'PUT', body: { ...body(p), active: !p.active } })).promos); } catch (e) { say(e.message, true); } };
  const state = (p) => (!p.active ? tr('Apagada') : p.running ? tr('En marcha') : p.startsAt > Date.now() ? tr('Empieza el {d}', { d: day(p.startsAt) }) : tr('Terminada'));
  return (
    <Overlay title={tr('Promociones')} onClose={onClose}>
      <Body>
        <Btn onClick={() => setEdit({})}>{tr('Nueva promoción')}</Btn>
        <p style={{ fontSize: 14, color: C.muted, lineHeight: 1.45, margin: '12px 2px' }}>{tr('El descuento lo pones tú: se resta de tus ventas y no pagas comisión por ese dinero.')}</p>
        <Err>{error}</Err>
        {!list && !error && <div style={{ display: 'grid', placeItems: 'center', padding: 40 }}><Spinner /></div>}
        {list?.map(p => (
          <Card key={p.id} style={{ border: `1px solid ${p.running ? BRAND : C.line}`, marginBottom: 12 }}>
            <div style={{ display: 'flex', gap: 10, alignItems: 'baseline' }}><b style={{ flex: 1, fontSize: 16.5 }}>{offerText(p, c)}</b><span style={{ fontSize: 13.5, fontWeight: 700, color: p.running ? C.ok : C.muted }}>{state(p)}</span></div>
            <p style={{ margin: '4px 0 0', fontSize: 14, color: C.muted, lineHeight: 1.5 }}>{[p.title, p.code ? tr('Con el código {c}', { c: p.code }) : tr('Se aplica sola'), p.endsAt && tr('Hasta el {d}', { d: day(p.endsAt) }), p.maxUses && tr('{n} usos como máximo', { n: p.maxUses })].filter(Boolean).join(' · ')}</p>
            <p style={{ margin: '4px 0 0', fontSize: 14 }}>{p.uses ? (p.uses === 1 ? tr('1 pedido · has descontado {p}', { p: money(p.given, currency) }) : tr('{n} pedidos · has descontado {p}', { n: p.uses, p: money(p.given, currency) })) : tr('Todavía no se ha usado')}</p>
            <Toggle on={p.active} onChange={() => toggle(p)} label={tr('Activa')} />
            <div style={{ display: 'flex', gap: 10, marginTop: 4 }}><Btn variant="soft" style={{ padding: 10 }} onClick={() => setEdit(p)}>{tr('Editar')}</Btn><Btn variant="danger" style={{ padding: 10 }} onClick={() => setDrop(p)}>{tr('Borrar')}</Btn></div>
          </Card>
        ))}
      </Body>
      {edit && <PromoForm p={edit} currency={currency} onClose={() => setEdit(null)} save={async (b) => { setList((await deliveryApi(edit.id ? `${base}/${edit.id}` : base, { method: edit.id ? 'PUT' : 'POST', body: b })).promos); setEdit(null); say(tr('Guardado')); }} />}
      {drop && <Confirm text={tr('¿Borrar esta promoción? Los pedidos que ya la usaron no cambian.')} yes={tr('Borrar')} onClose={() => setDrop(null)} onYes={async () => { try { setList((await deliveryApi(`${base}/${drop.id}`, { method: 'DELETE' })).promos); } catch (e) { say(e.message, true); } }} />}
    </Overlay>
  );
}
const localDay = (ms) => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
function PromoForm({ p, currency, save, onClose }) {
  const [f, setF] = useState({ kind: p.kind || 'percent', value: p.kind === 'amount' ? centsToText(p.value) : String(p.value || ''), auto: p.id ? !p.code : true, code: p.code || '', min: centsToText(p.minOrder), max: centsToText(p.maxDiscount), from: localDay(p.startsAt), to: localDay(p.endsAt), uses: String(p.maxUses || ''), per: String(p.perUser || ''), first: !!p.firstOrder });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const set = (k) => (e) => setF({ ...f, [k]: e.target ? e.target.value : e });
  const send = async () => {
    const cents = (v) => (v.trim() ? parseMoney(v) : 0), int = (v) => (v.trim() ? Number(v) : null);
    const value = f.kind === 'percent' ? Number(f.value) : f.kind === 'amount' ? cents(f.value) : 0, min = cents(f.min), max = f.kind === 'percent' && f.max.trim() ? cents(f.max) : null;
    if (f.kind === 'percent' && !(Number.isInteger(value) && value >= 5 && value <= 90)) return setError(tr('Escribe un porcentaje entre 5 y 90'));
    if (f.kind === 'amount' && !(value >= 50)) return setError(tr('Escribe cuánto descuentas'));
    if (Number.isNaN(min) || Number.isNaN(max)) return setError(tr('Revisa los importes'));
    if (!f.auto && !/^[A-Za-z0-9_-]{3,24}$/.test(f.code.trim())) return setError(tr('El código puede llevar letras sin acentos, números y guiones (de 3 a 24)'));
    setBusy(true); setError('');
    try {
      return await save({ kind: f.kind, value, code: f.auto ? null : f.code.trim(), title: p.title || null, minOrder: min, maxDiscount: max, startsAt: f.from ? new Date(`${f.from}T00:00:00`).getTime() : null, endsAt: f.to ? new Date(`${f.to}T23:59:59`).getTime() : null, maxUses: int(f.uses), perUser: int(f.per), firstOrder: f.first, active: p.active ?? true });
    } catch (e) { setError(e.message); setBusy(false); return undefined; }
  };
  const two = { display: 'grid', alignItems: 'end', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: '0 12px' }, n = (k, label, x) => <Field label={label}><input style={inputStyle} value={f[k]} maxLength={9} inputMode="decimal" onChange={set(k)} {...x} /></Field>;
  return (
    <Overlay title={p.id ? tr('Editar promoción') : tr('Nueva promoción')} onClose={onClose} footer={<><Err>{error}</Err><Btn disabled={busy} onClick={send}>{tr('Guardar')}</Btn></>}>
      <Body>
        <H style={{ marginTop: 0 }}>{tr('Qué ofreces')}</H>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 14 }}>{[['percent', tr('Un porcentaje')], ['amount', tr('Una cantidad')], ['free_delivery', tr('Envío gratis')]].map(([k, t]) => <Chip key={k} on={f.kind === k} onClick={() => setF({ ...f, kind: k, value: '' })}>{t}</Chip>)}</div>
        {f.kind === 'percent' && <div style={two}>{n('value', tr('Descuento (%)'), { inputMode: 'numeric', maxLength: 2 })}{n('max', tr('Descuento máximo ({c}, opcional)', { c: currency }))}</div>}
        {f.kind === 'amount' && n('value', tr('Descuento ({c})', { c: currency }))}
        {f.kind === 'free_delivery' && <p style={{ fontSize: 14.5, color: C.muted, margin: '0 2px 14px', lineHeight: 1.45 }}>{tr('El envío lo pagas tú en lugar del cliente.')}</p>}
        {n('min', tr('Pedido mínimo ({c}, opcional)', { c: currency }))}
        <H>{tr('Cómo se usa')}</H>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}><Chip on={f.auto} onClick={() => setF({ ...f, auto: true })}>{tr('Se aplica sola')}</Chip><Chip on={!f.auto} onClick={() => setF({ ...f, auto: false })}>{tr('Con un código')}</Chip></div>
        {f.auto ? <p style={{ fontSize: 14.5, color: C.muted, margin: '0 2px 14px', lineHeight: 1.45 }}>{tr('Se anuncia en tu ficha y se descuenta sin hacer nada.')}</p>
          : <Field label={tr('Código que tienen que escribir')}><input style={{ ...inputStyle, letterSpacing: 1 }} value={f.code} maxLength={24} autoCapitalize="characters" autoComplete="off" placeholder="VERANO10" onChange={e => setF({ ...f, code: e.target.value.toUpperCase() })} /></Field>}
        <Toggle on={f.first} onChange={set('first')} label={tr('Solo en el primer pedido')} help={tr('Para quien nunca te ha pedido')} />
        <H>{tr('Límites (opcional)')}</H>
        <div style={two}><Field label={tr('Empieza')}><input type="date" style={inputStyle} value={f.from} onChange={set('from')} /></Field><Field label={tr('Termina')}><input type="date" style={inputStyle} value={f.to} onChange={set('to')} /></Field>
          {n('uses', tr('Usos en total'), { inputMode: 'numeric', maxLength: 6 })}{n('per', tr('Usos por cliente'), { inputMode: 'numeric', maxLength: 3 })}</div>
      </Body>
    </Overlay>
  );
}
