'use strict';
/**
 * ops.js — día a día del panel: Resumen, Pedidos, Riders, Clientes, Registro y edición de un negocio (datos, horario y platos).
 * Usa lo común de index.html (api, esc, act, on, show…). Se actualiza solo con Socket.IO: /delivery/socket.io
 */
const OST = { placed: 'Esperando', preparing: 'En preparación', ready: 'Listo', picked_up: 'En camino', delivered: 'Entregado', cancelled: 'Cancelado por el cliente', rejected: 'No realizado' };
const OPEN_ST = ['placed', 'preparing', 'ready', 'picked_up'];
const WHO = { customer: 'el cliente', restaurant: 'el restaurante', rider: 'el rider', admin: 'OldFace', system: 'automático' };
// Pasos del rider que no cambian el estado del pedido
const STEP = { assigned: 'Rider asignado', unassigned: 'Se queda sin rider', arrived: 'El rider está en el restaurante', door: 'El rider está en la puerta', issue: 'El rider avisa de un problema' };
const VEHICLE = { motorbike: 'Moto', bike: 'Bicicleta', scooter: 'Patinete', car: 'Coche', foot: 'A pie' };
const ostTag = (s) => `<span class="tag o-${esc(s)}">${OST[s] || esc(s)}</span>`;
const clock = (ms) => (ms ? new Date(ms).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }) : '—');
const ago = (ms) => { const m = Math.max(0, Math.round((Date.now() - ms) / 60000)); return m < 60 ? `hace ${m} min` : m < 1440 ? `hace ${Math.floor(m / 60)} h` : date(ms); };
const midnight = () => new Date().setHours(0, 0, 0, 0);
const many = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;

