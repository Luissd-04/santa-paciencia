const router = require('express').Router();
const express = require('express');
const ctrl = require('../controllers/accommodationController');
const requireRole = require('../middleware/requireRole');
const ical = require('../controllers/icalController');
const { icalSyncLimiter } = require('../middleware/rateLimiter');

const uploadParser = express.json({ limit: '15mb' });

// O catálogo necessário ao calendário está disponível à equipa; a gestão exige manager.
router.get('/', ctrl.getAll);
router.use(requireRole('manager'));
router.get('/settings',             ctrl.getSettings);
router.post('/settings',            ctrl.saveSettings);
router.get('/blocks',               ctrl.listBlocks);
router.put('/blocks/:blockId',      ctrl.updateBlock);
router.delete('/blocks/:blockId',   ctrl.deleteBlock);
router.get('/:id/email-readiness',   ctrl.emailReadiness);
router.get('/:id',                  ctrl.getById);
router.post('/',                    ctrl.create);
router.put('/:id',                  ctrl.update);
router.post('/:id/cover',           uploadParser, ctrl.uploadCover);
router.delete('/:id/cover',         ctrl.removeCover);
router.put('/:id/cover/crops',      ctrl.saveCoverCrops);
router.post('/:id/logo',            uploadParser, ctrl.uploadLogo);
router.delete('/:id/logo',          ctrl.removeLogo);
router.post('/:id/logo/trim',       ctrl.trimLogo);
router.put('/:id/logo/crops',       ctrl.saveLogoCrops);
router.get('/:id/images/sizes',     ctrl.gallerySizes);
router.post('/:id/images/rotate',   ctrl.rotateGalleryImage);
router.post('/:id/images',          uploadParser, ctrl.uploadImages);
router.patch('/:id/images',         ctrl.patchImages);
router.delete('/:id/images',        ctrl.deleteImage);
router.delete('/:id',               ctrl.remove);
router.get('/:id/pricing-periods',              ctrl.getPricingPeriods);
router.post('/:id/pricing-periods',             ctrl.createPricingPeriod);
router.post('/:id/pricing-periods/bulk',        ctrl.bulkCreatePricingPeriods);
router.put('/:id/pricing-periods/:periodId',    ctrl.updatePricingPeriod);
router.delete('/:id/pricing-periods/:periodId', ctrl.deletePricingPeriod);
router.post('/:id/blocks',          ctrl.createBlock);
// Calendários do Airbnb e do Booking.com (importar e exportar).
router.get('/:id/ical',             ical.status);
router.post('/:id/ical/sync',       icalSyncLimiter, ical.sync);
router.post('/:id/ical/export',     ical.enableExport);
router.post('/:id/ical/export/rotate', ical.rotateExport);
router.delete('/:id/ical/export',   ical.disableExport);
router.post('/:id/ical/conflicts/ignore', ical.ignoreConflict);

module.exports = router;
