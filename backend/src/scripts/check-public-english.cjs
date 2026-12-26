// Percurso do hóspede em inglês, num telemóvel de 390 px: pedido → página da
// reserva → pré-check-in → portal → cancelamento, à procura de texto que tenha
// ficado em português. Confirma também que mudar de língua não perde o que
// está preenchido, que a base continua a guardar os países em português e a
// página dentro de outro site. Dados inventados, sem rede externa.
//   node scripts/check-public-english.cjs [pasta-das-capturas]
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const { chooseDate } = require('../test-support/date-picker.cjs');
const { pageTexts } = require('../test-support/page-texts.cjs');
const shots = process.argv[2] ? path.resolve(process.argv[2]) : null;
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-english-'));
process.chdir(temp);
Object.assign(process.env, {
  DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', FRONTEND_PATH: path.resolve(__dirname, '../../../frontend'),
  STRIPE_MODE: 'test', STRIPE_SECRET_KEY: 'sk_test_english_synthetic', STRIPE_WEBHOOK_SECRET: 'whsec_english_synthetic',
});
const app = require('../app');
const { db } = require('../config/database');
const policy = require('../services/paymentPolicy');
let server, browser;
const day = offset => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);
const CHECK_IN = day(60), CHECK_OUT = day(63);

// Palavras portuguesas que não existem em inglês nem nos dados deste teste.
const WORDS = /[ãõ]|\b(n[aã]o|uma|para|(?<!\.)com|dos|das?|seus?|suas?|pelos?|pelas?|voc[eê]|ou|em|reservas?|pagamentos?|pagar|sinal|noites?|h[oó]spedes?|quartos?|datas|chegada|sa[ií]da|entrada|alojamento|estadia|cancelar|dados|nome|telefone|obrigad[oa]|falta|dias?|horas?|adultos?|crian[cç]as?|escolher|enviar|seguinte|anterior|janeiro|fevereiro|mar[cç]o|abril|maio|junho|julho|agosto|setembro|outubro|novembro|dezembro)\b/i;

async function leftovers(page) {
  const texts = await page.evaluate(() => {
    const found = [];
    const own = el => el?.closest('[data-guest-lang], script, style, noscript');
    const walker = document.createTreeWalker(document.documentElement, NodeFilter.SHOW_TEXT);
    while (walker.nextNode()) if (!own(walker.currentNode.parentElement)) found.push(walker.currentNode.data);
    for (const el of document.querySelectorAll('*')) {
      if (own(el)) continue;
      for (const name of ['placeholder', 'aria-label', 'title', 'alt', 'aria-description']) if (el.hasAttribute(name)) found.push(el.getAttribute(name));
      for (const pseudo of ['::before', '::after']) {
        const content = getComputedStyle(el, pseudo).content;
        if (/^"/.test(content)) found.push(content.slice(1, -1));
      }
    }
    return [...new Set(found.map(text => text.replace(/\s+/g, ' ').trim()))].filter(text => /\p{L}/u.test(text));
  });
  const dictionary = await page.evaluate(() => window.GuestI18nText.en.TEXT);
  const portuguese = new Set(pageTexts().filter(key => dictionary[key] !== key));
  return texts.filter(text => portuguese.has(text) || WORDS.test(text));
}
async function check(page, name) {
  assert.deepEqual(await leftovers(page), [], `texto em português em «${name}»`);
  assert.equal(await page.locator('html').getAttribute('lang'), 'en-GB', name);
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `deslocamento horizontal em «${name}»`);
  const selector = await page.locator('[data-guest-lang]').boundingBox();
  assert(selector && selector.x >= 0 && selector.x + selector.width <= 390, `seletor de língua cortado em «${name}»`);
  if (shots) await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage: true, animations: 'disabled' });
}
const lang = (page, value) => page.locator(`[data-guest-lang] button[value="${value}"]`).click();

