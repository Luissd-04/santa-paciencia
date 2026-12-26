// SIBA: fila, envio, permissões, cópia de segurança e apagamento. SQLite em
// memória, dados inventados e um serviço SIBA a fingir nesta máquina: o serviço
// oficial nunca é contactado.
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const previousCwd = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-siba-'));
process.chdir(temp);
fs.mkdirSync('data/uploads', { recursive: true });
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', SIBA_TIMEOUT_MS: '150', SIBA_SENDING_ENABLED: 'true' });
const originalFetch = global.fetch;
global.fetch = (url, options) => {
  if (!String(url).startsWith('http://127.0.0.1:')) throw new Error('External request blocked');
  return originalFetch(url, options);
};

const app = require(path.join(root, 'app'));
const { db } = require(path.join(root, 'config/database'));
const auth = require(path.join(root, 'services/authService'));
const orgs = require(path.join(root, 'services/orgService'));
const rules = require(path.join(root, 'services/sibaRules'));
const queue = require(path.join(root, 'services/sibaQueue'));
const client = require(path.join(root, 'services/sibaClient'));
const backup = require(path.join(root, 'services/backupData'));
const { addDays } = require(path.join(root, 'services/dates'));

const KEY = '987654321012';
const TODAY = rules.today();
let server, mock, base, org, other;
const sessions = {}, users = {};
// Serviço a fingir: `reply` decide a resposta; `received` guarda os pedidos.
const received = [];
let reply;
const soap = result => `<?xml version="1.0"?><soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><EntregaBoletinsAlojamentoResponse xmlns="http://sef.pt/"><EntregaBoletinsAlojamentoResult>${result}</EntregaBoletinsAlojamentoResult></EntregaBoletinsAlojamentoResponse></soap:Body></soap:Envelope>`;
const refusal = (code, text) => soap(`&lt;ErrosBA&gt;&lt;RetornoBA&gt;&lt;Codigo_Retorno&gt;${code}&lt;/Codigo_Retorno&gt;&lt;Descricao&gt;${text}&lt;/Descricao&gt;&lt;/RetornoBA&gt;&lt;/ErrosBA&gt;`);
const answer = (body, status = 200) => (req, res) => { res.writeHead(status, { 'Content-Type': 'text/xml' }); res.end(body); };
const accept = answer(soap('0'));

async function api(method, url, body, role = 'owner') {
  const response = await fetch(`${base}/api/siba${url}`, { method, headers: { 'Content-Type': 'application/json', Cookie: `${auth.SESSION_COOKIE}=${sessions[role]}` },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }) });
  return { status: response.status, body: await response.json() };
}
const listen = instance => new Promise(resolve => instance.listen(0, '127.0.0.1', resolve));

const FOREIGN = { first_name: 'Jürgen', last_name: 'Müller', name: 'Jürgen Müller', nationality: 'Alemanha', birth_date: '1980-05-17', document_type: 'passaporte',
  document_number: 'SYN000147', document_issuer_country: 'Alemanha', residence_country: 'Suíça', city: 'Zürich' };
const CHILD = { ...FOREIGN, first_name: 'Lena', name: 'Lena Müller', birth_date: addDays(TODAY, -700), document_number: 'SYN000258' };
const PORTUGUESE = { ...FOREIGN, first_name: 'Rui', last_name: 'Sintético', name: 'Rui Sintético', nationality: 'Portugal', document_number: 'SYN000369' };
const CONFIG = { nipc: '500000000', establishment: '00', access_key: KEY, environment: 'test', start_date: addDays(TODAY, -30),
  unit: { name: 'Casa Sintética', abbreviation: 'CASA', address: 'Rua Inventada 1', city: 'Lisboa', postal_code: '1000-001', phone: '+351 210 000 000', contact_name: 'Ana Sintética', contact_email: 'siba@example.invalid' } };

