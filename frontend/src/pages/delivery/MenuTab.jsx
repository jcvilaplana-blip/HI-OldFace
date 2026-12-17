/**
 * MenuTab — la carta: secciones, platos y menús (con extras y opciones a elegir), orden, agotados.
 */
import React, { useState } from 'react';
import { money, parseMoney, centsToText, uploadPhoto } from '../../utils/deliveryApi';
import { tr } from '../../i18n';
import { Body, Btn, Card, Field, Err, Photo, Toggle, Chip, Overlay, Confirm, FileButton, inputStyle, plain, C, BRAND, SOFT } from './ui.jsx';

export const ALLERGEN_NAMES = {
  gluten: tr('Gluten'), crustaceos: tr('Crustáceos'), huevos: tr('Huevos'), pescado: tr('Pescado'), cacahuetes: tr('Cacahuetes'), soja: tr('Soja'), lacteos: tr('Lácteos'),
  frutos_cascara: tr('Frutos de cáscara'), apio: tr('Apio'), mostaza: tr('Mostaza'), sesamo: tr('Sésamo'), sulfitos: tr('Sulfitos'), altramuces: tr('Altramuces'), moluscos: tr('Moluscos'),
};
const small = { ...plain, color: BRAND, fontWeight: 700, fontSize: 14, padding: '8px 6px' };
const Arrow = ({ up, onClick, disabled, label }) => (
  <button onClick={onClick} disabled={disabled} aria-label={label} style={{ ...plain, width: 34, height: 34, textAlign: 'center', color: C.muted, opacity: disabled ? 0.25 : 1 }}>{up ? '▲' : '▼'}</button>
);
const moved = (ids, i, d) => { const x = [...ids]; [x[i], x[i + d]] = [x[i + d], x[i]]; return x; };

