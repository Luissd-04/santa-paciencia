// SIBA (/siba, separador de Hóspedes): boletins dos hóspedes estrangeiros.
// Dois modos, decididos pelo servidor (GET /api/siba/summary):
//  · lista (o de origem): a equipa comunica no portal do SIBA e marca aqui;
//  · envio (SIBA_SENDING_ENABLED e ligação completa): comunica daqui.
// Os avisos do sino abrem /siba?filtro=<chave de FILTERS>. Contrato em docs/SIBA.md.
(() => {
AppModules.define('siba', {
  openPage: { get: () => openPage },
  requestFilter: { get: () => value => { requested = value; } },
  refresh: { get: () => refresh },
  setNotice: { get: () => setNotice },
  mark: { get: () => mark },
  send: { get: () => send },
  isManual: { get: () => isManual },
  ui: { get: () => ui },
});

const core = () => AppModules.core;
const esc = value => core().escapeHtml(String(value ?? ''));
const ic = (name, size = 15) => core().lcIcon(name, size);
const errText = (error, fallback = 'Não foi possível concluir. Tente novamente.') => error?.payload?.error || (error?.status ? error.message : '') || fallback;
const PORTAL = 'https://siba.ssi.gov.pt';
const API = '/api/siba';

// [rótulo, filtros do servidor, contagem]
const FILTERS = {
  tratar: ['A tratar', { open: '1' }, s => s.counts.open],
  prazo: ['Prazo a terminar', { urgent: '1' }, s => s.attention.overdue + s.attention.due_soon],
  comunicar: ['Por comunicar', { state: 'pending,failed', when: 'due' }, s => s.counts.to_send],
  faltam: ['Dados em falta', { state: 'missing_data', when: 'due' }, s => s.counts.missing],
  recusados: ['Recusados', { state: 'rejected' }, s => s.states.rejected],
  confirmar: ['Por confirmar', { state: 'uncertain' }, s => s.states.uncertain],
  alterados: ['Alterados', { review: '1' }, s => s.attention.review],
  chegar: ['Próximas chegadas', { when: 'upcoming' }, s => s.upcoming],
  comunicados: ['Comunicados', { state: 'sent', sort: 'sent_at', direction: 'desc' }, s => s.counts.sent],
  todos: ['Todos', { sort: 'event_date', direction: 'desc' }, s => s.counts.total],
};
const ALWAYS = ['tratar', 'comunicados', 'todos'];
const PERIODS = [['', 'Qualquer data'], ['7', 'Últimos 7 dias'], ['30', 'Últimos 30 dias'], ['mes', 'Este mês'], ['anterior', 'Mês passado']];

let requested = null;
let filter = 'tratar';
let accommodation = '';
let period = '';
let summary = null;
let notice = null;      // { tone, text, undo } por cima da lista
let sending = false;
let sequence = 0;
const paged = core().createPagedCollection(`${API}/bulletins`, () => { if (summary) drawList(); }, 25);

const root = () => document.getElementById('siba-page');
const canManage = () => ['owner', 'manager'].includes(core().currentUser?.role);
const isOwner = () => core().currentUser?.role === 'owner';

// ── Datas e palavras partilhadas com a ficha do boletim (boletim.js) ──
const dayText = (iso, year = false) => (iso ? new Date(`${iso}T12:00:00`).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) }) : '');
const FIELD = {
  name: 'o nome', nationality: 'a nacionalidade', birth_date: 'a data de nascimento', document_type: 'o tipo de documento', document_number: 'o número do documento',
  document_issuer_country: 'o país emissor do documento', residence_country: 'o país de residência',
};
function issuesText(issues) {
  const missing = issues.filter(i => i.code === 'required'), wrong = issues.filter(i => i.code !== 'required');
  const parts = [];
  if (missing.length) parts.push(missing.length > 2 ? `faltam ${missing.length} dados` : `${missing.length > 1 ? 'faltam' : 'falta'} ${missing.map(i => FIELD[i.field] || i.field).join(' e ')}`);
  if (wrong.length) parts.push(`corrigir ${wrong.map(i => FIELD[i.field] || i.field).join(' e ')}`);
  return parts.join('; ');
}
const personName = b => b.person.name || 'Hóspede por identificar';
function eventText(b) {
  const verb = b.kind === 'entry' ? (b.upcoming ? 'chega' : 'entrou') : (b.upcoming ? 'sai' : 'saiu');
  return `${verb} a ${dayText(b.event_date)}`;
}
// Este boletim comunica-se no portal? (envio desligado ou ligação por completar)
function isManual(b) {
  if (!summary?.sending_enabled || !summary.external_allowed) return true;
  if (['not_configured', 'config_incomplete'].includes(b?.blocked?.reason)) return true;
  return !summary.establishments.some(e => e.ready);
}
const onlyTested = b => b.state === 'sent' && b.environment === 'test' && b.channel !== 'manual';

