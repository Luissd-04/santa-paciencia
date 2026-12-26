// Estado privado; interface partilhada em AppModules.core.
(() => {
AppModules.define('core', {
  closeManualNotificationModal: { get: () => closeManualNotificationModal },
  initExportReminderControls: { get: () => initExportReminderControls },
  loadAutoTaskSettings: { get: () => loadAutoTaskSettings },
  loadNotifications: { get: () => loadNotifications },
  openManualNotificationModal: { get: () => openManualNotificationModal },
  renderNotificationsPage: { get: () => renderNotificationsPage },
  notifActionsHtml: { get: () => notifActionsHtml },
  saveAutoTaskSettings: { get: () => saveAutoTaskSettings },
  saveManualNotification: { get: () => saveManualNotification },
  setExportReminder: { get: () => setExportReminder },
  startNotifPolling: { get: () => startNotifPolling },
  toggleNotif: { get: () => toggleNotif },
});

let _notifications = [];
let _notifOpen = false;
let _notifTimer = null;

const NOTIF_PRIORITY_ORDER = { high: 0, medium: 1, low: 2 };
const EXPORT_REMINDER_DEFS = {
  alojamentos_xls: { label: 'Alojamentos XLS', action: 'exportAlojamentosXLS' },
  alojamentos_pdf: { label: 'Alojamentos PDF', action: 'exportAlojamentosPDF' },
  reservas_xls: { label: 'Reservas XLS', action: 'exportReservasXLS' },
  reservas_pdf: { label: 'Reservas PDF', action: 'exportReservasPDF' },
  hospedes_xls: { label: 'Hóspedes XLS', action: 'exportHospedesXLS' },
  hospedes_pdf: { label: 'Hóspedes PDF', action: 'exportHospedesPDF' },
  cliente_zip: { label: 'Dados do cliente ZIP', action: 'exportDB' },
};
const AUTO_TASK_SETTING_FIELDS = ['breakfast', 'cleaning', 'checkin', 'checkout'];

function exportReminderStorageKey() {
  return `sp:export-reminders:${AppModules.core.currentUser?.organization_id || 'default'}`;
}

function getExportReminders() {
  try {
    const raw = localStorage.getItem(exportReminderStorageKey());
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveExportReminders(reminders) {
  try { localStorage.setItem(exportReminderStorageKey(), JSON.stringify(reminders || {})); } catch {}
}

function nextExportReminderDate(days) {
  return new Date(Date.now() + Number(days) * 86400000).toISOString();
}

function setExportReminder(key, value) {
  const reminders = getExportReminders();
  const days = Number(value);
  if (!EXPORT_REMINDER_DEFS[key]) return;

  if (!days) {
    delete reminders[key];
    AppModules.core.toast('🔕 Lembrete de exportação desligado.', 'success');
  } else {
    reminders[key] = {
      interval_days: days,
      next_due_at: nextExportReminderDate(days),
      updated_at: new Date().toISOString()
    };
    AppModules.core.toast(`🔔 Lembrete ativado a cada ${days === 30 ? '1 mês' : days + ' dias'}.`, 'success');
  }

  saveExportReminders(reminders);
  initExportReminderControls();
  loadNotifications();
}

function initExportReminderControls() {
  const reminders = getExportReminders();
  document.querySelectorAll('[data-export-reminder]').forEach(select => {
    const item = reminders[select.dataset.exportReminder];
    select.value = item?.interval_days ? String(item.interval_days) : '';
  });
  // Os controlos vivem nas Definições (listas) e na Área do proprietário (cópia completa).
  for (const id of ['settings-database', 'prop-panel-dados']) {
    const box = document.getElementById(id);
    if (box) AppUI.refreshDropdowns(box);
  }
}

function getExportReminderNotifications() {
  const reminders = getExportReminders();
  const now = Date.now();
  return Object.entries(reminders)
    // O lembrete fica no aparelho: o de alojamentos e o da cópia são da gestão.
    .filter(([key]) => AppModules.core.canManage() || /^(reservas|hospedes)_/.test(key))
    .filter(([key, item]) => EXPORT_REMINDER_DEFS[key] && item?.interval_days && Date.parse(item.next_due_at || 0) <= now)
    .map(([key, item]) => ({
      type: 'export_reminder',
      priority: 'medium',
      icon: 'download',
      title: 'Exportação recomendada',
      subtitle: `${EXPORT_REMINDER_DEFS[key].label} · a cada ${Number(item.interval_days) === 30 ? '1 mês' : item.interval_days + ' dias'}`,
      export_key: key,
      due_at: item.next_due_at,
    }));
}

function completeExportReminder(key, message) {
  const reminders = getExportReminders();
  const item = reminders[key];
  if (!item?.interval_days) return;
  reminders[key] = {
    ...item,
    next_due_at: nextExportReminderDate(item.interval_days),
    last_answered_at: new Date().toISOString()
  };
  saveExportReminders(reminders);
  if (message) AppModules.core.toast(message, 'success');
  loadNotifications();
}

function approveExportReminder(key) {
  const def = EXPORT_REMINDER_DEFS[key];
  if (!def || typeof window[def.action] !== 'function') {
    AppModules.core.toast('❌ Exportação indisponível.', 'error');
    return;
  }
  window[def.action]();
  completeExportReminder(key, '✅ Exportação iniciada. Próximo lembrete agendado.');
}

function refuseExportReminder(key) {
  completeExportReminder(key, 'Lembrete recusado. Voltamos a avisar no próximo ciclo.');
}

async function loadNotifications() {
  try {
    const data = await AppModules.core.apiGet('/api/reservations/notifications');
    _notifications = [...(data?.data?.notifications || []), ...getExportReminderNotifications()].sort(
      (a, b) => NOTIF_PRIORITY_ORDER[a.priority] - NOTIF_PRIORITY_ORDER[b.priority]
    );
    announceNewNotifications(_notifications);
  } catch (_) {
    _notifications = getExportReminderNotifications();
  }
  renderNotifBadge();
  if (_notifOpen) renderNotifDropdown();
  // E a folha do sino (V2).
  if (document.getElementById('view-notificacoes')?.classList.contains('active') || document.getElementById('v2-sino')) renderNotificationsPage();
}

function renderNotifBadge() {
  const badge = document.getElementById('notif-badge');
  // Conta só as por ler (lidas na página de Notificações da V2).
  const count = _notifications.filter(n => !n.read).length;
  if (!badge) return;
  badge.textContent = count > 9 ? '9+' : String(count);
  badge.style.display = count > 0 ? '' : 'none';

  const bell = badge.closest('.notif-bell');
  const hasHigh = _notifications.some(n => n.priority === 'high');
  if (bell) bell.classList.toggle('notif-bell--urgent', hasHigh);
}

// Cada aviso do SIBA abre a página com o filtro certo (siba/pagina.js).
const SIBA_FILTERS = { siba_overdue: 'prazo', siba_due: 'prazo', siba_rejected: 'recusados', siba_uncertain: 'confirmar', siba_review: 'alterados' };

function notificationClickAttr(n) {
  if (n.type === 'export_reminder') return "data-on-click=\"notifications-close-notif-0782c93\"";
  // Configuração por terminar não tem reserva: abre o alojamento.
  if (n.type === 'ownership_transfer') return `${AppActions.attrs("click", "notifications-open-ownership", [])}`;
  if (n.type === 'config_incomplete' || n.type === 'email_held') return `${AppActions.attrs("click", "notifications-open-accommodation", [String(n.accommodation_id ?? ''), String(n.settings_tab ?? '')])}`;
  if (SIBA_FILTERS[n.type]) return `${AppActions.attrs("click", "notifications-open-siba", [n.type])}`;
  return `${AppActions.attrs("click", "notifications-notif-go-to-0365e4e", [String((n.reservation_id) ?? '')])}`;
}

function toggleNotif(e) {
  e.stopPropagation();
  _notifOpen = !_notifOpen;
  const dropdown = document.getElementById('notif-dropdown');
  if (!dropdown) return;
  if (_notifOpen) {
    renderNotifDropdown();
    // Ao abrir pede de novo: os avisos em direto cobrem quase tudo, isto
    // cobre uma ligação que tenha caído sem se notar (era o «Atualizar»).
    loadNotifications();
    dropdown.style.display = '';
    requestAnimationFrame(() => dropdown.classList.add('open'));
  } else {
    closeNotif();
  }
}

function closeNotif() {
  _notifOpen = false;
  const dropdown = document.getElementById('notif-dropdown');
  if (!dropdown) return;
  dropdown.classList.remove('open');
  setTimeout(() => { if (!_notifOpen) dropdown.style.display = 'none'; }, 200);
}

// ── Som de avisos novos ──
// Toca quando chega ao sino um aviso que ainda lá não estava, com a app aberta
// (com a app fechada avisa a notificação push). Cada aparelho escolhe se quer
// som. O iPhone só deixa tocar depois de um toque na app e não toca em
// silêncio. As chaves vistas ficam na sessão: recarregar a página não toca.
const NOTIF_SOUND_KEY = 'sp:notif-sound';
let _notifAudio = null;
let _seenNotifKeys = null; // null até à primeira carga desta sessão

function notifSoundOn() {
  try { return localStorage.getItem(NOTIF_SOUND_KEY) !== 'off'; } catch { return true; }
}

function toggleNotifSound() {
  const on = !notifSoundOn();
  try { localStorage.setItem(NOTIF_SOUND_KEY, on ? 'on' : 'off'); } catch {}
  renderNotifDropdown();
  if (on) playNotifSound();
}

function notifSoundButtonHtml() {
  const on = notifSoundOn();
  return `<button type="button" class="notif-sound" aria-pressed="${on}" title="${on ? 'Som dos avisos ligado' : 'Som dos avisos desligado'}"
    aria-label="Som dos avisos" data-on-click="notifications-toggle-sound"><i data-lucide="${on ? 'volume-2' : 'volume-x'}" style="width:15px;height:15px;"></i></button>`;
}

// O contexto de áudio tem de nascer (ou retomar) dentro de um toque.
function unlockNotifAudio() {
  const Ctx = window.AudioContext || window.webkitAudioContext;
  if (!Ctx) return;
  try {
    _notifAudio = _notifAudio || new Ctx();
    if (_notifAudio.state === 'suspended') _notifAudio.resume().catch(() => {});
  } catch { _notifAudio = null; }
}
['pointerdown', 'keydown'].forEach(type => document.addEventListener(type, unlockNotifAudio, { capture: true, passive: true }));

// Duas notas curtas, geradas no browser (sem ficheiro de som).
function playNotifSound() {
  if (!_notifAudio || _notifAudio.state !== 'running') return;
  const now = _notifAudio.currentTime;
  [[880, 0], [1320, 0.13]].forEach(([freq, delay]) => {
    const osc = _notifAudio.createOscillator();
    const gain = _notifAudio.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.setValueAtTime(0.0001, now + delay);
    gain.gain.exponentialRampToValueAtTime(0.25, now + delay + 0.02);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.28);
    osc.connect(gain).connect(_notifAudio.destination);
    osc.start(now + delay);
    osc.stop(now + delay + 0.3);
  });
}

const notifKey = n => [n.type, n.reservation_id || '', n.event_id || '', n.template_slug || '', n.reservation_id ? '' : (n.accommodation_id || '')].join('|');
const seenNotifStorageKey = () => `sp:notif-seen:${AppModules.core.currentUser?.id || ''}:${AppModules.core.currentUser?.organization_id || ''}`;

function announceNewNotifications(list) {
  const keys = new Set(list.map(notifKey));
  if (_seenNotifKeys === null) {
    let stored = null;
    try { stored = JSON.parse(sessionStorage.getItem(seenNotifStorageKey()) || 'null'); } catch {}
    _seenNotifKeys = Array.isArray(stored) ? new Set(stored) : keys;
  }
  const fresh = [...keys].some(key => !_seenNotifKeys.has(key));
  _seenNotifKeys = keys;
  try { sessionStorage.setItem(seenNotifStorageKey(), JSON.stringify([...keys])); } catch {}
  if (fresh && notifSoundOn()) playNotifSound();
}

function renderNotifDropdown() {
  const dropdown = document.getElementById('notif-dropdown');
  if (!dropdown) return;

  if (_notifications.length === 0) {
    dropdown.innerHTML = `
      <div class="notif-header"><span>Notificações</span>${notifSoundButtonHtml()}</div>
      <div class="notif-empty">
        <i data-lucide="bell-off" style="width:28px;height:28px;opacity:.3;"></i>
        <span>Sem notificações de momento</span>
      </div>`;
    if (window.lucide) lucide.createIcons();
    return;
  }

  const icons = {
    'log-in': 'log-in', 'log-out': 'log-out',
    'calendar-clock': 'calendar-clock', 'circle-alert': 'circle-alert', 'clock': 'clock',
    'sparkles': 'sparkles', 'bell-plus': 'bell-plus',
    'download': 'download', 'mail': 'mail',
    'bell-off': 'bell-off', 'banknote': 'banknote', 'undo-2': 'undo-2', 'timer': 'timer',
  };
  const priorityClass = { high: 'notif-high', medium: 'notif-medium', low: 'notif-low' };

  const items = _notifications.map(n => `
    <div class="notif-item ${priorityClass[n.priority] || ''}" ${notificationClickAttr(n)}>
      <div class="notif-item-icon"><i data-lucide="${icons[n.icon] || 'bell'}" style="width:15px;height:15px;"></i></div>
      <div class="notif-item-body">
        <div class="notif-item-title">${AppModules.core.escapeHtml(n.title)}</div>
        <div class="notif-item-sub">${AppModules.core.escapeHtml(n.subtitle)}</div>
        ${n.type === 'email_ready' ? `<div class="notif-item-actions">
          <button type="button" class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-email-hold-send", [String(n.reservation_id ?? ''), String(n.template_slug ?? '')])}>Enviar</button>
          <button type="button" class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-email-hold-dismiss", [String(n.reservation_id ?? ''), String(n.template_slug ?? '')])}>Ignorar</button>
        </div>` : ''}
      </div>
    </div>
  `).join('');

  dropdown.innerHTML = `
    <div class="notif-header">
      <span>Notificações</span>
      <span class="notif-header-end">${notifSoundButtonHtml()}<span class="notif-count">${_notifications.length}</span></span>
    </div>
    <div class="notif-list">${items}</div>
    <button type="button" class="notif-footer" data-on-click="notifications-close-notif-0782c93">
      Ver todas as notificações <i data-lucide="arrow-right" style="width:13px;height:13px;"></i>
    </button>`;
  if (window.lucide) lucide.createIcons();
}

function renderNotificationsPage() {
  const list = document.getElementById('notifications-page-list');
  if (!list) return;

  const countEl = document.getElementById('notifications-page-count');
  const countLabel = document.getElementById('notifications-page-count-label');
  if (countEl) countEl.textContent = String(_notifications.length);
  if (countLabel) countLabel.textContent = _notifications.length === 1 ? 'notificação' : 'notificações';
  // V2: a página da maqueta (js/features/notificacoes/pagina.js, carregada
  // com a vista) desenha tudo e devolve true.
  if (AppModules.notificacoes.renderPage?.(_notifications)) return;

  if (_notifications.length === 0) {
    list.innerHTML = `
      <div class="empty-state">
        <div class="es-icon">🔔</div>
        <h3>Sem notificações</h3>
        <p>Não há alertas operacionais neste momento.</p>
      </div>`;
    return;
  }

  const priorityClass = { high: 'notif-high', medium: 'notif-medium', low: 'notif-low' };
  const icons = {
    'log-in': 'log-in', 'log-out': 'log-out',
    'calendar-clock': 'calendar-clock', 'circle-alert': 'circle-alert', 'clock': 'clock',
    'sparkles': 'sparkles', 'bell-plus': 'bell-plus',
    'download': 'download', 'mail': 'mail',
    'bell-off': 'bell-off', 'banknote': 'banknote', 'undo-2': 'undo-2', 'timer': 'timer',
  };

  list.innerHTML = _notifications.map(n => `
    <div class="notifications-page-item ${priorityClass[n.priority] || ''}">
      <span class="notif-item-icon"><i data-lucide="${icons[n.icon] || 'bell'}"></i></span>
      <span class="notifications-page-copy">
        <strong>${AppModules.core.escapeHtml(n.title)}</strong>
        <small>${AppModules.core.escapeHtml(n.subtitle)}</small>
      </span>
      ${notifActionsHtml(n)}
    </div>
  `).join('');
  if (window.lucide) lucide.createIcons();
}

// Botões de cada notificação (página da V1 e da V2): exportar/recusar o
// lembrete, resolver um email ou ver a reserva.
function notifActionsHtml(n) {
  return n.type === 'export_reminder' ? `
        <span class="notifications-page-actions">
          <button class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-approve-export-reminder-5611f49", [String((n.export_key) ?? '')])}>
            <i data-lucide="download"></i> Exportar agora
          </button>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-refuse-export-reminder-e3d92d6", [String((n.export_key) ?? '')])}>
            <i data-lucide="x"></i> Recusar
          </button>
        </span>
      ` : n.type === 'ownership_transfer' ? `
        <span class="notifications-page-actions">
          <button class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-open-ownership", [])}>
            <i data-lucide="key-round"></i> Ver o pedido
          </button>
        </span>
      ` : SIBA_FILTERS[n.type] ? `
        <span class="notifications-page-actions">
          <button class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-open-siba", [n.type])}>
            <i data-lucide="landmark"></i> Abrir o SIBA
          </button>
        </span>
      ` : n.type === 'email_held' || n.type === 'config_incomplete' ? `
        <span class="notifications-page-actions">
          <button class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-open-accommodation", [String(n.accommodation_id ?? ''), String(n.settings_tab ?? '')])}>
            <i data-lucide="${n.settings_tab === 'payments' ? 'wallet' : 'building-2'}"></i> ${n.settings_tab === 'payments' ? 'Indicar como pagar' : 'Completar o alojamento'}
          </button>
          ${n.reservation_id ? `<button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-notif-go-to-0365e4e", [String(n.reservation_id)])}>
            <i data-lucide="chevron-right"></i> Ver a reserva
          </button>` : ''}
        </span>
      ` : n.type === 'double_booking' ? `
        <span class="notifications-page-actions">
          <button class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-notif-go-to-0365e4e", [String(n.reservation_id ?? '')])}>
            <i data-lucide="chevron-right"></i> Ver a reserva
          </button>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-open-accommodation", [String(n.accommodation_id ?? ''), 'ligacoes'])}>
            <i data-lucide="calendar-sync"></i> Ver os calendários
          </button>
        </span>
      ` : n.type === 'email_ready' ? `
        <span class="notifications-page-actions">
          <button class="btn btn-primary btn-sm" ${AppActions.attrs("click", "notifications-email-hold-send", [String(n.reservation_id ?? ''), String(n.template_slug ?? '')])}>
            <i data-lucide="send"></i> Enviar
          </button>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-email-hold-dismiss", [String(n.reservation_id ?? ''), String(n.template_slug ?? '')])}>
            <i data-lucide="x"></i> Ignorar
          </button>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-notif-go-to-0365e4e", [String(n.reservation_id ?? '')])}>
            <i data-lucide="chevron-right"></i> Ver
          </button>
        </span>
      ` : n.type === 'email_review' ? `
        <span class="notifications-page-actions">
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-resolve-email-sent-7d2a1c4", [String(n.reservation_id ?? ''), String(n.template_slug ?? '')])}>
            <i data-lucide="check"></i> Já foi entregue
          </button>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-resolve-email-retry-9b3e5f0", [String(n.reservation_id ?? ''), String(n.template_slug ?? '')])}>
            <i data-lucide="rotate-ccw"></i> Enviar de novo
          </button>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-notif-go-to-0365e4e", [String((n.reservation_id) ?? '')])}>
            <i data-lucide="chevron-right"></i> Ver
          </button>
        </span>
      ` : `
        <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "notifications-notif-go-to-0365e4e", [String((n.reservation_id) ?? '')])}>
          <i data-lucide="chevron-right"></i> Ver
        </button>`;
}

async function notifGoTo(reservationId) {
  closeNotif();
  await AppModules.core.showView('reservas');
  setTimeout(() => {
    const row = document.querySelector(`tr[data-id="${reservationId}"]`);
    if (row) { row.scrollIntoView({ behavior: 'smooth', block: 'center' }); row.classList.add('row-highlight'); setTimeout(() => row.classList.remove('row-highlight'), 1500); }
    else AppModules.reservas.showDetail(reservationId);
  }, 300);
}

async function loadAutoTaskSettings() {
  try {
    const payload = await AppModules.core.apiGet('/api/events/settings');
    const data = payload.data || {};
    AUTO_TASK_SETTING_FIELDS.forEach(key => {
      const el = document.getElementById(`auto-task-${key}`);
      if (el) el.checked = data[key] !== false;
    });
  } catch (err) {
    AppModules.core.toast('❌ Erro ao carregar tarefas automáticas.', 'error');
  }
}

async function saveAutoTaskSettings() {
  const body = {};
  AUTO_TASK_SETTING_FIELDS.forEach(key => {
    const el = document.getElementById(`auto-task-${key}`);
    if (el) body[key] = el.checked;
  });
  try {
    await AppModules.core.apiPost('/api/events/settings', body);
    AppModules.core.toast('✅ Definições de tarefas atualizadas.', 'success');
    if (typeof AppModules.eventos.loadEventos === 'function') AppModules.eventos.loadEventos();
    loadNotifications();
  } catch (err) {
    AppModules.core.toast('❌ ' + (err?.payload?.error || 'Erro ao guardar definições.'), 'error');
  }
}

function openManualNotificationModal() {
  const today = window.ReservationDates.localIso();
  document.getElementById('manual-notification-title').value = '';
  document.getElementById('manual-notification-date').value = today;
  document.getElementById('manual-notification-time').value = '';
  document.getElementById('manual-notification-notes').value = '';
  AppUI.openModal('manual-notification-modal-bg');
  if (window.lucide) lucide.createIcons();
}

function closeManualNotificationModal() {
  AppUI.closeModal('manual-notification-modal-bg');
}

async function saveManualNotification() {
  const btn = document.getElementById('manual-notification-save-btn');
  const title = document.getElementById('manual-notification-title')?.value.trim();
  const date = document.getElementById('manual-notification-date')?.value;
  const start = document.getElementById('manual-notification-time')?.value || null;
  const notes = document.getElementById('manual-notification-notes')?.value.trim();
  if (!title || !date) {
    AppModules.core.toast('⚠️ Título e data são obrigatórios.', 'error');
    return;
  }
  AppUI.setButtonLoading(btn, true, 'A guardar...');
  try {
    await AppModules.core.apiPost('/api/events', {
      title,
      date,
      start_time: start,
      type: 'outro',
      status: 'planeado',
      important: true,
      notes,
    });
    closeManualNotificationModal();
    AppModules.core.toast('✅ Notificação adicionada.', 'success');
    await loadNotifications();
    if (typeof AppModules.eventos.loadEventos === 'function') AppModules.eventos.loadEventos();
  } catch (err) {
    AppModules.core.toast('❌ ' + (err?.payload?.error || 'Erro ao guardar notificação.'), 'error');
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

// Email retido que já tem os dados completos: enviar agora ou ignorar (fica
// por enviar e sai do sino).
async function resolveEmailHold(reservationId, templateSlug, action) {
  if (!reservationId || !templateSlug) return;
  try {
    await AppModules.core.apiPost(`/api/reservations/${encodeURIComponent(reservationId)}/email-holds/${encodeURIComponent(templateSlug)}/${action}`, {});
    AppModules.core.toast(action === 'send' ? '✅ Email enviado.' : 'Email ignorado: não vai ser enviado.', 'success');
    await loadNotifications();
  } catch (err) {
    AppModules.core.toast('❌ ' + (err?.payload?.error || 'Não foi possível resolver o email.'), 'error');
  }
}

async function openAccommodationFromNotif(accommodationId, settingsTab = '') {
  // Falta só a forma de pagar: Definições → Pagamentos (vale para toda a organização).
  if (settingsTab === 'payments') {
    closeNotif();
    await AppModules.core.showView('definicoes');
    AppModules.core.switchSettingsTab('payments');
    return;
  }
  if (!accommodationId) return;
  closeNotif();
  await AppModules.core.showView('alojamentos');
  await AppModules.alojamentos.openAlojamento(accommodationId, 'info');
  if (settingsTab === 'ligacoes') AppModules.alojamentos.showIcalCard();
}

// Envio incerto: só a equipa, depois de verificar a pasta Enviados do Gmail,
// sabe se a mensagem chegou. Repetir sem verificar pode duplicá-la.
async function resolveEmailDelivery(reservationId, templateSlug, resolution) {
  const question = resolution === 'sent'
    ? 'Confirmou no Gmail (pasta Enviados) que esta mensagem foi entregue? Fica registada como enviada e não será repetida.'
    : 'Confirmou no Gmail que esta mensagem NÃO foi enviada? Será feita uma nova tentativa na próxima passagem do envio automático.';
  if (!reservationId || !templateSlug || !(await AppModules.core.confirmar(question))) return;
  try {
    await AppModules.core.apiPost(`/api/reservations/${encodeURIComponent(reservationId)}/email-deliveries/resolve`, { template_slug: templateSlug, resolution });
    AppModules.core.toast(resolution === 'sent' ? '✅ Envio registado como entregue.' : '✅ Nova tentativa autorizada.', 'success');
    await loadNotifications();
  } catch (err) {
    AppModules.core.toast('❌ ' + (err?.payload?.error || 'Não foi possível resolver o envio.'), 'error');
  }
}

// O sino atualiza-se quando o servidor avisa (live.js). A pergunta a cada 15
// minutos é só a rede de segurança para uma ligação que caia sem se notar.
const NOTIF_FALLBACK_MS = 15 * 60 * 1000;
let _notifLiveOff = null;
let _notifReloadTimer = null;
function scheduleNotificationsReload() {
  clearTimeout(_notifReloadTimer);
  _notifReloadTimer = setTimeout(loadNotifications, 200);
}
function startNotifPolling() {
  loadNotifications();
  clearInterval(_notifTimer);
  _notifTimer = setInterval(loadNotifications, NOTIF_FALLBACK_MS);
  _notifLiveOff?.();
  _notifLiveOff = AppModules.core.onLive('notifications', scheduleNotificationsReload);
  AppModules.core.startLiveUpdates();
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible') loadNotifications();
});

// composedPath e não contains(e.target): ao abrir, o lucide.createIcons() do
// painel redesenha também o ícone do sino, e o <svg> clicado sai do DOM. Com
// contains() o clique no sino parecia "fora" e o painel fechava logo.
document.addEventListener('click', e => {
  const wrap = document.getElementById('notif-wrap');
  if (_notifOpen && wrap && !e.composedPath().includes(wrap)) closeNotif();
});

AppActions.register({
  "notifications-close-notif-0782c93": (el, event, args) => { closeNotif();AppModules.core.showView('notificacoes') },
  "notifications-toggle-sound": (el, event, args) => { event.stopPropagation(); toggleNotifSound() },
}, "click");

AppActions.register({
  "notifications-notif-go-to-0365e4e": (el, event, args) => { notifGoTo(args[0]) },
  "notifications-approve-export-reminder-5611f49": (el, event, args) => { approveExportReminder(args[0]) },
  "notifications-refuse-export-reminder-e3d92d6": (el, event, args) => { refuseExportReminder(args[0]) },
  "notifications-resolve-email-sent-7d2a1c4": (el, event, args) => { resolveEmailDelivery(args[0], args[1], 'sent') },
  "notifications-resolve-email-retry-9b3e5f0": (el, event, args) => { resolveEmailDelivery(args[0], args[1], 'retry') },
  "notifications-email-hold-send": (el, event, args) => { event.stopPropagation(); resolveEmailHold(args[0], args[1], 'send') },
  "notifications-email-hold-dismiss": (el, event, args) => { event.stopPropagation(); resolveEmailHold(args[0], args[1], 'dismiss') },
  "notifications-open-siba": (el, event, args) => { closeNotif(); AppUI.closeSheets(); return AppModules.core.abrirSiba(SIBA_FILTERS[args[0]]); },
  "notifications-open-accommodation": (el, event, args) => { openAccommodationFromNotif(args[0], args[1]) },
  // Pedido de transferência de propriedade: aceitar ou recusar na Área do proprietário.
  "notifications-open-ownership": () => { closeNotif(); AppModules.core.closeSideDrawer?.(); return AppModules.proprietario.open(); },
}, "click");

// Limpeza da funcionalidade ao sair ou trocar de organização.
AppModules.onReset('notifications.js', () => {
  _notifications = [];
  clearTimeout(_notifTimer); clearInterval(_notifTimer); _notifTimer = null;
  clearTimeout(_notifReloadTimer); _notifReloadTimer = null;
  _notifLiveOff?.(); _notifLiveOff = null;
  _seenNotifKeys = null;
});

})();
