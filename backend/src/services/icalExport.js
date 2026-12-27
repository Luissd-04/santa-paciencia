// Calendário iCal que o Airbnb e o Booking.com leem de cada alojamento
// (GET /api/public/ical/<token>.ics): reservas e bloqueios que ocupam a unidade,
// sem dados pessoais. O token é a única proteção do endereço.
const { createHash } = require('crypto');
const { db } = require('../config/database');
const { getAccommodationScope } = require('./availabilityRules');
const { MATCHED_SQL } = require('./accommodationBlockService');
const { localDay } = require('./dates');
const { newToken, absoluteUrl } = require('./publicLinks');

const TARGETS = ['airbnb', 'booking'];
const TOKEN = /^[a-f0-9]{64}$/;

// O que ocupa a unidade de hoje em diante. Para uma plataforma ficam de fora as
// reservas e os bloqueios que vieram dela para esta mesma unidade (seriam um
// eco); os das unidades ligadas (casa ↔ quartos) seguem, porque lá são outro
// anúncio. Um bloqueio que repete uma reserva já registada não se duplica.
function exportItems(organizationId, accommodationId, platform = null, today = localDay()) {
  const accommodations = db.prepare('SELECT id, type, parent_id FROM accommodations WHERE organization_id = ?').all(organizationId);
  const scope = getAccommodationScope(accommodations, accommodationId);
  if (!scope.length) return [];
  const marks = scope.map(() => '?').join(',');
  const reservations = db.prepare(`SELECT DISTINCT r.id, r.check_in AS start, r.check_out AS end, COALESCE(r.updated_at, r.created_at) AS stamp
    FROM reservation_units u JOIN reservations r ON r.id = u.reservation_id AND r.organization_id = u.organization_id
    WHERE u.organization_id = ? AND u.accommodation_id IN (${marks}) AND r.status != 'cancelada' AND r.check_out > ?
      AND NOT (r.channel IS ? AND EXISTS (SELECT 1 FROM reservation_units own WHERE own.reservation_id = r.id AND own.accommodation_id = ?))`)
    .all(organizationId, ...scope, today, platform, accommodationId);
  const blocks = db.prepare(`SELECT b.id, b.start_date AS start, b.end_date AS end, COALESCE(b.updated_at, b.created_at) AS stamp, b.source, b.external_kind AS kind
    FROM accommodation_blocks b WHERE b.organization_id = ? AND b.accommodation_id IN (${marks}) AND b.end_date > ? AND b.sync_state = 'block'
      AND NOT (b.source IS ? AND b.accommodation_id = ?) AND NOT ${MATCHED_SQL}`)
    .all(organizationId, ...scope, today, platform, accommodationId);
  return [
    ...reservations.map(r => ({ ...r, type: 'reservation', imported: false, summary: 'Reservado' })),
    ...blocks.map(b => ({ ...b, type: 'block', imported: b.source !== 'manual', summary: b.kind === 'reserved' ? 'Reservado' : 'Indisponível' })),
  ].sort((a, b) => a.start.localeCompare(b.start) || a.id.localeCompare(b.id));
}

// Linhas até 75 bytes, sem partir caracteres (RFC 5545, 3.1).
function fold(line) {
  const out = [];
  let current = '', bytes = 0;
  for (const char of line) {
    const size = Buffer.byteLength(char);
    if (bytes + size > 75) { out.push(current); current = ' '; bytes = 1; }
    current += char; bytes += size;
  }
  return [...out, current].join('\r\n');
}

const compactDay = day => day.slice(0, 10).replaceAll('-', '');
// «AAAA-MM-DD HH:MM:SS» (UTC, SQLite) ou ISO → AAAAMMDDTHHMMSSZ. Vem do próprio
// registo, para o ficheiro só mudar quando as datas mudam.
function stamp(value) {
  const text = String(value || '');
  const date = new Date(/^\d{4}-\d{2}-\d{2} /.test(text) ? `${text.replace(' ', 'T')}Z` : text);
  return (Number.isNaN(date.getTime()) ? new Date(0) : date).toISOString().replace(/[-:]/g, '').replace(/\.\d+Z$/, 'Z');
}