/** Pregunta en la propia página → true / texto escrito, o null si se cierra (los avisos del navegador no salen dentro de otro panel) */
function ask(text, { input, yes = 'Aceptar', bad, value = '', type = 'text' } = {}) {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog"><p style="margin:0 0 14px;font-weight:600">${esc(text)}</p>${input ? `<input id="av" type="${type}" aria-label="${esc(input)}" placeholder="${esc(input)}" value="${esc(value)}" maxlength="300" style="width:100%;margin-bottom:14px">` : ''}
      <div class="row" style="justify-content:flex-end"><button class="alt" type="button" id="an">Cancelar</button><button class="${bad ? 'bad' : ''}" value="ok">${esc(yes)}</button></div></form>`;
    document.body.append(d);
    $('#an', d).onclick = () => d.close('');
    d.onclose = () => { const v = input ? $('#av', d).value.trim() : true; resolve(d.returnValue === 'ok' && v ? v : null); d.remove(); };
    d.showModal();
  });
}

/** Elegir de una lista → valor elegido ('' vale), o null si se cierra */
function choose(text, options, yes = 'Aceptar') {
  return new Promise(resolve => {
    const d = document.createElement('dialog');
    d.innerHTML = `<form method="dialog"><p style="margin:0 0 14px;font-weight:600">${esc(text)}</p><select aria-label="${esc(text)}" style="width:100%;margin-bottom:14px">${options.map(([v, l]) => `<option value="${esc(v)}">${esc(l)}</option>`).join('')}</select>
      <div class="row" style="justify-content:flex-end"><button class="alt" type="button">Cancelar</button><button value="ok">${esc(yes)}</button></div></form>`;
    document.body.append(d);
    d.querySelector('[type=button]').onclick = () => d.close('');
    d.onclose = () => { const v = d.returnValue === 'ok' ? d.querySelector('select').value : null; d.remove(); resolve(v); };
    d.showModal();
  });
}

// ── Tiempo real ──
let socket = null, timer = null;
let refresh = null;   // cómo se vuelve a pintar la pantalla abierta cuando cambia algo (null: no se toca, p. ej. al editar)
function connect() {
  if (socket || !window.io) return;
  socket = io({ path: '/delivery/socket.io', auth: (cb) => cb({ adminToken: token }), reconnectionDelayMax: 10000 });
  const again = () => { clearTimeout(timer); timer = setTimeout(() => { badge(); refresh?.(); }, 300); };
  socket.on('order', again); socket.on('restaurant', again); socket.on('rider', again); socket.on('money', again); socket.on('support', again); socket.on('connect', again);
}
function disconnect() { socket?.disconnect(); socket = null; }
/** Número de pedidos que necesitan atención, junto a "Pedidos" */
async function badge() {
  helpBadge();
  api('/money').then(m => { const n = m.pending.length + m.refunds.length; $('#nm').textContent = n || ''; $('#nm').hidden = !n; }).catch(() => { /* al próximo cambio */ });
  try { const d = await api(`/dashboard?from=${midnight()}`); $('#nb').textContent = d.problems.length || ''; $('#nb').hidden = !d.problems.length; return d; } catch { return null; }
}
// Los retrasos dependen de la hora, no de un cambio: se miran también cada minuto
setInterval(() => { if (token && !document.hidden) { badge(); refresh?.(); } }, 60000);

const orderRow = (o) => `<button class="item" data-o="${o.id}" ${o.problem ? 'style="border-color:var(--bad)"' : ''}><span class="grow"><b>${esc(o.code)} · ${esc(o.restaurant)}</b><span class="muted">${esc(o.customer || 'Cuenta eliminada')} · ${o.type === 'pickup' ? 'recoger' : 'a domicilio'}${o.riderName ? ` · 🛵 ${esc(o.riderName)}` : ''} · ${ago(o.createdAt)}</span>${o.problem ? `<span style="color:var(--bad);font-weight:700;display:block">${esc(o.problem)}</span>` : ''}</span><b>${money(o.total, o.priceCurrency)}</b>${ostTag(o.status)}</button>`;
const openOrders = (root) => on('[data-o]', (e) => orderDetail(e.currentTarget.dataset.o), root);

// ── Resumen ──
let lastStats = '';
async function dash() {
  const d = await badge();
  if (tab !== 'dash') return;
  if (!d) throw new Error('No se ha podido cargar el resumen');
  const sum = (m, k) => m.map(x => money(x[k], x.currency)).join('<br>') || '—';
  const box = (k, v, s = '') => `<div class="card" style="margin:0"><span class="muted">${k}</span><div style="font-size:22px;font-weight:700;line-height:1.3">${v}</div><span class="muted">${s}</span></div>`;
  const running = OPEN_ST.reduce((n, s) => n + d.open[s], 0);
  main.innerHTML = `<div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(190px,1fr));gap:12px">
      ${box('En marcha ahora', running, OPEN_ST.filter(s => d.open[s]).map(s => `${d.open[s]} ${OST[s].toLowerCase()}`).join(' · ') || 'Nada pendiente')}
      ${box('Pedidos de hoy', d.today.orders, d.today.lost ? `${d.today.lost} no realizados` : 'Ninguno cancelado')}
      ${box('Ventas de hoy', sum(d.today.money, 'sales'), 'platos y envío')}
      ${box('Comisión de hoy', sum(d.today.money, 'commission'), d.today.money.length ? `+ envíos ${d.today.money.map(x => money(x.fees, x.currency)).join(', ')}` : '')}
      ${box('Restaurantes abiertos', `${d.restaurants.open} de ${d.restaurants.approved}`, d.restaurants.pending ? `${d.restaurants.pending} por revisar` : 'Ninguno por revisar')}
      ${box('Riders conectados', `${d.riders.online} de ${d.riders.approved}`, d.riders.pending ? `${d.riders.pending} por revisar` : 'Ninguno por revisar')}</div>
    <h2>Necesitan atención</h2>${d.problems.map(orderRow).join('') || '<p class="muted">Ningún pedido con problemas.</p>'}
    <h2>Últimos 7 días</h2><div class="card wrap"><table><tr><th>Día</th><th>Pedidos</th><th>No realizados</th><th>Ventas</th><th>Comisión</th></tr>${d.days.map((x, i) => `<tr><td>${i ? new Date(x.at + 43200000).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' }) : 'Hoy'}</td><td>${x.orders}</td><td>${x.lost}</td><td>${sum(x.money, 'sales')}</td><td>${sum(x.money, 'commission')}</td></tr>`).join('')}</table></div>
    <div id="stats"></div>`;
  openOrders(main);
  // Se mantiene lo que ya se veía mientras llega lo nuevo, para que la página no salte
  const box2 = $('#stats');
  box2.innerHTML = lastStats;
  try { await statsInto(box2); } catch (e) { box2.innerHTML = `<p class="muted">${esc(e.message)}</p>`; }
  if (!box2.isConnected) return;   // ya se ha cambiado de pantalla
  lastStats = box2.innerHTML;
  refresh = () => { if (document.activeElement?.id !== 'sd') dash().catch(() => {}); };
}

// ── Pedidos ──
const of = { status: 'open', q: '', user: '', restaurant: '', label: '' };
function showOrders(x) { Object.assign(of, { status: 'all', q: '', user: '', restaurant: '', label: '' }, x); return show('orders'); }
async function orders() {
  main.innerHTML = `<div class="row" style="margin-bottom:14px"><input id="oq" type="search" placeholder="Código, restaurante, cliente o teléfono" aria-label="Buscar" value="${esc(of.q)}" style="flex:1">
    <select id="os" aria-label="Estado"><option value="open">En marcha</option><option value="all">Todos</option>${Object.entries(OST).map(([k, v]) => `<option value="${k}">${v}</option>`).join('')}</select></div>
    ${of.label ? `<p>Pedidos de <b>${esc(of.label)}</b> <button class="alt" id="oc">Quitar filtro</button></p>` : ''}<div id="ol"></div>`;
  $('#os').value = of.status;
  const box = $('#ol');
  let pages = 1, turn = 0;
  const list = async () => {
    const mine = ++turn;
    let out = [], more = true;
    for (let i = 0; i < pages && more; i++) {
      const d = await api(`/orders?${new URLSearchParams({ status: of.status, q: of.q, user: of.user, restaurant: of.restaurant, before: out.length ? out[out.length - 1].id : '' })}`);
      out = out.concat(d.orders); more = d.more;
    }
    if (mine !== turn || !box.isConnected) return;   // ya se ha pedido otra lista
    box.innerHTML = (out.map(orderRow).join('') || '<p class="muted">No hay pedidos con ese filtro.</p>') + (more ? '<button class="alt" id="om">Ver más</button>' : '');
    openOrders(box);
    on('#om', async () => { pages++; await list(); }, box);
  };
  $('#oq').onchange = (e) => { of.q = e.target.value.trim(); pages = 1; act(list)(); };
  $('#os').onchange = (e) => { of.status = e.target.value; pages = 1; act(list)(); };
  if (of.label) $('#oc').onclick = () => showOrders({ status: 'open' });
  await list();
  if (box.isConnected) refresh = () => list().catch(() => {});
}
async function orderDetail(id) {
  const from = tab;
  const draw = ({ order: o }) => {
    const m = (c) => money(c, o.priceCurrency) + (o.currency === o.priceCurrency ? '' : ` <span class="muted">(${money(Math.round(c * o.rate), o.currency)})</span>`);
    const open = OPEN_ST.includes(o.status), ship = o.type === 'delivery';
    const tel = (p) => (p ? `<a href="tel:${esc(String(p).replace(/[^\d+]/g, ''))}">${esc(p)}</a>` : '—');
    const acts = { placed: [['accept', 'Aceptar por el restaurante']], preparing: [['ready', 'Marcar listo'], ['delay', '+10 min'], ...(ship ? [['out', 'Sale a repartir']] : [])], ready: [ship ? ['out', 'Sale a repartir'] : ['delivered', 'Recogido']], picked_up: [['delivered', 'Entregado']] }[o.status] || [];
    const map = o.lat == null ? '' : ` <a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${Number(o.lat)}&mlon=${Number(o.lng)}#map=17/${Number(o.lat)}/${Number(o.lng)}">Mapa</a>`;
    main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0;flex:1">Pedido ${esc(o.code)}</h2>${ostTag(o.status)}</div>
      ${o.problem ? `<div class="card" style="border-color:var(--bad)"><b style="color:var(--bad)">${esc(o.problem)}</b></div>` : ''}${o.cancelReason ? `<div class="card"><b>Motivo:</b> ${esc(o.cancelReason)}</div>` : ''}
      ${open ? `<div class="card"><div class="row">${acts.map(([k, l]) => `<button class="alt" data-act="${k}">${l}</button>`).join('')}${ship && ['preparing', 'ready'].includes(o.status) ? `<button class="alt" data-act="assign">${o.rider ? 'Cambiar rider' : 'Asignar rider'}</button>` : ''}<button class="bad" data-act="reject" style="margin-left:auto">Cancelar pedido</button></div></div>` : ''}
      <div class="cols"><div class="card"><h3>Cliente</h3><dl><dt>Nombre</dt><dd>${esc(o.customer || 'Cuenta eliminada')}</dd><dt>Teléfono</dt><dd>${tel(o.phone)}</dd><dt>Entrega</dt><dd>${ship ? esc([o.address, o.addressNote].filter(Boolean).join(' · ') || '—') + map : 'Recoge en el local'}</dd>${o.note ? `<dt>Nota</dt><dd>${esc(o.note)}</dd>` : ''}</dl>
        ${o.userId ? '<button class="alt" id="uo" style="margin-top:10px">Ver sus pedidos</button>' : ''}</div>
      <div class="card"><h3>Restaurante</h3><dl><dt>Nombre</dt><dd>${esc(o.restaurant)}</dd><dt>Teléfono</dt><dd>${tel(o.restaurantPhone)}</dd><dt>Dirección</dt><dd>${esc(o.restaurantAddress || '—')}</dd>${ship ? `<dt>Reparte</dt><dd>${{ own: 'El restaurante', oldface: 'Rider de OldFace' }[o.courier] || 'Sin decidir'}${o.rider ? `<br><a href="#" id="rg">${esc(o.rider.name)}</a> · ${VEHICLE[o.rider.vehicle] || ''} · ${tel(o.rider.phone)}${o.rider.arrived && ['preparing', 'ready'].includes(o.status) ? ' · en el restaurante' : ''}` : ''}${o.km ? ` · ${o.km.toFixed(1).replace('.', ',')} km` : ''}</dd>` : ''}<dt>Listo</dt><dd>${clock(o.readyAt)}</dd>${ship ? `<dt>Llegada</dt><dd>${clock(o.etaAt)}</dd>${o.deliveryCode ? `<dt>Código de entrega</dt><dd>${esc(o.deliveryCode)} <span class="muted">lo tiene el cliente</span></dd>` : ''}` : ''}</dl>
        ${o.restaurantId ? '<button class="alt" id="ro" style="margin-top:10px">Abrir restaurante</button>' : ''}</div></div>
      <div class="card"><h3>Platos</h3>${o.items.map(i => `<div class="row" style="padding:5px 0;align-items:start"><b>${i.qty}×</b><span class="grow">${esc(i.name)}<span class="muted" style="display:block">${esc([...i.options.map(x => x.name), i.note && `"${i.note}"`].filter(Boolean).join(', '))}</span></span>${money(i.total, o.priceCurrency)}</div>`).join('')}
        <dl style="border-top:1px solid var(--line);margin-top:8px;padding-top:8px"><dt>Platos</dt><dd>${m(o.subtotal)}</dd><dt>Envío</dt><dd>${m(o.fee)}</dd>${o.tip ? `<dt>Propina</dt><dd>${m(o.tip)}</dd>` : ''}${o.discount ? `<dt>Descuento</dt><dd>${m(-o.discount)} ${o.promoCode ? `código ${esc(o.promoCode)} · ` : ''}lo paga ${o.discountBy === 'restaurant' ? 'el restaurante' : 'OldFace'}</dd>` : ''}<dt><b>Total</b></dt><dd><b>${m(o.total)}</b> ${PAYMENT[o.payment]}${o.cashFrom ? `, paga con ${money(o.cashFrom, o.currency)}` : ''}${o.payStatus ? ` · ${PAY_STATE[o.payStatus]}` : ''}${o.payRef ? ` · ref. ${esc(o.payRef)}` : ''}</dd>${o.refunds.map(r => `<dt>Devolución</dt><dd>${money(r.amount, o.priceCurrency)} · ${esc(r.reason)} · ${{ pending: 'en marcha', done: 'hecha', failed: 'rechazada por Stripe' }[r.status]}${r.charge === 'restaurant' ? ' · la paga el restaurante' : ''}</dd>`).join('')}<dt>Comisión (${o.commission} %)</dt><dd>${money(o.commissionAmount, o.priceCurrency)}</dd><dt>Para el restaurante</dt><dd>${money(o.net, o.priceCurrency)}</dd>${o.riderPay != null ? `<dt>Para el rider</dt><dd>${money(o.riderPay + (o.courier === 'own' ? 0 : o.tip), o.priceCurrency)}${o.tip && o.courier !== 'own' ? ' con la propina' : ''}</dd>` : ''}</dl>
        ${o.payment === 'card' && o.status === 'delivered' && o.payStatus === 'paid' ? '<button class="alt" id="rf" style="margin-top:10px">Devolver dinero</button>' : ''}${o.payStatus === 'refund_due' ? '<button class="alt" data-act="refunded" style="margin-top:10px">El restaurante ya lo ha devuelto</button>' : ''}</div>
      <div class="card"><h3>Qué ha pasado</h3>${o.events.map(e => `<div class="row" style="padding:4px 0"><span class="muted" style="width:120px">${date(e.at)}</span>${OST[e.status] || STEP[e.status] || esc(e.status)} <span class="muted">${WHO[e.actor] || ''}</span></div>`).join('')}</div>`;
    $('#back').onclick = () => show(from);
    on('#uo', () => showOrders({ user: o.userId, label: o.customer || 'este cliente' }));
    on('#ro', () => openRestaurant(o.restaurantId));
    on('#rf', async () => { if (await refundOrder(o)) draw(await api(`/orders/${id}`)); });
    on('#rg', (e) => { e.preventDefault(); return openRider(o.rider.id); });
    on('[data-act]', async (e) => {
      const action = e.currentTarget.dataset.act, b = { action };
      if (action === 'reject') { b.reason = await ask('¿Por qué se cancela? Lo verán el cliente y el restaurante.', { input: 'Motivo', yes: 'Cancelar pedido', bad: true }); if (!b.reason) return; }
      if (action === 'accept') { const v = await ask('¿Cuántos minutos necesita la cocina?', { input: 'Minutos', type: 'number', value: 25 }); if (!v) return; b.minutes = Number(v); }
      if (action === 'accept' && o.payment === 'mobile' && !await ask(`¿Ha comprobado el restaurante que le ha llegado el Pago Móvil (referencia ${o.payRef})?`, { yes: 'Sí, aceptar' })) return;
      if (action === 'delay') b.minutes = 10;
      if (action === 'assign') {
        const { riders: rs } = await api('/riders?status=approved');
        const v = await choose('¿Quién lleva este pedido?', [...(o.rider ? [['0', 'Nadie: que se busque otro']] : []), ...rs.filter(r => r.id !== o.rider?.id).map(r => [r.id, `${r.name} · ${r.city}${r.online ? ' · conectado' : ''}`])], 'Asignar');
        if (v === null) return;
        if (!v) throw new Error('No hay ningún rider aprobado');
        b.riderId = Number(v) || null;
      }
      draw(await api(`/orders/${id}`, 'PUT', b));
    });
  };
  const again = async () => { try { const d = await api(`/orders/${id}`); if (refresh === again && !document.querySelector('dialog[open]')) draw(d); } catch { /* al próximo cambio */ } };
  const first = await api(`/orders/${id}`);
  draw(first);
  scrollTo(0, 0);
  refresh = again;
}

// ── Riders ──
const rf = { status: '', q: '' };
async function riders() {
  const d = await api(`/riders?${new URLSearchParams(rf)}`);
  if (tab !== 'riders') return;
  main.innerHTML = `<div class="row" style="margin-bottom:14px"><input id="rq" type="search" placeholder="Nombre, municipio, teléfono o matrícula" aria-label="Buscar" value="${esc(rf.q)}" style="flex:1">
    <select id="rs" aria-label="Estado"><option value="">Todos</option><option value="online">Conectados (${d.online})</option>${Object.entries(STATUS).map(([k, v]) => `<option value="${k}">${v} (${d.byStatus[k] || 0})</option>`).join('')}</select></div>
    ${d.riders.map(r => `<button class="item" data-rd="${r.id}"><span class="grow"><b>${r.online ? '🟢 ' : ''}${esc(r.name)}</b><span class="muted">${esc([VEHICLE[r.vehicle], r.plate, r.city, r.country].filter(Boolean).join(' · '))} · ${many(r.delivered, 'entrega')}</span></span>${r.pendingDocs ? tag('pending', `${r.pendingDocs} doc.`) : ''}${tag(r.status)}</button>`).join('') || '<p class="muted">No hay riders con ese filtro. Se dan de alta en la app Riders OldFace.</p>'}`;
  $('#rs').value = rf.status;
  $('#rq').onchange = (e) => { rf.q = e.target.value.trim(); show('riders'); };
  $('#rs').onchange = (e) => { rf.status = e.target.value; show('riders'); };
  on('[data-rd]', (e) => openRider(e.currentTarget.dataset.rd));
  refresh = () => { if (document.activeElement?.id !== 'rq') riders().catch(() => {}); };
}
async function openRider(id) { const d = await api(`/riders/${id}`); await show('riders', () => riderDetail(d)); }
function riderDetail({ rider: r }) {
  const put = async (b) => riderDetail(await api(`/riders/${r.id}`, 'PUT', b)), why = (q) => ask(q, { input: 'Escribe el motivo', yes: 'Enviar' });
  main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0;flex:1">${esc(r.name)}</h2>${r.online ? '🟢 Conectado' : ''} ${tag(r.status)}</div>
    ${r.statusNote ? `<div class="card"><b>Motivo:</b> ${esc(r.statusNote)}</div>` : ''}
    <div class="card"><h3>Gestión</h3><div class="row">${['pending', 'suspended'].includes(r.status) ? '<button id="ok">Aprobar</button>' : ''}${r.status === 'pending' ? '<button class="bad" id="rej">Pedir correcciones</button>' : ''}${r.status !== 'suspended' ? '<button class="bad" id="sus">Suspender</button>' : ''}</div></div>
    <div class="card"><h3>Documentos</h3>${r.documentTypes.map(t => {
      const d = r.documents.find(x => x.type_id === t.id);
      return `<div class="row" style="padding:8px 0;border-top:1px solid var(--line)"><span class="grow"><b>${esc(t.name)}</b>${t.required ? '' : ' <span class="muted">opcional</span>'}<br><span class="muted">${d ? `${d.expires_at ? `válido hasta ${esc(d.expires_at)} · ` : ''}subido ${date(d.created_at)}${d.note ? ` · ${esc(d.note)}` : ''}` : 'Sin subir'}</span></span>
        ${d ? `${d.expired ? tag('rejected', 'Caducado') : tag(d.status, { pending: 'Por revisar', approved: 'Aprobado', rejected: 'Rechazado' }[d.status])}<button class="alt" data-view="${d.id}">Ver</button>${d.status !== 'approved' && !d.expired ? `<button data-dok="${d.id}">Aprobar</button>` : ''}${d.status !== 'rejected' ? `<button class="bad" data-dno="${d.id}">Rechazar</button>` : ''}` : ''}</div>`;
    }).join('')}</div>
    <div class="cols"><div class="card"><h3>Datos</h3><dl><dt>Teléfono</dt><dd><a href="tel:${esc(r.phone.replace(/[^\d+]/g, ''))}">${esc(r.phone)}</a></dd><dt>Municipio</dt><dd>${esc(r.city)}, ${esc(r.country)}</dd><dt>Vehículo</dt><dd>${esc([VEHICLE[r.vehicle], r.plate].filter(Boolean).join(' · '))}</dd><dt>Repartidor de</dt><dd>${esc(r.teams.map(t => t.name).join(', ') || 'OldFace')}</dd>
      <dt>Dónde está</dt><dd>${r.lat == null ? 'Desconectado' : `<a target="_blank" rel="noopener noreferrer" href="https://www.openstreetmap.org/?mlat=${Number(r.lat)}&mlon=${Number(r.lng)}#map=16/${Number(r.lat)}/${Number(r.lng)}">Ver mapa</a> <span class="muted">${ago(r.locAt)}</span>`}</dd></dl></div>
    <div class="card"><h3>Entregas</h3><dl><dt>Hechas</dt><dd>${r.delivered}</dd><dt>Valoración</dt><dd>${ratingText(r)}</dd><dt>Ha ganado</dt><dd>${money(r.earned, r.currency)}</dd><dt>Saldo</dt><dd>${colored(r.balance, r.currency)} ${r.balance < 0 ? 'lo debe' : ''}</dd></dl><button class="alt" id="mon" style="margin-top:10px">Ver movimientos</button>${r.orders.map(o => `<button class="item" data-o="${o.id}" style="margin-top:10px"><span class="grow"><b>${esc(o.code)} · ${esc(o.restaurant)}</b></span>${ostTag(o.status)}</button>`).join('')}</div></div>`;
  scrollTo(0, 0);
  $('#back').onclick = () => show('riders');
  openOrders(main);
  on('#mon', () => openAccount('rider', r.id));
  on('#ok', () => put({ status: 'approved' }));
  on('#rej', async () => { const note = await why('¿Qué tiene que corregir? Lo verá el rider.'); if (note) await put({ status: 'rejected', note }); });
  on('#sus', async () => { const note = await why('Motivo de la suspensión. Lo verá el rider.'); if (note) await put({ status: 'suspended', note }); });
  on('[data-view]', async (e) => view(await api(`/rider-documents/${e.currentTarget.dataset.view}`, 'GET', null, true)));
  on('[data-dok]', async (e) => riderDetail(await api(`/rider-documents/${e.currentTarget.dataset.dok}`, 'PUT', { status: 'approved' })));
  on('[data-dno]', async (e) => { const id = e.currentTarget.dataset.dno, note = await why('¿Qué está mal en este documento? Lo verá el rider.'); if (note) riderDetail(await api(`/rider-documents/${id}`, 'PUT', { status: 'rejected', note })); });
}

