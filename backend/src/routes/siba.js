// Boletins de alojamento (SIBA/UCFE): fila, envio e configuração. Só
// proprietário e gestores; a configuração (credenciais) só o proprietário.
// Contrato em docs/SIBA.md.
const router = require('express').Router();
const requireRole = require('../middleware/requireRole');
const queue = require('../services/sibaQueue');
const configs = require('../services/sibaConfig');

const ok = (res, data, extra = {}) => res.json({ success: true, data, ...extra });
const org = req => req.user.organization_id;
const configView = req => ({ configs: configs.list(org(req)), sending_enabled: require('../services/sibaClient').sendingEnabled() });

router.use(requireRole('manager'));

router.get('/config', requireRole('owner'), (req, res) => ok(res, configView(req)));
router.put('/config', requireRole('owner'), (req, res) => {
  const saved = configs.save(org(req), req.body, req.user.id);
  queue.reconcile(org(req));
  ok(res, saved);
});
router.delete('/config/:id', requireRole('owner'), (req, res) => {
  configs.remove(org(req), req.params.id, req.user.id);
  queue.reconcile(org(req));
  ok(res, configView(req));
});

// Países que o SIBA aceita, para os formulários da equipa.
router.get('/countries', (req, res) => ok(res, require('../services/sibaCountries').list()));
router.get('/summary', (req, res) => ok(res, queue.summary(org(req))));
router.get('/history', (req, res) => { const { data, pagination } = queue.history(org(req), req.query); ok(res, data, { pagination }); });
router.get('/bulletins', (req, res) => { const { data, pagination } = queue.list(org(req), req.query); ok(res, data, { pagination }); });
router.post('/send-pending', async (req, res) => ok(res, await queue.sendPending(org(req), { userId: req.user.id })));

router.get('/bulletins/:id', (req, res) => ok(res, queue.detail(org(req), req.params.id)));
router.post('/bulletins/:id/validate', (req, res) => ok(res, queue.detail(org(req), req.params.id)));
router.post('/bulletins/:id/send', async (req, res) => ok(res, await queue.sendOne(org(req), req.params.id, { userId: req.user.id, confirm: req.body?.confirm_resend === true })));
router.post('/bulletins/:id/mark-communicated', (req, res) => ok(res, queue.markCommunicated(org(req), req.params.id, req.user.id)));
router.post('/bulletins/:id/reopen', (req, res) => ok(res, queue.reopen(org(req), req.params.id, req.user.id)));
router.post('/bulletins/:id/acknowledge', (req, res) => ok(res, queue.acknowledge(org(req), req.params.id, req.user.id)));

module.exports = router;
