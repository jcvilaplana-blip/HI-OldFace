/**
 * RestaurantPage — carta de un restaurante y elección de plato con sus opciones.
 */
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import { useDeliveryStore } from '../../store/deliveryStore';
import { deliveryUrl } from '../../utils/deliveryApi';
import { useDeliveryLive } from '../../utils/deliveryLive';
import { tr } from '../../i18n';
import { Header, Btn, Center, Spinner, Overlay, Body, Photo, Note, Field, Confirm, inputStyle, plain, C, BRAND, SOFT, KIND_NAMES } from './ui.jsx';
import { useShop, post, price, distance, closedText, Stepper, DAYS, offerText } from './shared.jsx';
import { ALLERGEN_NAMES } from './MenuTab.jsx';
import { Rating, ReviewList } from './Reviews.jsx';

export default function RestaurantPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const { boot, address } = useShop();
  const cart = useDeliveryStore();
  const [r, setR] = useState(null);
  const [error, setError] = useState('');
  const [dish, setDish] = useState(null);
  const [swap, setSwap] = useState(null);        // plato que espera a que se confirme vaciar el otro carrito
  const [info, setInfo] = useState(false);
  const [opinions, setOpinions] = useState(false);
  const refs = useRef({});
  const load = useCallback(() => {
    setError('');
    post(`/restaurants/${id}`, address ? { lat: address.lat, lng: address.lng } : {}).then(d => setR(d.restaurant)).catch(e => setError(e.message));
  }, [id, address?.id, address?.lat, address?.lng]);
  useEffect(load, [load]);
  // Si el restaurante agota un plato, cambia un precio o se pone en pausa, se ve al momento
  const wait = useRef(null);
  useDeliveryLive((what, e) => {
    if (what !== 'restaurant' || e.id !== Number(id)) return;
    clearTimeout(wait.current);
    wait.current = setTimeout(load, 800 + Math.random() * 1500);
  }, Number(id));
  useEffect(() => () => clearTimeout(wait.current), []);
  const back = () => (window.history.state?.idx > 0 ? navigate(-1) : navigate('/comida', { replace: true }));

  if (!r) return <><Header title={tr('Restaurante')} onBack={back} /><Center>{error ? <><p style={{ fontWeight: 600, margin: 0 }}>{error}</p><Btn style={{ width: 220 }} onClick={load}>{tr('Reintentar')}</Btn></> : <Spinner />}</Center></>;

  const mine = cart.restaurant?.id === r.id, count = mine ? cart.items.reduce((n, i) => n + i.qty, 0) : 0;
  const sum = mine ? cart.items.reduce((n, i) => n + i.unit * i.qty, 0) : 0;
  const inCart = (pid) => (mine ? cart.items.filter(i => i.productId === pid).reduce((n, i) => n + i.qty, 0) : 0);
  const add = (item) => {
    setDish(null);
    if (cart.restaurant && !mine && cart.items.length) setSwap(item); else cart.add(r, item);
  };
  return (
    <>
      <Header title={r.name} onBack={back} right={<button onClick={() => setInfo(true)} style={{ ...plain, fontWeight: 700, fontSize: 14, padding: 8 }}>{tr('Información')}</button>} />
      <div style={{ flex: 1, minHeight: 0, overflowY: 'auto' }}>
        {r.cover && <img src={deliveryUrl(r.cover)} alt="" style={{ width: '100%', height: 'clamp(150px, 26vw, 260px)', objectFit: 'cover', display: 'block' }} />}
        <div style={{ maxWidth: 1080, margin: '0 auto', padding: '14px 14px 0' }}>
          <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
            <Photo src={r.logo} size={64} radius={18} icon={boot.categories.find(c => r.categories.includes(c.id))?.icon} />
            <div style={{ minWidth: 0 }}>
              <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0, lineHeight: 1.15 }}>{r.name}</h1>
              <p style={{ fontSize: 14, color: C.muted, margin: '4px 0 0' }}>{KIND_NAMES[r.kind]} · {r.etaMin} min{r.km !== null ? ` · ${distance(r.km)}` : ''}</p>
              {r.reviews > 0 && <button onClick={() => setOpinions(true)} style={{ ...plain, fontSize: 14.5, padding: '6px 0 0' }}><Rating r={r} /> <span style={{ color: BRAND, fontWeight: 700 }}>{tr('Ver opiniones')}</span></button>}
            </div>
          </div>
          {r.description && <p style={{ fontSize: 14.5, margin: '12px 0 0', lineHeight: 1.45 }}>{r.description}</p>}
          <p style={{ fontSize: 14, color: C.muted, margin: '8px 0 12px' }}>
            {[r.fee !== null && (r.fee ? tr('Envío {p}', { p: price(r.fee, r) }) : tr('Envío gratis')), r.minOrder > 0 && tr('Pedido mínimo {p}', { p: price(r.minOrder, r) }), r.pickup && tr('Se puede recoger')].filter(Boolean).join(' · ')}
          </p>
          {r.offers.map(o => <p key={JSON.stringify(o)} style={{ display: 'flex', gap: 10, margin: '0 0 10px', padding: '11px 14px', borderRadius: 14, background: SOFT, fontSize: 14.5, fontWeight: 700 }}><span aria-hidden>🏷️</span>{offerText(o, r)}</p>)}
          {!r.open && <Note><b>{closedText(r)}.</b> {tr('Puedes preparar tu carrito y pedir cuando abra.')}</Note>}
          {address && !r.delivers && <Note>{r.pickup ? tr('No reparte en tu dirección, pero puedes recoger el pedido en el local.') : tr('No reparte en tu dirección.')}</Note>}
        </div>
        {r.menu.length > 1 && (
          <div className="scroll-hide" style={{ position: 'sticky', top: 0, zIndex: 2, background: C.bg, borderBottom: `1px solid ${C.line}`, overflowX: 'auto' }}>
            <div style={{ display: 'flex', gap: 4, maxWidth: 1080, margin: '0 auto', padding: '0 8px' }}>
              {r.menu.map(s => <button key={s.id} onClick={() => refs.current[s.id]?.scrollIntoView({ behavior: 'smooth', block: 'start' })} style={{ ...plain, padding: '13px 10px', fontWeight: 700, fontSize: 14.5, whiteSpace: 'nowrap', color: BRAND }}>{s.name}</button>)}
            </div>
          </div>
        )}
        <div style={{ maxWidth: 1080, margin: '0 auto', padding: '4px 14px 30px' }}>
          {r.menu.map(s => (
            <section key={s.id} ref={el => { refs.current[s.id] = el; }} style={{ scrollMarginTop: 48 }}>
              <h2 style={{ fontSize: 18, fontWeight: 800, margin: '20px 2px 10px' }}>{s.name}</h2>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(300px, 1fr))', gap: 10 }}>
                {s.products.map(p => (
                  <button key={p.id} disabled={!p.available} onClick={() => setDish(p)} style={{ ...plain, display: 'flex', gap: 12, background: C.card, border: `1px solid ${inCart(p.id) ? BRAND : C.line}`, borderRadius: 18, padding: 12, opacity: p.available ? 1 : 0.55 }}>
                    <span style={{ flex: 1, minWidth: 0 }}>
                      <span style={{ display: 'block', fontSize: 15.5, fontWeight: 700 }}>{inCart(p.id) > 0 && <span style={{ color: BRAND }}>{inCart(p.id)}× </span>}{p.name}</span>
                      {p.description && <span style={{ fontSize: 13.5, color: C.muted, lineHeight: 1.35, marginTop: 3, display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>{p.description}</span>}
                      <span style={{ display: 'block', fontSize: 15, fontWeight: 600, marginTop: 6 }}>{p.available ? <FromPrice p={p} r={r} /> : tr('Agotado')}</span>
                    </span>
                    {p.photo && <Photo src={p.photo} size={88} />}
                  </button>
                ))}
              </div>
            </section>
          ))}
        </div>
      </div>
      {count > 0 && (
        <div style={{ background: C.card, borderTop: `1px solid ${C.line}`, padding: '10px 14px calc(var(--sab) + 10px)' }}>
          <Btn style={{ maxWidth: 560, margin: '0 auto', display: 'block' }} onClick={() => navigate('/comida/carrito')}>{tr('Ver carrito ({n}) · {r}', { n: count, r: price(sum, r) })}</Btn>
        </div>
      )}
      {dish && <DishSheet p={dish} r={r} onClose={() => setDish(null)} onAdd={add} />}
      {opinions && <Overlay title={tr('Opiniones')} onClose={() => setOpinions(false)}><Body><ReviewList url={`/shop/restaurants/${r.id}/reviews`} name={r.name} /></Body></Overlay>}
      {info && <InfoSheet r={r} onClose={() => setInfo(false)} />}
      {swap && <Confirm text={tr('Tu carrito tiene platos de "{n}". ¿Lo vacías y empiezas uno nuevo aquí?', { n: cart.restaurant.name })} yes={tr('Vaciar')} onClose={() => setSwap(null)} onYes={() => cart.add(r, swap)} />}
    </>
  );
}
/** "Desde" cuando el precio depende de una opción obligatoria (tamaños) */
function FromPrice({ p, r }) {
  const extra = p.groups.filter(g => g.min > 0).reduce((s, g) => s + g.options.map(o => o.price).sort((a, b) => a - b).slice(0, g.min).reduce((x, y) => x + y, 0), 0);
  const varies = p.groups.some(g => g.min > 0 && new Set(g.options.map(o => o.price)).size > 1);
  return varies ? tr('Desde {p}', { p: price(p.price + extra, r) }) : price(p.price + extra, r);
}