// ── Clientes ──
let cq = '';
async function customers() {
  const { customers: cs } = await api(`/customers?${new URLSearchParams({ q: cq })}`);
  if (tab !== 'customers') return;
  main.innerHTML = `<input id="cq" type="search" placeholder="Nombre o teléfono" aria-label="Buscar" value="${esc(cq)}" style="width:100%;margin-bottom:14px">
    <p class="muted">Solo salen quienes han hecho algún pedido. Un cliente bloqueado puede mirar, pero no pedir.</p>
    ${cs.map(c => `<div class="item" style="flex-wrap:wrap"><span class="grow" style="min-width:200px"><b>${esc(c.name || 'Sin nombre')}</b><span class="muted">${esc(c.phone)} · ${many(c.orders, 'pedido')} (${many(c.delivered, 'entregado')}, ${many(c.cancelled, 'cancelado')}) · último ${ago(c.last)}</span>${c.blocked ? `<span style="color:var(--bad);display:block">Bloqueado: ${esc(c.reason)}</span>` : ''}</span><button class="alt" data-uo="${esc(c.id)}" data-n="${esc(c.name)}">Ver pedidos</button><button class="${c.blocked ? 'alt' : 'bad'}" data-bl="${esc(c.id)}" data-want="${c.blocked ? 0 : 1}">${c.blocked ? 'Desbloquear' : 'Bloquear'}</button></div>`).join('') || '<p class="muted">No hay clientes con ese filtro.</p>'}`;
  $('#cq').onchange = (e) => { cq = e.target.value; show('customers'); };
  on('[data-uo]', (e) => showOrders({ user: e.currentTarget.dataset.uo, label: e.currentTarget.dataset.n }));
  on('[data-bl]', async (e) => {
    const { bl, want } = e.currentTarget.dataset, reason = want === '1' ? await ask('Motivo del bloqueo (el cliente no lo ve)', { input: 'Motivo', yes: 'Bloquear', bad: true }) : '';
    if (reason === null) return;
    await api(`/customers/${encodeURIComponent(bl)}`, 'PUT', { blocked: want === '1', reason });
    await show('customers');
  });
}

