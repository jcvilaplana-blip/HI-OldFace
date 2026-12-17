/**
 * restaurants — reglas del negocio: ficha, carta, horario, documentos y verificación.
 *   draft → (enviar) → pending → approved | rejected → (corregir y enviar) → pending · approved ↔ suspended
 * Solo un negocio aprobado, sin pausa y dentro de su horario admite pedidos (isOpen).
 */
const { all, get, run, tx, now } = require('./db');
const files = require('./files');
const push = require('./push');
const live = require('./realtime');
const { err, text, num, bool, oneOf, isDate } = require('./util');

const KINDS = ['restaurant', 'fast_food', 'cafe', 'bakery', 'other'];
const ALLERGENS = ['gluten', 'crustaceos', 'huevos', 'pescado', 'cacahuetes', 'soja', 'lacteos', 'frutos_cascara', 'apio', 'mostaza', 'sesamo', 'sulfitos', 'altramuces', 'moluscos'];
const MAX = { restaurants: 10, sections: 40, products: 500, groups: 12, options: 40, hours: 28, categories: 5, photos: 5 };
const MAX_PRICE = 100_000_00;

function commissionOf(r) {
  const plan = get('SELECT commission FROM plans WHERE id = ?', r.plan_id) || get('SELECT commission FROM plans WHERE active = 1 ORDER BY sort_order LIMIT 1');
  return r.commission ?? plan?.commission ?? 0;
}
const hoursOf = (id) => all('SELECT day, open, close FROM restaurant_hours WHERE restaurant_id = ? ORDER BY day, open', id);

/** Día (0 = lunes) y minuto del día en la zona horaria del negocio */
function localTime(tz, at = Date.now()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(at).map(x => [x.type, x.value]));
  return { day: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].indexOf(p.weekday), min: Number(p.hour) * 60 + Number(p.minute) };
}
const minutes = (hhmm) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3));
function inHours(hours, tz, at) {
  const { day, min } = localTime(tz, at);
  return hours.some(h => {
    const o = minutes(h.open), c = minutes(h.close);
    if (c > o) return h.day === day && min >= o && min < c;
    return (h.day === day && min >= o) || ((h.day + 1) % 7 === day && min < c);   // cierra de madrugada
  });
}
/** Próxima apertura → { day, time } (null si no tiene horario) */
function nextOpen(r, at = Date.now()) {
  const { day, min } = localTime(r.timezone, at);
  let best = null;
  for (const h of hoursOf(r.id)) {
    const wait = (h.day * 1440 + minutes(h.open) - day * 1440 - min + 10080) % 10080;
    if (!best || wait < best.wait) best = { wait, day: h.day, time: h.open, today: h.day === day && wait < 1440 };
  }
  return best && { day: best.day, time: best.time, today: best.today };
}
const isOpen = (r, at) => r.status === 'approved' && !!r.accepting && inHours(hoursOf(r.id), r.timezone, at);

// ── Lectura ──────────────────────────────────────────────────────────────────
function menuOf(id) {
  const opts = new Map(), groups = new Map(), prods = new Map();
  const push = (m, k, v) => { if (!m.has(k)) m.set(k, []); m.get(k).push(v); };
  for (const o of all(`SELECT o.* FROM options o JOIN option_groups g ON g.id = o.group_id JOIN products p ON p.id = g.product_id
                       WHERE p.restaurant_id = ? ORDER BY o.sort_order, o.id`, id))
    push(opts, o.group_id, { id: o.id, name: o.name, price: o.price });
  for (const g of all('SELECT g.* FROM option_groups g JOIN products p ON p.id = g.product_id WHERE p.restaurant_id = ? ORDER BY g.sort_order, g.id', id))
    push(groups, g.product_id, { id: g.id, name: g.name, min: g.min, max: g.max, options: opts.get(g.id) || [] });
  for (const p of all('SELECT * FROM products WHERE restaurant_id = ? ORDER BY sort_order, id', id)) {
    const photos = JSON.parse(p.photos).map(files.url);
    push(prods, p.section_id, { id: p.id, sectionId: p.section_id, kind: p.kind, name: p.name, description: p.description, price: p.price, photo: photos[0] || null, photos,
                                allergens: JSON.parse(p.allergens), available: !!p.available, groups: groups.get(p.id) || [] });
  }
  return all('SELECT id, name FROM menu_sections WHERE restaurant_id = ? ORDER BY sort_order, id', id).map(s => ({ ...s, products: prods.get(s.id) || [] }));
}
const summary = (r) => ({ id: r.id, name: r.name, kind: r.kind, logo: files.url(r.logo), city: r.city, country: r.country, status: r.status, accepting: !!r.accepting });

