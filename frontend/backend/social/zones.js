/**
 * Zonas de Social (2026-12-17): dónde se ve cada publicación (todo el mundo, un país, una provincia/estado o un
 * municipio) y en qué zona está cada usuario.
 *
 *   · Países y provincias: regions.json.gz (Natural Earth, dominio público), en memoria. No se usan los nombres de
 *     provincia del buscador porque en algunos sitios da la comarca (Barcelona → "Barcelonès").
 *   · Municipios y "¿qué municipio es este punto?": buscador de mapas propio, por la API interna del taxi.
 *
 * Zona = { cc, region: { id, name } | null, city: { id, name } | null }  (cc = código ISO del país)
 * Del usuario se guarda solo esa zona, nunca sus coordenadas, y no se le enseña a nadie más.
 */
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const NEAR_DEG = 0.2;       // punto en el mar o justo en un borde: provincia más cercana hasta ~20 km
const EDGE_DEG = 0.03;      // municipios pegados al borde de la provincia (~3 km)
const CITY_MAX_KM = 80;     // el municipio de un punto no puede estar más lejos

class MapsUnavailable extends Error {}

const plain = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
const countryNames = new Intl.DisplayNames(['es'], { type: 'region' });
const countryName = (cc) => { try { return countryNames.of(cc) || cc; } catch { return cc; } };

// ── Provincias en memoria ──
const regions = new Map();      // id → { id, cc, name, box, rings }
const byCountry = new Map();    // cc → [región]
for (const r of JSON.parse(zlib.gunzipSync(fs.readFileSync(path.join(__dirname, 'regions.json.gz'))))) {
  const box = [Infinity, Infinity, -Infinity, -Infinity];
  const rings = r.rings.map(d => {
    const a = new Float32Array(d.length);
    let x = 0, y = 0;
    for (let i = 0; i < d.length; i += 2) {
      x += d[i]; y += d[i + 1];
      const lng = x / 1000, lat = y / 1000;
      a[i] = lng; a[i + 1] = lat;
      box[0] = Math.min(box[0], lng); box[1] = Math.min(box[1], lat); box[2] = Math.max(box[2], lng); box[3] = Math.max(box[3], lat);
    }
    return a;
  });
  const region = { id: r.id, cc: r.cc, name: r.name, box, rings };
  regions.set(r.id, region);
  if (!byCountry.has(r.cc)) byCountry.set(r.cc, []);
  byCountry.get(r.cc).push(region);
}
for (const list of byCountry.values()) list.sort((a, b) => a.name.localeCompare(b.name, 'es'));

const inBox = (r, lat, lng, m = 0) => lng >= r.box[0] - m && lng <= r.box[2] + m && lat >= r.box[1] - m && lat <= r.box[3] + m;
/** ¿Está el punto dentro? (par/impar: los huecos se descuentan solos) */
function contains(r, lat, lng) {
  let inside = false;
  for (const a of r.rings) {
    for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
      if ((a[i + 1] > lat) !== (a[j + 1] > lat)
        && lng < ((a[j] - a[i]) * (lat - a[i + 1])) / (a[j + 1] - a[i + 1]) + a[i]) inside = !inside;
    }
  }
  return inside;
}
/** Distancia (en grados de latitud) del punto al borde de la región */
function edgeDistance(r, lat, lng) {
  const k = Math.cos(lat * Math.PI / 180);
  let best = Infinity;
  for (const a of r.rings) {
    for (let i = 0, j = a.length - 2; i < a.length; j = i, i += 2) {
      const ax = (a[j] - lng) * k, ay = a[j + 1] - lat, dx = (a[i] - a[j]) * k, dy = a[i + 1] - a[j + 1];
      const len2 = dx * dx + dy * dy;
      const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
      best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
    }
  }
  return best;
}
/** Provincia de un punto (o la más cercana si cae en el mar, hasta ~20 km) */
function regionAt(lat, lng) {
  for (const r of regions.values()) if (inBox(r, lat, lng) && contains(r, lat, lng)) return r;
  let best = null, dist = NEAR_DEG;
  for (const r of regions.values()) {
    if (!inBox(r, lat, lng, NEAR_DEG * 3)) continue;
    const d = edgeDistance(r, lat, lng);
    if (d < dist) { best = r; dist = d; }
  }
  return best;
}
const km = (a, b) => {
  const k = Math.cos((a.lat + b.lat) / 2 * Math.PI / 180);
  return Math.hypot(a.lat - b.lat, (a.lng - b.lng) * k) * 111.2;
};
const validPoint = (lat, lng) => typeof lat === 'number' && typeof lng === 'number' && Math.abs(lat) <= 90 && Math.abs(lng) <= 180;

