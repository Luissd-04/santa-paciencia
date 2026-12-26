// O que um funcionário vê: a API não lhe envia valores nem a identificação dos
// hóspedes (middleware/staffResponse.js) e o ecrã tem de parecer pensado para
// isso. Percorre tudo o que ele abre no aspeto atual e na V2, no computador e a
// 390px: sem «€», NaN, undefined, dados do hóspede, cartões vazios, erros na
// consola nem pedidos recusados (403). Depois troca de pessoa sem recarregar e
// confirma que quem gere continua a ver tudo. Dados sintéticos e base
// descartável; não lê .env. Com BROWSER_ARTIFACTS_DIR guarda as imagens.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { chromium, expect } = require('@playwright/test');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-staff-view-'));
const shots = process.env.BROWSER_ARTIFACTS_DIR && path.resolve(process.env.BROWSER_ARTIFACTS_DIR);
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', FRONTEND_PATH: path.resolve(__dirname, '../../../frontend') });
const app = require('../app');
const { db } = require('../config/database');
const auth = require('../services/authService');
const orgs = require('../services/orgService');
const appearance = require('../services/appearancePrefs');
const dates = require('../services/dates');
const { encodeTokens } = require('../config/tokenStorage');

const PASSWORD = 'SyntheticStaff123!';
const GUEST = { name: 'Helena Chegada', email: 'helena-segredo@example.invalid', phone: '+351910000001', nif: '299999998',
  document_type: 'passaporte', document_number: 'DOC-SEGREDO-77', birth_date: '1971-02-03', address: 'Rua Segredo 1', city: 'Vila Segredo',
  country: 'França', company: 'Empresa Segredo', company_nif: '511111119' };
// Nada disto pode aparecer, nem no texto nem em dicas, campos ou etiquetas.
const FORBIDDEN = [/€/, /\bNaN\b/, /\bundefined\b/, /\bnull\b/, /segredo/i, /299999998|299 999 998/, /511111119/, /(?<![\dA-F])(?:7[ .\u00a0\u202f]?654|1[ .\u00a0\u202f]?234[,.]56)/,
  /por pagar|em falta|aguarda sinal|total gasto|total reservado|valor total|a receber|NIF|bloquear datas/i];
let server, browser, base;
const users = {}, sessions = {};

