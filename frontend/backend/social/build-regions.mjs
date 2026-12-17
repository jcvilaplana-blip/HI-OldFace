/**
 * Genera social/regions.json.gz (provincias y estados de todo el mundo, con su contorno) a partir de Natural Earth
 * 1:10m admin-1, de dominio público. Solo hace falta para actualizar el mapa; el servidor usa el .gz ya hecho.
 *
 *   curl -L -o admin1.json https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/ne_10m_admin_1_states_provinces.geojson
 *   node social/build-regions.mjs admin1.json
 *
 * Salida: [{ id, cc, name, rings: [[x0, y0, dx, dy, …], …] }] en milésimas de grado (lng, lat), en diferencias.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const TOL = 0.003;   // simplificación (~300 m; el mapa de origen no es más preciso)
// Nombres anticuados o dudosos del mapa, y territorios sin código de país
const NAMES = { 'MX|Distrito Federal': 'Ciudad de México', 'MX|México': 'Estado de México', 'DO|Hermanas': 'Hermanas Mirabal',
                'DO|La Estrelleta': 'Elías Piña', 'VE|Vargas': 'La Guaira', 'CU|Ciudad de la Habana': 'La Habana', 'IT|Crotene': 'Crotone',
                'IT|Aoste': "Valle d'Aosta", 'IT|Barletta-Andria Trani': 'Barletta-Andria-Trani', 'PE|Lima Province': 'Lima Metropolitana',
                'ES|Lérida': 'Lleida', 'ES|Gerona': 'Girona', 'ES|Orense': 'Ourense', 'ES|La Coruña': 'A Coruña' };
const ADMIN_CC = { 'Northern Cyprus': 'CY', 'Dhekelia Sovereign Base Area': 'CY', 'Akrotiri Sovereign Base Area': 'CY', Somaliland: 'SO',
                   'Baykonur Cosmodrome': 'KZ', Kosovo: 'XK', 'US Naval Base Guantanamo Bay': 'CU' };

const plain = (s) => String(s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
function simplify(pts) {
  const keep = new Uint8Array(pts.length); keep[0] = keep[pts.length - 1] = 1;
  const stack = [[0, pts.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop();
    const [ax, ay] = pts[a], [bx, by] = pts[b], dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    let far = 0, at = -1;
    for (let i = a + 1; i < b; i++) {
      const t = len2 ? Math.max(0, Math.min(1, ((pts[i][0] - ax) * dx + (pts[i][1] - ay) * dy) / len2)) : 0;
      const d = Math.hypot(pts[i][0] - ax - t * dx, pts[i][1] - ay - t * dy);
      if (d > far) { far = d; at = i; }
    }
    if (far > TOL) { keep[at] = 1; stack.push([a, at], [at, b]); }
  }
  return pts.filter((_, i) => keep[i]);
}

const src = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const out = [];
for (const f of src.features) {
  const p = f.properties;
  let cc = /^[A-Z]{2}$/.test(p.iso_a2) ? p.iso_a2 : ADMIN_CC[p.admin];
  if (/^UA-/.test(p.iso_3166_2)) cc = 'UA';
  if (!cc || !p.name) continue;
  const name = NAMES[`${cc}|${p.name}`] || (p.name_es && plain(p.name_es) === plain(p.name) ? p.name_es : p.name);
  const rings = [];
  for (const poly of f.geometry.type === 'Polygon' ? [f.geometry.coordinates] : f.geometry.coordinates) {
    for (const ring of poly) {
      let pts = simplify(ring);
      if (pts.length < 4) pts = ring;
      const r = []; let px = 0, py = 0;
      for (const [x, y] of pts) { const X = Math.round(x * 1000), Y = Math.round(y * 1000); if (r.length && X === px && Y === py) continue; r.push(X - px, Y - py); px = X; py = Y; }
      if (r.length >= 8) rings.push(r);
    }
  }
  if (rings.length) out.push({ id: p.adm1_code, cc, name, rings });
}
const file = path.join(path.dirname(fileURLToPath(import.meta.url)), 'regions.json.gz');
fs.writeFileSync(file, zlib.gzipSync(JSON.stringify(out), { level: 9 }));
console.log(`${out.length} provincias de ${new Set(out.map(r => r.cc)).size} países · ${(fs.statSync(file).size / 1048576).toFixed(1)} MB`);
