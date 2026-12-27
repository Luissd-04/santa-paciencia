// SIBA na app, nos dois modos:
//  1. de origem, com o envio desligado: ativar a lista, filtros, dados para
//     copiar, completar dados, marcar e desfazer; nenhum controlo de envio;
//  2. com SIBA_SENDING_ENABLED: ligação (a chave nunca volta a aparecer),
//     testes à vista, envio, recusa, resposta em falta e envio em lote.
// Dados sintéticos, base em memória e um serviço SIBA a fingir nesta máquina:
// o serviço oficial nunca é contactado e a rede externa está cortada.
const assert = require('node:assert/strict');
const fs = require('node:fs'), http = require('node:http'), os = require('node:os'), path = require('node:path');
const { chromium, webkit, expect } = require('@playwright/test');
const previous = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-siba-ui-'));
process.chdir(temp);
delete process.env.SIBA_SENDING_ENABLED;
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', SIBA_TIMEOUT_MS: '400', FRONTEND_PATH: path.resolve(__dirname, '../../../frontend') });
const app = require('../app'), { db } = require('../config/database'), auth = require('../services/authService'), orgs = require('../services/orgService');
const appearance = require('../services/appearancePrefs'), queue = require('../services/sibaQueue'), rules = require('../services/sibaRules');
const { addDays } = require('../services/dates');
const shots = process.env.SIBA_SHOTS_DIR;
const KEY = '987654321012', DOC = 'SYN000147', TODAY = rules.today();

const soap = result => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><EntregaBoletinsAlojamentoResponse xmlns="http://sef.pt/"><EntregaBoletinsAlojamentoResult>${result}</EntregaBoletinsAlojamentoResult></EntregaBoletinsAlojamentoResponse></soap:Body></soap:Envelope>`;
const accept = res => { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(soap('0')); };
const refuse = res => { res.writeHead(200, { 'Content-Type': 'text/xml' }); res.end(soap('&lt;ErrosBA&gt;&lt;RetornoBA&gt;&lt;Codigo_Retorno&gt;75&lt;/Codigo_Retorno&gt;&lt;Descricao&gt;Data de nascimento invalida&lt;/Descricao&gt;&lt;/RetornoBA&gt;&lt;/ErrosBA&gt;')); };
const silence = () => {};
let reply = accept, received = 0, server, mock, browser;

const PERSON = { nationality: 'Alemanha', birth_date: '1980-05-17', document_type: 'passaporte', document_issuer_country: 'Alemanha', residence_country: 'Suíça', city: 'Zürich' };
function book(orgId, id, first, last, { from = 0, nights = 3, status = 'check_in', acc = 'a', companions = [], ...extra } = {}) {
  const guest = { id: `g-${id}`, organization_id: orgId, first_name: first, last_name: last, name: `${first} ${last}`, email: `${id}@example.invalid`, document_number: DOC, ...PERSON, ...extra };
  const columns = Object.keys(guest);
  db.prepare(`INSERT INTO guests(${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...Object.values(guest));
  db.prepare(`INSERT INTO reservations(id, organization_id, guest_id, accommodation_id, check_in, check_out, nights, num_guests, total_amount, status, guests_data) VALUES (?,?,?,?,?,?,?,?,100,?,?)`)
    .run(id, orgId, guest.id, acc, addDays(TODAY, from), addDays(TODAY, from + nights), nights, 1 + companions.length, status, JSON.stringify(companions));
}
const stateOf = (id, slot = 0) => db.prepare("SELECT state FROM siba_bulletins WHERE reservation_id = ? AND kind = 'entry' ORDER BY slot").all(id)[slot]?.state;

