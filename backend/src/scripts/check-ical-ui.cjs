// Calendários do Airbnb e do Booking.com nos ecrãs: cartão «Calendários
// ligados» da ficha do alojamento (por ligar, à espera, ligado, com erro,
// reserva dupla, endereço novo), bloqueios importados no calendário, registar
// aqui a reserva que um deles representa, aviso no sino, equipa e telemóvel.
// Servidor real com base descartável; as plataformas são simuladas.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-ical-ui-'));
const shots = process.env.BROWSER_ARTIFACTS_DIR || temp;
fs.mkdirSync(shots, { recursive: true });
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', FRONTEND_PATH: path.resolve(__dirname, '../../../frontend') });
const app = require('../app');
const { db } = require('../config/database');
const auth = require('../services/authService');
const orgs = require('../services/orgService');
const appearance = require('../services/appearancePrefs');
const icalSync = require('../services/icalSync');
const { localDay, addDays } = require('../services/dates');

const AIRBNB = 'https://www.airbnb.com/calendar/ical/1.ics?s=ficticio';
const BOOKING = 'https://ical.booking.com/v1/export?t=ficticio';
// Mês inteiro no futuro: dia(10) é sempre dia 10.
const month = addDays(`${localDay().slice(0, 7)}-01`, 62).slice(0, 7);
const dia = n => `${month}-${String(n).padStart(2, '0')}`;
const event = (uid, from, to, summary) => `BEGIN:VEVENT\r\nUID:${uid}\r\nDTSTART;VALUE=DATE:${dia(from).replaceAll('-', '')}\r\nDTEND;VALUE=DATE:${dia(to).replaceAll('-', '')}\r\nSUMMARY:${summary}\r\nEND:VEVENT\r\n`;
const calendar = (...events) => new Response(`BEGIN:VCALENDAR\r\nVERSION:2.0\r\n${events.join('')}END:VCALENDAR\r\n`, { headers: { 'Content-Type': 'text/calendar' } });
const feeds = {};
icalSync.deps.fetch = async url => feeds[url.includes('airbnb') ? 'airbnb' : 'booking']();