let sequence = 0;
function book(orgId, { guest = FOREIGN, companions = [], from = -1, nights = 3, status = 'check_in', count, accommodation = 'a' } = {}) {
  const id = `r${++sequence}`;
  const g = { id: `g${sequence}`, organization_id: orgId, email: `g${sequence}@example.invalid`, ...guest };
  const columns = Object.keys(g);
  db.prepare(`INSERT INTO guests(${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...Object.values(g));
  db.prepare(`INSERT INTO reservations(id, organization_id, guest_id, accommodation_id, check_in, check_out, nights, num_guests, total_amount, status, guests_data)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, 100, ?, ?)`).run(id, orgId, g.id, accommodation, addDays(TODAY, from), addDays(TODAY, from + nights), nights, count ?? 1 + companions.length, status, JSON.stringify(companions));
  return id;
}
const rowsOf = id => db.prepare('SELECT * FROM siba_bulletins WHERE reservation_id = ? ORDER BY slot, kind').all(id);
const list = async (query = '') => (await api('GET', `/bulletins${query}`)).body;
const configure = (extra = {}) => api('PUT', '/config', { ...CONFIG, ...extra });
const wsRequest = body => { const envelope = String(body); return { envelope, xml: Buffer.from(/<Boletins>(.*?)<\/Boletins>/.exec(envelope)[1], 'base64').toString('utf8') }; };

before(async () => {
  org = orgs.createOrganization('Casa Sintética'); other = orgs.createOrganization('Outra Casa');
  for (const [role, target, rank] of [['owner', org, 'owner'], ['manager', org, 'manager'], ['staff', org, 'staff'], ['stranger', other, 'owner']]) {
    users[role] = auth.createUser({ name: role, email: `${role}-siba@example.invalid`, password: 'Synthetic123!' });
    orgs.createMembership({ organizationId: target.id, userId: users[role].id, role: rank });
    sessions[role] = auth.createSession(users[role].id, target.id).sessionId;
  }
  for (const [id, target] of [['a', org], ['b', org], ['x', other]]) {
    db.prepare(`INSERT INTO accommodations(id, organization_id, name, type, price_per_night, max_guests) VALUES (?, ?, ?, 'alojamento', 100, 4)`).run(id, target.id, id.toUpperCase());
  }
  mock = http.createServer((req, res) => {
    const chunks = []; req.on('data', c => chunks.push(c));
    req.on('end', () => { received.push({ headers: req.headers, ...wsRequest(Buffer.concat(chunks)) }); reply(req, res); });
  });
  await listen(mock);
  process.env.SIBA_ENDPOINT_OVERRIDE = `http://127.0.0.1:${mock.address().port}/`;
  server = http.createServer(app); await listen(server);
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  for (const s of [server, mock]) { s.closeAllConnections(); await new Promise(resolve => s.close(resolve)); }
  db.close(); process.chdir(previousCwd); fs.rmSync(temp, { recursive: true, force: true });
  global.fetch = originalFetch; delete process.env.SIBA_ENDPOINT_OVERRIDE;
});
beforeEach(() => {
  received.length = 0; reply = accept;
  for (const table of ['siba_submissions', 'siba_bulletins', 'siba_configs', 'siba_counters', 'reservation_history', 'reservations', 'guests', 'audit_events']) db.prepare(`DELETE FROM ${table}`).run();
});

test('configuração: só o proprietário; a chave entra cifrada e nunca volta a sair', async () => {
  for (const role of ['staff', 'manager']) for (const [method, url, body] of [['GET', '/config'], ['PUT', '/config', CONFIG]]) assert.equal((await api(method, url, body, role)).status, 403);
  const saved = await configure();
  assert.equal(saved.status, 200, JSON.stringify(saved.body));
  assert.deepEqual([saved.body.data.ready, saved.body.data.has_access_key, saved.body.data.establishment, saved.body.data.environment, saved.body.data.auto_send], [true, true, '00', 'test', false]);
  const stored = db.prepare('SELECT access_key FROM siba_configs').get().access_key;
  assert.ok(stored && !stored.includes(KEY));
  const replies = [saved.body, (await api('GET', '/config')).body, (await api('GET', '/summary')).body, backup.exportData(org.id), db.prepare('SELECT * FROM audit_events').all()];
  for (const value of replies) { const text = JSON.stringify(value); assert.ok(!text.includes(KEY)); assert.ok(!text.includes(stored)); assert.ok(!text.includes('"access_key"')); }
  // Alterar outra coisa mantém a chave; mudar de estabelecimento apaga-a.
  assert.equal((await api('PUT', '/config', { unit: { city: 'Porto' } })).body.data.has_access_key, true);
  assert.equal((await api('PUT', '/config', { establishment: 1 })).body.data.has_access_key, false);
});

test('configuração: validações e automático só em produção', async () => {
  for (const bad of [{ nipc: '123' }, { establishment: 100 }, { access_key: 'abc' }, { unit: { postal_code: '1000' } }, { unit: { phone: '12' } }, { unit: { name: 'A'.repeat(41) } }, { environment: 'outro' },
    { auto_send: true }, { start_date: addDays(TODAY, -400) }]) assert.equal((await configure(bad)).status, 400, JSON.stringify(bad));
  assert.equal(db.prepare('SELECT COUNT(*) n FROM siba_configs').get().n, 0, 'nada fica gravado a meio');
  assert.equal((await api('PUT', '/config', { ...CONFIG, accommodation_id: 'x' })).status, 404, 'alojamento de outra organização');
  assert.equal((await configure({ environment: 'production', auto_send: true })).body.data.auto_send, true);
  assert.equal((await api('PUT', '/config', { environment: 'test' })).body.data.auto_send, false);
});

