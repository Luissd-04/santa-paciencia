// «Hoje» da consola (/plataforma): uma só lista do que há para fazer, por ordem
// de prioridade, quatro números e o estado do sistema numa linha. Só lê dados
// que já existem e respeita os cargos: pedidos só para o Suporte, testes só
// para o Comercial, tarefas segundo platformTasks.
const { db } = require('../config/database');
const { localDay } = require('./dates');
const { can } = require('./platformAccess');
const platform = require('./platformService');
const health = require('./platformHealth');
const trials = require('./platformTrials');

const DAY_MS = 86400000;
const MAX_ITEMS = 40;
const TRIAL_BEFORE_DAYS = 7;   // avisa na última semana do teste
const TRIAL_AFTER_DAYS = 14;   // e até duas semanas depois, enquanto não for encerrado
const TASK_DAYS = 7;
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const orgHref = id => `/plataforma/clientes/${encodeURIComponent(id)}`;
const capital = text => text.charAt(0).toUpperCase() + text.slice(1);

// ── Tarefas automáticas ──
// scheduled_task_runs guarda o último resultado na base, por isso sobrevive a
// um reinício. Aqui separa-se «ainda não correu desde o arranque» de «falhou».
function jobs(now = Date.now(), bootAt = now - process.uptime() * 1000) {
  return require('./scheduledTasks').status().map(task => {
    const at = key => Date.parse(task[key] || '') || 0;
    const sinceBoot = at('last_started_at') >= bootAt - 1000;
    let state = 'ok';
    if (task.running) state = 'running';
    else if (at('last_error_at') > at('last_ok_at')) state = 'failing';
    else if (!at('last_started_at')) state = 'never';
    else if (!sinceBoot) state = 'waiting';
    else if (now - Math.max(at('last_ok_at'), at('last_skipped_at'), bootAt) > task.interval_ms * 3 + 300000) state = 'late';
    return { ...task, state, since_boot: sinceBoot };
  });
}

// Linha «Sistema»: só o que foi mesmo registado pelas tarefas automáticas.
const LINE_JOBS = [['email', 'emails da estadia'], ['maintenance', 'manutenção das reservas'], [/^ical/, 'calendários'], ['google_calendar', 'Google Calendar']];
function system() {
  const list = jobs();
  const problems = platform.listIncidents().instance;
  const failing = list.filter(j => j.state === 'failing').length;
  const waiting = list.filter(j => ['never', 'waiting'].includes(j.state)).length;
  const late = list.filter(j => j.state === 'late').length;
  const other = problems.filter(p => !p.key.startsWith('task_'));
  let state = 'ok';
  let label = 'Tudo a correr';
  if (failing) { state = 'bad'; label = plural(failing, 'tarefa automática com falha', 'tarefas automáticas com falha'); }
  else if (other.length) { state = 'bad'; label = other[0].title; }
  else if (late) { state = 'warn'; label = plural(late, 'tarefa automática atrasada', 'tarefas automáticas atrasadas'); }
  else if (waiting) { state = 'info'; label = 'À espera desde o arranque'; }
  const lines = [];
  for (const [key, text] of LINE_JOBS) {
    const job = list.find(j => (key instanceof RegExp ? key.test(j.name) : j.name === key));
    if (job) lines.push({ name: job.name, label: text, at: job.last_ok_at || null });
  }
  return { state, label, lines };
}

// ── Lista ──
function incidentItems() {
  const { incidents, instance } = platform.listIncidents();
  const items = instance.map(p => ({ rank: 10, id: `instance:${p.key}`, kind: 'instance', tone: 'bad', tag: 'Urgente', title: p.title, detail: p.detail || '', href: '/plataforma/operacoes', action: 'Ver sistema' }));
  for (const g of incidents) {
    const one = g.organizations.length === 1 ? g.organizations[0] : null;
    const names = g.organizations.slice(0, 3).map(o => o.name).join(', ') + (g.count > 3 ? ` e mais ${g.count - 3}` : '');
    items.push({ rank: 20, id: `incident:${g.key}`, kind: 'incident', tone: 'bad', tag: 'Urgente',
      title: one ? `${one.name}: ${g.title.charAt(0).toLowerCase()}${g.title.slice(1)}` : `${g.title} em ${g.count} clientes`,
      detail: one ? g.detail || g.provider : names, at: g.since,
      href: one ? orgHref(one.id) : '/plataforma/incidentes', action: one ? 'Abrir cliente' : 'Ver incidentes' });
  }
  return items;
}

function supportItems(now) {
  return health.unansweredTickets(now, 0).map(t => ({
    rank: 30, id: `ticket:${t.id}`, kind: 'support', tone: now - new Date(t.waiting_since) >= DAY_MS ? 'bad' : 'warn', tag: 'Suporte',
    title: `Pedido de ${t.organization_name} sem resposta`, detail: `«${t.subject}»`, at: t.waiting_since,
    href: `/plataforma/suporte/${encodeURIComponent(t.id)}`, action: 'Responder' }));
}