export default function MenuTab({ r, boot, call, currency }) {
  const [section, setSection] = useState(null);   // { id?, name } que se está creando o cambiando
  const [product, setProduct] = useState(null);   // plato abierto en el editor
  const [ask, setAsk] = useState(null);
  const [busy, setBusy] = useState(false);
  const lock = async (fn) => { if (busy) return; setBusy(true); try { await fn(); } finally { setBusy(false); } };
  const ids = r.menu.map(s => s.id);
  const saveSection = () => lock(async () => {
    const ok = section.id ? await call(`/sections/${section.id}`, 'PUT', { name: section.name }) : await call('/sections', 'POST', { name: section.name });
    if (ok) setSection(null);
  });
  const sectionForm = section && (
    <Card style={{ marginBottom: 12 }}>
      <Field label={tr('Nombre de la sección')}>
        <input style={inputStyle} autoFocus value={section.name} maxLength={60} placeholder={tr('Entrantes, Hamburguesas, Postres…')} onChange={e => setSection({ ...section, name: e.target.value })}
          onKeyDown={e => { if (e.key === 'Enter' && section.name.trim()) saveSection(); }} />
      </Field>
      <div style={{ display: 'flex', gap: 10 }}>
        <Btn variant="soft" onClick={() => setSection(null)}>{tr('Cancelar')}</Btn>
        <Btn disabled={busy || !section.name.trim()} onClick={saveSection}>{tr('Guardar')}</Btn>
      </div>
    </Card>
  );
  return (
    <Body max={820}>
      {!r.menu.length && !section && (
        <div style={{ textAlign: 'center', padding: '26px 10px 18px' }}>
          <p style={{ fontSize: 18, fontWeight: 800, margin: 0 }}>{tr('Empieza tu carta')}</p>
          <p style={{ color: C.muted, fontSize: 14, margin: '6px 0 0', lineHeight: 1.45 }}>{tr('Crea una sección, por ejemplo "Entrantes", y añade dentro tus platos.')}</p>
        </div>
      )}
      {r.menu.map((s, i) => (
        <section key={s.id} style={{ marginBottom: 22 }}>
          {section?.id === s.id ? sectionForm : (
            <div style={{ display: 'flex', alignItems: 'center', gap: 2, marginBottom: 8 }}>
              <h2 style={{ fontSize: 17, fontWeight: 800, margin: 0, flex: 1, minWidth: 0 }}>{s.name}</h2>
              {r.menu.length > 1 && <><Arrow up label={tr('Subir')} disabled={busy || !i} onClick={() => lock(() => call('/sections-order', 'PUT', { ids: moved(ids, i, -1) }))} />
                <Arrow label={tr('Bajar')} disabled={busy || i === ids.length - 1} onClick={() => lock(() => call('/sections-order', 'PUT', { ids: moved(ids, i, 1) }))} /></>}
              <button style={small} onClick={() => setSection({ id: s.id, name: s.name })}>{tr('Cambiar')}</button>
              <button style={{ ...small, color: C.danger }} onClick={() => setAsk({ text: tr('¿Borrar "{n}" y sus {c} platos?', { n: s.name, c: s.products.length }), run: () => call(`/sections/${s.id}`, 'DELETE') })}>{tr('Borrar')}</button>
            </div>
          )}
          <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 18, overflow: 'hidden' }}>
            {s.products.map((p, j) => (
              <div key={p.id} style={{ display: 'flex', alignItems: 'center', gap: 4, padding: '10px 8px 10px 12px', borderBottom: `1px solid ${C.line}` }}>
                <button onClick={() => setProduct(p)} style={{ ...plain, flex: 1, minWidth: 0, display: 'flex', gap: 12, alignItems: 'center', opacity: p.available ? 1 : 0.55 }}>
                  <Photo src={p.photo} size={58} icon={p.kind === 'menu' ? '🍱' : '🍽️'} />
                  <span style={{ minWidth: 0 }}>
                    <span style={{ display: 'block', fontWeight: 700, fontSize: 15 }}>{p.name}</span>
                    {p.description && <span style={{ display: 'block', fontSize: 13, color: C.muted, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{p.description}</span>}
                    <span style={{ display: 'block', fontSize: 14, marginTop: 2 }}>{p.available ? money(p.price, currency) : tr('Agotado')}{p.kind === 'menu' ? ` · ${tr('Menú')}` : ''}</span>
                  </span>
                </button>
                {s.products.length > 1 && (
                  <span style={{ display: 'flex', flexDirection: 'column' }}>
                    <Arrow up label={tr('Subir')} disabled={busy || !j} onClick={() => lock(() => call(`/sections/${s.id}/products-order`, 'PUT', { ids: moved(s.products.map(x => x.id), j, -1) }))} />
                    <Arrow label={tr('Bajar')} disabled={busy || j === s.products.length - 1} onClick={() => lock(() => call(`/sections/${s.id}/products-order`, 'PUT', { ids: moved(s.products.map(x => x.id), j, 1) }))} />
                  </span>
                )}
                <button disabled={busy} onClick={() => lock(() => call(`/products/${p.id}/available`, 'PUT', { available: !p.available }))} style={{ ...small, color: p.available ? C.muted : C.ok }}>{p.available ? tr('Agotar') : tr('Activar')}</button>
              </div>
            ))}
            <div style={{ display: 'flex' }}>
              <button style={{ ...small, padding: 14, flex: 1, textAlign: 'center' }} onClick={() => setProduct({ sectionId: s.id, kind: 'dish' })}>＋ {tr('Plato')}</button>
              <button style={{ ...small, padding: 14, flex: 1, textAlign: 'center', borderLeft: `1px solid ${C.line}` }} onClick={() => setProduct({ sectionId: s.id, kind: 'menu' })}>＋ {tr('Menú')}</button>
            </div>
          </div>
        </section>
      ))}
      {section && !section.id ? sectionForm : <Btn variant="ghost" onClick={() => setSection({ name: '' })}>＋ {tr('Nueva sección')}</Btn>}
      {product && <ProductEditor r={r} boot={boot} call={call} currency={currency} product={product} onClose={() => setProduct(null)} />}
      {ask && <Confirm text={ask.text} yes={tr('Borrar')} onYes={ask.run} onClose={() => setAsk(null)} />}
    </Body>
  );
}

