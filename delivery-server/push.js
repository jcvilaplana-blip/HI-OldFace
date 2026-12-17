/** push — avisos a los usuarios a través de la API de OldFace (POST /internal/push). Sin OLDFACE_API_URL no hace nada */
const API = String(process.env.OLDFACE_API_URL || '').replace(/\/+$/, '');
const SECRET = process.env.RTC_SECRET || '';
/** urgent: con sonido de alarma aunque el móvil esté bloqueado (pedidos nuevos) · app 'riders': llega a Riders OldFace en vez de a OldFace */
function notify(userId, title, body, data = {}, { urgent = false, app } = {}) {
  if (!API || !SECRET || !userId) return;
  fetch(`${API}/internal/push`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'x-internal-secret': SECRET },
    body: JSON.stringify({ userId, title, body, data: { type: 'delivery', ...data }, urgent, ...(app ? { app } : {}) }), signal: AbortSignal.timeout(10_000) })
    .catch(() => console.error('[delivery] no se pudo enviar un aviso'));
}
module.exports = { notify };
