/**
 * Ubicación en Social (2026-12-17).
 *   · ZonePicker: hoja para elegir país → provincia o estado → municipio, o "Usar mi ubicación". En Publicar, dónde se verá la
 *     publicación (o "Todo el mundo"); en Administrar canal → Mi zona, dónde estoy yo.
 *   · ZoneBanner: aviso para quien no tiene zona (no ve lo publicado solo para su país, provincia o municipio).
 * Se pinta en <body>: dentro de Publicar (zIndex 55) la barra de abajo taparía el botón.
 */
import React, { useState, useEffect } from 'react';
import { createPortal } from 'react-dom';
import * as api from '../utils/social';
import { Icon, Sheet, PrimaryBtn } from './SocialUI.jsx';
import { tr, LOCALE } from '../i18n';

const keep = (z) => (z ? { cc: z.cc, region: z.region || null, city: z.city || null } : null);

export function ZonePicker({ S, title, value, allowWorld, onPick, onClose }) {
  const [zone, setZone] = useState(() => keep(value));
  const [countries, setCountries] = useState([]);
  const [regions, setRegions] = useState([]);
  const [cityText, setCityText] = useState(value?.city?.name || '');
  const [found, setFound] = useState(null);            // municipios que coinciden (null: sin buscar)
  const [gps, setGps] = useState(false);               // ¿la zona es la del GPS, sin cambios?
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    api.zoneCountries().then(list => setCountries(list.map(c => ({ ...c, name: api.countryName(c.cc) })).sort((a, b) => a.name.localeCompare(b.name, LOCALE))))
      .catch(e => setError(e.message));
  }, []);
  const cc = zone?.cc, regionId = zone?.region?.id;
  useEffect(() => {
    setRegions([]);
    if (!cc) return undefined;
    let live = true;
    api.zoneRegions(cc).then(r => live && setRegions(r)).catch(e => live && setError(e.message));
    return () => { live = false; };
  }, [cc]);
  // Municipio: se busca al escribir
  const chosenCity = zone?.city?.name;
  useEffect(() => {
    setFound(null);
    const q = cityText.trim();
    if (!regionId || q.length < 2 || q === chosenCity) return undefined;
    let live = true;
    const t = setTimeout(() => api.zoneCities(regionId, q).then(c => { if (live) { setFound(c); setError(''); } }).catch(e => live && setError(e.message)), 350);
    return () => { live = false; clearTimeout(t); };
  }, [cityText, regionId, chosenCity]);

  const locate = async () => {
    setBusy(true); setError('');
    try {
      const z = await api.locateZone();
      setZone(keep(z)); setCityText(z.city?.name || ''); setGps(true);
    } catch (e) { setError(e.message); } finally { setBusy(false); }
  };
  const pending = !!cityText.trim() && !zone?.city;     // ha escrito un municipio pero no lo ha elegido de la lista
  const field = { width: '100%', boxSizing: 'border-box', padding: '12px 14px', borderRadius: 12, border: `1.5px solid ${S.border}`, background: S.isDark ? S.card : '#fff',
                  color: S.text, fontSize: 16, fontFamily: 'inherit', outline: 'none' };
  const label = (text) => <span style={{ display: 'block', fontSize: 13.5, fontWeight: 600, color: S.sub, margin: '0 0 5px 2px' }}>{text}</span>;
  const option = (on, icon, text, onClick) => (
    <button onClick={onClick} disabled={busy} style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: '12px 14px', borderRadius: 12, cursor: 'pointer', textAlign: 'left',
             border: `1.5px solid ${on ? S.red : S.border}`, background: on ? S.redSoft : 'transparent', color: S.text, fontSize: 15, fontWeight: 600, fontFamily: 'inherit' }}>
      <span style={{ color: S.red, display: 'flex' }}><Icon name={icon} size={20} /></span><span style={{ flex: 1 }}>{text}</span>{on && <Icon name="check" size={18} color={S.red} />}
    </button>
  );

  return createPortal(
    <Sheet S={S} onClose={onClose} title={title}
      footer={<div style={{ padding: '10px 16px 14px', borderTop: `1px solid ${S.border}` }}>
        {allowWorld && <p style={{ margin: '0 0 8px', fontSize: 13.5, color: S.sub }}>
          {zone ? tr('Solo la verán quienes estén en: {zona}', { zona: api.zoneLabel(zone) }) : tr('La verá todo el mundo, según la audiencia que elijas.')}</p>}
        <PrimaryBtn S={S} disabled={busy || pending || (!allowWorld && !zone)} onClick={() => onPick(zone, gps)}>{tr('Listo')}</PrimaryBtn>
      </div>}>
      <div style={{ padding: 16, display: 'flex', flexDirection: 'column', gap: 14 }}>
        {allowWorld && option(!zone, 'globe', tr('Todo el mundo'), () => { setGps(false); setZone(null); setCityText(''); setError(''); })}
        {option(false, 'pin', busy ? tr('Buscando tu ubicación…') : tr('Usar mi ubicación'), locate)}
        <label>{label(tr('País'))}
          <select value={cc || ''} onChange={e => { setGps(false); setZone(e.target.value ? { cc: e.target.value, region: null, city: null } : null); setCityText(''); }} style={field}>
            <option value="">{tr('Elige un país')}</option>
            {countries.map(c => <option key={c.cc} value={c.cc}>{c.name}</option>)}
          </select>
        </label>
        {cc && <label>{label(tr('Provincia o estado'))}
          <select value={regionId || ''} onChange={e => { setGps(false); const r = regions.find(x => x.id === e.target.value); setZone(z => ({ ...z, region: r || null, city: null })); setCityText(''); }} style={field}>
            <option value="">{tr('Todo el país')}</option>
            {regions.map(r => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </label>}
        {regionId && <div>{label(tr('Municipio'))}
          <input value={cityText} onChange={e => { setGps(false); setCityText(e.target.value); setZone(z => ({ ...z, city: null })); }} maxLength={60} aria-label={tr('Municipio')}
                 placeholder={tr('Toda la provincia (o escribe un municipio)')} style={field} />
          {found?.map(c => (
            <button key={c.id} onClick={() => { setZone(z => ({ ...z, city: c })); setCityText(c.name); }}
                    style={{ width: '100%', display: 'flex', alignItems: 'center', gap: 10, padding: '12px 14px', background: 'none', border: 'none', borderBottom: `1px solid ${S.border}`,
                             color: S.text, fontSize: 15, cursor: 'pointer', textAlign: 'left', fontFamily: 'inherit' }}>
              <Icon name="pin" size={16} color={S.red} />{c.name}
            </button>
          ))}
          {found && !found.length && <p style={{ margin: '8px 2px 0', fontSize: 13.5, color: S.sub }}>{tr('No hay ningún municipio con ese nombre en esta provincia')}</p>}
          {pending && !!found?.length && <p style={{ margin: '8px 2px 0', fontSize: 13.5, color: S.sub }}>{tr('Elige el municipio de la lista')}</p>}
        </div>}
        {error && <p role="alert" style={{ margin: 0, fontSize: 13.5, color: S.red }}>{error}</p>}
      </div>
    </Sheet>, document.body);
}

/** Mi zona: la del GPS se irá renovando al entrar en Social; la elegida a mano se queda fija */
export function MyZoneSheet({ S, value, toast, onSaved, onClose }) {
  const save = async (z, gps) => {
    try { onSaved(gps ? await api.saveZoneHere() : await api.saveZone(z)); toast?.(tr('Guardado')); onClose(); } catch (e) { toast?.(e.message); }
  };
  return <ZonePicker S={S} title={tr('Mi zona')} value={value} onPick={save} onClose={onClose} />;
}

/** Aviso en Social para quien no tiene zona */
export function ZoneBanner({ S, onActivate, onChoose, onDismiss, busy }) {
  const btn = (main) => ({ border: main ? 'none' : `1px solid ${S.border}`, background: main ? S.red : 'transparent', color: main ? '#fff' : S.text, borderRadius: 999,
                           padding: '7px 14px', fontSize: 13, fontWeight: 600, cursor: 'pointer', fontFamily: 'inherit' });
  return (
    <div style={{ display: 'flex', gap: 10, padding: '12px 14px', background: S.surface, borderBottom: `1px solid ${S.border}` }}>
      <span style={{ color: S.red, display: 'flex', paddingTop: 1 }}><Icon name="pin" size={21} /></span>
      <div style={{ flex: 1, minWidth: 0 }}>
        <p style={{ margin: '0 0 9px', fontSize: 13.5, lineHeight: 1.4 }}>{tr('Activa tu ubicación para ver también lo que se publica solo para tu zona.')}</p>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          <button onClick={onActivate} disabled={busy} style={btn(true)}>{busy ? tr('Buscando tu ubicación…') : tr('Activar ubicación')}</button>
          <button onClick={onChoose} disabled={busy} style={btn(false)}>{tr('Elegir mi zona')}</button>
        </div>
      </div>
      <button onClick={onDismiss} aria-label={tr('Cerrar')} style={{ background: 'none', border: 'none', color: S.sub, cursor: 'pointer', padding: 2, alignSelf: 'flex-start', display: 'flex' }}><Icon name="close" size={18} /></button>
    </div>
  );
}