test('um boletim por estrangeiro, crianças incluídas; portugueses fora; lugares por preencher pedem dados', async () => {
  await configure();
  const id = book(org.id, { guest: PORTUGUESE, companions: [FOREIGN, CHILD], count: 4 });
  const { data, pagination } = await list();
  assert.equal(pagination.total, 3);
  assert.deepEqual(data.map(b => [b.person.name, b.kind, b.state]), [['Jürgen Müller', 'entry', 'pending'], ['Lena Müller', 'entry', 'pending'], [null, 'entry', 'missing_data']]);
  assert.ok(data[2].issues.some(i => i.field === 'nationality' && i.code === 'required'));
  assert.equal(data[0].deadline, rules.deadlineFor(addDays(TODAY, -1)));
  // Repetir não duplica, nem trocar a ordem dos acompanhantes.
  const before = rowsOf(id).map(r => [r.id, r.identity_hash]);
  db.prepare('UPDATE reservations SET guests_data = ? WHERE id = ?').run(JSON.stringify([CHILD, FOREIGN]), id);
  await list();
  assert.deepEqual(rowsOf(id).map(r => [r.id, r.identity_hash]), before);
  // A fila não copia dados pessoais.
  const stored = JSON.stringify(rowsOf(id));
  for (const secret of ['SYN000147', 'SYN000258', 'Müller', 'MULLER', '1980']) assert.ok(!stored.includes(secret), secret);
});

test('envio: XML no pedido SOAP, recibo guardado, numeração seguida e sem segundo envio', async () => {
  await configure({ next_file_number: 41 });
  const id = book(org.id, { companions: [CHILD] });
  const { data } = await list();
  const sent = await api('POST', `/bulletins/${data[0].id}/send`, {}, 'manager');
  assert.equal(sent.status, 200, JSON.stringify(sent.body));
  assert.deepEqual([sent.body.data.state, sent.body.data.channel, sent.body.data.environment], ['sent', 'webservice', 'test']);
  assert.equal(sent.body.data.history[0].file_number, 41); assert.equal(sent.body.data.history[0].user.name, 'manager');
  assert.equal(received[0].headers.soapaction, '"http://sef.pt/EntregaBoletinsAlojamento"');
  assert.ok(received[0].envelope.includes(`<ChaveAcesso>${KEY}</ChaveAcesso>`));
  assert.ok(received[0].xml.includes('<Apelido>MULLER</Apelido><Nome>JURGEN</Nome><Nacionalidade>D</Nacionalidade>') && !received[0].xml.includes('LENA'));
  assert.equal((await api('POST', `/bulletins/${data[0].id}/send`, {})).status, 409);
  const all = await api('POST', '/send-pending', {});
  assert.deepEqual([all.body.data.sent, all.body.data.remaining], [1, 0]);
  assert.ok(received[1].xml.includes('<Numero_Ficheiro>42</Numero_Ficheiro>') && received.length === 2);
  assert.equal((await api('POST', '/send-pending', {})).body.data.sent, 0);
  assert.equal(rowsOf(id).filter(r => r.state === 'sent').length, 2);
  // Nem a chave nem o hóspede vão para a auditoria ou histórico.
  const text = JSON.stringify([db.prepare('SELECT * FROM audit_events').all(), (await api('GET', '/history')).body]);
  for (const secret of [KEY, 'SYN000147', 'Müller', 'MULLER']) assert.ok(!text.includes(secret), secret);
});

test('dois pedidos ao mesmo tempo: só um chega ao serviço', async () => {
  await configure(); book(org.id);
  reply = (req, res) => setTimeout(() => accept(req, res), 40);
  const { data: [b] } = await list();
  const results = await Promise.all([1, 2, 3].map(() => api('POST', `/bulletins/${b.id}/send`, {})));
  assert.deepEqual(results.map(r => r.status).sort(), [200, 409, 409]);
  assert.equal(received.length, 1);
});

test('saída: boletim novo com Data_Saida, só depois da entrada', async () => {
  await configure();
  const id = book(org.id, { from: -3, nights: 2, status: 'check_out' });
  const { data } = await list();
  const exit = data.find(b => b.kind === 'exit');
  assert.equal(exit.blocked.reason, 'entry_first');
  assert.equal((await api('POST', `/bulletins/${exit.id}/send`, {})).body.details.reason, 'entry_first');
  assert.equal((await api('POST', '/send-pending', {})).body.data.sent, 2);
  assert.ok(!received[0].xml.includes('Data_Saida'));
  assert.ok(received[1].xml.includes(`<Data_Entrada>${addDays(TODAY, -3)}T00:00:00</Data_Entrada><Data_Saida>${addDays(TODAY, -1)}T00:00:00</Data_Saida>`));
  assert.equal(rowsOf(id).length, 2);
});