// Etiquetas: [texto, tom]
function chips(b) {
  const out = [];
  if (b.review) out.push([{ cancelled: 'Reserva cancelada', person_removed: 'Saiu da reserva', not_foreign: 'Já não é estrangeiro' }[b.review.reason] || 'Dados alterados', 'warn']);
  if (b.state !== 'sent' && !b.upcoming && b.state !== 'uncertain') {
    out.push(b.overdue ? [`Prazo passou a ${dayText(b.deadline)}`, 'bad'] : [`Até ${dayText(b.deadline)}`, b.due_soon ? 'warn' : '']);
  }
  if (b.upcoming) out.push([b.kind === 'entry' ? 'Ainda não chegou' : 'Ainda não saiu', '']);
  if (b.state === 'missing_data') out.push(['Dados em falta', 'bad']);
  if (b.state === 'rejected') out.push(['Recusado', 'bad']);
  if (b.state === 'failed') out.push(['Não saiu', 'warn']);
  if (b.state === 'uncertain') out.push(['Por confirmar', 'warn']);
  if (b.state === 'sending') out.push(['A enviar', 'info']);
  if (b.state === 'sent') out.push(onlyTested(b) ? ['Só em testes', 'warn'] : ['Comunicado', 'ok']);
  return out;
}
const chipsHtml = b => chips(b).map(([text, tone]) => `<span class="siba-tag${tone ? ` is-${tone}` : ''}">${esc(text)}</span>`).join('');

// A ação principal de cada linha: [texto, verbo de ROW_ACTIONS, principal?]
function mainAction(b) {
  if (b.review) return ['Rever', 'open'];
  if (b.state === 'missing_data') return ['Completar', 'edit'];
  if (b.state === 'sent') return b.channel === 'manual' ? ['Desfazer', 'undo'] : ['Ver recibo', 'open'];
  if (b.state === 'uncertain') return ['Confirmar', 'open'];
  if (b.state === 'sending' || b.upcoming) return ['Ver', 'open'];
  if (isManual(b)) return ['Marcar como comunicado', 'mark', true];
  if (b.state === 'rejected') return ['Corrigir', 'edit'];
  if (b.can_send) return [b.state === 'failed' ? 'Tentar de novo' : 'Comunicar', 'send', true];
  return ['Ver', 'open'];
}

const ui = { esc, ic, errText, dayText, FIELD, issuesText, personName, eventText, chipsHtml, onlyTested, PORTAL, API, isOwner, canManage };

// ── Carregar ──
async function openPage() {
  const fromUrl = new URLSearchParams(window.location.search).get('filtro');
  const wanted = requested || fromUrl;
  requested = null;
  filter = FILTERS[wanted] ? wanted : 'tratar';
  if (wanted) { accommodation = ''; period = ''; }
  notice = null;
  if (!root()) return;
  if (!canManage()) {
    root().innerHTML = core().emptyStateHtml('🔒', 'Só para a gestão', 'Os boletins do SIBA são tratados pelo proprietário e pelos gestores.');
    return;
  }
  syncUrl();
  root().innerHTML = '<div class="loading"><div class="spinner"></div> A carregar…</div>';
  await refresh({ first: true });
}
function syncUrl() {
  if (!document.getElementById('view-siba')?.classList.contains('active')) return;
  history.replaceState(history.state || { view: 'siba' }, '', filter === 'tratar' ? '/siba' : `/siba?filtro=${filter}`);
}

