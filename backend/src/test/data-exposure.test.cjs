// Segurança dos dados dentro de uma organização: o que o funcionário recebe,
// que emails um gestor pode ler e por onde sai a recuperação da palavra-passe.
// SQLite em memória, HTTP local e Gmail simulado.
const { test, before, after } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const root = path.resolve(__dirname, '..');
const previousCwd = process.cwd();
const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'sp-exposure-'));
process.chdir(temp);
Object.assign(process.env, { DB_PATH: ':memory:', NODE_ENV: 'test', EMAIL_ENABLED: 'false', PUBLIC_APP_URL: 'http://localhost:3001' });
const gmail = require(path.join(root, 'config/googleEmail'));
const app = require(path.join(root, 'app'));
const { db } = require(path.join(root, 'config/database'));
const auth = require(path.join(root, 'services/authService'));
const orgs = require(path.join(root, 'services/orgService'));

const MAILBOX = 'casa@example.invalid';
let server, base, org;
const sessions = {}, users = {};
async function req(method, url, role = 'owner', body) {
  const response = await fetch(base + url, { method, redirect: 'manual',
    headers: { 'Content-Type': 'application/json', Cookie: `${auth.SESSION_COOKIE}=${sessions[role]}` },
    ...(body ? { body: JSON.stringify(body) } : {}) });
  const text = await response.text();
  let json = null; try { json = JSON.parse(text); } catch { /* HTML */ }
  return { status: response.status, text, body: json };
}

