/**
 * Profile — datos y documentos del rider, restaurantes para los que reparte, tema, idioma y cerrar sesión.
 */
import React, { useState } from 'react';
import { useAuthStore } from '@oldface/store/authStore';
import { useThemeStore } from '@oldface/store/themeStore';
import { tr, getLanguageChoice, setLanguageChoice } from '@oldface/i18n';
import { Header, Body, Btn, Card, Chip, Confirm, H, Overlay, Badge, Toggle, inputStyle, plain, C, VEHICLES } from '@oldface/pages/delivery/ui.jsx';
import Support, { HelpRow } from '@oldface/pages/delivery/Support.jsx';
import { Rating } from '@oldface/pages/delivery/Reviews.jsx';
import { RiderForm, DocumentsSheet } from './Register.jsx';

export default function Profile({ d, r, options, call, setRider, say }) {
  const { isDark, setTheme } = useThemeStore();
  const [open, setOpen] = useState('');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState(null);        // { text, yes, run }
  const lang = getLanguageChoice();
  const border = { border: `1px solid ${C.line}` };
  const item = (k, title, help, right) => <button onClick={() => setOpen(k)} style={{ ...plain, width: '100%', display: 'flex', alignItems: 'center', gap: 12, padding: 14 }}><span style={{ flex: 1 }}><b style={{ display: 'block', fontSize: 15.5 }}>{title}</b><span style={{ fontSize: 13.5, color: C.muted }}>{help}</span></span>{right}<span aria-hidden style={{ color: C.muted, fontSize: 20 }}>›</span></button>;
  const bad = r.documents.filter(x => x.expired || x.status === 'rejected').length;
  const join = async () => { setBusy(true); if (await call('/team', 'POST', { code }, tr('Ya estás en el equipo'))) setCode(''); setBusy(false); };
  return (
    <>
      <Header title={r.name} subtitle={[VEHICLES[r.vehicle][1], r.plate, r.city].filter(Boolean).join(' · ')} right={<Badge status={r.status} />} />
      <Body>
        {r.reviews > 0 && <Card style={{ ...border, marginBottom: 12, display: 'flex', justifyContent: 'space-between', gap: 12, fontSize: 15 }}><span>{tr('Lo que opinan de tus repartos')}</span><Rating r={r} /></Card>}
        <Card style={{ ...border, padding: 0, overflow: 'hidden' }}>
          {item('details', tr('Tus datos'), tr('Nombre, teléfono y vehículo'))}
          <div style={{ borderTop: `1px solid ${C.line}` }}>{item('documents', tr('Documentos'), tr('Identidad, seguro, papeles y fotos'), bad > 0 && <b style={{ color: C.danger, fontSize: 14 }}>{tr('Revisar')}</b>)}</div>
        </Card>

        <H>{tr('Repartidor de un restaurante')}</H>
        <Card style={border}>
          {r.teams.map(t => (
            <div key={t.id} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 0 10px' }}><span style={{ flex: 1 }}><b style={{ display: 'block', fontSize: 15 }}>{t.name}</b><span style={{ fontSize: 13.5, color: C.muted }}>{t.city}</span></span>
              <button style={{ ...plain, color: C.danger, fontWeight: 700, fontSize: 14, padding: 8 }} onClick={() => setAsk({ text: tr('¿Dejar de repartir para {n}?', { n: t.name }), yes: tr('Dejarlo'), run: () => call(`/team/${t.id}`, 'DELETE') })}>{tr('Dejarlo')}</button></div>
          ))}
          <p style={{ margin: '0 0 10px', fontSize: 14, color: C.muted, lineHeight: 1.45 }}>{tr('Si un restaurante te ha dado su código, escríbelo para que te asigne sus pedidos.')}</p>
          <div style={{ display: 'flex', gap: 10 }}>
            <input aria-label={tr('Código del restaurante')} placeholder="ABCD-2345" autoCapitalize="characters" autoComplete="off" maxLength={12} value={code} onChange={e => setCode(e.target.value.toUpperCase())} style={{ ...inputStyle, flex: 1, minWidth: 0, letterSpacing: 2 }} />
            <Btn style={{ width: 'auto' }} disabled={busy || code.replace(/[^A-Z0-9]/g, '').length !== 8} onClick={join}>{tr('Unirme')}</Btn>
          </div>
        </Card>

        <H>{tr('Ajustes')}</H>
        <Card style={border}>
          <Toggle on={isDark} label={tr('Modo oscuro')} onChange={v => setTheme(v ? 'dark' : 'light')} />
          <p style={{ fontSize: 15, fontWeight: 600, margin: '10px 0 8px' }}>{tr('Idioma')}</p>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>{[['auto', tr('Automático')], ['es', 'Español'], ['en', 'English']].map(([k, n]) => <Chip key={k} on={lang === k} onClick={() => lang !== k && setLanguageChoice(k)}>{n}</Chip>)}</div>
        </Card>
        <div style={{ marginTop: 22 }}><HelpRow role="rider" onClick={() => setOpen('help')} /></div>
        <button style={{ ...plain, display: 'block', margin: '14px auto 0', padding: 12, color: C.danger, fontWeight: 700, fontSize: 15 }} onClick={() => {
          if (d.orders.length) return say(tr('Termina primero el pedido que llevas'), true);
          return setAsk({ text: tr('¿Cerrar sesión? Dejarás de recibir pedidos.'), yes: tr('Cerrar sesión'), run: async () => { if (!r.online || await call('/online', 'PUT', { online: false })) useAuthStore.getState().logout(); } });
        }}>{tr('Cerrar sesión')}</button>
      </Body>
      {open === 'help' && <Support role="rider" onClose={() => setOpen('')} />}
      {open === 'details' && <Overlay title={tr('Tus datos')} onClose={() => setOpen('')}><RiderForm r={r} options={options} call={call} onDone={() => { setOpen(''); say(tr('Datos guardados')); }} /></Overlay>}
      {open === 'documents' && <DocumentsSheet r={r} options={options} setRider={setRider} say={say} onClose={() => setOpen('')} />}
      {ask && <Confirm text={ask.text} yes={ask.yes} onClose={() => setAsk(null)} onYes={ask.run} />}
    </>
  );
}