test('chegada futura: aparece para preparar mas não sai', async () => {
  await configure(); book(org.id, { from: 2, status: 'confirmada' }); book(org.id, { from: 20, status: 'confirmada' });
  const { data } = await list();
  assert.equal(data.length, 1); assert.equal(data[0].blocked.reason, 'too_early'); assert.equal(data[0].upcoming, true);
  assert.equal((await api('POST', '/send-pending', {})).body.data.sent, 0); assert.equal(received.length, 0);
});

test('tempo esgotado: fica a confirmar e só volta a sair com confirmação', async () => {
  await configure(); const id = book(org.id);
  reply = () => {};
  const { data: [b] } = await list();
  assert.equal((await api('POST', `/bulletins/${b.id}/send`, {})).body.data.state, 'uncertain');
  reply = accept;
  assert.equal((await api('POST', '/send-pending', {})).body.data.sent, 0, 'nunca às cegas');
  const again = await api('POST', `/bulletins/${b.id}/send`, {});
  assert.deepEqual([again.status, again.body.details.reason], [409, 'confirm_resend']);
  assert.equal(received.length, 1);
  assert.equal((await api('POST', `/bulletins/${b.id}/send`, { confirm_resend: true })).body.data.state, 'sent');
  assert.equal(rowsOf(id).length, 1); assert.equal(received.length, 2);
});

test('queda a meio do envio: a linha presa passa a «a confirmar»', async () => {
  await configure(); const id = book(org.id); await list();
  db.prepare("UPDATE siba_bulletins SET state = 'sending', last_attempt_at = '2020-01-01T00:00:00.000Z' WHERE reservation_id = ?").run(id);
  await queue.runScheduled();
  assert.equal(rowsOf(id)[0].state, 'uncertain'); assert.equal(received.length, 0);
});

test('recusa: explicação sem dados do hóspede; corrigir os dados volta a pôr por enviar', async () => {
  await configure(); const id = book(org.id);
  reply = answer(refusal('75', 'Documento SYN000147 de Muller invalido'));
  const { data: [b] } = await list();
  const r = (await api('POST', `/bulletins/${b.id}/send`, {})).body.data;
  assert.equal(r.state, 'rejected'); assert.equal(r.error.code, '75');
  assert.ok(!/SYN000147|muller/i.test(JSON.stringify(rowsOf(id)) + JSON.stringify(r.history)));
  await list(); assert.equal(rowsOf(id)[0].state, 'rejected', 'sem alterações continua recusado');
  db.prepare("UPDATE guests SET document_number = 'SYN000999' WHERE organization_id = ?").run(org.id);
  await list(); assert.equal(rowsOf(id)[0].state, 'pending');
  reply = accept; assert.equal((await api('POST', '/send-pending', {})).body.data.sent, 1);
});

test('envio em lote para à segunda recusa seguida com o mesmo código', async () => {
  await configure(); for (let i = 0; i < 4; i++) book(org.id);
  reply = answer(refusal('1', 'Dados de Entrada Inválidos'));
  const { data } = (await api('POST', '/send-pending', {})).body;
  assert.deepEqual([data.rejected, data.stopped, data.remaining, received.length], [2, 'rejected', 2, 2]);
});

test('falha temporária: nova tentativa mais tarde, com intervalo', async () => {
  await configure({ environment: 'production', auto_send: true }); const id = book(org.id);
  reply = answer('indisponível', 503);
  await queue.runScheduled();
  let [row] = rowsOf(id);
  assert.equal(row.state, 'failed'); assert.ok(row.next_attempt_at > new Date().toISOString());
  await queue.runScheduled(); assert.equal(received.length, 1, 'respeita o intervalo');
  db.prepare("UPDATE siba_bulletins SET next_attempt_at = '2020-01-01T00:00:00.000Z'").run(); reply = accept;
  await queue.runScheduled(); [row] = rowsOf(id);
  assert.equal(row.state, 'sent'); assert.equal(row.sent_by_user_id, null);
});

test('cliente: ligação recusada falha; 500, resposta enorme e redirecionamento não passam por aceites', async () => {
  const request = { url: process.env.SIBA_ENDPOINT_OVERRIDE, nipc: '500000000', establishment: 0, accessKey: KEY, xml: '<x/>' };
  const state = async r => { reply = r; return (await client.deliver(request)).state; };
  assert.equal(await state(answer('erro', 500)), 'uncertain');
  assert.equal(await state(answer(soap('0') + ' '.repeat(client.MAX_RESPONSE_BYTES))), 'uncertain');
  assert.equal(await state(answer(`<!DOCTYPE x>${soap('0')}`)), 'uncertain');
  assert.equal(await state((req, res) => { res.writeHead(302, { Location: 'http://127.0.0.1:1/' }); res.end(); }), 'failed');
  assert.equal(await state(req => req.socket.destroy()), 'uncertain');
  const closed = http.createServer(); await listen(closed); const { port } = closed.address(); await new Promise(r => closed.close(r));
  assert.equal((await client.deliver({ ...request, url: `http://127.0.0.1:${port}/` })).state, 'failed');
});