/** Fotos de un plato: se pasan con el dedo (o con las flechas en el ordenador) */
function Gallery({ photos, name }) {
  const ref = useRef(null);
  const [at, setAt] = useState(0);
  if (!photos.length) return null;
  const go = (i) => ref.current.scrollTo({ left: i * ref.current.clientWidth, behavior: 'smooth' });
  const arrow = (side) => ({ ...plain, position: 'absolute', top: 'calc(50% - 20px)', [side]: 10, width: 40, height: 40, borderRadius: '50%', background: 'rgba(15,23,42,.72)', color: 'white', fontSize: 20, textAlign: 'center' });
  return (
    <div style={{ position: 'relative', marginBottom: 14 }}>
      <div ref={ref} className="scroll-hide" onScroll={e => setAt(Math.round(e.currentTarget.scrollLeft / e.currentTarget.clientWidth))} style={{ display: 'flex', overflowX: 'auto', scrollSnapType: 'x mandatory', borderRadius: 20 }}>
        {photos.map((src, i) => <img key={src} src={deliveryUrl(src)} alt={photos.length > 1 ? `${name} (${i + 1}/${photos.length})` : name} style={{ width: '100%', flexShrink: 0, height: 'clamp(220px, 60vw, 320px)', objectFit: 'cover', display: 'block', scrollSnapAlign: 'start' }} />)}
      </div>
      {photos.length > 1 && (
        <>
          {at > 0 && <button aria-label={tr('Foto anterior')} onClick={() => go(at - 1)} style={arrow('left')}>‹</button>}
          {at < photos.length - 1 && <button aria-label={tr('Foto siguiente')} onClick={() => go(at + 1)} style={arrow('right')}>›</button>}
          <span style={{ position: 'absolute', right: 12, bottom: 12, background: 'rgba(15,23,42,.72)', color: 'white', borderRadius: 12, padding: '3px 10px', fontSize: 13, fontWeight: 700 }}>{at + 1}/{photos.length}</span>
        </>
      )}
    </div>
  );
}

