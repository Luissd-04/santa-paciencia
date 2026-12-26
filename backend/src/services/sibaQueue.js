// Fila dos boletins de alojamento (SIBA): uma linha por pessoa estrangeira,
// reserva e tipo (entrada ou saída). As linhas são recalculadas a partir das
// reservas (reconcile) na tarefa automática, ao abrir a lista e antes de cada
// envio; não há cópia dos dados do hóspede.
//
// Um boletim por pedido: uma recusa só afeta essa pessoa. A linha passa a
// «sending» com a tentativa gravada ANTES de contactar o serviço; se o processo
// cair ou a resposta não chegar, fica «uncertain» (a confirmar) e só volta a
// sair com confirmação de uma pessoa.
const { createHash, randomUUID } = require('crypto');
const { db } = require('../config/database');
const { httpError } = require('./httpError');
const { safeJson } = require('./json');
const { addDays } = require('./dates');
const rules = require('./sibaRules');
const configs = require('./sibaConfig');
const client = require('./sibaClient');

const UPCOMING_DAYS = 7;             // chegadas próximas, para pedir a tempo o que falta
const STUCK_MS = 5 * 60000;          // «sending» mais antigo do que isto: a confirmar
const BATCH = 25;                    // envios por passagem
const MAX_ATTEMPTS = 8;
const BACKOFF_MINUTES = [5, 15, 60, 180, 360, 720, 1440];
const ACCEPTED = ['aguardar_pagamento', 'confirmada', 'check_in', 'check_out'];
const UNSENT = ['missing_data', 'pending', 'rejected', 'failed'];
const STATES = [...UNSENT, 'sending', 'uncertain', 'sent'];
const REVIEW = {
  data_changed: 'Os dados mudaram depois de comunicados.',
  cancelled: 'A reserva foi cancelada depois de comunicada. Para anular, contacte siba@ssi.gov.pt.',
  person_removed: 'Esta pessoa saiu da reserva depois de comunicada.',
  not_foreign: 'A nacionalidade passou a portuguesa depois de comunicada.',
};
const isoNow = () => new Date().toISOString();
const digest = (...parts) => createHash('sha256').update(JSON.stringify(parts)).digest('hex');
const conflict = (message, reason) => httpError(message, 409, { code: 'SIBA_STATE', details: { reason } });

// ── Pessoas de uma reserva ──
// O titular (ficha) e os acompanhantes (guests_data, completados pela ficha
// própria quando existe). Lugares por preencher contam: também precisam de boletim.
const guestById = (organizationId, id) => db.prepare('SELECT * FROM guests WHERE id = ? AND organization_id = ?').get(id, organizationId);
function peopleOf(reservation, now) {
  const main = guestById(reservation.organization_id, reservation.guest_id) || {};
  const listed = safeJson(reservation.guests_data, []);
  // `place`: onde se corrige cada pessoa (ficha própria e/ou posição em guests_data).
  const companions = (Array.isArray(listed) ? listed : []).map((g, position) => [g, position])
    .filter(([g]) => g && typeof g === 'object' && g.id !== reservation.guest_id)
    .map(([g, position]) => {
      const own = g.id ? guestById(reservation.organization_id, g.id) : null;
      const filled = Object.fromEntries(Object.entries(g).filter(([, value]) => value !== null && value !== undefined && value !== ''));
      return [{ ...own, ...filled }, { guest_id: own?.id || null, position }];
    });
  const sources = [[main, { guest_id: main.id || null, position: null }], ...companions];
  while (sources.length < Math.min(Number(reservation.num_guests) || 1, 1000)) sources.push([{}, { guest_id: null, position: null }]);
  return sources.map(([source, place], index) => {
    const person = rules.buildPerson(source, now);
    const f = person.fields;
    const identity = !f ? null : f.Documento_Identificacao ? digest(reservation.id, 'doc', f.Documento_Identificacao)
      : f.Apelido ? digest(reservation.id, 'name', f.Apelido, f.Nome, f.Data_Nascimento) : null;
    return { index, source, place, identity, ...person };
  });
}
const fieldsFor = (person, reservation, kind) => ({ ...person.fields, Data_Entrada: reservation.check_in, ...(kind === 'exit' ? { Data_Saida: reservation.check_out } : {}) });
const dataHash = (person, reservation, kind) => digest(reservation.id, kind, fieldsFor(person, reservation, kind));

// Liga as pessoas atuais às linhas já existentes: primeiro pela identidade,
// depois pela posição. Assim, trocar a ordem dos acompanhantes não cria um
// segundo boletim da mesma pessoa.
function assignSlots(people, rows) {
  const free = new Map();
  for (const row of rows) if (!free.has(row.slot)) free.set(row.slot, { index: row.person_index, identity: row.identity_hash });
  let last = Math.max(-1, ...free.keys());
  const slots = new Map();
  const take = (person, match) => {
    if (slots.has(person)) return;
    for (const [slot, known] of free) if (match(known)) { slots.set(person, slot); free.delete(slot); return; }
  };
  for (const person of people) if (person.identity) take(person, known => known.identity === person.identity);
  for (const person of people) take(person, known => known.index === person.index);
  for (const person of people) if (!slots.has(person) && person.foreign !== false) slots.set(person, ++last);
  return slots;
}

const RESERVATION = `SELECT r.id, r.organization_id, r.accommodation_id, r.guest_id, r.check_in, r.check_out, r.status, r.num_guests, r.guests_data
  FROM reservations r JOIN guests g ON g.id = r.guest_id AND g.organization_id = r.organization_id
  WHERE r.organization_id = @org AND g.anonymized_at IS NULL`;
