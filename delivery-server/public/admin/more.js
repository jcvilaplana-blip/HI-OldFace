'use strict';
/**
 * more.js — estadísticas del Resumen, Promociones, Valoraciones y Ayuda.
 * Usa lo común de index.html y ops.js (se carga antes que ops.js, que es quien arranca el panel).
 */
const starText = (n) => `<span role="img" aria-label="${n} de 5 estrellas" style="color:#FDE68A;letter-spacing:1px">${'★'.repeat(n)}${'☆'.repeat(5 - n)}</span>`;
const ratingText = (x) => (x.reviews ? `★ ${String(x.rating).replace('.', ',')} (${x.reviews})` : 'Sin valoraciones');

// ── Estadísticas (dentro de Resumen) ──
let statDays = 30, statTable = false;
const span = (ms) => { if (ms == null) return '—'; const m = Math.max(1, Math.round(ms / 60000)); return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h ${m % 60} min`; };
const dayText = (at, o = { day: 'numeric', month: 'short' }) => new Date(at + 43200000).toLocaleDateString('es-ES', o);
async function statsInto(root) {
  const d = await api(`/stats?from=${midnight()}&days=${statDays}`);
  if (!root.isConnected) return;
  // Con 90 días, una barra por semana
  const size = d.days > 30 ? 7 : 1, bars = [];
  for (let end = d.byDay.length; end > 0; end -= size) { const part = d.byDay.slice(Math.max(0, end - size), end); bars.unshift({ from: part[0].at, to: part.at(-1).at, orders: part.reduce((n, x) => n + x.orders, 0), lost: part.reduce((n, x) => n + x.lost, 0) }); }
  const top = Math.max(1, ...bars.map(b => b.orders)), name = (b) => (b.from === b.to ? dayText(b.from, { weekday: 'long', day: 'numeric', month: 'long' }) : `Del ${dayText(b.from)} al ${dayText(b.to)}`);
  const info = (b) => `${name(b)}: ${many(b.orders, 'pedido')}${b.lost ? `, ${b.lost === 1 ? '1 no realizado' : `${b.lost} no realizados`}` : ''}`;
  const box = (k, v, s = '') => `<div class="card" style="margin:0"><span class="muted">${k}</span><div style="font-size:20px;font-weight:700;line-height:1.3">${v}</div><span class="muted">${s}</span></div>`;
  root.innerHTML = `<div class="row" style="margin:22px 0 10px"><h2 style="margin:0;flex:1">Estadísticas</h2><select id="sd" aria-label="Periodo">${[7, 30, 90].map(n => `<option value="${n}" ${n === statDays ? 'selected' : ''}>Últimos ${n} días</option>`).join('')}</select></div>
    <div style="display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:14px">
      ${box('Pedidos', d.orders, `${many(d.delivered, 'entregado')} · ${d.lost} no realizados`)}
      ${box('Ventas', d.money.map(x => money(x.sales, x.currency)).join('<br>') || '—', d.money.some(x => x.discounts) ? `descuentos ${d.money.filter(x => x.discounts).map(x => money(x.discounts, x.currency)).join(', ')}` : 'platos, envío y propina')}
      ${box('Clientes', d.customers, `${d.newCustomers} nuevos`)}
      ${box('Aceptados', d.accepted == null ? '—' : `${d.accepted} %`, d.acceptMs == null ? 'de los que han contestado' : `en ${span(d.acceptMs)} de media`)}
      ${box('Entrega a domicilio', span(d.deliveryMs), 'de media desde que se pide')}
      ${box('Valoración media', d.rating == null ? '—' : `★ ${String(d.rating).replace('.', ',')}`, 'de este periodo')}</div>
    <div class="card"><div class="row"><h3 class="grow" style="margin:0">Pedidos por ${size > 1 ? 'semana' : 'día'}</h3><button class="alt" id="sv2">${statTable ? 'Ver gráfica' : 'Ver tabla'}</button></div>
      ${statTable ? `<div class="wrap"><table><tr><th>${size > 1 ? 'Semana' : 'Día'}</th><th>Pedidos</th><th>No realizados</th></tr>${[...bars].reverse().map(b => `<tr><td>${name(b)}</td><td>${b.orders}</td><td>${b.lost}</td></tr>`).join('')}</table></div>`
    : `<p class="muted" id="si" aria-live="polite" style="margin:6px 0 12px">${d.orders ? `Máximo: ${info(bars.find(b => b.orders === top))}` : 'Todavía no hay pedidos en estos días'}</p>
      <div id="sb" style="display:flex;height:160px;border-bottom:1px solid var(--line)">${bars.map((b, i) => `<button data-b="${i}" aria-label="${esc(info(b))}" style="flex:1;min-width:0;padding:0 1px;border:0;border-radius:0;background:none;display:flex;align-items:flex-end;justify-content:center"><span style="width:100%;max-width:24px;height:${b.orders ? Math.max(2, b.orders / top * 100) : 0}%;background:var(--brand);border-radius:4px 4px 0 0"></span></button>`).join('')}</div>
      <div class="row muted" style="justify-content:space-between;font-size:12.5px;margin-top:6px"><span>${dayText(bars[0].from)}</span><span>${dayText(bars.at(-1).to)}</span></div>`}</div>
    ${d.restaurants.length ? `<h2>Los que más venden</h2><div class="card wrap"><table><tr><th>Restaurante</th><th>Entregados</th><th>Ventas</th></tr>${d.restaurants.map(r => `<tr><td><a href="#" data-sr="${r.id}">${esc(r.name)}</a></td><td>${r.orders}</td><td>${money(r.sales, r.currency)}</td></tr>`).join('')}</table></div>` : ''}`;
  $('#sd', root).onchange = act(async (e) => { statDays = Number(e.target.value); await statsInto(root); });
  on('#sv2', () => { statTable = !statTable; return statsInto(root); }, root);
  on('[data-sr]', (e) => { e.preventDefault(); return openRestaurant(e.currentTarget.dataset.sr); }, root);
  const bar = (e) => { const b = e.target.closest('[data-b]'); if (!b) return; $('#si', root).textContent = info(bars[b.dataset.b]); root.querySelectorAll('[data-b] span').forEach(x => { x.style.opacity = x.parentNode === b ? 1 : 0.5; }); };
  const sb = $('#sb', root);
  if (sb) { sb.onmouseover = sb.onclick = bar; sb.addEventListener('focusin', bar); }
}

// ── Promociones ──
const PK = { percent: 'Un porcentaje', amount: 'Una cantidad', free_delivery: 'Envío gratis' };
const promoWhat = (p) => (p.kind === 'percent' ? `${p.value} % de descuento` : p.kind === 'amount' ? `${money(p.value, p.currency)} de descuento` : 'Envío gratis');
const promoNotes = (p) => [p.code ? `código ${p.code}` : 'se aplica sola', p.restaurant || p.country || 'en todos', p.minOrder && `desde ${money(p.minOrder, p.currency)}`, p.maxDiscount && `hasta ${money(p.maxDiscount, p.currency)}`, p.firstOrder && 'solo primer pedido', p.startsAt > Date.now() && `empieza ${date(p.startsAt)}`, p.endsAt && `termina ${date(p.endsAt)}`,
  p.maxUses && `${p.maxUses} usos en total`, p.perUser && `${p.perUser} por cliente`].filter(Boolean).join(' · ');
async function promosView() {
  const { promos } = await api('/promos');
  if (tab !== 'promos') return;
  const state = (p) => (!p.active ? tag('draft', 'Apagada') : p.running ? tag('approved', 'En marcha') : p.startsAt > Date.now() ? tag('pending', 'Programada') : tag('draft', 'Terminada'));
  const line = (p) => `<div class="item" style="flex-wrap:wrap"><span class="grow" style="min-width:220px"><b>${promoWhat(p)}${p.title ? ` · ${esc(p.title)}` : ''}</b><span class="muted">${esc(promoNotes(p))}<br>${many(p.uses, 'pedido')}${p.uses && p.currency ? ` · ${money(p.given, p.currency)} descontados` : ''}</span></span>${state(p)}${p.paidBy === 'oldface' ? `<button class="alt" data-pe="${p.id}">Editar</button>` : ''}<button class="alt" data-pa="${p.id}">${p.active ? 'Apagar' : 'Encender'}</button><button class="bad" data-px="${p.id}">Borrar</button></div>`;
  const ours = promos.filter(p => p.paidBy === 'oldface'), theirs = promos.filter(p => p.paidBy !== 'oldface');
  main.innerHTML = `<div class="row"><h2 style="margin:0;flex:1">De OldFace</h2><button id="pn">Nueva promoción</button></div><p class="muted">El descuento lo paga OldFace: el restaurante cobra lo mismo.</p>${ours.map(line).join('') || '<p class="muted">Todavía no hay ninguna.</p>'}
    <h2>De los restaurantes</h2><p class="muted">Las crea y las paga cada restaurante. Aquí se pueden apagar o borrar.</p>${theirs.map(line).join('') || '<p class="muted">Ningún restaurante tiene promociones.</p>'}`;
  const of2 = (v) => promos.find(p => p.id === Number(v));
  on('#pn', () => promoForm({}));
  on('[data-pe]', (e) => promoForm(of2(e.currentTarget.dataset.pe)));
  on('[data-pa]', async (e) => { const p = of2(e.currentTarget.dataset.pa); await api(`/promos/${p.id}`, 'PUT', { ...p, active: !p.active }); await promosView(); });
  on('[data-px]', async (e) => { const p = of2(e.currentTarget.dataset.px); if (await ask(`¿Borrar "${promoWhat(p)}"? Los pedidos que ya la usaron no cambian.`, { yes: 'Borrar', bad: true })) { await api(`/promos/${p.id}`, 'DELETE'); await promosView(); } });
  refresh = null;
}
const dayValue = (ms) => { if (!ms) return ''; const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
async function promoForm(p) {
  const [{ countries: cs }, { restaurants: rs }] = await Promise.all([api('/config'), api('/restaurants?status=approved')]);
  const live = cs.filter(c => c.active), opts = (list, v) => list.map(([k, l]) => `<option value="${esc(k)}" ${String(k) === String(v ?? '') ? 'selected' : ''}>${esc(l)}</option>`).join(''), m = (c) => (c ? c / 100 : '');
  refresh = null;
  main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0">${p.id ? 'Editar promoción' : 'Nueva promoción'}</h2></div><form class="card" id="pf2"><div class="cols">
      <label>Qué se ofrece<br><select name="kind" style="width:100%">${opts(Object.entries(PK), p.kind || 'percent')}</select></label>
      <label id="lv"><span></span><br><input name="value" type="number" step="0.01" style="width:100%" value="${p.kind === 'amount' ? m(p.value) : p.value || ''}"></label>
      <label id="lm">Descuento máximo (opcional)<br><input name="maxDiscount" type="number" min="0.5" step="0.01" style="width:100%" value="${m(p.maxDiscount)}"></label>
      <label>Pedido mínimo (opcional)<br><input name="minOrder" type="number" min="0" step="0.01" style="width:100%" value="${m(p.minOrder)}"></label>
      <label>Código (vacío: se aplica sola)<br><input name="code" maxlength="24" autocomplete="off" style="width:100%;text-transform:uppercase" value="${esc(p.code || '')}"></label>
      ${inp('title', 'Nombre interno (opcional)', p.title, 'maxlength="60"')}
      <label>Restaurante<br><select name="restaurantId" style="width:100%">${opts([['', 'Todos'], ...rs.map(r => [r.id, `${r.name} · ${r.city || r.country}`]), ...(p.restaurantId && !rs.some(r => r.id === p.restaurantId) ? [[p.restaurantId, p.restaurant || 'Restaurante']] : [])], p.restaurantId)}</select></label>
      <label id="lc">País<br><select name="country" style="width:100%">${opts([['', 'Todos'], ...live.map(c => [c.code, c.name])], p.country)}</select></label>
      <label id="lu">Moneda de los importes<br><select name="currency" style="width:100%">${opts([...new Set(live.map(c => c.price_currency))].map(c => [c, c]), p.currency)}</select></label>
      <label>Empieza (opcional)<br><input name="from" type="date" style="width:100%" value="${dayValue(p.startsAt)}"></label><label>Termina (opcional)<br><input name="to" type="date" style="width:100%" value="${dayValue(p.endsAt)}"></label>
      <label>Usos en total (opcional)<br><input name="maxUses" type="number" min="1" style="width:100%" value="${p.maxUses || ''}"></label><label>Usos por cliente (opcional)<br><input name="perUser" type="number" min="1" style="width:100%" value="${p.perUser || ''}"></label></div>
    <p><label><input type="checkbox" name="firstOrder" ${p.firstOrder ? 'checked' : ''}> Solo en el primer pedido del cliente en OldFace</label></p><button id="sv">Guardar</button></form>`;
  const f = $('#pf2'), el = f.elements;
  const sync = () => {
    const k = el.kind.value, where = el.restaurantId.value || el.country.value;
    $('#lv').hidden = k === 'free_delivery'; $('#lv span').textContent = k === 'percent' ? 'Porcentaje (5 a 90)' : 'Cuánto se descuenta';
    $('#lm').hidden = k !== 'percent'; $('#lc').hidden = !!el.restaurantId.value;
    $('#lu').hidden = !!where || !(k === 'amount' || el.minOrder.value || el.maxDiscount.value);
  };
  f.oninput = sync; sync();
  $('#back').onclick = () => show('promos');
  f.onsubmit = async (e) => {
    e.preventDefault();
    const k = el.kind.value, n = (x) => (x.value ? Number(x.value) : null), c = (x) => (x.value ? cents(x.value) : null), rest = n(el.restaurantId);
    $('#sv').disabled = true;
    try {
      await api(p.id ? `/promos/${p.id}` : '/promos', p.id ? 'PUT' : 'POST', { kind: k, value: k === 'percent' ? n(el.value) : k === 'amount' ? c(el.value) : 0, maxDiscount: k === 'percent' ? c(el.maxDiscount) : null, minOrder: c(el.minOrder) || 0, code: el.code.value || null, title: el.title.value || null,
        restaurantId: rest, country: rest ? null : el.country.value || null, currency: el.currency.value, startsAt: el.from.value ? new Date(`${el.from.value}T00:00:00`).getTime() : null, endsAt: el.to.value ? new Date(`${el.to.value}T23:59:59`).getTime() : null, maxUses: n(el.maxUses), perUser: n(el.perUser), firstOrder: el.firstOrder.checked, active: p.active ?? true });
      toast('Guardado'); show('promos');
    } catch (x) { toast(x.message, true); if ($('#sv')) $('#sv').disabled = false; }
  };
}

