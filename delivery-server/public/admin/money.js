'use strict';
/**
 * money.js — Dinero: retiradas e ingresos por hacer, devoluciones con problemas, lo que gana OldFace y el saldo de cada cuenta.
 * Usa lo común de index.html y ops.js.
 */
const KIND = { sale: 'Venta', commission: 'Comisión', delivery: 'Entrega', tip: 'Propina', collected: 'Cobrado al cliente', refund: 'Devolución al cliente', plan: 'Cuota del plan', withdrawal: 'Retirada', withdrawal_back: 'Retirada devuelta', deposit: 'Ingreso', adjust: 'Ajuste a mano' };
const TSTATE = { pending: ['pending', 'Pendiente'], paid: ['approved', 'Hecho'], rejected: ['rejected', 'No realizado'] };
const OWNER = { restaurant: 'Restaurante', rider: 'Rider' };
const PAYMENT = { cash: 'en efectivo', card: 'con tarjeta', mobile: 'con Pago Móvil' };
const PAY_STATE = { held: 'dinero retenido, sin cobrar', paid: 'cobrado', void: 'no se cobró', refunded: 'devuelto', sent: 'por comprobar', refund_due: 'el restaurante tiene que devolverlo' };
const colored = (n, cur) => `<b style="color:${n < 0 ? 'var(--bad)' : 'inherit'}">${money(n, cur)}</b>`;
const transferRow = (t) => `<button class="item" data-t="${t.id}"><span class="grow"><b>${t.kind === 'out' ? 'Pagar a' : 'Ingreso de'} ${esc(t.owner.name || 'cuenta eliminada')}</b><span class="muted">${OWNER[t.owner.type]} · ${date(t.createdAt)}${t.reference ? ` · ref. ${esc(t.reference)}` : ''}${t.method === 'card' ? ' · con tarjeta' : ''}${t.note ? ` · ${esc(t.note)}` : ''}</span></span><b>${money(t.amount, t.currency)}</b>${tag(...TSTATE[t.status])}</button>`;
const openTransfers = () => on('[data-t]', (e) => transferDetail(e.currentTarget.dataset.t));
const monthStart = () => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1).getTime(); };

let since = 'month';
const mf = { type: 'restaurant', q: '' };
async function moneyView() {
  const from = since === 'month' ? monthStart() : Date.now() - 365 * 86400000;
  const [d, { accounts }] = await Promise.all([api(`/money?from=${from}`), api(`/money/accounts?${new URLSearchParams(mf)}`)]);
  if (tab !== 'money') return;
  const owed = (type) => d.owed.filter(x => x.type === type).map(x => `se les debe ${money(x.owed, x.currency)} · deben ${money(x.debt, x.currency)}`).join('<br>') || 'nada pendiente';
  main.innerHTML = `<h2 style="margin-top:0">Por hacer</h2>${d.pending.map(transferRow).join('') || '<p class="muted">No hay retiradas ni ingresos pendientes.</p>'}
    ${d.refunds.length ? `<h2>Devoluciones que no han salido</h2>${d.refunds.map(r => `<div class="card row" style="border-color:var(--bad)"><span class="grow"><b>${esc(r.code)}</b> · ${esc(r.reason)}<br><span class="muted">${date(r.createdAt)} · ${r.status === 'failed' ? 'Stripe la ha rechazado' : 'Stripe no responde, se sigue intentando'}</span></span><b>${money(r.amount, r.currency)}</b><button class="alt" data-o="${r.orderId}">Ver pedido</button>${r.status === 'failed' ? `<button data-rt="${esc(r.id)}">Reintentar</button>` : ''}</div>`).join('')}` : ''}
    ${d.due.length ? `<h2>Pago Móvil que tiene que devolver el restaurante</h2>${d.due.map(r => `<button class="item" data-o="${r.orderId}"><span class="grow"><b>${esc(r.code)} · ${esc(r.restaurant)}</b><span class="muted">${ago(r.at)}</span></span><b>${money(r.amount, r.currency)}</b></button>`).join('')}` : ''}
    <div class="row" style="margin-top:22px"><h2 style="margin:0;flex:1">Lo que gana OldFace</h2><select id="ms" aria-label="Periodo"><option value="month">Este mes</option><option value="year">Últimos 12 meses</option></select></div>
    <div class="card wrap" style="margin-top:10px"><table><tr><th>Moneda</th><th>Comisiones</th><th>Envíos</th><th>Planes</th><th>Pagado a riders</th><th>Promociones</th><th>Devoluciones</th><th>Total</th></tr>${d.income.map(x => `<tr><td>${esc(x.currency)}</td><td>${money(x.commission, x.currency)}</td><td>${money(x.fees, x.currency)}</td><td>${money(x.plans, x.currency)}</td><td>${money(-x.riders || 0, x.currency)}</td><td>${money(-x.promos || 0, x.currency)}</td><td>${money(-x.refunds || 0, x.currency)}</td><td>${colored(x.total, x.currency)}</td></tr>`).join('') || '<tr><td colspan="8" class="muted">Todavía no hay pedidos entregados.</td></tr>'}</table><p class="muted" style="margin-bottom:0">Solo pedidos entregados. No incluye lo que cobra Stripe por cada tarjeta.</p></div>
    <h2>Saldos</h2><div class="row" style="margin-bottom:10px"><select id="mt" aria-label="Cuentas"><option value="restaurant">Restaurantes</option><option value="rider">Riders</option></select><input id="mq" type="search" placeholder="Nombre" aria-label="Buscar" value="${esc(mf.q)}" style="flex:1"></div>
    <p class="muted">En total: ${owed(mf.type)}</p>
    ${accounts.map(x => `<button class="item" data-a="${x.id}"><span class="grow"><b>${esc(x.name || `Cuenta eliminada ${x.id}`)}</b><span class="muted">${esc(x.city || '')} · último movimiento ${ago(x.last)}</span></span><span class="muted">${x.balance < 0 ? 'debe' : x.balance ? 'se le debe' : ''}</span> ${colored(x.balance, x.currency)}</button>`).join('') || '<p class="muted">Todavía no hay movimientos.</p>'}
    ${d.done.length ? `<h2>Últimos pagos hechos</h2>${d.done.map(transferRow).join('')}` : ''}`;
  $('#ms').value = since; $('#mt').value = mf.type;
  $('#ms').onchange = (e) => { since = e.target.value; show('money'); };
  $('#mt').onchange = (e) => { mf.type = e.target.value; show('money'); };
  $('#mq').onchange = (e) => { mf.q = e.target.value.trim(); show('money'); };
  openOrders(main); openTransfers();
  on('[data-a]', (e) => openAccount(mf.type, e.currentTarget.dataset.a));
  on('[data-rt]', async (e) => { await api(`/refunds/${e.currentTarget.dataset.rt}/retry`, 'POST'); toast('Se está intentando otra vez'); });
  refresh = () => { if (document.activeElement?.id !== 'mq') moneyView().catch(() => {}); };
}