// ── Editor de plato o menú ───────────────────────────────────────────────────
const newOption = () => ({ name: '', price: '' });
function ProductEditor({ r, boot, call, currency, product, onClose }) {
  const isMenu = product.kind === 'menu';
  const [f, setF] = useState(() => ({
    sectionId: product.sectionId, name: product.name || '', description: product.description || '', price: centsToText(product.price), photos: product.photos || [],
    allergens: product.allergens || [], available: product.available ?? true,
    groups: product.groups ? product.groups.map(g => ({ ...g, options: g.options.map(o => ({ ...o, price: centsToText(o.price) })) }))
      : isMenu ? [{ name: tr('Primer plato'), min: 1, max: 1, options: [newOption()] }, { name: tr('Segundo plato'), min: 1, max: 1, options: [newOption()] }, { name: tr('Bebida'), min: 1, max: 1, options: [newOption()] }] : [],
  }));
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [ask, setAsk] = useState(false);
  const [dirty, setDirty] = useState(false);
  const set = (o) => { setDirty(true); setF(x => ({ ...x, ...o })); };
  const setGroup = (i, o) => set({ groups: f.groups.map((g, k) => (k === i ? { ...g, ...o } : g)) });
  const close = () => (dirty ? setAsk('close') : onClose());

  const maxPhotos = boot.limits.photos;
  const addPhotos = async (files) => {
    setBusy('photo'); setError('');
    const photos = [...f.photos];
    try { for (const file of files.slice(0, maxPhotos - photos.length)) { photos.push(await uploadPhoto(r.id, file)); set({ photos: [...photos] }); } } catch (e) { setError(e.message); }
    if (files.length > maxPhotos - f.photos.length) setError(tr('Máximo {n} fotos por plato', { n: maxPhotos }));
    setBusy('');
  };
  const without = (i) => f.photos.filter((_, k) => k !== i);
  const save = async () => {
    const price = f.price.trim() ? parseMoney(f.price) : 0;
    if (!f.name.trim()) return setError(tr('Escribe el nombre del plato'));
    if (Number.isNaN(price)) return setError(tr('El precio no es válido. Escríbelo así: 8,50'));
    const groups = [];
    for (const g of f.groups) {
      const options = [];
      for (const o of g.options) {
        if (!o.name.trim() && !o.price.trim()) continue;   // fila vacía
        const p = o.price.trim() ? parseMoney(o.price) : 0;
        if (Number.isNaN(p)) return setError(tr('El precio de "{n}" no es válido', { n: o.name }));
        options.push({ ...(o.id ? { id: o.id } : {}), name: o.name, price: p });
      }
      if (!options.length) return setError(tr('Añade al menos una opción en "{n}"', { n: g.name || tr('Sin nombre') }));
      const max = Math.min(g.max, options.length);
      groups.push({ ...(g.id ? { id: g.id } : {}), name: g.name, options, max, min: Math.min(g.min, max) });
    }
    setBusy('save'); setError('');
    const body = { sectionId: f.sectionId, kind: product.kind, name: f.name, description: f.description, price, photos: f.photos, allergens: f.allergens, available: f.available, groups };
    const ok = product.id ? await call(`/products/${product.id}`, 'PUT', body, tr('Guardado')) : await call('/products', 'POST', body, tr('Añadido a tu carta'));
    setBusy('');
    if (ok) onClose();
    return undefined;
  };
  const label = { fontSize: 12, fontWeight: 800, color: C.muted, margin: '18px 0 8px' };
  return (
    <Overlay title={product.id ? f.name || product.name : isMenu ? tr('Nuevo menú') : tr('Nuevo plato')} onClose={close}
      footer={<><Err>{error}</Err><Btn onClick={save} disabled={!!busy}>{busy === 'save' ? tr('Guardando…') : tr('Guardar')}</Btn></>}>
      <Body>
        <p style={{ fontSize: 16, fontWeight: 800, margin: '0 0 4px' }}>{isMenu ? tr('Fotos del menú') : tr('Fotos del plato')}</p>
        <p style={{ fontSize: 13.5, color: C.muted, margin: '0 0 12px', lineHeight: 1.45 }}>{tr('Hasta {n}. La primera es la que se ve en la carta.', { n: maxPhotos })}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 12, marginBottom: 18 }}>
          {f.photos.map((src, i) => (
            <div key={src} style={{ width: 96 }}>
              <div style={{ position: 'relative' }}>
                <Photo src={src} size={96} radius={18} />
                <button aria-label={tr('Quitar foto {n}', { n: i + 1 })} disabled={!!busy} onClick={() => set({ photos: without(i) })}
                  style={{ ...plain, position: 'absolute', top: 4, right: 4, width: 30, height: 30, borderRadius: '50%', background: 'rgba(15,23,42,.72)', color: 'white', textAlign: 'center', fontSize: 14 }}>✕</button>
              </div>
              {i ? <button style={{ ...small, fontSize: 12.5, width: '100%', textAlign: 'center' }} disabled={!!busy} onClick={() => set({ photos: [src, ...without(i)] })}>{tr('Poner primera')}</button>
                : <span style={{ display: 'block', textAlign: 'center', fontSize: 12.5, color: C.muted, padding: '8px 0' }}>{tr('Principal')}</span>}
            </div>
          ))}
          {f.photos.length < maxPhotos && (
            <FileButton multiple onFile={addPhotos} disabled={!!busy} style={{ width: 96, height: 96, borderRadius: 18, border: `1.5px dashed ${BRAND}`, background: SOFT, color: BRAND, fontWeight: 700, fontSize: 13, textAlign: 'center' }}>
              <span aria-hidden style={{ display: 'block', fontSize: 24 }}>📷</span>{busy === 'photo' ? tr('Subiendo…') : tr('Añadir fotos')}
            </FileButton>
          )}
        </div>
        <Field label={tr('Nombre')}><input style={inputStyle} value={f.name} maxLength={80} onChange={e => set({ name: e.target.value })} /></Field>
        <Field label={tr('Descripción')}><textarea style={{ ...inputStyle, resize: 'vertical' }} rows={3} value={f.description} maxLength={400} onChange={e => set({ description: e.target.value })} /></Field>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <Field label={`${tr('Precio')} (${currency})`}><input style={inputStyle} inputMode="decimal" value={f.price} placeholder="0,00" onChange={e => set({ price: e.target.value })} /></Field>
          <Field label={tr('Sección')}>
            <select style={inputStyle} value={f.sectionId} onChange={e => set({ sectionId: Number(e.target.value) })}>{r.menu.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          </Field>
        </div>

        <p style={{ fontSize: 16, fontWeight: 800, margin: '18px 0 4px' }}>{isMenu ? tr('Qué puede elegir el cliente') : tr('Extras y opciones')}</p>
        <p style={{ fontSize: 13.5, color: C.muted, margin: '0 0 12px', lineHeight: 1.45 }}>
          {isMenu ? tr('El precio del menú es fijo. Si un plato lleva suplemento, ponlo a su lado.') : tr('Por ejemplo: tamaño, punto de la carne o ingredientes extra.')}
        </p>
        {f.groups.map((g, i) => <Group key={g.id || `n${i}`} g={g} onChange={o => setGroup(i, o)} onRemove={() => set({ groups: f.groups.filter((_, k) => k !== i) })} />)}
        {f.groups.length < boot.limits.groups && <Btn variant="soft" onClick={() => set({ groups: [...f.groups, { name: '', min: isMenu ? 1 : 0, max: 1, options: [newOption()] }] })}>＋ {tr('Añadir grupo de opciones')}</Btn>}

        <p style={label}>{tr('Alérgenos')}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {boot.allergens.map(x => {
            const on = f.allergens.includes(x);
            return <Chip key={x} on={on} onClick={() => set({ allergens: on ? f.allergens.filter(y => y !== x) : [...f.allergens, x] })}>{ALLERGEN_NAMES[x] || x}</Chip>;
          })}
        </div>
        <div style={{ marginTop: 14 }}><Toggle on={f.available} onChange={v => set({ available: v })} label={tr('Disponible')} help={tr('Si lo apagas, sale como agotado')} /></div>
        {product.id && <Btn variant="danger" style={{ marginTop: 18 }} onClick={() => setAsk('delete')}>{tr('Borrar de la carta')}</Btn>}
      </Body>
      {ask === 'delete' && <Confirm text={tr('¿Borrar "{n}" de tu carta?', { n: product.name })} yes={tr('Borrar')} onClose={() => setAsk(false)} onYes={async () => { if (await call(`/products/${product.id}`, 'DELETE')) onClose(); }} />}
      {ask === 'close' && <Confirm text={tr('¿Salir sin guardar los cambios?')} yes={tr('Salir')} onClose={() => setAsk(false)} onYes={onClose} />}
    </Overlay>
  );
}

