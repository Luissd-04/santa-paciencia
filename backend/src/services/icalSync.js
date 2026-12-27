// Importação dos calendários iCal do Airbnb e do Booking.com. Cada evento passa
// a um bloqueio (accommodation_blocks) com a origem da plataforma; nunca cria
// reservas nem hóspedes e nunca toca nos bloqueios da equipa. Do evento só se
// guardam as datas e o identificador: a descrição pode trazer dados do hóspede.
//
// Só um calendário lido por inteiro altera bloqueios. Uma falha (rede, HTML,
// corpo cortado) fica no estado da ligação e os bloqueios ficam como estavam.
const { randomUUID } = require('crypto');
const { db } = require('../config/database');
const { httpError } = require('./httpError');
const orgPolicy = require('./orgPolicy');
const { PLATFORMS, isAllowed, fingerprint } = require('./icalUrls');
const { parseCalendar, IcalError } = require('./icalParser');
const { exportItems, servedDates } = require('./icalExport');
const { CONFLICT_SQL } = require('./accommodationBlockService');
const { localDay } = require('./dates');

const TIMEOUT_MS = 15000;
const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 3;
const PARALLEL = 4;
// Tempo dado à plataforma para reabrir as datas depois de a origem de um eco
// desaparecer. Passado este prazo, o que lá continuar fechado passa a contar.
const ECHO_GRACE_MS = 24 * 60 * 60 * 1000;

// Pedido HTTP substituível nos testes (sem rede).
const deps = { fetch: (url, options) => require('./httpClient').fetchWithTimeout(url, options) };

// ── Pedido à plataforma ──