// ── Valoraciones ──
const vf = { restaurant: '', label: '', hidden: '' };
function showReviews(x) { Object.assign(vf, { restaurant: '', label: '', hidden: '' }, x); return show('reviews'); }
async function reviewsView() {
  main.innerHTML = `<div class="row" style="margin-bottom:14px"><h2 style="margin:0;flex:1">Valoraciones${vf.label ? ` de ${esc(vf.label)}` : ''}</h2>${vf.label ? '<button class="alt" id="vq">Ver todas</button>' : ''}<select id="vh" aria-label="Cuáles"><option value="">Todas</option><option value="1">Solo las escondidas</option></select></div>
    <p class="muted">Esconde las que insulten o no tengan que ver con el pedido: dejan de verse y de contar en la media. Las estrellas del repartidor solo se ven aquí y en su app, sin nombre.</p><div id="vl"></div><button class="alt" id="vm" hidden>Ver más</button>`;
  $('#vh').value = vf.hidden;
  $('#vh').onchange = (e) => { vf.hidden = e.target.value; show('reviews'); };
  on('#vq', () => showReviews());
  const box = $('#vl');
  let last = '';
  const more = async () => {
    const d = await api(`/reviews?${new URLSearchParams({ restaurant: vf.restaurant, hidden: vf.hidden, before: last })}`);
    last = d.reviews.at(-1)?.at || '';
    if (!d.reviews.length && !box.children.length) box.innerHTML = '<p class="muted">No hay valoraciones.</p>';
    $('#vm').hidden = !d.more;
    for (const v of d.reviews) {
      const el = document.createElement('div');
      el.className = 'card';
      const draw = () => {
        el.style.opacity = v.hidden ? 0.65 : 1;
        el.innerHTML = `<div class="row"><span class="grow"><b>${esc(v.restaurant)}</b> ${starText(v.stars)}<br><span class="muted">${esc(v.name || 'Cuenta eliminada')} · ${date(v.at)} · <a href="#" data-vo>${esc(v.code)}</a>${v.riderStars ? ` · repartidor ${v.riderStars} de 5` : ''}</span></span>${v.hidden ? tag('rejected', 'Escondida') : ''}<button class="${v.hidden ? 'alt' : 'bad'}" data-vh>${v.hidden ? 'Volver a mostrar' : 'Esconder'}</button></div>${v.comment ? `<p style="margin:10px 0 0;overflow-wrap:anywhere">${esc(v.comment)}</p>` : ''}${v.reply ? `<p class="muted" style="margin:8px 0 0;overflow-wrap:anywhere"><b>Respuesta:</b> ${esc(v.reply)}</p>` : ''}`;
        on('[data-vo]', (e) => { e.preventDefault(); return orderDetail(v.id); }, el);
        on('[data-vh]', async () => { await api(`/reviews/${v.id}`, 'PUT', { hidden: !v.hidden }); v.hidden = !v.hidden; draw(); }, el);
      };
      draw();
      box.append(el);
    }
  };
  on('#vm', more);
  await more();
}

