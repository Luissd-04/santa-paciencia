// Consola em cinco áreas: Hoje, ficha do cliente, endereços antigos, cargos,
// teclado, CSV e nenhum pedido externo. Base descartável e dados inventados.
const assert = require('node:assert/strict');
const fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { chromium, webkit, expect } = require('@playwright/test');
const previous = process.cwd(), temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-console-areas-'));
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', PLATFORM_ADMIN_EMAILS: 'ui@example.invalid,rui@example.invalid', FRONTEND_PATH: path.resolve(__dirname, '../../../frontend') });
const app = require('../app'), { db } = require('../config/database');
const auth = require('../services/authService'), orgs = require('../services/orgService'), access = require('../services/platformAccess');
const ws = require('../services/platformWorkspace'), tasks = require('../services/platformTasks'), support = require('../services/supportService');
const { localDay } = require('../services/dates');

const PASSWORD = 'SyntheticConsola123!';
const user = auth.createUser({ name: 'Rita Teste', email: 'ui@example.invalid', password: PASSWORD });
db.prepare('UPDATE users SET platform_admin = 1 WHERE id = ?').run(user.id);
const other = auth.createUser({ name: 'Rui Teste', email: 'rui@example.invalid', password: PASSWORD });
db.prepare("UPDATE users SET platform_admin = 1 WHERE id = ?").run(other.id);
access.setPlatformRoles(other.id, ['support']);
const ago = days => new Date(Date.now() - days * 86400000).toISOString();

// ── Dados ──
function client(name, { days = 90, gmail = true, active = true, bookings = 1 } = {}) {
  const org = orgs.createOrganization(name);
  const owner = auth.createUser({ name: `Dona de ${name}`, email: `${name.toLowerCase().replace(/[^a-z]+/g, '')}@example.invalid`, password: PASSWORD });
  orgs.createMembership({ organizationId: org.id, userId: owner.id, role: 'owner' });
  db.prepare('UPDATE organizations SET created_at = ? WHERE id = ?').run(ago(days), org.id);
  db.prepare("INSERT INTO accommodations (id, organization_id, name, type) VALUES (?,?,'Casa','suite')").run(`a-${org.id}`, org.id);
  db.prepare("INSERT INTO guests (id, organization_id, name, email) VALUES (?,?,'Hóspede','h@example.invalid')").run(`g-${org.id}`, org.id);
  for (let i = 0; i < bookings; i++) db.prepare(`INSERT INTO reservations (id, organization_id, guest_id, accommodation_id, check_in, check_out, nights, num_guests, total_amount, status, created_at)
    VALUES (?,?,?,?,'2026-12-01','2026-12-03',2,2,10,'confirmada',?)`).run(`r-${org.id}-${i}`, org.id, `g-${org.id}`, `a-${org.id}`, ago(i + 1));
  if (gmail) db.prepare("INSERT INTO google_email_connections (organization_id, email, tokens) VALUES (?, 'x@example.invalid', 'opaco')").run(org.id);
  for (let i = active ? 0 : 16; i < (active ? 9 : 25); i++) db.prepare('INSERT INTO daily_activity (organization_id, day, user_id) VALUES (?,?,?)').run(org.id, localDay(new Date(), -i), owner.id);
  return { ...org, owner };
}
const risky = client('Monte da Eira', { gmail: false, active: false, bookings: 0 });
const good = client('Casa do Sobreiro', { bookings: 4 });
const paying = client('Quinta da Ribeira', { bookings: 3 });
const trial = client('Quinta das Oliveiras', { days: 11, bookings: 4 });
db.prepare("UPDATE organizations SET status = 'trial' WHERE id = ?").run(trial.id);
db.prepare("INSERT INTO platform_trial_access (organization_id, mode, days, owner_email, started_at, expires_at) VALUES (?,'private',14,'t@example.invalid',?,?)")
  .run(trial.id, ago(11), ago(-3));
