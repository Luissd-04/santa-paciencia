// Calendários iCal do Airbnb e do Booking.com: leitura do formato, importação
// para bloqueios, conflitos, ecos entre plataformas, endereços aceites e o
// calendário exportado. App real com SQLite em memória e pedidos simulados.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-ical-'));
const previous = process.cwd();
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', TZ: 'Europe/Lisbon', EMAIL_ENABLED: 'false', TRUST_PROXY: 'loopback',
  PUBLIC_APP_URL: 'http://localhost:3001', RESERVATION_EVENTS_DISPATCH: 'manual' });
const app = require('../app');
const { db } = require('../config/database');
const auth = require('../services/authService');
const orgs = require('../services/orgService');
const icalSync = require('../services/icalSync');
const icalExport = require('../services/icalExport');
const icalUrls = require('../services/icalUrls');
const backup = require('../services/backupData');
const { parseCalendar } = require('../services/icalParser');
const { findConflict, unavailableUnits } = require('../services/reservationAvailability');
const { localDay, addDays } = require('../services/dates');
require('../services/operationalTasksService').syncReservationOperationalTasks = () => {};

const AIRBNB = 'https://www.airbnb.com/calendar/ical/1.ics?s=SEGREDO';
const BOOKING = 'https://ical.booking.com/v1/export?t=SEGREDO';
const org = orgs.createOrganization('Casas iCal');
const other = orgs.createOrganization('Outra iCal');
const cookies = {};
for (const [key, organization, role] of [['owner', org, 'owner'], ['manager', org, 'manager'], ['staff', org, 'staff'], ['stranger', other, 'owner']]) {
  const user = auth.createUser({ name: key, email: `${key}-ical@example.invalid`, password: 'SyntheticIcal123!' });
  orgs.createMembership({ organizationId: organization.id, userId: user.id, role });
  cookies[key] = `${auth.SESSION_COOKIE}=${auth.createSession(user.id, organization.id).sessionId}`;
}
let server, base, ip = 1;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.on('listening', resolve); server.on('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); db.close(); process.chdir(previous); fs.rmSync(temp, { recursive: true, force: true }); });

// Dias relativos a hoje, para as estadias serem sempre futuras.
const day = n => addDays(localDay(), n);
const compact = d => d.replaceAll('-', '');
const event = (uid, from, to, summary = 'Reserved', extra = '') =>
  `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTAMP:20260101T000000Z\r\nDTSTART;VALUE=DATE:${compact(day(from))}\r\nDTEND;VALUE=DATE:${compact(day(to))}\r\nSUMMARY:${summary}\r\n${extra}END:VEVENT\r\n`;
const CLOSED = 'CLOSED - Not available';
const NOT_AVAILABLE = 'Airbnb (Not available)';
const calendar = (...events) => `BEGIN:VCALENDAR\r\nPRODID:-//Teste//PT\r\nVERSION:2.0\r\n${events.join('')}END:VCALENDAR\r\n`;
const ics = (body, init = {}) => new Response(body, { status: 200, headers: { 'Content-Type': 'text/calendar' }, ...init });

// Respostas simuladas por plataforma: texto, Response, ou função que devolve uma.
let feeds, requests;
icalSync.deps.fetch = async (url, options) => {
  requests.push({ url, options });
  const reply = feeds[url.includes('airbnb') ? 'airbnb' : 'booking'];
  const value = typeof reply === 'function' ? await reply(url, options) : reply;
  return value instanceof Response ? value : ics(value ?? calendar());
};

beforeEach(() => {
  feeds = {}; requests = [];
  require('../services/reservationPurge').purgeReservations(org.id, db.prepare('SELECT id FROM reservations').all().map(r => r.id));
  db.exec(`DELETE FROM guests; DELETE FROM accommodation_blocks; DELETE FROM ical_feeds; DELETE FROM ical_exports;
    DELETE FROM accommodations WHERE parent_id IS NOT NULL; DELETE FROM accommodations; UPDATE organizations SET status = 'active'; DELETE FROM platform_trial_access;`);
  const add = db.prepare(`INSERT INTO accommodations(id, organization_id, name, type, parent_id, public_slug, price_per_night, max_guests, airbnb_ical_url, booking_ical_url)
    VALUES (?, ?, ?, ?, ?, ?, 100, 4, ?, ?)`);
  add.run('casa', org.id, 'Casa', 'alojamento', null, 'casa-ical', AIRBNB, BOOKING);
  add.run('quarto-1', org.id, 'Quarto 1', 'suite', 'casa', null, null, null);
  add.run('quarto-2', org.id, 'Quarto 2', 'suite', 'casa', null, null, null);
  add.run('alheia', other.id, 'Alheia', 'alojamento', null, 'alheia-ical', null, null);
  db.prepare("INSERT INTO guests(id, organization_id, name, email) VALUES ('g1', ?, 'Marta Sigilosa', 'marta@example.invalid')").run(org.id);
});

function reserve(id, from, to, { unit = 'casa', channel = 'direto', status = 'confirmada' } = {}) {
  db.prepare(`INSERT INTO reservations(id, organization_id, guest_id, accommodation_id, check_in, check_out, nights, num_guests, total_amount, channel, status, notes)
    VALUES (?, ?, 'g1', ?, ?, ?, ?, 2, 100, ?, ?, 'nota secreta')`).run(id, org.id, unit, day(from), day(to), to - from, channel, status);
}
const block = (id, from, to, unit = 'casa') => db.prepare(`INSERT INTO accommodation_blocks(id, organization_id, accommodation_id, start_date, end_date, reason)
  VALUES (?, ?, ?, ?, ?, 'Obras do sótão')`).run(id, org.id, unit, day(from), day(to));
const rows = (source = null, unit = 'casa') => db.prepare(`SELECT * FROM accommodation_blocks WHERE accommodation_id = ? AND source != 'manual' AND (? IS NULL OR source = ?) ORDER BY start_date, source`).all(unit, source, source);
const spans = list => list.map(r => [r.start_date, r.end_date]);
const run = (platform, unit = 'casa') => icalSync.syncFeed(org.id, unit, platform);
const feed = platform => db.prepare("SELECT * FROM ical_feeds WHERE accommodation_id = 'casa' AND platform = ?").get(platform);
const doubles = () => icalSync.conflicts(org.id).map(c => [c.platform, c.reservation_id]);
async function call(method, url, body, who = 'owner') {
  const res = await fetch(base + url, { method, headers: { ...(who ? { Cookie: cookies[who] } : {}), 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${ip++ % 250}` },
    body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* não é JSON */ }
  return { status: res.status, headers: res.headers, text, body: json };
}

// ── Leitura do formato ──

const parseOne = lines => parseCalendar(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\nBEGIN:VEVENT\r\nUID:a\r\n${lines.join('\r\n')}\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`);
const dates = lines => { const { events: [e] } = parseOne(lines); return [e.start, e.end]; };

test('leitor: datas, horas em UTC e com zona, fim em falta e duração', () => {
  assert.deepEqual(dates(['DTSTART;VALUE=DATE:20300710', 'DTEND;VALUE=DATE:20300713']), ['2030-07-10', '2030-07-13']);
  // 23:30 UTC no verão já é o dia seguinte em Lisboa; no inverno não.
  assert.deepEqual(dates(['DTSTART:20300709T233000Z', 'DTEND:20300712T100000Z']), ['2030-07-10', '2030-07-12']);
  assert.deepEqual(dates(['DTSTART:20300109T233000Z', 'DTEND:20300112T100000Z']), ['2030-01-09', '2030-01-12']);
  assert.deepEqual(dates(['DTSTART;TZID=Europe/Lisbon:20300710T150000', 'DTEND;TZID=Europe/Lisbon:20300712T110000']), ['2030-07-10', '2030-07-12']);
  // 00:30 em Madrid ainda é a véspera em Lisboa; zona desconhecida = alojamento.
  assert.deepEqual(dates(['DTSTART;TZID="Europe/Madrid":20300710T003000', 'DTEND;TZID="Europe/Madrid":20300712T110000']), ['2030-07-09', '2030-07-12']);
  assert.deepEqual(dates(['DTSTART;TZID=Hora de Lisboa:20300710T003000', 'DTEND:20300712T110000']), ['2030-07-10', '2030-07-12']);
  assert.deepEqual(dates(['DTSTART;VALUE=DATE:20300710']), ['2030-07-10', '2030-07-11']);
  assert.deepEqual(dates(['DTSTART;VALUE=DATE:20300710', 'DTEND;VALUE=DATE:20300710']), ['2030-07-10', '2030-07-11']);
  assert.deepEqual(dates(['DTSTART;VALUE=DATE:20300710', 'DURATION:P3D']), ['2030-07-10', '2030-07-13']);
  assert.deepEqual(dates(['DTSTART;VALUE=DATE:20300710', 'DURATION:P1W']), ['2030-07-10', '2030-07-17']);
  assert.deepEqual(dates(['DTSTART:20300710T150000Z', 'DURATION:PT44H']), ['2030-07-10', '2030-07-12']);
});

test('leitor: linhas dobradas, LF simples, alarmes, cancelados, repetições e UIDs repetidos', () => {
  const folded = parseCalendar('\uFEFFBEGIN:VCALENDAR\nVERSION:2.0\nBEGIN:VEVENT\nUID:abc\n def\nDTSTART;VALUE=DATE:2030\n 0710\nDTEND;VALUE=DATE:20300711\nSUMMARY:Reser\n\tved\nBEGIN:VALARM\nTRIGGER:-PT1H\nDURATION:P9D\nSUMMARY:Outro\nEND:VALARM\nEND:VEVENT\nEND:VCALENDAR');
  assert.deepEqual(folded.events, [{ uid: 'abcdef', start: '2030-07-10', end: '2030-07-11', summary: 'Reserved' }]);
  assert.equal(parseOne(['DTSTART;VALUE=DATE:20300710', 'STATUS:CANCELLED']).events.length, 0);
  const recurring = parseOne(['DTSTART;VALUE=DATE:20300710', 'RRULE:FREQ=DAILY;COUNT=5']);
  assert.equal(recurring.events.length, 1); assert.equal(recurring.recurring, 1);
  const bad = parseOne(['DTSTART;VALUE=DATE:20300231']);
  assert.equal(bad.ignored, 1); assert.equal(bad.events.length, 0);
  const repeated = parseCalendar(calendar(event('x', 1, 3), event('x', 5, 7), event('x', 1, 3)));
  assert.equal(repeated.events.length, 2);
  assert.deepEqual(parseCalendar(calendar()).events, []);
});

test('leitor: recusa o que não é um calendário completo e respeita os limites', () => {
  const full = calendar(event('a', 1, 3));
  for (const body of ['', '<!doctype html><html></html>', '{"error":1}', 'BEGIN:VCARD\r\nEND:VCARD', full.slice(0, 120), full.replace('END:VCALENDAR\r\n', ''),
    full.replace('END:VEVENT\r\n', ''), full.replace('SUMMARY:', 'SUMMARY')]) {
    assert.throws(() => parseCalendar(body), /calendário/, JSON.stringify(body.slice(0, 40)));
  }
  assert.throws(() => parseCalendar(calendar(...Array.from({ length: 3001 }, (_, i) => event(`e${i}`, 1, 2)))), /mais de 3000/);
});

// ── Endereços ──

test('endereços: só https e os domínios oficiais de cada plataforma', () => {
  for (const url of [AIRBNB, 'https://airbnb.pt/x.ics', 'https://pt.airbnb.com/x.ics']) assert.equal(icalUrls.isAllowed('airbnb', url), true, url);
  for (const url of [BOOKING, 'https://admin.booking.com/x.ics', 'https://booking.com/x']) assert.equal(icalUrls.isAllowed('booking', url), true, url);
  for (const url of ['http://www.airbnb.com/x', 'https://airbnb.com.evil.test/x', 'https://evilairbnb.com/x', 'https://user:pw@www.airbnb.com/x', 'https://www.airbnb.com:8443/x',
    'https://127.0.0.1/x', 'https://[::1]/x', 'https://2130706433/x', 'https://localhost/x', 'file:///etc/passwd', 'https://www.airbnb.com@evil.test/', BOOKING, 'xpto', '']) {
    assert.equal(icalUrls.isAllowed('airbnb', url), false, url);
  }
});

test('ficha: recusa um endereço de fora, aceita vazio e não prende a ficha com um endereço antigo', async () => {
  const bad = await call('PUT', '/api/accommodations/casa', { airbnb_ical_url: 'https://evil.test/SEGREDO.ics' });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /endereço do calendário do Airbnb não é válido/);
  assert.doesNotMatch(bad.text, /SEGREDO/);
  db.exec("UPDATE accommodations SET airbnb_ical_url = 'http://antigo.example/x.ics' WHERE id = 'casa'");
  const same = await call('PUT', '/api/accommodations/casa', { name: 'Casa Nova', airbnb_ical_url: 'http://antigo.example/x.ics', booking_ical_url: BOOKING });
  assert.equal(same.status, 200, same.text);
  assert.equal(same.body.data.name, 'Casa Nova');
  assert.equal(await run('airbnb'), 'error');
  assert.equal(requests.length, 0, 'nem chega a fazer o pedido');
  assert.match(feed('airbnb').last_error, /não é um endereço de calendário aceite/);
});

test('redirecionamentos: revalidados a cada salto; o endereço nunca aparece no erro', async () => {
  const redirect = location => new Response(null, { status: 302, headers: { Location: location } });
  feeds.airbnb = url => (url.includes('SEGREDO') ? redirect('https://www.airbnb.pt/outro.ics') : calendar(event('a', 10, 12)));
  assert.equal(await run('airbnb'), 'ok');
  assert.equal(requests[1].url, 'https://www.airbnb.pt/outro.ics');
  assert.ok(requests.every(r => r.options.redirect === 'manual' && r.options.signal));
  for (const target of ['https://169.254.169.254/latest', 'http://www.airbnb.com/x', BOOKING, 'https://evil.test/']) {
    requests = [];
    feeds.airbnb = redirect(target);
    assert.equal(await run('airbnb'), 'error');
    assert.equal(requests.length, 1, target);
    assert.match(feed('airbnb').last_error, /fora da plataforma/);
  }
  feeds.airbnb = () => redirect(AIRBNB);
  assert.equal(await run('airbnb'), 'error');
  assert.match(feed('airbnb').last_error, /demasiadas vezes/);
  feeds.airbnb = () => { throw new Error(`fetch failed ${AIRBNB}`); };
  assert.equal(await run('airbnb'), 'error');
  assert.equal(feed('airbnb').last_error, 'Não foi possível contactar a plataforma.');
  assert.equal(rows('airbnb').length, 1);
});

// ── Importação ──

test('cada evento passa a bloqueio, sem reservas nem dados do hóspede, e todas as verificações o respeitam', async () => {
  feeds.airbnb = calendar(event('a@airbnb.com', 10, 13, 'Reserved', 'DESCRIPTION:Telefone 912345678 João\r\n'));
  assert.equal(await run('airbnb'), 'ok');
  const [row] = rows();
  assert.deepEqual([row.start_date, row.end_date, row.source, row.reason], [day(10), day(13), 'airbnb', 'Reserva no Airbnb']);
  assert.doesNotMatch(JSON.stringify(row), /912345678|João/);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM reservations').get().n, 0);
  assert.equal(findConflict(org.id, 'quarto-1', day(12), day(14)).kind, 'block');
  // Dia de troca: sai um, entra outro.
  assert.equal(findConflict(org.id, 'casa', day(13), day(15)), null);
  assert.equal(findConflict(org.id, 'casa', day(8), day(10)), null);
  assert.deepEqual(unavailableUnits(org.id, day(11), day(12)).sort(), ['casa', 'quarto-1', 'quarto-2']);
  const stay = { accommodation_id: 'casa', check_in: day(11), check_out: day(12), num_guests: 2, guest: { name: 'X' } };
  const created = await call('POST', '/api/reservations', stay);
  assert.equal(created.status, 409);
  assert.match(created.body.error, /bloqueadas \(Reserva no Airbnb\)/);
  const page = await call('GET', `/api/public/booking/casa-ical/availability?check_in=${day(11)}&check_out=${day(12)}&guests=2`, undefined, null);
  assert.equal(page.status, 200, page.text);
  assert.doesNotMatch(page.text, /"available":true/);
  const listed = await call('GET', '/api/accommodations/blocks');
  assert.deepEqual(listed.body.data.map(b => [b.source, b.imported, b.end_date]), [['airbnb', true, day(12)]]);
});

test('atualiza pelo UID, remove o que saiu e aguenta UIDs novos para as mesmas datas', async () => {
  feeds.airbnb = calendar(event('a', 10, 13), event('b', 20, 22));
  await run('airbnb');
  const before = rows();
  feeds.airbnb = calendar(event('a', 11, 14), event('b-novo', 20, 22));
  await run('airbnb');
  const now = rows();
  assert.deepEqual(spans(now), [[day(11), day(14)], [day(20), day(22)]]);
  assert.deepEqual(now.map(r => r.id), before.map(r => r.id), 'as linhas são as mesmas');
  assert.equal(now[1].external_uid, 'b-novo');
  await run('airbnb');
  assert.equal(rows().length, 2);
  feeds.airbnb = calendar(event('b-novo', 20, 22));
  await run('airbnb');
  assert.deepEqual(spans(rows()), [[day(20), day(22)]]);
  feeds.airbnb = calendar();
  assert.equal(await run('airbnb'), 'ok');
  assert.equal(rows().length, 0, 'um calendário vazio mas válido liberta tudo');
});

test('falhas nunca apagam bloqueios', async () => {
  const good = calendar(event('a', 10, 13), event('b', 20, 22));
  feeds.airbnb = good;
  await run('airbnb');
  const failures = {
    rede: () => { throw new TypeError('fetch failed'); },
    tempo: () => { throw Object.assign(new Error('x'), { name: 'TimeoutError' }); },
    500: () => new Response('erro', { status: 500 }),
    404: () => new Response('x', { status: 404 }),
    html: () => ics('<html></html>', { headers: { 'Content-Type': 'text/html' } }),
    'html disfarçado': '<!doctype html><title>Entrar</title>',
    vazio: () => ics(''),
    cortado: good.slice(0, good.length - 40),
    enorme: () => ics('x', { headers: { 'Content-Length': String(5e6) } }),
    'enorme sem tamanho': () => ics(`BEGIN:VCALENDAR\r\n${'X:1\r\n'.repeat(500000)}END:VCALENDAR`),
  };
  for (const [label, reply] of Object.entries(failures)) {
    feeds.airbnb = reply;
    assert.equal(await run('airbnb'), 'error', label);
    assert.equal(rows().length, 2, label);
    assert.ok(feed('airbnb').last_error && feed('airbnb').last_ok_at, label);
  }
  // Um evento ilegível: entram os outros, mas nada se remove.
  feeds.airbnb = calendar(event('c', 30, 31), 'BEGIN:VEVENT\r\nUID:b\r\nDTSTART:ontem\r\nEND:VEVENT\r\n');
  assert.equal(await run('airbnb'), 'ok');
  assert.equal(rows().length, 3);
  assert.match(feed('airbnb').last_warning, /1 evento\(s\) com datas ilegíveis/);
});

test('eventos passados: não entram, e os já importados ficam no histórico', async () => {
  feeds.airbnb = calendar(event('velho', -10, -5), event('hoje', -2, 0), event('a', 1, 3));
  await run('airbnb');
  assert.deepEqual(spans(rows()), [[day(1), day(3)]]);
  db.prepare("UPDATE accommodation_blocks SET start_date = ?, end_date = ? WHERE source = 'airbnb'").run(day(-3), day(0));
  feeds.airbnb = calendar();
  await run('airbnb');
  assert.equal(rows().length, 1);
});

test('bloqueios da equipa: a importação não lhes toca; os importados não se alteram à mão', async () => {
  block('manual-1', 10, 13);
  const before = db.prepare("SELECT * FROM accommodation_blocks WHERE id = 'manual-1'").get();
  feeds.airbnb = calendar(event('manual-1', 10, 13));
  await run('airbnb');
  feeds.airbnb = calendar();
  await run('airbnb');
  assert.deepEqual(db.prepare("SELECT * FROM accommodation_blocks WHERE id = 'manual-1'").get(), before);
  feeds.airbnb = calendar(event('a', 20, 22));
  await run('airbnb');
  const [imported] = rows();
  for (const [method, body] of [['PUT', { start_date: day(20), end_date: day(25) }], ['DELETE', undefined]]) {
    const res = await call(method, `/api/accommodations/blocks/${imported.id}`, body);
    assert.equal(res.status, 409);
    assert.match(res.body.error, /importado do Airbnb/);
  }
  assert.equal(rows().length, 1);
  assert.equal((await call('DELETE', '/api/accommodations/blocks/manual-1')).status, 200);
});

test('reserva já registada com o canal e as datas da plataforma: sem conflito nem bloqueio repetido', async () => {
  reserve('r1', 10, 13, { channel: 'airbnb' });
  feeds.airbnb = calendar(event('a', 10, 13));
  await run('airbnb');
  assert.deepEqual(doubles(), []);
  assert.deepEqual((await call('GET', '/api/accommodations/blocks')).body.data, []);
  // Cancelada aqui mas não na plataforma: as datas continuam ocupadas e visíveis.
  db.exec("UPDATE reservations SET status = 'cancelada' WHERE id = 'r1'");
  assert.equal(findConflict(org.id, 'casa', day(10), day(13)).kind, 'block');
  assert.equal((await call('GET', '/api/accommodations/blocks')).body.data.length, 1);
});

test('registar aqui a reserva que o bloqueio importado representa, e editar reservas por baixo dele', async () => {
  feeds.airbnb = calendar(event('a', 10, 13));
  await run('airbnb');
  const stay = { accommodation_id: 'casa', check_in: day(10), check_out: day(13), num_guests: 2, guest: { name: 'Hóspede' } };
  assert.equal((await call('POST', '/api/reservations', { ...stay, channel: 'direto' })).status, 409);
  assert.equal((await call('POST', '/api/reservations', { ...stay, channel: 'airbnb', check_out: day(14) })).status, 409);
  assert.equal((await call('POST', '/api/reservations', { ...stay, channel: 'booking' })).status, 409);
  const query = extra => call('GET', `/api/reservations/availability?check_in=${day(10)}&check_out=${day(13)}${extra}`);
  assert.deepEqual((await query('')).body.data.unavailable.sort(), ['casa', 'quarto-1', 'quarto-2']);
  assert.deepEqual((await query('&channel=airbnb')).body.data.unavailable.sort(), ['quarto-1', 'quarto-2']);
  const created = await call('POST', '/api/reservations', { ...stay, channel: 'airbnb' });
  assert.equal(created.status, 201, created.text);
  assert.deepEqual(doubles(), []);
  const id = created.body.data.id;
  assert.equal((await call('PUT', `/api/reservations/${id}`, { notes: 'nota' })).status, 200);
  // Outro evento logo a seguir: prolongar para cima dele é recusado, encurtar não.
  feeds.airbnb = calendar(event('a', 10, 13), event('b', 13, 15));
  await run('airbnb');
  assert.equal((await call('PUT', `/api/reservations/${id}`, { check_in: day(10), check_out: day(14) })).status, 409);
  assert.equal((await call('PUT', `/api/reservations/${id}`, { check_in: day(10), check_out: day(12), total_amount: 200 })).status, 200);
});

test('possível reserva dupla: ficam as duas, aviso no sino só para proprietário e gestor, e resolve-se sozinho', async () => {
  reserve('r1', 10, 13);
  reserve('troca', 20, 22);
  feeds.airbnb = calendar(event('a', 12, 15), event('b', 18, 20), event('c', 22, 24));
  await run('airbnb');
  assert.deepEqual(doubles(), [['airbnb', 'r1']], 'nos dias de troca não há aviso');
  assert.equal(rows().length, 3);
  assert.ok(findConflict(org.id, 'casa', day(10), day(13), 'r1', { strict: true }), 'não se cobra online uma reserva em conflito');
  for (const who of ['owner', 'manager']) {
    const bell = (await call('GET', '/api/reservations/notifications', undefined, who)).body.data.notifications.filter(n => n.type === 'double_booking');
    assert.equal(bell.length, 1);
    assert.equal(bell[0].title, 'Possível reserva dupla');
    assert.equal(bell[0].reservation_id, 'r1');
    assert.match(bell[0].subtitle, /Casa · .*Airbnb.*Marta Sigilosa/);
  }
  assert.doesNotMatch((await call('GET', '/api/reservations/notifications', undefined, 'staff')).text, /double_booking/);
  assert.equal((await call('GET', '/api/reservations/notifications', undefined, 'stranger')).body.data.notifications.length, 0);
  await run('airbnb');
  assert.equal(doubles().length, 1, 'repetir a importação não repete o aviso');
  db.exec("UPDATE reservations SET status = 'cancelada' WHERE id = 'r1'");
  assert.deepEqual(doubles(), []);
});

test('conflito entre a casa e um quarto, e o mesmo canal com outras datas', async () => {
  reserve('quarto', 10, 13, { unit: 'quarto-1' });
  reserve('errada', 20, 23, { channel: 'booking' });
  feeds.booking = calendar(event('a', 11, 12, CLOSED), event('b', 20, 24, CLOSED));
  await run('booking');
  assert.deepEqual(doubles(), [['booking', 'quarto'], ['booking', 'errada']]);
});

test('o «Not available» do Airbnb fecha as datas mas nunca é uma reserva dupla', async () => {
  reserve('r1', 10, 13);
  feeds.airbnb = calendar(event('a', 9, 15, NOT_AVAILABLE));
  await run('airbnb');
  assert.deepEqual(doubles(), []);
  assert.ok(findConflict(org.id, 'casa', day(13), day(14)));
  assert.equal(findConflict(org.id, 'casa', day(10), day(13), 'r1', { strict: true }), null);
});

test('ignorar um aviso vale para aquela reserva e aquelas datas', async () => {
  reserve('r1', 10, 13);
  feeds.booking = calendar(event('a', 10, 13, CLOSED));
  await run('booking');
  const status = await call('GET', '/api/accommodations/casa/ical');
  const [conflict] = status.body.data.conflicts;
  assert.equal(conflict.reservation.id, 'r1');
  assert.equal(conflict.end_date, day(12));
  assert.equal((await call('POST', '/api/accommodations/casa/ical/conflicts/ignore', { block_id: conflict.block_id, reservation_id: 'outra' })).status, 404);
  assert.equal((await call('POST', '/api/accommodations/casa/ical/conflicts/ignore', { block_id: conflict.block_id, reservation_id: 'r1' }, 'staff')).status, 403);
  const ignored = await call('POST', '/api/accommodations/casa/ical/conflicts/ignore', { block_id: conflict.block_id, reservation_id: 'r1' });
  assert.deepEqual(ignored.body.data.conflicts, []);
  await run('booking');
  assert.deepEqual(doubles(), []);
  feeds.booking = calendar(event('a', 10, 14, CLOSED));
  await run('booking');
  assert.equal(doubles().length, 1, 'com outras datas volta a avisar');
});

// ── Mudar ou apagar o endereço ──

test('apagar o endereço remove os bloqueios dessa plataforma; mudar só depois de importar o novo', async () => {
  feeds.airbnb = calendar(event('a', 10, 13)); feeds.booking = calendar(event('b', 20, 22, CLOSED));
  await run('airbnb'); await run('booking');
  const cleared = await call('PUT', '/api/accommodations/casa', { airbnb_ical_url: '' });
  assert.equal(cleared.status, 200);
  assert.deepEqual(rows().map(r => r.source), ['booking']);
  assert.equal(feed('airbnb'), undefined);

  let release;
  feeds.booking = () => new Promise(resolve => { release = () => resolve(ics('<html>')); });
  const changed = await call('PUT', '/api/accommodations/casa', { booking_ical_url: 'https://admin.booking.com/novo.ics' });
  assert.equal(changed.status, 200);
  assert.equal(rows().length, 1);
  assert.equal((await call('GET', '/api/accommodations/casa/ical')).body.data.platforms.booking.status, 'pending');
  const pending = run('booking');
  release();
  assert.equal(await pending, 'error');
  assert.equal(rows().length, 1, 'o novo falhou: ficam os antigos');
  feeds.booking = calendar(event('n', 30, 33, CLOSED));
  assert.equal(await run('booking'), 'ok');
  assert.deepEqual(spans(rows()), [[day(30), day(33)]]);
});

test('endereço apagado a meio de um pedido: a resposta é deitada fora', async () => {
  let release;
  feeds.airbnb = () => new Promise(resolve => { release = () => resolve(ics(calendar(event('a', 10, 13)))); });
  const pending = run('airbnb');
  assert.equal(run('airbnb'), pending, 'uma só importação de cada vez');
  await call('PUT', '/api/accommodations/casa', { airbnb_ical_url: null });
  release();
  assert.equal(await pending, 'skipped');
  assert.equal(rows().length, 0);
  assert.equal(feed('airbnb'), undefined);
});

// ── Rotas e política da organização ──

test('estado e importação imediata: gestor sim, equipa e outras organizações não; nunca mostram o endereço', async () => {
  feeds.airbnb = calendar(event('a', 10, 13)); feeds.booking = () => new Response('x', { status: 403 });
  const synced = await call('POST', '/api/accommodations/casa/ical/sync', {}, 'manager');
  assert.equal(synced.status, 200, synced.text);
  const { airbnb, booking } = synced.body.data.platforms;
  assert.deepEqual([airbnb.configured, airbnb.status, airbnb.events, airbnb.last_error], [true, 'ok', 1, null]);
  assert.ok(airbnb.last_success_at);
  assert.equal(booking.status, 'error'); assert.match(booking.last_error, /recusou o endereço \(403\)/);
  assert.doesNotMatch(synced.text, /SEGREDO/);
  assert.equal((await call('POST', '/api/accommodations/casa/ical/sync', { platform: 'vrbo' })).status, 400);
  assert.equal((await call('POST', '/api/accommodations/quarto-1/ical/sync', {})).status, 400);
  for (const [method, url] of [['GET', ''], ['POST', '/sync'], ['POST', '/export'], ['POST', '/export/rotate'], ['DELETE', '/export']]) {
    assert.equal((await call(method, `/api/accommodations/casa/ical${url}`, method === 'POST' ? {} : undefined, 'staff')).status, 403, `${method} ${url}`);
    assert.equal((await call(method, `/api/accommodations/casa/ical${url}`, method === 'POST' ? {} : undefined, 'stranger')).status, 404, `${method} ${url}`);
  }
});

test('demonstração e ambiente de testes não contactam as plataformas', async () => {
  db.prepare("INSERT INTO platform_trial_access(organization_id, mode, days, owner_email) VALUES (?, 'demo', 14, 'x@example.invalid')").run(org.id);
  assert.equal((await call('POST', '/api/accommodations/casa/ical/sync', {})).status, 403);
  await icalSync.syncAll();
  db.exec('DELETE FROM platform_trial_access');
  process.env.APP_ENV = 'staging';
  try {
    await icalSync.syncAll();
    await assert.rejects(icalSync.syncAccommodation(org.id, 'casa'), { status: 403 });
  } finally { delete process.env.APP_ENV; }
  assert.equal(requests.length, 0);
});

test('tarefa automática: importa todas as ligações, uma falha não trava as outras, e fica no Estado do sistema', async () => {
  const tasks = require('../services/scheduledTasks');
  assert.equal(tasks.status().find(t => t.name === 'ical_sync').interval_ms, 30 * 60000);
  feeds.airbnb = () => { throw new Error('rede'); }; feeds.booking = calendar(event('b', 20, 22, CLOSED));
  assert.equal(await tasks.runTask('ical_sync'), 'ok');
  assert.deepEqual(rows().map(r => r.source), ['booking']);
  assert.equal(icalSync.failingFeeds(org.id), 0);
  db.prepare("UPDATE ical_feeds SET failing_since = '2020-01-01T00:00:00.000Z' WHERE platform = 'airbnb'").run();
  await run('airbnb');
  const { problems } = require('../services/opsAlerts');
  const found = problems(require('../services/opsStatus').opsStatus(org.id)).find(p => p.key === 'ical_sync');
  assert.match(found.detail, /1 calendário do Airbnb ou do Booking\.com não é importado/);
  feeds.airbnb = calendar();
  await run('airbnb');
  assert.equal(icalSync.failingFeeds(org.id), 0);
});

// ── Exportação ──

async function exportUrl(unit = 'casa') {
  const res = await call('POST', `/api/accommodations/${unit}/ical/export`, {});
  assert.equal(res.status, 200, res.text);
  return res.body.data.export.ical_export_urls;
}
const read = async (url, headers = {}) => {
  const res = await fetch(base + url.replace(/^https?:\/\/[^/]+/, ''), { headers: { 'X-Forwarded-For': `203.0.113.${ip++ % 250}`, ...headers } });
  return { status: res.status, headers: res.headers, text: await res.text() };
};
const exported = async url => parseCalendar((await read(url)).text).events.map(e => [e.start, e.end, e.summary]);

test('exportação: formato, datas exclusivas, identificadores estáveis e nenhum dado pessoal', async () => {
  reserve('r1', 10, 13); reserve('pedido', 15, 17, { status: 'pendente' }); reserve('fora', 18, 19, { status: 'cancelada' }); reserve('antiga', -5, 0);
  block('m1', 20, 22);
  const urls = await exportUrl();
  const res = await read(urls.other);
  assert.equal(res.status, 200);
  assert.equal(res.headers.get('content-type'), 'text/calendar; charset=utf-8');
  assert.match(res.headers.get('cache-control'), /no-store/);
  assert.doesNotMatch(res.text, /Marta|marta|secreta|Obras|sótão|r1|Casa/);
  assert.ok(res.text.endsWith('END:VCALENDAR\r\n'));
  assert.doesNotMatch(res.text, /[^\r]\n/);
  assert.ok(res.text.split('\r\n').every(line => Buffer.byteLength(line) <= 75));
  assert.equal((res.text.match(/DTSTAMP:\d{8}T\d{6}Z/g) || []).length, 3);
  assert.deepEqual(parseCalendar(res.text).events.map(e => [e.start, e.end, e.summary]),
    [[day(10), day(13), 'Reservado'], [day(15), day(17), 'Reservado'], [day(20), day(22), 'Indisponível']]);
  assert.equal((await read(urls.other)).text, res.text);
});

test('exportação: casa e quartos ocupam-se um ao outro, incluindo unidades adicionais', async () => {
  reserve('casa-toda', 10, 13); reserve('so-1', 20, 22, { unit: 'quarto-1' });
  db.prepare("UPDATE reservations SET accommodations_data = ? WHERE id = 'so-1'").run(JSON.stringify([{ accommodation_id: 'quarto-2' }]));
  reserve('q1', 30, 31, { unit: 'quarto-1' });
  assert.deepEqual((await exported((await exportUrl('quarto-2')).other)).map(e => e[0]), [day(10), day(20)]);
  assert.deepEqual((await exported((await exportUrl('casa')).other)).map(e => e[0]), [day(10), day(20), day(30)]);
});

test('?para=: não devolve à plataforma o que veio dela, mas passa-lhe o da outra', async () => {
  reserve('do-airbnb', 1, 3, { channel: 'airbnb' }); reserve('do-booking', 4, 6, { channel: 'booking' });
  feeds.airbnb = calendar(event('a', 10, 13)); feeds.booking = calendar(event('b', 20, 22, CLOSED));
  await run('airbnb'); await run('booking');
  const urls = await exportUrl();
  assert.deepEqual((await exported(urls.airbnb)).map(e => e[0]), [day(4), day(20)]);
  assert.deepEqual((await exported(urls.booking)).map(e => e[0]), [day(1), day(10)]);
  assert.equal((await exported(urls.other)).length, 4);
  assert.equal((await read(`${urls.other}?para=vrbo`)).status, 400);
  // O anúncio do quarto na mesma plataforma é outro: precisa de saber que a casa foi reservada.
  assert.deepEqual((await exported((await exportUrl('quarto-1')).airbnb)).map(e => e[0]), [day(1), day(4), day(10), day(20)]);
});

test('uma reserva registada aqui e o bloqueio que a repete saem uma só vez', async () => {
  reserve('r1', 10, 13, { channel: 'airbnb' });
  feeds.airbnb = calendar(event('a', 10, 13));
  await run('airbnb');
  assert.equal((await exported((await exportUrl()).booking)).length, 1);
});

test('token: criar é idempotente, trocar invalida o antigo, desligar responde 404 e nada fica no registo', async () => {
  const urls = await exportUrl();
  assert.match(urls.other, /^http:\/\/localhost:3001\/api\/public\/ical\/[a-f0-9]{64}\.ics$/);
  assert.deepEqual(await exportUrl(), urls);
  const rotated = (await call('POST', '/api/accommodations/casa/ical/export/rotate', {})).body.data.export.ical_export_urls;
  assert.notEqual(rotated.other, urls.other);
  assert.equal((await read(urls.other)).status, 404);
  assert.equal((await read(rotated.other)).status, 200);
  const off = await call('DELETE', '/api/accommodations/casa/ical/export');
  assert.deepEqual([off.body.data.export.enabled, off.body.data.export.ical_export_urls], [false, null]);
  assert.equal((await read(rotated.other)).status, 404);
  assert.equal((await call('POST', '/api/accommodations/casa/ical/export/rotate', {})).status, 409);
  for (const bad of ['/api/public/ical/x.ics', `/api/public/ical/${'0'.repeat(64)}.ics`, `/api/public/ical/${'0'.repeat(64)}`]) assert.equal((await read(bad)).status, 404);
  const audit = JSON.stringify(db.prepare("SELECT * FROM audit_events WHERE action LIKE 'ical_export.%'").all());
  assert.match(audit, /enabled.*rotated.*disabled/);
  assert.doesNotMatch(audit, /[a-f0-9]{64}/);
});

test('conta suspensa ou sem páginas públicas: 503, nunca um calendário vazio', async () => {
  reserve('r1', 10, 13);
  const { other: url } = await exportUrl();
  db.prepare("UPDATE organizations SET status = 'suspended' WHERE id = ?").run(org.id);
  const suspended = await read(url);
  assert.equal(suspended.status, 503); assert.doesNotMatch(suspended.text, /VCALENDAR/);
  assert.ok(suspended.headers.get('retry-after'));
  db.exec("UPDATE organizations SET status = 'active'");
  db.prepare("INSERT INTO platform_trial_access(organization_id, mode, days, owner_email, closed_at) VALUES (?, 'private', 14, 'x@example.invalid', '2026-01-01T00:00:00Z')").run(org.id);
  assert.equal((await read(url)).status, 503);
});

test('a leitura fica registada por plataforma, mas não quando é a equipa a abrir', async () => {
  const urls = await exportUrl();
  const last = async () => (await call('GET', '/api/accommodations/casa/ical')).body.data.export.last_read_at;
  await read(urls.airbnb, { Cookie: cookies.owner });
  assert.equal((await last()).airbnb, null);
  await read(urls.airbnb);
  const seen = await last();
  assert.ok(seen.airbnb); assert.equal(seen.booking, null);
});

// ── Ecos ──

test('eco: datas que a plataforma leu daqui e devolve não são conflito nem bloqueio', async () => {
  reserve('r1', 10, 13); reserve('r2', 13, 15); block('m1', 20, 22);
  const urls = await exportUrl();
  await read(urls.booking);
  // O Booking.com pode juntar estadias seguidas num só evento.
  feeds.booking = calendar(event('x', 10, 15, CLOSED), event('y', 20, 22, CLOSED));
  await run('booking');
  assert.deepEqual(rows().map(r => r.sync_state), ['echo', 'echo']);
  assert.deepEqual(doubles(), []);
  assert.equal((await call('GET', '/api/accommodations/blocks')).body.data.length, 1);
  // Cancelada aqui, as datas ficam logo livres, e o eco não vai para o Airbnb.
  db.exec("UPDATE reservations SET status = 'cancelada'");
  assert.equal(findConflict(org.id, 'casa', day(10), day(15)), null);
  await run('booking');
  assert.equal(findConflict(org.id, 'casa', day(10), day(15)), null);
  assert.deepEqual((await exported(urls.airbnb)).map(e => e[0]), [day(20)]);
  // Se ao fim do prazo a plataforma continuar fechada, passa a contar.
  db.exec("UPDATE accommodation_blocks SET echo_until = '2020-01-01T00:00:00.000Z' WHERE source = 'booking'");
  await run('booking');
  assert.ok(findConflict(org.id, 'casa', day(10), day(15)));
});

test('sem a plataforma ter lido a reserva daqui, as mesmas datas são conflito — e continuam a sê-lo depois de ler', async () => {
  const urls = await exportUrl();
  await read(urls.booking);
  reserve('r1', 10, 13);
  feeds.booking = calendar(event('x', 10, 13, CLOSED));
  await run('booking');
  assert.deepEqual(doubles(), [['booking', 'r1']]);
  await read(urls.booking);
  await run('booking');
  assert.deepEqual(doubles(), [['booking', 'r1']]);
});

test('um «Reserved» do Airbnb em cima de uma reserva daqui é sempre conflito', async () => {
  reserve('r1', 10, 13);
  await read((await exportUrl()).airbnb);
  feeds.airbnb = calendar(event('x', 10, 13, 'Reserved'));
  await run('airbnb');
  assert.deepEqual(doubles(), [['airbnb', 'r1']]);
});

test('duas plataformas ligadas: um cancelamento liberta as datas, sem ficarem presas uma à outra', async () => {
  const urls = await exportUrl();
  feeds.airbnb = calendar(event('real', 10, 13));
  await run('airbnb');
  assert.deepEqual((await exported(urls.booking)).map(e => e[0]), [day(10)]);
  feeds.booking = calendar(event('eco', 10, 13, CLOSED));
  await run('booking');
  assert.equal(rows('booking')[0].sync_state, 'held');
  assert.deepEqual(await exported(urls.airbnb), [], 'o eco não volta ao Airbnb');
  assert.equal((await call('GET', '/api/accommodations/blocks')).body.data.length, 1, 'aparece um só bloqueio');
  // Cancelada no Airbnb; o Booking.com ainda não releu.
  feeds.airbnb = calendar();
  await run('airbnb'); await run('booking');
  assert.ok(findConflict(org.id, 'casa', day(10), day(13)), 'continua fechado até o Booking.com abrir');
  assert.deepEqual(await exported(urls.airbnb), []);
  assert.deepEqual(await exported(urls.booking), []);
  feeds.booking = calendar();
  await run('booking');
  assert.equal(findConflict(org.id, 'casa', day(10), day(13)), null);
});

// ── Backup ──

test('backup: leva os bloqueios importados, não o token; o restauro conserva o endereço exportado', async () => {
  feeds.airbnb = calendar(event('a', 10, 13));
  await run('airbnb');
  const urls = await exportUrl();
  const token = /([a-f0-9]{64})/.exec(urls.other)[1];
  const data = JSON.parse(JSON.stringify(backup.exportData(org.id)));
  assert.doesNotMatch(JSON.stringify(data), new RegExp(token));
  assert.equal(data.tables.accommodation_blocks[0].source, 'airbnb');
  feeds.airbnb = calendar();
  await run('airbnb');
  backup.restoreData(backup.prepareImport(data, org.id), org.id);
  assert.equal(rows().length, 1);
  assert.equal((await read(urls.other)).status, 200);
  assert.ok(feed('airbnb').last_ok_at);
  // Backup anterior às colunas novas: os bloqueios são da equipa.
  for (const row of data.tables.accommodation_blocks) for (const key of ['source', 'external_uid', 'external_kind', 'sync_state', 'echo_until', 'conflict_ack']) delete row[key];
  backup.restoreData(backup.prepareImport(data, org.id), org.id);
  assert.equal(db.prepare('SELECT source FROM accommodation_blocks').get().source, 'manual');
  data.tables.accommodation_blocks[0].source = 'vrbo';
  assert.throws(() => backup.prepareImport(data, org.id), /Origem de bloqueio inválida/);
});