function query() {
  const day = window.ReservationDates;
  const today = summary.today;
  const range = {};
  if (period === '7' || period === '30') Object.assign(range, { from: day.addDays(today, -Number(period)) }, filter === 'chegar' ? {} : { to: today });
  if (period === 'mes') Object.assign(range, { from: `${today.slice(0, 7)}-01`, to: day.addDays(nextMonth(today), -1) });
  if (period === 'anterior') { const last = day.addDays(`${today.slice(0, 7)}-01`, -1); Object.assign(range, { from: `${last.slice(0, 7)}-01`, to: last }); }
  return { ...FILTERS[filter][1], ...(accommodation ? { accommodation_id: accommodation } : {}), ...range };
}
function nextMonth(iso) {
  const [y, m] = iso.split('-').map(Number);
  return m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, '0')}-01`;
}

async function refresh({ first = false } = {}) {
  const mine = ++sequence;
  try {
    const { data } = await core().apiGet(`${API}/summary`);
    if (mine !== sequence || !root()) return;
    summary = data;
  } catch (error) {
    if (mine !== sequence || !root()) return;
    if (!summary || first) {
      root().innerHTML = `${core().emptyStateHtml('📡', 'Não foi possível carregar', esc(errText(error, 'Verifique a ligação.')))}
        <p class="siba-center"><button type="button" class="btn btn-primary" data-on-click="siba-retry">Tentar novamente</button></p>`;
    }
    return;
  }
  draw();
  if (summary.configured) await paged.load(query(), { force: true });
}

// ── Desenhar ──
function draw() {
  if (!summary.configured) { drawStart(); return; }
  root().innerHTML = `${headHtml()}${bannerHtml()}
    <div id="siba-notice" role="status" aria-live="polite"></div>
    <div class="kpi-grid siba-kpis">${kpisHtml()}</div>
    <div class="siba-filters">
      <div class="rv2-chips siba-chips" role="group" aria-label="Filtrar por estado">${filtersHtml()}</div>
      <div class="siba-selects">
        ${core().accommodations?.length > 1 ? `<select class="form-control" id="siba-acc" aria-label="Alojamento" data-enhance-select data-app-select-class="app-select--filter" data-on-change="siba-filter-acc"><option value="">Todos os alojamentos</option>${core().accommodations.map(a => `<option value="${esc(a.id)}"${a.id === accommodation ? ' selected' : ''}>${esc(a.name)}</option>`).join('')}</select>` : ''}
        <select class="form-control" id="siba-period" aria-label="Período" data-enhance-select data-app-select-nosearch="1" data-app-select-class="app-select--filter" data-on-change="siba-filter-period">${PERIODS.map(([value, label]) => `<option value="${value}"${value === period ? ' selected' : ''}>${label}</option>`).join('')}</select>
      </div>
    </div>
    <div class="card siba-list" id="siba-list"></div>
    <nav id="siba-pagination" class="list-pagination" aria-label="Páginas de boletins"></nav>
    <p class="siba-note is-info">Os hóspedes portugueses não aparecem nesta lista. Cada pessoa estrangeira tem o seu boletim, incluindo crianças.</p>`;
  AppUI.enhanceSelects(root());
  drawNotice();
  drawList();
}

function headHtml() {
  const list = summary.establishments;
  const live = !isManual();
  const parts = [esc(core().currentUser?.organization_name || '')];
  if (live && list.length === 1) parts.push(`estabelecimento ${esc(list[0].establishment)}`, `envio automático ${list[0].auto_send ? 'ligado' : 'desligado'}`);
  if (live && list.length > 1) parts.push(`${list.length} estabelecimentos`);
  const buttons = [
    isOwner() ? `<button type="button" class="btn btn-ghost btn-sm" data-on-click="siba-settings">${ic('settings')} Definições</button>` : '',
    live ? '' : `<a class="btn btn-primary btn-sm" href="${PORTAL}" target="_blank" rel="noopener noreferrer">${ic('external-link')} Abrir o portal do SIBA</a>`,
    live && summary.counts.to_send ? `<button type="button" class="btn btn-primary btn-sm" id="siba-send-all" data-on-click="siba-send-all"${sending ? ' disabled' : ''}>${ic('send')} Comunicar todos os prontos</button>` : '',
  ].join('');
  return `<header class="siba-head"><div><h2>SIBA</h2><p>${parts.filter(Boolean).join(' · ')}</p></div><div class="siba-head-actions">${buttons}</div></header>`;
}

function bannerHtml() {
  if (!summary.sending_enabled) return '<p class="siba-note is-info">Envie os boletins no portal do SIBA e marque aqui os que já comunicou.</p>';
  if (!summary.external_allowed) return '<p class="siba-note is-warn"><b>Os envios estão desligados nesta versão da aplicação.</b> Pode ver a lista e marcar o que comunicou no portal do SIBA.</p>';
  if (isManual()) return `<p class="siba-note is-info">Envie os boletins no portal do SIBA e marque aqui os que já comunicou.${isOwner() ? ' Para comunicar a partir daqui, complete a ligação nas Definições.' : ''}</p>`;
  const tests = summary.establishments.filter(e => e.ready && e.environment === 'test');
  if (!tests.length) return '';
  const some = tests.length < summary.establishments.length ? ` (${tests.map(e => esc(e.accommodation_name || 'registo geral')).join(', ')})` : '';
  return `<p class="siba-note is-warn siba-test">${ic('flask-conical', 18)}<b>Ambiente de testes${some}: nada é comunicado às autoridades.</b></p>`;
}

function kpisHtml() {
  const { counts, attention, states } = summary;
  const urgent = attention.overdue + attention.due_soon;
  const kpi = (key, value, label, sub = '') => `<button type="button" class="card kpi-card siba-kpi" ${AppActions.attrs('click', 'siba-filter', [key])}>
      <span class="kpi-value">${value}</span><span class="siba-kpi-label">${label}</span>${sub ? `<span class="kpi-sub">${sub}</span>` : ''}</button>`;
  return [
    kpi('comunicar', counts.to_send, 'por comunicar'),
    kpi('faltam', counts.missing, 'com dados em falta'),
    isManual() && !states.rejected ? kpi('prazo', urgent, 'com o prazo a terminar') : kpi('recusados', states.rejected, states.rejected === 1 ? 'recusado' : 'recusados'),
    kpi('comunicados', counts.sent_this_month, counts.sent_this_month === 1 ? 'comunicado este mês' : 'comunicados este mês', counts.tested_this_month ? `${counts.tested_this_month} só em testes` : ''),
  ].join('');
}

function filtersHtml() {
  return Object.entries(FILTERS).map(([key, [label, , count]]) => [key, label, count(summary)])
    .filter(([key, , count]) => count || key === filter || ALWAYS.includes(key))
    .map(([key, label, count]) => `<button type="button" class="rv2-chip${key === filter ? ' is-on' : ''}" aria-pressed="${key === filter}" ${AppActions.attrs('click', 'siba-filter', [key])}>${label}${count ? ` <em>${count}</em>` : ''}</button>`).join('');
}

function rowHtml(b) {
  const [label, action, primary] = mainAction(b);
  const several = core().accommodations?.length > 1;
  const sub = [b.person.nationality?.name, eventText(b), b.state === 'missing_data' ? issuesText(b.issues) : '',
    b.state === 'rejected' && b.error ? `recusado: ${b.error.message}` : '', b.review?.message || '',
    b.state === 'sent' ? (b.channel === 'manual' ? 'marcado pela equipa' : 'recibo guardado') : '', several ? b.accommodation.name : ''].filter(Boolean);
  return `<div class="siba-row" data-siba-id="${esc(b.id)}">
      <button type="button" class="siba-who" ${AppActions.attrs('click', 'siba-open', [b.id])}><b>${esc(personName(b))}</b><small>${esc(sub.join(' · '))}</small></button>
      <span class="siba-tags">${chipsHtml(b)}</span>
      <button type="button" class="btn ${primary ? 'btn-primary' : 'btn-ghost'} btn-sm siba-action" aria-label="${esc(`${label}: ${personName(b)}`)}" ${AppActions.attrs('click', 'siba-row', [b.id, action])}>${label}</button>
    </div>`;
}

function drawList() {
  const box = document.getElementById('siba-list');
  if (!box) return;
  const state = paged.state;
  const first = state.loading && !state.rows.length;
  if (first) box.innerHTML = '<div class="loading"><div class="spinner"></div> A carregar boletins…</div>';
  else if (state.error) box.innerHTML = core().emptyStateHtml('📡', 'Não foi possível carregar', 'Use «Tentar novamente», em baixo.');
  else if (!state.rows.length) {
    const narrowed = accommodation || period;
    box.innerHTML = filter === 'tratar' && !narrowed
      ? core().emptyStateHtml('✅', 'Está tudo em dia', summary.upcoming ? `Nada por comunicar. ${summary.upcoming === 1 ? 'Há 1 boletim' : `Há ${summary.upcoming} boletins`} das próximas chegadas, em «Próximas chegadas».` : 'Nada por comunicar. Os hóspedes estrangeiros aparecem aqui a partir de 7 dias antes da chegada.')
      : core().emptyStateHtml('🗂️', 'Nada aqui', 'Nenhum boletim com este filtro.');
  } else box.innerHTML = state.rows.map(rowHtml).join('');
  box.setAttribute('aria-busy', String(state.loading));
  const nav = document.getElementById('siba-pagination');
  nav.hidden = !state.error && (state.pages || 0) <= 1;
  core().renderPagination('siba-pagination', state, page => paged.load(query(), { page, force: true }));
  if (window.lucide) lucide.createIcons();
}

function setNotice(value) { notice = value; drawNotice(); }
function drawNotice() {
  const box = document.getElementById('siba-notice');
  if (!box) return;
  box.innerHTML = notice ? `<p class="siba-note is-${notice.tone}"><span>${esc(notice.text)}</span>${notice.undo ? `<button type="button" class="btn btn-ghost btn-sm" ${AppActions.attrs('click', 'siba-undo', [notice.undo])}>Desfazer</button>` : ''}</p>` : '';
}

// Ainda sem lista: o proprietário ativa-a aqui mesmo (configuracao.js).
function drawStart() {
  root().innerHTML = `<header class="siba-head"><div><h2>SIBA</h2><p>${esc(core().currentUser?.organization_name || '')}</p></div></header>
    ${isOwner() ? '<div id="siba-start" class="siba-config"></div>'
      : core().emptyStateHtml('🗂️', 'A lista ainda não está ativa', 'Peça ao proprietário para a ativar em Definições → SIBA.')}`;
  if (isOwner()) AppModules.siba.renderActivation(document.getElementById('siba-start'));
}

// ── Ações ──
const rowOf = id => paged.state.rows.find(b => b.id === id);
async function mark(id, name) {
  try {
    await core().apiPost(`${API}/bulletins/${encodeURIComponent(id)}/mark-communicated`, {});
    notice = { tone: 'ok', text: `${name}: marcado como comunicado.`, undo: id };
    await refresh();
    core().loadNotifications();
    return true;
  } catch (error) { core().toast(errText(error), 'error'); await refresh(); return false; }
}
async function undo(id) {
  try {
    await core().apiPost(`${API}/bulletins/${encodeURIComponent(id)}/reopen`, {});
    notice = { tone: 'info', text: 'Marcação desfeita. O boletim voltou à lista.' };
    AppUI.closeDialog('siba-boletim');
    await refresh();
    core().loadNotifications();
  } catch (error) { core().toast(errText(error), 'error'); }
}

const OUTCOME = {
  sent: ['ok', 'comunicado.'], rejected: ['bad', 'recusado pelo SIBA. Corrija os dados e volte a comunicar.'],
  failed: ['warn', 'não saiu: o SIBA não está disponível. Tente mais tarde.'],
  uncertain: ['warn', 'sem resposta do SIBA. Confirme no portal antes de repetir.'],
};
// Envia um boletim. `confirm`: reenvio que a pessoa já confirmou.
async function send(b, { confirm = false } = {}) {
  if (!confirm && b.warnings?.some(w => w.field === 'reservation')
    && !(await core().confirmar(`Comunicar já? ${b.kind === 'entry' ? 'O check-in' : 'O check-out'} de ${personName(b)} ainda não foi marcado na reserva.`, { label: 'Comunicar' }))) return null;
  try {
    const { data } = await core().apiPost(`${API}/bulletins/${encodeURIComponent(b.id)}/send`, confirm ? { confirm_resend: true } : {}, { timeoutMs: 90000 });
    const [tone, text] = OUTCOME[data.state] || ['info', 'atualizado.'];
    notice = { tone, text: `${personName(b)}: ${onlyTested(data) ? 'aceite no ambiente de testes. Não foi comunicado às autoridades.' : text}` };
    await refresh();
    core().loadNotifications();
    return data;
  } catch (error) { core().toast(errText(error), 'error'); await refresh(); return null; }
}

// O servidor envia até 25 de cada vez: continua-se enquanto houver prontos e
// nada o mandar parar.
const STOPPED = {
  failed: 'Parámos: o SIBA não está disponível. Tente mais tarde.',
  uncertain: 'Parámos: o SIBA não respondeu. Confirme no portal o boletim «Por confirmar» antes de continuar.',
  rejected: 'Parámos: duas recusas seguidas pelo mesmo motivo. Veja a explicação e os dados da ligação.',
};
async function sendAll() {
  if (sending || !(await core().confirmar('Comunicar todos os prontos? Seguem os boletins com os dados completos. Confirme que estas pessoas já chegaram (ou já saíram).', { label: 'Comunicar' }))) return;
  const total = { sent: 0, rejected: 0, failed: 0, uncertain: 0 };
  const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
  let last = null, failure = '';
  sending = true;
  const button = document.getElementById('siba-send-all');
  if (button) button.disabled = true;
  setNotice({ tone: 'info', text: 'A comunicar… Não feche esta página.' });
  try {
    do {
      last = (await core().apiPost(`${API}/send-pending`, {}, { timeoutMs: 15 * 60000 })).data;
      for (const key of Object.keys(total)) total[key] += last[key];
      setNotice({ tone: 'info', text: `A comunicar… ${plural(total.sent, 'comunicado', 'comunicados')}, ${plural(last.remaining, 'por enviar', 'por enviar')}.` });
    } while (!last.stopped && last.remaining && (last.sent || last.rejected));
  } catch (error) { failure = errText(error, 'A ligação falhou. Veja na lista o que já seguiu.'); }
  sending = false;
  const done = [plural(total.sent, 'comunicado', 'comunicados'), total.rejected ? plural(total.rejected, 'recusado', 'recusados') : '', total.uncertain ? `${total.uncertain} por confirmar` : '',
    total.failed ? `${total.failed} sem sair` : '', last?.remaining ? `${last.remaining} por enviar` : ''].filter(Boolean).join(', ');
  notice = { tone: failure || last?.stopped ? 'warn' : total.rejected ? 'warn' : 'ok', text: [`${done.charAt(0).toUpperCase()}${done.slice(1)}.`, STOPPED[last?.stopped], failure].filter(Boolean).join(' ') };
  await refresh();
  core().loadNotifications();
}

function setFilter(key) { filter = FILTERS[key] ? key : 'tratar'; notice = null; syncUrl(); draw(); return paged.load(query(), { page: 1, force: true }); }

const ROW_ACTIONS = {
  open: (el, id) => AppModules.siba.openBulletin(id),
  edit: (el, id) => AppModules.siba.openPerson(rowOf(id)),
  mark: (el, id) => { el.disabled = true; return mark(id, personName(rowOf(id))); },
  undo: (el, id) => { el.disabled = true; return undo(id); },
  send: async (el, id) => { AppUI.setButtonLoading(el, true, 'A comunicar…'); await send(rowOf(id)); if (el.isConnected) AppUI.setButtonLoading(el, false); },
};
AppActions.register({
  'siba-filter': (el, event, [key]) => setFilter(key),
  'siba-retry': () => refresh({ first: true }),
  'siba-open': (el, event, [id]) => AppModules.siba.openBulletin(id),
  'siba-undo': (el, event, [id]) => { el.disabled = true; return undo(id); },
  'siba-row': (el, event, [id, action]) => ROW_ACTIONS[action](el, id),
  'siba-send-all': () => sendAll(),
  'siba-settings': async () => { await core().showView('definicoes'); core().switchSettingsTab('siba'); },
}, 'click');
AppActions.register({
  'siba-filter-acc': el => { accommodation = el.value; return paged.load(query(), { page: 1 }); },
  'siba-filter-period': el => { period = el.value; return paged.load(query(), { page: 1 }); },
}, 'change');

AppModules.onReset('features/siba/pagina.js', () => {
  sequence++; summary = null; notice = null; requested = null; filter = 'tratar'; accommodation = ''; period = ''; sending = false;
  paged.reset();
});
})();
