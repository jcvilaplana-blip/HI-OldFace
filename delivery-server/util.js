/** util — errores con estado, rutas async, limpieza de textos y números, y límites de uso por persona */
const err = (status, message, extra) => Object.assign(new Error(message), { status, expose: true, extra });
const a = (fn) => (req, res, next) => Promise.resolve().then(() => fn(req, res, next)).catch(next);

/** Texto de una o varias líneas, sin caracteres de control y con tope de longitud */
const text = (v, max) => (v == null ? '' : String(v)).replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '').trim().slice(0, max);
/** Número dentro de un rango (o error con el nombre del campo) */
function num(v, name, { min = 0, max = 1e9, int = false } = {}) {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) throw err(400, `"${name}" no es válido`);
  return v;
}
const bool = (v, name) => { if (typeof v !== 'boolean') throw err(400, `"${name}" no es válido`); return v ? 1 : 0; };
const oneOf = (v, list, name) => { if (!list.includes(v)) throw err(400, `"${name}" no es válido`); return v; };
const idOf = (v) => { const n = Number(v); if (!Number.isSafeInteger(n) || n <= 0) throw err(404, 'No encontrado'); return n; };
/** Fecha AAAA-MM-DD que existe de verdad */
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;

// Contador por ventana de tiempo (en memoria)
const hits = new Map();
function limit(key, max, windowMs) {
  const t = Date.now(), h = hits.get(key);
  if (!h || h.until < t) { if (hits.size > 20000) hits.clear(); hits.set(key, { n: 1, until: t + windowMs }); return true; }
  return ++h.n <= max;
}
const DAY = 86_400_000;
module.exports = { err, a, text, num, bool, oneOf, idOf, isDate, limit, DAY };