const docTypes = (owner) => all('SELECT id, key, name, help, required, has_expiry FROM document_types WHERE owner = ? AND active = 1 ORDER BY sort_order', owner)
  .map(t => ({ ...t, required: !!t.required, has_expiry: !!t.has_expiry }));
const expired = (d) => !!d.expires_at && d.expires_at < new Date().toISOString().slice(0, 10);
/** Documentos de un negocio o de un rider (kind: restaurant | rider), sin el nombre del archivo */
const documentsOf = (kind, id) => all(`SELECT id, type_id, expires_at, status, note, created_at, file FROM ${kind}_documents WHERE ${kind}_id = ?`, id)
  .map(({ file, ...d }) => ({ ...d, expired: expired(d), pdf: file.endsWith('.pdf') }));
const docsOf = (id) => documentsOf('restaurant', id);

/** Qué le falta para poder enviarlo a revisión */
function checklist(r) {
  const docs = docsOf(r.id);
  return {
    details: !!(r.name && r.phone && r.legal_name && r.tax_id && r.description),
    location: !!(r.address && r.city && r.lat != null && r.lng != null),
    categories: !!get('SELECT 1 FROM restaurant_categories WHERE restaurant_id = ? LIMIT 1', r.id),
    hours: !!get('SELECT 1 FROM restaurant_hours WHERE restaurant_id = ? LIMIT 1', r.id),
    menu: !!get('SELECT 1 FROM products WHERE restaurant_id = ? AND available = 1 LIMIT 1', r.id),
    documents: docTypes('restaurant').filter(t => t.required).every(t => docs.some(d => d.type_id === t.id && d.status !== 'rejected' && !d.expired)),
  };
}
/** Todo lo del negocio, para su dueño (y para el panel) */
function full(r) {
  return {
    ...summary(r), description: r.description, phone: r.phone, email: r.email, legalName: r.legal_name, taxId: r.tax_id, address: r.address, addressNote: r.address_note,
    lat: r.lat, lng: r.lng, timezone: r.timezone, cover: files.url(r.cover), statusNote: r.status_note, deliveryMode: r.delivery_mode, pickup: !!r.pickup,
    radiusKm: r.radius_km, minOrder: r.min_order, ownFee: r.own_fee, prepMin: r.prep_min, planId: r.plan_id, commission: commissionOf(r), featured: !!r.featured,
    categories: all('SELECT category_id FROM restaurant_categories WHERE restaurant_id = ?', r.id).map(x => x.category_id),
    hours: hoursOf(r.id), documents: docsOf(r.id), menu: menuOf(r.id), checklist: checklist(r), openNow: isOpen(r), submittedAt: r.submitted_at, approvedAt: r.approved_at,
  };
}
const byId = (id) => get('SELECT * FROM restaurants WHERE id = ?', id);
const touch = (id) => run('UPDATE restaurants SET updated_at = ? WHERE id = ?', now(), id);

