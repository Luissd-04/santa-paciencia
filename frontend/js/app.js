// Estado privado; interface partilhada em AppModules.core.
(() => {
AppModules.define('core', {
  abrirHospede: { get: () => abrirHospede },
  abrirMensagensDaReserva: { get: () => abrirMensagensDaReserva },
  abrirReserva: { get: () => abrirReserva },
  abrirSiba: { get: () => abrirSiba },
  cleanGcalDuplicates: { get: () => cleanGcalDuplicates },
  cleanGtasksDuplicates: { get: () => cleanGtasksDuplicates },
  closeSideDrawer: { get: () => closeSideDrawer },
  connectGcal: { get: () => connectGcal },
  connectGmail: { get: () => connectGmail },
  connectGoogleTasks: { get: () => connectGoogleTasks },
  disconnectGcal: { get: () => disconnectGcal },
  disconnectGmail: { get: () => disconnectGmail },
  disconnectGoogleTasks: { get: () => disconnectGoogleTasks },
  fillAccommodationControls: { get: () => fillAccommodationControls },
  initApp: { get: () => initApp },
  loadAccommodations: { get: () => loadAccommodations },
  renderSidebarBrand: { get: () => renderSidebarBrand },
  GMAIL_OWNER_NOTE: { get: () => GMAIL_OWNER_NOTE },
  novaReserva: { get: () => novaReserva },
  quickActionNovaNotificacao: { get: () => quickActionNovaNotificacao },
  quickActionNovaReserva: { get: () => quickActionNovaReserva },
  quickActionNovoEvento: { get: () => quickActionNovoEvento },
  saveGcalSyncSettings: { get: () => saveGcalSyncSettings },
  showView: { get: () => showView },
  switchSettingsTab: { get: () => switchSettingsTab },
  openConta: { get: () => openConta },
  switchContaTab: { get: () => switchContaTab },
  syncAllGcal: { get: () => syncAllGcal },
  syncGoogleTasks: { get: () => syncGoogleTasks },
  testGmail: { get: () => testGmail },
  toggleQuickActionMenu: { get: () => toggleQuickActionMenu },
  toggleSidebar: { get: () => toggleSidebar },
  toggleSidebarCollapse: { get: () => toggleSidebarCollapse },
});

// ── NAVIGATION ──
const VIEW_TITLES = {
  dashboard:  'Dashboard',
  reservas:   'Reservas',
  calendario: 'Calendário',
  eventos:    'Eventos',
  hospedes:   'Hóspedes',
  siba:       'SIBA',
  notificacoes:'Notificações',
  alojamentos:'Alojamentos & Serviços',
  invoice:    'Mensagens',
  despesas:   'Despesas',
  relatorios: 'Relatórios Financeiros',
  vouchers:   'Vouchers',
  precos:     'Preços Dinâmicos',
  ajuda:      'Ajuda e feedback',
  proprietario: 'Área do proprietário',
  definicoes: 'Definições',
  conta:      'Definições da conta',
  'hospede-detalhe': 'Ficha de Hóspede'
};
// Vistas só da gestão: o servidor recusa-as ao funcionário. Um endereço ou
// atalho antigo leva-o ao painel.
const MANAGER_VIEWS = ['alojamentos', 'invoice', 'despesas', 'relatorios', 'vouchers', 'precos', 'siba'];

/* Dark mode removido — sempre light */

// Mostra a vista e, na primeira abertura, traz o código que a serve. A vista
// fica visível primeiro (o esqueleto já está no HTML) e só depois corre a
// inicialização, para que uma ligação lenta não deixe o ecrã parado.
async function showView(v, pushState = true) {
  AppUI.closeSheets();
  AppUI.closeDialogs();
  // Entrar nas Definições pelo menu abre a lista de secções (telemóvel);
  // os atalhos abaixo (gcal, equipa, emails) abrem logo a secção.
  if (v === 'definicoes') settingsSectionOpen = false;
  if (v === 'conta') contaSectionOpen = false;
  if (v === 'gcal') {
    switchSettingsTab('gcal', false);
    v = 'definicoes';
  }
  // A Equipa passou para a Área do proprietário (atalhos e endereços antigos).
  if (v === 'equipa') { AppModules.proprietario.open('equipa', { push: pushState }); return; }
  if (v === 'emails') {
    switchSettingsTab('emails', false);
    v = 'definicoes';
  }
  if (MANAGER_VIEWS.includes(v) && !AppModules.core.canManage()) v = 'dashboard';
  // A vista de onde se vem (Ajuda e feedback junta-a ao contexto técnico).
  const previousView = document.querySelector('.view.active')?.id?.replace(/^view-/, '');
  if (previousView && previousView !== v) document.body.dataset.previousView = previousView;
  document.querySelectorAll('.view').forEach(x => x.classList.remove('active', 'view-entering'));
  const nextView = document.getElementById('view-' + v);
  if (!nextView) return;
  window.AppTelemetry?.view(v);
  nextView.classList.add('active');
  void nextView.offsetWidth;
  nextView.classList.add('view-entering');
  // animation-fill-mode:forwards deixa o transform:translateY(0) colado
  // no fim da animação — isso torna a .view containing block de filhos
  // position:fixed (ex.: folhas .m-sheet), que ficam mal ancoradas se a
  // vista for mais alta que o ecrã. Remover a classe ao terminar a
  // animação larga o transform e evita o bug.
  nextView.addEventListener('animationend', () => {
    nextView.classList.remove('view-entering');
  }, { once: true });
  AppModules.core.markActiveNavigation(v === 'siba' ? 'hospedes' : v);
  document.getElementById('topbar-title').textContent = VIEW_TITLES[v] || v;
  document.body.classList.toggle('view-eventos-active', v === 'eventos');
  document.body.classList.toggle('view-calendario-active', v === 'calendario');
  document.body.classList.toggle('view-despesas-active', v === 'despesas');
  if (pushState) history.pushState({ view: v }, '', '/' + (v === 'dashboard' ? '' : v));
  if (window.lucide) lucide.createIcons();

  const feature = AppModules.core.VIEW_FEATURE[v];
  if (feature) {
    AppModules.core.clearFeatureLoadError(v);
    if (!nextView.dataset.markupReady && !nextView.children.length) {
      nextView.innerHTML = '<div class="view-loading" role="status">A carregar…<div class="view-loading-bar"></div><div class="view-loading-bar"></div></div>';
    }
    nextView.setAttribute('aria-busy', 'true');
    // Código e marcação trazem-se em paralelo — nenhum depende do outro para
    // ser pedido, só initView() precisa dos dois já prontos. A marcação é
    // pedida para a funcionalidade inteira (todas as suas vistas), não só a
    // que está a abrir: código desta funcionalidade pode mexer na marcação
    // de uma vista irmã sem passar por aqui (ex.: separadores dentro de uma
    // ficha de detalhe já aberta).
    const [featureOk, markupOk] = await Promise.all([
      AppModules.core.ensureFeature(feature),
      AppModules.core.ensureViewMarkup(feature),
    ]);
    nextView.removeAttribute('aria-busy');
    nextView.querySelector('.view-loading')?.remove();
    if (!featureOk || !markupOk) {
      AppModules.core.showFeatureLoadError(v, feature || v, () => showView(v, false));
      return;
    }
    // Entretanto o utilizador pode ter mudado de vista: não inicializar uma
    // vista que já não está no ecrã.
    if (!document.getElementById('view-' + v)?.classList.contains('active')) return;
  }
  await initView(v);
}

// Eventos: ao abrir, perguntar ao Google Tasks o que mudou lá (o servidor
// limita a uma vez a cada 20 s; sem Tasks ligado não faz nada).
function refreshGoogleTasks() {
  AppModules.core.apiPost('/api/tasks/refresh', {}).catch(() => {});
}
// Alterações feitas noutro separador, por outra pessoa ou no Google Tasks:
// a vista de Eventos aberta volta a carregar (live.js).
let liveViewTimer = null;
AppModules.core.onLive('events', () => {
  clearTimeout(liveViewTimer);
  liveViewTimer = setTimeout(() => {
    if (document.getElementById('view-eventos')?.classList.contains('active') && AppModules.core.isFeatureLoaded?.('eventos')) {
      AppModules.eventos.refreshEventos();
    }
  }, 300);
});

// Arranque da vista, já com o código dela carregado.
async function initView(v) {
  // Vista predefinida da conta, só na primeira abertura deste ecrã na sessão.
  AppModules.core.applyViewDefault(v);
  if (v === 'dashboard') AppModules.core.renderDashboard();
  if (v === 'reservas') {
    if (typeof AppModules.reservas.clearResExactDateFilter === 'function') AppModules.reservas.clearResExactDateFilter();
    if (typeof AppModules.reservas.clearResIdFilter === 'function') AppModules.reservas.clearResIdFilter();
    if (!AppModules.core.openingReservationDetail && typeof AppModules.reservas.showReservasList === 'function') AppModules.reservas.showReservasList();
    AppModules.reservas.loadReservas();
  }
  if (v === 'calendario') { await AppModules.bloqueios.ensureBlocksLoaded(); AppModules.calendario.renderCalView(); }
  if (v === 'eventos') { AppModules.eventos.loadEventos(); if (AppModules.core.canManage()) refreshGoogleTasks(); }
  if (v === 'hospedes') AppModules.hospedes.loadHospedes();
  if (v === 'siba') AppModules.siba.openPage();
  if (v === 'notificacoes') { AppModules.core.loadNotifications(); AppModules.core.renderNotificationsPage(); }
  if (v === 'alojamentos') { await AppModules.bloqueios.ensureBlocksLoaded(); AppModules.alojamentos.renderAlojamentos(); AppModules.alojamentos.initAlojDrag(); AppModules.alojamentos.renderServicos(); }
  if (v === 'despesas')   AppModules.despesas.loadDespesas();
  if (v === 'relatorios') AppModules.relatorios.loadRelatorios();
  if (v === 'invoice') AppModules.invoice.loadInvoiceView();
  else if (typeof AppModules.invoice._stopInvoicePoll === 'function') AppModules.invoice._stopInvoicePoll();
  if (v === 'vouchers') AppModules.vouchers.loadVouchers();
  if (v === 'precos') AppModules.precos.initPrecos();
  if (v === 'ajuda') AppModules.ajuda.openPage();
  if (v === 'proprietario') AppModules.proprietario.render(AppModules.proprietario.takeRequest());
  if (v === 'definicoes') renderSettingsView();
  if (v === 'conta') renderContaView();
}

// Nome da vista a partir do caminho do endereço ("/reservas/" → "reservas").
function viewFromPath(pathname) {
  return pathname.replace(/^\/+|\/+$/g, '') || 'dashboard';
}

window.addEventListener('popstate', async (e) => {
  // Entrada sem estado (a primeira, aberta pelo endereço): vale o caminho, senão
  // voltar da ficha aberta em /reservas ia parar ao painel.
  let v = e.state?.view || viewFromPath(window.location.pathname);
  if (v === 'gcal') { settingsTab = 'gcal'; v = 'definicoes'; }
  if (v === 'emails') { settingsTab = 'emails'; v = 'definicoes'; }
  // Área do proprietário: a secção aberta fica no histórico (como nas Definições).
  if (v === 'equipa' || v === 'proprietario') {
    AppModules.proprietario.open(v === 'equipa' ? 'equipa' : (e.state?.propSection || null), { push: false });
    return;
  }
  if (v === 'conta' && e.state?.contaTab) {
    contaTab = e.state.contaTab;
    await showView('conta', false);
    contaSectionOpen = Boolean(e.state.section);
    applyContaTab();
    return;
  }
  if (v === 'definicoes' && e.state?.settingsTab) {
    settingsTab = e.state.settingsTab;
    await showView('definicoes', false);
    settingsSectionOpen = Boolean(e.state.section);
    applySettingsTab();
    return;
  }
  if (e.state?.reservaDetail && v === 'reservas') {
    AppModules.core.openingReservationDetail = true;
    try { await showView('reservas', false); } finally { AppModules.core.openingReservationDetail = false; }
    if (typeof AppModules.reservas.showDetail === 'function') AppModules.reservas.showDetail(e.state.reservaDetail, { fromHistory: true });
    return;
  }
  showView(VIEW_TITLES[v] ? v : 'dashboard', false);
});

// Deep-link: /reservas?reserva=<id> abre diretamente a ficha da reserva.
// Usado no boot (links de email) e nos cliques em notificações push.
async function handleDeepLinkUrl(raw) {
  const u = new URL(raw, window.location.origin);
  const view = viewFromPath(u.pathname);
  const reservaId = u.searchParams.get('reserva');
  // Email e push do Suporte: /ajuda?pedido=<id>. O showView troca o endereço,
  // por isso o pedido segue por aqui e não pelo endereço.
  const pedidoId = u.searchParams.get('pedido');
  if (view === 'ajuda' && pedidoId && await AppModules.core.ensureFeature('ajuda')) AppModules.ajuda.requestTicket(pedidoId);
  if (view === 'reservas' && reservaId) {
    if (await AppModules.core.ensureFeature('reservas')) { AppModules.reservas.showDetail(reservaId); return; }
  }
  if (view === 'siba') { abrirSiba(u.searchParams.get('filtro')); return; }
  // Email da transferência de propriedade: /proprietario?transferencia=<token>.
  if (view === 'proprietario' || view === 'equipa') {
    AppModules.proprietario.open(view === 'equipa' ? 'equipa' : u.searchParams.get('seccao'), { token: u.searchParams.get('transferencia') });
    return;
  }
  showView(VIEW_TITLES[view] ? view : 'dashboard');
}

// ── ATALHOS ENTRE VISTAS ──
// Usados por vistas que não dependem do destino: o código de destino só chega
// quando o utilizador carrega no atalho.
// Abrir a ficha de uma reserva a partir do painel, de uma notificação ou de
// outra vista: a showDetail trata da navegação, só falta ter o módulo.
async function abrirReserva(reservationId) {
  await AppModules.core.featureAction('showDetail', reservationId);
}

// O assistente de reservas é uma sobreposição: abre sobre a vista atual, tal
// como fazia antes de haver carregamento por vista.
async function novaReserva() {
  await AppModules.core.featureAction('openModal');
}

async function abrirHospede(guestId) {
  await AppModules.core.featureAction('showHospedeDetail', guestId);
}

// SIBA já com um filtro (avisos do sino, atalhos): ver FILTERS em siba/pagina.js.
async function abrirSiba(filter) {
  if (filter && await AppModules.core.ensureFeature('siba')) AppModules.siba.requestFilter(filter);
  await showView('siba');
}

async function abrirMensagensDaReserva(reservationId, guestEmail, guestName) {
  await AppModules.core.featureAction('openInvoiceForReservation', reservationId, guestEmail, guestName);
}

let sideDrawerPreviousFocus = null;

function openSideDrawer() {
  const drawer = document.getElementById('side-drawer');
  const trigger = document.getElementById('mobile-menu-trigger');
  sideDrawerPreviousFocus = document.activeElement;
  drawer.classList.add('open');
  drawer.setAttribute('aria-hidden', 'false');
  trigger?.setAttribute('aria-expanded', 'true');
  document.getElementById('side-drawer-overlay').classList.add('active');
  document.getElementById('app-layout').inert = true;
  document.body.style.overflow = 'hidden';
  requestAnimationFrame(() => (drawer.querySelector('button:not([disabled])') || drawer).focus({ preventScroll: true }));
}

function closeSideDrawer() {
  const drawer = document.getElementById('side-drawer');
  drawer.classList.remove('open');
  AppModules.core.closeDrawerAccount();
  drawer.setAttribute('aria-hidden', 'true');
  document.getElementById('mobile-menu-trigger')?.setAttribute('aria-expanded', 'false');
  document.getElementById('side-drawer-overlay').classList.remove('active');
  document.getElementById('app-layout').inert = false;
  document.body.style.overflow = '';
  if (sideDrawerPreviousFocus?.isConnected) sideDrawerPreviousFocus.focus({ preventScroll: true });
  sideDrawerPreviousFocus = null;
}

document.addEventListener('keydown', event => {
  const drawer = document.getElementById('side-drawer');
  if (!drawer?.classList.contains('open')) return;
  if (event.key === 'Escape') { event.preventDefault(); closeSideDrawer(); return; }
  if (event.key !== 'Tab') return;
  const items = Array.from(drawer.querySelectorAll('button:not([disabled]), [tabindex]:not([tabindex="-1"])'));
  if (!items.length) { event.preventDefault(); drawer.focus(); return; }
  const first = items[0], last = items.at(-1);
  if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
  else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
});

function toggleQuickActionMenu(event) {
  event.stopPropagation();
  const menu = document.getElementById('quick-action-menu');
  if (!menu) return;
  menu.style.display = menu.style.display === 'none' || !menu.style.display ? 'block' : 'none';
  if (window.lucide) lucide.createIcons();
}

function closeQuickActionMenu() {
  const menu = document.getElementById('quick-action-menu');
  if (menu) menu.style.display = 'none';
}

async function quickActionNovaReserva() {
  closeQuickActionMenu();
  await showView('reservas');
  if (typeof AppModules.reservas.openModal === 'function') AppModules.reservas.openModal();
}

async function quickActionNovoEvento() {
  closeQuickActionMenu();
  await showView('eventos');
  if (typeof AppModules.eventos.openEventoModal === 'function') AppModules.eventos.openEventoModal();
}

async function quickActionNovaNotificacao() {
  closeQuickActionMenu();
  await showView('notificacoes');
  AppModules.core.openManualNotificationModal();
}

document.addEventListener('click', event => {
  if (!event.target.closest?.('.quick-action-wrap')) closeQuickActionMenu();
});

// ── SETTINGS ──
// Separadores que passaram para «Definições da conta» (/conta): quem os pede
// pelas Definições (atalhos, endereços ou sessão antiga) é levado para lá.
const CONTA_TABS = ['perfil', 'seguranca', 'sessoes', 'aparencia', 'vistas', 'push', 'sobre'];
const CONTA_MOVED = ['aparencia', 'vistas', 'push', 'sobre'];
let settingsTab = AppModules.core.SS.get('settings:tab', 'gcal');
if (CONTA_MOVED.includes(settingsTab)) settingsTab = 'gcal';

// No telemóvel as Definições abrem na lista de secções; escolher uma secção
// mostra-a no ecrã inteiro (CSS: .settings-shell.is-section-open). No
// computador a lista é uma coluna ao lado e esta marca não muda nada.
let settingsSectionOpen = false;

// O funcionário só tem o seu Google Calendar e as exportações.
function settingsTabs() {
  if (!AppModules.core.canManage()) return ['gcal', 'database'];
  return ['gcal', 'database', 'operations', 'emails', 'fornecedores', 'payments', ...(AppModules.core.currentUser?.role === 'owner' ? ['siba'] : [])];
}

function switchSettingsTab(tab, render = true) {
  if (CONTA_MOVED.includes(tab)) { openConta(tab); return; }
  // A Equipa está na Área do proprietário.
  if (tab === 'equipa') { AppModules.proprietario.open('equipa'); return; }
  settingsTab = settingsTabs().includes(tab) ? tab : 'gcal';
  AppModules.core.SS.set('settings:tab', settingsTab);
  settingsSectionOpen = true;
  applySettingsTab();
  if (render) {
    // Cada secção aberta fica no histórico: o «voltar» do browser regressa à
    // secção (ou à lista) anterior, em vez de sair das Definições.
    const state = history.state || {};
    if (state.view !== 'definicoes' || state.settingsTab !== settingsTab || !state.section) {
      history.pushState({ view: 'definicoes', settingsTab, section: true }, '', '/definicoes');
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderSettingsView();
  }
}

function openSettingsIndex() {
  // A seta da secção (telemóvel) faz o mesmo que o «voltar» do browser.
  if (history.state?.view === 'definicoes' && history.state.section) { history.back(); return; }
  settingsSectionOpen = false;
  applySettingsTab();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function applySettingsTab() {
  const view = document.getElementById('view-definicoes');
  view.querySelectorAll('[data-settings-tab]').forEach(btn => {
    btn.classList.toggle('active', btn.dataset.settingsTab === settingsTab);
  });
  view.querySelectorAll('.settings-panel').forEach(panel => {
    panel.classList.toggle('active', panel.id === 'settings-' + settingsTab);
  });
  view.querySelector('.settings-shell')?.classList.toggle('is-section-open', settingsSectionOpen);
}

function renderSettingsView() {
  if (!settingsTabs().includes(settingsTab)) settingsTab = 'gcal';
  applySettingsTab();
  AppUI.enhanceSelects(document.getElementById('view-definicoes'));
  AppUI.refreshDropdowns(document.getElementById('view-definicoes'));
  if (settingsTab === 'payments') AppModules.definicoes.loadPaymentPolicy();
  if (settingsTab === 'siba') AppModules.core.ensureFeature('siba').then(ok => { if (ok) AppModules.siba.loadConfig(); });
  if (settingsTab === 'gcal') { loadCalendarStatus(); if (AppModules.core.canManage()) { loadGmailStatus(); loadGoogleTasksStatus(); } }
  if (settingsTab === 'database' && typeof AppModules.core.initExportReminderControls === 'function') AppModules.core.initExportReminderControls();
  if (settingsTab === 'operations' && typeof AppModules.core.loadAutoTaskSettings === 'function') AppModules.core.loadAutoTaskSettings();
  if (settingsTab === 'emails' && typeof AppModules.definicoes.loadEmailTemplates === 'function') AppModules.definicoes.loadEmailTemplates();
  if (settingsTab === 'fornecedores' && typeof AppModules.definicoes.loadFornecedores === 'function') AppModules.definicoes.loadFornecedores();
  if (window.lucide) lucide.createIcons();
}

// ── DEFINIÇÕES DA CONTA (pessoais) ──
// Mesma lógica das Definições: no computador uma coluna de secções ao lado; no
// telemóvel a lista e cada secção no ecrã inteiro (CSS: .settings-shell.is-section-open).
let contaTab = 'perfil';
let contaSectionOpen = false;

// Abre «Definições da conta», já numa secção (ou na lista, sem `tab`).
async function openConta(tab) {
  await showView('conta');
  if (tab) switchContaTab(tab);
}

function switchContaTab(tab, render = true) {
  contaTab = CONTA_TABS.includes(tab) ? tab : 'perfil';
  contaSectionOpen = true;
  applyContaTab();
  if (render) {
    const state = history.state || {};
    if (state.view !== 'conta' || state.contaTab !== contaTab || !state.section) {
      history.pushState({ view: 'conta', contaTab, section: true }, '', '/conta');
    }
    window.scrollTo({ top: 0, behavior: 'instant' });
    renderContaView();
  }
}

function openContaIndex() {
  if (history.state?.view === 'conta' && history.state.section) { history.back(); return; }
  contaSectionOpen = false;
  applyContaTab();
  window.scrollTo({ top: 0, behavior: 'instant' });
}

function applyContaTab() {
  const view = document.getElementById('view-conta');
  view.querySelectorAll('[data-conta-tab]').forEach(btn => btn.classList.toggle('active', btn.dataset.contaTab === contaTab));
  view.querySelectorAll('.settings-panel').forEach(panel => panel.classList.toggle('active', panel.id === 'conta-' + contaTab));
  view.querySelector('.settings-shell')?.classList.toggle('is-section-open', contaSectionOpen);
}

function renderContaView() {
  applyContaTab();
  const core = AppModules.core;
  const definicoes = AppModules.definicoes;
  if (contaTab === 'perfil') core.renderProfile();
  if (contaTab === 'seguranca') core.resetPasswordForm();
  if (contaTab === 'sessoes') core.loadSessions();
  if (contaTab === 'aparencia' && typeof definicoes.renderAppearance === 'function') definicoes.renderAppearance();
  if (contaTab === 'vistas' && typeof definicoes.renderViewPrefs === 'function') definicoes.renderViewPrefs();
  if (contaTab === 'push' && typeof definicoes.initPushSettings === 'function') definicoes.initPushSettings();
  if (contaTab === 'sobre' && typeof definicoes.renderAbout === 'function') definicoes.renderAbout();
  if (window.lucide) lucide.createIcons();
}

// ── ACCOMMODATIONS ──
// Serviços e taxas (preço do pequeno-almoço, taxa turística) entram no cálculo
// de qualquer reserva, por isso são lidos no arranque e não com a vista de
// Alojamentos. O editor da tabela vive em features/alojamentos/.
async function loadServicos() {
  // Só servem para calcular valores, que o funcionário não vê.
  if (!AppModules.core.canSeeMoney()) return;
  try {
    const res = await AppModules.core.apiGet('/api/accommodations/settings');
    AppModules.core.servicosData = res.data || AppModules.core.servicosData;
  } catch (e) { /* mantém os valores por omissão */ }
  if (typeof AppModules.alojamentos.renderServicos === 'function') AppModules.alojamentos.renderServicos();
}

async function loadAccommodations() {
  try {
    const data = await AppModules.core.apiGet('/api/accommodations');
    AppModules.core.accommodations = data.data || [];
    fillAccommodationControls();
    renderSidebarBrand();
    AppUI.refreshDropdowns(document);
    // A vista de Alojamentos só é redesenhada se já tiver sido aberta.
    if (typeof AppModules.alojamentos.renderAlojamentos === 'function') { AppModules.alojamentos.renderAlojamentos(); AppModules.alojamentos.initAlojDrag(); }
  } catch (e) {
    renderSidebarBrand();
    AppModules.core.toast('❌ Erro ao carregar alojamentos.', 'error');
  }
}

// ── MARCA NO TOPO DA BARRA LATERAL ──
// Ordem: logótipo da organização (Área do proprietário → Marca) → logótipo do
// alojamento principal (o primeiro sem alojamento-pai) → nome da organização.
function sidebarBrandInfo() {
  const core = AppModules.core;
  const user = core.currentUser || {};
  const name = (user.organization_name || '').trim() || 'Alojamento';
  const orgLogo = user.organization?.logo_url || user.organization_logo_url || '';
  const main = (core.accommodations || []).find(a => !a.parent_id);
  const logo = orgLogo || main?.logo_url || '';
  const src = logo ? (/^(https?:|data:)/.test(logo) ? logo : (core.API_BASE || '') + logo) : '';
  // Versão pequena (menu recolhido): o recorte quadrado do logótipo, se houver.
  const orgMark = user.organization?.logo_mark_url || '';
  const mark = orgLogo ? (orgMark ? (core.API_BASE || '') + orgMark : '') : (main ? core.logoMarkSrc?.(main) || '' : '');
  return { name, src, mark };
}

function renderSidebarBrand() {
  const id = document.getElementById('sb-brand-id');
  const mini = document.getElementById('sb-brand-mini');
  if (!id || !mini) return;
  const { name, src, mark } = sidebarBrandInfo();
  const esc = AppModules.core.escapeHtml;
  const initials = name.split(/\s+/).filter(w => w.length > 2 || /^[A-ZÀ-Ý]/.test(w) && w.length > 1).slice(0, 2).map(w => w[0]).join('').toUpperCase() || '?';
  const key = src + '|' + mark + '|' + name;
  if (id.dataset.brandKey === key) return;
  id.dataset.brandKey = key;
  id.innerHTML = src
    ? `<img class="sb-logo" src="${esc(src)}" alt="${esc(name)}">`
    : `<h1>${esc(name)}</h1><p>Gestão de Alojamento</p>`;
  mini.innerHTML = `<span class="sb-mini-mark${mark ? ' has-img' : ''}" title="${esc(name)}">${mark ? `<img src="${esc(mark)}" alt="">` : esc(initials)}</span>`;
  // Menu recolhido: sem recorte quadrado, só um logótipo quase quadrado cabe no
  // quadrado de 40px; um logótipo largo (ex.: 3:1) ficaria ilegível, por isso
  // ficam as iniciais.
  if (src && !mark) {
    const probe = new Image();
    probe.onload = () => {
      const ratio = probe.naturalWidth / (probe.naturalHeight || 1);
      if (id.dataset.brandKey === key && ratio > 0.7 && ratio < 1.4) { const m = mini.querySelector('.sb-mini-mark'); m.classList.add('has-img'); m.innerHTML = `<img src="${esc(src)}" alt="">`; }
    };
    probe.src = src;
  }
  // Se o logótipo não carregar, volta ao nome em texto.
  id.querySelector('img')?.addEventListener('error', () => {
    id.innerHTML = `<h1>${esc(name)}</h1><p>Gestão de Alojamento</p>`;
    mini.innerHTML = `<span class="sb-mini-mark" title="${esc(name)}">${esc(initials)}</span>`;
  }, { once: true });
}

// Os seletores de alojamento de cada vista. As vistas chegam depois do
// arranque (domain/features.js), por isso também se preenchem ao chegar.
function fillAccommodationControls(root = document) {
  ['f-aloj', 'filter-suite', 'cal-suite-filter', 'eventos-list-acc-filter', 'evento-accommodation'].forEach(id => {
    const el = root.querySelector('#' + id);
    if (!el) return;
    const isFilter = id !== 'f-aloj' && id !== 'evento-accommodation';
    const kept = el.multiple ? Array.from(el.selectedOptions).map(o => o.value).filter(Boolean) : [el.value];
    el.innerHTML = isFilter && !el.multiple
      ? `<option value="">${id === 'eventos-list-acc-filter' ? 'Todos os alojamentos' : 'Todas as suites'}</option>`
      : (id === 'evento-accommodation' ? '<option value="">Sem alojamento</option>' : '');
    const frag = document.createDocumentFragment();
    AppModules.core.accommodations.forEach(a => {
      const opt = document.createElement('option');
      opt.value = a.id;
      opt.textContent = a.name;
      frag.appendChild(opt);
    });
    el.appendChild(frag);
    if (el.multiple) [...el.options].forEach(o => { o.selected = kept.includes(o.value); });
    else if (isFilter && kept[0] && [...el.options].some(o => o.value === kept[0])) el.value = kept[0];
  });
}

// ── SIDEBAR MOBILE ──
function toggleSidebar() {
  if (window.matchMedia('(max-width: 767px), (max-height: 500px) and (orientation: landscape)').matches) {
    openSideDrawer();
    return;
  }
  const sidebar = document.querySelector('.sidebar');
  const overlay = document.getElementById('sidebar-overlay');
  const open = sidebar.classList.toggle('sidebar-open');
  if (overlay) overlay.classList.toggle('active', open);
}

function toggleSidebarCollapse() {
  const layout = document.querySelector('.layout');
  const collapsed = layout.classList.toggle('sb-collapsed');
  localStorage.setItem('sbCollapsed', collapsed ? '1' : '0');
  const icon = document.querySelector('.sb-collapse-btn i[data-lucide]');
  if (icon) {
    icon.setAttribute('data-lucide', collapsed ? 'panel-left-open' : 'panel-left-close');
    if (window.lucide) lucide.createIcons();
  }
}

// ── GMAIL ──
const GMAIL_OWNER_NOTE = 'Só o proprietário pode ligar ou desligar o Gmail.';
async function loadGmailStatus() {
  try {
    const res = await AppModules.core.apiGet('/auth/google-email/status');
    const d = res?.data ?? res;
    const connected = d.connected ?? false;
    const email = d.email || '';

    const badge = document.getElementById('gmail-badge');
    if (badge) badge.innerHTML = connected
      ? `<span class="dot dot-green"></span> Ligado${email ? ' — ' + email : ''}`
      : '<span class="dot dot-red"></span> Desligado';

    const connectBtn    = document.getElementById('gmail-connect-btn');
    const disconnectBtn = document.getElementById('gmail-disconnect-btn');
    const testBtn       = document.getElementById('gmail-test-btn');
    // Ligar e desligar é do proprietário (data-owner-only); o gestor vê a nota.
    if (connectBtn)    connectBtn.style.display    = connected ? 'none' : '';
    if (disconnectBtn) disconnectBtn.style.display = connected ? ''     : 'none';
    if (testBtn)       testBtn.style.display       = connected ? ''     : 'none';
  } catch (e) {}
}

function connectGmail() {
  const popup = window.open(AppModules.core.API_BASE + '/auth/google-email', '_blank', 'width=600,height=700');
  AppModules.core.toast('📧 Janela de autorização aberta...', 'info');
  const poll = setInterval(async () => {
    if (!popup || popup.closed) {
      clearInterval(poll);
      await new Promise(r => setTimeout(r, 1000));
      await loadGmailStatus();
      AppModules.core.toast('📧 Gmail ligado!', 'success');
    }
  }, 500);
}

async function disconnectGmail() {
  try {
    const res = await fetch(AppModules.core.API_BASE + '/auth/google-email', { method: 'DELETE', credentials: 'include' });
    const data = await res.json();
    if (data.success) {
      AppModules.core.toast('📧 Gmail desligado.', 'info');
      await loadGmailStatus();
    } else {
      AppModules.core.toast('❌ Erro ao desligar Gmail.', 'error');
    }
  } catch {
    AppModules.core.toast('❌ Erro de ligação.', 'error');
  }
}

async function testGmail() {
  const btn = document.getElementById('gmail-test-btn');
  AppUI.setButtonLoading(btn, true, 'A enviar...');
  try {
    const res = await AppModules.core.apiPost('/auth/google-email/test', {});
    if (res.success) {
      AppModules.core.toast('✅ Email de teste enviado para a conta ligada.', 'success');
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao enviar.'), 'error');
      if (res.needs_reauth) await loadGmailStatus();
    }
  } catch (err) {
    const payload = err?.payload;
    const semAcesso = payload?.needs_reauth && AppModules.core.currentUser?.role !== 'owner';
    AppModules.core.toast('❌ ' + (semAcesso ? `A ligação ao Gmail expirou. ${GMAIL_OWNER_NOTE}` : payload?.error || err?.message || 'Erro de ligação.'), 'error');
    if (payload?.needs_reauth) await loadGmailStatus();
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// ── GOOGLE TASKS ──
async function loadGoogleTasksStatus() {
  try {
    const [authRes, statsRes] = await Promise.all([
      AppModules.core.apiGet('/auth/google-tasks/status'),
      AppModules.core.apiGet('/api/tasks/status').catch(() => ({ data: {} })),
    ]);
    const info  = authRes?.data  ?? authRes;
    const stats = statsRes?.data ?? {};
    const connected = info.connected ?? false;

    const badge = document.getElementById('gtasks-badge');
    if (badge) badge.innerHTML = connected
      ? `<span class="dot dot-green"></span> Ligado${info.email ? ' — ' + info.email : ''}`
      : '<span class="dot dot-red"></span> Desligado';

    const el = id => document.getElementById(id);
    if (el('gtasks-connect-btn'))    el('gtasks-connect-btn').style.display    = connected ? 'none' : '';
    if (el('gtasks-disconnect-btn')) el('gtasks-disconnect-btn').style.display = connected ? ''     : 'none';
    if (el('gtasks-sync-btn'))       el('gtasks-sync-btn').style.display       = connected ? ''     : 'none';
    if (el('gtasks-clean-btn'))      el('gtasks-clean-btn').style.display      = connected ? ''     : 'none';

    const statsRow = el('gtasks-stats-row');
    if (statsRow) {
      statsRow.style.display = connected ? '' : 'none';
      if (connected) {
        if (el('gtasks-synced'))  el('gtasks-synced').textContent  = stats.synced  ?? 0;
        if (el('gtasks-pending')) el('gtasks-pending').textContent = stats.pending ?? 0;
      }
    }
  } catch (e) {}
}

function connectGoogleTasks() {
  const popup = window.open(AppModules.core.API_BASE + '/auth/google-tasks', '_blank', 'width=600,height=700');
  AppModules.core.toast('✅ Janela de autorização aberta...', 'info');
  const poll = setInterval(async () => {
    if (!popup || popup.closed) {
      clearInterval(poll);
      await new Promise(r => setTimeout(r, 1000));
      await loadGoogleTasksStatus();
      AppModules.core.toast('✅ Google Tasks ligado!', 'success');
    }
  }, 500);
}

async function disconnectGoogleTasks() {
  try {
    const res = await fetch(AppModules.core.API_BASE + '/auth/google-tasks', { method: 'DELETE', credentials: 'include' });
    const data = await res.json();
    if (data.success) {
      AppModules.core.toast('Google Tasks desligado.', 'info');
      await loadGoogleTasksStatus();
    } else {
      AppModules.core.toast(data.error || 'Erro ao desligar Google Tasks.', 'error');
    }
  } catch {
    AppModules.core.toast('❌ Erro ao desligar.', 'error');
  }
}

async function syncGoogleTasks() {
  const btn = document.getElementById('gtasks-sync-btn');
  AppUI.setButtonLoading(btn, true, 'A sincronizar...');
  try {
    const res = await AppModules.core.apiPost('/api/tasks/sync', {});
    if (res.success) {
      const d = res.data;
      AppModules.core.toast(`✅ Tasks sincronizadas: ${d.created} criadas, ${d.updated} atualizadas, ${d.imported || 0} alterações recebidas, ${d.deleted || 0} apagadas${d.errors ? ', ' + d.errors + ' erros' : ''}.`, 'success');
      await loadGoogleTasksStatus();
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao sincronizar.'), 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ ' + (e?.payload?.error || e?.message || 'Erro de ligação.'), 'error');
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// Pré-visualização obrigatória: o servidor só apaga se o número confirmado
// coincidir com o que encontra nesse momento.
async function previewDuplicates(url, btn, noun) {
  AppUI.setButtonLoading(btn, true, 'A procurar...');
  try {
    const preview = await AppModules.core.apiPost(url, {});
    if (!preview.count) { AppModules.core.toast('✅ Sem duplicados.', 'success'); return null; }
    const lines = (preview.sample || []).map(item => `• ${String(item.start || '').slice(0, 10)} — ${item.summary || item.title || ''}`).join('\n');
    const more = preview.count > (preview.sample || []).length ? '\n…' : '';
    return (await AppModules.core.confirmar(`${preview.count} duplicado(s) de ${noun} da app:\n\n${lines}${more}\n\nApagar estes duplicados? Fica sempre uma cópia de cada.`)) ? preview.count : null;
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// Remove tarefas duplicadas no Google Tasks (órfãos deixados pelo bug antigo de sincronização).
async function cleanGtasksDuplicates() {
  const btn = document.getElementById('gtasks-clean-btn');
  try {
    const expected = await previewDuplicates('/api/tasks/clean-duplicates', btn, 'tarefas');
    if (expected == null) return;
    AppUI.setButtonLoading(btn, true, 'A limpar...');
    const res = await AppModules.core.apiPost('/api/tasks/clean-duplicates', { confirm: true, expected });
    if (res.success) {
      AppModules.core.toast(res.deleted > 0
        ? `✅ ${res.deleted} tarefa(s) duplicada(s) removida(s).`
        : '✅ Não foram encontradas duplicadas.', 'success');
      await loadGoogleTasksStatus();
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao limpar duplicados.'), 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ ' + (e?.payload?.error || 'Erro de ligação.'), 'error');
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// ── GOOGLE CALENDAR ──
async function loadCalendarStatus() {
  try {
    const [statusPayload, settingsPayload] = await Promise.all([
      AppModules.core.apiGet('/api/calendar/status'),
      AppModules.core.apiGet('/api/calendar/settings').catch(() => ({ data: {} })),
    ]);
    const d = statusPayload?.data ?? statusPayload;
    const s = settingsPayload?.data ?? {};
    const connected = d.connected ?? false;

    const badge = document.getElementById('gcal-badge');
    if (badge) badge.innerHTML = connected
      ? '<span class="dot dot-green"></span> Ligado'
      : '<span class="dot dot-red"></span> Desligado';

    const el = id => document.getElementById(id);
    if (el('sync-total'))   el('sync-total').textContent   = d.total      ?? 0;
    if (el('sync-ok'))      el('sync-ok').textContent      = d.inCalendar ?? 0;
    // Fila durável: alterações e remoções ainda não confirmadas pelo Google.
    if (el('sync-removed')) {
      el('sync-removed').textContent = d.queue?.pending ?? 0;
      el('sync-removed').title = d.queue?.failing ? `${d.queue.failing} com falhas; nova tentativa automática.` : '';
    }

    const calToggle = el('gcal-sync-calendar-toggle');
    if (calToggle) calToggle.checked = s.syncCalendar ?? false;
    const tasksToggle = el('gcal-sync-tasks-toggle');
    if (tasksToggle) tasksToggle.checked = s.syncTasks ?? false;

    const tasksStat = el('gcal-tasks-stat');
    if (tasksStat) {
      if (s.syncCalendar && d.tasksInCalendar != null) {
        tasksStat.textContent = `${d.tasksInCalendar} eventos no Google Calendar`;
        tasksStat.style.display = '';
      } else {
        tasksStat.style.display = 'none';
      }
    }

    const connectBtn    = el('gcal-connect-btn');
    const disconnectBtn = el('gcal-disconnect-btn');
    const syncBtn       = el('gcal-sync-btn');
    const cleanBtn      = el('gcal-clean-btn');
    if (connectBtn)    connectBtn.style.display    = connected ? 'none'         : '';
    if (disconnectBtn) disconnectBtn.style.display = connected ? ''             : 'none';
    if (syncBtn)       syncBtn.style.display       = connected ? 'inline-flex'  : 'none';
    if (cleanBtn)      cleanBtn.style.display      = connected ? 'inline-flex'  : 'none';
  } catch (e) {}
}

async function saveGcalSyncSettings() {
  const calToggle = document.getElementById('gcal-sync-calendar-toggle');
  const tasksToggle = document.getElementById('gcal-sync-tasks-toggle');
  if (!calToggle && !tasksToggle) return;
  try {
    await AppModules.core.apiPost('/api/calendar/settings', {
      syncCalendar: calToggle ? calToggle.checked : undefined,
      syncTasks: tasksToggle ? tasksToggle.checked : undefined,
    });
    if ((calToggle && calToggle.checked) || (tasksToggle && tasksToggle.checked)) {
      await syncAllGcal();
    } else {
      await loadCalendarStatus();
    }
  } catch {
    AppModules.core.toast('❌ Erro ao guardar definição.', 'error');
  }
}

function connectGcal() {
  const popup = window.open(AppModules.core.API_BASE + '/auth/google', '_blank', 'width=600,height=700');
  AppModules.core.toast('🗓 Janela de autorização aberta...', 'info');
  const poll = setInterval(async () => {
    if (!popup || popup.closed) {
      clearInterval(poll);
      await new Promise(r => setTimeout(r, 1000));
      await loadCalendarStatus();
      AppModules.core.toast('🗓 Google Calendar ligado!', 'success');
    }
  }, 500);
}

async function disconnectGcal() {
  try {
    const res = await fetch(AppModules.core.API_BASE + '/auth/google', { method: 'DELETE', credentials: 'include' });
    const data = await res.json();
    if (data.success) {
      AppModules.core.toast('🗓 Google Calendar desligado.', 'info');
      await loadCalendarStatus();
    } else {
      AppModules.core.toast('❌ Erro ao desligar.', 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ Erro de ligação.', 'error');
  }
}

async function syncAllGcal() {
  const btn = document.getElementById('gcal-sync-btn');
  AppUI.setButtonLoading(btn, true, 'A sincronizar...');
  try {
    const res = await AppModules.core.apiPost('/api/calendar/sync-all', {});
    if (res.success) {
      const d = res.data;
      const taskInfo = d.syncTasks ? ` · Tarefas: ${d.taskCreated} criadas, ${d.taskUpdated} atualizadas${d.taskErrors ? ', ' + d.taskErrors + ' erros' : ''}` : '';
      const calInfo = d.calendarsCreated ? ` · ${d.calendarsCreated} calendário(s) de alojamento criado(s)` : '';
      AppModules.core.toast(`✅ Sincronização completa: ${d.created} criados, ${d.updated} atualizados${d.skipped ? ', ' + d.skipped + ' já ligados a outro membro' : ''}${d.errors ? ', ' + d.errors + ' erros' : ''}${calInfo}${taskInfo}.`, 'success');
      await loadCalendarStatus();
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao sincronizar.'), 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ Erro de ligação.', 'error');
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// Remove eventos duplicados no Google (órfãos deixados pelo bug antigo de sincronização).
// Não mexe em eventos pessoais: só eventos com o ícone da app.
async function cleanGcalDuplicates() {
  const btn = document.getElementById('gcal-clean-btn');
  try {
    const expected = await previewDuplicates('/api/calendar/clean-duplicates', btn, 'eventos');
    if (expected == null) return;
    AppUI.setButtonLoading(btn, true, 'A limpar...');
    const res = await AppModules.core.apiPost('/api/calendar/clean-duplicates', { confirm: true, expected });
    if (res.success) {
      AppModules.core.toast(res.deleted > 0
        ? `✅ ${res.deleted} evento(s) duplicado(s) removido(s).`
        : '✅ Não foram encontrados duplicados.', 'success');
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao limpar duplicados.'), 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ ' + (e?.payload?.error || 'Erro de ligação.'), 'error');
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// ── INIT ──
let appEventsBound = false;
async function initApp() {
  if (!appEventsBound) {
  appEventsBound = true;
  // Os inputs de ficheiro da capa e da galeria vivem na ficha do alojamento,
  // que só carrega depois: são tratados em features/alojamentos/galeria.js.
  }
  AppUI.enhanceSelects(document);
  await loadAccommodations();
  loadCalendarStatus();
  loadServicos();
  if (window.lucide) lucide.createIcons();
  if (localStorage.getItem('sbCollapsed') === '1') {
    const layout = document.querySelector('.layout');
    // Sem animação ao arrancar: o estado guardado aplica-se de imediato.
    layout.classList.add('sb-no-anim', 'sb-collapsed');
    requestAnimationFrame(() => requestAnimationFrame(() => layout.classList.remove('sb-no-anim')));
    const icon = document.querySelector('.sb-collapse-btn i[data-lucide]');
    if (icon) { icon.setAttribute('data-lucide', 'panel-left-open'); if (window.lucide) lucide.createIcons(); }
  }

  let pathView = viewFromPath(window.location.pathname);
  if (pathView === 'gcal') { settingsTab = 'gcal'; pathView = 'definicoes'; }
  // Deep-link /reservas?reserva=<id>: limpar o estado ANTES do showView — após
  // F5 o history.state ainda traz `reservaDetail` e o showReservasList interno
  // faria history.back() indevido. A entrada base fica a lista.
  const deepId = new URLSearchParams(window.location.search).get('reserva');
  if (deepId && pathView === 'reservas') history.replaceState({ view: 'reservas' }, '', '/reservas');
  // Ecrã inicial da conta: só quando se entra pela raiz, uma vez por sessão.
  let startView = VIEW_TITLES[pathView] ? pathView : 'dashboard';
  if (startView === 'dashboard' && !deepId && window.location.pathname.replace(/\/+$/, '') === '') {
    const home = AppModules.core.homeViewDefault();
    if (home && home !== 'dashboard' && VIEW_TITLES[home]) {
      startView = home;
      history.replaceState({ view: home }, '', '/' + home);
    }
  }
  // Área do proprietário: /equipa (antigo) abre a Equipa; o email da
  // transferência de propriedade traz ?transferencia=<token>.
  if (pathView === 'proprietario' || pathView === 'equipa') {
    const params = new URLSearchParams(window.location.search);
    if (pathView === 'equipa' || params.has('transferencia')) history.replaceState({ view: 'proprietario' }, '', '/proprietario');
    await AppModules.proprietario.open(pathView === 'equipa' ? 'equipa' : params.get('seccao'), { push: false, token: params.get('transferencia') });
  } else await showView(startView, false);
  if (deepId && pathView === 'reservas' && typeof AppModules.reservas.showDetail === 'function') AppModules.reservas.showDetail(deepId);
  if (window.AppDatePicker) {
    // Os campos type=date são ligados automaticamente (enhanceAll + observer no
    // date-picker.js); intervalos via data-dp-range-end e nascimentos via
    // data-dp-birthdate. Só falta o f-nascimento — input de texto com máscara.
    AppDatePicker.attach(document.getElementById('f-nascimento'), { isBirthDate: true });
    AppDatePicker.enhanceAll();
  }

  // Restore list filters that can't be recovered from URL alone.
  if (pathView === 'alojamentos' || pathView === 'reservas') {
    const sv = (id, key) => { const el = document.getElementById(id); if (el && !el.value) el.value = AppModules.core.SS.get(key, ''); };
    sv('aloj-search', 'aloj:q'); sv('aloj-filter-type', 'aloj:type'); sv('aloj-filter-link', 'aloj:link');
  }
}

// Backoffice sem zoom de pinça. O Android respeita o maximum-scale do
// viewport; o Safari do iPhone ignora-o e só deixa de ampliar se o gesto for
// cancelado. O duplo toque está desligado no CSS (touch-action).
['gesturestart', 'gesturechange'].forEach(type => document.addEventListener(type, event => event.preventDefault(), { passive: false }));

// Um único controlo para o documento, listas e formulários com scroll próprio.
function initMobileBackToTop() {
  const button = document.getElementById('mobile-back-to-top');
  const main = document.getElementById('main-content');
  const layout = document.getElementById('app-layout');
  if (!button || !main || !layout) return;
  const mobile = window.matchMedia('(max-width: 767px), (max-height: 500px) and (orientation: landscape)');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const scrollers = new Set([document.scrollingElement, main]);
  let frame = 0;
  let target = null;
  let scope = main;
  const visible = element => element?.isConnected && element.getClientRects().length > 0 &&
    !element.closest('[hidden], [inert], [aria-hidden="true"]');

  function update() {
    frame = 0;
    target = null;
    button.hidden = true;
    if (!mobile.matches || !layout.getClientRects().length) return;
    // Menus/folhas temporárias não devem mostrar o atalho da página por trás.
    if (document.querySelector('.side-drawer.open, .m-sheet-open, .precos-sheet-open')) return;
    const dialogs = Array.from(document.querySelectorAll('.modal-bg[aria-hidden="false"], .image-lightbox[aria-hidden="false"]'));
    const dialog = dialogs.reverse().find(visible);
    scope = dialog || main;
    // Dentro de um diálogo, participa no mesmo foco e não fica inert.
    const host = dialog || document.body;
    if (button.parentElement !== host) {
      host.appendChild(button);
      button.inert = false;
    }
    for (const element of Array.from(scrollers).reverse()) {
      if (!element?.isConnected) { scrollers.delete(element); continue; }
      const isDocument = element === document.scrollingElement;
      if (isDocument ? Boolean(dialog) : (!scope.contains(element) || !visible(element))) continue;
      if (element.scrollTop < 240 || element.scrollHeight <= element.clientHeight) continue;
      if (!isDocument) {
        const rect = element.getBoundingClientRect();
        if (rect.bottom <= 0 || rect.top >= window.innerHeight) continue;
      }
      target = element;
      break;
    }
    if (!target) return;
    const header = document.querySelector('.topbar');
    button.style.setProperty('--back-to-top-header', `${header?.getBoundingClientRect().height || 0}px`);
    button.hidden = false;
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(update);
  }
  document.addEventListener('scroll', event => {
    const element = event.target === document ? document.scrollingElement : event.target;
    // Scroll de inputs ou de opções de um seletor não é navegação na página.
    if (!(element instanceof Element) || element.closest('textarea, input, select, .app-select-menu, .side-drawer')) return;
    scrollers.delete(element);
    scrollers.add(element);
    schedule();
  }, { capture: true, passive: true });
  button.addEventListener('click', () => {
    update();
    if (!target) return;
    const behavior = reducedMotion.matches ? 'instant' : 'smooth';
    let element = target;
    while (element) {
      if (element.scrollTop > 0) element.scrollTo({ top: 0, left: element.scrollLeft, behavior });
      if (element === scope || element === document.scrollingElement) break;
      element = element.parentElement;
    }
  });
  // Mudanças de vista, fecho de diálogos e conteúdo carregado sem scroll.
  const observer = new MutationObserver(records => {
    if (records.some(record => !button.contains(record.target) &&
      (record.type !== 'childList' || [...record.addedNodes, ...record.removedNodes].some(node => node !== button)))) schedule();
  });
  observer.observe(document.body, { subtree: true, childList: true, attributes: true,
    attributeFilter: ['class', 'style', 'hidden', 'aria-hidden', 'inert'] });
  mobile.addEventListener('change', schedule);
  window.addEventListener('resize', schedule, { passive: true });
  schedule();
}
initMobileBackToTop();

document.documentElement.setAttribute('data-theme', 'light');
localStorage.removeItem('sp-theme');
AppModules.core.boot();

/* ── PWA: Service Worker — obrigatório para notificações push ──
   O SW usa network-first para assets locais, portanto JS/CSS ficam
   frescos após deploy; caches antigas são limpas no `activate` do SW. */
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/service-worker.js')
      .catch(() => {});
  });
  // Navegação pedida pelo SW (clique numa notificação push com a app já aberta)
  navigator.serviceWorker.addEventListener('message', (e) => {
    if (e.data?.type === 'sp-navigate' && e.data.url) handleDeepLinkUrl(e.data.url);
  });
}

AppActions.register({
  "settings-open-index": () => openSettingsIndex(),
  "conta-open": () => { AppModules.core.closeSideDrawer(); return openConta(); },
  "conta-open-tab": (el, event, args) => switchContaTab(args[0]),
  "conta-open-index": () => openContaIndex(),
  // A Área do proprietário é de outra funcionalidade: só existe quando já foi carregada.
  "conta-open-proprietario": () => { AppModules.core.closeSideDrawer(); return AppModules['proprietario']?.open?.(); },
}, "click");

})();