test('endereços: fixos; o desvio é só local e recusado em produção', () => {
  const saved = { ...process.env };
  try {
    process.env.NODE_ENV = 'production'; assert.throws(() => client.endpoint('test'), /não é permitido em produção/);
    process.env.NODE_ENV = 'test'; process.env.SIBA_ENDPOINT_OVERRIDE = 'https://example.invalid/'; assert.throws(() => client.endpoint('test'), /endereço local/);
    delete process.env.SIBA_ENDPOINT_OVERRIDE; assert.throws(() => client.endpoint('production'), /não contactam/);
    delete process.env.NODE_TEST_CONTEXT; process.env.NODE_ENV = 'development';
    assert.throws(() => client.endpoint('production'), /servidor em produção/);
    assert.equal(client.endpoint('test'), 'https://siba.ssi.gov.pt/bawsdev/boletinsalojamento.asmx');
    process.env.NODE_ENV = 'production'; assert.equal(client.endpoint('production'), 'https://siba.ssi.gov.pt/baws/boletinsalojamento.asmx');
  } finally { for (const key of ['NODE_ENV', 'NODE_TEST_CONTEXT', 'SIBA_ENDPOINT_OVERRIDE']) if (saved[key] === undefined) delete process.env[key]; else process.env[key] = saved[key]; }
});

test('automático: desligado não envia; ligado só quem fez check-in', async () => {
  await configure({ environment: 'production' }); const inside = book(org.id); const expected = book(org.id, { status: 'confirmada' });
  await queue.runScheduled(); assert.equal(received.length, 0);
  await api('PUT', '/config', { auto_send: true });
  await queue.runScheduled();
  assert.equal(rowsOf(inside)[0].state, 'sent'); assert.equal(rowsOf(expected)[0].state, 'pending');
  assert.equal(received.length, 1);
});

test('o que foi ao ambiente de testes volta a estar por enviar em produção', async () => {
  await configure(); const id = book(org.id); await api('POST', '/send-pending', {});
  assert.equal(rowsOf(id)[0].state, 'sent');
  await configure({ environment: 'production' });
  assert.deepEqual([rowsOf(id)[0].state, rowsOf(id)[0].sent_at], ['pending', null]);
});

test('cancelamento e alterações: o que não saiu desaparece, o que saiu fica assinalado', async () => {
  await configure(); const unsent = book(org.id); await list();
  assert.equal(rowsOf(unsent).length, 1);
  db.prepare("UPDATE reservations SET status = 'cancelada' WHERE id = ?").run(unsent); await list();
  assert.equal(rowsOf(unsent).length, 0);
  const id = book(org.id, { companions: [CHILD] }); await api('POST', '/send-pending', {});
  db.prepare("UPDATE guests SET birth_date = '1981-01-01' WHERE organization_id = ?").run(org.id);
  db.prepare("UPDATE reservations SET guests_data = '[]', num_guests = 1 WHERE id = ?").run(id);
  let { data } = await list('?attention=1');
  assert.deepEqual(data.map(b => b.review.reason).sort(), ['data_changed', 'person_removed']);
  const changed = data.find(b => b.review.reason === 'data_changed');
  assert.equal((await api('POST', `/bulletins/${changed.id}/send`, {})).status, 409, 'reenviar pede confirmação');
  assert.equal((await api('POST', `/bulletins/${changed.id}/acknowledge`)).body.data.review, null);
  db.prepare("UPDATE reservations SET status = 'cancelada' WHERE id = ?").run(id);
  ({ data } = await list());
  assert.deepEqual(data.map(b => b.review.reason), ['cancelled', 'cancelled']); assert.ok(data.every(b => b.state === 'sent' && !b.can_send));
});

test('marcar como comunicado no portal e desfazer', async () => {
  await configure(); const id = book(org.id); const { data: [b] } = await list();
  const marked = (await api('POST', `/bulletins/${b.id}/mark-communicated`, {}, 'manager')).body.data;
  assert.deepEqual([marked.state, marked.channel, marked.history[0].state], ['sent', 'manual', 'manual']);
  assert.equal((await api('POST', '/send-pending', {})).body.data.sent, 0);
  assert.equal((await api('POST', `/bulletins/${b.id}/reopen`)).body.data.state, 'pending');
  // Desfazer não transforma um envio incerto em «por enviar».
  reply = () => {}; await api('POST', `/bulletins/${b.id}/send`, {});
  await api('POST', `/bulletins/${b.id}/mark-communicated`);
  assert.equal((await api('POST', `/bulletins/${b.id}/reopen`)).body.data.state, 'uncertain');
  assert.equal(rowsOf(id).length, 1);
});

