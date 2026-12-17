/**
 * Dinero de un restaurante o de un rider: las mismas rutas para los dos (se montan en business.js y en rider.js).
 * `who(req)` da la cuenta de quien llama, ya comprobada: aquí no se acepta ningún número de cuenta que venga de la app.
 *
 *   GET  …?before=                        saldo, movimientos, retiradas e ingresos
 *   PUT  …/account { holder, iban | bank, account, routing | bank, phone, doc }       datos para cobrar (no se vuelven a enseñar)
 *   POST …/withdraw { amount }            pedir una retirada: la hace y la confirma el administrador
 *   POST …/deposit { amount, reference }  he ingresado por transferencia: lo confirma el administrador
 *   POST …/card { amount }                ingresar con tarjeta → { card } · POST …/card/:tid/confirm
 */
const wallet = require('../wallet');
const { err, a, idOf, limit, DAY } = require('../util');

module.exports = (router, base, who) => {
  const reply = (req, res, extra = {}) => res.json({ ...extra, wallet: wallet.home(who(req), Number(req.query.before) || 0) });
  const action = (fn) => a(async (req, res) => {
    if (!limit(`wallet:${req.userId}`, 100, DAY)) throw err(429, 'Demasiados intentos por hoy');
    reply(req, res, await fn(who(req), req.body || {}, req) || {});
  });
  router.get(base, a((req, res) => reply(req, res)));
  router.put(`${base}/account`, action((w, b) => { wallet.setAccount(w, b); }));
  router.post(`${base}/withdraw`, action((w, b) => { wallet.withdraw(w, b); }));
  router.post(`${base}/deposit`, action((w, b) => { wallet.declare(w, b); }));
  router.post(`${base}/card`, action(async (w, b) => ({ card: await wallet.depositCard(w, b) })));
  router.post(`${base}/card/:tid/confirm`, action((w, _b, req) => wallet.confirmDeposit(w, idOf(req.params.tid))));
};