// ── Ficha ────────────────────────────────────────────────────────────────────
function activeCountry(code) {
  const c = get('SELECT * FROM countries WHERE code = ? AND active = 1', String(code || ''));
  if (!c) throw err(400, 'Todavía no estamos en ese país');
  return c;
}
function validTz(tz) { try { new Intl.DateTimeFormat('en', { timeZone: tz }); return typeof tz === 'string' && tz.length < 60; } catch { return false; } }

function create(userId, b) {
  const name = text(b.name, 80);
  if (name.length < 2) throw err(400, 'Escribe el nombre del negocio');
  const kind = oneOf(b.kind, KINDS, 'Tipo de negocio'), country = activeCountry(b.country);
  if (get('SELECT count(*) n FROM restaurants WHERE owner_id = ?', userId).n >= MAX.restaurants) throw err(409, `Máximo ${MAX.restaurants} negocios por cuenta`);
  const t = now();
  const plan = get('SELECT id FROM plans WHERE active = 1 AND price_eur = 0 AND price_usd = 0 ORDER BY sort_order LIMIT 1');
  const r = run('INSERT INTO restaurants (owner_id, name, kind, country, timezone, plan_id, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?)',
    userId, name, kind, country.code, validTz(b.timezone) ? b.timezone : 'Europe/Madrid', plan?.id ?? null, t, t);
  return byId(Number(r.lastInsertRowid));
}

/** Cambiar titular, dirección o número fiscal de un negocio aprobado obliga a revisarlo otra vez */
const SENSITIVE = ['legal_name', 'tax_id', 'address', 'city', 'lat', 'lng'];
function update(r, b, { admin = false } = {}) {
  const d = {};
  const str = (k, col, max, label, required) => {
    if (b[k] === undefined) return;
    d[col] = text(b[k], max) || null;
    if (required && !d[col]) throw err(400, `"${label}" no puede estar vacío`);
  };
  str('name', 'name', 80, 'Nombre', true);
  str('description', 'description', 400);
  str('phone', 'phone', 30);
  str('email', 'email', 120);
  str('legalName', 'legal_name', 120);
  str('taxId', 'tax_id', 40);
  str('city', 'city', 80);
  str('address', 'address', 200);
  str('addressNote', 'address_note', 200);
  if (d.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(d.email)) throw err(400, 'El email no es válido');
  if (d.phone && !/^\+?[\d\s().-]{6,30}$/.test(d.phone)) throw err(400, 'El teléfono no es válido');
  if (b.kind !== undefined) d.kind = oneOf(b.kind, KINDS, 'Tipo de negocio');
  if (b.lat !== undefined || b.lng !== undefined) {
    d.lat = num(b.lat, 'Ubicación', { min: -90, max: 90 });
    d.lng = num(b.lng, 'Ubicación', { min: -180, max: 180 });
  }
  if (b.country !== undefined && b.country !== r.country) {
    if (r.status !== 'draft' || get('SELECT 1 FROM products WHERE restaurant_id = ? LIMIT 1', r.id)) throw err(409, 'El país ya no se puede cambiar porque los precios están en su moneda');
    d.country = activeCountry(b.country).code;
  }
  if (b.timezone !== undefined) { if (!validTz(b.timezone)) throw err(400, 'Zona horaria no válida'); d.timezone = b.timezone; }
  if (b.deliveryMode !== undefined) d.delivery_mode = oneOf(b.deliveryMode, ['oldface', 'own', 'both'], 'Reparto');
  if (b.pickup !== undefined) d.pickup = bool(b.pickup, 'Recogida en el local');
  if (b.accepting !== undefined) d.accepting = bool(b.accepting, 'Admitir pedidos');
  if (b.radiusKm !== undefined) d.radius_km = num(b.radiusKm, 'Radio de reparto', { min: 0.5, max: 30 });
  if (b.minOrder !== undefined) d.min_order = num(b.minOrder, 'Pedido mínimo', { max: MAX_PRICE, int: true });
  if (b.ownFee !== undefined) d.own_fee = num(b.ownFee, 'Coste de envío', { max: MAX_PRICE, int: true });
  if (b.prepMin !== undefined) d.prep_min = num(b.prepMin, 'Tiempo de preparación', { min: 5, max: 180, int: true });
  if (b.logo !== undefined) d.logo = files.fromUrl(b.logo, 'Logo');
  if (b.cover !== undefined) d.cover = files.fromUrl(b.cover, 'Portada');
  let cats = null;
  if (b.categories !== undefined) {
    if (!Array.isArray(b.categories) || b.categories.length > MAX.categories) throw err(400, `Elige hasta ${MAX.categories} tipos de comida`);
    cats = [...new Set(b.categories)];
    for (const c of cats) if (!Number.isInteger(c) || !get('SELECT 1 FROM categories WHERE id = ? AND active = 1', c)) throw err(400, 'Tipo de comida no válido');
  }
  if (['approved', 'pending'].includes(r.status) && SENSITIVE.some(k => k in d && d[k] !== r[k])) {
    if (!SENSITIVE.every(k => (k in d ? d[k] : r[k]) != null)) throw err(400, 'El titular, el número fiscal y la dirección no pueden quedar vacíos');
    if (r.status === 'approved' && !admin) { d.status = 'pending'; d.status_note = null; d.submitted_at = now(); }
  }
  tx(() => {
    const keys = Object.keys(d);
    if (keys.length) run(`UPDATE restaurants SET ${keys.map(k => `${k} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, ...keys.map(k => d[k]), now(), r.id);
    if (cats) {
      run('DELETE FROM restaurant_categories WHERE restaurant_id = ?', r.id);
      for (const c of cats) run('INSERT INTO restaurant_categories (restaurant_id, category_id) VALUES (?, ?)', r.id, c);
    }
  });
  for (const k of ['logo', 'cover']) if (k in d && r[k] && r[k] !== d[k]) dropPhoto(r[k]);
}
/** Borra una foto pública si ya nadie la usa */
function dropPhoto(name) {
  if (name && !get('SELECT 1 FROM products WHERE instr(photos, ?) > 0 UNION SELECT 1 FROM restaurants WHERE logo = ? OR cover = ? LIMIT 1', name, name, name)) files.remove('public', name);
}