/** Zona que manda la app → zona limpia, null ("Todo el mundo") o { error } */
function cleanZone(z) {
  if (z === null) return null;
  const bad = { error: 'Ubicación no válida' };
  if (typeof z !== 'object' || Array.isArray(z) || !byCountry.has(z.cc)) return bad;
  const out = { cc: z.cc, region: null, city: null };
  if (z.region != null) {
    const r = regions.get(z.region.id);
    if (!r || r.cc !== z.cc) return bad;
    out.region = { id: r.id, name: r.name };
  }
  if (z.city != null) {
    const name = typeof z.city.name === 'string' ? z.city.name.replace(/[\u0000-\u001f]/g, '').trim() : '';
    if (!out.region || !name || name.length > 80 || !/^[NWR]\d{1,15}$/.test(String(z.city.id))) return bad;
    out.city = { id: z.city.id, name };
  }
  return out;
}

/** ¿Ve algo dirigido a `zone` quien está en `viewer`? Sin zona lo ven todos; quien no tiene zona no ve lo dirigido */
function inZone(zone, viewer) {
  if (!zone) return true;
  if (!viewer || viewer.cc !== zone.cc) return false;
  const sameRegion = !zone.region || viewer.region?.id === zone.region.id;
  if (!zone.city) return sameRegion;
  if (!viewer.city) return false;
  return viewer.city.id === zone.city.id || (sameRegion && plain(viewer.city.name) === plain(zone.city.name));
}

/** "Castellar de Santiago, Ciudad Real, España" */
const label = (z) => (z ? [...new Set([z.city?.name, z.region?.name, countryName(z.cc)].filter(Boolean))].join(', ') : null);

/** Consultas al buscador de mapas propio (API interna del taxi, con el secreto interno) */
function createMaps(env = process.env) {
  const base = String(env.TAXI_INTERNAL_URL || '').replace(/\/+$/, '');
  const secret = env.RTC_SECRET || '';
  async function call(route, params) {
    if (!base || !secret) throw new MapsUnavailable('El buscador de municipios no está disponible ahora mismo');
    try {
      const r = await fetch(`${base}/taxi/api/internal${route}?${new URLSearchParams(params)}`,
        { headers: { 'x-internal-secret': secret }, signal: AbortSignal.timeout(8000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      return await r.json();
    } catch { throw new MapsUnavailable('El buscador de municipios no está disponible ahora mismo'); }
  }

  /** Municipios de una provincia que empiezan por `q` → [{ id, name }] */
  async function cities(region, q) {
    const [w, s, e, n] = region.box;
    const d = await call('/cities', { q, bbox: [w, s, e, n].join(',') });
    const seen = new Set();
    return (d.cities || []).filter(c => inBox(region, c.lat, c.lng, EDGE_DEG)
        && (contains(region, c.lat, c.lng) || edgeDistance(region, c.lat, c.lng) < EDGE_DEG))
      .filter(c => !seen.has(plain(c.name)) && seen.add(plain(c.name)))
      .slice(0, 12).map(c => ({ id: c.id, name: c.name }));
  }

  /** Zona de un punto. Sin el buscador, al menos país y provincia (`partial`); en medio del mar, null */
  async function zoneAt(lat, lng) {
    const region = regionAt(lat, lng);
    if (!region) return null;
    const zone = { cc: region.cc, region: { id: region.id, name: region.name }, city: null };
    try {
      const { name } = await call('/city-at', { lat, lng });
      if (!name) return { zone };
      // El mismo municipio que saldría al buscarlo (mismo id), para que coincida con el elegido en Publicar
      const { cities: found = [] } = await call('/cities', { q: name, lat, lng });
      const c = found.filter(x => plain(x.name) === plain(name)).map(x => ({ ...x, km: km(x, { lat, lng }) }))
        .filter(x => x.km <= CITY_MAX_KM).sort((a, b) => a.km - b.km)[0];
      if (c) zone.city = { id: c.id, name: c.name };
      return { zone };
    } catch { return { zone, partial: true }; }
  }
  return { cities, zoneAt };
}

module.exports = {
  createMaps, MapsUnavailable, cleanZone, inZone, label, regionAt, validPoint,
  countries: () => [...byCountry.keys()].map(cc => ({ cc, name: countryName(cc) })).sort((a, b) => a.name.localeCompare(b.name, 'es')),
  regionsOf: (cc) => (byCountry.get(cc) || []).map(r => ({ id: r.id, name: r.name })),
  region: (id) => regions.get(id) || null,
};
