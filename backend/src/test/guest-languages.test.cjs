// Língua do hóspede: dicionários completos, os modelos por omissão em cinco
// línguas, a regra que decide a língua e as páginas públicas em inglês.
const { test, before, beforeEach, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const vm = require('node:vm');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-languages-'));
const previous = process.cwd();
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'true', TRUST_PROXY: 'loopback', RESERVATION_EVENTS_DISPATCH: 'manual',
  TZ: 'Europe/Lisbon', PUBLIC_APP_URL: 'https://exemplo.invalid', FRONTEND_PATH: path.resolve(__dirname, '../../../frontend') });
const app = require('../app');
const { db } = require('../config/database');
const sent = [];
Object.assign(require('../config/googleEmail'), {
  isEmailAuthenticated: () => true,
  getEmailConnectionInfo: () => ({ email: 'casa@example.com', connected: true }),
  sendViaGmail: async (org, message) => { sent.push(message); return { id: `gmail-${sent.length}` }; },
});
const guestLanguage = require('../services/guestLanguage');
const emailService = require('../services/emailService');
const samples = require('../services/emailSamples');
const auth = require('../services/authService');
const orgs = require('../services/orgService');
const { TEMPLATES } = require('../config/emailTemplateDefaults');
const translations = require('../config/emailTemplateTranslations');
const { FRONTEND, keysOf, pageTexts } = require('../test-support/page-texts.cjs');
const OTHERS = ['en', 'es', 'fr', 'de'];

const org = orgs.createOrganization('Casa das Línguas');
db.prepare(`INSERT INTO accommodations (id, organization_id, name, type, price_per_night, max_guests, public_slug, description, description_en, address, postal_code, city,
  license_number, checkin_time, checkout_time, contact_email, contact_phone, arrival_instructions, entry_instructions, checkout_instructions, review_url, wifi_name, wifi_password, door_code)
  VALUES ('casa', ?, 'Monte Azul', 'alojamento', 100, 4, 'monte-azul', 'Descrição portuguesa', 'English description', 'Rua A 1', '7000-001', 'Évora',
  '1/AL', '15:00', '11:00', 'casa@example.com', '+351 266 000 000', 'Park here.', 'Key box.', 'Close the gate.', 'https://example.com/review', 'Monte', 'segredo', '1234')`).run(org.id);
const user = auth.createUser({ name: 'Dono', email: 'dono@example.invalid', password: 'SyntheticUser123!' });
orgs.createMembership({ organizationId: org.id, userId: user.id, role: 'owner' });
const cookie = `${auth.SESSION_COOKIE}=${auth.createSession(user.id, org.id).sessionId}`;

