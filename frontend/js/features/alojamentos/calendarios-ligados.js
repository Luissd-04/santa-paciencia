// Cartão «Calendários ligados» da ficha do alojamento: importar o calendário do
// Airbnb e do Booking.com, o endereço que eles leem daqui e as possíveis
// reservas duplas (GET /api/accommodations/:id/ical). Os dois endereços das
// plataformas são campos da ficha e gravam-se com «Guardar»; aqui só se
// desenha à volta deles, sem tocar no que está por gravar.
(() => {
AppModules.define('alojamentos', {
  loadIcal: { get: () => loadIcal },
  showIcalCard: { get: () => showIcalCard },
});

const PLATFORMS = {
  airbnb: { name: 'Airbnb', field: 'airbnb_ical_url', input: 'aloj-airbnb-ical-url', where: 'Calendário › Disponibilidade › Ligar a outro site' },
  booking: { name: 'Booking.com', field: 'booking_ical_url', input: 'aloj-booking-ical-url', where: 'Tarifas e disponibilidade › Sincronizar calendários' },
};
// Depois de gravar um endereço, o servidor lê-o logo: perguntar até haver resposta.
const POLL_MS = 1500, POLL_TRIES = 14;

let current = null; // { id, saved: endereços gravados, data }
let request = 0;
let pollTimer = null;

const $ = id => document.getElementById(id);
const base = () => `/api/accommodations/${encodeURIComponent(current.id)}/ical`;
const isOpen = id => current?.id === id && $('aloj-editing-id')?.value === String(id);
const unsaved = platform => ($(PLATFORMS[platform].input)?.value.trim() || '') !== current.saved[platform];
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;

function ago(iso) {
  const minutes = Math.max(0, Math.round((Date.now() - new Date(iso)) / 60000));
  if (minutes < 1) return 'agora mesmo';
  if (minutes < 60) return `há ${minutes} min`;
  if (minutes < 48 * 60) return `há ${Math.round(minutes / 60)} h`;
  return `há ${Math.round(minutes / 1440)} dias`;
}

// Noites em comum entre o evento e a reserva: «14 a 16 de março».
function nights(conflict) {
  const dates = window.ReservationDates;
  const from = conflict.start_date > conflict.reservation.check_in ? conflict.start_date : conflict.reservation.check_in;
  const last = dates.addDays(conflict.reservation.check_out, -1);
  const to = conflict.end_date < last ? conflict.end_date : last;
  const long = iso => new Date(`${iso}T12:00:00`).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long' });
  if (from === to) return long(from);
  return `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) : long(from)} a ${long(to)}`;
}

function message(text = '') {
  const el = $('aloj-ical-msg');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
}

// ── Estado de cada plataforma ──

// [etiqueta, tom, texto por baixo do endereço]
function describe(platform, state) {
  const { name, where } = PLATFORMS[platform];
  if (unsaved(platform)) return ['Por guardar', 'warn', $(PLATFORMS[platform].input).value.trim() ? 'Guarde a ficha para começar a ler este calendário.' : `Ao guardar, as datas que vieram do ${name} voltam a ficar livres.`];
  if (!state.configured) return ['Por ligar', '', `No ${name}, copie o endereço em ${where} e cole-o aqui.`];
  if (state.status === 'pending') return ['À espera', '', 'À espera da primeira leitura.'];
  if (state.status === 'error') {
    return [state.last_success_at ? `Sem leitura ${ago(state.last_success_at)}` : 'Sem leitura', 'warn',
      `${state.last_error} ${state.last_success_at ? 'As noites já lidas continuam fechadas e voltamos' : 'Voltamos'} a tentar de 30 em 30 minutos.`];
  }
  return ['Ligado', 'ok', `Última leitura ${ago(state.last_success_at)} · ${plural(state.events, 'período ocupado', 'períodos ocupados')}`];
}

function exportHtml(platform, exported) {
  const esc = AppModules.core.escapeHtml;
  const { name, where } = PLATFORMS[platform];
  const read = exported.last_read_at?.[platform];
  const id = `aloj-ical-export-${platform}`;
  return `<label for="${id}" class="form-label">Cole este endereço no ${name}</label>
    <input class="form-control" id="${id}" type="url" readonly value="${esc(exported.ical_export_urls[platform])}" autocomplete="off">
    <div class="aloj-ical-acts"><button type="button" class="btn btn-primary btn-sm" ${AppActions.attrs('click', 'ical-copiar', [platform])}>${AppModules.core.lcIcon('copy', 14)} Copiar endereço</button></div>
    <span class="aloj-conn-help">${read ? `Assim o ${name} fecha as noites reservadas aqui. Leu-o ${ago(read)}.` : `No ${name}: ${where}. Ainda não foi lido.`}</span>`;
}

function renderPlatform(platform) {
  const box = document.querySelector(`#aloj-ical [data-ical="${platform}"]`);
  if (!box) return;
  const state = current.data.platforms[platform];
  const [label, tone, text] = describe(platform, state);
  const chip = box.querySelector('.aloj-ical-chip');
  chip.textContent = label;
  chip.className = `aloj-ical-chip${tone ? ` is-${tone}` : ''}`;
  box.querySelector('.aloj-ical-state').textContent = text;
  const warning = box.querySelector('.aloj-ical-warning');
  warning.textContent = state.warning || '';
  warning.hidden = !state.warning;
}

function conflictHtml(conflict) {
  const esc = AppModules.core.escapeHtml;
  const r = conflict.reservation;
  return `<div class="aloj-ical-conflict" role="alert">
    <p><b>Possível reserva dupla de ${nights(conflict)}.</b> O ${esc(PLATFORMS[conflict.platform].name)} tem estas noites ocupadas e já existe a reserva ${esc(r.id)}${r.guest_name ? ` de ${esc(r.guest_name)}` : ''}. Confirme qual é a válida.</p>
    <div class="aloj-ical-acts"><button type="button" class="btn btn-primary btn-sm" ${AppActions.attrs('click', 'ical-abrir-reserva', [r.id])}>Abrir reserva</button>
      <button type="button" class="btn btn-ghost btn-sm" ${AppActions.attrs('click', 'ical-ignorar', [conflict.block_id, r.id])}>Não é uma reserva dupla</button></div>
  </div>`;
}

function render() {
  if (!$('aloj-ical')) return;
  const { platforms, export: exported, conflicts } = current.data;
  $('aloj-ical-conflicts').innerHTML = conflicts.map(conflictHtml).join('');
  $('aloj-ical-sync').hidden = !Object.values(platforms).some(p => p.configured);
  for (const platform of Object.keys(PLATFORMS)) {
    renderPlatform(platform);
    const slot = document.querySelector(`#aloj-ical [data-ical="${platform}"] .aloj-ical-export`);
    slot.innerHTML = exported.enabled ? exportHtml(platform, exported) : '';
  }
  $('aloj-ical-create').hidden = exported.enabled;
  $('aloj-ical-manage').hidden = !exported.enabled;
  if (window.lucide) lucide.createIcons();
}

// ── Pedidos ──

function clear() {
  clearTimeout(pollTimer);
  request++;
  current = null;
}

// Chamado ao abrir a ficha e depois de a gravar (openAlojamento).
function loadIcal(accommodation) {
  const card = $('aloj-ical');
  clear();
  if (!card || !accommodation?.id) return;
  const manager = ['owner', 'manager'].includes(AppModules.core.currentUser?.role);
  card.hidden = !manager;
  if (!manager) return;
  current = { id: accommodation.id, data: null, saved: Object.fromEntries(Object.entries(PLATFORMS).map(([p, { field }]) => [p, accommodation[field] || ''])) };
  message();
  card.classList.add('is-loading');
  refresh(POLL_TRIES);
}

async function refresh(tries = 0) {
  clearTimeout(pollTimer);
  const { id } = current;
  const mine = ++request;
  try {
    const { data } = await AppModules.core.apiGet(base());
    if (mine !== request || !isOpen(id)) return;
    show(data);
    if (tries > 0 && Object.values(data.platforms).some(p => p.status === 'pending')) pollTimer = setTimeout(() => { if (isOpen(id)) refresh(tries - 1); }, POLL_MS);
  } catch {
    if (mine === request && isOpen(id) && !current.data) message('Não foi possível ver o estado dos calendários. Volte a abrir a ficha.');
  }
}

function show(data) {
  current.data = data;
  $('aloj-ical')?.classList.remove('is-loading');
  render();
}

// Todas as ações respondem com o estado completo. Devolve-o, ou null se falhou
// (a mensagem do servidor fica no cartão: é o caso da demonstração).
async function act(button, send) {
  const { id } = current;
  clearTimeout(pollTimer);
  const mine = ++request;
  message();
  button.disabled = true;
  try {
    const { data } = await send();
    if (mine !== request || !isOpen(id)) return null;
    show(data);
    return data;
  } catch (error) {
    if (mine === request && isOpen(id)) message(error?.payload?.error || 'Sem ligação ao servidor. Tente de novo.');
    return null;
  } finally {
    button.disabled = false;
  }
}

async function sync(button) {
  if (Object.keys(PLATFORMS).some(unsaved)) { message('Guarde a ficha antes de sincronizar: há endereços por guardar.'); return; }
  const label = button.innerHTML;
  button.textContent = 'A sincronizar…';
  // Duas plataformas, até 15 s cada uma.
  const data = await act(button, () => AppModules.core.apiPost(`${base()}/sync`, {}, { timeoutMs: 45000 }));
  button.innerHTML = label;
  if (!data) return;
  if (Object.values(data.platforms).every(p => p.status !== 'error')) AppModules.core.toast('Calendários sincronizados.', 'success');
  AppModules.bloqueios.reloadBlocks();
  AppModules.core.loadNotifications();
}

async function copy(platform) {
  const input = $(`aloj-ical-export-${platform}`);
  try {
    await navigator.clipboard.writeText(input.value);
    AppModules.core.toast(`Endereço copiado. Cole-o no ${PLATFORMS[platform].name}.`, 'success');
  } catch {
    input.focus();
    input.select();
    AppModules.core.toast('Não foi possível copiar. O endereço ficou selecionado: copie-o à mão.', 'error');
  }
}

async function rotate(button) {
  if (!(await AppModules.core.confirmar('Criar um endereço novo? O atual deixa de funcionar logo. Cole o novo no Airbnb e no Booking.com, senão deixam de receber as reservas daqui.', { label: 'Criar endereço novo' }))) return;
  if (await act(button, () => AppModules.core.apiPost(`${base()}/export/rotate`, {}))) message('Endereço novo criado. Cole-o de novo no Airbnb e no Booking.com.');
}

async function disable(button) {
  if (!(await AppModules.core.confirmar('Desligar o endereço? O Airbnb e o Booking.com deixam de receber as reservas daqui e podem voltar a vender essas noites.', { label: 'Desligar' }))) return;
  if (await act(button, () => AppModules.core.apiDelete(`${base()}/export`))) message('Endereço desligado.');
}

async function ignore(button, blockId, reservationId) {
  if (await act(button, () => AppModules.core.apiPost(`${base()}/conflicts/ignore`, { block_id: blockId, reservation_id: reservationId }))) {
    AppModules.core.toast('Aviso retirado.', 'success');
    AppModules.core.loadNotifications();
  }
}

// A partir do sino: a secção Ligações da ficha já aberta, com o cartão à vista.
function showIcalCard() {
  AppModules.alojamentos.showConfigV2Section('ligacoes');
  $('aloj-ical')?.scrollIntoView({ block: 'start' });
}

AppActions.register({
  'ical-sincronizar': el => sync(el),
  'ical-criar': el => act(el, () => AppModules.core.apiPost(`${base()}/export`, {})),
  'ical-copiar': (el, event, [platform]) => copy(platform),
  'ical-novo': el => rotate(el),
  'ical-desligar': el => disable(el),
  'ical-ignorar': (el, event, [blockId, reservationId]) => ignore(el, blockId, reservationId),
  'ical-abrir-reserva': (el, event, [id]) => AppModules.core.abrirReserva(id),
}, 'click');
AppActions.register({ 'ical-endereco': (el, event, [platform]) => { if (current?.data) renderPlatform(platform); } }, 'input');

// Limpeza da funcionalidade ao sair ou trocar de organização.
AppModules.onReset('features/alojamentos/calendarios-ligados.js', clear);
})();