const COLUMNS = ['person_index', 'state', 'event_date', 'deadline', 'identity_hash', 'data_hash', 'environment', 'channel', 'sent_at', 'sent_by_user_id',
  'review_reason', 'review_ack', 'attempts', 'next_attempt_at', 'last_code', 'last_error'];

function store(row, patch) {
  const columns = COLUMNS.filter(c => Object.hasOwn(patch, c) && patch[c] !== row[c]);
  if (!columns.length) return false;
  db.prepare(`UPDATE siba_bulletins SET ${columns.map(c => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`)
    .run(...columns.map(c => patch[c]), isoNow(), row.id);
  return true;
}

function reconcileReservation(reservation, config, now) {
  const { id, organization_id: organizationId } = reservation;
  const rows = db.prepare('SELECT * FROM siba_bulletins WHERE reservation_id = ?').all(id);
  const active = Boolean(config) && ACCEPTED.includes(reservation.status);
  const wanted = {
    entry: active && reservation.check_in >= config.start_date && reservation.check_in <= addDays(now, UPCOMING_DAYS),
    exit: active && reservation.check_out >= config.start_date && reservation.check_out <= now,
  };
  if (!rows.length && !wanted.entry && !wanted.exit) return;
  const people = peopleOf(reservation, now);
  const slots = assignSlots(people, rows);
  const known = new Map(rows.map(row => [`${row.slot}|${row.kind}`, row]));

  for (const [person, slot] of slots) {
    for (const kind of ['entry', 'exit']) {
      const row = known.get(`${slot}|${kind}`);
      known.delete(`${slot}|${kind}`);
      const hash = person.foreign === false ? null : dataHash(person, reservation, kind);
      // O que foi para o ambiente de testes não conta como comunicado ao passar a produção.
      const testOnly = row?.environment === 'test' && row.channel !== 'manual' && config?.environment === 'production' && row.state !== 'sending';
      if (row && !testOnly && (['sending', 'uncertain'].includes(row.state) || row.sent_at)) {
        const reason = !ACCEPTED.includes(reservation.status) ? 'cancelled' : person.foreign === false ? 'not_foreign' : hash !== row.data_hash ? 'data_changed' : null;
        store(row, { person_index: person.index, ...(row.state === 'sending' ? {} : review(row, reason)),
          ...(person.identity && row.state === 'sent' && !reason ? { identity_hash: person.identity } : {}) });
        continue;
      }
      if (!wanted[kind] || person.foreign === false) { if (row) drop(row); continue; }
      const eventDate = kind === 'entry' ? reservation.check_in : reservation.check_out;
      const base = { person_index: person.index, event_date: eventDate, deadline: rules.deadlineFor(eventDate), identity_hash: person.identity };
      if (!row) {
        db.prepare(`INSERT INTO siba_bulletins (id, organization_id, reservation_id, slot, person_index, kind, state, event_date, deadline, identity_hash)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(randomUUID(), organizationId, id, slot, person.index, kind,
          person.issues.length ? 'missing_data' : 'pending', eventDate, base.deadline, person.identity);
        continue;
      }
      const fresh = { attempts: 0, next_attempt_at: null, last_code: null, last_error: null };
      if (testOnly) Object.assign(base, fresh, { environment: null, channel: null, sent_at: null, sent_by_user_id: null, data_hash: null, review_reason: null, review_ack: null });
      // Uma recusa ou falha só se esquece quando os dados mudam.
      const keep = !testOnly && ['rejected', 'failed'].includes(row.state) && row.data_hash === hash;
      if (person.issues.length) store(row, { ...base, state: 'missing_data' });
      else if (keep) store(row, base);
      else store(row, { ...base, state: 'pending', ...(row.state === 'pending' ? {} : fresh) });
    }
  }
  // Pessoas que já não estão na reserva.
  for (const row of known.values()) {
    if (row.state === 'sending') continue;
    if (row.state === 'uncertain' || row.sent_at) store(row, review(row, ACCEPTED.includes(reservation.status) ? 'person_removed' : 'cancelled'));
    else drop(row);
  }
}
// O aviso não volta depois de a equipa dizer que já o tratou (review_ack).
function review(row, reason) {
  if (!reason) return { review_reason: null, review_ack: null };
  return row.review_ack === reason ? { review_reason: null } : { review_reason: reason, review_ack: null };
}
const drop = row => db.prepare('DELETE FROM siba_bulletins WHERE id = ?').run(row.id);

// Recalcula a fila da organização (ou só de uma reserva).
function reconcile(organizationId, { reservationId = null } = {}) {
  const now = rules.today();
  return db.transaction(() => {
    const resolve = configs.resolver(organizationId);
    if (!resolve && !db.prepare('SELECT 1 FROM siba_bulletins WHERE organization_id = ? LIMIT 1').get(organizationId)) return;
    const reservations = db.prepare(`${RESERVATION} AND (@id IS NULL OR r.id = @id)
      AND ((r.check_in <= @until AND r.check_out >= @since)
        OR EXISTS (SELECT 1 FROM siba_bulletins b WHERE b.reservation_id = r.id AND b.state != 'sent'))`)
      .all({ org: organizationId, id: reservationId, until: addDays(now, UPCOMING_DAYS), since: addDays(now, -configs.LOOKBACK_DAYS) });
    for (const reservation of reservations) reconcileReservation(reservation, resolve?.(reservation.accommodation_id) || null, now);
  }).immediate();
}

// Um envio interrompido (processo que caiu a meio) fica por confirmar.
function recoverInterrupted(organizationId, olderThanMs = STUCK_MS) {
  const limit = new Date(Date.now() - olderThanMs).toISOString();
  db.transaction(() => {
    for (const row of db.prepare("SELECT id, last_submission_id FROM siba_bulletins WHERE organization_id = ? AND state = 'sending' AND last_attempt_at < ?").all(organizationId, limit)) {
      const at = isoNow(), text = 'O envio foi interrompido. O boletim pode ter sido recebido.';
      db.prepare("UPDATE siba_bulletins SET state = 'uncertain', last_code = 'INTERRUPTED', last_error = ?, updated_at = ? WHERE id = ?").run(text, at, row.id);
      db.prepare("UPDATE siba_submissions SET state = 'uncertain', return_code = 'INTERRUPTED', description = ?, finished_at = ? WHERE id = ? AND state = 'sending'").run(text, at, row.last_submission_id);
    }
  }).immediate();
}

// ── Leitura ──
function loadRow(organizationId, id) {
  const row = db.prepare('SELECT * FROM siba_bulletins WHERE id = ? AND organization_id = ?').get(String(id), organizationId);
  if (!row) throw httpError('Boletim não encontrado.', 404);
  return row;
}
const loadReservation = (organizationId, id) => db.prepare(`SELECT r.*, a.name AS accommodation_name, g.anonymized_at FROM reservations r
  JOIN guests g ON g.id = r.guest_id AND g.organization_id = r.organization_id
  LEFT JOIN accommodations a ON a.id = r.accommodation_id AND a.organization_id = r.organization_id
  WHERE r.id = ? AND r.organization_id = ?`).get(id, organizationId);
const personOf = (row, people) => people.find(p => p.index === row.person_index) || null;

// Porque é que este boletim não pode sair agora (null: pode).
function blocked(row, reservation, person, config, now) {
  if (row.state === 'sending') return ['sending', 'O envio está em curso.'];
  if (row.state === 'sent' && row.review_reason !== 'data_changed') return ['already_sent', 'Este boletim já foi comunicado.'];
  if (['cancelled', 'person_removed', 'not_foreign'].includes(row.review_reason)) return ['not_applicable', 'Este boletim já não se aplica à reserva.'];
  if (reservation.anonymized_at || !person || person.foreign === false || !ACCEPTED.includes(reservation.status)) return ['not_applicable', 'Este boletim já não se aplica à reserva.'];
  if (person.issues.length) return ['missing_data', 'Faltam dados do hóspede.'];
  if ((row.kind === 'entry' ? reservation.check_in : reservation.check_out) > now) return ['too_early', row.kind === 'entry' ? 'Só pode ser enviado a partir do dia da entrada.' : 'Só pode ser enviado a partir do dia da saída.'];
  if (!client.sendingEnabled()) return ['sending_off', client.SENDING_OFF];
  if (!config) return ['not_configured', 'Configure o SIBA para este alojamento.'];
  if (configs.missingOf(config).length) return ['config_incomplete', 'A configuração do SIBA está incompleta.'];
  if (row.kind === 'exit') {
    const entry = db.prepare("SELECT state FROM siba_bulletins WHERE reservation_id = ? AND slot = ? AND kind = 'entry'").get(row.reservation_id, row.slot);
    if (entry && entry.state !== 'sent') return ['entry_first', 'Envie primeiro a entrada desta pessoa.'];
  }
  return null;
}
const needsConfirmation = row => row.state === 'uncertain' || Boolean(row.sent_at);

function describer(organizationId) {
  const now = rules.today();
  const resolve = configs.resolver(organizationId);
  const cache = new Map();
  return row => {
    if (!cache.has(row.reservation_id)) {
      const reservation = loadReservation(organizationId, row.reservation_id);
      cache.set(row.reservation_id, { reservation, people: reservation.anonymized_at ? [] : peopleOf(reservation, now) });
    }
    const { reservation, people } = cache.get(row.reservation_id);
    const person = personOf(row, people);
    const config = resolve?.(reservation.accommodation_id) || null;
    const block = blocked(row, reservation, person, config, now);
    const open = row.state !== 'sent';
    const nationality = person?.fields?.Nacionalidade || null;
    const warnings = [...(person?.warnings || [])];
    if (open && (!block || block[0] === 'sending_off') && !checkedIn(row, reservation)) warnings.push({ field: 'reservation', message: row.kind === 'entry' ? 'O check-in ainda não foi marcado na reserva.' : 'O check-out ainda não foi marcado na reserva.' });
    return {
      id: row.id, reservation_id: row.reservation_id, reservation_status: reservation.status,
      accommodation: { id: reservation.accommodation_id, name: reservation.accommodation_name },
      kind: row.kind, state: row.state,
      person: { index: row.person_index, main: row.person_index === 0, guest_id: person?.place.guest_id || null, position: person?.place.position ?? null,
        name: reservation.anonymized_at ? 'Hóspede anonimizado' : person?.source.name || [person?.source.first_name, person?.source.last_name].filter(Boolean).join(' ') || null,
        nationality: nationality ? { code: nationality, name: rules.countryName(nationality) } : null },
      event_date: row.event_date, deadline: row.deadline,
      overdue: open && row.deadline < now, due_soon: open && row.event_date <= now && row.deadline >= now && row.deadline <= rules.addWorkingDays(now, 1),
      upcoming: open && row.event_date > now,
      issues: open || row.review_reason === 'data_changed' ? person?.issues || [] : [], warnings,
      review: row.review_reason ? { reason: row.review_reason, message: REVIEW[row.review_reason] } : null,
      can_send: !block, blocked: block ? { reason: block[0], message: block[1] } : null,
      requires_confirmation: !block && needsConfirmation(row),
      environment: row.environment, channel: row.channel, sent_at: row.sent_at,
      attempts: row.attempts, last_attempt_at: row.last_attempt_at, next_attempt_at: row.next_attempt_at,
      error: row.last_error && row.state !== 'sent' ? { code: row.last_code, message: row.last_error } : null,
    };
  };
}

const refresh = (organizationId, options) => { recoverInterrupted(organizationId); reconcile(organizationId, options); };

const SORTS = { deadline: 'b.deadline', event_date: 'b.event_date', sent_at: 'b.sent_at', updated_at: 'b.updated_at' };
const intParam = (value, fallback, max) => {
  if (value === undefined || value === '') return fallback;
  const number = Number(value);
  if (!Number.isInteger(number) || number < 1 || number > max) throw httpError('Paginação inválida.', 400);
  return number;
};
function list(organizationId, query = {}) {
  refresh(organizationId);
  const now = rules.today();
  const where = ['b.organization_id = ?'], params = [organizationId];
  const add = (sql, ...values) => { where.push(sql); params.push(...values); };
  const text = key => (typeof query[key] === 'string' ? query[key].trim() : '');
  if (text('state')) {
    const states = text('state').split(',');
    if (states.some(state => !STATES.includes(state))) throw httpError('Estado inválido.', 400);
    add(`b.state IN (${states.map(() => '?').join(',')})`, ...states);
  }
  if (text('kind')) {
    if (!['entry', 'exit'].includes(text('kind'))) throw httpError('Tipo inválido.', 400);
    add('b.kind = ?', text('kind'));
  }
  if (text('reservation_id')) add('b.reservation_id = ?', text('reservation_id'));
  if (text('accommodation_id')) add('r.accommodation_id = ?', text('accommodation_id'));
  for (const [key, operator] of [['from', '>='], ['to', '<=']]) {
    if (!text(key)) continue;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(text(key))) throw httpError('Data inválida.', 400);
    add(`b.event_date ${operator} ?`, text(key));
  }
  // `open`: por tratar (já aconteceu e falta comunicar, ou mudou depois de comunicado).
  if (text('open') === '1') add(`((b.state != 'sent' AND b.event_date <= ?) OR b.review_reason IS NOT NULL)`, now);
  if (text('review') === '1') add('b.review_reason IS NOT NULL');
  if (text('urgent') === '1') add(URGENT, now, rules.addWorkingDays(now, 1));
  if (text('when')) {
    if (!['due', 'upcoming'].includes(text('when'))) throw httpError('Período inválido.', 400);
    add(`b.event_date ${text('when') === 'due' ? '<=' : '>'} ?`, now);
  }
  if (text('attention') === '1') add(`(${ATTENTION})`, now, rules.addWorkingDays(now, 1));
  const sort = SORTS[text('sort') || 'deadline'];
  if (!sort) throw httpError('Ordenação inválida.', 400);
  const direction = text('direction') === 'desc' ? 'DESC' : 'ASC';
  const page = intParam(query.page, 1, 100000), limit = intParam(query.limit, 50, 100);
  const from = `FROM siba_bulletins b JOIN reservations r ON r.id = b.reservation_id WHERE ${where.join(' AND ')}`;
  const total = db.prepare(`SELECT COUNT(*) AS n ${from}`).get(...params).n;
  const rows = db.prepare(`SELECT b.* ${from} ORDER BY ${sort} ${direction}, b.reservation_id, b.person_index, b.kind LIMIT ? OFFSET ?`).all(...params, limit, (page - 1) * limit);
  return { data: rows.map(describer(organizationId)), pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

// Precisa de alguém: prazo a acabar ou passado, recusado, por confirmar, sem
// mais tentativas ou alterado depois do envio. Parâmetros: hoje e o dia útil seguinte.
const URGENT = "(b.state IN ('missing_data','pending','failed') AND b.event_date <= ? AND b.deadline <= ?)";
const ATTENTION = `b.state IN ('rejected','uncertain') OR b.review_reason IS NOT NULL OR ${URGENT}`;

// Só contagens, sem recalcular: serve o sino e o estado do sistema.
function attention(organizationId) {
  const now = rules.today(), soon = rules.addWorkingDays(now, 1);
  const open = "b.state IN ('missing_data','pending','failed')";
  const row = db.prepare(`SELECT COALESCE(SUM(${open} AND b.deadline < @now), 0) AS overdue,
      COALESCE(SUM(${open} AND b.event_date <= @now AND b.deadline BETWEEN @now AND @soon), 0) AS due_soon,
      COALESCE(SUM(b.state = 'rejected'), 0) AS rejected, COALESCE(SUM(b.state = 'uncertain'), 0) AS uncertain,
      COALESCE(SUM(b.review_reason IS NOT NULL), 0) AS review
    FROM siba_bulletins b WHERE b.organization_id = @org`).get({ org: organizationId, now, soon });
  return row;
}

// Números da página: o que já aconteceu, sem as chegadas próximas. «Comunicados
// este mês» não conta o que só foi para o ambiente de testes.
function counts(organizationId, now) {
  const row = db.prepare(`SELECT COALESCE(SUM(b.event_date <= @now AND b.state IN ('pending','failed')), 0) AS to_send,
      COALESCE(SUM(b.event_date <= @now AND b.state = 'missing_data'), 0) AS missing,
      COALESCE(SUM((b.event_date <= @now AND b.state != 'sent') OR b.review_reason IS NOT NULL), 0) AS open,
      COALESCE(SUM(b.state = 'sent'), 0) AS sent, COUNT(*) AS total
    FROM siba_bulletins b WHERE b.organization_id = @org`).get({ org: organizationId, now });
  const month = now.slice(0, 7);
  const sent = db.prepare("SELECT sent_at, environment, channel FROM siba_bulletins WHERE organization_id = ? AND state = 'sent' AND sent_at >= ?")
    .all(organizationId, addDays(`${month}-01`, -1)).filter(b => rules.today(new Date(b.sent_at)).slice(0, 7) === month);
  const tests = sent.filter(b => b.environment === 'test' && b.channel !== 'manual').length;
  return { ...row, sent_this_month: sent.length - tests, tested_this_month: tests };
}

function summary(organizationId) {
  refresh(organizationId);
  const now = rules.today();
  const states = Object.fromEntries(STATES.map(state => [state, 0]));
  for (const row of db.prepare('SELECT state, COUNT(*) AS n FROM siba_bulletins WHERE organization_id = ? GROUP BY state').all(organizationId)) states[row.state] = row.n;
  const saved = configs.list(organizationId);
  return {
    sending_enabled: client.sendingEnabled(), configured: saved.length > 0, ready: saved.length > 0 && saved.every(c => c.ready),
    external_allowed: require('./orgPolicy').externalAllowed(organizationId),
    establishments: saved.map(c => ({ id: c.id, accommodation_id: c.accommodation_id, accommodation_name: c.accommodation_name, establishment: c.establishment,
      environment: c.environment, auto_send: c.auto_send, ready: c.ready })),
    today: now, states, counts: counts(organizationId, now), attention: attention(organizationId),
    upcoming: db.prepare(`SELECT COUNT(*) AS n FROM siba_bulletins WHERE organization_id = ? AND state != 'sent' AND event_date > ?`).get(organizationId, now).n,
    next_deadline: db.prepare(`SELECT MIN(deadline) AS day FROM siba_bulletins WHERE organization_id = ? AND state IN (${UNSENT.map(() => '?').join(',')})`).get(organizationId, ...UNSENT).day,
  };
}

// A aplicação envia por este alojamento? Senão comunica-se no portal.
function sendsFromHere(organizationId, accommodationId) {
  const config = client.sendingEnabled() && configs.resolver(organizationId)?.(accommodationId);
  return Boolean(config) && !configs.missingOf(config).length && require('./orgPolicy').externalAllowed(organizationId);
}

const maskNumber = value => (value ? `${'•'.repeat(Math.max(0, value.length - 3))}${value.slice(-3)}` : null);

// Validação de um boletim: o que falta e o que vai no ficheiro (documento só
// com os últimos três caracteres).
function detail(organizationId, id) {
  const { reservation_id: reservationId } = loadRow(organizationId, id);
  refresh(organizationId, { reservationId });
  const row = loadRow(organizationId, id);
  const reservation = loadReservation(organizationId, row.reservation_id);
  const person = reservation.anonymized_at ? null : personOf(row, peopleOf(reservation, rules.today()));
  const fields = person?.fields ? fieldsFor(person, reservation, row.kind) : null;
  // Quem comunica à mão precisa do número completo para o escrever no portal
  // (só proprietário e gestores chegam aqui, como na ficha do hóspede).
  return { ...describer(organizationId)(row),
    countries: Object.fromEntries([fields?.Nacionalidade, fields?.Pais_Emissor_Documento, fields?.Pais_Residencia_Origem].filter(Boolean).map(code => [code, rules.countryName(code)])),
    portal: sendsFromHere(organizationId, reservation.accommodation_id) ? null : fields,
    preview: fields && { ...fields, Documento_Identificacao: maskNumber(fields.Documento_Identificacao) },
    history: history(organizationId, { bulletin_id: row.id, limit: 100 }).data };
}

function history(organizationId, query = {}) {
  const page = intParam(query.page, 1, 100000), limit = intParam(query.limit, 50, 100);
  const bulletinId = query.bulletin_id ? String(query.bulletin_id) : null;
  const where = 'WHERE s.organization_id = @org AND (@bulletin IS NULL OR s.bulletin_id = @bulletin)';
  const params = { org: organizationId, bulletin: bulletinId };
  const total = db.prepare(`SELECT COUNT(*) AS n FROM siba_submissions s ${where}`).get(params).n;
  const data = db.prepare(`SELECT s.id, s.bulletin_id, b.reservation_id, b.kind, b.person_index, s.state, s.trigger, s.environment, s.nipc, s.establishment, s.file_number,
      s.return_code, s.description, s.started_at, s.finished_at, s.user_id, u.name AS user_name
    FROM siba_submissions s JOIN siba_bulletins b ON b.id = s.bulletin_id LEFT JOIN users u ON u.id = s.user_id
    ${where} ORDER BY s.started_at DESC, s.rowid DESC LIMIT @limit OFFSET @offset`).all({ ...params, limit, offset: (page - 1) * limit })
    .map(({ user_id: userId, user_name: userName, establishment, ...row }) => ({ ...row, establishment: establishment === null ? null : String(establishment).padStart(2, '0'),
      user: userId ? { id: userId, name: userName } : null }));
  return { data, pagination: { page, limit, total, pages: Math.max(1, Math.ceil(total / limit)) } };
}

// ── Envio ──
const checkedIn = (row, reservation) => (row.kind === 'entry' ? ['check_in', 'check_out'] : ['check_out']).includes(reservation.status);

// Reserva o boletim para envio, numa transação: a partir daqui nenhum outro
// pedido o apanha, e a tentativa fica gravada mesmo que o processo caia.
function claim(organizationId, id, { userId = null, trigger, confirm = false }) {
  return db.transaction(() => {
    reconcile(organizationId, { reservationId: loadRow(organizationId, id).reservation_id });
    const row = loadRow(organizationId, id);
    const reservation = loadReservation(organizationId, row.reservation_id);
    const now = rules.today();
    const person = reservation.anonymized_at ? null : personOf(row, peopleOf(reservation, now));
    const config = configs.resolver(organizationId)?.(reservation.accommodation_id) || null;
    const block = blocked(row, reservation, person, config, now);
    if (block) throw conflict(block[1], block[0]);
    if (needsConfirmation(row) && !confirm) {
      throw conflict(row.state === 'uncertain' ? 'Este boletim pode já ter sido recebido. Confirme no portal do SIBA antes de reenviar.'
        : 'Este boletim já foi comunicado. Confirme que quer enviar os dados novos.', 'confirm_resend');
    }
    const url = client.endpoint(config.environment);
    const accessKey = configs.accessKey(config);
    const fields = fieldsFor(person, reservation, row.kind);
    const fileNumber = configs.nextFileNumber(config);
    const submissionId = randomUUID(), at = isoNow();
    db.prepare(`INSERT INTO siba_submissions (id, organization_id, bulletin_id, environment, nipc, establishment, file_number, state, trigger, user_id, started_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'sending', ?, ?, ?)`).run(submissionId, organizationId, row.id, config.environment, config.nipc, config.establishment, fileNumber, trigger, userId, at);
    db.prepare(`UPDATE siba_bulletins SET state = 'sending', data_hash = ?, identity_hash = ?, environment = ?, attempts = attempts + 1, last_attempt_at = ?,
      next_attempt_at = NULL, last_submission_id = ?, review_reason = NULL, review_ack = NULL, updated_at = ? WHERE id = ?`)
      .run(dataHash(person, reservation, row.kind), person.identity, config.environment, at, submissionId, at, row.id);
    const xml = require('./sibaXml').buildMovimento({ unit: configs.unitOf(config), bulletins: [fields], fileNumber, date: now });
    return { row: { ...row, attempts: row.attempts + 1 }, submissionId, fields, environment: config.environment, fileNumber,
      request: { url, nipc: config.nipc, establishment: config.establishment, accessKey, xml } };
  }).immediate();
}

// A explicação do SIBA pode repetir dados do hóspede ou a chave: saem antes de guardar.
function scrub(text, { fields, request }) {
  let out = String(text || '');
  const secrets = [request.accessKey, fields.Documento_Identificacao, fields.Apelido, fields.Nome, ...`${fields.Apelido} ${fields.Nome}`.split(' '),
    fields.Data_Nascimento, fields.Data_Nascimento.replaceAll('-', ''), fields.Data_Nascimento.split('-').reverse().join('-'), fields.Data_Nascimento.split('-').reverse().join('/')];
  for (const secret of [...new Set(secrets)].filter(s => s && s.length > 2).sort((a, b) => b.length - a.length)) {
    out = out.replace(new RegExp(secret.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'), '…');
  }
  return out || null;
}

function finish(organizationId, claimed, result, { userId, trigger }) {
  const at = isoNow(), { row, submissionId } = claimed;
  const description = scrub(result.description, claimed);
  const sent = result.state === 'sent';
  const retry = result.state === 'failed' && row.attempts < MAX_ATTEMPTS
    ? new Date(Date.now() + BACKOFF_MINUTES[Math.min(row.attempts - 1, BACKOFF_MINUTES.length - 1)] * 60000).toISOString() : null;
  db.transaction(() => {
    db.prepare('UPDATE siba_submissions SET state = ?, return_code = ?, description = ?, http_status = ?, finished_at = ? WHERE id = ?')
      .run(result.state, result.code, description, result.httpStatus, at, submissionId);
    // Só se esta tentativa ainda for a última (uma resposta tardia não desfaz uma decisão da equipa).
    db.prepare(`UPDATE siba_bulletins SET state = @state, last_code = @code, last_error = @error, next_attempt_at = @retry, updated_at = @at,
        attempts = CASE WHEN @sent THEN 0 ELSE attempts END, channel = CASE WHEN @sent THEN 'webservice' ELSE channel END,
        sent_at = CASE WHEN @sent THEN @at ELSE sent_at END, sent_by_user_id = CASE WHEN @sent THEN @user ELSE sent_by_user_id END
      WHERE id = @id AND last_submission_id = @submission AND state IN ('sending','uncertain')`)
      .run({ state: result.state, code: result.code, error: sent ? null : description, retry, at, sent: sent ? 1 : 0, user: userId, id: row.id, submission: submissionId });
  }).immediate();
  require('./auditLog').recordAudit({ organizationId, userId, action: `siba.bulletin_${result.state}`, targetType: 'siba_bulletin', targetId: row.id,
    meta: { reservation_id: row.reservation_id, kind: row.kind, environment: claimed.environment, file_number: claimed.fileNumber, trigger, code: result.code } });
}

async function deliver(organizationId, id, options) {
  client.assertSending();
  if (!require('./orgPolicy').externalAllowed(organizationId)) throw httpError('Os envios ao SIBA estão desligados neste ambiente.', 403);
  const claimed = claim(organizationId, id, options);
  const result = await client.deliver(claimed.request);
  if (db.open) finish(organizationId, claimed, result, options);
  return result;
}

async function sendOne(organizationId, id, { userId, confirm = false }) {
  client.assertSending();
  recoverInterrupted(organizationId);
  await deliver(organizationId, id, { userId, trigger: 'manual', confirm });
  return detail(organizationId, id);
}

// Envia o que está pronto, pela ordem do prazo e com as entradas primeiro. Para
// à primeira falha do serviço ou à segunda recusa seguida com o mesmo código
// (chave ou dados da unidade errados), para não estragar a fila toda.
async function sendPending(organizationId, { userId = null, trigger = 'manual', limit = BATCH, check = () => {} } = {}) {
  client.assertSending();
  refresh(organizationId);
  if (!require('./orgPolicy').externalAllowed(organizationId)) throw httpError('Os envios ao SIBA estão desligados neste ambiente.', 403);
  const automatic = trigger === 'automatic';
  const result = { sent: 0, rejected: 0, failed: 0, uncertain: 0, skipped: 0, remaining: 0, stopped: null };
  const tried = new Set();
  let lastRejection = null;
  const next = () => {
    const now = rules.today();
    const resolve = configs.resolver(organizationId);
    // Um reenvio (sent_at preenchido) nunca sai sozinho.
    const rows = db.prepare(`SELECT * FROM siba_bulletins WHERE organization_id = ? AND state IN ('pending','failed') AND sent_at IS NULL AND event_date <= ?
      ORDER BY deadline, kind = 'exit', reservation_id, person_index`).all(organizationId, now).filter(row => !tried.has(row.id));
    const ready = rows.filter(row => {
      if (automatic && row.state === 'failed' && (!row.next_attempt_at || row.next_attempt_at > isoNow())) return false;
      const reservation = loadReservation(organizationId, row.reservation_id);
      const config = resolve?.(reservation.accommodation_id) || null;
      if (automatic && (!config?.auto_send || config.environment !== 'production' || !checkedIn(row, reservation))) return false;
      return !blocked(row, reservation, reservation.anonymized_at ? null : personOf(row, peopleOf(reservation, now)), config, now);
    });
    return { row: ready[0], count: ready.length };
  };
  let candidate = next();
  while (candidate.row && tried.size < limit) {
    check();
    tried.add(candidate.row.id);
    let outcome;
    try { outcome = await deliver(organizationId, candidate.row.id, { userId, trigger }); }
    catch (error) {
      // Outro pedido apanhou-o entretanto, ou os dados mudaram.
      if (!['SIBA_STATE', 'SIBA_KEY'].includes(error.code) && error.status !== 404) throw error;
      result.skipped++; candidate = next(); continue;
    }
    if (!db.open) return result;
    result[outcome.state]++;
    if (['failed', 'uncertain'].includes(outcome.state)) result.stopped = outcome.state;
    else if (outcome.state === 'rejected' && lastRejection === outcome.code) result.stopped = 'rejected';
    lastRejection = outcome.state === 'rejected' ? outcome.code : null;
    candidate = next();
    if (result.stopped) break;
  }
  result.remaining = candidate.count;
  return result;
}

// ── Decisões da equipa ──
function decide(organizationId, id, userId, action, work) {
  recoverInterrupted(organizationId);
  db.transaction(() => {
    reconcile(organizationId, { reservationId: loadRow(organizationId, id).reservation_id });
    const row = loadRow(organizationId, id);
    const reservation = loadReservation(organizationId, row.reservation_id);
    const person = reservation.anonymized_at ? null : personOf(row, peopleOf(reservation, rules.today()));
    const submissionState = work(row, person && person.foreign !== false ? { data_hash: dataHash(person, reservation, row.kind), identity_hash: person.identity } : {});
    if (submissionState) {
      const at = isoNow(), submissionId = randomUUID();
      db.prepare(`INSERT INTO siba_submissions (id, organization_id, bulletin_id, state, trigger, user_id, started_at, finished_at) VALUES (?, ?, ?, ?, 'manual', ?, ?, ?)`)
        .run(submissionId, organizationId, row.id, submissionState, userId, at, at);
      // A resposta tardia de um envio anterior já não altera a linha.
      db.prepare('UPDATE siba_bulletins SET last_submission_id = ? WHERE id = ?').run(submissionId, row.id);
    }
    require('./auditLog').recordAudit({ organizationId, userId, action, targetType: 'siba_bulletin', targetId: row.id, meta: { reservation_id: row.reservation_id, kind: row.kind } });
  }).immediate();
  return detail(organizationId, id);
}

// Comunicado fora da aplicação (portal do SIBA), ou um «a confirmar» que afinal chegou.
const markCommunicated = (organizationId, id, userId) => decide(organizationId, id, userId, 'siba.marked_communicated', (row, hashes) => {
  if (row.state === 'sending') throw conflict('O envio está em curso.', 'sending');
  if (row.state === 'sent' && !row.review_reason) throw conflict('Este boletim já foi comunicado.', 'already_sent');
  if (row.event_date > rules.today()) throw conflict('A data deste boletim ainda não chegou.', 'too_early');
  store(row, { ...hashes, state: 'sent', channel: 'manual', sent_at: isoNow(), sent_by_user_id: userId, attempts: 0, next_attempt_at: null, last_code: null, last_error: null,
    review_reason: null, review_ack: row.review_reason && row.review_reason !== 'data_changed' ? row.review_reason : null });
  return 'manual';
});
// Desfazer uma marcação manual feita por engano.
const reopen = (organizationId, id, userId) => decide(organizationId, id, userId, 'siba.reopened', row => {
  if (row.state !== 'sent' || row.channel !== 'manual') throw conflict('Só se desfaz uma marcação manual.', 'not_manual');
  // Volta ao que o último envio pelo serviço deixou: um «a confirmar» ou um
  // boletim já aceite não passam a «por enviar».
  const previous = db.prepare(`SELECT state, environment, finished_at, user_id FROM siba_submissions WHERE bulletin_id = ? AND state NOT IN ('manual','reopened','sending')
    ORDER BY started_at DESC, rowid DESC LIMIT 1`).get(row.id);
  const clear = { channel: null, sent_at: null, sent_by_user_id: null, environment: previous?.environment || null, review_reason: null, review_ack: null };
  if (previous?.state === 'uncertain') store(row, { ...clear, state: 'uncertain', last_code: 'REOPENED', last_error: 'Envio anterior por confirmar.' });
  else if (previous?.state === 'sent') store(row, { ...clear, channel: 'webservice', sent_at: previous.finished_at, sent_by_user_id: previous.user_id, data_hash: null });
  else store(row, { ...clear, state: 'pending', data_hash: null });
  return 'reopened';
});
// «Já tratei disto»: o aviso de alteração depois do envio sai; não envia nada.
const acknowledge = (organizationId, id, userId) => decide(organizationId, id, userId, 'siba.review_acknowledged', (row, hashes) => {
  if (!row.review_reason) throw conflict('Não há nada por rever neste boletim.', 'no_review');
  store(row, { review_reason: null, ...(row.review_reason === 'data_changed' ? hashes : { review_ack: row.review_reason }) });
});

// ── Tarefa automática e apagamento de dados ──
async function runScheduled(assertLease = () => {}) {
  for (const { id } of db.prepare('SELECT id FROM organizations WHERE id IN (SELECT organization_id FROM siba_configs UNION SELECT organization_id FROM siba_bulletins)').all()) {
    assertLease();
    try {
      refresh(id);
      const automatic = db.prepare("SELECT 1 FROM siba_configs WHERE organization_id = ? AND auto_send = 1 AND environment = 'production'").get(id);
      const suspended = db.prepare('SELECT status FROM organizations WHERE id = ?').get(id)?.status === 'suspended';
      if (!client.sendingEnabled() || !automatic || suspended || !require('./orgPolicy').externalAllowed(id)) continue;
      const result = await sendPending(id, { trigger: 'automatic', check: assertLease });
      if (result.sent || result.rejected || result.failed || result.uncertain) require('./liveUpdates').publish(id);
    } catch (error) { console.error(`SIBA (${id}):`, error.message); }
    if (!db.open) return;
  }
}

// Anonimização: o que não foi enviado sai; do que foi, fica só o comprovativo
// (tipo, datas, número do ficheiro e resultado), sem nada que leve à pessoa.
const transmitting = (organizationId, reservationIds) => reservationIds.some(id =>
  db.prepare("SELECT 1 FROM siba_bulletins WHERE organization_id = ? AND reservation_id = ? AND state IN ('sending','uncertain') LIMIT 1").get(organizationId, id));
function eraseReservations(organizationId, reservationIds) {
  for (const id of reservationIds) {
    db.prepare('DELETE FROM siba_bulletins WHERE organization_id = ? AND reservation_id = ? AND sent_at IS NULL').run(organizationId, id);
    db.prepare(`UPDATE siba_submissions SET description = NULL WHERE bulletin_id IN (SELECT id FROM siba_bulletins WHERE organization_id = ? AND reservation_id = ?)`).run(organizationId, id);
    db.prepare(`UPDATE siba_bulletins SET state = 'sent', identity_hash = NULL, data_hash = NULL, last_error = NULL, review_reason = NULL, review_ack = NULL, next_attempt_at = NULL
      WHERE organization_id = ? AND reservation_id = ?`).run(organizationId, id);
  }
}

// Avisos do sino para a gestão, sem nomes de hóspedes.
function notifications(organizationId) {
  const a = attention(organizationId);
  const n = (count, one, many) => `${count} ${count === 1 ? one : many}`;
  const out = [];
  const add = (type, priority, title, subtitle, icon = 'circle-alert') => out.push({ type, priority, icon, title, subtitle });
  if (a.overdue) add('siba_overdue', 'high', 'SIBA: prazo ultrapassado', `${n(a.overdue, 'boletim', 'boletins')} de alojamento por comunicar.`);
  if (a.due_soon) add('siba_due', 'high', 'SIBA: prazo a terminar', `${n(a.due_soon, 'boletim', 'boletins')} de alojamento para comunicar até ao próximo dia útil.`, 'clock');
  if (a.rejected) add('siba_rejected', 'high', 'SIBA: boletim recusado', `${n(a.rejected, 'boletim recusado', 'boletins recusados')}. Corrija os dados e volte a comunicar.`);
  if (a.uncertain) add('siba_uncertain', 'high', 'SIBA: envio por confirmar', `${n(a.uncertain, 'envio', 'envios')} sem resposta. Confirme no portal do SIBA antes de repetir.`, 'timer');
  if (a.review) add('siba_review', 'medium', 'SIBA: dados alterados depois de comunicar', `${n(a.review, 'boletim', 'boletins')} para rever.`);
  return out;
}

module.exports = { REVIEW, STATES, reconcile, recoverInterrupted, list, summary, detail, history, sendOne, sendPending, markCommunicated, reopen, acknowledge,
  runScheduled, attention, notifications, transmitting, eraseReservations };
