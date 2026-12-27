// Consola da plataforma: ficha de um cliente (/plataforma/clientes/<id>), numa
// só página: usa o produto, como está o plano, precisa de ajuda. Os endereços
// dos separadores antigos (?area=…) levam à secção correspondente.
(() => {
AppModules.define('consola', {
  cliente: { get: () => page },
});

const fmt = AppModules.consola.fmt;
const api = AppModules.consola.api;
const charts = AppModules.consola.charts;
const { esc, num } = fmt;

const STEPS = [['accommodation', 'Alojamento criado'], ['reservation', 'Primeira reserva'], ['gmail', 'Gmail ligado'], ['calendars', 'Calendários ligados'], ['payments', 'Pagamentos online']];

const kv = (label, value) => `<div class="pl-kv"><span>${esc(label)}</span><b>${value}</b></div>`;
const card = (title, body, { cls = '', id = '', side = '' } = {}) => `<section class="v2-card v2-dense ${cls}"${id ? ` id="${id}" tabindex="-1"` : ''}><div class="v2-card-h"><h3>${esc(title)}</h3>${side}</div>${body}</section>`;
const money = cents => (Number(cents || 0) / 100).toLocaleString('pt-PT', { style: 'currency', currency: 'EUR' });
const can = capability => AppModules.consola.pode(capability);
const pairs = (obj, labels) => Object.entries(labels).map(([key, label]) => ({ label, value: Number(obj?.[key]) || 0 }));

function statusCard(org) {
  if (!AppModules.consola.canManage) return card('Estado e notas internas', `${fmt.stateHtml(org)}<p>${esc(org.notes || 'Sem notas.')}</p><p class="pl-note">Alterações reservadas à Administração.</p>`);
  return card('Estado e notas internas', `<label class="pl-label" for="pl-estado">Estado</label>
    <select class="form-control" id="pl-estado">${Object.entries(fmt.STATUS).map(([key, s]) => `<option value="${key}"${org.status === key ? ' selected' : ''}>${esc(s.label)}</option>`).join('')}</select>
    <label class="pl-label" for="pl-notas">Notas internas</label>
    <textarea class="form-control" id="pl-notas" rows="4" maxlength="5000" placeholder="Só visível para a plataforma.">${esc(org.notes || '')}</textarea>
    <div class="pl-save"><button type="button" class="btn btn-primary" id="pl-guardar" ${AppActions.attrs('click', 'pl-org-guardar', [String(org.id)])}>Guardar</button>
      <span class="pl-msg" id="pl-msg" role="status"></span></div>
    <p class="pl-note">«Suspensa» bloqueia o acesso do cliente à organização.</p>`);
}

const limitOf = value => (value == null ? 'sem limite' : num(value));

// Uso atual contra os limites do pacote (alojamentos e membros vêm na ficha).
function useRow(text, used, max) {
  const count = Number(used) || 0;
  if (max == null) return kv(text, `${num(count)} · sem limite`);
  const pct = max === 0 ? 100 : Math.min(100, Math.round((count / max) * 100));
  const tone = pct >= 100 ? ' pl-high' : pct >= 80 ? ' pl-medium' : '';
  return `<div class="pl-cli-use"><div class="pl-kv"><span>${esc(text)}</span><b>${num(count)} de ${limitOf(max)}</b></div>
    <progress class="pl-meter${tone}" max="100" value="${pct}" aria-label="${esc(text)}: ${num(count)} de ${limitOf(max)}"></progress></div>`;
}

function planUseHtml(org, plans) {
  const plan = plans.find(p => org.plan && p.id === org.plan.id);
  if (!org.plan) return `<p class="pl-note" id="pl-pacote-uso">Sem pacote: sem limites.</p>`;
  if (!plan) return `<p class="pl-note" id="pl-pacote-uso">Pacote atual: ${esc(fmt.planName(org.plan))}.</p>`;
  return `<div class="pl-cli-plan" id="pl-pacote-uso">${useRow('Alojamentos', org.accommodations, plan.max_accommodations)}${useRow('Pessoas na equipa', org.members, plan.max_members)}</div>`;
}

// A plataforma ainda não cobra: só aparece um valor quando a Administração
// registou à mão uma subscrição (Clientes → Subscrições).
function billingHtml(hub) {
  if (!can('admin')) return '';
  const list = hub.records.filter(r => r.kind === 'subscription' && r.status !== 'cancelled');
  const sub = list.find(r => r.status === 'active') || list[0];
  if (!sub) return '<p class="pl-cli-cobranca">Sem cobrança nesta fase.</p>';
  const states = { draft: 'Por iniciar', active: 'Ativa', paused: 'Pausada' };
  const period = sub.data.billing === 'yearly' ? 'por ano' : 'por mês';
  return `<div class="pl-cli-sub"><div><b>${esc(money(sub.data.amount_cents))} ${period}</b>
    <p class="pl-muted">Subscrição registada à mão${sub.data.next_date ? ` · próximo vencimento a ${esc(fmt.dateLong(sub.data.next_date))}` : ''}</p></div>
    ${fmt.chip(sub.status === 'active' ? 'ok' : 'neutral', states[sub.status] || sub.status)}
    ${fmt.link(AppModules.consola.areas.recordHref('subscription', sub.id), 'Abrir subscrição', 'v2-link')}</div>`;
}

function planCard(org, plans, hub) {
  const use = planUseHtml(org, plans);
  if (!AppModules.consola.canManage) return card('Plano', `<p class="pl-cli-plano">${fmt.planHtml(org)}</p>${use}`, { id: 'pl-cli-plano' });
  const current = org.plan?.id || '';
  return card('Plano', `${billingHtml(hub)}
    <label class="pl-label" for="pl-pacote">Pacote</label>
    <select class="form-control" id="pl-pacote"><option value="">Sem pacote (sem limites)</option>${plans.map(p => `<option value="${esc(p.id)}"${p.id === current ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>
    <div class="pl-save"><button type="button" class="btn btn-ghost" id="pl-pacote-guardar" ${AppActions.attrs('click', 'pl-org-pacote', [String(org.id)])}>Guardar pacote</button>
      <span class="pl-msg" id="pl-pacote-msg" role="status"></span></div>
    ${use}`, { id: 'pl-cli-plano' });
}

function stepsCard(org) {
  const done = org.setup || {};
  const n = STEPS.filter(([key]) => done[key]).length;
  return card('Arranque', `<ul class="pl-steps">${STEPS.map(([key, label]) => `<li class="pl-step${done[key] ? ' is-done' : ''}">${fmt.icon(done[key] ? 'check-circle' : 'circle', 18)}<span>${esc(label)}</span><span class="pl-vh">${done[key] ? ' (feito)' : ' (por fazer)'}</span></li>`).join('')}</ul>`,
    { side: `<span class="pl-muted">${n} de ${STEPS.length}</span>` });
}

// Pedidos de suporte e notas da equipa, por data. As notas são os comentários
// deixados nos registos deste cliente (contacto, acompanhamento, bugs…).
function talksCard(org, hub) {
  const at = value => fmt.parseDate(value)?.getTime() || 0;
  const tickets = hub.tickets.slice(0, 5).map(t => {
    const text = `<b>${esc(t.subject)}</b><span>Suporte · ${esc(fmt.relativo(t.last_message_at || t.created_at, 'sem data'))}</span>`;
    const status = fmt.TICKET_STATUS[t.status];
    return { at: at(t.last_message_at || t.created_at), html: `<div class="v2-row"><span class="v2-row-text">${can('support') ? fmt.link(`/plataforma/suporte/${encodeURIComponent(t.id)}`, text, 'pl-cli-talk') : text}</span>${fmt.chip(status?.tone || 'neutral', status?.label || t.status)}</div>` };
  });
  const notes = (hub.notes || []).map(n => {
    const text = `<b>${esc(n.body.length > 160 ? `${n.body.slice(0, 159)}…` : n.body)}</b><span>Nota de ${esc(n.author || 'equipa')} · ${esc(fmt.relativo(n.created_at, 'sem data'))} · ${esc(n.title)}</span>`;
    const route = AppModules.consola.areas.listRoute(n.kind);
    return { at: at(n.created_at), html: `<div class="v2-row"><span class="v2-row-text">${route && can(route.cap) ? fmt.link(AppModules.consola.areas.recordHref(n.kind, n.record_id), text, 'pl-cli-talk') : text}</span></div>` };
  });
  const rows = [...tickets, ...notes].sort((a, b) => b.at - a.at);
  return card('Conversas e notas', `${rows.map(r => r.html).join('') || fmt.empty('Ainda sem pedidos de suporte nem notas da equipa.', 'message-square')}
    ${can('support') && hub.tickets.length ? `<p class="pl-note">${fmt.link(`/plataforma/suporte?organization_id=${encodeURIComponent(org.id)}`, hub.tickets.length === 1 ? 'Ver o pedido na caixa de entrada' : `Ver os ${num(hub.tickets.length)} pedidos deste cliente`, 'v2-link')}</p>` : ''}`,
  { id: 'pl-cli-conversas' });
}

function integrationsCard(org) {
  const problems = Array.isArray(org.problems) ? org.problems : [];
  const rows = fmt.INTEGRATIONS.map(([key, label]) => {
    const [tone, text] = fmt.INTEGRATION_STATE[org.integrations?.[key]] || fmt.INTEGRATION_STATE.off;
    return kv(label, `<i class="v2-dot pl-${tone}"></i>${esc(text.charAt(0).toUpperCase() + text.slice(1))}`);
  }).join('');
  const list = problems.length
    ? problems.map(p => `<div class="v2-row"><span class="v2-row-text"><b>${esc(p.title)}</b>${p.detail ? `<span>${esc(p.detail)}</span>` : ''}</span></div>`).join('')
    : fmt.empty('Sem problemas abertos.', 'check-circle');
  return card('Integrações e problemas', `${rows}<h4 class="pl-h4">Problemas abertos</h4>${list}`);
}

function teamCard(org) {
  const team = org.team;
  if (!team) return card('Equipa', `${kv('Membros', num(org.members))}${fmt.empty('Sem mais dados da equipa.')}`);
  const roles = pairs(team.roles, { owner: 'Proprietários', manager: 'Gestores', staff: 'Equipa' });
  return card('Equipa', `${kv('Membros', num(team.members ?? org.members))}${kv('Ativos nos últimos 7 dias', num(team.active_7d))}
    <div class="pl-chips">${roles.map(r => fmt.chip(r.value ? 'info' : 'neutral', `${r.label}: ${num(r.value)}`)).join('')}</div>`);
}

function usageCards(org) {
  const usage = org.usage;
  if (!usage) return card('Utilização', fmt.empty('Ainda sem dados de utilização.', 'bar-chart-2'));
  const browsers = charts.topN(usage.browsers, 'sessions', 5);
  const devices = pairs(usage.devices, fmt.DEVICES).filter(d => d.value > 0);
  const display = pairs(usage.display, fmt.DISPLAY).filter(d => d.value > 0);
  const views = (Array.isArray(usage.views) ? usage.views : []).filter(v => Number(v.count) > 0).slice(0, 8);
  return `<div class="pl-pair">
      ${charts.card({ title: 'Browsers', sub: 'sessões, 30 dias', kind: 'donut', height: 210, labels: browsers.map(b => b.name), datasets: [{ label: 'Sessões', data: browsers.map(b => b.value) }], emptyText: 'Ainda sem sessões.' })}
      ${charts.card({ title: 'Dispositivos', sub: 'sessões, 30 dias', kind: 'donut', height: 210, labels: devices.map(d => d.label), datasets: [{ label: 'Sessões', data: devices.map(d => d.value) }], emptyText: 'Ainda sem sessões.' })}
    </div>
    ${display.length ? `<div class="pl-chips pl-display">${display.map(d => fmt.chip('neutral', `${d.label}: ${num(d.value)}`)).join('')}</div>
    ${display.some(d => d.label === fmt.DISPLAY.unknown) ? `<p class="pl-note">${esc(fmt.DISPLAY.unknown)}: sessões anteriores à recolha ou sem envio.</p>` : ''}` : ''}
    ${charts.card({ title: 'Páginas mais usadas', sub: 'visitas, 30 dias', kind: 'hbar', height: Math.max(140, views.length * 32 + 40), labels: views.map(v => fmt.viewName(v.view)), datasets: [{ label: 'Visitas', data: views.map(v => Number(v.count) || 0) }], emptyText: 'Ainda sem visitas.' })}`;
}

function trendCard(org) {
  const trend = org.trend;
  return charts.card({ title: 'Reservas por semana', sub: 'Últimas 12 semanas', kind: 'bar', height: 220,
    labels: (trend?.weeks || []).map(fmt.weekLabel), datasets: [{ label: 'Reservas criadas', data: Array.isArray(trend?.reservations_created) ? trend.reservations_created : [], tone: 'primary' }],
    emptyText: trend ? 'Sem reservas nas últimas 12 semanas.' : 'Ainda sem dados.' });
}

// Quem é a pessoa de contacto: ficha de acompanhamento, contacto comercial ou
// o email do convite do teste (dados que a equipa já registou na consola).
function contactHtml(hub) {
  const found = ['profile', 'lead'].map(kind => hub.records.find(r => r.kind === kind && (r.data.contact_name || r.data.email || r.data.phone))).find(Boolean)?.data;
  const email = found?.email || hub.access?.owner_email || '';
  const parts = [found?.contact_name ? esc(found.contact_name) : '',
    email ? `<a class="v2-link" href="mailto:${esc(email)}">${esc(email)}</a>` : '',
    found?.phone ? `<a class="v2-link" href="tel:${esc(String(found.phone).replace(/[^+\d]/g, ''))}">${esc(found.phone)}</a>` : ''].filter(Boolean);
  return parts.length ? `<p class="pl-org-contact">${fmt.icon('user', 15)}<span>${parts.join(' · ')}</span></p>` : '';
}

const planLine = org => (fmt.planName(org.plan) ? `Plano ${fmt.planName(org.plan)}` : 'Sem pacote');
function headHtml(org, hub) {
  const since = fmt.parseDate(org.created_at)?.toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
  return `<div class="pl-crumb">${fmt.link('/plataforma/clientes', `${fmt.icon('arrow-left', 15)} Estabelecimentos`, 'pl-backlink')}</div>
    <header class="pl-org-head"><div><h2>${esc(org.name)}</h2>
      <p class="pl-org-sub"><span id="pl-org-plano">${esc(planLine(org))}</span>${since ? ` · cliente desde ${esc(since)}` : ''}</p>${contactHtml(hub)}</div>
      <div class="pl-org-chips">${fmt.stateHtml(org)}<span class="pl-muted">Último acesso: ${esc(fmt.relativo(org.last_activity_at))}</span></div></header>`;
}

// Porque está em risco, em palavras; os motivos vêm do servidor.
function riskHtml(org) {
  const reasons = org.health?.at_risk ? org.health.reasons || [] : [];
  if (!reasons.length) return '';
  const text = reasons.length === 1 ? reasons[0] : `${reasons.slice(0, -1).join('; ')} e ${reasons.at(-1)}`;
  return `<p class="pl-risk" role="note"><b>Em risco:</b> ${esc(text)}.</p>`;
}

// O que as outras áreas têm deste cliente: contagem, os mais recentes e a lista
// já filtrada. Só as áreas que os cargos da pessoa deixam abrir.
const SECTIONS = [
  ['clients', 'Acompanhamento', ['profile']],
  ['sales', 'Vendas', ['lead', 'proposal']],
  ['marketing', 'Marketing', ['campaign', 'content', 'material']],
  ['finance', 'Subscrição e pagamentos', ['subscription', 'entry']],
  ['product', 'Produto', ['issue', 'release']],
  ['operations', 'Operações', ['maintenance']],
];
const ACCESS = { pending: 'Convite por aceitar', active: 'Em teste', expired: 'Prazo terminado', closed: 'Encerrado', converted: 'Cliente ativo' };

function recordLine(record, label) {
  return `<li>${fmt.link(AppModules.consola.areas.recordHref(record.kind, record.id), esc(record.title), 'pl-cli-rec')}<span class="pl-muted">${esc(label)}</span></li>`;
}

function sectionsHtml(org, hub) {
  const query = `?organization_id=${encodeURIComponent(org.id)}`;
  const blocks = SECTIONS.map(([area, title, kinds]) => {
    const routes = kinds.map(kind => AppModules.consola.areas.listRoute(kind)).filter(route => route && can(route.cap));
    if (!routes.length) return '';
    const records = hub.records.filter(r => routes.some(route => route.kind === r.kind));
    const access = area === 'sales' && hub.access
      ? `<li>${fmt.link('/plataforma/comercial/acessos', hub.access.mode === 'demo' ? 'Demonstração' : 'Teste privado', 'pl-cli-rec')}<span class="pl-muted">${esc(ACCESS[hub.access.status] || '')}${hub.access.status === 'active' && hub.access.expires_at ? ` · até ${esc(fmt.weekLabel(hub.access.expires_at))}` : ''}</span></li>` : '';
    const lines = records.slice(0, 3).map(r => recordLine(r, routes.length > 1 ? routes.find(route => route.kind === r.kind).title : fmt.relativo(r.updated_at, ''))).join('');
    return card(title, `${lines || access ? `<ul class="pl-cli-list">${access}${lines}</ul>` : '<p class="pl-muted pl-cli-vazio">Sem registos.</p>'}
      <p class="pl-cli-links">${routes.map(route => fmt.link(route.path + query, `Ver ${esc(route.title.toLowerCase())}`, 'v2-link')).join('')}</p>`,
    { id: `pl-cli-${area}`, side: `<span class="pl-muted">${num(records.length)}</span>` });
  });
  const open = hub.tasks.filter(t => t.status !== 'done');
  blocks.push(card('Tarefas', `${open.length ? `<ul class="pl-cli-list">${open.slice(0, 3).map(t => `<li>${fmt.link(`/plataforma/tarefas?task=${encodeURIComponent(t.id)}`, esc(t.title), 'pl-cli-rec')}<span class="pl-muted">${t.due_date ? `até ${esc(fmt.weekLabel(t.due_date))}` : 'Sem prazo'}</span></li>`).join('')}</ul>` : `<p class="pl-muted pl-cli-vazio">${hub.tasks.length ? 'Todas feitas.' : 'Sem tarefas.'}</p>`}
    <p class="pl-cli-links">${fmt.link(`/plataforma/tarefas${query}`, 'Ver tarefas', 'v2-link')}</p>`, { id: 'pl-cli-tasks', side: `<span class="pl-muted">${num(open.length)} em aberto</span>` }));
  return `<h3 class="pl-cli-h">Registos deste cliente</h3><div class="pl-cli-grid">${blocks.join('')}</div>`;
}

// Endereços dos separadores antigos → secção da página.
function showArea(host) {
  const area = new URLSearchParams(location.search).get('area');
  if (!area || area === 'summary') return;
  const ids = { support: ['pl-cli-conversas'], finance: ['pl-cli-finance', 'pl-cli-plano'], tasks: ['pl-cli-tasks'] }[area] || [`pl-cli-${area}`];
  const section = ids.map(id => host.querySelector(`#${CSS.escape(id)}`)).find(Boolean);
  if (!section) return;
  section.classList.add('is-target');
  section.focus({ preventScroll: true });
  section.scrollIntoView({ block: 'start' });
}

let plansList = [];
const page = {
  async render(ctx) {
    const [org, plans, hub] = await Promise.all([api.org(ctx.route.id),
      AppModules.core.apiGet('/api/platform/plans').then(r => r?.data || []).catch(error=>{if([401,423].includes(error.status))throw error;return [];}),AppModules.core.apiGet('/api/platform/workspace/clients/'+encodeURIComponent(ctx.route.id)).then(r=>r.data)]);
    if (ctx.stale()) return;
    plansList = Array.isArray(plans) ? plans : [];
    if (!org) {
      ctx.host.innerHTML = `<div class="pl-page"><div class="v2-card pl-notice"><h3>Cliente não encontrado</h3>
        <p class="v2-empty">Esta organização já não existe ou o endereço está errado.</p>${fmt.link('/plataforma/clientes', 'Ver todos os clientes', 'btn btn-ghost btn-sm')}</div></div>`;
      return;
    }
    ctx.host.innerHTML = `<div class="pl-page">${headHtml(org, hub)}${riskHtml(org)}
      <div class="pl-cli-main">${stepsCard(org)}${planCard(org, plansList, hub)}${talksCard(org, hub)}${statusCard(org)}${integrationsCard(org)}${teamCard(org)}</div>
      ${sectionsHtml(org, hub)}
      <h3 class="pl-cli-h">Utilização</h3>
      ${trendCard(org)}${usageCards(org)}</div>`;
    if (window.lucide) lucide.createIcons();
    charts.flush(ctx.host);
    showArea(ctx.host);
  },
};

async function save(id, button) {
  const status = document.getElementById('pl-estado')?.value;
  const notes = document.getElementById('pl-notas')?.value ?? '';
  const msg = document.getElementById('pl-msg');
  if (button) button.disabled = true;
  if (msg) { msg.textContent = 'A guardar…'; msg.className = 'pl-msg'; }
  try {
    await api.saveOrg(id, { status, notes });
    if (msg) { msg.textContent = 'Guardado.'; msg.className = 'pl-msg is-ok'; }
    AppModules.core.toast('Cliente guardado.', 'success');
  } catch (error) {
    if (error?.status === 423 && error.payload?.locked === true) { AppModules.consola.mostrarBloqueio(); return; }
    const text = error?.payload?.error || 'Não foi possível guardar.';
    if (msg) { msg.textContent = text; msg.className = 'pl-msg is-bad'; }
  } finally {
    if (button) button.disabled = false;
  }
}

async function savePlan(id, button) {
  const value = document.getElementById('pl-pacote')?.value || '';
  const msg = document.getElementById('pl-pacote-msg');
  if (button) button.disabled = true;
  if (msg) { msg.textContent = 'A guardar…'; msg.className = 'pl-msg'; }
  try {
    const org = await api.saveOrg(id, { plan_id: value || null });
    if (msg) { msg.textContent = 'Guardado.'; msg.className = 'pl-msg is-ok'; }
    if (org) {
      const uso = document.getElementById('pl-pacote-uso');
      if (uso) uso.outerHTML = planUseHtml(org, plansList);
      const line = document.getElementById('pl-org-plano');
      if (line) line.textContent = planLine(org);
    }
    AppModules.core.toast('Pacote atualizado.', 'success');
  } catch (error) {
    if (error?.status === 423 && error.payload?.locked === true) { AppModules.consola.mostrarBloqueio(); return; }
    if (msg) { msg.textContent = error?.payload?.error || 'Não foi possível guardar.'; msg.className = 'pl-msg is-bad'; }
  } finally {
    if (button) button.disabled = false;
  }
}

AppActions.register({
  'pl-org-pacote': (el, event, [id]) => savePlan(id, el),
  'pl-org-guardar': (el, event, [id]) => save(id, el),
}, 'click');
})();