async function main() {
  if (shots) fs.mkdirSync(shots, { recursive: true });
  const org = require('../services/orgService').createOrganization('Monte Azul');
  process.env.STRIPE_ORGANIZATION_ID = org.id;
  policy.savePolicy(org.id, { ...policy.DEFAULT_POLICY, enabled: true });
  db.prepare('UPDATE organizations SET plan_id = (SELECT id FROM plans WHERE name = ?) WHERE id = ?').run('Premium', org.id);
  const insert = db.prepare(`INSERT INTO accommodations
    (id, organization_id, name, type, price_per_night, max_guests, base_guests_included, parent_id, public_slug, min_nights, description, description_en, amenities,
     address, city, contact_email, contact_phone, checkin_time, checkout_time, license_number)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, 'Rua A 1', 'Lisbon', 'stay@example.com', '+351 210 000 000', '15:00', '11:00', '1/AL')`);
  insert.run('house', org.id, 'Monte Azul', 'alojamento', 300, 5, 5, null, 'monte-azul', 'Casa de campo.', 'Country house with a pool.', '["Piscina","Ar condicionado"]');
  insert.run('olive', org.id, 'Olive Suite', 'suite', 100, 3, 3, 'house', null, 'Suite com vista.', 'Suite with a view.', '["Varanda"]');
  insert.run('oak', org.id, 'Oak Suite', 'suite', 80, 2, 2, 'house', null, '', '', '[]');

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.PUBLIC_APP_URL = base;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ locale: 'fr-FR', viewport: { width: 390, height: 844 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, serviceWorkers: 'block' });
  await context.route('https://**/*', route => route.abort());
  const page = await context.newPage();
  page.setDefaultTimeout(10000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));

  // ── Pedido: um browser francês vê a página em inglês ──
  await page.goto(`${base}/reservar/monte-azul`);
  await expect(page.locator('#pn-name')).toHaveText('Monte Azul');
  await expect(page.locator('#pn-description')).toContainText('Country house');
  await expect(page.locator('#pn-chips')).toContainText('Air conditioning');
  await check(page, '01-booking');
  // O calendário escolhe-se em português e a página volta ao inglês com as datas.
  await lang(page, 'pt');
  assert.equal(await page.title(), 'Reservar Monte Azul');
  assert((await leftovers(page)).length > 40, 'a procura tem de encontrar o português quando a página está em português');
  await expect(page.locator('#pn-description')).toContainText('Casa de campo');
  await chooseDate(page, page.locator('#pb-checkout'), CHECK_OUT);
  await chooseDate(page, page.locator('#pb-checkin'), CHECK_IN);
  await lang(page, 'en');
  await expect(page.locator('#pb-checkin')).not.toHaveValue('');
  await page.locator('#pb-checkin').click();
  await expect(page.getByRole('dialog', { name: 'Calendar' })).toBeVisible();
  await check(page, '02-calendar');
  await page.keyboard.press('Escape');
  await page.locator('[data-pn-unit="olive"]').click();
  const sheet = page.locator('dialog.pn-unit');
  await expect(sheet).toContainText('Suite with a view.');
  await expect(sheet.locator('.pn-total dd')).toHaveText(/€318\.00/);
  await check(page, '03-room');
  await sheet.locator('.primary-btn, [data-pn-choose], footer button').last().click();
  await expect(page.locator('.unit-card[data-unit="olive"]')).toHaveClass(/selected/);
  await check(page, '04-dates-and-room');
  await page.locator('#next-btn').click();
  // Campos por preencher: as mensagens também em inglês.
  await page.locator('#next-btn').click();
  await check(page, '05-details-errors');
  await page.locator('#pb-name').fill('Jane Carter');
  await page.locator('#pb-email').fill('jane@example.com');
  await page.locator('#pb-phone').fill('912345678');
  await page.locator('#pb-country').fill('Germany');
  await page.keyboard.press('Escape');
  const companion = page.locator('.extra-guest-box[data-guest-index="2"] [data-field="name"]');
  await companion.fill('Tom Carter');
  await check(page, '06-details');
  // Mudar de língua a meio não perde nada; o país acompanha a língua.
  await lang(page, 'pt');
  await expect(page.locator('#pb-name')).toHaveValue('Jane Carter');
  await expect(companion).toHaveValue('Tom Carter');
  await expect(page.locator('#pb-country')).toHaveValue('Alemanha');
  await lang(page, 'en');
  await expect(page.locator('#pb-email')).toHaveValue('jane@example.com');
  await expect(page.locator('#pb-country')).toHaveValue('Germany');
  await page.locator('#next-btn').click();
  await expect(page.locator('#pn-confirm .pn-plan')).toBeVisible();
  await check(page, '07-confirm');
  await page.locator('#pb-rgpd').check();
  await page.evaluate(() => { AppModules.booking.state.pageLoadedAt = Date.now() - 20000; });
  await page.locator('#next-btn').click();
  await page.waitForURL(/\/reserva\/[a-f0-9]{64}/);

  // ── Página da reserva ──
  await expect(page.locator('#rs-content')).toBeVisible();
  await check(page, '08-status-requested');
  const saved = () => db.prepare("SELECT * FROM reservations WHERE accommodation_id = 'olive'").get();
  const guest = () => db.prepare('SELECT * FROM guests WHERE id = ?').get(saved().guest_id);
  assert.equal(guest().country, 'Alemanha', 'o país grava-se em português');
  assert.deepEqual([saved().guest_language, saved().guest_language_source], ['en', 'choice']);
  require('../services/reservationLifecycle').approve(org.id, saved().id, { origin: base });
  await page.reload();
  await expect(page.locator('#rs-pay')).toBeVisible();
  await page.locator('#gp-policy > summary').click();
  await page.locator('#rs-pay').click();
  await expect(page.locator('#rs-consent-error')).toBeVisible();
  await check(page, '09-status-deposit');

  // ── Pré-check-in ──
  await page.goto(`${base}/pre-checkin/${saved().precheckin_token}`);
  await expect(page.locator('#pc-next')).toBeEnabled();
  await page.locator('#pc-next').click();
  await check(page, '10-check-in-errors');
  const fill = async (card, name) => {
    const field = key => card.locator(`[data-field="${key}"]`);
    if (!await field('name').count() || !await field('name').inputValue()) await field('name').fill(name).catch(() => {});
    await field('birth_date').fill('03-02-1990');
    for (const [key, country] of [['nationality', 'Germany'], ['residence_country', 'Spain']]) { await field(key).fill(country); await field(key).press('Enter'); }
    await field('document_type').selectOption('passaporte');
    await field('document_number').fill('AB12345');
    await card.locator('[data-copy-nationality]').click();
  };
  const main = page.locator('[data-guest="0"]');
  await fill(main, 'Jane Carter');
  await lang(page, 'pt');
  await expect(main.locator('[data-field="residence_country"]')).toHaveValue('Espanha');
  await expect(main.locator('[data-field="document_number"]')).toHaveValue('AB12345');
  await lang(page, 'en');
  await expect(main.locator('[data-field="residence_country"]')).toHaveValue('Spain');
  await expect(main.locator('[data-field="document_type"]')).toHaveValue('passaporte');
  await check(page, '11-check-in-guest');
  await page.locator('#pc-next').click();
  await fill(page.locator('[data-guest="1"]'), 'Tom Carter');
  await check(page, '12-check-in-companion');
  await page.locator('#pc-next').click();
  await page.locator('#pc-submit').click();
  await expect(page.locator('#pc-error')).toBeVisible();
  await check(page, '13-check-in-arrival');
  await page.locator('#pc-time-presets button').nth(2).click();
  await page.locator('#pc-rgpd').check();
  await page.locator('#pc-submit').click();
  await page.waitForURL(/public-success\.html/);
  await expect(page.locator('#confirmation-title')).toBeVisible();
  await check(page, '14-check-in-done');
  assert.deepEqual([guest().nationality, guest().residence_country, guest().document_issuer_country], ['Alemanha', 'Espanha', 'Alemanha']);
  assert.equal(JSON.parse(saved().guests_data)[0].nationality, 'Alemanha');

  // ── Portal e cancelamento ──
  const { ensureLegacyPayment, recompute } = require('../services/financialLedger');
  const deposit = policy.dueNow(saved()).cents / 100;
  ensureLegacyPayment({ id: saved().id, organization_id: org.id, amount_paid: deposit, payment_method: 'stripe', payment_date: day(0) }, 'Teste');
  recompute(saved().id, org.id);
  await page.goto(`${base}/reserva/${saved().public_token}`);
  await expect(page.locator('#rs-content')).toBeVisible();
  await check(page, '15-portal-confirmed');
  await page.locator('#rs-cancel').click();
  await expect(page.locator('#rs-cancel-dialog')).toBeVisible();
  await check(page, '16-cancel-dialog');
  await page.locator('#rs-cancel-keep').click();
  // Sem nada pago, o cancelamento fecha-se logo.
  db.prepare('DELETE FROM reservation_payments WHERE reservation_id = ?').run(saved().id);
  recompute(saved().id, org.id);
  await page.reload();
  await page.locator('#rs-cancel').click();
  await page.locator('#rs-cancel-confirm').click();
  await expect(page.locator('#rs-cancel-dialog')).toBeHidden();
  await expect(page.locator('#rs-status')).toContainText(/cancelled/i);
  await check(page, '17-cancelled');
  assert.equal(saved().status, 'cancelada');
  // Ligação inválida.
  await page.goto(`${base}/reserva/${'0'.repeat(64)}`);
  await expect(page.locator('#rs-error')).toBeVisible();
  await check(page, '18-invalid-link');

  // ── Reserva com língua só de emails: a página fica em inglês e nada é gravado ──
  db.prepare("UPDATE reservations SET guest_language = 'de', guest_language_source = 'browser' WHERE id = ?").run(saved().id);
  const german = await browser.newContext({ locale: 'pt-PT', viewport: { width: 390, height: 844 }, serviceWorkers: 'block' });
  await german.route('https://**/*', route => route.abort());
  const other = await german.newPage();
  await other.goto(`${base}/reserva/${saved().public_token}`);
  await expect(other.locator('#rs-content')).toBeVisible();
  await check(other, '19-german-guest');
  assert.deepEqual([saved().guest_language, saved().guest_language_source], ['de', 'browser']);

  // ── Dentro de outro site ──
  await page.goto(`${base}/reservar/monte-azul?embed=1&lang=en`);
  await expect(page.locator('html')).toHaveAttribute('data-embed', /.*/);
  await expect(page.locator('[data-guest-lang]')).toBeVisible();
  await check(page, '20-embedded');

  assert.deepEqual(errors, []);
  console.log('OK: percurso do hóspede em inglês sem texto em português — pedido, reserva, pré-check-in, portal, cancelamento, ligação inválida e página incorporada; os países gravam-se em português.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  db.close();
  process.chdir(os.tmpdir());
  fs.rmSync(temp, { recursive: true, force: true });
});