auth.createSession(risky.owner.id, risky.id);
for (const c of [good, paying, trial]) auth.createSession(c.owner.id, c.id);
db.prepare('UPDATE auth_sessions SET last_seen_at = ? WHERE organization_id = ?').run(ago(16.1), risky.id);
db.prepare('UPDATE organizations SET platform_notes = ? WHERE id = ?').run('Prefere contacto por telefone.', risky.id);
const JOBS = require('../services/scheduledTasks').status().map(t => t.name);
function ran(name, minutes, { ok = true } = {}) {
  const at = new Date(Date.now() - minutes * 60000).toISOString();
  db.prepare(`INSERT OR REPLACE INTO scheduled_task_runs (name, last_started_at, last_finished_at, last_ok_at, last_error_at, last_error) VALUES (?,?,?,?,?,?)`)
    .run(name, at, at, ok ? at : null, ok ? null : at, ok ? null : 'Serviço sem resposta');
}
let ticket;

let server, browser, shots = 0;
const LOOKS = [['classico', { look: 'classico', mode: 'auto' }], ['claro', { look: 'vidro', mode: 'claro' }], ['escuro', { look: 'vidro', mode: 'escuro' }]];
// Endereços da consola antes das cinco áreas: todos continuam a abrir a sua página.
const OLD_URLS = [['/plataforma', 'Hoje', 'hoje'], ['/plataforma/minhas-tarefas', 'As minhas tarefas', 'hoje'], ['/plataforma/tarefas', 'Tarefas da equipa', 'hoje'],
  ['/plataforma/comercial/contactos', 'Contactos', 'vendas'], ['/plataforma/comercial/propostas', 'Propostas', 'vendas'], ['/plataforma/comercial/acessos', 'Demonstrações e testes', 'vendas'],
  ['/plataforma/clientes', 'Estabelecimentos', 'clientes'], ['/plataforma/clientes/acompanhamento', 'Acompanhamento', 'clientes'], ['/plataforma/utilizacao', 'Utilização', 'sistema'],
  ['/plataforma/suporte', 'Pedidos', 'suporte'], ['/plataforma/suporte/respostas', 'Respostas guardadas', 'suporte'],
  ['/plataforma/marketing', 'Resumo de marketing', 'vendas'], ['/plataforma/marketing/campanhas', 'Campanhas', 'vendas'], ['/plataforma/marketing/conteudos', 'Conteúdos', 'vendas'],
  ['/plataforma/marketing/materiais', 'Materiais', 'vendas'], ['/plataforma/comunicados', 'Comunicados', 'vendas'],
  ['/plataforma/financas', 'Resumo financeiro', 'clientes'], ['/plataforma/financas/subscricoes', 'Subscrições', 'clientes'], ['/plataforma/financas/pagamentos', 'Pagamentos', 'clientes'],
  ['/plataforma/financas/despesas', 'Despesas', 'sistema'], ['/plataforma/produto/pedidos', 'Bugs e sugestões', 'suporte'], ['/plataforma/produto/versoes', 'Versões', 'sistema'],
  ['/plataforma/incidentes', 'Incidentes', 'sistema'], ['/plataforma/operacoes', 'Estado do sistema', 'sistema'], ['/plataforma/operacoes/manutencoes', 'Manutenções', 'sistema'],
  ['/plataforma/operacoes/exportacoes', 'Exportação interna', 'sistema'], ['/plataforma/administracao/equipa', 'Equipa', 'sistema'], ['/plataforma/pacotes', 'Pacotes', 'sistema'],
  ['/plataforma/administracao/configuracoes', 'Configurações', 'sistema'], ['/plataforma/registo', 'Registo de ações', 'sistema'], ['/plataforma/definicoes', 'Definições', null]];

