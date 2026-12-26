// SIBA nas Definições (só o proprietário). Primeiro a lista: ativar, desde
// quando e para que alojamentos; é tudo o que é preciso para quem comunica no
// portal. A ligação ao serviço (NIPC, chave, dados da unidade, ambiente, envio
// automático) só aparece quando o servidor tem o envio ligado.
(() => {
AppModules.define('siba', {
  loadConfig: { get: () => loadConfig },
  renderActivation: { get: () => renderActivation },
});

const core = () => AppModules.core;
const U = () => AppModules.siba.ui;
const esc = value => U().esc(value);
const API = '/api/siba/config';
let configs = [];
let sendingEnabled = false;
let company = null;
let current = null;     // id da configuração aberta na ligação

const box = () => document.getElementById('siba-config');
const today = () => window.ReservationDates.localIso();
const main = () => configs.find(c => !c.accommodation_id) || null;
const topLevel = () => (core().accommodations || []).filter(a => !a.parent_id);

async function loadConfig({ done = '' } = {}) {
  if (!box()) return;
  if (!U().isOwner()) { box().innerHTML = core().emptyStateHtml('🔒', 'Só para o proprietário', 'O SIBA é configurado pelo proprietário.'); return; }
  if (!box().children.length) box().textContent = 'A carregar…';
  try {
    const { data } = await core().apiGet(API);
    configs = data.configs; sendingEnabled = data.sending_enabled;
    if (sendingEnabled && configs.length && !company) company = (await core().apiGet('/api/owner/company')).data;
  } catch (error) { box().textContent = U().errText(error, 'Não foi possível carregar. Volte a abrir este separador.'); return; }
  if (!configs.some(c => c.id === current)) current = configs[0]?.id || null;
  box().innerHTML = `${listCard(configs.length > 0)}${sendingEnabled && configs.length ? connectionCards() : ''}`;
  if (done) document.getElementById('siba-list-result').textContent = done;
  AppUI.enhanceSelects(box());
  if (window.lucide) lucide.createIcons();
}

// O mesmo cartão na página do SIBA, enquanto a lista não está ativa.
function renderActivation(target) {
  configs = [];
  target.innerHTML = listCard(false);
  if (window.lucide) lucide.createIcons();
}

// ── Lista ──
function listCard(active) {
  const scoped = active && !main();
  const chosen = new Set(configs.map(c => c.accommodation_id));
  const start = configs.map(c => c.start_date).sort()[0] || today();
  const places = topLevel();
  return `<form class="card pp-card siba-card" data-on-submit="siba-list-save">
    <h3>Lista do SIBA${active ? ' <span class="siba-tag is-ok">Ativa</span>' : ''}</h3>
    <p>Mostra os hóspedes estrangeiros que tem de comunicar, os dados de cada um e até quando. ${sendingEnabled ? '' : `Os boletins enviam-se no <a href="${U().PORTAL}" target="_blank" rel="noopener noreferrer">portal do SIBA</a>; aqui marca os que já comunicou.`}</p>
    <div class="pp-fields">
      <label for="siba-start-date">Começar a partir de<input type="date" id="siba-start-date" required value="${esc(start)}" min="${window.ReservationDates.addDays(today(), -60)}"></label>
    </div>
    <p class="pp-hint">Contam as entradas e saídas desde esse dia (até 60 dias atrás).</p>
    ${places.length > 1 ? `<fieldset class="siba-options"><legend>Alojamentos</legend>
      <label class="pp-check"><input type="radio" name="siba-scope" value="all"${scoped ? '' : ' checked'} data-on-change="siba-scope"> Todos</label>
      <label class="pp-check"><input type="radio" name="siba-scope" value="some"${scoped ? ' checked' : ''} data-on-change="siba-scope"> Só alguns</label>
      <div class="siba-places"${scoped ? '' : ' hidden'}>${places.map(a => `<label class="pp-check"><input type="checkbox" name="siba-place" value="${esc(a.id)}"${chosen.has(a.id) ? ' checked' : ''}> ${esc(a.name)}</label>`).join('')}</div></fieldset>` : ''}
    <div class="pp-save"><button type="submit" class="btn btn-primary">${active ? 'Guardar' : 'Ativar a lista'}</button>
      ${active ? '<button type="button" class="btn btn-ghost" data-on-click="siba-list-off">Desativar a lista</button><button type="button" class="btn btn-ghost" data-on-click="hospedes-tab-siba">Ver a lista</button>' : ''}
      <span id="siba-list-result" role="status" aria-live="polite"></span></div>
  </form>`;
}

const linked = c => c.has_access_key || c.nipc;
async function saveList(form) {
  const result = form.querySelector('#siba-list-result');
  const button = form.querySelector('[type="submit"]');
  const start = form.querySelector('#siba-start-date').value;
  const some = form.querySelector('[name="siba-scope"]:checked')?.value === 'some';
  const wanted = some ? [...form.querySelectorAll('[name="siba-place"]:checked')].map(el => el.value) : [null];
  if (!start) { result.textContent = 'Indique a data de início.'; return; }
  if (!wanted.length) { result.textContent = 'Escolha pelo menos um alojamento.'; return; }
  // Com «Todos», os registos próprios de um alojamento ficam como estão.
  const keep = some ? [] : configs.filter(c => c.accommodation_id && (main() || linked(c)));
  const leaving = configs.filter(c => !wanted.includes(c.accommodation_id) && !keep.includes(c));
  if (leaving.some(linked) && !(await core().confirmar('Remover a ligação destes alojamentos? A chave e os dados do registo são apagados.', { label: 'Remover' }))) return;
  const first = !configs.length;
  button.disabled = true;
  result.textContent = 'A guardar…';
  try {
    for (const id of [...wanted, ...keep.map(c => c.accommodation_id)]) await core().apiPut(API, { accommodation_id: id, start_date: start });
    for (const c of leaving) await core().apiDelete(`${API}/${encodeURIComponent(c.id)}`);
  } catch (error) {
    result.textContent = U().errText(error, 'Não foi possível guardar.');
    button.disabled = false;
    return;
  }
  if (form.closest('#siba-start')) { await AppModules.siba.refresh({ first: true }); return; }
  await loadConfig({ done: first ? 'Lista ativa. Já pode vê-la em Hóspedes → SIBA.' : 'Guardado.' });
}
async function listOff() {
  if (!(await core().confirmar(`Desativar a lista do SIBA? Os boletins por comunicar saem da lista e deixa de receber avisos de prazo.${configs.some(linked) ? ' A chave e os dados do registo são apagados.' : ''} O que já marcou como comunicado mantém-se.`, { label: 'Desativar', danger: true }))) return;
  try { for (const c of configs) await core().apiDelete(`${API}/${encodeURIComponent(c.id)}`); } catch (error) { core().toast(U().errText(error), 'error'); }
  core().loadNotifications();
  await loadConfig({ done: 'Lista desativada.' });
}

// ── Ligação ao SIBA ──
const UNIT = [['name', 'Nome', 40], ['abbreviation', 'Abreviatura', 15], ['address', 'Morada', 40], ['city', 'Localidade', 30], ['postal_code', 'Código postal', 8],
  ['phone', 'Telefone', 20], ['contact_name', 'Pessoa de contacto', 40], ['contact_email', 'Email de contacto', 140]];

// Sugestões a partir da empresa e do alojamento, só para os campos vazios.
function suggestions(config) {
  const a = (core().accommodations || []).find(x => x.id === config.accommodation_id) || topLevel()[0] || {};
  const name = config.accommodation_id ? a.name : company?.name || a.name;
  const digits = value => String(value || '').replace(/\D/g, '');
  const phone = digits(a.contact_phone || company?.phone).replace(/^(?:00)?351(?=\d{9}$)/, '');
  return {
    nipc: /^\d{9}$/.test(digits(company?.tax_id)) ? digits(company.tax_id) : '',
    unit: { name: String(name || '').slice(0, 40), abbreviation: String(name || '').split(/\s+/).slice(0, 2).join(' ').slice(0, 15), address: String(a.address || '').slice(0, 40), city: String(a.city || '').slice(0, 30),
      postal_code: /^\d{4}-\d{3}$/.test(a.postal_code || '') ? a.postal_code : '', phone: /^\d{9}$/.test(phone) ? phone : '',
      contact_name: String(core().currentUser?.name || '').slice(0, 40), contact_email: a.contact_email || company?.billing_email || '' },
  };
}

function connectionCards() {
  const c = configs.find(x => x.id === current);
  const guess = suggestions(c);
  const value = (saved, hint) => esc(saved ?? hint ?? '');
  const guessed = !c.nipc && guess.nipc || UNIT.some(([key]) => !c.unit[key] && guess.unit[key]);
  const production = c.environment === 'production';
  const free = topLevel().filter(a => !configs.some(x => x.accommodation_id === a.id));
  return `<form class="card pp-card siba-card" id="siba-form" data-on-submit="siba-config-save" novalidate>
    <h3>Ligação ao SIBA ${c.ready ? `<span class="siba-tag ${production ? 'is-ok' : 'is-warn'}">${production ? 'Ligado' : 'Em testes'}</span>` : '<span class="siba-tag">Por completar</span>'}</h3>
    <p>Com a ligação completa, comunica os boletins a partir daqui. Enquanto faltar algum dado, a lista continua a funcionar e comunica no portal.</p>
    <details class="siba-help"><summary>Antes de começar</summary>
      <p>O registo no SIBA tem de estar no modo «Web Services». Se já usa o portal, peça a mudança a <a href="mailto:siba@ssi.gov.pt">siba@ssi.gov.pt</a> e pergunte se continua a poder enviar à mão: a mudança pode afetar o envio pelo portal.</p>
      <p>O SIBA envia-lhe o número do estabelecimento (o primeiro é 00) e a chave de ativação.</p></details>
    ${configs.length > 1 || free.length ? `<div class="siba-registos"><label for="siba-config-pick">Registo
        <select id="siba-config-pick" data-enhance-select data-app-select-nosearch="1" data-on-change="siba-config-pick">${configs.map(x => `<option value="${esc(x.id)}"${x.id === current ? ' selected' : ''}>${esc(x.accommodation_name || 'Todos os alojamentos')}</option>`).join('')}</select></label>
      ${free.length && topLevel().length > 1 ? `<label for="siba-config-add">Outro registo no SIBA para
        <select id="siba-config-add" data-enhance-select data-app-select-nosearch="1" data-on-change="siba-config-add"><option value="">Escolher alojamento</option>${free.map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('')}</select></label>` : ''}</div>` : ''}
    ${guessed ? '<p class="siba-note is-info">Preenchemos alguns campos com os dados da empresa e do alojamento. Confirme que são iguais aos do registo no SIBA.</p>' : ''}
    <h4>Dados do registo</h4>
    <div class="pp-fields">
      <label for="siba-nipc">NIPC<input id="siba-nipc" name="nipc" inputmode="numeric" maxlength="11" autocomplete="off" value="${value(c.nipc, guess.nipc)}"></label>
      <label for="siba-establishment">Número do estabelecimento<input id="siba-establishment" name="establishment" inputmode="numeric" maxlength="2" autocomplete="off" value="${value(c.establishment, '00')}"></label>
      <div class="siba-key"><label for="siba-key">Chave de ativação</label>
        ${c.has_access_key ? '<div id="siba-key-saved"><span class="siba-tag is-ok">Chave guardada</span><button type="button" class="btn btn-ghost btn-sm" data-on-click="siba-key-replace">Substituir</button></div>' : ''}
        <input id="siba-key" name="access_key" type="password" inputmode="numeric" autocomplete="off" data-1p-ignore data-lpignore="true"${c.has_access_key ? ' hidden' : ''}>
        <small>Depois de guardada não volta a ser mostrada. Se mudar o NIPC ou o estabelecimento, escreva-a de novo.</small></div>
    </div>
    <h4>Dados do estabelecimento</h4>
    <p class="siba-note is-warn">Têm de ser iguais aos do registo: os que enviar aqui substituem os que o SIBA tem.</p>
    <div class="pp-fields">${UNIT.map(([key, label, max]) => `<label for="siba-unit-${key}">${label}<input id="siba-unit-${key}" name="unit.${key}" maxlength="${max}"${key === 'contact_email' ? ' type="email"' : ''} autocomplete="off" value="${value(c.unit[key], guess.unit[key])}"></label>`).join('')}</div>
    <fieldset class="siba-options"><legend>Para onde seguem os boletins</legend>
      <label class="pp-check"><input type="radio" name="environment" value="test"${production ? '' : ' checked'} data-on-change="siba-environment"><span><b>Ambiente de testes</b><small>Para experimentar. Nada é comunicado às autoridades.</small></span></label>
      <label class="pp-check"><input type="radio" name="environment" value="production"${production ? ' checked' : ''} data-on-change="siba-environment"><span><b>A sério</b><small>Os boletins contam como comunicados. O que só foi para testes volta à lista.</small></span></label></fieldset>
    <label class="pp-check"><input type="checkbox" name="auto_send"${c.auto_send ? ' checked' : ''}${production ? '' : ' disabled'}><span><b>Envio automático</b><small>A entrada segue depois de marcar o check-in; a saída, depois do check-out. Só com os dados completos. Não funciona em testes.</small></span></label>
    <details class="siba-help"><summary>Avançado</summary>
      <label for="siba-next-file">Número do próximo ficheiro<input id="siba-next-file" name="next_file_number" type="number" min="1" max="99999" step="1" value="${esc(c.next_file_number)}" data-saved="${esc(c.next_file_number)}"></label>
      <p>Mude só se já enviava por outro programa: indique o número a seguir ao último.</p></details>
    <div class="pp-save"><button type="submit" class="btn btn-primary" id="siba-save">Guardar ligação</button>
      ${c.accommodation_id && configs.length > 1 ? '<button type="button" class="btn btn-ghost" data-on-click="siba-config-remove">Remover este registo</button>' : ''}
      <span id="siba-config-result" role="status" aria-live="polite">${c.ready ? '' : `Falta: ${esc(missingText(c.missing))}.`}</span></div>
  </form>`;
}
const MISSING = { nipc: 'NIPC', establishment: 'estabelecimento', access_key: 'chave de ativação', ...Object.fromEntries(UNIT.map(([key, label]) => [`unit.${key}`, label.toLowerCase()])) };
const missingText = missing => missing.map(key => MISSING[key] || key).join(', ');

async function saveConfig(form) {
  const c = configs.find(x => x.id === current);
  const field = name => form.elements[name];
  const result = document.getElementById('siba-config-result');
  const environment = form.querySelector('[name="environment"]:checked').value;
  const body = { accommodation_id: c.accommodation_id, nipc: field('nipc').value, establishment: field('establishment').value.trim(), environment, auto_send: environment === 'production' && field('auto_send').checked,
    unit: Object.fromEntries(UNIT.map(([key]) => [key, field(`unit.${key}`).value])) };
  if (field('access_key').value.trim()) body.access_key = field('access_key').value;
  const next = field('next_file_number');
  if (next.value !== next.dataset.saved) body.next_file_number = Number(next.value);
  if (environment === 'production' && c.environment !== 'production'
    && !(await core().confirmar('Comunicar a sério? A partir de agora os boletins seguem para as autoridades e não se podem anular aqui.', { label: 'Comunicar a sério' }))) return;
  if (body.auto_send && !c.auto_send && !(await core().confirmar('Ligar o envio automático? Os boletins passam a sair sozinhos depois do check-in e do check-out.', { label: 'Ligar' }))) return;
  form.querySelectorAll('[aria-invalid]').forEach(el => el.removeAttribute('aria-invalid'));
  const button = document.getElementById('siba-save');
  button.disabled = true;
  result.textContent = 'A guardar…';
  try {
    const { data } = await core().apiPut(API, body);
    await loadConfig();
    document.getElementById('siba-config-result').textContent = data.ready ? 'Ligação guardada.' : `Guardado. Falta: ${missingText(data.missing)}.`;
    core().loadNotifications();
  } catch (error) {
    button.disabled = false;
    result.textContent = U().errText(error, 'Não foi possível guardar.');
    const bad = field(error?.payload?.details?.field || '');
    if (bad?.focus) { bad.setAttribute('aria-invalid', 'true'); bad.closest('details')?.setAttribute('open', ''); bad.focus(); }
  }
}

AppActions.register({
  'siba-list-save': (el, event) => { event.preventDefault(); return saveList(el); },
  'siba-config-save': (el, event) => { event.preventDefault(); return saveConfig(el); },
}, 'submit');
AppActions.register({
  'siba-list-off': () => listOff(),
  'siba-key-replace': () => {
    document.getElementById('siba-key-saved').hidden = true;
    const input = document.getElementById('siba-key');
    input.hidden = false;
    input.focus();
  },
  'siba-config-remove': async () => {
    if (!(await core().confirmar('Remover este registo? A chave e os dados são apagados e o alojamento passa a usar o registo de «Todos os alojamentos», se existir.', { label: 'Remover' }))) return;
    try { await core().apiDelete(`${API}/${encodeURIComponent(current)}`); } catch (error) { core().toast(U().errText(error), 'error'); }
    current = null;
    await loadConfig();
  },
}, 'click');
AppActions.register({
  'siba-scope': el => { el.closest('fieldset').querySelector('.siba-places').hidden = el.value !== 'some'; },
  'siba-environment': el => {
    const auto = el.form.elements.auto_send;
    auto.disabled = el.value !== 'production';
    if (auto.disabled) auto.checked = false;
  },
  'siba-config-pick': el => { current = el.value; return loadConfig(); },
  'siba-config-add': async el => {
    if (!el.value) return;
    try { current = (await core().apiPut(API, { accommodation_id: el.value, start_date: configs[0].start_date })).data.id; } catch (error) { core().toast(U().errText(error), 'error'); }
    await loadConfig();
  },
}, 'change');

AppModules.onReset('features/siba/configuracao.js', () => { configs = []; company = null; current = null; });
})();