test('permissões e isolamento entre organizações', async () => {
  await configure(); book(org.id); const { data: [b] } = await list();
  for (const [method, url] of [['GET', '/summary'], ['GET', '/bulletins'], ['GET', '/history'], ['GET', `/bulletins/${b.id}`], ['POST', '/send-pending'], ['POST', `/bulletins/${b.id}/send`],
    ['POST', `/bulletins/${b.id}/mark-communicated`]]) assert.equal((await api(method, url, method === 'POST' ? {} : undefined, 'staff')).status, 403, url);
  for (const [method, url] of [['GET', `/bulletins/${b.id}`], ['POST', `/bulletins/${b.id}/validate`], ['POST', `/bulletins/${b.id}/send`], ['POST', `/bulletins/${b.id}/mark-communicated`],
    ['POST', `/bulletins/${b.id}/reopen`], ['POST', `/bulletins/${b.id}/acknowledge`], ['DELETE', `/config/${db.prepare('SELECT id FROM siba_configs').get().id}`]]) {
    assert.equal((await api(method, url, method === 'POST' ? {} : undefined, 'stranger')).status, 404, url);
  }
  assert.equal((await api('GET', '/bulletins', undefined, 'stranger')).body.pagination.total, 0);
  assert.equal((await api('GET', '/config', undefined, 'stranger')).body.data.configs.length, 0);
  assert.equal(received.length, 0);
});

test('vários estabelecimentos: cada alojamento usa o seu, com numeração própria', async () => {
  await configure(); await configure({ accommodation_id: 'b', establishment: '01', access_key: '111222333444' });
  book(org.id); book(org.id, { accommodation: 'b' }); await api('POST', '/send-pending', {});
  assert.deepEqual(received.map(r => [/<Estabelecimento>(\d+)/.exec(r.envelope)[1], /<ChaveAcesso>(\d+)/.exec(r.envelope)[1], /<Numero_Ficheiro>(\d+)/.exec(r.xml)[1]]).sort(),
    [['0', KEY, '1'], ['1', '111222333444', '1']]);
});

test('lista: filtros, paginação e validação com documento mascarado', async () => {
  await configure(); for (let i = 0; i < 3; i++) book(org.id); book(org.id, { guest: { name: 'Sem Dados' } });
  const page = await list('?limit=2&page=2'); assert.deepEqual([page.data.length, page.pagination.total, page.pagination.pages], [2, 4, 2]);
  assert.equal((await list('?state=missing_data')).pagination.total, 1);
  for (const bad of ['?state=x', '?kind=x', '?from=x', '?limit=1000', '?sort=x']) assert.equal((await api('GET', `/bulletins${bad}`)).status, 400, bad);
  const { data: [b] } = await list('?state=pending');
  const valid = (await api('POST', `/bulletins/${b.id}/validate`)).body.data;
  assert.equal(valid.preview.Documento_Identificacao, '••••••147'); assert.equal(valid.preview.Apelido, 'MULLER'); assert.equal(received.length, 0);
});

test('avisos: prazos e recusas para a gestão, sem nomes; o funcionário não os vê', async () => {
  await configure(); book(org.id, { from: -20, nights: 30 }); await list();
  const notices = async role => (await (await fetch(`${base}/api/reservations/notifications`, { headers: { Cookie: `${auth.SESSION_COOKIE}=${sessions[role]}` } })).json()).data.notifications.filter(n => n.type.startsWith('siba_'));
  const owner = await notices('owner');
  assert.deepEqual(owner.map(n => n.type), ['siba_overdue']); assert.ok(!JSON.stringify(owner).includes('Müller'));
  assert.deepEqual(await notices('staff'), []);
  const problems = require(path.join(root, 'services/opsAlerts')).problems({ siba: queue.attention(org.id) });
  assert.deepEqual(problems.map(p => p.code || p.key || p.id), ['siba_deadline']);
});

test('anonimização: apaga o que não saiu, guarda só o comprovativo e espera por envios incertos', async () => {
  await configure(); const id = book(org.id, { from: -10, nights: 2, status: 'check_out' });
  const guestId = db.prepare('SELECT guest_id FROM reservations WHERE id = ?').get(id).guest_id;
  const { data } = await list(); const entry = data.find(b => b.kind === 'entry');
  reply = () => {}; await api('POST', `/bulletins/${entry.id}/send`, {});
  const response = await fetch(`${base}/api/guests/${guestId}/anonymization`, { headers: { Cookie: `${auth.SESSION_COOKIE}=${sessions.owner}` } });
  assert.ok((await response.json()).data.blockers.some(b => b.includes('SIBA')));
  reply = accept; await api('POST', `/bulletins/${entry.id}/send`, { confirm_resend: true });
  const done = await fetch(`${base}/api/guests/${guestId}/anonymize`, { method: 'POST', headers: { 'Content-Type': 'application/json', Cookie: `${auth.SESSION_COOKIE}=${sessions.owner}` }, body: JSON.stringify({ expected_reservations: 1 }) });
  assert.equal(done.status, 200, await done.clone().text());
  await list();
  const rows = rowsOf(id);
  assert.deepEqual(rows.map(r => [r.kind, r.state, r.identity_hash, r.data_hash]), [['entry', 'sent', null, null]]);
  assert.ok(rows[0].sent_at); assert.equal((await list()).data[0].person.name, 'Hóspede anonimizado');
});