async function main() {
  const boss = user;
  ticket = await support.create({ ...good.owner, organization_id: good.id, role: 'owner' }, { type: 'question', subject: 'O calendário do Booking não aparece', body: 'Podem ver?' });
  await support.create({ ...risky.owner, organization_id: risky.id, role: 'owner' }, { type: 'question', subject: 'Como mudo o preço do fim de semana?', body: 'Obrigada' });
  const lead = tasks.create(boss, { title: 'Ligar à Casa da Praia', due_date: localDay(new Date()), assignee_user_id: user.id });
  tasks.create(boss, { title: 'Rever textos da ajuda', due_date: localDay(new Date(), 5), assignee_user_id: other.id });
  const subscription = ws.save(boss, 'subscription', null, { title: 'Mensalidade combinada', status: 'active', organization_id: paying.id, data: { amount_cents: 2990 } });
  ws.save(boss, 'issue', null, { title: 'Problema de calendário', organization_id: risky.id, data: { type: 'bug' } });
  for (let i = 0; i < 70; i++) ws.save(boss, 'lead', null, { title: `Contacto ${String(i).padStart(2, '0')}`, status: i % 2 ? 'new' : 'contacted', data: { email: `c${i}@example.invalid` } });
  ws.save(boss, 'lead', null, { title: '=1+1', status: 'new', data: { email: 'f@example.invalid' } });

  server = app.listen(0, '127.0.0.1'); await new Promise(resolve => server.on('listening', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const session = auth.createPlatformSession(user.id).sessionId;
  await access.unlock(session, user.id, PASSWORD);
  browser = await (process.env.BROWSER_ENGINE === 'webkit' ? webkit : chromium).launch({ headless: true });
  const context = await browser.newContext({ acceptDownloads: true, viewport: { width: 1440, height: 900 } });
  await context.addCookies([{ name: auth.SESSION_COOKIE, value: session, url: base }]);
  const page = await context.newPage();
  const external = [], errors = [];
  await page.route('**/*', route => { const url = new URL(route.request().url()); if (['data:', 'blob:'].includes(url.protocol) || url.origin === base) return route.continue(); external.push(url.href); return route.abort(); });
  page.on('pageerror', e => errors.push(e.message));
  page.on('console', m => { if (/Content.Security.Policy/i.test(m.text())) errors.push(m.text()); });
  const content = page.locator('#pl-content');
  async function visit(route) {
    await page.goto(base + route);
    await expect(content).not.toContainText('A carregar…');
    await expect(page.getByRole('heading', { name: 'Não foi possível carregar', exact: true })).toHaveCount(0);
  }
  const fits = async label => { const wide = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 ? null : [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1).slice(0, 8).map(e => `${e.tagName}.${e.className} ${Math.round(e.getBoundingClientRect().right)}`)); assert.equal(wide, null, `transborda: ${label}: ${wide}`); };

  // ── Endereços antigos ──
  const areas = ['hoje', 'clientes', 'suporte', 'vendas', 'sistema'];
  for (const [url, title, area] of [...OLD_URLS, ['/plataforma/evolucao', 'Evolução', 'sistema']]) {
    await visit(url);
    await expect(page.locator('#pl-title')).toHaveText(title);
    await expect(page.getByRole('heading', { name: 'Página não encontrada', exact: true })).toHaveCount(0);
    assert.deepEqual(await page.locator('#pl-nav [data-area]').evaluateAll(els => els.map(e => e.dataset.area)), areas);
    assert.deepEqual(await page.locator('#pl-nav [aria-current]').evaluateAll(els => els.map(e => e.dataset.area)), area ? [area] : [], url);
    if (area) {
      await expect(page.locator('#pl-subnav a[aria-current=page]')).toHaveText(title);
      await expect(page.locator('#pl-subnav a[aria-current]')).toHaveCount(1);
    }
  }
  // Todas as páginas têm ligação dentro da sua área.
  const linked = new Set();
  for (const area of areas) {
    await visit('/plataforma'); await page.locator(`#pl-nav [data-area=${area}]`).click(); await expect(content).not.toContainText('A carregar…');
    for (const href of await page.locator('#pl-subnav a').evaluateAll(els => els.map(e => e.getAttribute('href')))) linked.add(href);
  }
  for (const [url, , area] of OLD_URLS) if (area) assert.ok(linked.has(url), `sem ligação: ${url}`);
  for (const url of [`/plataforma/financas/subscricoes/${subscription.id}`, `/plataforma/suporte/${ticket.id}`, `/plataforma/tarefas?task=${lead.id}`]) {
    await visit(url); await expect(page.getByRole('heading', { name: 'Página não encontrada', exact: true })).toHaveCount(0);
  }

  // ── Hoje ──
  await visit('/plataforma');
  const kinds = await page.locator('.pl-do').evaluateAll(els => els.map(e => e.dataset.kind));
  assert.deepEqual([...new Set(kinds)].sort(), ['risk', 'support', 'task', 'trial']);
  assert.ok(kinds.indexOf('support') < kinds.indexOf('risk'));
  await expect(content).not.toContainText('€');
  await expect(content).not.toContainText('a pagar');
  for (const row of await page.locator('.pl-do').all()) await expect(row.locator('.pl-do-cta')).toHaveCount(1);
  const rowsText = await page.locator('.pl-do b').allTextContents();
  assert.ok(rowsText.indexOf('Ligar à Casa da Praia') < rowsText.indexOf('Rever textos da ajuda'), 'as tarefas próprias vêm primeiro');
  await expect(page.locator('#pl-badge-hoje')).toHaveText(String(kinds.length));
  await expect(page.locator('.pl-hoje-sys')).toContainText('ainda sem execuções');

  // ── Estado do sistema: «ainda não correu» não é «falhou» ──
  await visit('/plataforma/operacoes');
  await expect(page.locator('[data-job]')).toHaveCount(JOBS.length);
  await expect(page.locator('[data-job=siba]')).toContainText('Ainda sem execuções');
  await expect(content).not.toContainText('Com falha');
  for (const name of JOBS) ran(name, 5);
  ran('email', 60 * 24, { ok: true }); ran('siba', 1, { ok: false });
  await visit('/plataforma/operacoes');
  await expect(page.locator('[data-job=email]')).toContainText('Por correr desde o arranque');
  await expect(page.locator('[data-job=email]')).toContainText('antes do último arranque');
  await expect(page.locator('[data-job=siba]')).toContainText('Com falha');
  await expect(page.locator('[data-job=siba]')).toContainText('Serviço sem resposta');
  if (process.env.CONSOLE_ARTIFACTS_DIR) await page.screenshot({ path: path.join(process.env.CONSOLE_ARTIFACTS_DIR, 'sistema-com-falha-1440.png'), fullPage: true });
  db.prepare('DELETE FROM scheduled_task_runs').run();
  for (const name of JOBS) ran(name, 0);
  await visit('/plataforma'); await expect(page.locator('.pl-hoje-sys')).toContainText('Tudo a correr');

  if (process.env.CONSOLE_ARTIFACTS_DIR) fs.mkdirSync(process.env.CONSOLE_ARTIFACTS_DIR, { recursive: true });
  const pages = [['hoje', '/plataforma'], ['cliente', `/plataforma/clientes/${risky.id}`], ['cliente-subscricao', `/plataforma/clientes/${paying.id}`], ['clientes', '/plataforma/clientes'],
    ['sistema', '/plataforma/operacoes'], ['evolucao', '/plataforma/evolucao'], ['contactos', '/plataforma/comercial/contactos'], ['suporte', '/plataforma/suporte'], ['tarefas', '/plataforma/tarefas']];
  const tiny = [];
  for (const width of [1440, 390]) {
    await page.setViewportSize({ width, height: 900 });
    for (const [name, url] of pages) {
      await visit(url);
      for (const [look, pref] of LOOKS) {
        await page.evaluate(p => AppAppearance.apply(p), pref);
        await fits(`${name} ${width} ${look}`);
        if (process.env.CONSOLE_ARTIFACTS_DIR) { await page.waitForTimeout(250); await page.screenshot({ path: path.join(process.env.CONSOLE_ARTIFACTS_DIR, `${name}-${width}-${look}.png`), fullPage: true }); shots++; }
      }
      // Alvos de toque no telemóvel.
      if (width === 390) {
        const small = await page.locator('#pl-content button:visible, #pl-content a.btn:visible, #pl-content summary:visible, .pl-top button:visible, .pl-sub-toggle:visible').evaluateAll(els => els
          .map(e => ({ text: e.textContent.trim().slice(0, 30) || `${e.getAttribute('aria-label')} ${e.className}`, h: e.getBoundingClientRect().height })).filter(e => e.h < 43.5));
        for (const e of small) tiny.push(`${name}: ${e.text} (${Math.round(e.h)})`);
      }
    }
  }

  assert.deepEqual([...new Set(tiny)], [], 'alvos de toque pequenos');

  // ── Telemóvel: páginas da área ──
  await visit('/plataforma/financas');
  const toggle = page.locator('.pl-sub-toggle');
  await expect(toggle).toHaveAttribute('aria-expanded', 'false');
  await expect(page.locator('#pl-sub-list')).toBeHidden();
  await toggle.click(); await expect(toggle).toHaveAttribute('aria-expanded', 'true');
  if (process.env.CONSOLE_ARTIFACTS_DIR) await page.screenshot({ path: path.join(process.env.CONSOLE_ARTIFACTS_DIR, 'paginas-da-area-390.png') });
  await page.keyboard.press('Escape'); await expect(toggle).toHaveAttribute('aria-expanded', 'false'); await expect(toggle).toBeFocused();
  await page.keyboard.press('Enter'); await page.locator('#pl-sub-list').getByRole('link', { name: 'Pagamentos', exact: true }).click();
  await expect(page.locator('#pl-title')).toHaveText('Pagamentos');
  await page.locator('#pl-menu').click(); await expect(page.locator('#pl-nav [data-area=hoje]')).toBeVisible();
  if (process.env.CONSOLE_ARTIFACTS_DIR) { await page.waitForTimeout(300); await page.screenshot({ path: path.join(process.env.CONSOLE_ARTIFACTS_DIR, 'menu-390.png') }); }
  await page.keyboard.press('Escape'); await expect(page.locator('#pl-menu')).toBeFocused();
  await page.setViewportSize({ width: 1440, height: 900 });

  // ── Teclado ──
  await visit('/plataforma');
  await page.locator('#pl-nav [data-area=clientes]').focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#pl-title')).toHaveText('Estabelecimentos');
  await page.locator('#pl-subnav').getByRole('link', { name: 'Acompanhamento', exact: true }).focus(); await page.keyboard.press('Enter');
  await expect(page.locator('#pl-title')).toHaveText('Acompanhamento');
  await expect(page.locator('#pl-nav [data-area=clientes]')).toHaveAttribute('aria-current', 'true');

  // ── Concluir a tarefa própria em Hoje ──
  await visit('/plataforma');
  await page.getByRole('button', { name: 'Concluir: Ligar à Casa da Praia', exact: true }).click();
  await expect(page.locator('.pl-do').filter({ hasText: 'Ligar à Casa da Praia' })).toHaveCount(0);
  assert.equal(db.prepare('SELECT status FROM platform_tasks WHERE id = ?').get(lead.id).status, 'done');

  // ── Ficha do cliente ──
  await visit(`/plataforma/clientes/${risky.id}`);
  await expect(content).toContainText('Em risco');
  await expect(content).toContainText('Gmail');
  await expect(content).toContainText('Sem cobrança nesta fase');
  await expect(content).toContainText('Como mudo o preço do fim de semana?');
  await expect(content).toContainText('Prefere contacto por telefone.');
  await expect(page.getByRole('button', { name: /Pedir acesso|Enviar mensagem|Ver faturas/ })).toHaveCount(0);
  await expect(page.getByRole('link', { name: /Pedir acesso|Enviar mensagem|Ver faturas/ })).toHaveCount(0);
  await visit(`/plataforma/clientes/${paying.id}`);
  await expect(content).toContainText('Mensalidade combinada');
  await expect(content).toContainText('29,90');
  await expect(content).not.toContainText('Sem cobrança nesta fase');
  for (const area of ['clients', 'support', 'sales', 'marketing', 'finance', 'product', 'operations', 'tasks', 'summary', 'inventada']) {
    await visit(`/plataforma/clientes/${risky.id}?area=${area}`);
    await expect(content).toContainText('Monte da Eira');
    const target = page.locator(`#pl-cli-${area}`);
    if (await target.count()) { await expect(target).toBeInViewport(); }
  }
  await expect(page.locator('#pl-cli-finance')).toHaveCount(1);

  // ── CSV: todos os resultados do filtro ──
  async function download(url) {
    await visit(url);
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar CSV', exact: true }).click()]);
    return fs.readFileSync(await file.path(), 'utf8').replace(/^\ufeff/, '').split('\r\n');
  }
  const all = await download('/plataforma/comercial/contactos');
  assert.equal(all.length, 72, 'cabeçalho e 71 contactos');
  assert.ok(all.some(l => /^"?'=1\+1/.test(l)), 'fórmula neutralizada');
  await expect(page.locator('#ws-csv-status')).toContainText('71');
  assert.equal((await download('/plataforma/comercial/contactos?status=contacted')).length, 36);

  // ── Páginas para hóspedes e aplicação: nada de fora ──
  for (const url of ['/', '/reservar', '/pre-checkin.html', '/public-reservation.html', '/public-success.html', '/reservation-status.html']) { await page.goto(base + url); await page.waitForTimeout(600); }
  const app2 = await browser.newContext(); const appPage = await app2.newPage();
  await appPage.route('**/*', route => { const url = new URL(route.request().url()); if (['data:', 'blob:'].includes(url.protocol) || url.origin === base) return route.continue(); external.push(url.href); return route.abort(); });
  await app2.addCookies([{ name: auth.SESSION_COOKIE, value: auth.createSession(good.owner.id, good.id).sessionId, url: base }]);
  for (const url of ['/dashboard', '/reservas', '/relatorios', '/alojamentos', '/despesas']) { await appPage.goto(base + url); await expect(appPage.locator('body')).toHaveClass(/auth-ready/); await appPage.waitForTimeout(600); }
  assert.ok(await appPage.evaluate(() => document.fonts.ready.then(() => document.fonts.check('16px Inter')) && !!window.lucide));
  await app2.close();
  // Exceções: os mapas e a proteção contra robots do Cloudflare (não pode ser incluída).
  assert.deepEqual(external.filter(u => !/^https:\/\/(([a-c]\.)?tile\.openstreetmap\.org|challenges\.cloudflare\.com\/turnstile)\//.test(u)), [], 'pedidos externos');

  // ── Cargos ──
  await page.goto('about:blank');
  const expected = {
    marketing: { areas, hidden: ['/plataforma/financas/subscricoes', '/plataforma/suporte', '/plataforma/suporte/respostas', '/plataforma/registo', '/plataforma/pacotes', '/plataforma/administracao/equipa'], sales: true },
    support: { areas: ['hoje', 'clientes', 'suporte', 'sistema'], hidden: ['/plataforma/financas/subscricoes', '/plataforma/comercial/contactos', '/plataforma/comunicados', '/plataforma/registo', '/plataforma/financas/despesas'], sales: false },
  };
  for (const [role, want] of Object.entries(expected)) {
    access.setPlatformRoles(user.id, [role]); await access.unlock(session, user.id, PASSWORD);
    await visit('/plataforma');
    assert.deepEqual(await page.locator('#pl-nav [data-area]').evaluateAll(els => els.map(e => e.dataset.area)), want.areas, role);
    const seen = new Set(await page.locator('.pl-do').evaluateAll(els => els.map(e => e.dataset.kind)));
    assert.equal(seen.has('trial'), want.sales, `${role}: testes`); assert.equal(seen.has('support'), !want.sales, `${role}: pedidos`);
    const links = [];
    for (const area of want.areas) { await page.locator(`#pl-nav [data-area=${area}]`).click(); await expect(content).not.toContainText('A carregar…'); links.push(...await page.locator('#pl-subnav a').evaluateAll(els => els.map(e => e.getAttribute('href')))); }
    for (const url of want.hidden) {
      assert.ok(!links.includes(url), `${role} vê ${url}`);
      await visit(url); await expect(content).toContainText('não faz parte dos seus cargos');
    }
    await visit(`/plataforma/clientes/${paying.id}`); await expect(content).not.toContainText('29,90');
    await visit(`/plataforma/clientes/${paying.id}?area=finance`); await expect(content).toContainText('Quinta da Ribeira');
  }
  assert.deepEqual(errors, []);
  console.log(`OK: ${OLD_URLS.length} endereços antigos, cinco áreas, Hoje, ficha, separadores antigos, teclado, telemóvel, CSV completo, cargos e nenhum pedido externo${shots ? `; ${shots} imagens` : ''}.`);
}
main().catch(error => { console.error(error); process.exitCode = 1; }).finally(async () => {
  await browser?.close(); if (server) { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
  db.close(); process.chdir(previous); fs.rmSync(temp, { recursive: true, force: true });
});
