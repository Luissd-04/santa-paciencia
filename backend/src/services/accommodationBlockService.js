const { db } = require('../config/database');
const { getAccommodationScope, getUnavailableAccommodationIds } = require('./availabilityRules');
const { httpError } = require('./httpError');

// Datas seguem a mesma convenção das reservas: start_date inclusivo, end_date
// exclusivo. Sobreposição => start_date < checkOut AND end_date > checkIn.
//
// Os bloqueios da equipa têm source 'manual'; os importados do Airbnb e do
// Booking.com (services/icalSync) têm a plataforma. Os que só devolvem datas
// que saíram daqui (sync_state 'echo') não ocupam nada.
const OCCUPIES = "sync_state != 'echo'";

// Evento importado (alias `b`) que já está registado como reserva: a mesma
// unidade, o canal da plataforma e as mesmas datas.
const MATCHED_SQL = `(b.source != 'manual' AND EXISTS (SELECT 1 FROM reservation_units mu
  JOIN reservations mr ON mr.id = mu.reservation_id AND mr.organization_id = mu.organization_id
  WHERE mu.organization_id = b.organization_id AND mu.accommodation_id = b.accommodation_id AND mr.status != 'cancelada'
    AND mr.channel = b.source AND mr.check_in = b.start_date AND mr.check_out = b.end_date))`;

// Evento importado que contradiz uma reserva (alias `b` e `r`). O «Not
// available» do Airbnb nunca é uma reserva de lá, por isso não é conflito.
const CONFLICT_SQL = `(b.source != 'manual' AND b.sync_state = 'block' AND NOT (b.source = 'airbnb' AND b.external_kind = 'unavailable')
  AND NOT EXISTS (SELECT 1 FROM json_each(CASE WHEN json_valid(b.conflict_ack) THEN b.conflict_ack ELSE '[]' END) WHERE value = r.id) AND NOT ${MATCHED_SQL})`;

const accommodationsOf = organizationId => db
  .prepare('SELECT id, type, parent_id FROM accommodations WHERE organization_id = ?')
  .all(organizationId);

// Um bloqueio importado pode coincidir com reservas que já existem (é um facto
// de fora, não se pode recusar). Para não prender a reserva:
//  - registar aqui a reserva que ele representa é permitido (`channel` da
//    plataforma, a mesma unidade e as mesmas datas);
//  - editar uma reserva ativa só é recusado se acrescentar noites sobrepostas.
// Com `strict` (cobrar online) recusa-se também a sobreposição que já existia,
// quando é uma possível reserva dupla.
function importedBlockApplies(block, { unit, checkIn, checkOut, channel, existing, existingScope, strict }) {
  if (channel && channel === block.source && unit === block.accommodation_id && checkIn === block.start_date && checkOut === block.end_date) return false;
  if (!existing || !existingScope.has(block.accommodation_id)) return true;
  if (strict) {
    return Boolean(db.prepare(`SELECT 1 FROM accommodation_blocks b JOIN reservations r ON r.id = ? WHERE b.id = ? AND ${CONFLICT_SQL}`).get(existing.id, block.id));
  }
  const from = block.start_date > checkIn ? block.start_date : checkIn;
  const to = block.end_date < checkOut ? block.end_date : checkOut;
  return from < existing.check_in || to > existing.check_out;
}

function existingStay(organizationId, accommodations, reservationId) {
  const existing = reservationId ? db.prepare("SELECT id, check_in, check_out FROM reservations WHERE id = ? AND organization_id = ? AND status != 'cancelada'")
    .get(reservationId, organizationId) : null;
  const units = existing ? db.prepare('SELECT accommodation_id FROM reservation_units WHERE reservation_id = ?').all(existing.id) : [];
  return { existing, existingScope: new Set(units.flatMap(u => getAccommodationScope(accommodations, u.accommodation_id))) };
}

// Devolve o primeiro bloqueio que colide com [checkIn, checkOut) para o
// alojamento indicado (considerando propriedade<->unidades), ou null.
// `reservationId`: a reserva que se está a editar ou a cobrar.
function findBlockConflict(organizationId, accommodationId, checkIn, checkOut, { reservationId = null, channel = null, strict = false } = {}) {
  const accommodations = accommodationsOf(organizationId);
  const idsToCheck = getAccommodationScope(accommodations, accommodationId);
  if (!idsToCheck.length) return null;

  const placeholders = idsToCheck.map(() => '?').join(',');
  const blocks = db.prepare(`
    SELECT id, accommodation_id, start_date, end_date, reason, source
    FROM accommodation_blocks
    WHERE organization_id = ?
      AND start_date < ?
      AND end_date > ?
      AND accommodation_id IN (${placeholders})
      AND ${OCCUPIES}
    ORDER BY (source != 'manual'), start_date
  `).all(organizationId, checkOut, checkIn, ...idsToCheck);
  if (!blocks.length || blocks[0].source === 'manual') return blocks[0] || null;
  const stay = existingStay(organizationId, accommodations, reservationId);
  return blocks.find(block => importedBlockApplies(block, { unit: accommodationId, checkIn, checkOut, channel, strict, ...stay })) || null;
}

// Devolve os ids de alojamentos indisponíveis por bloqueio no intervalo dado
// (expandidos para propriedade/unidades), para o endpoint de disponibilidade.
function getBlockedAccommodationIds(organizationId, checkIn, checkOut, { reservationId = null, channel = null } = {}) {
  const blocks = db.prepare(`
    SELECT id, accommodation_id, start_date, end_date, source
    FROM accommodation_blocks
    WHERE organization_id = ?
      AND start_date < ?
      AND end_date > ?
      AND ${OCCUPIES}
  `).all(organizationId, checkOut, checkIn);
  if (!blocks.length) return [];

  const accommodations = accommodationsOf(organizationId);
  const stay = blocks.some(b => b.source !== 'manual') ? existingStay(organizationId, accommodations, reservationId) : null;
  const blocked = new Set();
  for (const block of blocks) {
    for (const unit of getUnavailableAccommodationIds(accommodations, [block.accommodation_id])) {
      if (block.source === 'manual' || importedBlockApplies(block, { unit, checkIn, checkOut, channel, ...stay })) blocked.add(unit);
    }
  }
  return [...blocked];
}

// Os bloqueios importados mudam-se na plataforma de onde vieram.
function assertManual(block) {
  if (block.source === 'manual') return;
  const { label } = require('./icalUrls').PLATFORMS[block.source] || { label: 'calendário externo' };
  throw httpError(`Este bloqueio foi importado do ${label} e não pode ser alterado aqui. Altere-o no ${label}; a mudança chega na sincronização seguinte.`, 409, { code: 'imported_block' });
}

module.exports = { findBlockConflict, getBlockedAccommodationIds, assertManual, MATCHED_SQL, CONFLICT_SQL };