function setHours(r, list) {
  if (!Array.isArray(list) || list.length > MAX.hours) throw err(400, 'Horario no válido');
  const spans = [];
  for (const h of list) {
    const okTimes = [h?.open, h?.close].every(x => typeof x === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(x));
    if (!okTimes || !Number.isInteger(h.day) || h.day < 0 || h.day > 6) throw err(400, 'Horario no válido');
    if (h.open === h.close) throw err(400, 'La hora de apertura y la de cierre no pueden ser iguales');
    const o = h.day * 1440 + minutes(h.open);
    const c = h.day * 1440 + minutes(h.close);
    spans.push([o, c <= o ? c + 1440 : c]);
  }
  // También contra la semana siguiente: el domingo de madrugada puede pisar el lunes
  spans.forEach((x, i) => spans.forEach((y, j) => {
    if (i !== j && [0, 10080].some(w => x[0] < y[1] + w && y[0] + w < x[1])) throw err(400, 'Hay dos turnos que se pisan');
  }));
  tx(() => {
    run('DELETE FROM restaurant_hours WHERE restaurant_id = ?', r.id);
    for (const h of list) run('INSERT INTO restaurant_hours (restaurant_id, day, open, close) VALUES (?,?,?,?)', r.id, h.day, h.open, h.close);
    touch(r.id);
  });
}