test('cópia de segurança: sem chave; o restauro não repõe por enviar o que já foi comunicado', async () => {
  await configure({ environment: 'production', auto_send: true }); const id = book(org.id); await list();
  const old = JSON.parse(JSON.stringify(backup.exportData(org.id)));
  assert.equal(old.siba.bulletins[0].state, 'pending'); assert.ok(!('access_key' in old.siba.configs[0]));
  await api('POST', '/send-pending', {});
  backup.restoreData(backup.prepareImport(old, org.id), org.id);
  assert.equal(rowsOf(id).length, 1); assert.equal(rowsOf(id)[0].state, 'sent');
  const { configs: [config] } = (await api('GET', '/config')).body.data;
  assert.deepEqual([config.has_access_key, config.auto_send, config.next_file_number], [true, false, 2]);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM siba_submissions').get().n, 1);
  // Noutra organização: ids novos, sem chave, e nada se perde na de origem.
  const fresh = JSON.parse(JSON.stringify(backup.exportData(org.id)));
  backup.restoreData(backup.prepareImport(fresh, other.id), other.id);
  assert.equal(rowsOf(id).length, 1);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM siba_bulletins WHERE organization_id = ?').get(other.id).n, 1);
  assert.equal(db.prepare('SELECT access_key FROM siba_configs WHERE organization_id = ?').get(other.id).access_key, null);
  for (const bad of [{ configs: [{ id: 'z', access_key: 'x' }] }, { extra: [] }, { bulletins: [{ id: 'z', reservation_id: 'nao-existe' }] }]) assert.throws(() => backup.prepareImport({ ...old, siba: bad }, org.id), /SIBA/);
});

test('envio desligado (de origem): nada sai nem gasta números; a lista, os prazos e as marcações funcionam', async () => {
  // Configuração completa e automática feita com o envio ligado: nem assim sai.
  await configure({ environment: 'production', auto_send: true, next_file_number: 7 });
  const id = book(org.id); await list();
  const [before] = rowsOf(id);
  try {
    for (const value of [undefined, '', '1', 'TRUE', 'false']) {
      if (value === undefined) delete process.env.SIBA_SENDING_ENABLED; else process.env.SIBA_SENDING_ENABLED = value;
      for (const environment of ['production', 'test']) {
        db.prepare('UPDATE siba_configs SET environment = ?').run(environment);
        for (const [url, body] of [[`/bulletins/${before.id}/send`, {}], [`/bulletins/${before.id}/send`, { confirm_resend: true }], ['/send-pending', {}]]) {
          const refused = await api('POST', url, body);
          assert.deepEqual([refused.status, refused.body.code], [409, 'SIBA_SENDING_OFF'], `${value} ${environment} ${url}`);
        }
        await queue.runScheduled();
        assert.throws(() => client.endpoint(environment), /desligado/);
      }
      await assert.rejects(client.deliver({ url: process.env.SIBA_ENDPOINT_OVERRIDE, nipc: '5', establishment: 0, accessKey: KEY, xml: '<x/>' }), /desligado/);
    }
    assert.equal(received.length, 0);
    const [row] = rowsOf(id);
    assert.deepEqual([row.state, row.attempts, db.prepare('SELECT COUNT(*) n FROM siba_submissions').get().n], ['pending', 0, 0]);
    db.prepare("UPDATE siba_configs SET environment = 'production'").run();
    const { data } = (await api('GET', '/config')).body;
    assert.deepEqual([data.sending_enabled, data.configs[0].next_file_number], [false, 7]);
    assert.equal((await api('PUT', '/config', { auto_send: true })).body.code, 'SIBA_SENDING_OFF');

    // Só com a data de início: a tarefa cria os boletins, há prazo e avisos.
    db.prepare('DELETE FROM siba_configs').run(); db.prepare('DELETE FROM siba_bulletins').run();
    assert.equal((await api('PUT', '/config', { start_date: addDays(TODAY, -30) })).status, 200);
    const stay = book(org.id, { from: -10, nights: 10, status: 'check_in' });
    await queue.runScheduled();
    assert.deepEqual(rowsOf(stay).map(r => [r.kind, r.state, r.event_date]), [['entry', 'pending', addDays(TODAY, -10)], ['exit', 'pending', TODAY]], 'a saída conta desde o dia da saída');
    const summary = (await api('GET', '/summary')).body.data;
    assert.deepEqual([summary.sending_enabled, summary.configured, summary.counts.to_send, summary.counts.open], [false, true, 3, 3]);
    const notices = queue.notifications(org.id);
    assert.ok(notices.some(n => n.type === 'siba_overdue')); assert.ok(!/envi/i.test(JSON.stringify(notices)));

    // O número completo do documento, para copiar para o portal, só na gestão.
    const entry = (await list(`?reservation_id=${stay}&kind=entry`)).data[0];
    assert.deepEqual([entry.can_send, entry.requires_confirmation, entry.blocked.reason], [false, false, 'sending_off']);
    const detail = (await api('GET', `/bulletins/${entry.id}`, undefined, 'manager')).body.data;
    assert.deepEqual([detail.portal.Documento_Identificacao, detail.portal.Apelido, detail.countries.D], ['SYN000147', 'MULLER', 'Alemanha']);
    assert.equal((await api('GET', `/bulletins/${entry.id}`, undefined, 'staff')).status, 403);
    const marked = (await api('POST', `/bulletins/${entry.id}/mark-communicated`)).body.data;
    assert.deepEqual([marked.state, marked.channel], ['sent', 'manual']);
    assert.equal((await api('GET', '/summary')).body.data.counts.sent_this_month, 1);
    assert.equal((await api('POST', `/bulletins/${entry.id}/reopen`)).body.data.state, 'pending');
    assert.ok(!JSON.stringify(db.prepare('SELECT * FROM audit_events').all()).includes('SYN000147'));
  } finally { process.env.SIBA_SENDING_ENABLED = 'true'; }
  const portal = async () => (await api('GET', `/bulletins/${rowsOf(id)[0].id}`)).body.data.portal;
  assert.equal((await portal()).Documento_Identificacao, 'SYN000147', 'sem a ligação completa continua a comunicar-se no portal');
  await configure();
  assert.equal(await portal(), null, 'com o envio ligado e a ligação completa o documento segue mascarado');
});

