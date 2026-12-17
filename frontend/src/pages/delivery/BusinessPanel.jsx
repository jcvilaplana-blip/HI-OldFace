/**
 * BusinessPanel — panel del restaurante: Inicio (estado y lista de pasos), Pedidos, Carta, Dinero, Horario, Datos y Documentos.
 * Publicado, se abre en Pedidos; la alarma de pedido nuevo suena en cualquiera de sus secciones.
 * En el móvil las secciones van abajo; en tablet y PC, en una columna a la izquierda.
 */
import React, { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { deliveryApi, deliveryUrl, money } from '../../utils/deliveryApi';
import { tr } from '../../i18n';
import { Header, Body, Btn, Card, Center, Spinner, Note, Badge, Toast, Confirm, H, plain, C, BRAND, SOFT } from './ui.jsx';
import { useDeliveryLive } from '../../utils/deliveryLive';
import OrdersTab, { useBoard } from './OrdersTab.jsx';
import MenuTab from './MenuTab.jsx';
import TeamSheet from './TeamSheet.jsx';
import MoneyTab from './MoneyTab.jsx';
import GrowthRows from './Growth.jsx';
import { HoursTab, DetailsTab, DocumentsTab } from './BusinessForms.jsx';

const svg = (d) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
const TABS = [
  ['home', tr('Inicio'), 'M3 11l9-8 9 8v9a1 1 0 01-1 1h-5v-6H9v6H4a1 1 0 01-1-1v-9z'],
  ['orders', tr('Pedidos'), 'M6 3h12a1 1 0 011 1v17l-3-2-2 2-2-2-2 2-2-2-3 2V4a1 1 0 011-1zM9 8h6M9 12h6'],
  ['menu', tr('Carta'), 'M7 3v7a2 2 0 01-4 0V3M5 12v9M17 3c-2 1-3 4-3 7 0 2 1 3 3 3m0-10v18'],
  ['money', tr('Dinero'), 'M3 7h18v12H3zM3 11h18M16 15h2M6 7V5h12v2'],
  ['hours', tr('Horario'), 'M12 7v5l3 2M12 21a9 9 0 100-18 9 9 0 000 18z'],
  ['details', tr('Datos'), 'M4 9l1-5h14l1 5M4 9a2.7 2.7 0 005.3 0 2.7 2.7 0 005.4 0A2.7 2.7 0 0020 9M5 12v8h14v-8M10 20v-5h4v5'],
  ['docs', tr('Documentos'), 'M14 3H7a2 2 0 00-2 2v14a2 2 0 002 2h10a2 2 0 002-2V8l-5-5zM14 3v5h5M9 13h6M9 17h4'],
];
function useWide() {
  const q = '(min-width: 900px)';
  const [w, setW] = useState(() => window.matchMedia(q).matches);
  useEffect(() => { const m = window.matchMedia(q), f = () => setW(m.matches); m.addEventListener('change', f); return () => m.removeEventListener('change', f); }, []);
  return w;
}

export default function BusinessPanel({ id, boot }) {
  const navigate = useNavigate();
  const wide = useWide();
  const [params, setParams] = useSearchParams();
  const go = (t) => setParams({ tab: t }, { replace: true });
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [toast, setToast] = useState(null);

  const load = useCallback(() => { setError(''); deliveryApi(`/business/${id}`).then(d => setR(d.restaurant)).catch(e => setError(e.message)); }, [id]);
  useEffect(load, [load]);
  useDeliveryLive((what, e) => { if (what === 'restaurant' && e.id === Number(id)) load(); });   // cambios del administrador
  const live = useBoard(id, !!r?.approvedAt);
  useEffect(() => { if (!toast) return undefined; const t = setTimeout(() => setToast(null), 2600); return () => clearTimeout(t); }, [toast]);

  /** Llama al servidor y actualiza el negocio con la respuesta → datos, o null si falla (avisa) */
  const call = useCallback(async (path, method, body, okMsg) => {
    try {
      const d = await deliveryApi(`/business/${id}${path}`, { method, body });
      if (d.restaurant) setR(d.restaurant);
      if (okMsg) setToast({ msg: okMsg });
      return d;
    } catch (e) { setToast({ msg: e.message, err: true }); return null; }
  }, [id]);

  if (!r) return (
    <>
      <Header title={tr('Mi negocio')} onBack={() => navigate('/comida/cuenta', { replace: true })} />
      <Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn onClick={load} style={{ width: 220 }}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center>
    </>
  );
  // Ya publicado, en el móvil Documentos pasa a Inicio para que quepan los pedidos
  const visible = TABS.filter(([k]) => (k === 'orders' || k === 'money' ? r.approvedAt : k !== 'docs' || wide || !r.approvedAt));
  const asked = params.get('tab'), tab = TABS.some(t => t[0] === asked) && (!['orders', 'money'].includes(asked) || r.approvedAt) ? asked : r.approvedAt ? 'orders' : 'home';
  const country = boot.countries.find(c => c.code === r.country) || { price_currency: 'EUR', currency: 'EUR' };
  const p = { r, setR, boot, call, go, country, currency: country.price_currency, say: (msg, err) => setToast({ msg, err }) };
  const tabs = visible.map(([key, label, d]) => {
    const on = key === tab;
    return (
      <button key={key} onClick={() => go(key)} aria-current={on ? 'page' : undefined} style={{ ...plain, color: on ? 'var(--dl-tab)' : C.muted, display: 'flex', alignItems: 'center', fontWeight: 700,
        ...(wide ? { gap: 12, padding: '12px 14px', borderRadius: 12, background: on ? SOFT : 'none', fontSize: 15, width: '100%' }
          : { flex: 1, flexDirection: 'column', gap: 3, padding: '8px 0 6px', fontSize: 11, minWidth: 0 }) }}><span style={{ position: 'relative', display: 'grid', ...(wide ? {} : { padding: '2px 14px', borderRadius: 14, background: on ? SOFT : 'none' }) }}>{svg(d)}{key === 'orders' && live.waiting > 0 && <span style={{ position: 'absolute', top: -5, right: wide ? -11 : 3, minWidth: 18, height: 18, borderRadius: 9, background: '#b91c1c', color: 'white', fontSize: 11, lineHeight: '18px', textAlign: 'center', padding: '0 4px' }}>{live.waiting}</span>}</span><span>{label}</span></button>
    );
  });
  return (
    <>
      <Header title={r.name} subtitle={r.status === 'approved' ? (r.openNow ? tr('Abierto ahora') : tr('Cerrado ahora')) : null} onBack={() => navigate('/comida/cuenta', { replace: true })} right={<Badge status={r.status} />} />
      <div style={{ flex: 1, minHeight: 0, display: 'flex' }}>
        {wide && <nav style={{ width: 210, padding: 12, borderRight: `1px solid ${C.line}`, background: C.card, flexShrink: 0 }}>{tabs}</nav>}
        <div style={{ flex: 1, minWidth: 0, display: 'flex', flexDirection: 'column' }}>
          {tab === 'home' && <HomeTab {...p} />}
          {tab === 'orders' && <OrdersTab {...p} live={live} wide={wide} />}
          {tab === 'money' && <MoneyTab {...p} />}
          {tab === 'menu' && <MenuTab {...p} />}
          {tab === 'hours' && <HoursTab {...p} />}
          {tab === 'details' && <DetailsTab {...p} />}
          {tab === 'docs' && <DocumentsTab {...p} />}
        </div>
      </div>
      {!wide && <nav style={{ display: 'flex', background: C.card, borderTop: `1px solid ${C.line}`, paddingBottom: 'var(--sab)', flexShrink: 0 }}>{tabs}</nav>}
      <Toast msg={toast?.msg} err={toast?.err} />
    </>
  );
}

const STEPS = [
  ['details', 'details', tr('Datos del negocio'), tr('Descripción, teléfono, titular y número fiscal')],
  ['location', 'details', tr('Dirección'), tr('Dónde recogen los pedidos')],
  ['categories', 'details', tr('Tipos de comida'), tr('Para que te encuentren los clientes')],
  ['hours', 'hours', tr('Horario'), tr('Cuándo aceptas pedidos')],
  ['menu', 'menu', tr('Carta'), tr('Al menos un plato disponible')],
  ['documents', 'docs', tr('Documentos'), tr('Licencia, foto del exterior e identidad')],
];
function HomeTab({ r, call, go, currency, say }) {
  const navigate = useNavigate();
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(false);
  const [team, setTeam] = useState(false);
  const editing = ['draft', 'rejected'].includes(r.status);
  const done = STEPS.filter(s => r.checklist[s[0]]).length;
  const run = async (fn) => { setBusy(true); await fn(); setBusy(false); };
  const dishes = r.menu.reduce((n, s) => n + s.products.length, 0);
  return (
    <Body>
      {r.cover && <img src={deliveryUrl(r.cover)} alt="" style={{ width: '100%', aspectRatio: '16 / 6', objectFit: 'cover', borderRadius: 18, marginBottom: 14, display: 'block' }} />}
      {r.status === 'pending' && <Note>{tr('Estamos revisando tu negocio. Te avisaremos en cuanto esté listo.')}</Note>}
      {r.status === 'rejected' && <Note tone="bad"><b>{tr('Hay algo que corregir')}:</b> {r.statusNote}</Note>}
      {r.status === 'suspended' && <Note tone="bad"><b>{tr('Tu negocio está suspendido')}.</b> {r.statusNote}</Note>}
      {(editing || done < STEPS.length) && (
        <>
          <H style={{ marginTop: 4 }}>{tr('Pasos para publicar tu negocio')} · {done}/{STEPS.length}</H>
          <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 18, overflow: 'hidden' }}>
            {STEPS.map(([key, to, title, help], i) => {
              const ok = r.checklist[key];
              return (
                <button key={key} onClick={() => go(to)} style={{ ...plain, width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '13px 14px', borderTop: i ? `1px solid ${C.line}` : 'none' }}>
                  <span aria-label={ok ? tr('Hecho') : tr('Pendiente')} style={{ width: 26, height: 26, borderRadius: '50%', display: 'grid', placeItems: 'center', flexShrink: 0, fontSize: 14, fontWeight: 800,
                    background: ok ? '#15803d' : C.card, color: ok ? 'white' : C.muted, border: `2px solid ${ok ? '#15803d' : C.line}` }}>{ok ? '✓' : i + 1}</span>
                  <span style={{ flex: 1 }}>
                    <span style={{ display: 'block', fontSize: 15, fontWeight: 700 }}>{title}</span>
                    <span style={{ display: 'block', fontSize: 13, color: C.muted }}>{help}</span>
                  </span>
                  <span aria-hidden style={{ color: C.muted, fontSize: 20 }}>›</span>
                </button>
              );
            })}
          </div>
        </>
      )}
      {editing && (
        <Btn style={{ marginTop: 16 }} disabled={busy || done < STEPS.length} onClick={() => run(() => call('/submit', 'POST', null, tr('Enviado a revisión')))}>
          {tr('Enviar a revisión')}
        </Btn>
      )}
      {r.approvedAt && <GrowthRows r={r} currency={currency} say={say} />}
      <H>{tr('Resumen')}</H>
      <Card>
        {[[tr('Platos en la carta'), dishes], [tr('Comisión por pedido'), `${r.commission} %`], [tr('Pedido mínimo'), r.minOrder ? money(r.minOrder, currency) : tr('Sin mínimo')],
          [tr('Radio de reparto'), `${r.radiusKm} km`]].map(([k, v]) => (
          <div key={k} style={{ display: 'flex', justifyContent: 'space-between', gap: 12, padding: '6px 0', fontSize: 14.5 }}><span style={{ color: C.muted }}>{k}</span><b>{v}</b></div>
        ))}
      </Card>
      {r.status === 'approved' && r.deliveryMode !== 'oldface' && <Btn variant="soft" style={{ marginTop: 14 }} onClick={() => setTeam(true)}>{tr('Mis repartidores')}</Btn>}
      {team && <TeamSheet id={r.id} onClose={() => setTeam(false)} />}
      {r.approvedAt && <Btn variant="soft" style={{ marginTop: 14 }} onClick={() => go('docs')}>{tr('Ver mis documentos')}</Btn>}
      {!r.approvedAt && r.status !== 'suspended' && (
        <button onClick={() => setAsk(true)} style={{ ...plain, color: C.danger, fontWeight: 700, fontSize: 14, padding: 12, margin: '14px auto 0', display: 'block' }}>{tr('Borrar este negocio')}</button>
      )}
      {ask && <Confirm text={tr('Se borrarán la carta, las fotos y los documentos de "{n}". No se puede deshacer.', { n: r.name })} yes={tr('Borrar')} onClose={() => setAsk(false)}
        onYes={async () => { if (await call('', 'DELETE')) navigate('/comida/cuenta', { replace: true }); }} />}
    </Body>
  );
}
