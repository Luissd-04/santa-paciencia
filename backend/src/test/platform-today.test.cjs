// Hoje da consola, estado das tarefas automáticas e exportação CSV completa.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-platform-today-'));
const previous = process.cwd();
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', TRUST_PROXY: 'loopback',
  PLATFORM_ADMIN_EMAILS: 'dona@example.invalid,vendas@example.invalid,apoio@example.invalid' });
const app = require('../app');
const { db } = require('../config/database');
const auth = require('../services/authService');
const orgs = require('../services/orgService');
const access = require('../services/platformAccess');
const ws = require('../services/platformWorkspace');
const tasks = require('../services/platformTasks');
const today = require('../services/platformToday');
const { localDay } = require('../services/dates');

const PASSWORD = 'SyntheticHoje123!';
let server, base;
before(async () => {
  server = app.listen(0, '127.0.0.1');
  await new Promise((resolve, reject) => { server.on('listening', resolve); server.on('error', reject); });
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); db.close(); process.chdir(previous); fs.rmSync(temp, { recursive: true, force: true }); });

const ago = days => new Date(Date.now() - days * 86400000).toISOString();
function team(name, email, roles) {
  const user = auth.createUser({ name, email, password: PASSWORD });
  db.prepare('UPDATE users SET platform_admin = 1 WHERE id = ?').run(user.id);
  access.setPlatformRoles(user.id, roles);
  return { ...user, is_platform_admin: true, platform_roles: roles, platform_role: roles[0] };
}
const boss = team('Dona', 'dona@example.invalid', ['admin']);
const sales = team('Vendas', 'vendas@example.invalid', ['marketing']);
const help = team('Apoio', 'apoio@example.invalid', ['support']);

function org(name, status = 'active') {
  const created = orgs.createOrganization(name);
  db.prepare('UPDATE organizations SET status = ?, created_at = ? WHERE id = ?').run(status, ago(60), created.id);
  return created;
}
const alfa = org('Alfa');
const suspended = org('Suspensa', 'suspended');
const trying = org('Em teste', 'trial');
const pending = org('Por começar', 'trial');
const started = (id, startedAt, expiresAt) => db.prepare("INSERT INTO platform_trial_access (organization_id, mode, days, owner_email, started_at, expires_at) VALUES (?,'private',14,'t@example.invalid',?,?)").run(id, startedAt, expiresAt);
started(trying.id, ago(12), ago(-2));
started(pending.id, null, null);
db.prepare("INSERT INTO support_tickets (id, number, organization_id, type, subject, created_at, last_message_at) VALUES ('t1', 1, ?, 'problem', 'Sem emails', ?, ?)").run(alfa.id, ago(2), ago(2));
db.prepare("INSERT INTO support_messages (id, ticket_id, side, body, created_at) VALUES ('m1', 't1', 'customer', 'Olá', ?)").run(ago(2));

const kinds = data => data.items.map(i => i.kind);

test('Hoje: uma lista por prioridade, tarefas próprias primeiro e números sem cobrança', () => {
  const mine = tasks.create(boss, { title: 'Minha para hoje', due_date: localDay(new Date()), assignee_user_id: boss.id });
  tasks.create(boss, { title: 'De outra pessoa para hoje', due_date: localDay(new Date()), assignee_user_id: help.id });
  tasks.create(boss, { title: 'Sem prazo', assignee_user_id: boss.id });
  tasks.create(boss, { title: 'Longe', due_date: localDay(new Date(), 30), assignee_user_id: boss.id });
  const data = today.today(boss);
  assert.ok(kinds(data).includes('support') && kinds(data).includes('trial') && kinds(data).includes('risk'));
  assert.equal(data.total, data.items.length);
  assert.ok(data.items.every(i => i.action && i.href.startsWith('/plataforma')), 'cada linha tem uma ação');
  assert.ok(kinds(data).indexOf('support') < kinds(data).indexOf('risk'));
  const titles = data.items.filter(i => i.kind === 'task').map(i => i.title);
  assert.deepEqual(titles, ['Minha para hoje', 'De outra pessoa para hoje']);
  assert.equal(data.items.find(i => i.task_id === mine.id).action, 'Concluir');
  assert.match(data.items.find(i => i.kind === 'trial').title, /^Teste de Em teste acaba em 2 dias$/);
  assert.ok(!data.items.some(i => i.title.includes('Suspensa')), 'suspensa não conta como cliente em risco');
  assert.deepEqual(Object.keys(data.kpis).sort(), ['active_clients', 'at_risk', 'open_requests', 'trials_pending', 'trials_running']);
  assert.deepEqual([data.kpis.active_clients, data.kpis.trials_running, data.kpis.trials_pending, data.kpis.open_requests], [1, 1, 1, 1]);
  assert.equal(data.kpis.at_risk, data.items.filter(i => i.kind === 'risk').length);
  assert.ok(suspended.id && !JSON.stringify(data).match(/amount|€/));
});