function render(accommodationId, items) {
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Santa Paciencia//Calendario//PT', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH'];
  for (const item of items) {
    const uid = createHash('sha256').update(`${accommodationId}:${item.type}:${item.id}`).digest('hex').slice(0, 40);
    lines.push('BEGIN:VEVENT', `UID:${uid}@santapaciencia`, `DTSTAMP:${stamp(item.stamp)}`,
      `DTSTART;VALUE=DATE:${compactDay(item.start)}`, `DTEND;VALUE=DATE:${compactDay(item.end)}`,
      `SUMMARY:${item.summary}`, 'TRANSP:OPAQUE', 'END:VEVENT');
  }
  lines.push('END:VCALENDAR');
  return `${lines.map(fold).join('\r\n')}\r\n`;
}

const row = (organizationId, accommodationId) =>
  db.prepare('SELECT * FROM ical_exports WHERE organization_id = ? AND accommodation_id = ?').get(organizationId, accommodationId);

// `served`: as datas que a plataforma já leu. É o que permite à importação
// distinguir uma reserva de lá de um eco do que daqui saiu (services/icalSync).
function servedDates(organizationId, accommodationId, platform) {
  const current = row(organizationId, accommodationId);
  const parse = value => { try { return JSON.parse(value || '[]'); } catch { return []; } };
  return new Set([...parse(current?.[`${platform}_served`]), ...parse(current?.any_served)]);
}

function forToken(token) {
  return TOKEN.test(String(token)) ? db.prepare(`SELECT e.*, o.status AS organization_status
    FROM ical_exports e JOIN organizations o ON o.id = e.organization_id WHERE e.token = ?`).get(token) || null : null;
}

function serve(record, platform, { recordRead = true } = {}) {
  const items = exportItems(record.organization_id, record.accommodation_id, platform);
  if (recordRead) {
    const column = platform || 'any';
    db.prepare(`UPDATE ical_exports SET ${column}_read_at = ?, ${column}_served = ? WHERE accommodation_id = ?`)
      .run(new Date().toISOString(), JSON.stringify([...new Set(items.map(i => `${i.start}/${i.end}`))]), record.accommodation_id);
  }
  return render(record.accommodation_id, items);
}

// Cria o endereço; se já existir, devolve o mesmo. `rotate` troca o token (o
// antigo deixa de responder) e conserva o que as plataformas já leram.
function enable(organizationId, accommodationId, { rotate = false } = {}) {
  const current = row(organizationId, accommodationId);
  if (current && !rotate) return false;
  db.prepare(`INSERT INTO ical_exports (accommodation_id, organization_id, token, created_at) VALUES (?, ?, ?, ?)
    ON CONFLICT(accommodation_id) DO UPDATE SET token = excluded.token, created_at = excluded.created_at,
      airbnb_read_at = NULL, booking_read_at = NULL, any_read_at = NULL`)
    .run(accommodationId, organizationId, newToken(), new Date().toISOString());
  return true;
}

const disable = (organizationId, accommodationId) =>
  db.prepare('DELETE FROM ical_exports WHERE organization_id = ? AND accommodation_id = ?').run(organizationId, accommodationId).changes > 0;

function describe(organizationId, accommodationId) {
  const current = row(organizationId, accommodationId);
  if (!current) return { enabled: false, created_at: null, ical_export_urls: null, last_read_at: { airbnb: null, booking: null, other: null } };
  const url = absoluteUrl(`/api/public/ical/${current.token}.ics`);
  return {
    enabled: true, created_at: current.created_at,
    ical_export_urls: { airbnb: `${url}?para=airbnb`, booking: `${url}?para=booking`, other: url },
    last_read_at: { airbnb: current.airbnb_read_at, booking: current.booking_read_at, other: current.any_read_at },
  };
}

module.exports = { TARGETS, exportItems, render, servedDates, forToken, serve, enable, disable, describe };