// ── Documentos y verificación ────────────────────────────────────────────────
/** Guarda (o sustituye) un documento privado y lo deja por revisar. kind: restaurant | rider */
function storeDocument(kind, id, typeKey, expires, body) {
  const type = get('SELECT * FROM document_types WHERE owner = ? AND key = ? AND active = 1', kind, String(typeKey || ''));
  if (!type) throw err(400, 'Documento no válido');
  let exp = null;
  if (type.has_expiry) {
    if (!isDate(String(expires || ''))) throw err(400, 'Indica hasta qué fecha es válido el documento');
    if (expired({ expires_at: expires })) throw err(400, 'Ese documento está caducado');
    exp = expires;
  }
  const file = files.save('private', body, { pdf: true });
  const old = get(`SELECT file FROM ${kind}_documents WHERE ${kind}_id = ? AND type_id = ?`, id, type.id);
  run(`INSERT INTO ${kind}_documents (${kind}_id, type_id, file, expires_at, status, created_at) VALUES (?,?,?,?,'pending',?)
       ON CONFLICT (${kind}_id, type_id) DO UPDATE SET file = excluded.file, expires_at = excluded.expires_at, status = 'pending', note = NULL,
         created_at = excluded.created_at, reviewed_at = NULL`, id, type.id, file, exp, now());
  if (old) files.remove('private', old.file);
}
const addDocument = (r, typeKey, expires, body) => storeDocument('restaurant', r.id, typeKey, expires, body);
function submit(r) {
  if (!['draft', 'rejected'].includes(r.status)) throw err(409, r.status === 'pending' ? 'Ya lo estamos revisando' : 'Este negocio no se puede enviar a revisión');
  const missing = Object.entries(checklist(r)).filter(([, ok]) => !ok).map(([k]) => k);
  if (missing.length) throw err(400, 'Todavía faltan datos por completar', { missing });
  run("UPDATE restaurants SET status = 'pending', status_note = NULL, submitted_at = ?, updated_at = ? WHERE id = ?", now(), now(), r.id);
  live.restaurant(r);
}

// ── Carta ────────────────────────────────────────────────────────────────────
function saveSection(r, b, sid) {
  const name = text(b?.name, 60);
  if (!name) throw err(400, 'Escribe el nombre de la sección');
  if (sid) {
    if (!run('UPDATE menu_sections SET name = ? WHERE id = ? AND restaurant_id = ?', name, sid, r.id).changes) throw err(404, 'Sección no encontrada');
    return sid;
  }
  if (get('SELECT count(*) n FROM menu_sections WHERE restaurant_id = ?', r.id).n >= MAX.sections) throw err(409, `Máximo ${MAX.sections} secciones`);
  const next = get('SELECT COALESCE(MAX(sort_order), -1) + 1 n FROM menu_sections WHERE restaurant_id = ?', r.id).n;
  return Number(run('INSERT INTO menu_sections (restaurant_id, name, sort_order) VALUES (?, ?, ?)', r.id, name, next).lastInsertRowid);
}
function removeSection(r, sid) {
  const photos = all('SELECT photos FROM products WHERE section_id = ? AND restaurant_id = ?', sid, r.id).flatMap(p => JSON.parse(p.photos));
  if (!run('DELETE FROM menu_sections WHERE id = ? AND restaurant_id = ?', sid, r.id).changes) throw err(404, 'Sección no encontrada');
  photos.forEach(dropPhoto);
}
/** Nuevo orden de las secciones o de los platos de una: la lista tiene que traer exactamente los mismos elementos */
function reorder(r, ids, sid) {
  const table = sid ? 'products' : 'menu_sections';
  const have = (sid ? all('SELECT id FROM products WHERE restaurant_id = ? AND section_id = ?', r.id, sid) : all('SELECT id FROM menu_sections WHERE restaurant_id = ?', r.id)).map(x => x.id);
  if (!Array.isArray(ids) || ids.length !== have.length || new Set(ids).size !== ids.length || !ids.every(i => have.includes(i))) throw err(409, 'La carta ha cambiado. Vuelve a abrirla.');
  tx(() => ids.forEach((id, i) => run(`UPDATE ${table} SET sort_order = ? WHERE id = ?`, i, id)));
}