test('Hoje respeita os cargos: pedidos só para o Suporte, testes só para o Comercial', () => {
  const forSales = kinds(today.today(sales)), forHelp = kinds(today.today(help));
  assert.ok(forSales.includes('trial') && !forSales.includes('support'));
  assert.ok(forHelp.includes('support') && !forHelp.includes('trial'));
});

test('a tarefa automática de um teste não repete a linha do teste', () => {
  require('../services/platformTrials').followups();
  const row = db.prepare('SELECT followup_task_id FROM platform_trial_access WHERE organization_id = ?').get(trying.id);
  assert.ok(row.followup_task_id);
  const data = today.today(boss);
  assert.equal(data.items.filter(i => i.task_id === row.followup_task_id).length, 1);
  assert.equal(data.items.find(i => i.task_id === row.followup_task_id).kind, 'trial');
});

test('tarefas automáticas: ainda sem correr, à espera desde o arranque, atrasada e com falha são estados diferentes', () => {
  const now = Date.now(), boot = now - 3600000 * 24;
  const at = ms => new Date(ms).toISOString();
  const save = (name, startedAt, okAt, errorAt = null) => db.prepare('INSERT OR REPLACE INTO scheduled_task_runs (name, last_started_at, last_ok_at, last_error_at, last_error) VALUES (?,?,?,?,?)')
    .run(name, startedAt, okAt, errorAt, errorAt && 'Sem rede');
  const [never, waiting, late, failing, ok] = require('../services/scheduledTasks').status().map(j => j.name);
  save(waiting, at(boot - 60000), at(boot - 59000));
  save(late, at(boot + 1000), at(boot + 2000));
  save(failing, at(now - 1000), at(boot + 2000), at(now - 500));
  save(ok, at(now - 1000), at(now - 500));
  const state = Object.fromEntries(today.jobs(now, boot).map(j => [j.name, j]));
  assert.deepEqual([never, waiting, late, failing, ok].map(n => state[n].state), ['never', 'waiting', 'late', 'failing', 'ok']);
  assert.equal(state[waiting].last_ok_at, at(boot - 59000), 'mostra a última execução guardada, de antes do arranque');
  assert.equal(state[waiting].since_boot, false);
  assert.equal(today.system().state, 'bad');
  db.prepare('DELETE FROM scheduled_task_runs').run();
  assert.notEqual(today.system().state, 'bad', 'não ter corrido não é uma falha');
  // As tarefas dos calendários e do SIBA também aparecem.
  assert.ok(state.ical_sync && state.siba);
});

async function session(user) {
  const id = auth.createPlatformSession(user.id).sessionId;
  await access.unlock(id, user.id, PASSWORD);
  return url => fetch(base + url, { headers: { Cookie: `${auth.SESSION_COOKIE}=${id}` } });
}

