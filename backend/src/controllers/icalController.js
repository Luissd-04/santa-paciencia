// Calendários iCal do Airbnb e do Booking.com: estado, importação imediata e o
// endereço que as plataformas leem. Só proprietário e gestor.
const { db } = require('../config/database');
const { httpError } = require('../services/httpError');
const { PLATFORMS } = require('../services/icalUrls');
const icalSync = require('../services/icalSync');
const icalExport = require('../services/icalExport');
const { recordAudit } = require('../services/auditLog');
const { addDays } = require('../services/dates');

function owned(req) {
  const accommodation = db.prepare('SELECT id, airbnb_ical_url, booking_ical_url FROM accommodations WHERE id = ? AND organization_id = ?')
    .get(req.params.id, req.user.organization_id);
  if (!accommodation) throw httpError('Alojamento não encontrado', 404);
  return accommodation;
}

function describe(req) {
  const organizationId = req.user.organization_id;
  const accommodation = owned(req);
  return {
    platforms: Object.fromEntries(Object.keys(PLATFORMS).map(p => [p, icalSync.platformStatus(organizationId, accommodation, p)])),
    export: icalExport.describe(organizationId, accommodation.id),
    // Como nos bloqueios, o último dia é inclusivo.
    conflicts: icalSync.conflicts(organizationId, accommodation.id).map(c => ({
      block_id: c.block_id, platform: c.platform, start_date: c.start_date, end_date: addDays(c.end_date, -1), detected_at: c.detected_at,
      reservation: { id: c.reservation_id, guest_name: c.guest_name, check_in: c.check_in, check_out: c.check_out, channel: c.channel },
    })),
  };
}
const send = (req, res) => res.json({ success: true, data: describe(req) });

// GET /api/accommodations/:id/ical
function status(req, res) { send(req, res); }

// POST /api/accommodations/:id/ical/sync  { platform? }
async function sync(req, res) {
  const accommodation = owned(req);
  const platform = req.body?.platform;
  if (platform !== undefined && !Object.hasOwn(PLATFORMS, String(platform))) throw httpError('Plataforma inválida.', 400);
  const platforms = platform ? [platform] : Object.keys(PLATFORMS);
  if (!platforms.some(p => accommodation[PLATFORMS[p].column])) throw httpError('Este alojamento não tem nenhum calendário para importar.', 400);
  await icalSync.syncAccommodation(req.user.organization_id, accommodation.id, platforms);
  send(req, res);
}

const audit = (req, action) => recordAudit({ organizationId: req.user.organization_id, userId: req.user.id, action, targetType: 'accommodation', targetId: req.params.id });

// POST /api/accommodations/:id/ical/export — cria (ou devolve o que já existe).
function enableExport(req, res) {
  owned(req);
  if (icalExport.enable(req.user.organization_id, req.params.id)) audit(req, 'ical_export.enabled');
  send(req, res);
}
// POST /api/accommodations/:id/ical/export/rotate — o endereço anterior deixa de funcionar.
function rotateExport(req, res) {
  owned(req);
  if (!icalExport.describe(req.user.organization_id, req.params.id).enabled) throw httpError('Este alojamento ainda não tem endereço de calendário.', 409);
  icalExport.enable(req.user.organization_id, req.params.id, { rotate: true });
  audit(req, 'ical_export.rotated');
  send(req, res);
}
// DELETE /api/accommodations/:id/ical/export
function disableExport(req, res) {
  owned(req);
  if (icalExport.disable(req.user.organization_id, req.params.id)) audit(req, 'ical_export.disabled');
  send(req, res);
}

// POST /api/accommodations/:id/ical/conflicts/ignore  { block_id, reservation_id }
function ignoreConflict(req, res) {
  owned(req);
  icalSync.ignoreConflict(req.user.organization_id, req.params.id, String(req.body?.block_id || ''), String(req.body?.reservation_id || ''));
  send(req, res);
}

// GET /api/public/ical/<token>.ics?para=airbnb|booking
function publicCalendar(req, res) {
  const record = icalExport.forToken(/^([a-f0-9]{64})\.ics$/.exec(req.params.file)?.[1] || '');
  if (!record) return res.status(404).type('text/plain').send('Calendário não encontrado.');
  // Conta suspensa, demonstração ou teste terminado: nunca um calendário vazio,
  // que abriria as datas nas plataformas. Com 503 elas ficam com o que têm.
  if (record.organization_status === 'suspended' || !require('../services/orgPolicy').publicPagesAllowed(record.organization_id)) {
    return res.status(503).set('Retry-After', '3600').type('text/plain').send('Calendário temporariamente indisponível.');
  }
  const target = req.query.para;
  if (target !== undefined && !icalExport.TARGETS.includes(target)) return res.status(400).type('text/plain').send('Parâmetro «para» inválido.');
  // A equipa a abrir o endereço no browser não conta como leitura da plataforma.
  const recordRead = req.method === 'GET' && !req.headers.cookie;
  res.set({ 'Content-Type': 'text/calendar; charset=utf-8', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline; filename="calendario.ics"', 'X-Robots-Tag': 'noindex' });
  res.send(icalExport.serve(record, target || null, { recordRead }));
}

module.exports = { status, sync, enableExport, rotateExport, disableExport, ignoreConflict, publicCalendar };
