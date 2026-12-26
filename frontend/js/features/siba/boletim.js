// SIBA: a janela de um boletim (dados, o que falta, histórico e decisões) e o
// formulário curto para completar os dados de uma pessoa. Quem comunica no
// portal tem aqui todos os valores para copiar; nada disto fica no browser.
(() => {
AppModules.define('siba', {
  openBulletin: { get: () => openBulletin },
  openPerson: { get: () => openPerson },
});

const core = () => AppModules.core;
const S = () => AppModules.siba;
const U = () => AppModules.siba.ui;
const DIALOG = 'siba-boletim', FORM = 'siba-pessoa';
let bulletin = null;    // o que está na janela
let person = null;      // { b, data, listed, fromDetail } no formulário
let countries = null;

const url = (id, action = '') => `${U().API}/bulletins/${encodeURIComponent(id)}${action}`;
const ptDate = iso => (iso ? iso.split('-').reverse().join('-') : '');
const DOCUMENT = { P: 'Passaporte', B: 'Bilhete de identidade / cartão de cidadão', O: 'Outro documento' };

// ── Boletim ──
async function openBulletin(id) {
  try { show((await core().apiGet(url(id))).data); }
  catch (error) {
    core().toast(error?.status === 404 ? 'Este boletim já não é preciso.' : U().errText(error), error?.status === 404 ? 'info' : 'error');
    S().refresh();
  }
}

// [rótulo, valor] pela ordem do portal.
function valuesOf(b) {
  const f = b.portal || b.preview;
  if (!f) return [];
  const country = code => b.countries?.[code] || code;
  return [['Apelido', f.Apelido], ['Nome', f.Nome], ['Nacionalidade', country(f.Nacionalidade)], ['Data de nascimento', ptDate(f.Data_Nascimento)],
    ['Local de nascimento', f.Local_Nascimento, true], ['Tipo de documento', DOCUMENT[f.Tipo_Documento]], ['Número do documento', f.Documento_Identificacao],
    ['País emissor do documento', country(f.Pais_Emissor_Documento)], ['Data de entrada', ptDate(f.Data_Entrada)], ['Data de saída', ptDate(f.Data_Saida), true],
    ['País de residência', country(f.Pais_Residencia_Origem)], ['Localidade de residência', f.Local_Residencia_Origem, true]]
    .filter(([, value, optional]) => value || !optional);
}
function valuesHtml(b) {
  const { esc, ic } = U();
  const copy = Boolean(b.portal) && b.state !== 'sent';
  return `<dl class="siba-values">${valuesOf(b).map(([label, value]) => `<div><dt>${label}</dt><dd>${value ? esc(value) : '<span class="siba-missing">Em falta</span>'}</dd>
    ${copy && value ? `<button type="button" class="siba-copy" aria-label="Copiar ${esc(label.toLowerCase())}" title="Copiar" ${AppActions.attrs('click', 'siba-copy', [value])}>${ic('copy', 15)}</button>` : ''}</div>`).join('')}</dl>`;
}

const HISTORY = { sent: 'Aceite pelo SIBA', rejected: 'Recusado', failed: 'Não saiu', uncertain: 'Sem resposta clara', sending: 'A enviar', manual: 'Marcado como comunicado no portal', reopened: 'Marcação desfeita' };
function historyHtml(b) {
  if (!b.history?.length) return '';
  const { esc } = U();
  return `<section><h4>${b.state === 'sent' && b.channel !== 'manual' ? 'Recibo e histórico' : 'Histórico'}</h4><ol class="siba-history">${b.history.map(h => {
    const automatic = !['manual', 'reopened'].includes(h.state);
    const meta = [window.ReservationDates.formatDateTime(h.finished_at || h.started_at), h.user?.name || (automatic ? 'automático' : ''), h.file_number ? `ficheiro n.º ${h.file_number}` : '',
      h.establishment ? `estabelecimento ${h.establishment}` : '', automatic && h.environment === 'test' ? 'ambiente de testes' : ''].filter(Boolean);
    return `<li><b>${HISTORY[h.state] || esc(h.state)}</b><small>${esc(meta.join(' · '))}</small>${h.description ? `<small>${esc(h.description)}</small>` : ''}</li>`;
  }).join('')}</ol></section>`;
}

function show(b) {
  bulletin = b;
  const { esc, ic, chipsHtml, issuesText, eventText, personName, PORTAL } = U();
  const manual = S().isManual(b);
  const editable = !b.review || b.review.reason === 'data_changed';
  const note = (tone, html) => `<p class="siba-note is-${tone}">${html}</p>`;
  const act = (name, label, cls = 'btn-ghost', icon = '') => `<button type="button" class="btn ${cls}" ${AppActions.attrs('click', 'siba-detail', [name])}>${icon ? ic(icon) : ''} ${label}</button>`;
  const notes = [];
  if (S().ui.onlyTested(b)) notes.push(note('warn', '<b>Só foi enviado para o ambiente de testes.</b> Não foi comunicado às autoridades.'));
  if (b.review) notes.push(note('warn', esc(b.review.message)));
  if (b.issues.length) notes.push(note('bad', `<span>${esc(issuesText(b.issues).replace(/^./, c => c.toUpperCase()))}.</span>`));
  if (b.state === 'uncertain') notes.push(note('warn', '<b>Não sabemos se este boletim chegou.</b> Veja no portal do SIBA. Se lá estiver, marque-o como comunicado. Se não estiver, pode enviar de novo.'));
  else if (b.error) notes.push(note(b.state === 'rejected' ? 'bad' : 'warn', `${b.state === 'rejected' ? 'O SIBA recusou: ' : ''}${esc(b.error.message)}`));
  for (const w of b.warnings || []) if (!manual || w.field !== 'city') notes.push(note('info', esc(w.message)));
  if (!manual && b.blocked && !b.issues.length && b.state !== 'sent') notes.push(note('info', esc(b.blocked.message)));
  if (manual && b.state !== 'sent' && !b.upcoming && !b.issues.length) notes.push(note('info', `Copie os dados para o portal e marque o boletim como comunicado.`));

  const foot = [];
  if (b.state === 'sent' && b.channel === 'manual') foot.push(act('undo', 'Desfazer marcação', 'btn-ghost', 'undo-2'));
  if (b.review) foot.push(act('ack', b.review.reason === 'data_changed' && manual ? 'Já corrigi no portal' : 'Já tratei disto', manual || b.review.reason !== 'data_changed' ? 'btn-primary' : 'btn-ghost'));
  if (!manual && b.can_send && b.requires_confirmation) foot.push(act('resend', b.state === 'uncertain' ? 'Não chegou: enviar de novo' : 'Enviar os dados novos', b.state === 'uncertain' ? 'btn-ghost' : 'btn-primary', 'send'));
  if (!['sent', 'sending'].includes(b.state) && !b.upcoming) {
    const main = manual || b.state === 'uncertain';
    foot.push(act('mark', b.state === 'uncertain' ? 'Chegou: marcar como comunicado' : manual ? 'Marcar como comunicado' : 'Já comuniquei no portal do SIBA', main && !b.issues.length ? 'btn-primary' : 'btn-ghost', 'check'));
  }
  if (!manual && b.can_send && !b.requires_confirmation) foot.push(act('send', b.state === 'failed' || b.state === 'rejected' ? 'Comunicar de novo' : 'Comunicar', 'btn-primary', 'send'));

  AppUI.openDialog({
    id: DIALOG, className: 'siba-dialog', title: esc(personName(b)),
    body: `<p class="siba-lead"><span>${esc([b.person.nationality?.name, eventText(b), b.accommodation.name].filter(Boolean).join(' · '))}</span><span class="siba-tags">${chipsHtml(b)}</span></p>
      ${notes.join('')}
      ${b.portal || b.preview ? `<section><div class="siba-section-head"><h4>${manual ? 'Dados para o portal' : b.state === 'sent' ? 'Dados do boletim' : 'O que vai ser enviado'}</h4>
        ${editable ? act('edit', b.issues.length ? 'Completar dados' : 'Corrigir dados', `${b.issues.length ? 'btn-primary' : 'btn-ghost'} btn-sm`, 'pencil') : ''}</div>${valuesHtml(b)}</section>` : ''}
      ${historyHtml(b)}
      <p class="siba-links">${manual ? `<a href="${PORTAL}" target="_blank" rel="noopener noreferrer">${ic('external-link', 14)} Portal do SIBA</a>` : ''}
        <button type="button" class="siba-link" ${AppActions.attrs('click', 'siba-detail', ['reservation'])}>${ic('clipboard-list', 14)} Ver a reserva</button>
        ${b.person.guest_id ? `<button type="button" class="siba-link" ${AppActions.attrs('click', 'siba-detail', ['guest'])}>${ic('contact', 14)} Ver a ficha do hóspede</button>` : ''}</p>`,
    footer: foot.join(''),
  });
}

async function decide(action, done) {
  try {
    const { data } = await core().apiPost(url(bulletin.id, action), {});
    show(data);
    S().setNotice(null);
    await S().refresh();
    core().loadNotifications();
    core().toast(done, 'success');
  } catch (error) { core().toast(U().errText(error), 'error'); }
}
async function busy(el, work) {
  AppUI.setButtonLoading(el, true, 'Aguarde…');
  try { await work(); } finally { if (el.isConnected) AppUI.setButtonLoading(el, false); }
}
async function sendFromDetail(confirm) {
  const b = bulletin;
  if (confirm && !(await core().confirmar(b.state === 'uncertain'
    ? 'Enviar de novo? Faça-o só depois de ver no portal do SIBA que este boletim não está lá. Um boletim repetido tem de ser resolvido com o SIBA.'
    : 'Enviar os dados novos? O SIBA recebe um segundo boletim desta pessoa. Para corrigir ou anular o primeiro, contacte siba@ssi.gov.pt.', { label: 'Enviar de novo' }))) return;
  const result = await S().send(b, { confirm });
  if (result) show(result);
}

// ── Dados da pessoa ──
const FIELDS = [
  ['first_name', 'Nome próprio', 'text', 'name'], ['last_name', 'Apelido', 'text', 'name'],
  ['nationality', 'Nacionalidade', 'country', 'nationality'], ['birth_date', 'Data de nascimento', 'birth', 'birth_date'],
  ['document_type', 'Tipo de documento', 'document', 'document_type'], ['document_number', 'Número do documento', 'text', 'document_number'],
  ['document_issuer_country', 'País emissor do documento', 'country', 'document_issuer_country'], ['residence_country', 'País de residência', 'country', 'residence_country'],
  ['city', 'Localidade de residência', 'text', 'city'],
];
const DOCUMENT_TYPES = [['passaporte', 'Passaporte'], ['cc', 'Cartão de cidadão'], ['bi', 'Bilhete de identidade'], ['nie', 'NIE'], ['outro', 'Outro']];

// Os países que o SIBA aceita, com o nome que o resto da aplicação usa.
async function loadCountries() {
  if (countries) return countries;
  const { data } = await core().apiGet(`${U().API}/countries`);
  const known = new Map(AppModules.hospedes.COUNTRIES.map(c => [c.code, c.name]));
  countries = data.map(c => ({ code: c.iso2, name: known.get(c.iso2) || c.name })).sort((a, b) => a.name.localeCompare(b.name, 'pt'));
  return countries;
}

async function loadPerson(b) {
  const { guest_id: guestId, position } = b.person;
  const own = guestId ? (await core().apiGet(`/api/guests/${encodeURIComponent(guestId)}`)).data : {};
  if (position === null && guestId) return { data: own };
  const reservation = (await core().apiGet(`/api/reservations/${encodeURIComponent(b.reservation_id)}`)).data;
  const raw = reservation.guests_data;
  const listed = (typeof raw === 'string' ? JSON.parse(raw || '[]') : raw) || [];
  const copy = position === null ? {} : listed[position] || {};
  return { data: { ...own, ...Object.fromEntries(Object.entries(copy).filter(([, v]) => v !== null && v !== undefined && v !== '')) }, listed, reservation };
}

async function openPerson(b, { fromDetail = false } = {}) {
  if (!b) return;
  try {
    const [list, loaded] = await Promise.all([loadCountries(), loadPerson(b)]);
    person = { b, fromDetail, ...loaded };
    drawPerson(list);
  } catch (error) { core().toast(U().errText(error, 'Não foi possível abrir os dados.'), 'error'); }
}

function drawPerson(list) {
  const { esc, personName } = U();
  const { b, data } = person;
  const names = String(data.name || '').trim().split(/\s+/).filter(Boolean);
  const values = { ...data, first_name: data.first_name || (data.last_name ? '' : names[0]) || '', last_name: data.last_name || (data.first_name ? '' : names.slice(1).join(' ')) || '',
    nationality: data.nationality || data.country || '', birth_date: window.ReservationDates.formatPtDate(data.birth_date) || data.birth_date || '' };
  const problem = Object.fromEntries((b.issues || []).map(i => [i.field, i]));
  const option = (value, label, current, flag = '') => `<option value="${esc(value)}"${flag ? ` data-flag="${esc(flag)}"` : ''}${value === current ? ' selected' : ''}>${esc(label)}</option>`;
  const control = (key, type, invalid) => {
    const attrs = `class="form-control" id="siba-p-${key}" name="${key}"${invalid ? ` aria-invalid="true" aria-describedby="siba-p-${key}-erro"` : ''}`;
    const value = values[key] || '';
    if (type === 'country') return `<select ${attrs}>${option('', '— Escolher —', value)}${value && !list.some(c => c.name === value) ? option(value, value, value) : ''}${list.map(c => option(c.name, c.name, value, c.code)).join('')}</select>`;
    if (type === 'document') return `<select ${attrs}>${option('', '— Escolher —', value)}${DOCUMENT_TYPES.map(([id, label]) => option(id, label, value)).join('')}</select>`;
    return `<input ${attrs} type="text" autocomplete="off" value="${esc(value)}"${type === 'birth' ? ' inputmode="numeric" placeholder="dd-mm-aaaa ou só o ano"' : ''}>`;
  };
  AppUI.closeDialog(DIALOG);
  AppUI.openDialog({
    id: FORM, className: 'siba-dialog', title: `Dados de ${esc(b.person.name ? personName(b) : 'mais um hóspede')}`,
    body: `${b.state === 'rejected' && b.error ? `<p class="siba-note is-bad">O SIBA recusou: ${esc(b.error.message)}</p>` : ''}
      <p>Escreva os dados como estão no documento. Ficam também na ${b.person.main ? 'ficha do hóspede' : 'reserva'}.</p>
      <form id="siba-person-form" class="form-grid siba-form" data-on-submit="siba-person-save" novalidate>
      ${FIELDS.map(([key, label, type, issue]) => {
        const bad = problem[issue] && !(key === 'first_name' && values.first_name);
        return `<div class="form-group${bad ? ' is-invalid' : ''}"><label class="form-label" for="siba-p-${key}">${label}</label>${control(key, type, bad)}
          ${bad ? `<small class="siba-erro" id="siba-p-${key}-erro">${esc(problem[issue].message)}</small>` : ''}</div>`;
      }).join('')}</form><p class="siba-erro" id="siba-person-error" role="alert"></p>`,
    footer: `<button type="button" class="btn btn-ghost" data-dialog-close>Cancelar</button>
      <button type="submit" form="siba-person-form" class="btn btn-primary" id="siba-person-save">Guardar</button>`,
  });
  const form = document.getElementById('siba-person-form');
  form.querySelectorAll('select').forEach(select => AppUI.enhanceSelect(select, { noSearch: select.name === 'document_type' }));
  const first = form.querySelector('.is-invalid');
  (first?.querySelector('.app-select-button, input') || form.querySelector('input'))?.focus({ preventScroll: true });
}

function readPerson() {
  const form = document.getElementById('siba-person-form');
  const values = Object.fromEntries(FIELDS.map(([key]) => [key, form.elements[key].value.trim() || null]));
  if (!values.last_name && !values.first_name) throw Object.assign(new Error('Indique o nome.'), { field: 'last_name' });
  if (values.birth_date) {
    // Há documentos só com o ano: 1 de janeiro, como manda o SIBA.
    const iso = /^\d{4}$/.test(values.birth_date) ? `${values.birth_date}-01-01` : window.ReservationDates.normalizeIsoDate(values.birth_date);
    if (!iso || iso < '1890-01-01' || iso >= window.ReservationDates.localIso()) throw Object.assign(new Error('Data de nascimento inválida. Use dd-mm-aaaa ou só o ano.'), { field: 'birth_date' });
    values.birth_date = iso;
  }
  values.country = values.nationality;
  return values;
}

async function savePerson() {
  const { b, listed, reservation, fromDetail } = person;
  const error = document.getElementById('siba-person-error');
  const button = document.getElementById('siba-person-save');
  error.textContent = '';
  let values;
  try { values = readPerson(); } catch (problem) {
    error.textContent = problem.message;
    document.getElementById(`siba-p-${problem.field}`)?.focus();
    return;
  }
  AppUI.setButtonLoading(button, true, 'A guardar…');
  try {
    if (b.person.guest_id) await core().apiPut(`/api/guests/${encodeURIComponent(b.person.guest_id)}`, values);
    else {
      // Acompanhante ainda sem ficha: entra nos dados da reserva, que a cria.
      const next = listed.slice();
      const entry = { ...(listed[b.person.position] || {}), ...values, name: [values.first_name, values.last_name].filter(Boolean).join(' ') };
      if (b.person.position === null) next.push(entry); else next[b.person.position] = entry;
      const saved = await core().putReservationConfirmingTotal(b.reservation_id, { guests_data: next }, reservation.total_amount);
      if (!saved) { AppUI.setButtonLoading(button, false); return; }
    }
  } catch (failure) {
    error.textContent = U().errText(failure, 'Não foi possível guardar. Verifique a ligação.');
    AppUI.setButtonLoading(button, false);
    return;
  }
  AppUI.closeDialog(FORM);
  person = null;
  core().toast('Dados guardados.', 'success');
  await S().refresh();
  core().loadNotifications();
  // Quem comunica no portal segue logo para os dados a copiar.
  if (fromDetail || S().isManual(b)) await openBulletin(b.id);
}

const DETAIL_ACTIONS = {
  mark: el => busy(el, async () => { const b = bulletin; if (await S().mark(b.id, U().personName(b))) AppUI.closeDialog(DIALOG); }),
  undo: el => busy(el, () => decide('/reopen', 'Marcação desfeita.')),
  ack: el => busy(el, () => decide('/acknowledge', 'Aviso retirado.')),
  send: el => busy(el, () => sendFromDetail(false)),
  resend: el => busy(el, () => sendFromDetail(true)),
  edit: () => openPerson(bulletin, { fromDetail: true }),
  reservation: () => core().abrirReserva(bulletin.reservation_id),
  guest: () => core().abrirHospede(bulletin.person.guest_id),
};
AppActions.register({
  'siba-copy': async (el, event, [value]) => {
    let ok = true;
    try { await navigator.clipboard.writeText(value); } catch { ok = false; }
    if (!ok) { core().toast('Não foi possível copiar. Selecione o texto.', 'error'); return; }
    document.querySelectorAll('.siba-copy.is-done').forEach(button => { button.classList.remove('is-done'); button.innerHTML = U().ic('copy', 15); });
    el.classList.add('is-done');
    el.innerHTML = U().ic('check', 15);
    if (window.lucide) lucide.createIcons();
  },
  'siba-detail': (el, event, [action]) => DETAIL_ACTIONS[action](el),
}, 'click');
AppActions.register({ 'siba-person-save': (el, event) => { event.preventDefault(); return savePerson(); } }, 'submit');

AppModules.onReset('features/siba/boletim.js', () => { bulletin = null; person = null; });
})();
