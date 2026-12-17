/** maps — direcciones con el buscador propio del VPS (Photon, el mismo que usa el taxi) */
const PHOTON = process.env.PHOTON_URL || 'http://127.0.0.1:2322';

async function photon(path, params) {
  const r = await fetch(`${PHOTON}${path}?${new URLSearchParams(params)}`, { signal: AbortSignal.timeout(5000) });
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  return (await r.json()).features || [];
}
function toPlace(f) {
  const p = f.properties || {};
  const street = [p.street, p.housenumber].filter(Boolean).join(' ');
  const main = p.name && p.name !== p.street ? p.name : street || p.name;
  const city = p.type === 'city' ? p.name : p.city || p.town || p.village || null;
  return { address: [...new Set([main, main === street ? null : street, city, p.state].filter(Boolean))].join(', '), city, country: p.countrycode || null,
           lat: f.geometry.coordinates[1], lng: f.geometry.coordinates[0] };
}
async function search(q, near = {}) {
  const geo = Number.isFinite(near.lat) && Number.isFinite(near.lng) ? { lat: near.lat, lon: near.lng } : {};
  const seen = new Set();
  return (await photon('/api', { q, limit: 8, ...geo })).map(toPlace).filter(p => p.address && !seen.has(p.address) && seen.add(p.address));
}
const reverse = async (lat, lng) => { const [f] = await photon('/reverse', { lat, lon: lng }); return f ? toPlace(f) : null; };
module.exports = { search, reverse };