let server, browser;
async function main() {
  const org = orgs.createOrganization('Calendários de teste');
  const sessions = {}, users = {};
  for (const [name, role] of [['gestor', 'manager'], ['equipa', 'staff']]) {
    const user = users[name] = auth.createUser({ name, email: `${name}-ical@example.invalid`, password: 'SyntheticIcal123!' });
    orgs.createMembership({ organizationId: org.id, userId: user.id, role });
    sessions[name] = auth.createSession(user.id, org.id).sessionId;
  }
  const add = db.prepare("INSERT INTO accommodations(id, organization_id, name, type, price_per_night, max_guests, color) VALUES (?, ?, ?, 'alojamento', 100, 4, '#5f7d6a')");
  add.run('azul', org.id, 'Quarto Azul');
  add.run('verde', org.id, 'Quarto Verde');
  db.prepare("INSERT INTO guests(id, organization_id, name, email) VALUES ('g', ?, 'Helena Lopes', 'helena@example.invalid')").run(org.id);
  db.prepare(`INSERT INTO reservations(id, organization_id, guest_id, accommodation_id, check_in, check_out, nights, num_guests, total_amount, amount_paid, channel, status)
    VALUES ('SP-0142', ?, 'g', 'azul', ?, ?, 3, 2, 300, 300, 'direto', 'confirmada')`).run(org.id, dia(14), dia(17));

  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  const base = `http://127.0.0.1:${server.address().port}`;
  process.env.PUBLIC_APP_URL = base;
  browser = await chromium.launch({ headless: true });
  const errors = [];
  const open = async (who, viewport) => {
    const context = await browser.newContext({ viewport, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] });
    await context.route('https://**/*', route => route.abort());
    await context.addCookies([{ name: auth.SESSION_COOKIE, value: sessions[who], url: base }]);
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    page.on('pageerror', error => errors.push(error.message));
    page.on('dialog', dialog => dialog.accept()); // na V1 confirma-se com confirm()
    return page;
  };
  const page = await open('gestor', { width: 1280, height: 1000 });
  const openCard = async (target = page) => {
    await target.goto(base);
    await target.evaluate(async () => { await AppModules.core.showView('alojamentos'); await AppModules.alojamentos.openAlojamento('azul'); AppModules.alojamentos.showIcalCard(); });
    await expect(target.locator('#aloj-ical')).toBeVisible();
    await expect(target.locator('#aloj-ical')).not.toHaveClass(/is-loading/);
  };
  const card = page.locator('#aloj-ical');
  const chip = platform => card.locator(`[data-ical="${platform}"] .aloj-ical-chip`);
  const state = platform => card.locator(`[data-ical="${platform}"] .aloj-ical-state`);
  const shot = (name, target = page) => target.locator('#aloj-ical').screenshot({ path: path.join(shots, `${name}.png`) });
  const save = () => page.evaluate(() => AppModules.alojamentos.saveAlojamento());

  // ── Por ligar: passos e «Criar endereço», sem perder o que está por gravar ──
  await openCard();
  await expect(chip('airbnb')).toHaveText('Por ligar');
  await expect(state('booking')).toContainText('No Booking.com');
  await expect(card.locator('#aloj-ical-sync')).toBeHidden();
  await expect(card.locator('#aloj-ical-manage')).toBeHidden();
  await shot('v1-por-ligar');
  await page.locator('#aloj-licenca').fill('1234');
  await card.getByRole('button', { name: 'Criar endereço', exact: true }).click();
  const exported = card.locator('#aloj-ical-export-airbnb');
  await expect(exported).toHaveValue(/^http:\/\/127\.0\.0\.1:\d+\/api\/public\/ical\/[a-f0-9]{64}\.ics\?para=airbnb$/);
  await expect(card.locator('#aloj-ical-create')).toBeHidden();
  await expect(page.locator('#aloj-licenca')).toHaveValue('1234');

  // ── Copiar ──
  await card.locator('[data-ical="booking"]').getByRole('button', { name: 'Copiar endereço' }).click();
  assert.match(await page.evaluate(() => navigator.clipboard.readText()), /\?para=booking$/);

  // ── Endereço que não é da plataforma: o servidor diz o que corrigir ──
  await page.locator('#aloj-airbnb-ical-url').fill('https://exemplo.invalid/a.ics');
  await expect(chip('airbnb')).toHaveText('Por guardar');
  await save();
  await expect(page.locator('.toast', { hasText: 'O endereço do calendário do Airbnb não é válido' })).toBeVisible();

  // ── Guardar: à espera, e depois ligado; o que se escreve entretanto fica ──
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  feeds.airbnb = async () => { await gate; return calendar(event('a', 14, 17, 'Reserved'), event('b', 20, 22, 'Reserved')); };
  await page.locator('#aloj-airbnb-ical-url').fill(AIRBNB);
  await save();
  await expect(chip('airbnb')).toHaveText('À espera');
  await page.locator('#aloj-cidade').fill('Tomar');
  release();
  await expect(chip('airbnb')).toHaveText('Ligado');
  await expect(state('airbnb')).toHaveText('Última leitura agora mesmo · 2 períodos ocupados');
  await expect(page.locator('#aloj-cidade')).toHaveValue('Tomar');

  // ── Com erro, sem nunca ter lido e depois de já ter lido ──
  feeds.airbnb = () => calendar(event('a', 14, 17, 'Reserved'), event('b', 20, 22, 'Reserved'));
  feeds.booking = () => new Response('', { status: 500 });
  await page.locator('#aloj-booking-ical-url').fill(BOOKING);
  await card.locator('#aloj-ical-sync').click();
  await expect(card.locator('#aloj-ical-msg')).toContainText('Guarde a ficha antes de sincronizar');
  await save();
  await expect(chip('booking')).toHaveText('Sem leitura');
  await expect(state('booking')).toHaveText('A plataforma respondeu com um erro (500). Voltamos a tentar de 30 em 30 minutos.');
  feeds.booking = () => calendar(event('c', 24, 26, 'CLOSED - Not available'));
  await card.locator('#aloj-ical-sync').click();
  await expect(chip('booking')).toHaveText('Ligado');
  await expect(state('booking')).toContainText('1 período ocupado');
  feeds.booking = () => { throw new Error('rede'); };
  db.prepare("UPDATE ical_feeds SET last_ok_at = ? WHERE platform = 'booking'").run(new Date(Date.now() - 5 * 3600000).toISOString());
  await card.locator('#aloj-ical-sync').click();
  await expect(chip('booking')).toHaveText('Sem leitura há 5 h');
  await expect(state('booking')).toContainText('As noites já lidas continuam fechadas');

  // ── Reserva dupla: aviso no cartão e no sino, abrir a reserva ──
  const conflict = card.locator('.aloj-ical-conflict');
  await expect(conflict).toContainText(/Possível reserva dupla de 14 a 16 de \S+\./);
  await expect(conflict).toContainText('O Airbnb tem estas noites ocupadas e já existe a reserva SP-0142 de Helena Lopes.');
  await shot('v1-reserva-dupla-e-erro');
  await conflict.getByRole('button', { name: 'Abrir reserva' }).click();
  await expect(page.locator('.rf-guest-name')).toHaveText('Helena Lopes');
  await page.evaluate(() => AppModules.core.showView('notificacoes'));
  const notice = page.locator('.notifications-page-item, .nv2-item').filter({ hasText: 'Possível reserva dupla' });
  await expect(notice.locator('[data-lucide="circle-alert"], .lucide-circle-alert')).toHaveCount(1);
  await notice.getByRole('button', { name: 'Ver a reserva' }).click();
  await expect(page.locator('#view-reservas')).toHaveClass(/active/);

  // V2: conta no filtro «Reservas», lê-se como os outros e leva aos calendários.
  appearance.save(users.gestor.id, { look: 'vidro', mode: 'escuro' });
  await page.goto(base);
  await page.evaluate(() => AppModules.core.showView('notificacoes'));
  await expect(notice).toHaveClass(/is-unread/);
  await page.locator('.nv2-chips').first().getByRole('button', { name: /^Reservas/ }).click();
  await expect(notice).toHaveCount(1);
  await notice.locator('.nv2-text').click();
  await expect(notice).not.toHaveClass(/is-unread/);
  await notice.getByRole('button', { name: 'Ver os calendários' }).click();
  await expect(card).toBeVisible();
  await expect(conflict).toBeVisible();
  await shot('vidro-escuro');

  // ── Demonstração: o servidor recusa e o cartão mostra porquê ──
  db.prepare("INSERT INTO platform_trial_access(organization_id, mode, days, owner_email) VALUES (?, 'demo', 14, 'x@example.invalid')").run(org.id);
  await card.locator('#aloj-ical-sync').click();
  await expect(card.locator('#aloj-ical-msg')).toHaveText('Esta operação externa está desligada na demonstração.');
  await expect(card.locator('#aloj-ical-sync')).toContainText('Sincronizar agora');
  db.prepare('DELETE FROM platform_trial_access').run();

  // ── Não é uma reserva dupla ──
  await conflict.getByRole('button', { name: 'Não é uma reserva dupla' }).click();
  await expect(conflict).toHaveCount(0);
  await expect.poll(() => page.evaluate(async () => (await AppModules.core.apiGet('/api/reservations/notifications')).data.notifications.some(n => n.type === 'double_booking'))).toBe(false);

  // ── Endereço novo: o anterior deixa de responder ──
  const before = new URL(await exported.inputValue());
  const read = () => fetch(`${base}${before.pathname}${before.search}`).then(r => r.status);
  assert.equal(await read(), 200);
  await card.getByRole('button', { name: 'Criar endereço novo' }).click();
  const confirm = page.locator('.v2-confirmar');
  await expect(confirm).toContainText('O atual deixa de funcionar logo');
  await confirm.getByRole('button', { name: 'Criar endereço novo' }).click();
  await expect(card.locator('#aloj-ical-msg')).toContainText('Endereço novo criado');
  assert.notEqual(await exported.inputValue(), before.href);
  assert.equal(await read(), 404);
  await card.getByRole('button', { name: 'Desligar endereço' }).click();
  await confirm.getByRole('button', { name: 'Desligar' }).click();
  await expect(card.locator('#aloj-ical-create')).toBeVisible();
  await card.getByRole('button', { name: 'Criar endereço', exact: true }).click();
  await expect(exported).toBeVisible();

  // ── Bloqueios importados: origem à vista e só de leitura ──
  await page.evaluate(() => AppModules.alojamentos.showConfigV2Section('bloqueios'));
  const row = page.locator('#aloj-blocks-list .aloj-block-row').filter({ hasText: 'Airbnb · Reserva' }).first();
  await expect(row).toContainText('Muda-se no Airbnb.');
  await expect(row.locator('button, [data-on-click]')).toHaveCount(0);
  const showMonth = target => target.evaluate(async m => {
    await AppModules.core.showView('calendario');
    AppModules.core.calYear = Number(m.slice(0, 4)); AppModules.core.calMonth = Number(m.slice(5)) - 1;
    await AppModules.calendario.renderCal();
  }, month);
  await showMonth(page);
  const dayCell = (n, target = page) => target.locator('#cal-grid .cal-day:not(.other-month)').nth(n - 1);
  await expect(dayCell(20)).toHaveClass(/cal-day-blocked/);
  await expect(dayCell(20)).toHaveAttribute('title', /Quarto Azul: Airbnb · Reserva/);
  // V2: o painel do dia mostra o bloqueio; ao tocar, só há «Fechar».
  await dayCell(20).click();
  await page.locator('#calendar-agenda-mobile .agenda-block').click();
  const dialog = page.locator('[data-dialog].open');
  await expect(dialog).toContainText('Airbnb · Reserva');
  await expect(dialog).toContainText('muda-se lá');
  await expect(dialog.locator('input')).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: /Eliminar|Guardar|Editar/ })).toHaveCount(0);
  await page.waitForTimeout(400); // fim da animação da janela, para a imagem
  await page.screenshot({ path: path.join(shots, 'calendario-bloqueio-importado.png') });
  await dialog.locator('.modal-footer [data-dialog-close]').click();
  // V1, sem painel: o dia abre os bloqueios e deixa criar uma reserva noutra unidade.
  await page.evaluate(() => { delete document.documentElement.dataset.look; });
  await dayCell(20).click();
  await dialog.getByRole('button', { name: 'Nova reserva' }).click();

  // ── Registar a reserva do Airbnb sobre o bloqueio importado ──
  await expect(page.locator('#modal-bg')).toHaveClass(/open/);
  await page.evaluate(([ci, co]) => {
    for (const [id, value] of [['f-checkin', ci], ['f-checkout', co]]) {
      const input = document.getElementById(id);
      input.value = value;
      input.dispatchEvent(new Event('change', { bubbles: true }));
    }
  }, [dia(20), dia(22)]);
  const room = page.locator('#suite-cards-grid .suite-card-opt').filter({ hasText: 'Quarto Azul' });
  await expect(room).toHaveClass(/unavailable/);
  const canal = value => page.locator('#f-canal').evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
  await canal('airbnb');
  await expect(room).not.toHaveClass(/unavailable/);
  await canal('booking');
  await expect(room).toHaveClass(/unavailable/);
  await canal('airbnb');
  await expect(room).not.toHaveClass(/unavailable/);
  await room.click();
  await page.locator('#f-nome-completo').fill('Marta Sintética');
  await page.locator('#f-email').fill('marta@example.invalid');
  await expect(page.locator('#resf-total-badge')).toContainText(/€/);
  await page.locator('#btn-guardar').click();
  await expect.poll(() => db.prepare("SELECT channel || ' ' || check_in AS r FROM reservations WHERE accommodation_id = 'azul' AND id != 'SP-0142'").get()?.r).toBe(`airbnb ${dia(20)}`);
  // O bloqueio que ela representa sai do calendário.
  await expect(dayCell(20)).not.toHaveClass(/cal-day-blocked/);
  await expect(dayCell(24)).toHaveClass(/cal-day-blocked/);
  await page.evaluate(m => {
    // A linha do tempo mostra o ano corrente; aqui basta a faixa.
    const box = document.createElement('div');
    box.id = 'faixas';
    box.innerHTML = AppModules.bloqueios.blockBandsHtml('azul', new Date(`${m}-01T00:00:00`), 28, 48);
    document.body.appendChild(box);
  }, month);
  await expect(page.locator('#faixas .tl-block-blocked').filter({ hasText: 'Booking.com · Fechado' })).toHaveCount(1);
  await page.locator('#faixas').evaluate(el => el.remove());

  // ── Telemóvel, em todos os aspetos: nada mais largo do que o ecrã ──
  const phone = await open('gestor', { width: 390, height: 844 });
  for (const [name, prefs] of [['vidro-claro', { look: 'vidro', mode: 'claro' }], ['vidro-escuro', { look: 'vidro', mode: 'escuro' }], ['classico', { look: 'classico' }], ['v1', null]]) {
    if (prefs) appearance.save(users.gestor.id, prefs);
    else db.prepare('UPDATE users SET appearance = NULL WHERE id = ?').run(users.gestor.id);
    await openCard(phone);
    await expect(phone.locator('#aloj-ical-export-airbnb')).toBeVisible();
    const wide = await phone.evaluate(() => {
      const box = document.getElementById('aloj-ical');
      return [document.documentElement.scrollWidth > innerWidth, box.scrollWidth > box.clientWidth, ...[...box.querySelectorAll('*')].filter(el => el.getBoundingClientRect().right > innerWidth).map(el => el.className || el.tagName)].filter(Boolean);
    });
    assert.deepEqual(wide, [], `${name}: mais largo do que o ecrã`);
    await shot(`telemovel-${name}`, phone);
  }
  // Agenda do dia no telemóvel: o bloqueio aparece com a origem.
  await showMonth(phone);
  await phone.locator(`[data-agenda-date="${dia(24)}"]`).click();
  await expect(phone.locator('.agenda-block')).toContainText('Booking.com · Fechado');
  assert(await phone.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await phone.screenshot({ path: path.join(shots, 'telemovel-agenda.png') });

  // ── Equipa: nada disto chega ao ecrã ──
  const staff = await open('equipa', { width: 1280, height: 900 });
  await staff.goto(base);
  await staff.evaluate(async () => { await AppModules.core.showView('alojamentos').catch(() => {}); await AppModules.alojamentos?.openAlojamento?.('azul'); });
  await expect(staff.locator('#aloj-ical:visible')).toHaveCount(0);
  const denied = await staff.evaluate(async () => { try { await AppModules.core.apiGet('/api/accommodations/azul/ical'); return 200; } catch (error) { return error.status; } });
  assert.equal(denied, 403);
  await showMonth(staff);
  await expect(staff.locator('body')).not.toContainText('Possível reserva dupla');

  assert.deepEqual(errors, []);
  console.log('Calendários ligados: cartão, reserva dupla, bloqueios importados, registo com o canal, sino, equipa e telemóvel verificados.');
}

main().catch(async error => { await browser?.contexts()[0]?.pages()[0]?.screenshot({ path: path.join(shots, 'falha.png') }).catch(() => {}); console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  server?.closeAllConnections?.();
  server?.close();
  process.chdir(os.tmpdir());
  fs.rmSync(temp, { recursive: true, force: true });
  process.exit(process.exitCode || 0);
});