async function main() {
  mock = http.createServer((req, res) => { received++; req.resume(); req.on('end', () => reply(res)); });
  await new Promise(resolve => mock.listen(0, '127.0.0.1', resolve));
  process.env.SIBA_ENDPOINT_OVERRIDE = `http://127.0.0.1:${mock.address().port}/`;
  const org = orgs.createOrganization('Quinta Sintética');
  const users = {};
  for (const role of ['owner', 'manager', 'staff']) {
    users[role] = auth.createUser({ name: `Pessoa ${role}`, email: `${role}@example.invalid`, password: 'SyntheticSiba123!' });
    orgs.createMembership({ organizationId: org.id, userId: users[role].id, role });
  }
  for (const [id, name] of [['a', 'Quarto Azul'], ['b', 'Casa do Rio'], ['c', 'Quarto Verde']]) db.prepare(`INSERT INTO accommodations(id, organization_id, name, type, price_per_night, max_guests, city, address) VALUES (?,?,?,'alojamento',100,4,'Lisboa','Rua Inventada 1')`).run(id, org.id, name);
  book(org.id, 'hans', 'Hans', 'Müller', { from: -1, companions: [{ name: 'Lena Müller', first_name: 'Lena', last_name: 'Müller', nationality: 'Alemanha', birth_date: '2015-03-02', residence_country: 'Alemanha', document_type: 'passaporte', document_issuer_country: 'Alemanha' }] });
  book(org.id, 'claire', 'Claire', 'Dubois', { from: -8, nights: 12, nationality: 'França', acc: 'b' });
  book(org.id, 'john', 'John', 'Smith', { from: -2, acc: 'c', nationality: 'Reino Unido' });
  book(org.id, 'paul', 'Paul', 'Martin', { from: 3, status: 'confirmada', nationality: 'França' });
  book(org.id, 'rui', 'Rui', 'Sintético', { from: -20, nationality: 'Portugal' });

  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.on('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const engine = process.env.BROWSER_ENGINE === 'webkit' ? webkit : chromium;
  browser = await engine.launch({ headless: true, ...(engine === chromium ? { args: ['--no-proxy-server', '--host-resolver-rules=MAP * ~NOTFOUND , EXCLUDE 127.0.0.1'] } : {}) });
  const errors = [];
  let responses = '';
  async function open(role, width = 1280) {
    const context = await browser.newContext({ viewport: { width, height: 900 }, serviceWorkers: 'block', ...(engine === chromium ? { permissions: ['clipboard-read', 'clipboard-write'] } : {}) });
    await context.route('**/*', route => (new URL(route.request().url()).origin === base ? route.continue() : route.abort()));
    await context.addCookies([{ name: auth.SESSION_COOKIE, value: auth.createSession(users[role].id, org.id).sessionId, url: base }]);
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(String(error)));
    page.on('console', message => { if (message.type() === 'error' && !/Failed to load resource/.test(message.text())) errors.push(message.text()); });
    page.on('response', async response => { if (response.url().includes('/api/siba')) { assert.ok(response.status() < 500, response.url()); responses += await response.text().catch(() => ''); } });
    return page;
  }
  const shot = async (page, name, fullPage = false) => { if (shots) { await page.waitForTimeout(350); await page.screenshot({ path: path.join(shots, `${name}.png`), fullPage }); } };
  const fits = async (page, label) => assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), `mais largo do que o ecrã: ${label}`);
  const row = (page, name) => page.locator('.siba-row', { hasText: name });
  const dialog = page => page.locator('#siba-boletim');
  const confirm = async (page, label) => { const box = page.locator('#app-confirm, .app-dialog').last(); await box.getByRole('button', { name: label, exact: true }).click(); };
  const pick = (page, id, value) => page.locator(id).evaluate((el, v) => { el.value = v; el.dispatchEvent(new Event('change', { bubbles: true })); }, value);
  const NO_SENDING = /ambiente de testes|envio automático|chave|nipc|enviar de novo|tentar de novo|comunicar todos/i;

  // ── 1. Envio desligado ──
  appearance.save(users.owner.id, { look: 'vidro', mode: 'claro' });
  const page = await open('owner');
  await page.goto(`${base}/hospedes`);
  await page.locator('#view-hospedes').getByRole('button', { name: 'SIBA', exact: true }).click();
  await expect(page).toHaveURL(/\/siba$/);
  await expect(page.locator('#siba-start')).toContainText('Lista do SIBA');
  await expect(page.locator('#siba-start')).not.toContainText(NO_SENDING);
  await shot(page, '01-ativar');
  // Os gestores não configuram; o pessoal não entra.
  const manager = await open('manager');
  await manager.goto(`${base}/siba`);
  await expect(manager.locator('#siba-page')).toContainText('Peça ao proprietário');
  const staff = await open('staff');
  let staffCalls = 0;
  staff.on('request', request => { if (request.url().includes('/api/siba')) staffCalls++; });
  await staff.goto(`${base}/siba`);
  await staff.waitForLoadState('networkidle');
  await expect(staff.locator('.siba-row, .siba-kpi, #siba-start')).toHaveCount(0);
  await expect(staff.getByRole('button', { name: 'SIBA', exact: true })).toHaveCount(0);
  assert.equal(staffCalls, 0, 'o pessoal não pede boletins');
  await staff.context().close();

  await pick(page, '#siba-start-date', addDays(TODAY, -30));
  await page.getByRole('button', { name: 'Ativar a lista' }).click();
  await expect(page.locator('.siba-row')).toHaveCount(4);
  const siba = page.locator('#siba-page');
  await expect(siba).toContainText('Envie os boletins no portal do SIBA e marque aqui os que já comunicou.');
  await expect(siba.getByRole('link', { name: 'Abrir o portal do SIBA' })).toHaveAttribute('href', 'https://siba.ssi.gov.pt');
  await expect(siba).not.toContainText(NO_SENDING);
  await expect(siba).not.toContainText('Sintético');
  await expect(row(page, 'Claire Dubois')).toContainText('Prazo passou');
  await expect(row(page, 'Lena Müller')).toContainText('falta o número do documento');
  await expect(page.locator('.siba-kpi').first()).toContainText('3');
  await shot(page, '02-lista-claro', true);

  // Filtros por estado, alojamento e período; o aviso do sino traz o seu.
  await page.locator('.siba-chips button', { hasText: 'Dados em falta' }).click();
  await expect(page.locator('.siba-row')).toHaveCount(1);
  await expect(page).toHaveURL(/filtro=faltam/);
  await page.locator('.siba-chips button', { hasText: 'Próximas chegadas' }).click();
  await expect(row(page, 'Paul Martin')).toContainText('Ainda não chegou');
  await page.locator('.siba-chips button', { hasText: 'A tratar' }).click();
  await pick(page, '#siba-acc', 'b');
  await expect(page.locator('.siba-row')).toHaveCount(1);
  await pick(page, '#siba-acc', '');
  await expect(page.locator('.siba-row')).toHaveCount(4);
  await pick(page, '#siba-period', '7');
  await expect(page.locator('.siba-row')).toHaveCount(3);
  await page.goto(`${base}/notificacoes`);
  await expect(page.locator('#notifications-page-list')).toContainText(/SIBA/);
  await expect(page.locator('#notifications-page-list')).not.toContainText(/enviar ao SIBA/i);
  await page.locator('#notifications-page-list').getByRole('button', { name: 'Abrir o SIBA' }).click();
  await expect(page).toHaveURL(/\/siba\?filtro=prazo/);
  await expect(row(page, 'Claire Dubois')).toBeVisible();

  // Dados para o portal, com o número completo e botão de copiar.
  await page.goto(`${base}/siba`);
  await row(page, 'Hans Müller').locator('.siba-who').click();
  await expect(dialog(page)).toContainText(DOC);
  await expect(dialog(page)).toContainText('MULLER');
  await expect(dialog(page)).not.toContainText(NO_SENDING);
  await dialog(page).getByRole('button', { name: 'Copiar número do documento' }).click();
  if (engine === chromium) assert.equal(await page.evaluate(() => navigator.clipboard.readText()), DOC);
  await shot(page, '03-boletim-claro');
  await dialog(page).getByRole('button', { name: 'Fechar' }).first().click();

  // Completar um acompanhante: valida, guarda e mostra logo os dados.
  await row(page, 'Lena Müller').getByRole('button', { name: /^Completar/ }).click();
  const person = page.locator('#siba-pessoa');
  await expect(person.locator('#siba-p-document_number')).toHaveAttribute('aria-invalid', 'true');
  await expect(person.locator('#siba-p-first_name')).toHaveValue('Lena');
  await shot(page, '04-completar-claro');
  await person.locator('#siba-p-birth_date').fill('99-99-2015');
  await person.locator('#siba-p-document_number').fill('SYN000258');
  await person.getByRole('button', { name: 'Guardar' }).click();
  await expect(person.locator('#siba-person-error')).toContainText('Data de nascimento inválida');
  await person.locator('#siba-p-birth_date').fill('2015');
  await person.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog(page)).toContainText('01-01-2015');
  await expect(dialog(page)).toContainText('SYN000258');
  assert.equal(stateOf('hans', 1), 'pending');
  await dialog(page).getByRole('button', { name: 'Marcar como comunicado' }).click();
  await expect(row(page, 'Lena Müller')).toHaveCount(0);

  // Marcar e desfazer, na lista e na janela.
  await row(page, 'Hans Müller').getByRole('button', { name: /^Marcar como comunicado/ }).click();
  await expect(page.locator('#siba-notice')).toContainText('Hans Müller: marcado como comunicado');
  await expect(row(page, 'Hans Müller')).toHaveCount(0);
  assert.equal(stateOf('hans'), 'sent');
  await shot(page, '05-marcado-claro');
  await page.locator('#siba-notice').getByRole('button', { name: 'Desfazer' }).click();
  await expect(row(page, 'Hans Müller')).toBeVisible();
  assert.equal(stateOf('hans'), 'pending');
  await page.locator('.siba-chips button', { hasText: 'Comunicados' }).click();
  await row(page, 'Lena Müller').locator('.siba-who').click();
  await expect(dialog(page)).toContainText('Marcado como comunicado no portal');
  await dialog(page).getByRole('button', { name: 'Desfazer marcação' }).click();
  await expect(page.locator('.siba-row')).toHaveCount(0);

  // O gestor trata da lista, sem Definições.
  await manager.goto(`${base}/siba`);
  await expect(manager.locator('.siba-row')).toHaveCount(4);
  await expect(manager.locator('#siba-page').getByRole('button', { name: 'Definições' })).toHaveCount(0);
  await manager.context().close();

  // Definições: só a lista; escolher alojamentos e voltar a todos.
  await page.goto(`${base}/siba`);
  await page.locator('#siba-page').getByRole('button', { name: 'Definições' }).click();
  const config = page.locator('#siba-config');
  await expect(config.getByRole('button', { name: 'Guardar' })).toHaveCount(1);
  await expect(config).not.toContainText(NO_SENDING);
  await config.getByLabel('Só alguns').check();
  await config.getByLabel('Casa do Rio').check();
  await config.getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('#siba-list-result')).toHaveText('Guardado.');
  assert.deepEqual(db.prepare('SELECT accommodation_id a FROM siba_configs').all().map(c => c.a), ['b']);
  await shot(page, '06-definicoes-lista-claro');
  await config.getByLabel('Todos', { exact: true }).check();
  await config.getByRole('button', { name: 'Guardar' }).click();
  await expect(config.getByLabel('Todos', { exact: true })).toBeChecked();
  await expect.poll(() => db.prepare('SELECT accommodation_id a FROM siba_configs').all().map(c => c.a)).toEqual([null]);

  // Os outros aspetos e o telemóvel.
  const phone = await open('owner', 390);
  for (const [name, look, mode] of [['v1', null, null], ['escuro', 'vidro', 'escuro'], ['classico', 'classico', 'claro']]) {
    if (look) appearance.save(users.owner.id, { look, mode }); else db.prepare('UPDATE users SET appearance = NULL WHERE id = ?').run(users.owner.id);
    for (const [target, width] of [[page, 'computador'], [phone, 'telemovel']]) {
      await target.goto(`${base}/siba`);
      await expect(target.locator('.siba-row')).toHaveCount(4);
      await expect(target.locator('.siba-chips button').first()).toBeVisible();
      await fits(target, `lista ${name} ${width}`);
      await shot(target, `07-lista-${name}-${width}`, true);
      await row(target, 'Claire Dubois').locator('.siba-who').click();
      await expect(dialog(target)).toContainText('DUBOIS');
      await fits(target, `boletim ${name} ${width}`);
      await shot(target, `08-boletim-${name}-${width}`);
    }
  }
  assert.equal(received, 0, 'com o envio desligado nada sai');

  // ── 2. Envio ligado ──
  process.env.SIBA_SENDING_ENABLED = 'true';
  appearance.save(users.owner.id, { look: 'vidro', mode: 'claro' });
  await page.goto(`${base}/siba`);
  await expect(page.locator('#siba-page')).toContainText('complete a ligação nas Definições');
  await page.locator('#siba-page').getByRole('button', { name: 'Definições' }).click();
  await expect(config).toContainText('Ligação ao SIBA');
  await expect(config).toContainText('Web Services');
  await expect(config).toContainText('substituem os que o SIBA tem');
  await expect(config.locator('#siba-unit-name')).toHaveValue('Quinta Sintética');
  await config.locator('#siba-nipc').fill('500000000');
  await config.locator('#siba-key').fill('123');
  for (const [key, value] of Object.entries({ abbreviation: 'QUINTA', address: 'Rua Inventada 1', city: 'Lisboa', postal_code: '1000-001', phone: '210000000', contact_name: 'Ana Sintética', contact_email: 'siba@example.invalid' })) await config.locator(`#siba-unit-${key}`).fill(value);
  await config.locator('#siba-unit-postal_code').fill('errado');
  await config.locator('#siba-save').click();
  await expect(config.locator('[aria-invalid="true"]')).toHaveCount(1);
  await config.locator('#siba-unit-postal_code').fill('1000-001');
  await config.locator('#siba-key').fill(KEY);
  await config.locator('#siba-save').click();
  await expect(config.locator('#siba-config-result')).toHaveText('Ligação guardada.');
  await expect(config).toContainText('Chave guardada');
  await expect(config.locator('#siba-key')).toBeHidden();
  await expect(config.locator('[name="auto_send"]')).toBeDisabled();
  await page.reload();
  await expect(config).toContainText('Chave guardada');
  assert.ok(!(await page.content()).includes(KEY) && !responses.includes(KEY), 'a chave nunca volta ao browser');
  await shot(page, '10-ligacao-claro', true);

  // Lista em testes, com o documento mascarado e o envio de um boletim.
  await page.goto(`${base}/siba`);
  await expect(page.locator('.siba-test')).toContainText('Ambiente de testes: nada é comunicado às autoridades.');
  await expect(row(page, 'Hans Müller').locator('.siba-action')).toHaveText('Comunicar');
  await shot(page, '11-envio-lista-claro', true);
  await row(page, 'Hans Müller').locator('.siba-who').click();
  await expect(dialog(page)).toContainText('O que vai ser enviado');
  await expect(dialog(page)).not.toContainText(DOC);
  await expect(dialog(page)).toContainText('Já comuniquei no portal do SIBA');
  await expect(dialog(page).locator('.siba-copy')).toHaveCount(0);
  await dialog(page).getByRole('button', { name: 'Comunicar', exact: true }).click();
  await expect(dialog(page)).toContainText('Aceite pelo SIBA');
  await expect(dialog(page)).toContainText('Só foi enviado para o ambiente de testes');
  await dialog(page).getByRole('button', { name: 'Fechar' }).first().click();
  await expect(page.locator('#siba-notice')).toContainText('Não foi comunicado às autoridades');

  // Recusa: explicação, corrigir e voltar a comunicar.
  reply = refuse;
  await row(page, 'John Smith').getByRole('button', { name: /^Comunicar/ }).click();
  await expect(page.locator('#siba-notice')).toContainText('recusado pelo SIBA');
  await expect(row(page, 'John Smith')).toContainText('Recusado');
  await row(page, 'John Smith').getByRole('button', { name: /^Corrigir/ }).click();
  await expect(person).toContainText('O SIBA recusou');
  await person.locator('#siba-p-birth_date').fill('18-05-1980');
  await person.getByRole('button', { name: 'Guardar' }).click();
  await expect(person).toHaveCount(0);
  await expect(row(page, 'John Smith').locator('.siba-action')).toHaveText('Comunicar');

  // Sem resposta: fica por confirmar e só volta a seguir com confirmação.
  reply = silence;
  await row(page, 'John Smith').getByRole('button', { name: /^Comunicar/ }).click();
  await expect(row(page, 'John Smith')).toContainText('Por confirmar', { timeout: 10000 });
  await row(page, 'John Smith').getByRole('button', { name: /^Confirmar/ }).click();
  await expect(dialog(page)).toContainText('Não sabemos se este boletim chegou');
  await shot(page, '12-por-confirmar-claro');
  reply = accept;
  const until = received;
  await dialog(page).getByRole('button', { name: 'Não chegou: enviar de novo' }).click();
  await expect(page.getByText('Enviar de novo? Faça-o só depois')).toBeVisible();
  assert.equal(received, until, 'sem confirmar nada sai');
  await confirm(page, 'Enviar de novo');
  await expect(dialog(page)).toContainText('Aceite pelo SIBA');
  await dialog(page).getByRole('button', { name: 'Fechar' }).first().click();

  // Todos os prontos.
  await page.locator('#siba-send-all').click();
  await confirm(page, 'Comunicar');
  await expect(page.locator('#siba-notice')).toContainText('2 comunicados.');
  await expect(page.locator('#siba-list')).toContainText('Está tudo em dia');
  await page.locator('.siba-chips button', { hasText: 'Comunicados' }).click();
  await expect(row(page, 'Claire Dubois').locator('.siba-action')).toHaveText('Ver recibo');
  await shot(page, '13-envio-comunicados-claro', true);

  // A sério: pede confirmação e o que só foi a testes volta à lista.
  await page.locator('#siba-page').getByRole('button', { name: 'Definições' }).click();
  await config.locator('[name="environment"][value="production"]').check();
  await config.locator('[name="auto_send"]').check();
  await config.locator('#siba-save').click();
  await confirm(page, 'Comunicar a sério');
  await confirm(page, 'Ligar');
  await expect(config.locator('#siba-config-result')).toHaveText('Ligação guardada.');
  await page.goto(`${base}/siba`);
  await expect(page.locator('.siba-row')).toHaveCount(4);
  await expect(page.locator('.siba-test')).toHaveCount(0);
  await expect(page.locator('.siba-head')).toContainText('envio automático ligado');
  appearance.save(users.owner.id, { look: 'vidro', mode: 'escuro' });
  await phone.goto(`${base}/siba`);
  await expect(phone.locator('.siba-row')).toHaveCount(4);
  await fits(phone, 'lista com envio, telemóvel');
  await shot(phone, '14-envio-lista-escuro-telemovel', true);
  await phone.locator('#siba-page').getByRole('button', { name: 'Definições' }).click();
  await expect(phone.locator('#siba-save')).toBeVisible();
  await fits(phone, 'ligação, telemóvel');
  await shot(phone, '15-ligacao-escuro-telemovel', true);

  assert.ok(queue && !responses.includes(KEY));
  assert.deepEqual(errors, []);
  console.log('OK: SIBA com o envio desligado (lista, dados a copiar, completar, marcar, desfazer) e ligado (chave, testes, envio, recusa, por confirmar, lote), computador e telemóvel.');
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close();
  for (const instance of [server, mock]) if (instance) { instance.closeAllConnections(); await new Promise(resolve => instance.close(resolve)); }
  db.close(); process.chdir(previous); fs.rmSync(temp, { recursive: true, force: true });
});