function Group({ g, onChange, onRemove }) {
  const setOption = (i, o) => onChange({ options: g.options.map((x, k) => (k === i ? { ...x, ...o } : x)) });
  const sel = { ...inputStyle, padding: '9px 10px' };
  return (
    <div style={{ background: C.card, border: `1px solid ${C.line}`, borderRadius: 16, padding: 12, marginBottom: 12 }}>
      <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
        <input style={{ ...inputStyle, fontWeight: 700 }} aria-label={tr('Nombre del grupo')} placeholder={tr('Nombre del grupo (p. ej. Tamaño)')} value={g.name} maxLength={60} onChange={e => onChange({ name: e.target.value })} />
        <button onClick={onRemove} style={{ ...small, color: C.danger }}>{tr('Quitar')}</button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10, marginBottom: 10 }}>
        <select style={sel} aria-label={tr('¿Obligatorio?')} value={g.min > 0 ? 1 : 0} onChange={e => onChange({ min: Number(e.target.value) })}>
          <option value={1}>{tr('Obligatorio')}</option><option value={0}>{tr('Opcional')}</option>
        </select>
        <select style={sel} aria-label={tr('Cuántas puede elegir')} value={g.max} onChange={e => onChange({ max: Number(e.target.value), min: Math.min(g.min, Number(e.target.value)) })}>
          {Array.from({ length: Math.max(g.options.length, g.max, 1) }, (_, i) => i + 1).map(n => <option key={n} value={n}>{n === 1 ? tr('Elige 1') : tr('Elige hasta {n}', { n })}</option>)}
        </select>
      </div>
      {g.options.map((o, i) => (
        <div key={o.id || `n${i}`} style={{ display: 'flex', gap: 8, marginBottom: 8 }}>
          <input style={{ ...inputStyle, flex: 1, minWidth: 0 }} aria-label={tr('Opción')} placeholder={tr('Opción')} value={o.name} maxLength={80} onChange={e => setOption(i, { name: e.target.value })} />
          <input style={{ ...inputStyle, width: 88 }} aria-label={tr('Suplemento')} inputMode="decimal" placeholder="+ 0,00" value={o.price} onChange={e => setOption(i, { price: e.target.value })} />
          <button aria-label={tr('Quitar opción')} disabled={g.options.length === 1} onClick={() => onChange({ options: g.options.filter((_, k) => k !== i) })}
            style={{ ...plain, width: 36, textAlign: 'center', color: C.muted, fontSize: 18, opacity: g.options.length === 1 ? 0.3 : 1, background: SOFT, borderRadius: 10 }}>✕</button>
        </div>
      ))}
      {g.options.length < 40 && <button style={small} onClick={() => onChange({ options: [...g.options, newOption()] })}>＋ {tr('Opción')}</button>}
    </div>
  );
}
