const { db } = require('../config/database');
const { httpError } = require('./httpError');
const { getAccommodationScope, getUnavailableAccommodationIds } = require('./availabilityRules');
const { findBlockConflict, getBlockedAccommodationIds } = require('./accommodationBlockService');

// Primeira reserva ou bloqueio que ocupa [checkIn, checkOut) no alojamento
// (incluindo propriedade ↔ unidades). `kind` distingue os dois. `channel` e
// `strict` só contam para os bloqueios importados do Airbnb e do Booking.com.
function findConflict(org, unit, checkIn, checkOut, excludeId = null, { channel = null, strict = false } = {}) {
  const accommodations = db.prepare('SELECT id, type, parent_id FROM accommodations WHERE organization_id = ?').all(org);
  const ids = getAccommodationScope(accommodations, unit);
  if (!ids.length) return null;
  const reservation = db.prepare(`SELECT r.id FROM reservation_units u JOIN reservations r ON r.id = u.reservation_id AND r.organization_id = u.organization_id
    WHERE u.organization_id = ? AND u.accommodation_id IN (${ids.map(() => '?').join(',')})
    AND r.status != 'cancelada' AND r.check_in < ? AND r.check_out > ? AND (? IS NULL OR r.id != ?) LIMIT 1`)
    .get(org, ...ids, checkOut, checkIn, excludeId, excludeId);
  if (reservation) return { ...reservation, kind: 'reservation' };
  const block = findBlockConflict(org, unit, checkIn, checkOut, { reservationId: excludeId, channel, strict });
  return block ? { ...block, kind: 'block' } : null;
}

// Recusa a estadia com a mensagem certa para reserva ou bloqueio.
function assertAvailable(org, unit, checkIn, checkOut, excludeId = null, label = 'Este alojamento', channel = null) {
  const conflict = findConflict(org, unit, checkIn, checkOut, excludeId, { channel });
  if (!conflict) return;
  const message = conflict.kind === 'block'
    ? `${label === 'Este alojamento' ? 'Estas datas estão bloqueadas' : `${label} está bloqueado nessas datas`}${conflict.reason ? ` (${conflict.reason})` : ''}.`
    : `${label} já está ocupado nessas datas (reserva ${conflict.id}).`;
  throw httpError(message, 409);
}

function unavailableUnits(org, checkIn, checkOut, excludeId = null, channel = null) {
  const occupied = db.prepare(`SELECT DISTINCT u.accommodation_id FROM reservation_units u
    JOIN reservations r ON r.id = u.reservation_id AND r.organization_id = u.organization_id
    WHERE u.organization_id = ? AND r.status != 'cancelada' AND r.check_in < ? AND r.check_out > ?
    AND (? IS NULL OR r.id != ?)`).all(org, checkOut, checkIn, excludeId, excludeId).map(row => row.accommodation_id);
  const accommodations = db.prepare('SELECT id, type, parent_id FROM accommodations WHERE organization_id = ?').all(org);
  return [...new Set([...getUnavailableAccommodationIds(accommodations, occupied), ...getBlockedAccommodationIds(org, checkIn, checkOut, { reservationId: excludeId, channel })])];
}

function validateExtraUnits(org, units, mainId, checkIn, checkOut, excludeId, channel = null) {
  if (!Array.isArray(units) || units.length > 100) throw httpError('Unidades adicionais inválidas.', 400);
  const all = db.prepare('SELECT id, type, parent_id FROM accommodations WHERE organization_id = ?').all(org);
  const selected = new Set([mainId]);
  for (const unit of units) {
    const id = unit?.accommodation_id;
    if (id === mainId) continue; // payload antigo inclui a unidade principal
    if (!all.some(a => a.id === id) || selected.has(id)) throw httpError('Alojamento adicional inválido ou repetido.', 400);
    if (getAccommodationScope(all, id).some(scope => selected.has(scope)) || findConflict(org, id, checkIn, checkOut, excludeId, { channel })) {
      throw httpError('Alojamento adicional indisponível.', 409);
    }
    selected.add(id);
  }
}
module.exports = { findConflict, assertAvailable, unavailableUnits, validateExtraUnits };