async function api(method, url, role, body) {
  const response = await fetch(base + url, { method, headers: { 'Content-Type': 'application/json', Cookie: `${auth.SESSION_COOKIE}=${sessions[role]}` },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const json = await response.json();
  assert(response.ok, `${method} ${url}: ${response.status} ${JSON.stringify(json)}`);
  return json.data;
}

async function seed() {
  const org = orgs.createOrganization('Casa Sintética');
  for (const [role, name] of [['owner', 'Olga Dona'], ['manager', 'Mário Gestor'], ['staff', 'Sara Equipa']]) {
    users[role] = auth.createUser({ name, email: `${role}@example.invalid`, password: PASSWORD });
    orgs.createMembership({ organizationId: org.id, userId: users[role].id, role });
    sessions[role] = auth.createSession(users[role].id, org.id).sessionId;
  }
  db.prepare(`INSERT INTO accommodations(id,organization_id,name,type,price_per_night,max_guests,checkin_time,checkout_time,color)
    VALUES('u',?,'Suite Oliveira','alojamento',100,4,'15:00','11:00','#5f7d6a')`).run(org.id);
  db.prepare("INSERT INTO google_email_connections(organization_id,email,tokens) VALUES(?,'casa@example.invalid',?)").run(org.id, encodeTokens({ access_token: 'sintetico', refresh_token: 'sintetico', expiry_date: Date.now() + 3600000 }, `email:${org.id}`));
  const today = dates.localDay();
  const booking = await api('POST', '/api/reservations', 'owner', { accommodation_id: 'u', check_in: today, check_out: dates.addDays(today, 2),
    num_adults: 2, num_children: 0, total_amount: 7654.32, breakfast_included: true, guest: GUEST });
  await api('POST', `/api/reservations/${booking.id}/payments`, 'owner', { amount: 1234.56, method: 'mbway', payment_date: today,
    idempotency_key: '11111111-1111-4111-8111-111111111111' });
  await api('PUT', `/api/reservations/${booking.id}`, 'owner', { notes: 'Chega de comboio' });
  db.prepare("INSERT INTO guests(id,organization_id,name,email,country) VALUES('g2',?,'Rui Marques','rui-segredo@example.invalid','Portugal')").run(org.id);
  db.prepare(`INSERT INTO reservations(id,organization_id,guest_id,accommodation_id,check_in,check_out,nights,num_guests,total_amount,amount_paid,status)
    VALUES('pedido',?,'g2','u',?,?,2,2,7654.32,0,'pendente')`).run(org.id, dates.addDays(today, 10), dates.addDays(today, 12));
  db.prepare(`INSERT INTO operational_events(id,organization_id,title,type,date,start_time,status,accommodation_id)
    VALUES('t1',?,'Limpeza da suite','limpeza',?,'12:00','planeado','u')`).run(org.id, today);
  // Um calendário ligado: o endereço e os bloqueios importados são da gestão.
  db.prepare("UPDATE accommodations SET airbnb_ical_url='https://www.airbnb.pt/calendar/ical/1.ics?s=segredo' WHERE id='u'").run();
  db.prepare(`INSERT INTO accommodation_blocks(id,organization_id,accommodation_id,start_date,end_date,reason,source,external_uid,sync_state)
    VALUES('b1',?,'u',?,?,'Reserva no Airbnb','airbnb','uid-1','block')`).run(org.id, dates.addDays(today, 4), dates.addDays(today, 6));
  return booking;
}

// Texto à vista, mais o que só aparece ao passar por cima ou dentro de campos;
// cartões à vista sem nada dentro; página mais larga do que o ecrã.
const inspect = page => page.evaluate(() => {
  const seen = el => el.checkVisibility({ checkOpacity: false, checkVisibilityCSS: true }) && el.getClientRects().length > 0;
  const extra = [...document.querySelectorAll('[title],[aria-label],[placeholder],input,textarea')].filter(seen)
    .flatMap(el => [el.title, el.getAttribute('aria-label'), el.placeholder, el.type === 'password' ? '' : el.value]).filter(Boolean);
  const empty = [...document.querySelectorAll('[class*="card"]')].filter(el => /(^|[\s-])card(\s|$)/.test(el.className) && seen(el) && el.offsetHeight > 12
    && !el.innerText.trim() && !el.querySelector('svg,img,canvas,input,select')).map(el => el.className);
  const holes = [...document.querySelectorAll('table')].filter(seen).filter(table => {
    const n = [...table.querySelectorAll('thead th')].filter(seen).length;
    return n && [...table.querySelectorAll('tbody tr')].some(tr => tr.cells.length > 1 && [...tr.cells].filter(seen).length !== n);
  }).map(table => table.id || table.className || 'tabela');
  // Botões que o servidor recusaria à equipa.
  const create = [...document.querySelectorAll('button,a,[role="button"]')].filter(el => seen(el) && !el.closest('#view-conta'))
    .filter(el => /^(nova reserva|guardar|remover hóspede|anonimizar dados|editar|importar xls|ligar gmail)$/i.test((el.getAttribute('aria-label') || el.innerText).trim())).map(el => el.id || el.className);
  // Linhas cortadas pela lista, que a largura da página não denuncia.
  const cut = [...document.querySelectorAll('.hv2-row,.rv2-row,.card')].some(el => seen(el) && el.getBoundingClientRect().right > innerWidth + 1);
  return { create, text: document.body.innerText + '\n' + extra.join('\n'), empty, holes, wide: cut || document.documentElement.scrollWidth > innerWidth + 1 };
});

async function main() {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.once('listening', resolve); server.once('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
  const booking = await seed();
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 }, serviceWorkers: 'block', acceptDownloads: true });
  // Sem rede: as bandeiras passam a um ponto transparente e o resto falha.
  const dot = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64');
  await context.route('https://**/*', route => (route.request().resourceType() === 'image' ? route.fulfill({ contentType: 'image/gif', body: dot }) : route.abort()));
  const page = await context.newPage();
  const errors = [], refused = [];
  let pending = 0, quietSince = Date.now(), place = '';
  page.on('pageerror', error => errors.push(`${place}: ${error.message}`));
  // As bibliotecas externas estão cortadas de propósito; tudo o resto conta.
  page.on('console', message => { if (message.type() === 'error' && !/^https:/.test(message.location().url || '')) errors.push(`${place}: ${message.text()}`); });
  page.on('response', response => { if (response.status() === 403) refused.push(`${place}: ${response.request().method()} ${new URL(response.url()).pathname}`); });
  page.on('request', () => { pending++; });
  for (const done of ['requestfinished', 'requestfailed']) page.on(done, () => { pending--; quietSince = Date.now(); });
  page.on('framenavigated', frame => { if (frame === page.mainFrame()) pending = 0; });
  const quiet = () => expect.poll(() => pending <= 0 && Date.now() - quietSince > 120, { timeout: 8000, intervals: [40] }).toBe(true);
  const problems = [];
  const shot = async () => { if (!shots) return; await page.waitForTimeout(600); await page.screenshot({ path: path.join(shots, `${place.replace(/[^\w-]+/g, '-')}.png`), fullPage: false }); };
  async function verify(name) {
    place = name;
    await quiet();
    const { text, empty, holes, wide, create } = await inspect(page);
    for (const pattern of FORBIDDEN) {
      const hit = text.match(pattern);
      if (hit) problems.push(`${name}: «${text.slice(Math.max(0, hit.index - 30), hit.index + 40).replace(/\s+/g, ' ')}»`);
    }
    if (empty.length) problems.push(`${name}: cartões vazios (${empty.join(' | ')})`);
    if (create.length) problems.push(`${name}: botões que a equipa não pode usar (${create.join(' | ')})`);
    if (holes.length) problems.push(`${name}: colunas sem título ou títulos sem coluna (${holes.join(' | ')})`);
    if (wide) problems.push(`${name}: mais largo do que o ecrã`);
    await shot();
  }
  const run = (fn, arg) => page.evaluate(fn, arg);
  const view = name => run(v => AppModules.core.showView(v), name);
  // Com pedidos a meio, a saída dava 401 que não são da página.
  async function logout() { place = 'saída'; await quiet(); await run(() => AppModules.core.logout()); await quiet(); }
  async function login(role) {
    await page.locator('#login-email').fill(users[role].email);
    await page.locator('#login-password').fill(PASSWORD);
    await page.locator('#login-password').press('Enter');
    await expect.poll(() => run(() => AppModules.core.currentUser?.role)).toBe(role);
    await expect(page.locator('body')).toHaveClass(/auth-ready/);
  }

  async function tour(label, { mobile, v2 }) {
    await page.goto(base);
    await expect.poll(() => run(() => (typeof AppModules === 'undefined' ? null : AppModules.core.currentUser?.role))).toBe('staff');
    await expect(page.locator('body')).toHaveClass(/auth-ready/);
    assert.equal(await run(() => Boolean(document.documentElement.dataset.look)), v2, `aspeto errado em ${label}`);
    await verify(`${label} painel`);
    assert.match((await inspect(page)).text, /Helena/, `${label}: o painel não mostra quem chega hoje`);

    await view('reservas');
    await verify(`${label} reservas`);
    await expect(page.locator('#filter-pagamento')).toBeHidden();
    for (const mode of await run(() => [...document.querySelectorAll('[data-res-view],#rvt-cards,#rvt-lista')].filter(el => el.checkVisibility()).map(el => el.id).filter(Boolean))) {
      await page.locator(`#${mode}`).click();
      await verify(`${label} reservas ${mode}`);
    }
    await run(id => AppModules.reservas.showDetail(id), booking.id);
    await expect(page.locator('#rdv2-tab-btn-reserva')).toBeVisible();
    await verify(`${label} reserva`);
    assert.match((await inspect(page)).text, /pequeno-almoço/i, `${label}: a equipa precisa de saber do pequeno-almoço`);
    for (const tab of ['tarefas', 'timeline']) {
      await run(t => AppModules.reservas.rdv2ShowTab(t), tab);
      await verify(`${label} reserva ${tab}`);
    }
    await run(id => AppModules.reservas.showDetail(id), 'pedido');
    await verify(`${label} pedido`);

    await view('calendario');
    await expect(page.locator('#cal-grid .cal-day.today, #calendar-agenda-mobile .agenda-day').first()).toBeAttached();
    await verify(`${label} calendário`);
    if (!mobile) {
      // Tocar num dia não abre a criação de reserva.
      await page.locator('#cal-grid .cal-day-click-area').nth(3).click();
      assert.equal(await page.locator('#modal-bg').evaluate(el => el.classList.contains('open')), false, `${label}: a equipa abriu a nova reserva`);
      await page.locator('#cal-main-toggle [data-mode="timeline"]').click();
      await expect(page.locator('#timeline-wrap .tl-block').first()).toBeVisible();
      await expect(page.locator('#timeline-wrap .tl-block-blocked')).toHaveCount(0);
      await verify(`${label} timeline`);
      await page.locator('#cal-main-toggle [data-mode="calendar"]').click();
    }

    await view('eventos');
    await verify(`${label} eventos`);
    await view('hospedes');
    await verify(`${label} hóspedes`);
    if (!v2) for (const mode of ['lista', 'cards']) {
      await run(m => AppModules.hospedes.setHospedesView(m), mode);
      await verify(`${label} hóspedes ${mode}`);
    }
    await run(id => AppModules.hospedes.showHospedeDetail(id), booking.guest_id);
    await expect(page.locator('#view-hospede-detalhe')).toHaveClass(/active/);
    await verify(`${label} hóspede`);
    assert.match((await inspect(page)).text, /910\s?000\s?001/, `${label}: o telefone do hóspede é preciso para o receber`);

    for (const name of ['notificacoes', 'ajuda']) { await view(name); await verify(`${label} ${name}`); }
    await view('definicoes');
    await verify(`${label} definições`);
    for (const tab of ['gcal', 'database', 'emails', 'payments']) {
      await run(t => AppModules.core.switchSettingsTab(t), tab);
      await verify(`${label} definições ${tab}`);
    }
    await view('conta');
    for (const tab of ['perfil', 'push', 'aparencia', 'vistas', 'sobre']) {
      const button = page.locator(`[data-conta-tab="${tab}"]`);
      if (!await button.isVisible()) await view('conta');
      if (await button.isVisible()) await button.click();
      await verify(`${label} conta ${tab}`);
    }
    // As páginas só de quem gere levam ao painel, sem pedidos recusados.
    for (const name of ['alojamentos', 'precos', 'invoice', 'despesas', 'relatorios', 'vouchers']) {
      await view(name);
      await expect(page.locator('#view-dashboard')).toHaveClass(/active/);
      assert.equal(await page.locator(`[data-view="${name}"]:visible, [data-nav="${name}"]:visible`).count(), 0, `${label}: o menu mostra ${name}`);
    }
    await verify(`${label} painel outra vez`);
  }

  // Exportações e documentos: o que sai é o que se vê.
  async function exportsAndDocuments() {
    for (const [name, clicks] of [['exportReservasXLS', false], ['exportHospedesXLS', true]]) {
      const download = page.waitForEvent('download');
      await run(action => { AppModules.core.featureAction(action); }, name);
      if (clicks) {
        await expect(page.locator('#export-cols-modal-bg')).toHaveClass(/open/);
        await verify(`${name} colunas`);
        await run(() => AppModules.core.confirmExportColumnPicker());
      }
      const file = fs.readFileSync(await (await download).path()).toString('base64');
      const text = await run(data => { const book = XLSX.read(data, { type: 'base64' }); return book.SheetNames.map(n => XLSX.utils.sheet_to_csv(book.Sheets[n])).join('\n'); }, file);
      assert.match(text, /Helena Chegada/, name);
      for (const pattern of [...FORBIDDEN, /email|total|pago|pagamento/i]) assert.doesNotMatch(text, pattern, `${name}: ${text.slice(0, 300)}`);
      await quiet();
    }
    for (const [name, open] of [
      ['ficha de reserva', id => AppModules.reservas.openReservationSheet(id)],
      ['ficha de hóspede', (id, guest) => AppModules.reservas.openGuestCard(guest, id)],
    ]) {
      await run(id => AppModules.reservas.showDetail(id), booking.id);
      await page.evaluate(`(${open})(${JSON.stringify(booking.id)}, ${JSON.stringify(booking.guest_id)})`);
      await expect(page.locator('.modal-bg.open, dialog[open]').last()).toBeVisible();
      await verify(name);
      await page.keyboard.press('Escape');
    }
    // O modelo é o mesmo que alimenta o PDF e o Excel.
    const model = await run(async ([id, guest]) => {
      const r = (await AppModules.core.apiGet(`/api/reservations/${id}`)).data, g = (await AppModules.core.apiGet(`/api/guests/${guest}`)).data;
      const docs = AppModules.reservas.docDados;
      return JSON.stringify([docs.fichaReserva(r), docs.fichaHospede(g, r)]);
    }, [booking.id, booking.guest_id]);
    assert.doesNotMatch(model, /"eur"|Documento:|Total gasto|Email|NIF|Morada|Pagamentos/);
  }

  await context.addCookies([{ name: auth.SESSION_COOKIE, value: sessions.staff, url: base }]);
  for (const [label, look, width] of [['atual', 'atual', 1440], ['V2', 'vidro', 1440], ['atual 390', 'atual', 390], ['V2 390', 'vidro', 390]]) {
    appearance.save(users.staff.id, { look, mode: 'claro' });
    await page.setViewportSize({ width, height: width === 390 ? 844 : 900 });
    await tour(label, { mobile: width === 390, v2: look !== 'atual' });
    if (label === 'atual') await exportsAndDocuments();
  }
  assert.deepEqual(problems, []);
  assert.deepEqual(refused, [], 'há ecrãs da equipa que fazem pedidos recusados');
  assert.deepEqual(errors, []);

  // Trocar de pessoa na mesma página: o gestor vê tudo; de volta, a equipa não.
  await page.setViewportSize({ width: 1440, height: 900 });
  appearance.save(users.staff.id, { look: 'atual', mode: 'claro' });
  await page.goto(base);
  await expect.poll(() => run(() => (typeof AppModules === 'undefined' ? null : AppModules.core.currentUser?.role))).toBe('staff');
  await view('hospedes');
  await run(() => { globalThis.__semRecarregar = true; });
  await logout();
  await login('manager');
  const manager = async (name, patterns) => {
    place = `gestor ${name}`;
    await quiet();
    await shot();
    const { text } = await inspect(page);
    for (const pattern of patterns) assert.match(text, pattern, `gestor, ${name}: falta ${pattern}`);
  };
  const TOTAL = /7[ .\u00a0\u202f]?654,32/;
  await view('dashboard');
  await manager('painel', [/15[ .\u00a0\u202f]?308,64/, /total reservado/i]);
  await view('reservas');
  await manager('reservas', [TOTAL, /nova reserva/i]);
  await run(id => AppModules.reservas.showDetail(id), booking.id);
  await manager('reserva', [TOTAL, /1[ .\u00a0\u202f]?234,56/, /helena-segredo/]);
  await view('hospedes');
  await run(() => AppModules.hospedes.setHospedesView('lista'));
  await manager('hóspedes', [/helena-segredo/]);
  await run(id => AppModules.hospedes.showHospedeDetail(id), booking.guest_id);
  await manager('hóspede', [/DOC-SEGREDO-77/, /299999998/, /helena-segredo/, TOTAL]);
  await view('calendario');
  await manager('calendário', [/bloquear datas/i]);
  await page.locator('#cal-main-toggle [data-mode="timeline"]').click();
  await expect(page.locator('#timeline-wrap .tl-block-blocked--imported')).toBeVisible();
  await page.locator('#cal-main-toggle [data-mode="calendar"]').click();
  // Gmail: o gestor vê o estado e quem o pode mudar, sem botões que dão 403.
  await view('definicoes');
  await run(() => AppModules.core.switchSettingsTab('gcal'));
  await manager('Gmail', [/Ligado — casa@example\.invalid/, /Só o proprietário pode ligar ou desligar o Gmail\./, /Testar envio/]);
  await expect(page.locator('#gmail-connect-btn')).toBeHidden();
  await expect(page.locator('#gmail-disconnect-btn')).toBeHidden();
  await logout();
  await login('owner');
  await view('definicoes');
  await run(() => AppModules.core.switchSettingsTab('gcal'));
  await expect(page.locator('#gmail-disconnect-btn')).toBeVisible();
  await expect(page.getByText('Só o proprietário pode ligar ou desligar o Gmail.')).toBeHidden();
  await logout();
  await login('staff');
  for (const name of ['dashboard', 'reservas', 'hospedes', 'definicoes']) { await view(name); await verify(`de volta à equipa ${name}`); }
  assert.equal(await run(() => globalThis.__semRecarregar), true, 'a página recarregou ao trocar de pessoa');

  assert.deepEqual(problems, []);
  assert.deepEqual(refused, []);
  assert.deepEqual(errors, []);
  console.log('OK: a equipa vê todas as páginas, exportações e documentos sem valores, identificação, vazios nem 403 (atual e V2, computador e 390px); gestor e proprietário veem tudo, também ao trocar sem recarregar.');
}

main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  if (server) await new Promise(resolve => server.close(resolve));
  db.close();
  process.chdir(os.tmpdir());
  fs.rmSync(temp, { recursive: true, force: true });
});