let server, base, ip = 10;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.on('listening', resolve); server.on('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
beforeEach(() => { sent.length = 0; });
after(() => { server?.close(); db.close(); process.chdir(previous); fs.rmSync(temp, { recursive: true, force: true }); });
const call = async (method, url, body, headers = {}) => {
  const res = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': `198.51.100.${ip++}`, ...headers }, body: body && JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};
const row = id => db.prepare('SELECT * FROM reservations WHERE id = ?').get(id);
const placeholders = text => [...text.matchAll(/\{\d+\}/g)].map(m => m[0]).sort();
const tags = text => [...text.matchAll(/<\/?\w+/g)].map(m => m[0]).sort();

// ── Dicionários ──
test('páginas: cada texto português tem inglês, com os mesmos valores e etiquetas', () => {
  const context = { window: {} };
  vm.runInNewContext(fs.readFileSync(path.join(FRONTEND, 'js/domain/i18n-en.js'), 'utf8'), context);
  const { TEXT, AMENITIES } = context.window.GuestI18nText.en;
  const keys = pageTexts();
  assert.ok(keys.length > 400, `só ${keys.length} textos encontrados`);
  assert.deepEqual(keys.filter(key => !Object.hasOwn(TEXT, key)), []);
  for (const [pt, en] of Object.entries(TEXT)) {
    assert.deepEqual(placeholders(en), placeholders(pt), pt);
    assert.deepEqual(tags(en), tags(pt), pt);
  }
  const catalog = fs.readFileSync(path.join(FRONTEND, 'js/alojamentos.js'), 'utf8').match(/const AMENITIES_CATALOG = (\{[\s\S]*?\n\});/)[1];
  const names = Object.values(vm.runInNewContext(`(${catalog})`)).flat();
  assert.deepEqual(names.filter(name => !AMENITIES[name]), []);
});

test('emails: cada texto do código existe em todas as línguas, com os mesmos valores', () => {
  const keys = new Set(['emailService', 'emailComposer', 'stripePayments'].flatMap(name => keysOf(fs.readFileSync(path.join(__dirname, `../services/${name}.js`), 'utf8'))));
  assert.ok(keys.size > 120);
  const english = require('../config/guestTextEn').TEXT;
  for (const file of ['En', 'Es', 'Fr', 'De']) {
    const { TEXT } = require(`../config/guestText${file}`);
    assert.deepEqual([...keys].filter(key => !TEXT[key]), [], file);
    assert.deepEqual(Object.keys(TEXT), Object.keys(english), file);
    for (const [pt, text] of Object.entries(TEXT)) {
      assert.deepEqual(placeholders(text), placeholders(pt), `${file}: ${pt}`);
      assert.equal(/^\s/.test(text), /^\s/.test(pt), `${file}: ${pt}`);
    }
  }
  const { MESSAGES } = require('../config/guestTextEn');
  for (const [pt, text] of Object.entries(MESSAGES)) assert.deepEqual(placeholders(text), placeholders(pt), pt);
});

// ── Modelos por omissão ──
const markers = text => [...text.matchAll(/\{\{\w+\}\}/g)].map(m => m[0]).sort();
test('modelos: as mesmas variáveis e blocos do português, em cada língua', () => {
  assert.deepEqual(Object.keys(translations), OTHERS);
  for (const lang of OTHERS) {
    assert.deepEqual(Object.keys(translations[lang]), Object.keys(TEMPLATES));
    for (const [slug, original] of Object.entries(TEMPLATES)) {
      const translated = translations[lang][slug];
      for (const part of ['subject', 'body']) {
        assert.deepEqual(markers(translated[part]), markers(original[part]), `${lang} ${slug} ${part}`);
        assert.deepEqual(tags(translated[part]), tags(original[part]), `${lang} ${slug} ${part}`);
      }
    }
  }
});

const textOf = html => html.replace(/<style[\s\S]*?<\/style>|<!--[\s\S]*?-->/g, ' ').replace(/<span class="sp-g[se]"><span class="sp-gd">([^<]*)<\/span><\/span>/g, '$1')
  .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ');
const hrefs = html => [...html.matchAll(/href="([^"]+)"/g)].map(m => m[1]).sort();
// Palavras que só existem em português, à parte dos dados do alojamento.
const PORTUGUESE = ['não', 'uma', 'são', 'às', 'até', 'pagamentos?', 'alojamento', 'hóspedes?', 'noites?', 'sinal', 'obrigado', 'chegada', 'saída', 'falta', 'dúvidas',
  'você', 'em', 'da', 'do', 'dos', 'das', 'com', 'seu', 'sua', 'pela', 'pelo', 'sáb', 'seg', 'ter', 'qua', 'qui', 'sex', 'fev', 'dez'];
const SHARED = { en: ['do'], es: ['falta', 'sáb'], fr: [], de: ['das', 'da', 'do'] };   // existem também nessa língua
const wordsOf = text => new Set(text.toLowerCase().match(/\p{L}+/gu));
function rendered(lang) {
  const accommodation = { ...db.prepare("SELECT * FROM accommodations WHERE id = 'casa'").get() };
  return Object.keys(TEMPLATES).flatMap(slug => (samples.GUEST_CASES[slug] || [{}]).map(c => {
    const { settings, vars, blocks } = samples.previewContext(org.id, { baseUrl: 'https://exemplo.invalid', status: c.status, accommodation, lang, reservation: c.reservation });
    const template = lang === 'pt' ? TEMPLATES[slug] : translations[lang][slug];
    return { name: `${slug} ${c.label || ''}`, ...emailService.renderEmail({ ...template, vars, blocks, settings }) };
  }));
}
test('emails compostos: as mesmas ligações e nada em português nas outras línguas', () => {
  const portuguese = rendered('pt');
  const texts = require('../config/guestTextEn').TEXT;
  for (const lang of OTHERS) {
    const { TEXT } = require(`../config/guestText${lang[0].toUpperCase()}${lang[1]}`);
    const all = Object.values(TEXT).join('\n');
    // Pedaços das frases portuguesas que não existem na outra língua.
    const fragments = [...new Set(Object.keys(texts).flatMap(key => key.split(/\{\d+\}/)).map(part => part.trim()))].filter(part => part.length > 7 && !all.includes(part));
    rendered(lang).forEach((mail, i) => {
      const where = `${lang}: ${mail.name}`;
      const text = textOf(`${mail.subject} ${mail.html}`).replace(/\S+@\S+/g, '');
      assert.deepEqual(hrefs(mail.html), hrefs(portuguese[i].html), where);
      assert.match(mail.html, new RegExp(`<html lang="${guestLanguage.htmlLang(lang)}"`), where);
      assert.doesNotMatch(text, /\{\{|\{\d\}|undefined|\bnull\b|\.\./, where);
      assert.deepEqual(fragments.filter(part => text.includes(part)), [], where);
      const words = [...wordsOf(text)];
      assert.deepEqual(PORTUGUESE.filter(word => !SHARED[lang].includes(word) && words.some(w => new RegExp(`^${word}$`).test(w))), [], where);
      assert.doesNotMatch(text, /[ãõ]/, where);
    });
  }
});

test('datas, plurais e valores no formato de cada língua', () => {
  const look = lang => textOf(rendered(lang).find(mail => mail.name === 'confirmacao confirmada').html).replace(/[\u00a0\u202f]/g, ' ');
  const year = require('../services/dates').localDay().slice(0, 4) === '2026' ? '' : ' 2026';
  const expected = {
    pt: [`sex, 29 mai${year}`, 'a partir das 15:00', '2 noites', '1 hóspede', '160,00 €'],
    en: [`Fri, 29 May${year}`, 'from 15:00', '2 nights', '1 guest', '€160.00'],
    es: [`vie, 29 may${year}`, 'a partir de las 15:00', '2 noches', '1 huésped', '160,00 €', 'Todo listo para el 29 de mayo'],
    fr: [`ven. 29 mai${year}`, 'à partir de 15:00', '2 nuits', '1 voyageur', '160,00 €', 'Tout est prêt pour le 29 mai'],
    de: [`Fr., 29. Mai${year}`, 'ab 15:00 Uhr', '2 Nächte', '1 Gast', '160,00 €', 'Alles ist bereit für den 29. Mai'],
  };
  for (const [lang, parts] of Object.entries(expected)) for (const part of parts) assert.ok(look(lang).includes(part), `${lang}: ${part}\n${look(lang)}`);
  const changed = textOf(rendered('de').find(mail => mail.name.startsWith('reserva_alterada')).html).replace(/[\u00a0\u202f]/g, ' ');
  assert.ok(changed.includes('(vorher: 28. → 30. Mai') && changed.includes('Sa., 23. Mai'), changed);
  const { shortRange } = require('../services/dates');
  assert.equal(shortRange('2035-12-09', '2035-12-12', { lang: 'de', today: '2035-01-01' }), '9. → 12. Dezember');
  assert.equal(shortRange('2035-12-09', '2035-12-12', { lang: 'fr', today: '2035-01-01' }), '9 → 12 décembre');
});

// ── Decidir a língua ──
test('tabela de decisão: escolha > browser > país > telefone > inglês', () => {
  const cases = [
    [{ choice: 'pt', browser: 'fr', country: 'Alemanha' }, 'pt', 'choice'],
    [{ choice: 'xx', browser: 'fr-CH, fr;q=0.9, en;q=0.8', country: 'Portugal' }, 'fr', 'browser'],
    [{ browser: 'it-IT,it;q=0.9,en;q=0.5,de;q=0.7' }, 'de', 'browser'],
    [{ browser: 'pt-BR' }, 'pt', 'browser'],
    [{ browser: 'it', country: 'Itália' }, 'en', 'guess'],
    [{ browser: 'de;q=0, *', country: 'França' }, 'fr', 'guess'],
    [{ country: 'Portugal', phone: '+33 6 12 34 56 78' }, 'pt', 'guess'],
    [{ country: 'Brasil' }, 'pt', 'guess'],
    [{ nationality: 'Moçambique' }, 'pt', 'guess'],
    [{ country: 'Espanha' }, 'es', 'guess'],
    [{ nationality: 'México' }, 'es', 'guess'],
    [{ country: 'Áustria' }, 'de', 'guess'],
    [{ country: 'Suíça', phone: '+49 170 0000000' }, 'en', 'guess'],
    [{ country: 'Bélgica' }, 'en', 'guess'],
    [{ phone: '+351 912 345 678' }, 'pt', 'guess'],
    [{ phone: '912 345 678' }, 'pt', 'guess'],
    [{ phone: '612 345 678' }, 'en', 'guess'],
    [{ phone: '0034 612 345 678' }, 'es', 'guess'],
    [{ phone: '+33 (0)6 12 34 56 78' }, 'fr', 'guess'],
    [{ phone: '+49 170 0000000' }, 'de', 'guess'],
    [{ phone: '+41 79 000 00 00' }, 'en', 'guess'],
    [{}, 'en', 'guess'],
  ];
  for (const [clues, language, source] of cases) assert.deepEqual(guestLanguage.decide(clues), { language, source }, JSON.stringify(clues));
});

function insertReservation(id, fields = {}) {
  db.prepare('INSERT INTO guests (id, organization_id, name, first_name, email) VALUES (?, ?, ?, ?, ?)').run(`g-${id}`, org.id, 'Ana Silva', 'Ana', `${id}@example.com`);
  const r = { id, organization_id: org.id, guest_id: `g-${id}`, accommodation_id: 'casa', check_in: '2035-06-10', check_out: '2035-06-12', nights: 2, num_guests: 2,
    total_amount: 200, amount_paid: 200, payment_status: 'pago', status: 'confirmada', public_token: require('node:crypto').randomBytes(32).toString('hex'), ...fields };
  db.prepare(`INSERT INTO reservations (${Object.keys(r).join(',')}) VALUES (${Object.keys(r).map(() => '?').join(',')})`).run(...Object.values(r));
  return row(id);
}
const languageRow = id => { const r = row(id); return [r.guest_language, r.guest_language_source]; };

test('um palpite afina-se com o país; escolha, browser e reservas antigas não', () => {
  const { updateGuest } = require('../services/guestService');
  const expected = { guess: 'de', browser: 'en', choice: 'en', '': 'pt' };
  for (const source of Object.keys(expected)) {
    const id = `refine-${source || 'antiga'}`;
    insertReservation(id, source ? { guest_language: 'en', guest_language_source: source } : {});
    updateGuest(`g-${id}`, org.id, { country: 'Alemanha' });
    assert.deepEqual(languageRow(id), [expected[source], source]);
  }
});

test('migração: as reservas existentes ficam em português e não se repete', () => {
  const Database = require('better-sqlite3');
  const old = new Database(':memory:');
  try {
    const { runMigrations } = require('../config/migrations');
    old.exec(db.prepare("SELECT sql FROM sqlite_master WHERE sql IS NOT NULL AND name NOT LIKE 'sqlite_%' ORDER BY CASE type WHEN 'table' THEN 0 ELSE 1 END, rowid").all().map(r => r.sql).join(';\n'));
    old.exec('ALTER TABLE reservations DROP COLUMN guest_language; ALTER TABLE reservations DROP COLUMN guest_language_source;');
    const insert = old.prepare('INSERT INTO schema_migrations(id) VALUES (?)');
    for (const { id } of db.prepare("SELECT id FROM schema_migrations WHERE id != '20261126_guest_language'").all()) insert.run(id);
    old.pragma('foreign_keys = OFF');
    old.exec("INSERT INTO reservations (id, organization_id, guest_id, accommodation_id, check_in, check_out, nights, num_guests, total_amount) VALUES ('velha','o','g','a','2026-01-01','2026-01-02',1,1,10)");
    runMigrations(old); runMigrations(old);
    const saved = old.prepare('SELECT guest_language, guest_language_source FROM reservations').get();
    assert.deepEqual({ ...saved }, { guest_language: 'pt', guest_language_source: '' });
  } finally { old.close(); }
});

// ── Páginas públicas ──
const request = (checkIn, checkOut, extra = {}) => ({ accommodation_id: 'property', check_in: checkIn, check_out: checkOut, num_guests: 1, num_adults: 1, num_children: 0,
  guest: { name: 'Jane Doe', email: `${checkIn}@example.com`, phone: '+44 20 7946 0000', country: 'França' }, guests_data: [], rgpd_consent: true, elapsed_ms: 20000, ...extra });

test('pedido do site: guarda a escolha ou a língua do browser, nunca a língua da página', async () => {
  const chosen = await call('POST', '/api/public/booking/monte-azul/reservations', request('2036-01-01', '2036-01-03', { language: 'en' }), { 'Accept-Language': 'fr', 'X-Guest-Lang': 'en' });
  assert.equal(chosen.status, 201, JSON.stringify(chosen.body));
  assert.deepEqual(languageRow(chosen.body.data.id), ['en', 'choice']);
  // Browser em francês, página vista em inglês, seletor por usar.
  const french = await call('POST', '/api/public/booking/monte-azul/reservations', request('2036-02-01', '2036-02-03'), { 'Accept-Language': 'fr-FR,fr;q=0.9,en;q=0.8', 'X-Guest-Lang': 'en' });
  assert.deepEqual(languageRow(french.body.data.id), ['fr', 'browser']);
  assert.equal(row(french.body.data.id).guest_id && db.prepare('SELECT country FROM guests WHERE id = ?').get(row(french.body.data.id).guest_id).country, 'França');
});

test('o seletor no portal muda a língua da reserva, só com o token', async () => {
  const r = insertReservation('portal', { guest_language: 'fr', guest_language_source: 'browser' });
  const seen = await call('GET', `/api/public/reservation/${r.public_token}`);
  assert.equal(seen.body.data.language, 'fr');
  assert.deepEqual(languageRow('portal'), ['fr', 'browser'], 'ver a página não é escolher');
  assert.equal((await call('PUT', `/api/public/reservation/${r.public_token}/language`, { language: 'xx' })).status, 400);
  assert.equal((await call('PUT', `/api/public/reservation/${'0'.repeat(64)}/language`, { language: 'en' })).status, 404);
  assert.equal((await call('PUT', `/api/public/reservation/${r.public_token}/language`, { language: 'en' })).status, 200);
  assert.deepEqual(languageRow('portal'), ['en', 'choice']);
  assert.equal((await call('PUT', `/api/public/pre-checkin/${r.public_token}/language`, { language: 'pt' })).status, 200);
  assert.deepEqual(languageRow('portal'), ['pt', 'choice']);
});

test('erros e descrição em inglês; em português ficam iguais', async () => {
  const past = request('2020-01-01', '2020-01-03');
  const url = '/api/public/booking/monte-azul/reservations';
  assert.equal((await call('POST', url, past)).body.error, 'A data de chegada já passou.');
  const english = (await call('POST', url, past, { 'X-Guest-Lang': 'en' })).body.error;
  assert.match(english, /arrival date/i);
  assert.equal((await call('POST', `${url}?lang=de`, past)).body.error, english, 'as páginas só têm português e inglês');
  const property = (await call('GET', '/api/public/booking/monte-azul')).body.data;
  assert.ok(JSON.stringify(property).includes('"description_en":"English description"'));
});

test('equipa: palpite pela ficha, ou a língua indicada na API', async () => {
  const create = (email, checkIn, checkOut, extra) => call('POST', '/api/reservations', { accommodation_id: 'casa', check_in: checkIn, check_out: checkOut, num_guests: 1,
    guest: { name: 'Hans Meier', email, ...extra.guest }, ...extra.fields }, { Cookie: cookie });
  const guessed = await create('hans@example.com', '2036-03-01', '2036-03-03', { guest: { phone: '+49 170 0000000' } });
  assert.equal(guessed.status, 201, JSON.stringify(guessed.body));
  const id = guessed.body.data.id;
  assert.deepEqual(languageRow(id), ['de', 'guess']);
  const given = await create('luc@example.com', '2036-04-01', '2036-04-03', { guest: { country: 'Portugal' }, fields: { guest_language: 'fr' } });
  assert.deepEqual(languageRow(given.body.data.id), ['fr', 'choice']);
  assert.equal((await create('x@example.com', '2036-05-01', '2036-05-03', { guest: {}, fields: { guest_language: 'xx' } })).status, 400);
  const update = body => call('PUT', `/api/reservations/${id}`, body, { Cookie: cookie });
  assert.equal((await update({ guest_language: 'klingon' })).status, 400);
  assert.equal((await update({ notes: 'x' })).status, 200);
  assert.deepEqual(languageRow(id), ['de', 'guess']);
  assert.equal((await update({ guest_language: 'de' })).status, 200);
  assert.deepEqual(languageRow(id), ['de', 'choice']);
});

// ── Envio ──
const send = (slug, id) => {
  const r = row(id);
  return emailService.sendTemplatedEmail(slug, db.prepare('SELECT * FROM guests WHERE id = ?').get(r.guest_id), r, db.prepare("SELECT * FROM accommodations WHERE id = 'casa'").get());
};
const setTemplate = (slug, fields) => db.prepare(`UPDATE organization_email_templates SET ${Object.keys(fields).map(f => `${f} = ?`).join(', ')} WHERE organization_id = ? AND slug = ?`)
  .run(...Object.values(fields), org.id, slug);

test('cada hóspede recebe o modelo de origem na sua língua', async () => {
  const subjects = { pt: /^Lembrete de check-out — /, en: /^Check-out reminder — /, es: /^Recordatorio de salida — /, fr: /^Rappel de départ — /, de: /^Erinnerung an die Abreise — / };
  db.prepare('UPDATE organization_email_templates SET active = 1').run();
  for (const [lang, subject] of Object.entries(subjects)) {
    insertReservation(`envio-${lang}`, { guest_language: lang, status: 'check_in' });
    await send('antes_checkout', `envio-${lang}`);
    assert.match(sent.at(-1).subject, subject);
  }
  assert.equal(sent.length, 5);
});

test('modelo personalizado: segue tal como a organização o escreveu', async () => {
  insertReservation('meu', { guest_language: 'fr', guest_language_source: 'browser', status: 'check_out' });
  setTemplate('obrigado', { subject: 'Até à próxima, {{primeiro_nome}}', body: '<p>Texto da casa.</p>{{botao_avaliar}}' });
  await send('obrigado', 'meu');
  assert.equal(sent.at(-1).subject, 'Até à próxima, Ana');
  assert.match(sent.at(-1).html, /Texto da casa\./);
  assert.match(sent.at(-1).html, /Deixar uma avaliação/, 'os blocos ficam na língua do texto');
  assert.match(sent.at(-1).html, /<html lang="pt"/);
  // Um rascunho anterior ao envio por língua não segue sozinho...
  setTemplate('obrigado', { subject_fr: 'Vieux', body_fr: '<p>Brouillon.</p>', subject_es: 'Viejo', body_es: '<p>Borrador.</p>' });
  insertReservation('antigo', { guest_language: 'fr', status: 'check_out' });
  await send('obrigado', 'antigo');
  assert.equal(sent.at(-1).subject, 'Até à próxima, Ana');
  // ... nem por se guardar o modelo sem lhe mexer; só a língua alterada segue.
  const save = body => require('../controllers/emailTemplateController').update({ params: { slug: 'obrigado' }, body, user: { organization_id: org.id } }, { json() {}, status() { return this; } });
  const used = () => db.prepare("SELECT own_translations FROM organization_email_templates WHERE organization_id = ? AND slug = 'obrigado'").get(org.id).own_translations;
  save({ active: true, subject_fr: 'Vieux', body_fr: '<p>Brouillon.</p>', subject_es: 'Viejo', body_es: '<p>Borrador.</p>' });
  assert.equal(used(), '');
  insertReservation('meu2', { guest_language: 'fr', status: 'check_out' });
  save({ subject_fr: 'À bientôt', body_fr: '<p>Notre texte.</p>{{botao_avaliar}}', subject_es: 'Viejo', body_es: '<p>Borrador.</p>' });
  assert.equal(used(), 'fr');
  await send('obrigado', 'meu2');
  assert.equal(sent.at(-1).subject, 'À bientôt');
  assert.match(sent.at(-1).html, /Laisser un avis/);
  const saved = db.prepare("SELECT subject, body FROM organization_email_templates WHERE organization_id = ? AND slug = 'obrigado'").get(org.id);
  assert.deepEqual({ ...saved }, { subject: 'Até à próxima, {{primeiro_nome}}', body: '<p>Texto da casa.</p>{{botao_avaliar}}' });
});

test('email retido e repetido sai na língua que a reserva tiver nesse momento', () => {
  const vars = lang => emailService.templateContext('reserva_alterada', { name: 'Ana' }, { ...row('meu'), guest_language: lang }, db.prepare("SELECT * FROM accommodations WHERE id = 'casa'").get(),
    { alteracao_total_antes: { money: 1234.5 }, alteracao_prazo: { day: '2035-05-04' } }, org.id).vars;
  assert.equal(vars('en').alteracao_total_antes, '€1,234.50');
  assert.equal(vars('de').alteracao_total_antes.replace(/\s/g, ' '), '1.234,50 €');
  assert.equal(vars('de').alteracao_prazo, 'Fr., 4. Mai 2035');
  assert.equal(vars('pt').alteracao_prazo, 'sex, 4 mai 2035');
});