before(async () => {
  org = orgs.createOrganization('Exposição');
  for (const role of ['owner', 'manager', 'staff']) {
    users[role] = auth.createUser({ name: role, email: `${role}-exp@example.invalid`, password: 'Synthetic123!' });
    orgs.createMembership({ organizationId: org.id, userId: users[role].id, role });
    sessions[role] = auth.createSession(users[role].id, org.id).sessionId;
  }
  db.prepare(`INSERT INTO accommodations(id, organization_id, name, type, price_per_night, max_guests, public_slug)
    VALUES ('a', ?, 'Casa', 'alojamento', 7777, 4, 'casa-exposicao')`).run(org.id);
  db.prepare(`INSERT INTO google_email_connections(organization_id, email, tokens) VALUES (?, ?, 'x')`).run(org.id, MAILBOX);
  server = app.listen(0, '127.0.0.1');
  await new Promise(resolve => server.once('listening', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(() => { server?.close(); db.close(); process.chdir(previousCwd); fs.rmSync(temp, { recursive: true, force: true }); });

test('o funcionário vê quem chega, mas não identificação nem dinheiro, em nenhuma rota', async () => {
  const today = require(path.join(root, 'services/reservationRules')).localDateIso();
  const out = new Date(Date.parse(`${today}T12:00:00Z`) + 2 * 86400000).toISOString().slice(0, 10);
  const created = await req('POST', '/api/reservations', 'owner', {
    accommodation_id: 'a', check_in: today, check_out: out, num_adults: 2, num_children: 0, total_amount: 7654.32,
    guest: { name: 'Helena Chegada', email: 'segredo-mail@example.invalid', phone: '+351910000001', nif: '299999998', document_type: 'passaporte',
      document_number: 'SEGREDO-DOC', birth_date: '1971-02-03', address: 'Rua Segredo 1' },
    guests_data: [{ name: 'Rui Acompanhante', document_number: 'SEGREDO-ACOMP', birth_date: '1972-04-05', nif: '288888887' }],
  });
  assert.equal(created.status, 201, created.text);
  const { id, guest_id: guestId } = created.body.data;
  const paid = await req('POST', `/api/reservations/${id}/payments`, 'owner', { amount: 1234.56, method: 'mbway', payment_date: today, idempotency_key: '11111111-1111-4111-8111-111111111111' });
  assert.ok(paid.status < 300, paid.text);
  assert.equal((await req('PUT', `/api/reservations/${id}`, 'owner', { total_amount: 8765.43, notes: 'Chega tarde' })).status, 200);

  const secrets = /SEGREDO|segredo-mail|299999998|288888887|197[12]-0[24]-0[35]|7654[.,]32|8765[.,]43|1234[.,]56|7530[.,]87|7777|total_amount|amount_paid|total_spent|mbway/;
  const routes = ['/api/guests', '/api/guests?group=1&sort=total_spent&direction=desc', `/api/guests/${guestId}`, '/api/reservations', '/api/reservations?sort=total_amount&payment_status=parcial',
    `/api/reservations/${id}`, `/api/reservations/${id}/history`, '/api/reservations/stats/dashboard', '/api/reservations/notifications',
    `/API/Reservations/${id}`, '/api/events', '/api/accommodations', '/api/team/members', '/api/calendar/status'];
  for (const url of routes) {
    const seen = await req('GET', url, 'staff');
    assert.doesNotMatch(seen.text, secrets, url);
  }
  // A regra apanha mesmo estes dados quando é a gestão a pedir.
  assert.match((await req('GET', `/api/reservations/${id}`, 'manager')).text, secrets);
  assert.match((await req('GET', '/api/guests', 'manager')).text, /SEGREDO-DOC/);

  const sheet = (await req('GET', `/api/reservations/${id}`, 'staff')).body.data;
  assert.equal(sheet.guest_name, 'Helena Chegada');
  assert.equal(sheet.guest_phone, '+351910000001');
  assert.equal(sheet.notes, 'Chega tarde');
  assert.equal(JSON.parse(sheet.guests_data)[0].name, 'Rui Acompanhante');
  const history = (await req('GET', `/api/reservations/${id}/history`, 'staff')).body.data;
  assert.equal(history.some(row => row.action === 'payment_added'), false);
  assert.equal(history.some(row => /"field":"notes"/.test(row.changes || '')), true);
  assert.equal((await req('GET', '/api/reservations?payment_status=reembolsado', 'staff')).body.data.length, 1, 'o filtro por pagamento não revela nada');
  assert.equal((await req('GET', `/api/accommodations/a`, 'staff')).status, 403);
});

const mail = (id, from, to, body = 'x', cc) => ({ id, threadId: id, internalDate: '1790000000000', payload: { mimeType: 'text/plain',
  headers: [['From', from], ['To', to], ...(cc ? [['Cc', cc]] : [])].map(([name, value]) => ({ name, value })), body: { data: Buffer.from(body).toString('base64') } } });
function fakeMailbox(messages) {
  const queries = [];
  gmail.getAuthenticatedEmailClient = () => ({ request: async ({ url, params }) => {
    if (/\/messages$/.test(url)) { queries.push(params.q); return { data: { messages: messages.map(({ id }) => ({ id })) } }; }
    if (/\/attachments\//.test(url)) return { data: { data: Buffer.from('anexo').toString('base64') } };
    return { data: messages.find(m => url.endsWith(`/${m.id}`)) };
  } });
  return queries;
}

test('um gestor só lê conversas com hóspedes, nunca os emails de conta', async () => {
  const guest = 'hospede@example.invalid', owner = users.owner.email;
  db.prepare("INSERT INTO guests(id, organization_id, name, email) VALUES ('g-mail', ?, 'Hóspede', ?), ('g-dono', ?, 'Dono', ?)").run(org.id, guest, org.id, owner);
  const queries = fakeMailbox([
    mail('m1', `Hóspede <${guest}>`, MAILBOX, 'olá'), mail('m2', MAILBOX, `"${guest}" <${owner}>`, 'RESET'),
    mail('m3', MAILBOX, guest, 'RESET', owner), mail('m4', 'banco@example.invalid', MAILBOX, 'PRIVADO'), mail('m5', MAILBOX, guest, 'resposta'),
  ]);
  const inbox = email => req('GET', `/auth/email/inbox?to_email=${encodeURIComponent(email)}`, 'manager');
  const ok = await inbox(guest);
  assert.deepEqual(ok.body.data.messages.map(m => m.id), ['m1', 'm5']);
  assert.deepEqual(queries, [`from:${guest} OR to:${guest}`]);

  // Pesquisa injetada, endereço da equipa (mesmo com ficha de hóspede), a própria caixa e desconhecidos.
  for (const bad of [`${guest} OR in:anywhere`, 'zz OR subject:recuperar', `{${guest}}`, 'a@b']) assert.equal((await inbox(bad)).status, 400, bad);
  for (const none of [owner, owner.toUpperCase(), MAILBOX, 'banco@example.invalid']) assert.deepEqual((await inbox(none)).body.data.messages, [], none);
  assert.equal(queries.length, 1, 'o Gmail nem chega a ser consultado');

  const attachment = id => req('GET', `/auth/email/attachment?message_id=${id}&attachment_id=a1`, 'manager');
  assert.equal((await attachment('m1')).text, 'anexo');
  for (const id of ['m2', 'm3', 'm4']) assert.equal((await attachment(id)).status, 404, id);
  assert.equal((await attachment('..%2Fprofile')).status, 400);
});

test('só o proprietário liga ou desliga o Gmail por onde saem os emails de conta', async () => {
  for (const role of ['manager', 'staff']) {
    assert.equal((await req('GET', '/auth/google-email', role)).status, 403);
    assert.equal((await req('GET', '/auth/google-email/callback?code=x&state=y', role)).status, 403);
    assert.equal((await req('DELETE', '/auth/google-email', role)).status, 403);
  }
  assert.equal((await req('GET', '/auth/google-email/status', 'manager')).status, 200);
});

test('a recuperação da palavra-passe não sai pela caixa de uma organização onde a pessoa manda menos', async () => {
  const emailService = require(path.join(root, 'services/emailService'));
  const { sendPasswordReset } = require(path.join(root, 'services/accountEmails'));
  const sent = [];
  const original = emailService.sendMail;
  emailService.sendMail = async organizationId => { sent.push(organizationId); return { id: 'x' }; };
  try {
    const own = orgs.createOrganization('Casa própria');
    const user = auth.createUser({ name: 'Rita', email: 'rita-exp@example.invalid', password: 'Synthetic123!' });
    orgs.createMembership({ organizationId: org.id, userId: user.id, role: 'staff' }); // com Gmail, mais antiga
    orgs.createMembership({ organizationId: own.id, userId: user.id, role: 'owner' });
    await assert.rejects(sendPasswordReset(user, { to: user.email, url: 'http://x' }), /Sem remetente/);
    db.prepare("INSERT INTO google_email_connections(organization_id, email, tokens) VALUES (?, 'rita-casa@example.invalid', 'x')").run(own.id);
    await sendPasswordReset(user, { to: user.email, url: 'http://x' });
    assert.deepEqual(sent, [own.id]);
  } finally { emailService.sendMail = original; }
});

test('organização suspensa: sem reservas novas, mas quem já reservou abre o portal', async () => {
  const token = 'ab'.repeat(32);
  db.prepare("UPDATE reservations SET public_token = ? WHERE organization_id = ?").run(token, org.id);
  const visit = url => fetch(base + url).then(r => r.status);
  assert.equal(await visit('/api/public/booking/casa-exposicao'), 200);
  db.prepare("UPDATE organizations SET status = 'suspended' WHERE id = ?").run(org.id);
  try {
    assert.equal(await visit('/api/public/booking/casa-exposicao'), 404);
    const post = await fetch(`${base}/api/public/booking/casa-exposicao/reservations`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(post.status, 404);
    assert.equal(await visit(`/api/public/reservation/${token}`), 200);
  } finally { db.prepare("UPDATE organizations SET status = 'active' WHERE id = ?").run(org.id); }
});

test('o evento no Google Calendar de um funcionário não leva email nem valores', () => {
  const { reservationEventBody } = require(path.join(root, 'services/calendarService'));
  const r = { id: 'R1', check_in: '2036-01-01', check_out: '2036-01-03', nights: 2, num_adults: 2, total_amount: 500, amount_paid: 100, channel: 'direto' };
  const g = { name: 'Helena', email: 'h@example.invalid', phone: '+351910000001' };
  assert.match(reservationEventBody(r, g, {}).description, /Email: h@example\.invalid[\s\S]*Total/);
  const limited = reservationEventBody(r, g, {}, { limited: true }).description;
  assert.doesNotMatch(limited, /@|€|Total/);
  assert.match(limited, /Telemóvel/);
});