function cleanGroups(v, kind) {
  const list = v === undefined ? [] : v;
  if (!Array.isArray(list) || list.length > MAX.groups) throw err(400, `Máximo ${MAX.groups} grupos de opciones`);
  const groups = list.map(g => {
    const name = text(g?.name, 60);
    if (!name) throw err(400, 'Cada grupo de opciones necesita un nombre');
    if (!Array.isArray(g.options) || !g.options.length || g.options.length > MAX.options) throw err(400, `"${name}" necesita entre 1 y ${MAX.options} opciones`);
    const options = g.options.map(o => {
      const n = text(o?.name, 80);
      if (!n) throw err(400, `Hay una opción sin nombre en "${name}"`);
      return { id: Number.isInteger(o.id) ? o.id : null, name: n, price: num(o.price ?? 0, `Precio de ${n}`, { max: MAX_PRICE, int: true }) };
    });
    const max = num(g.max, `Máximo de "${name}"`, { min: 1, max: options.length, int: true });
    return { id: Number.isInteger(g.id) ? g.id : null, name, options, max, min: num(g.min, `Mínimo de "${name}"`, { max, int: true }) };
  });
  if (kind === 'menu' && !groups.some(g => g.min > 0)) throw err(400, 'Un menú necesita al menos un grupo obligatorio (por ejemplo, "Primer plato")');
  return groups;
}
/** Guarda los grupos conservando los ids de los que siguen (para los carritos abiertos) */
function saveGroups(productId, groups) {
  const oldG = new Set(all('SELECT id FROM option_groups WHERE product_id = ?', productId).map(x => x.id));
  const oldO = new Map(all('SELECT o.id, o.group_id FROM options o JOIN option_groups g ON g.id = o.group_id WHERE g.product_id = ?', productId).map(x => [x.id, x.group_id]));
  run('DELETE FROM option_groups WHERE product_id = ?', productId);
  groups.forEach((g, gi) => {
    const keepG = oldG.delete(g.id) ? g.id : null;
    const gid = Number(run('INSERT INTO option_groups (id, product_id, name, min, max, sort_order) VALUES (?,?,?,?,?,?)', keepG, productId, g.name, g.min, g.max, gi).lastInsertRowid);
    g.options.forEach((o, oi) => {
      const keepO = keepG && oldO.get(o.id) === keepG && oldO.delete(o.id) ? o.id : null;
      run('INSERT INTO options (id, group_id, name, price, sort_order) VALUES (?,?,?,?,?)', keepO, gid, o.name, o.price, oi);
    });
  });
}
/** Crear (sin pid) o cambiar un plato o menú → id */
function saveProduct(r, b, pid) {
  const old = pid ? get('SELECT * FROM products WHERE id = ? AND restaurant_id = ?', pid, r.id) : null;
  if (pid && !old) throw err(404, 'Plato no encontrado');
  const sid = b.sectionId;
  if (!Number.isInteger(sid) || !get('SELECT 1 FROM menu_sections WHERE id = ? AND restaurant_id = ?', sid, r.id)) throw err(400, 'Elige una sección de tu carta');
  const name = text(b.name, 80);
  if (!name) throw err(400, 'Escribe el nombre del plato');
  const kind = oneOf(b.kind ?? 'dish', ['dish', 'menu'], 'Tipo');
  const price = num(b.price, 'Precio', { max: MAX_PRICE, int: true });
  const groups = cleanGroups(b.groups, kind);
  // Precio 0 solo si lo ponen unas opciones obligatorias (tamaños con su precio)
  if (price === 0 && !groups.some(g => g.min > 0 && g.options.every(o => o.price > 0))) throw err(400, 'Pon un precio');
  const allergens = [...new Set(Array.isArray(b.allergens) ? b.allergens : [])];
  if (!allergens.every(x => ALLERGENS.includes(x))) throw err(400, 'Alérgeno no válido');
  const before = old ? JSON.parse(old.photos) : [];
  if (b.photos !== undefined && (!Array.isArray(b.photos) || b.photos.length > MAX.photos)) throw err(400, `Máximo ${MAX.photos} fotos por plato`);
  const photos = b.photos === undefined ? before : [...new Set(b.photos.map(x => files.fromUrl(x, 'Foto')).filter(Boolean))];
  const available = b.available === undefined ? old?.available ?? 1 : bool(b.available, 'Disponible');
  if (!old && get('SELECT count(*) n FROM products WHERE restaurant_id = ?', r.id).n >= MAX.products) throw err(409, `Máximo ${MAX.products} platos`);
  const id = tx(() => {
    const t = now(), vals = [sid, kind, name, text(b.description, 400) || null, price, JSON.stringify(photos), JSON.stringify(allergens), available, t];
    let newId = pid;
    if (old) run('UPDATE products SET section_id=?, kind=?, name=?, description=?, price=?, photos=?, allergens=?, available=?, updated_at=? WHERE id=?', ...vals, pid);
    else {
      const next = get('SELECT COALESCE(MAX(sort_order), -1) + 1 n FROM products WHERE section_id = ?', sid).n;
      newId = Number(run(`INSERT INTO products (section_id, kind, name, description, price, photos, allergens, available, updated_at, created_at, restaurant_id, sort_order)
        VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`, ...vals, t, r.id, next).lastInsertRowid);
    }
    saveGroups(newId, groups);
    touch(r.id);
    return newId;
  });
  before.filter(x => !photos.includes(x)).forEach(dropPhoto);
  return id;
}
function removeProduct(r, pid) {
  const p = get('SELECT photos FROM products WHERE id = ? AND restaurant_id = ?', pid, r.id);
  if (!p) throw err(404, 'Plato no encontrado');
  run('DELETE FROM products WHERE id = ?', pid);
  JSON.parse(p.photos).forEach(dropPhoto);
}
/** Borra un negocio con su carta, fotos y documentos */
function destroy(r) {
  const docs = all('SELECT file FROM restaurant_documents WHERE restaurant_id = ?', r.id);
  const photos = all('SELECT photos FROM products WHERE restaurant_id = ?', r.id).flatMap(p => JSON.parse(p.photos));
  // Los pedidos se guardan (con su copia de nombre y precios); los que seguían abiertos se cancelan y se avisa
  const open = all("SELECT * FROM orders WHERE restaurant_id = ? AND status NOT IN ('delivered', 'cancelled', 'rejected')", r.id);
  tx(() => {
    for (const o of open) {
      run("UPDATE orders SET status = 'rejected', cancel_reason = 'El restaurante ya no está disponible', updated_at = ? WHERE id = ?", now(), o.id);
      run("INSERT INTO order_events (order_id, status, actor, at) VALUES (?, 'rejected', 'system', ?)", o.id, now());
    }
    run('DELETE FROM restaurants WHERE id = ?', r.id);
  });
  require('./wallet').forget('restaurant', r.id);
  for (const o of open) { const h = require('./orders').hooks; h.money?.(o); live.order({ ...o, status: 'rejected' }, r.owner_id); h.closed?.(o); }
  live.restaurant(r);
  for (const o of open) push.notify(o.user_id, r.name, 'Tu pedido se ha cancelado: el restaurante ya no está disponible.', { orderId: String(o.id) });
  docs.forEach(d => files.remove('private', d.file));
  [r.logo, r.cover, ...photos].forEach(dropPhoto);
}

module.exports = { KINDS, ALLERGENS, MAX, summary, full, byId, docTypes, docsOf, documentsOf, storeDocument, checklist, isOpen, inHours, nextOpen, menuOf, commissionOf, create, update, setHours, addDocument, submit,
                   saveSection, removeSection, reorder, saveProduct, removeProduct, destroy };