// ── Ayuda ──
const ROLE = { customer: 'Cliente', restaurant: 'Restaurante', rider: 'Rider' };
const TOPIC = { order: 'Un pedido', payment: 'Pagos y saldo', account: 'Su cuenta', other: 'Otra cosa' };
let helpStatus = 'open';
async function helpView() {
  const { tickets } = await api(`/tickets?status=${helpStatus}`);
  if (tab !== 'help') return;
  main.innerHTML = `<div class="row" style="margin-bottom:14px"><h2 style="margin:0;flex:1">Ayuda</h2><select id="hs2" aria-label="Estado"><option value="open">Abiertas</option><option value="closed">Cerradas</option></select></div>
    ${tickets.map(t => `<button class="item" data-tk="${t.id}" ${t.unread ? 'style="border-color:var(--brand)"' : ''}><span class="grow"><b>${esc(t.name || 'Sin nombre')} · ${t.order ? `Pedido ${esc(t.order.code)}` : TOPIC[t.topic]}</b><span class="muted" style="display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${t.last?.sender === 'admin' ? 'Tú: ' : ''}${esc(t.last?.body)}</span><span class="muted">${ROLE[t.role]} · ${ago(t.updatedAt)}</span></span>${t.unread ? tag('pending', 'Sin contestar') : ''}</button>`).join('') || `<p class="muted">No hay conversaciones ${helpStatus === 'open' ? 'abiertas' : 'cerradas'}.</p>`}`;
  $('#hs2').value = helpStatus;
  $('#hs2').onchange = (e) => { helpStatus = e.target.value; show('help'); };
  on('[data-tk]', (e) => ticketView(e.currentTarget.dataset.tk));
  refresh = () => { if (document.activeElement?.id !== 'hs2') helpView().catch(() => {}); };
}
async function ticketView(id) {
  const draw = (t, text = '') => {
    main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0;flex:1">${esc(t.name || 'Sin nombre')}</h2>${t.status === 'closed' ? tag('draft', 'Cerrada') : ''}<button class="alt" id="tc">${t.status === 'open' ? 'Cerrar conversación' : 'Abrir otra vez'}</button></div>
      <div class="card row"><span class="grow">${ROLE[t.role]} · ${TOPIC[t.topic]}${t.restaurant ? ` · ${esc(t.restaurant)}` : ''}</span>${t.order ? `<button class="alt" id="to">Pedido ${esc(t.order.code)}</button>` : ''}${t.restaurantId ? '<button class="alt" id="tr">Restaurante</button>' : ''}${t.role === 'customer' ? '<button class="alt" id="tu">Sus pedidos</button>' : ''}</div>
      <div class="card" style="display:grid;gap:10px">${t.messages.map(m => `<div style="max-width:80%;${m.sender === 'admin' ? 'justify-self:end;background:var(--fill);color:#fff' : 'justify-self:start;background:var(--soft)'};padding:9px 13px;border-radius:16px;white-space:pre-wrap;overflow-wrap:anywhere">${esc(m.body)}<span style="display:block;font-size:12px;opacity:.8;margin-top:3px">${date(m.at)}</span></div>`).join('')}</div>
      <form class="card" id="tf"><label>Respuesta<br><textarea id="tm" rows="4" maxlength="2000" required style="width:100%">${esc(text)}</textarea></label><p class="muted" style="margin:6px 0 10px">Le llega un aviso al móvil.</p><button id="ts">Enviar</button></form>`;
    $('#back').onclick = () => show('help');
    on('#tc', async () => draw((await api(`/tickets/${id}`, 'PUT', { status: t.status === 'open' ? 'closed' : 'open' })).ticket));
    on('#to', () => orderDetail(t.order.id));
    on('#tr', () => openRestaurant(t.restaurantId));
    on('#tu', () => showOrders({ user: t.userId, label: t.name || 'este cliente' }));
    $('#tf').onsubmit = async (e) => {
      e.preventDefault();
      $('#ts').disabled = true;
      try { draw((await api(`/tickets/${id}`, 'POST', { message: $('#tm').value })).ticket); toast('Enviado'); scrollTo(0, document.body.scrollHeight); } catch (x) { toast(x.message, true); if ($('#ts')) $('#ts').disabled = false; }
    };
  };
  let seen = '';
  const load = async () => {
    const { ticket } = await api(`/tickets/${id}`), key = `${ticket.messages.length}${ticket.status}`;
    return key === seen ? null : (seen = key, ticket);
  };
  draw(await load());
  scrollTo(0, document.body.scrollHeight);
  const again = async () => { try { const t = await load(); if (t && refresh === again && $('#tm')) draw(t, $('#tm').value); } catch { /* al próximo cambio */ } };
  refresh = again;
}
/** Conversaciones sin contestar, junto a "Ayuda" */
const helpBadge = () => api('/tickets-waiting').then(({ waiting }) => { $('#nt').textContent = waiting || ''; $('#nt').hidden = !waiting; }).catch(() => { /* al próximo cambio */ });

Object.assign(VIEWS, { promos: promosView, reviews: reviewsView, help: helpView });