// ── Registro ──
const LOG = { 'order.accept': 'Aceptó el pedido', 'order.delay': 'Retrasó el pedido', 'order.ready': 'Marcó listo el pedido', 'order.out': 'Puso en reparto el pedido', 'order.delivered': 'Marcó entregado el pedido', 'order.reject': 'Canceló el pedido', 'order.assign': 'Cambió el rider del pedido',
  'rider.approved': 'Aprobó al rider', 'rider.rejected': 'Pidió correcciones al rider', 'rider.suspended': 'Suspendió al rider', 'rider.document.view': 'Vio el documento de rider', 'rider.document.approved': 'Aprobó el documento de rider', 'rider.document.rejected': 'Rechazó el documento de rider',
  'customer.block': 'Bloqueó al cliente', 'customer.unblock': 'Desbloqueó al cliente', 'restaurant.approved': 'Aprobó el negocio', 'restaurant.rejected': 'Pidió correcciones al negocio', 'restaurant.suspended': 'Suspendió el negocio', 'restaurant.edit': 'Cambió plan o comisión del negocio',
  'restaurant.data': 'Cambió datos del negocio', 'restaurant.hours': 'Cambió el horario del negocio', 'restaurant.delete': 'Borró el negocio', 'product.edit': 'Cambió un plato del negocio', 'product.delete': 'Borró un plato del negocio', 'document.view': 'Vio el documento',
  'document.approved': 'Aprobó el documento', 'document.rejected': 'Rechazó el documento', 'country.edit': 'Cambió el país', 'categories.create': 'Añadió un tipo de comida', 'categories.edit': 'Cambió el tipo de comida', 'plans.create': 'Creó un plan', 'plans.edit': 'Cambió el plan', 'app.edit': 'Cambió los ajustes',
  'order.refunded': 'Marcó como devuelto el Pago Móvil del pedido', 'order.refund': 'Devolvió dinero del pedido', 'refund.retry': 'Reintentó una devolución', 'money.adjust': 'Ajustó el saldo de', 'transfer.view': 'Vio los datos del banco de la retirada', 'transfer.paid': 'Dio por hecho el pago', 'transfer.rejected': 'Rechazó el pago',
  'promo.create': 'Creó la promoción', 'promo.edit': 'Cambió la promoción', 'promo.delete': 'Borró la promoción', 'ticket.answer': 'Contestó la conversación', 'ticket.closed': 'Cerró la conversación', 'ticket.open': 'Abrió otra vez la conversación', 'review.hide': 'Escondió la valoración del pedido', 'review.show': 'Volvió a mostrar la valoración del pedido' };
