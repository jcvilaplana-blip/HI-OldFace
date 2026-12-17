/**
 * ShopHome — portada del cliente: dirección, buscador, tipos de comida, destacados y restaurantes cerca.
 */
import React, { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useDeliveryStore } from '../../store/deliveryStore';
import { deliveryUrl } from '../../utils/deliveryApi';
import { tr } from '../../i18n';
import { Btn, Chip, Center, Spinner, Overlay, Body, H, Photo, plain, inputStyle, bar, C, BRAND, FILL, SOFT, KIND_NAMES } from './ui.jsx';
import { useShop, post, price, distance, closedText, AddressForm, AddressList, addressTitle, offerText, ShopTabs } from './shared.jsx';
import { Rating } from './Reviews.jsx';

// Última lista en memoria: al volver de un restaurante la portada aparece al momento, donde estaba
let last = { key: '', list: null, scroll: 0 };

export default function ShopHome({ onExit }) {
  const navigate = useNavigate();
  const { boot, address } = useShop();
  const cart = useDeliveryStore();
  const [mode, setMode] = useState('delivery');
  const [q, setQ] = useState('');
  const [cat, setCat] = useState(null);
  const [kind, setKind] = useState(null);
  const [list, setList] = useState(null);
  const [error, setError] = useState('');
  const [sheet, setSheet] = useState(null);      // 'list' | 'new' | 'here'
  const [tick, setTick] = useState(0);
  const box = useRef(null);
  const query = q.trim().length >= 2 ? q.trim() : '';
  const key = address ? [address.id, address.lat, address.lng, mode, query].join('|') : '';

  useEffect(() => {
    if (!address) return undefined;
    let alive = true;
    setError('');
    if (last.key === key) setList(last.list); else setList(null);
    const t = setTimeout(() => {
      post('/nearby', { lat: address.lat, lng: address.lng, mode, q: query })
        .then(d => { if (alive) { setList(d.restaurants); last = { key, list: d.restaurants, scroll: last.key === key ? last.scroll : 0 }; } })
        .catch(e => { if (alive) setError(e.message); });
    }, query ? 300 : 0);
    return () => { alive = false; clearTimeout(t); };
  }, [key, tick]); // eslint-disable-line
  useEffect(() => { if (list && box.current && last.scroll) box.current.scrollTop = last.scroll; }, [!!list]); // eslint-disable-line

  const has = (x) => (!cat || x.categories.includes(cat)) && (!kind || x.kind === kind);
  const shown = list?.filter(has) || [];
  const cats = boot.categories.filter(c => list?.some(x => x.categories.includes(c.id)));
  const kinds = boot.kinds.filter(k => list?.some(x => x.kind === k));
  const featured = !query && !cat && !kind ? shown.filter(x => x.featured && x.open) : [];
  const open = (r) => navigate(`/comida/r/${r.id}`);
  const count = cart.items.reduce((n, i) => n + i.qty, 0);

  return (
    <>
      <div style={bar}>
        <div style={{ maxWidth: 1080, margin: '0 auto', padding: '8px 14px 10px' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <button onClick={onExit} aria-label={tr('Volver')} style={{ ...plain, width: 40, height: 40, marginLeft: -8, display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M15 19l-7-7 7-7" /></svg>
            </button>
            {address ? (
              <button onClick={() => setSheet('list')} style={{ ...plain, flex: 1, minWidth: 0 }}>
                <span style={{ display: 'block', fontSize: 12.5, opacity: 0.8 }}>{mode === 'pickup' ? tr('Recoger cerca de') : tr('Entregar en')}</span>
                <span style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 800, fontSize: 16 }}>
                  <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{addressTitle(address)}</span>
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="white" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" aria-hidden style={{ flexShrink: 0 }}><path d="M6 9l6 6 6-6" /></svg>
                </span>
              </button>
            ) : <b style={{ fontSize: 18, fontWeight: 900 }}>{tr('Comida a domicilio')}</b>}
          </div>
          {address && (
            <div style={{ position: 'relative', marginTop: 10 }}>
              <input type="search" value={q} onChange={e => setQ(e.target.value)} placeholder={tr('Restaurantes o platos')} aria-label={tr('Buscar')} style={{ ...inputStyle, paddingLeft: 42, borderRadius: 22 }} />
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke={C.muted} strokeWidth="2.4" strokeLinecap="round" aria-hidden style={{ position: 'absolute', left: 15, top: '50%', marginTop: -9 }}><circle cx="11" cy="11" r="7" /><path d="M20 20l-4-4" /></svg>
            </div>
          )}
        </div>
      </div>

      {!address ? <Welcome onHere={() => setSheet('here')} onSearch={() => setSheet('new')} /> : (
        <div ref={box} onScroll={e => { last.scroll = e.currentTarget.scrollTop; }} style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
          <div style={{ maxWidth: 1080, margin: '0 auto', padding: '14px 14px 24px' }}>
            <div role="radiogroup" aria-label={tr('Entrega')} style={{ display: 'flex', background: SOFT, borderRadius: 14, padding: 4, maxWidth: 360 }}>
              {[['delivery', tr('A domicilio')], ['pickup', tr('Recoger')]].map(([k, name]) => (
                <button key={k} role="radio" aria-checked={mode === k} onClick={() => setMode(k)} style={{ ...plain, flex: 1, textAlign: 'center', padding: '9px 0', borderRadius: 11, fontWeight: 700, fontSize: 14.5, background: mode === k ? FILL : 'none', color: mode === k ? 'white' : C.text }}>{name}</button>
              ))}
            </div>
            {cats.length > 1 && (
              <Scroller style={{ gap: 6, marginTop: 14 }}>
                {cats.map(c => (
                  <button key={c.id} aria-pressed={cat === c.id} onClick={() => setCat(cat === c.id ? null : c.id)} style={{ ...plain, width: 86, flexShrink: 0, textAlign: 'center' }}>
                    <span aria-hidden style={{ display: 'grid', placeItems: 'center', width: 60, height: 60, margin: '0 auto 6px', borderRadius: 22, fontSize: 30, background: cat === c.id ? FILL : SOFT }}>{c.icon}</span>
                    <span style={{ display: 'block', fontSize: 12.5, lineHeight: 1.2, fontWeight: cat === c.id ? 800 : 500, color: cat === c.id ? BRAND : C.text }}>{tr(c.name)}</span>
                  </button>
                ))}
              </Scroller>
            )}
            {kinds.length > 1 && <Scroller style={{ gap: 8, marginTop: 14 }}>{kinds.map(k => <Chip key={k} on={kind === k} onClick={() => setKind(kind === k ? null : k)}>{KIND_NAMES[k]}</Chip>)}</Scroller>}

            {error && <div style={{ textAlign: 'center', padding: 30 }}><p style={{ fontWeight: 600 }}>{error}</p><Btn style={{ width: 200 }} onClick={() => setTick(tick + 1)}>{tr('Reintentar')}</Btn></div>}
            {!error && !list && <div style={{ display: 'grid', placeItems: 'center', padding: 50 }}><Spinner /></div>}
            {featured.length > 0 && (
              <>
                <H>{tr('Destacados')}</H>
                <Scroller style={{ gap: 12 }}>{featured.map(r => <div key={r.id} style={{ width: 270, flexShrink: 0 }}><RestaurantCard r={r} mode={mode} onClick={() => open(r)} /></div>)}</Scroller>
              </>
            )}
            {list && shown.length > 0 && (
              <>
                <H>{query ? tr('Resultados') : tr('Cerca de ti')}</H>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(270px, 1fr))', gap: 16 }}>{shown.map(r => <RestaurantCard key={r.id} r={r} mode={mode} onClick={() => open(r)} />)}</div>
              </>
            )}
            {list && !shown.length && !error && (
              <div style={{ textAlign: 'center', padding: '44px 16px', color: C.muted }}>
                <p style={{ fontSize: 17, fontWeight: 800, color: C.text, margin: 0 }}>{query || cat || kind ? tr('No hay nada con esa búsqueda') : mode === 'pickup' ? tr('No hay restaurantes para recoger cerca') : tr('Todavía no hay restaurantes que lleguen aquí')}</p>
                <p style={{ fontSize: 14, margin: '8px 0 0', lineHeight: 1.45 }}>{query || cat || kind ? tr('Prueba con otro plato o quita los filtros.') : tr('Estamos añadiendo más. Prueba con otra dirección.')}</p>
              </div>
            )}
          </div>
        </div>
      )}
      {count > 0 && address && <div style={{ padding: '8px 14px', background: C.card, borderTop: `1px solid ${C.line}` }}><Btn style={{ maxWidth: 560, margin: '0 auto', display: 'block' }} onClick={() => navigate('/comida/carrito')}>{tr('Ver carrito ({n}) · {r}', { n: count, r: cart.restaurant.name })}</Btn></div>}
      <ShopTabs />
      {sheet === 'list' && <Overlay title={tr('¿Dónde te lo llevamos?')} onClose={() => setSheet(null)}><Body><AddressList onPick={() => setSheet(null)} /></Body></Overlay>}
      {(sheet === 'new' || sheet === 'here') && <AddressForm locate={sheet === 'here'} onClose={() => setSheet(null)} />}
    </>
  );
}

const Scroller = ({ children, style }) => <div className="scroll-hide" style={{ display: 'flex', overflowX: 'auto', margin: '0 -14px', padding: '0 14px', ...style }}>{children}</div>;

function Welcome({ onHere, onSearch }) {
  return (
    <Center>
      <span aria-hidden style={{ fontSize: 64 }}>🛵</span>
      <p style={{ fontSize: 22, fontWeight: 800, margin: 0, color: C.text }}>{tr('¿Dónde te lo llevamos?')}</p>
      <p style={{ fontSize: 15, margin: 0, maxWidth: 320, lineHeight: 1.45, color: C.muted }}>{tr('Con tu dirección te enseñamos los restaurantes que reparten cerca de ti.')}</p>
      <div style={{ width: '100%', maxWidth: 320, display: 'grid', gap: 10 }}>
        <Btn onClick={onHere}>{tr('Usar mi ubicación')}</Btn>
        <Btn variant="ghost" onClick={onSearch}>{tr('Escribir mi dirección')}</Btn>
      </div>
    </Center>
  );
}

function RestaurantCard({ r, mode, onClick }) {
  const pickup = mode === 'pickup';
  const { boot } = useShop();
  const icon = boot.categories.find(c => r.categories.includes(c.id))?.icon || '🍽️';
  return (
    <button onClick={onClick} style={{ ...plain, display: 'block', width: '100%', background: C.card, borderRadius: 20, overflow: 'hidden', border: `1px solid ${C.line}` }}>
      <span style={{ display: 'block', position: 'relative', height: 132, background: SOFT }}>
        {r.cover ? <img src={deliveryUrl(r.cover)} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover', filter: r.open ? undefined : 'grayscale(1)', opacity: r.open ? 1 : 0.55 }} />
          : <span aria-hidden style={{ display: 'grid', placeItems: 'center', height: '100%', fontSize: 46, opacity: r.open ? 1 : 0.5 }}>{icon}</span>}
        {!r.open && <span style={{ position: 'absolute', left: 10, top: 10, background: 'rgba(15,23,42,.85)', color: 'white', borderRadius: 10, padding: '4px 10px', fontSize: 13, fontWeight: 700 }}>{closedText(r)}</span>}
        {r.offers[0] && <span style={{ position: 'absolute', right: 10, bottom: 10, maxWidth: r.logo ? 'calc(100% - 90px)' : 'calc(100% - 20px)', background: FILL, color: 'white', borderRadius: 10, padding: '4px 10px', fontSize: 13, fontWeight: 700, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{offerText({ ...r.offers[0], maxDiscount: null }, r)}</span>}
        {r.logo && <span style={{ position: 'absolute', left: 12, bottom: -18, border: `3px solid ${C.card}`, borderRadius: 16, background: C.card }}><Photo src={r.logo} size={48} radius={13} /></span>}
      </span>
      <span style={{ display: 'block', padding: r.logo ? '24px 14px 13px' : '12px 14px 13px' }}>
        <span style={{ display: 'flex', gap: 8, alignItems: 'baseline', fontSize: 16.5, fontWeight: 800 }}><span style={{ flex: 1, minWidth: 0 }}>{r.name}</span><Rating r={r} style={{ fontSize: 13.5, fontWeight: 400 }} /></span>
        <span style={{ display: 'block', fontSize: 13.5, color: C.muted, marginTop: 3 }}>
          {pickup ? tr('Listo en {n} min', { n: r.pickupMin }) : `${r.etaMin} min`} · {distance(r.km)}{pickup ? '' : ` · ${r.fee ? tr('Envío {p}', { p: price(r.fee, r) }) : tr('Envío gratis')}`}
        </span>
        {r.dishes?.length > 0 && <span style={{ display: 'block', fontSize: 13.5, marginTop: 5 }}>{r.dishes.join(', ')}</span>}
      </span>
    </button>
  );
}