const LABELS = { holder: 'Titular', iban: 'IBAN', bank: 'Banco', account: 'Cuenta', routing: 'Código del banco', phone: 'Teléfono', doc: 'Cédula o RIF' };
async function transferDetail(id) {
  const { transfer: t } = await api(`/transfers/${id}`);
  refresh = null;
  const out = t.kind === 'out', open = t.status === 'pending';
  main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0;flex:1">${out ? 'Retirada' : 'Ingreso'} de ${money(t.amount, t.currency)}</h2>${tag(...TSTATE[t.status])}</div>
    <div class="cols"><div class="card"><h3>${OWNER[t.owner.type]}</h3><dl><dt>Nombre</dt><dd>${esc(t.owner.name || 'Cuenta eliminada')}</dd><dt>Teléfono</dt><dd>${esc(t.phone || '—')}</dd><dt>Saldo ahora</dt><dd>${t.balance == null ? '—' : money(t.balance, t.currency)}</dd><dt>Pedido el</dt><dd>${date(t.createdAt)}</dd>${t.doneAt ? `<dt>Resuelto el</dt><dd>${date(t.doneAt)}</dd>` : ''}${t.note ? `<dt>Nota</dt><dd>${esc(t.note)}</dd>` : ''}</dl><button class="alt" id="ac" style="margin-top:10px">Ver sus movimientos</button></div>
    <div class="card"><h3>${out ? 'Dónde pagarle' : 'Referencia'}</h3>${out ? (t.account ? `<dl>${Object.entries(t.account).filter(([, v]) => v).map(([k, v]) => `<dt>${LABELS[k] || esc(k)}</dt><dd style="user-select:all">${esc(v)}</dd>`).join('')}</dl>` : `<p>${esc(t.hint || '')}</p><p class="muted">Los datos completos se borran al terminar.</p>`) : `<p style="user-select:all">${esc(t.reference || (t.method === 'card' ? 'Con tarjeta' : '—'))}</p>`}</div></div>
    ${open ? `<div class="card"><p style="margin-top:0">${out ? 'Haz el pago desde tu banco y márcalo aquí. Este panel no mueve dinero.' : 'Comprueba en tu banco que ha llegado antes de confirmarlo.'}</p><div class="row"><button id="ok">${out ? 'Ya lo he pagado' : 'Ha llegado'}</button><button class="bad" id="no">${out ? 'No se puede pagar' : 'No ha llegado'}</button></div></div>` : ''}`;
  scrollTo(0, 0);
  $('#back').onclick = () => show('money');
  on('#ac', () => openAccount(t.owner.type, t.owner.id));
  const close = async (b) => { await api(`/transfers/${id}`, 'PUT', b); toast('Hecho'); show('money'); };
  on('#ok', async () => { if (await ask(out ? `¿Has pagado ${money(t.amount, t.currency)} a ${t.owner.name || 'esta cuenta'}?` : `¿Ha llegado el ingreso de ${money(t.amount, t.currency)}?`, { yes: 'Sí' })) await close({ status: 'paid' }); });
  on('#no', async () => { const note = await ask(out ? 'Motivo. El dinero vuelve a su saldo.' : 'Motivo. Lo verá en sus movimientos.', { input: 'Motivo', yes: 'Enviar', bad: true }); if (note) await close({ status: 'rejected', note }); });
}

async function openAccount(type, id) {
  const load = async (before) => (await api(`/money/accounts/${type}/${id}${before ? `?before=${before}` : ''}`)).account;
  const x = await load();
  tab = 'money'; refresh = null;
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === 'money'));
  main.innerHTML = `<div class="row" style="margin-bottom:12px"><button class="alt" id="back">← Volver</button><h2 style="margin:0;flex:1">${esc(x.name || 'Cuenta eliminada')}</h2>${x.name ? '<button class="alt" id="op">Abrir ficha</button><button id="ad">Ajustar saldo</button>' : ''}</div>
    <div class="card">${x.balances.map(b => `<div style="font-size:24px">${colored(b.balance, b.currency)} <span class="muted" style="font-size:15px">${b.balance < 0 ? 'lo debe a OldFace' : b.balance ? 'se lo debe OldFace' : ''}</span></div>`).join('') || 'Sin movimientos'}</div>
    ${x.transfers.map(transferRow).join('')}
    <div class="card wrap"><table id="mv"><tr><th>Fecha</th><th>Movimiento</th><th>Pedido</th><th>Importe</th></tr></table></div><button class="alt" id="mm" hidden>Ver más</button>`;
  const add = (a) => {
    $('#mv').insertAdjacentHTML('beforeend', a.entries.map(e => `<tr><td class="muted" style="white-space:nowrap">${date(e.at)}</td><td>${KIND[e.kind] || esc(e.kind)}${e.note ? ` · ${esc(e.note)}` : ''}</td><td>${e.code ? `<a href="#" data-or="${e.orderId}">${esc(e.code)}</a>` : ''}</td><td>${colored(e.amount, e.currency)}</td></tr>`).join(''));
    $('#mm').hidden = !a.more; $('#mm').dataset.b = a.entries.at(-1)?.id || '';
  };
  add(x);
  scrollTo(0, 0);
  $('#back').onclick = () => show('money');
  $('#mv').onclick = (e) => { const id2 = e.target.dataset?.or; if (id2) { e.preventDefault(); orderDetail(id2); } };
  on('#mm', async (e) => add(await load(e.currentTarget.dataset.b)));
  on('#op', () => (type === 'rider' ? openRider(id) : openRestaurant(id)));
  on('#ad', async () => {
    const v = await ask('¿Cuánto? En positivo, se lo debe OldFace; en negativo, lo debe él.', { input: 'Por ejemplo 12.50 o -5', yes: 'Seguir' });
    if (!v) return;
    const amount = Math.round(Number(v.replace(',', '.')) * 100);
    if (!amount) throw new Error('Esa cantidad no es válida');
    const note = await ask(`Motivo de ${money(amount, x.currency)}. Lo verá en sus movimientos.`, { input: 'Motivo', yes: 'Apuntar' });
    if (!note) return;
    await api(`/money/accounts/${type}/${id}/adjust`, 'POST', { amount, note });
    toast('Apuntado'); await openAccount(type, id);
  });
}

/** Devolver dinero de un pedido entregado y pagado con tarjeta → ¿se ha pedido? */
async function refundOrder(o) {
  const left = o.total - o.refunded - o.refunds.filter(r => r.status !== 'done').reduce((s, r) => s + r.amount, 0);
  if (left <= 0) throw new Error('Ya se ha devuelto todo');
  const v = await ask(`¿Cuánto se devuelve a su tarjeta? Como mucho, ${money(left, o.priceCurrency)}.`, { input: 'Cantidad', yes: 'Seguir', value: (left / 100).toFixed(2).replace('.', ',') });
  if (!v) return false;
  const charge = await choose('¿Quién lo paga?', [['restaurant', 'El restaurante: se descuenta de su saldo'], ['oldface', 'OldFace']], 'Seguir');
  if (!charge) return false;
  const reason = await ask('Motivo', { input: 'Por ejemplo: faltaba un plato', yes: 'Devolver', bad: true });
  if (!reason) return false;
  await api(`/orders/${o.id}/refund`, 'POST', { amount: Math.round(Number(v.replace(',', '.')) * 100), charge, reason });
  toast('Devolución en marcha');
  return true;
}