async function audit() {
  const { log } = await api('/audit');
  main.innerHTML = `<h2>Registro</h2><p class="muted">Lo último que se ha hecho desde este panel.</p><div class="card wrap"><table>${log.map(l => `<tr><td class="muted" style="white-space:nowrap;width:150px">${date(l.at)}</td><td>${esc(LOG[l.action] || l.action)} ${esc(l.target)}</td></tr>`).join('') || '<tr><td>Todavía no hay nada.</td></tr>'}</table></div>`;
}

// ── Editar un negocio ──
async function openRestaurant(id) { const d = await api(`/restaurants/${id}`); await show('list', () => detail(d)); }
/** Pantalla con un formulario. body: HTML · save(form) → negocio ya guardado · ready(form): lo que haga falta conectar */
function editor(title, body, r, save, ready) {
  refresh = null;
  main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0">${esc(title)}</h2></div><form class="card" id="ed">${body}<div style="margin-top:16px"><button id="sv">Guardar</button></div></form>`;
  scrollTo(0, 0);
  const f = $('#ed');
  $('#back').addEventListener('click', act(() => openRestaurant(r.id)));
  f.onsubmit = async (e) => {
    e.preventDefault();
    $('#sv').disabled = true;
    try { const d = await save(f); toast('Guardado'); await detail(d); } catch (x) { toast(x.message, true); if ($('#sv')) $('#sv').disabled = false; }
  };
  ready?.(f);
}
const inp = (k, label, v, x = '') => `<label>${label}<br><input name="${k}" value="${esc(v ?? '')}" style="width:100%" ${x}></label>`;
const cents = (v) => Math.round(Number(v) * 100);
async function editData(r) {
  const { categories } = await api('/config');
  editor(`Datos de ${r.name}`, `<div class="cols">${inp('name', 'Nombre', r.name, 'required maxlength="80"')}${inp('phone', 'Teléfono', r.phone, 'maxlength="30"')}${inp('email', 'Email', r.email, 'type="email" maxlength="120"')}${inp('legalName', 'Titular', r.legalName, 'maxlength="120"')}${inp('taxId', 'Número fiscal', r.taxId, 'maxlength="40"')}${inp('address', 'Dirección', r.address, 'maxlength="200"')}${inp('city', 'Municipio', r.city, 'maxlength="80"')}${inp('addressNote', 'Indicaciones', r.addressNote, 'maxlength="200"')}
      ${inp('radiusKm', 'Radio de reparto (km)', r.radiusKm, 'type="number" min="0.5" max="30" step="0.1"')}${inp('prepMin', 'Preparación (min)', r.prepMin, 'type="number" min="5" max="180"')}${inp('minOrder', 'Pedido mínimo', r.minOrder / 100, 'type="number" min="0" step="0.01"')}${inp('ownFee', 'Envío con sus repartidores', r.ownFee / 100, 'type="number" min="0" step="0.01"')}
      <label>Reparto<br><select name="deliveryMode" style="width:100%">${[['oldface', 'Riders de OldFace'], ['own', 'Repartidores propios'], ['both', 'Los dos']].map(([k, v]) => `<option value="${k}" ${k === r.deliveryMode ? 'selected' : ''}>${v}</option>`).join('')}</select></label></div>
    <label style="display:block;margin-top:12px">Descripción<br><textarea name="description" maxlength="400" rows="3" style="width:100%">${esc(r.description)}</textarea></label>
    <p class="row"><label><input type="checkbox" name="pickup" ${r.pickup ? 'checked' : ''}> Recogida en el local</label><label><input type="checkbox" name="accepting" ${r.accepting ? 'checked' : ''}> Aceptando pedidos</label></p>
    <p style="margin-bottom:4px"><b>Tipos de comida</b> (hasta 5)</p><div class="row">${categories.filter(c => c.active).map(c => `<label><input type="checkbox" name="cat" value="${c.id}" ${r.categories.includes(c.id) ? 'checked' : ''}> ${esc(c.name)}</label>`).join('')}</div>`, r, (f) => {
    const el = f.elements, v = Object.fromEntries(['name', 'phone', 'email', 'legalName', 'taxId', 'address', 'city', 'addressNote', 'deliveryMode', 'description'].map(k => [k, el[k].value]));
    return api(`/restaurants/${r.id}/data`, 'PUT', { ...v, radiusKm: Number(el.radiusKm.value), prepMin: Number(el.prepMin.value), minOrder: cents(el.minOrder.value), ownFee: cents(el.ownFee.value), pickup: el.pickup.checked, accepting: el.accepting.checked,
      categories: [...f.querySelectorAll('[name=cat]:checked')].map(x => Number(x.value)) });
  });
}
function editHours(r) {
  const line = (h) => `<div class="row hr" style="margin-bottom:8px"><select aria-label="Día">${DAYS.map((d, i) => `<option value="${i}" ${i === h.day ? 'selected' : ''}>${d}</option>`).join('')}</select><input type="time" aria-label="Abre" value="${esc(h.open)}" required><input type="time" aria-label="Cierra" value="${esc(h.close)}" required><button type="button" class="bad rm">Quitar</button></div>`;
  editor(`Horario de ${r.name}`, `<div id="hs">${r.hours.map(line).join('')}</div><button type="button" class="alt" id="ha">Añadir turno</button>`, r,
    (f) => api(`/restaurants/${r.id}/hours`, 'PUT', { hours: [...f.querySelectorAll('.hr')].map(x => { const [o, c] = x.querySelectorAll('input'); return { day: Number(x.querySelector('select').value), open: o.value, close: c.value }; }) }),
    (f) => { f.onclick = (e) => { if (e.target.classList.contains('rm')) e.target.parentNode.remove(); }; $('#ha').onclick = () => $('#hs').insertAdjacentHTML('beforeend', line({ day: 0, open: '13:00', close: '16:00' })); });
}
function editDish(r, p) {
  const photos = [...p.photos];
  editor(p.name, `<div class="row" id="ph"></div><p><button type="button" class="alt" id="pa">Añadir foto</button><input type="file" id="pf" accept="image/jpeg,image/png,image/webp" multiple hidden> <span class="muted">La primera es la principal. Hasta 5.</span></p>
    <div class="cols">${inp('name', 'Nombre', p.name, 'required maxlength="80"')}${inp('price', 'Precio', p.price / 100, 'type="number" min="0" step="0.01" required')}<label>Sección<br><select name="sectionId" style="width:100%">${r.menu.map(s => `<option value="${s.id}" ${s.id === p.sectionId ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></label></div>
    <label style="display:block;margin-top:12px">Descripción<br><textarea name="description" maxlength="400" rows="3" style="width:100%">${esc(p.description)}</textarea></label><p><label><input type="checkbox" name="available" ${p.available ? 'checked' : ''}> Disponible</label></p>
    ${p.groups.length ? `<p class="muted">Opciones: ${esc(p.groups.map(g => `${g.name} (${g.options.map(o => o.name).join(', ')})`).join(' · '))}. Las cambia el restaurante.</p>` : ''}<button type="button" class="bad" id="pd">Borrar plato</button>`, r,
  (f) => { const el = f.elements; return api(`/restaurants/${r.id}/products/${p.id}`, 'PUT', { sectionId: Number(el.sectionId.value), kind: p.kind, name: el.name.value, description: el.description.value, price: cents(el.price.value), photos, allergens: p.allergens, available: el.available.checked, groups: p.groups }); },
  () => {
    const draw = () => {
      $('#ph').innerHTML = photos.map((u, i) => `<span style="display:grid;gap:4px;align-self:start"><img src="${esc(u)}" alt="Foto ${i + 1}" width="96" height="96" style="object-fit:cover;border-radius:12px"><button type="button" class="bad" data-rm="${i}">Quitar</button>${i ? `<button type="button" class="alt" data-first="${i}">Principal</button>` : ''}</span>`).join('');
      $('#pa').disabled = photos.length >= 5;
      $('#ph').querySelectorAll('[data-rm]').forEach(b => { b.onclick = () => { photos.splice(Number(b.dataset.rm), 1); draw(); }; });
      $('#ph').querySelectorAll('[data-first]').forEach(b => { b.onclick = () => { photos.unshift(...photos.splice(Number(b.dataset.first), 1)); draw(); }; });
    };
    draw();
    $('#pa').onclick = () => $('#pf').click();
    $('#pf').onchange = async (e) => {
      const list = [...e.target.files].slice(0, 5 - photos.length);
      e.target.value = '';
      $('#sv').disabled = true;
      try {
        for (const file of list) {
          const res = await fetch(`${API}/restaurants/${r.id}/photos`, { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': file.type || 'application/octet-stream' }, body: file }), d = await res.json().catch(() => ({}));
          if (!res.ok) throw new Error(d.error || 'No se pudo subir la foto');
          photos.push(d.url);
          if ($('#ph')) draw();
        }
      } catch (x) { toast(x.message, true); }
      if ($('#sv')) $('#sv').disabled = false;
    };
    $('#pd').addEventListener('click', act(async () => { if (await ask(`¿Borrar "${p.name}" de la carta?`, { yes: 'Borrar', bad: true })) { const d = await api(`/restaurants/${r.id}/products/${p.id}`, 'DELETE'); toast('Plato borrado'); await detail(d); } }));
  });
}

Object.assign(VIEWS, { money: moneyView, dash, orders, riders, customers, audit });
start();