test('filtros da página: por tratar, prazo, próximas chegadas e alterados', async () => {
  await configure(); book(org.id); book(org.id, { from: -20, nights: 30 }); book(org.id, { from: 3, status: 'confirmada' });
  const total = async query => (await list(query)).pagination.total;
  assert.deepEqual([await total(''), await total('?open=1'), await total('?when=upcoming'), await total('?when=due&state=pending'), await total('?review=1')], [3, 2, 1, 2, 0]);
  assert.ok((await list('?urgent=1')).data.some(b => b.overdue));
  assert.equal((await api('GET', '/bulletins?when=x')).status, 400);
  await api('POST', '/send-pending', {});
  const { counts } = (await api('GET', '/summary')).body.data;
  assert.deepEqual([counts.open, counts.sent, counts.sent_this_month, counts.tested_this_month], [0, 2, 0, 2], 'os testes não contam como comunicados');
});

test('corrigir a ficha de um acompanhante corrige a cópia da reserva e o boletim', async () => {
  await configure();
  const guests = require(path.join(root, 'services/guestService'));
  const listed = guests.upsertAdditionalGuests([{ ...CHILD, document_number: 'ERRADO', residence_country: '' }], org.id);
  const id = book(org.id, { companions: listed });
  let child = (await list(`?reservation_id=${id}`)).data[1];
  assert.deepEqual([child.state, child.person.guest_id, child.person.position], ['missing_data', listed[0].id, 0]);
  const saved = await fetch(`${base}/api/guests/${listed[0].id}`, { method: 'PUT', headers: { 'Content-Type': 'application/json', Cookie: `${auth.SESSION_COOKIE}=${sessions.manager}` },
    body: JSON.stringify({ residence_country: 'Suíça', document_number: 'SYN000258', birth_city: null }) });
  assert.equal(saved.status, 200);
  [, child] = (await list(`?reservation_id=${id}`)).data;
  assert.equal(child.state, 'pending');
  const [copy] = JSON.parse(db.prepare('SELECT guests_data FROM reservations WHERE id = ?').get(id).guests_data);
  assert.deepEqual([copy.document_number, copy.residence_country, copy.last_name], ['SYN000258', 'Suíça', 'Müller']);
});

test('apagar a organização leva tudo; a migração repete-se sem efeito', async () => {
  const gone = orgs.createOrganization('Temporária');
  db.prepare(`INSERT INTO siba_configs(id, organization_id, start_date) VALUES ('t', ?, ?)`).run(gone.id, TODAY);
  db.prepare('DELETE FROM organizations WHERE id = ?').run(gone.id);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM siba_configs WHERE id = 't'").get().n, 0);
  require(path.join(root, 'config/migrations-siba'))(db);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM schema_migrations WHERE id = '20261226_siba'").get().n, 1);
});