function trialItems(now) {
  const count = db.prepare('SELECT COUNT(*) AS n FROM reservations WHERE organization_id = ?');
  const items = [];
  for (const t of trials.list()) {
    if (!t.expires_at || !['active', 'expired'].includes(t.status)) continue;
    const left = Math.ceil((Date.parse(t.expires_at) - now) / DAY_MS);
    if (left > TRIAL_BEFORE_DAYS || left < -TRIAL_AFTER_DAYS) continue;
    const kind = t.mode === 'demo' ? 'Demonstração' : 'Teste';
    const made = t.mode === 'demo' ? null : count.get(t.organization_id).n;
    const when = t.status === 'expired' ? 'terminou' : left <= 1 ? 'acaba nas próximas 24 horas' : `acaba em ${left} dias`;
    items.push({ rank: left <= 3 ? 40 : 60, sort: left, id: `trial:${t.organization_id}`, kind: 'trial', tone: 'info', tag: 'Vendas',
      title: `${kind} de ${t.name} ${when}`,
      detail: made === null ? 'Dados fictícios de demonstração' : made ? `Já criou ${plural(made, 'reserva', 'reservas')}` : 'Ainda não criou reservas',
      at: t.status === 'expired' ? t.expires_at : null,
      href: orgHref(t.organization_id), action: 'Falar com cliente', task_id: t.followup_task_id });
  }
  return items;
}

function riskItems(orgs, list) {
  const byId = new Map(orgs.map(o => [o.id, o]));
  return list.filter(h => h.at_risk).map(h => {
    const org = byId.get(h.organization_id);
    const reasons = health.reasonsOf(org, h.factors);
    return { rank: 50, sort: h.score, id: `risk:${org.id}`, kind: 'risk', tone: 'warn', tag: 'Em risco', title: `${org.name} em risco`,
      detail: capital(reasons.slice(0, 2).join(' e ')), href: orgHref(org.id), action: 'Abrir cliente' };
  });
}

// As tarefas da própria pessoa primeiro; as da equipa (de outros ou sem
// responsável) a seguir. Só as que têm prazo nos próximos 7 dias ou já passado.
function taskItems(user, now, skip) {
  const today = localDay(now);
  const limit = localDay(now, TASK_DAYS);
  return require('./platformTasks').list(user, { withPeople: false }).tasks
    .filter(t => t.status !== 'done' && t.due_date && t.due_date <= limit && !skip.has(t.id))
    .map(t => {
      const own = t.assignee?.id === user.id;
      const due = t.due_date <= today;
      return { rank: own ? (due ? 45 : 70) : (due ? 80 : 90), sort: t.due_date, id: `task:${t.id}`, kind: 'task', own,
        tone: t.due_date < today ? 'bad' : 'neutral', tag: 'Tarefa', title: t.title,
        due_date: t.due_date, late: t.due_date < today, detail: [t.organization?.name, own ? 'tarefa sua' : t.assignee ? `tarefa de ${t.assignee.name}` : 'sem responsável'].filter(Boolean).join(' · '),
        href: `/plataforma/tarefas?task=${encodeURIComponent(t.id)}`, action: own ? 'Concluir' : 'Abrir tarefa', task_id: t.id };
    });
}

function kpis(orgs, list) {
  const access = new Map(trials.list().map(t => [t.organization_id, t.status]));
  const running = orgs.filter(o => o.status === 'trial' && (!access.has(o.id) || access.get(o.id) === 'active')).length;
  return {
    active_clients: orgs.filter(o => o.status === 'active').length,
    at_risk: list.filter(h => h.at_risk).length,
    trials_running: running,
    trials_pending: orgs.filter(o => o.status === 'trial' && access.get(o.id) === 'pending').length,
    open_requests: db.prepare("SELECT COUNT(*) AS n FROM support_tickets WHERE status != 'resolved'").get().n,
  };
}

function today(user, now = new Date()) {
  const orgs = platform.listOrganizations();
  const list = health.getHealth(now);
  const sales = can(user, 'sales') ? trialItems(now) : [];
  // A tarefa automática «Acompanhar teste» repetia a linha do próprio teste.
  const covered = new Set(sales.map(i => i.task_id).filter(Boolean));
  const items = [
    ...incidentItems(),
    ...(can(user, 'support') ? supportItems(now) : []),
    ...sales,
    ...riskItems(orgs, list),
    ...taskItems(user, now, covered),
  ].sort((a, b) => a.rank - b.rank || (a.sort === b.sort ? 0 : a.sort < b.sort ? -1 : 1));
  return {
    generated_at: now.toISOString(), total: items.length,
    items: items.slice(0, MAX_ITEMS).map(({ rank: _rank, sort: _sort, ...item }) => item),
    kpis: kpis(orgs, list), system: system(),
  };
}

module.exports = { today, jobs, system };