test('CSV: todos os registos do filtro, permissões, fórmulas, auditoria e aviso no limite', async () => {
  for (let i = 0; i < 65; i++) ws.save(boss, 'lead', null, { title: `Contacto ${i}`, status: i % 5 ? 'new' : 'contacted', data: { email: `c${i}@example.invalid` } });
  ws.save(boss, 'lead', null, { title: '=HYPERLINK("x")', status: 'new', data: { email: 'f@example.invalid' } });
  const admin = await session(boss);
  const response = await admin('/api/platform/workspace/records/lead/export.csv');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type'), /text\/csv/);
  assert.equal(response.headers.get('x-export-total'), '66');
  const lines = (await response.text()).replace(/^\ufeff/, '').split('\r\n');
  assert.equal(lines.length, 67);
  assert.ok(lines.some(l => l.includes("'=HYPERLINK")));
  const filtered = await admin('/api/platform/workspace/records/lead/export.csv?status=contacted&page=3');
  assert.equal(filtered.headers.get('x-export-rows'), '13', 'a página não limita a exportação');
  const audit = db.prepare("SELECT details_json, user_id FROM platform_audit_events WHERE action = 'workspace.export_csv' ORDER BY rowid DESC LIMIT 1").get();
  assert.equal(audit.user_id, boss.id);
  assert.deepEqual(JSON.parse(audit.details_json), { kind: 'lead', rows: 13, total: 13 });

  const capped = ws.exportCsv(boss, 'lead', {}, null, 10);
  assert.deepEqual([capped.rows, capped.total], [10, 66]);
  assert.match(capped.text.split('\r\n').at(-1), /limitada a 10 de 66/);

  assert.equal((await admin('/api/platform/workspace/records/inventado/export.csv')).status, 404);
  assert.equal((await fetch(`${base}/api/platform/workspace/records/lead/export.csv`)).status, 401);
  const asHelp = await session(help), asSales = await session(sales);
  // As mesmas regras da lista, para cada cargo.
  for (const get of [asHelp, asSales]) for (const kind of ['lead', 'campaign', 'issue', 'subscription', 'entry']) {
    const list = (await get(`/api/platform/workspace/records/${kind}`)).status;
    assert.equal((await get(`/api/platform/workspace/records/${kind}/export.csv`)).status, list, kind);
    assert.equal(list, ['subscription', 'entry'].includes(kind) ? 403 : 200, kind);
  }
});

test('GET /today exige a consola desbloqueada', async () => {
  assert.equal((await fetch(`${base}/api/platform/today`)).status, 401);
  const locked = auth.createPlatformSession(boss.id).sessionId;
  assert.equal((await fetch(`${base}/api/platform/today`, { headers: { Cookie: `${auth.SESSION_COOKIE}=${locked}` } })).status, 423);
  const data = await (await (await session(help))('/api/platform/today')).json();
  assert.ok(!(data.data || data).items.some(i => i.kind === 'trial'));
});

test('ficha: arranque com calendário iCal, motivos do risco e notas internas', async () => {
  db.prepare("INSERT INTO accommodations (id, organization_id, name, type, airbnb_ical_url) VALUES ('a1', ?, 'Casa', 'suite', 'https://example.invalid/a.ics')").run(alfa.id);
  const data = await (await (await session(boss))(`/api/platform/organizations/${alfa.id}`)).json();
  const found = data.data || data;
  assert.deepEqual(found.setup, { accommodation: true, reservation: false, gmail: false, calendars: true, payments: false });
  assert.equal(found.health.at_risk, true);
  assert.ok(found.health.reasons.some(r => r.includes('Gmail')));
});

test('a política de conteúdos não autoriza bibliotecas nem letras de fora', async () => {
  const csp = (await fetch(`${base}/dashboard`)).headers.get('content-security-policy');
  for (const host of ['unpkg.com', 'jsdelivr.net', 'cdnjs.cloudflare.com', 'googleapis.com', 'gstatic.com']) assert.ok(!csp.includes(host), host);
  for (const url of ['/js/vendor/lucide-1.17.0.min.js', '/js/vendor/leaflet-1.9.4.js', '/js/vendor/chart.js-4.4.0.umd.js', '/css/vendor/leaflet-1.9.4/leaflet.css']) {
    if (process.env.FRONTEND_PATH) assert.equal((await fetch(base + url)).status, 200, url);
    assert.ok(fs.existsSync(path.join(__dirname, '../../../frontend', url)), url);
  }
});