async function readBody(response) {
  if (Number(response.headers.get('content-length')) > MAX_BYTES) throw new IcalError('O calendário é demasiado grande.');
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > MAX_BYTES) throw new IcalError('O calendário é demasiado grande.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Segue os redirecionamentos à mão: cada destino tem de ser da plataforma.
async function download(platform, address) {
  const signal = AbortSignal.timeout(TIMEOUT_MS);
  let url = address;
  for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
    if (!isAllowed(platform, url)) {
      throw new IcalError(hop ? 'O endereço redirecionou para fora da plataforma.' : 'O endereço guardado não é um endereço de calendário aceite. Copie-o de novo da plataforma.');
    }
    const response = await deps.fetch(url, { redirect: 'manual', signal, headers: { Accept: 'text/calendar, */*;q=0.5', 'User-Agent': 'Mozilla/5.0 (compatible; CalendarSync/1.0)' } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get('location');
      await response.body?.cancel().catch(() => {});
      if (!location) throw new IcalError('A plataforma respondeu com um redirecionamento inválido.');
      try { url = new URL(location, url).href; } catch { throw new IcalError('A plataforma respondeu com um redirecionamento inválido.'); }
      continue;
    }
    if (response.status !== 200) {
      await response.body?.cancel().catch(() => {});
      throw new IcalError([401, 403, 404, 410].includes(response.status)
        ? `A plataforma recusou o endereço (${response.status}). Pode ter sido substituído: copie-o de novo.`
        : `A plataforma respondeu com um erro (${response.status}).`);
    }
    if (/html/i.test(response.headers.get('content-type') || '')) throw new IcalError('O endereço devolve uma página e não um calendário.');
    return readBody(response);
  }
  throw new IcalError('O endereço redirecionou demasiadas vezes.');
}

// Mensagem segura: os erros de rede podem trazer o endereço, que é credencial.
function errorMessage(error) {
  if (error instanceof IcalError) return error.message;
  if (['TimeoutError', 'AbortError'].includes(error?.name)) return 'A plataforma demorou demasiado a responder.';
  return 'Não foi possível contactar a plataforma.';
}

// ── Classificação dos eventos ──

// O Airbnb distingue as reservas («Reserved») do resto («Not available»). O
// Booking.com escreve o mesmo em tudo, por isso nada se conclui do texto.
const kindOf = (platform, summary) =>
  platform === 'airbnb' ? (/not available/i.test(summary) ? 'unavailable' : 'reserved') : 'closed';
const REASONS = { reserved: 'Reserva', unavailable: 'Indisponível', closed: 'Fechado' };
const reasonOf = (platform, kind) => `${REASONS[kind]} no ${PLATFORMS[platform].label}`;

// Todas as noites (de hoje em diante) estão dentro de `items`, por ordem?
// Devolve os itens usados, ou null.
function covering(items, start, end, today) {
  let cursor = start > today ? start : today;
  const used = [];
  for (const item of items) {
    if (cursor >= end) break;
    if (item.end <= cursor) continue;
    if (item.start > cursor) return null;
    used.push(item);
    cursor = item.end;
  }
  return cursor >= end ? used : null;
}

// Uma plataforma que lê o nosso calendário fecha essas datas e devolve-as no
// dela. Tratar esse eco como reserva daria avisos falsos e, com duas
// plataformas ligadas, datas presas para sempre (cada uma a confirmar a outra).
// `prev` é a linha já guardada; `exported` o que esta plataforma lê de nós;
// `served` as datas que já leu.
function classify(event, prev, { exported, served, today, now }) {
  const same = prev && prev.start_date === event.start && prev.end_date === event.end;
  if (event.kind === 'reserved') return { state: 'block', until: null };
  const wasEcho = same && prev.sync_state !== 'block';
  const known = item => wasEcho || item.imported || served.has(`${item.start}/${item.end}`);
  const reservations = exported.filter(i => i.type === 'reservation' && i.start < event.end && i.end > event.start);
  // Reserva daqui que a plataforma ainda não conhecia, ou um conflito já
  // registado: é uma possível reserva dupla.
  const conflict = reservations.some(i => !known(i)) || (reservations.length > 0 && same && !wasEcho);
  const sticky = same && !wasEcho; // já contava: só cede ao que veio da outra plataforma
  const used = conflict ? null : covering(exported.filter(i => (sticky ? i.imported : known(i))), event.start, event.end, today);
  if (used) {
    return { state: used.some(i => i.imported) ? 'held' : 'echo', until: new Date(now.getTime() + ECHO_GRACE_MS).toISOString() };
  }
  if (wasEcho && prev.external_uid === event.uid && prev.echo_until > now.toISOString()) return { state: prev.sync_state, until: prev.echo_until };
  return { state: 'block', until: null };
}

// ── Gravação ──

function recordFeed(organizationId, accommodationId, platform, fields) {
  const keys = Object.keys(fields);
  db.prepare(`INSERT INTO ical_feeds (accommodation_id, platform, organization_id, ${keys.join(', ')}) VALUES (?, ?, ?, ${keys.map(() => '?').join(', ')})
    ON CONFLICT(accommodation_id, platform) DO UPDATE SET ${keys.map(key => `${key} = excluded.${key}`).join(', ')}`)
    .run(accommodationId, platform, organizationId, ...keys.map(key => fields[key]));
}

const currentUrl = (organizationId, accommodationId, platform) =>
  db.prepare(`SELECT ${PLATFORMS[platform].column} AS url FROM accommodations WHERE id = ? AND organization_id = ?`).get(accommodationId, organizationId)?.url || null;

// Aplica um calendário lido por inteiro. Corre dentro de uma transação.
function apply(organizationId, accommodationId, platform, url, calendar, now) {
  const today = localDay(now);
  const print = fingerprint(url);
  const feed = db.prepare('SELECT url_fingerprint FROM ical_feeds WHERE accommodation_id = ? AND platform = ?').get(accommodationId, platform);
  const replaced = Boolean(feed?.url_fingerprint) && feed.url_fingerprint !== print;
  const rows = db.prepare('SELECT * FROM accommodation_blocks WHERE organization_id = ? AND accommodation_id = ? AND source = ?').all(organizationId, accommodationId, platform);
  const events = calendar.events.filter(e => e.end > today).map(e => ({ ...e, kind: kindOf(platform, e.summary) }));

  // Pelo identificador; se a plataforma o mudou, pelas mesmas datas.
  const byUid = new Map(rows.map(r => [r.external_uid, r]));
  const pairs = events.map(event => ({ event, prev: byUid.get(event.uid) || null }));
  const free = new Set(rows);
  for (const { prev } of pairs) free.delete(prev);
  for (const pair of pairs) {
    if (pair.prev) continue;
    pair.prev = [...free].find(r => r.start_date === pair.event.start && r.end_date === pair.event.end) || null;
    if (pair.prev) free.delete(pair.prev);
  }

  let changed = 0;
  // O que saiu de lá sai daqui, menos o que já passou (as plataformas deixam de
  // enviar os eventos antigos). Com eventos ilegíveis não se conclui que saiu.
  if (!calendar.ignored) {
    const remove = db.prepare('DELETE FROM accommodation_blocks WHERE id = ?');
    for (const r of free) if (replaced || r.end_date > today) changed += remove.run(r.id).changes;
  }
  const context = { exported: exportItems(organizationId, accommodationId, platform, today), served: servedDates(organizationId, accommodationId, platform), today, now };
  const insert = db.prepare(`INSERT INTO accommodation_blocks (id, organization_id, accommodation_id, start_date, end_date, reason, source, external_uid, external_kind, sync_state, echo_until)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  const update = db.prepare(`UPDATE accommodation_blocks SET start_date = ?, end_date = ?, reason = ?, external_uid = ?, external_kind = ?, sync_state = ?, echo_until = ?,
    conflict_ack = CASE WHEN start_date = ? AND end_date = ? THEN conflict_ack END,
    updated_at = CASE WHEN start_date = ? AND end_date = ? AND sync_state = ? THEN updated_at ELSE datetime('now') END WHERE id = ?`);
  for (const { event, prev } of pairs) {
    const { state, until } = classify(event, prev, context);
    const reason = reasonOf(platform, event.kind);
    if (!prev) {
      insert.run(randomUUID(), organizationId, accommodationId, event.start, event.end, reason, platform, event.uid, event.kind, state, until);
      changed++;
    } else {
      update.run(event.start, event.end, reason, event.uid, event.kind, state, until, event.start, event.end, event.start, event.end, state, prev.id);
      if (prev.start_date !== event.start || prev.end_date !== event.end || prev.sync_state !== state) changed++;
    }
  }
  const warnings = [];
  if (calendar.ignored) warnings.push(`${calendar.ignored} evento(s) com datas ilegíveis: foram ignorados e nenhum bloqueio foi removido.`);
  if (calendar.recurring) warnings.push(`${calendar.recurring} evento(s) com repetição: só entrou a primeira ocorrência.`);
  const at = now.toISOString();
  recordFeed(organizationId, accommodationId, platform, { url_fingerprint: print, last_attempt_at: at, last_ok_at: at, last_error_at: null, last_error: null, failing_since: null,
    last_warning: warnings.join(' ') || null, events_count: events.length });
  return changed;
}

const running = new Map(); // `alojamento:plataforma` → promessa em curso

// Importa uma ligação. Devolve 'ok', 'error' ou 'skipped' (sem endereço, ou
// mudou a meio). Uma chamada durante uma importação espera por essa.
function syncFeed(organizationId, accommodationId, platform) {
  const key = `${accommodationId}:${platform}`;
  if (running.has(key)) return running.get(key);
  const work = (async () => {
    const url = currentUrl(organizationId, accommodationId, platform);
    if (!url) return 'skipped';
    let calendar;
    try { calendar = parseCalendar(await download(platform, url)); }
    catch (error) {
      if (!db.open || currentUrl(organizationId, accommodationId, platform) !== url) return 'skipped';
      const at = new Date().toISOString();
      recordFeed(organizationId, accommodationId, platform, { last_attempt_at: at, last_error_at: at, last_error: errorMessage(error) });
      db.prepare('UPDATE ical_feeds SET failing_since = COALESCE(failing_since, ?) WHERE accommodation_id = ? AND platform = ?').run(at, accommodationId, platform);
      return 'error';
    }
    if (!db.open) return 'skipped';
    // O endereço pode ter mudado durante o pedido: só vale o que está guardado.
    const changed = db.transaction(() => (currentUrl(organizationId, accommodationId, platform) === url
      ? apply(organizationId, accommodationId, platform, url, calendar, new Date()) : null)).immediate();
    if (changed === null) return 'skipped';
    if (changed) require('./liveUpdates').publish(organizationId, ['notifications', 'events']);
    return 'ok';
  })().finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

function assertExternalAllowed(organizationId) {
  if (!orgPolicy.externalAllowed(organizationId)) throw httpError('A sincronização de calendários está desligada neste ambiente ou nesta conta.', 403);
}

async function syncAccommodation(organizationId, accommodationId, platforms = Object.keys(PLATFORMS)) {
  assertExternalAllowed(organizationId);
  for (const platform of platforms) await syncFeed(organizationId, accommodationId, platform);
}

// Tarefa automática: todas as ligações das organizações que podem usar serviços
// externos, poucas de cada vez.
async function syncAll(assertLease = () => {}) {
  for (const [platform, { column }] of Object.entries(PLATFORMS)) {
    db.prepare(`DELETE FROM accommodation_blocks WHERE source = ? AND accommodation_id IN (SELECT id FROM accommodations WHERE COALESCE(${column}, '') = '')`).run(platform);
  }
  const rows = db.prepare("SELECT id, organization_id, airbnb_ical_url, booking_ical_url FROM accommodations WHERE COALESCE(airbnb_ical_url, '') != '' OR COALESCE(booking_ical_url, '') != '' ORDER BY id").all();
  const allowed = new Map();
  const feeds = [];
  for (const row of rows) {
    if (!allowed.has(row.organization_id)) allowed.set(row.organization_id, orgPolicy.externalAllowed(row.organization_id));
    if (!allowed.get(row.organization_id)) continue;
    for (const [platform, { column }] of Object.entries(PLATFORMS)) if (row[column]) feeds.push([row.organization_id, row.id, platform]);
  }
  await Promise.all(Array.from({ length: PARALLEL }, async () => {
    while (feeds.length) { assertLease(); await syncFeed(...feeds.shift()); }
  }));
}

// Depois de gravar a ficha: sem endereço, os bloqueios dessa plataforma saem
// logo; com um novo, os antigos ficam até à primeira importação do novo.
function urlsChanged(organizationId, accommodationId, before, after) {
  let fetchNow = false;
  for (const [platform, { column }] of Object.entries(PLATFORMS)) {
    if ((before[column] || null) === (after[column] || null)) continue;
    if (after[column]) {
      // O erro que houver é do endereço anterior.
      db.prepare('UPDATE ical_feeds SET last_error = NULL, last_error_at = NULL, failing_since = NULL WHERE accommodation_id = ? AND platform = ?').run(accommodationId, platform);
      fetchNow = true;
      continue;
    }
    db.transaction(() => {
      db.prepare('DELETE FROM accommodation_blocks WHERE organization_id = ? AND accommodation_id = ? AND source = ?').run(organizationId, accommodationId, platform);
      db.prepare('DELETE FROM ical_feeds WHERE accommodation_id = ? AND platform = ?').run(accommodationId, platform);
    })();
  }
  if (fetchNow && orgPolicy.externalAllowed(organizationId)) {
    syncAccommodation(organizationId, accommodationId).catch(error => console.error('Importação do calendário iCal:', error.message));
  }
}

// ── Estado e conflitos ──

// Possíveis reservas duplas: evento importado sobre uma reserva ativa da mesma
// unidade (ou da casa/quarto ligado) que não é a mesma reserva. Calculado na
// hora: desaparece quando uma delas é cancelada ou muda de datas.
function conflicts(organizationId, accommodationId = null) {
  return db.prepare(`SELECT b.id AS block_id, b.source AS platform, b.start_date, b.end_date, b.created_at AS detected_at,
      b.accommodation_id, ba.name AS accommodation_name, r.id AS reservation_id, r.check_in, r.check_out, r.channel, g.name AS guest_name
    FROM accommodation_blocks b
    JOIN accommodations ba ON ba.id = b.accommodation_id
    JOIN accommodations ua ON ua.organization_id = b.organization_id AND (ua.id = ba.id OR ua.parent_id = ba.id OR ua.id = ba.parent_id)
    JOIN reservation_units u ON u.organization_id = b.organization_id AND u.accommodation_id = ua.id
    JOIN reservations r ON r.id = u.reservation_id AND r.status != 'cancelada' AND r.check_in < b.end_date AND r.check_out > b.start_date
    LEFT JOIN guests g ON g.id = r.guest_id
    WHERE b.organization_id = ? AND b.source != 'manual' AND b.end_date > ? AND r.check_out > ? AND (? IS NULL OR b.accommodation_id = ?) AND ${CONFLICT_SQL}
    GROUP BY b.id, r.id ORDER BY b.start_date, b.id, r.id`)
    .all(organizationId, localDay(), localDay(), accommodationId, accommodationId);
}

// O utilizador confirma que não há reserva dupla (ex.: fechou as datas à mão na
// plataforma). Vale para esta reserva enquanto o evento tiver as mesmas datas.
function ignoreConflict(organizationId, accommodationId, blockId, reservationId) {
  const found = conflicts(organizationId, accommodationId).find(c => c.block_id === blockId && c.reservation_id === reservationId);
  if (!found) throw httpError('Conflito não encontrado.', 404);
  db.prepare("UPDATE accommodation_blocks SET conflict_ack = json_insert(CASE WHEN json_valid(conflict_ack) THEN conflict_ack ELSE '[]' END, '$[#]', ?) WHERE id = ? AND organization_id = ?")
    .run(reservationId, blockId, organizationId);
}

function platformStatus(organizationId, accommodation, platform) {
  const url = accommodation[PLATFORMS[platform].column];
  if (!url) return { configured: false, status: 'not_configured', last_success_at: null, last_attempt_at: null, last_error: null, last_error_at: null, warning: null, events: 0 };
  const feed = db.prepare('SELECT * FROM ical_feeds WHERE accommodation_id = ? AND platform = ? AND organization_id = ?').get(accommodation.id, platform, organizationId) || {};
  // Endereço novo ainda por importar: o êxito e a contagem são do anterior.
  const current = feed.url_fingerprint === fingerprint(url);
  return {
    configured: true, status: feed.last_error ? 'error' : current ? 'ok' : 'pending',
    last_success_at: current ? feed.last_ok_at : null, last_attempt_at: feed.last_attempt_at || null,
    last_error: feed.last_error || null, last_error_at: feed.last_error_at || null,
    warning: (current && feed.last_warning) || null, events: current ? feed.events_count || 0 : 0,
  };
}

// Ligações a falhar há mais de `hours` horas, para os alertas do sistema.
function failingFeeds(organizationId, hours = 6) {
  const limit = new Date(Date.now() - hours * 3600000).toISOString();
  return db.prepare(`SELECT COUNT(*) AS n FROM ical_feeds WHERE organization_id = ? AND failing_since < ?`).get(organizationId, limit).n;
}

module.exports = { deps, syncFeed, syncAccommodation, syncAll, urlsChanged, conflicts, ignoreConflict, platformStatus, failingFeeds, assertExternalAllowed };