function DishSheet({ p, r, onClose, onAdd }) {
  const [sel, setSel] = useState({});       // grupo → [ids]
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const [tried, setTried] = useState(false);
  const refs = useRef({});
  const missing = p.groups.find(g => (sel[g.id]?.length || 0) < g.min);
  const options = p.groups.flatMap(g => g.options.filter(o => sel[g.id]?.includes(o.id)).map(o => ({ id: o.id, name: o.name, price: o.price })));
  const unit = p.price + options.reduce((s, o) => s + o.price, 0);
  const toggle = (g, id) => {
    const cur = sel[g.id] || [];
    let next = cur.includes(id) ? cur.filter(x => x !== id) : [...cur, id];
    if (g.max === 1) next = cur.includes(id) && g.min === 0 ? [] : [id];
    if (next.length <= g.max) setSel({ ...sel, [g.id]: next });
  };
  const add = () => {
    if (missing) { setTried(true); refs.current[missing.id]?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    onAdd({ productId: p.id, name: p.name, photo: p.photo, qty, unit, options, note: note.trim() || null });
  };
  return (
    <Overlay title={p.name} onClose={onClose} footer={(
      <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}><Stepper qty={qty} onChange={setQty} /><Btn onClick={add}>{tr('Añadir · {p}', { p: price(unit * qty, r) })}</Btn></div>
    )}>
      <Body>
        <Gallery photos={p.photos} name={p.name} />
        {p.description && <p style={{ fontSize: 15, lineHeight: 1.5, margin: '0 0 8px' }}>{p.description}</p>}
        {p.allergens.length > 0 && <p style={{ fontSize: 13.5, color: C.muted, margin: '0 0 8px', lineHeight: 1.45 }}><b>{tr('Alérgenos')}:</b> {p.allergens.map(x => ALLERGEN_NAMES[x] || x).join(', ')}</p>}
        {p.groups.map(g => {
          const bad = tried && (sel[g.id]?.length || 0) < g.min, full = (sel[g.id]?.length || 0) >= g.max && g.max > 1;
          return (
            <fieldset key={g.id} ref={el => { refs.current[g.id] = el; }} style={{ border: `1.5px solid ${bad ? C.danger : C.line}`, background: C.card, borderRadius: 18, margin: '14px 0 0', padding: '12px 14px 4px', minWidth: 0 }}>
              <legend style={{ float: 'left', width: '100%', padding: 0, marginBottom: 6 }}>
                <span style={{ fontWeight: 800, fontSize: 15.5 }}>{g.name}</span>
                <span style={{ fontSize: 13, color: bad ? C.danger : C.muted, marginLeft: 8, fontWeight: bad ? 700 : 400 }}>{[g.min ? tr('Obligatorio') : tr('Opcional'), g.max > 1 ? tr('Elige hasta {n}', { n: g.max }) : tr('Elige 1')].join(' · ')}</span>
              </legend>
              {g.options.map(o => {
                const on = !!sel[g.id]?.includes(o.id), off = full && !on;
                return (
                  <label key={o.id} style={{ clear: 'both', display: 'flex', alignItems: 'center', gap: 12, padding: '11px 0', borderTop: `1px solid ${C.line}`, cursor: 'pointer', opacity: off ? 0.45 : 1 }}>
                    <input type="checkbox" checked={on} disabled={off} onChange={() => toggle(g, o.id)} style={{ width: 20, height: 20, accentColor: BRAND, flexShrink: 0 }} />
                    <span style={{ flex: 1, fontSize: 15 }}>{o.name}</span>
                    {o.price > 0 && <span style={{ fontSize: 14, color: C.muted }}>+ {price(o.price, r)}</span>}
                  </label>
                );
              })}
            </fieldset>
          );
        })}
        <div style={{ marginTop: 18 }}><Field label={tr('Nota para la cocina (opcional)')}><input style={inputStyle} value={note} maxLength={140} placeholder={tr('Sin cebolla, poco hecho…')} onChange={e => setNote(e.target.value)} /></Field></div>
      </Body>
    </Overlay>
  );
}

function InfoSheet({ r, onClose }) {
  return (
    <Overlay title={tr('Información')} onClose={onClose}>
      <Body>
        <p style={{ fontSize: 15, margin: '0 0 4px', fontWeight: 700 }}>{tr('Dirección')}</p>
        <p style={{ fontSize: 15, margin: '0 0 18px' }}>{[r.address, r.city].filter(Boolean).join(', ')}</p>
        <p style={{ fontSize: 15, margin: '0 0 6px', fontWeight: 700 }}>{tr('Horario')}</p>
        {DAYS.map((d, i) => {
          const h = r.hours.filter(x => x.day === i);
          return <div key={d} style={{ display: 'flex', justifyContent: 'space-between', padding: '7px 10px', fontSize: 15, background: i % 2 ? 'none' : SOFT, borderRadius: 10 }}><span style={{ textTransform: 'capitalize' }}>{d}</span><span>{h.length ? h.map(x => `${x.open}–${x.close}`).join(', ') : tr('Cerrado')}</span></div>;
        })}
      </Body>
    </Overlay>
  );
}
