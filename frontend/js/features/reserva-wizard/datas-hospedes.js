// Estado privado; interface partilhada em AppModules.reservas.
(() => {
AppModules.define('reservas', {
  _availTimer: { get: () => _availTimer, set: value => { _availTimer = value; } },
  _unavailableSuites: { get: () => _unavailableSuites, set: value => { _unavailableSuites = value; } },
  formatDateForBirthInput: { get: () => formatDateForBirthInput },
  keepNameParts: { get: () => keepNameParts },
  nameParts: { get: () => nameParts },
  setField: { get: () => setField },
  getBirthDateValue: { get: () => getBirthDateValue },
  getExtraOccupancyCharge: { get: () => getExtraOccupancyCharge },
  handleBirthDateInput: { get: () => handleBirthDateInput },
  normalizeBirthDateInput: { get: () => normalizeBirthDateInput },
  renderExtraGuests: { get: () => renderExtraGuests },
  renderWizChildAges: { get: () => renderWizChildAges },
  updateSpecialRateHints: { get: () => updateSpecialRateHints },
  wizEffectiveBirthDates: { get: () => wizEffectiveBirthDates },
  wizChildrenAges: { get: () => wizChildrenAges },
  wizParentOf: { get: () => wizParentOf },
});

function getExtraOccupancyCharge(suite, numGuests, nights, birthDates = [], checkIn = null) {
  return window.ReservationPricing?.getExtraOccupancyCharge(suite, numGuests, nights, birthDates, checkIn) || 0;
}

function normalizeExtraOccupancyOptionsForPrice(suite) {
  return window.ReservationPricing?.normalizeExtraOccupancyOptions(suite) || [];
}

function getGuestBirthDatesFromUi() {
  return [
    getBirthDateValue(document.getElementById('f-nascimento')),
    ...Array.from(document.querySelectorAll('.extra-guest-row [data-field="birth_date"]')).map(el => getBirthDateValue(el))
  ].filter(Boolean);
}

// ── Idades das crianças (seleção rápida, como no formulário público) ──

function wizChildRowBirthDates() {
  return Array.from(document.querySelectorAll('.extra-guest-row[data-is-child="true"] [data-field="birth_date"]'))
    .map(el => getBirthDateValue(el) || null);
}

function renderWizChildAges() {
  const wrap = document.getElementById('resf-child-ages');
  if (!wrap) return;
  const count = parseInt(document.getElementById('f-num-criancas')?.value) || 0;
  if (count <= 0) { wrap.style.display = 'none'; wrap.innerHTML = ''; return; }

  const ci = AppModules.core.normalizeIsoDateValue(document.getElementById('f-checkin')?.value) || window.ReservationDates.localIso();
  const prev = Array.from(wrap.querySelectorAll('select')).map(s => s.value);
  const rowAges = wizChildRowBirthDates().map(d => (d ? getAgeAtDate(d, ci) : null));

  let html = '<label class="form-label">Idade das crianças</label><div style="display:flex;flex-wrap:wrap;gap:8px;">';
  for (let i = 0; i < count; i++) {
    // Preferência: valor já escolhido → idade derivada da ficha da criança → vazio
    const sel = prev[i] || (rowAges[i] != null && rowAges[i] >= 0 ? String(Math.min(rowAges[i], 17)) : '');
    let opts = '<option value="">Idade</option>';
    for (let a = 0; a <= 17; a++) opts += `<option value="${a}"${String(a) === sel ? ' selected' : ''}>${a} ano${a !== 1 ? 's' : ''}</option>`;
    html += `<label style="flex:1;min-width:110px;display:flex;flex-direction:column;gap:3px;">
      <select class="form-control" data-wiz-child-age="${i}" data-on-change="datas-hospedes-on-wiz-child-age-change-afbbccf">${opts}</select>
      <small class="wiz-child-age-hint" style="font-size:11px;color:var(--cinza);min-height:14px;"></small>
    </label>`;
  }
  html += '</div>';
  wrap.innerHTML = html;
  wrap.style.display = '';
  updateWizChildAgeHints();
}

function onWizChildAgeChange() {
  updateWizChildAgeHints();
  AppModules.reservas.calcTotal();
}

function updateWizChildAgeHints() {
  const suite = AppModules.core.accommodations.find(a => a.id === document.getElementById('f-aloj')?.value);
  const babyLimit = Number(suite?.baby_age_limit ?? 2);
  const childLimit = Number(suite?.child_age_limit ?? 12);
  const babyPrice = Number(suite?.baby_price ?? 0);
  const childPrice = Number(suite?.child_price ?? 0);
  document.querySelectorAll('#resf-child-ages [data-wiz-child-age]').forEach(sel => {
    const hint = sel.parentElement?.querySelector('.wiz-child-age-hint');
    if (!hint) return;
    if (sel.value === '' || !suite) { hint.textContent = ''; return; }
    const age = Number(sel.value);
    if (age < babyLimit) hint.textContent = babyPrice > 0 ? `Bebé · ${ReservationMoney.format(babyPrice)}/noite` : 'Bebé · sem custo';
    else if (age < childLimit) hint.textContent = childPrice > 0 ? `Criança · ${ReservationMoney.format(childPrice)}/noite` : 'Criança · sem custo';
    else hint.textContent = 'Preço de adulto';
  });
}

// Converte cada idade escolhida numa data de nascimento aproximada alinhada ao
// check-in (idade-ao-check-in = idade escolhida), como no formulário público.
function wizChildAgeBirthDates() {
  const ci = AppModules.core.normalizeIsoDateValue(document.getElementById('f-checkin')?.value) || window.ReservationDates.localIso();
  const year = Number(ci.slice(0, 4));
  const monthDay = ci.slice(4); // "-MM-DD"
  return Array.from(document.querySelectorAll('#resf-child-ages [data-wiz-child-age]')).map(s =>
    s.value === '' ? null : `${year - Number(s.value)}${monthDay}`
  );
}

// Datas de nascimento efetivas para o cálculo: adultos primeiro (posições sem
// desconto), depois as crianças — data explícita da ficha da criança quando
// preenchida, senão a derivada da idade escolhida.
function wizEffectiveBirthDates() {
  const adults = parseInt(document.getElementById('f-num-adultos')?.value) || 1;
  const children = parseInt(document.getElementById('f-num-criancas')?.value) || 0;
  if (!children) return getGuestBirthDatesFromUi();
  const rowDates = wizChildRowBirthDates();
  const ageDates = wizChildAgeBirthDates();
  const childDates = [];
  for (let i = 0; i < children; i++) childDates.push(rowDates[i] || ageDates[i] || null);
  return [...Array(adults).fill(null), ...childDates];
}

// Idades das crianças escolhidas (taxa turística: isenção por idade); vazio
// se não houver crianças ou nenhuma idade escolhida.
function wizChildrenAges() {
  const children = parseInt(document.getElementById('f-num-criancas')?.value) || 0;
  if (!children) return [];
  return Array.from(document.querySelectorAll('#resf-child-ages [data-wiz-child-age]')).slice(0, children)
    .map(sel => (sel.value === '' ? null : Number(sel.value)));
}

// Alojamento principal de uma unidade (herança do limite de isenção).
function wizParentOf(accommodation) {
  return accommodation?.parent_id ? AppModules.core.accommodations.find(p => p.id === accommodation.parent_id) || null : null;
}

function formatDateForBirthInput(value) {
  return window.ReservationDates?.formatPtDate(value) || value || '';
}

// Um país gravado que não esteja nesta lista (pré-check-in, SIBA) entra como
// opção: sem isto o campo ficava vazio e o valor perdia-se ao guardar.
function setField(el, value) {
  if (!el) return;
  if (el.tagName === 'SELECT' && value && ![...el.options].some(o => o.value === value)) el.add(new Option(value, value));
  el.value = value || '';
}

// O nome próprio e o apelido como estão na ficha: ao guardar sem mudar o nome não
// se volta a parti-lo no primeiro espaço («Ana Maria | Silva»). Um boletim do
// SIBA leva os dois em separado.
function keepNameParts(input, g) {
  if (!input) return;
  input.dataset.first = g?.first_name || '';
  input.dataset.last = g?.last_name || '';
}
function nameParts(input) {
  const full = (input?.value || '').trim();
  const { first = '', last = '' } = input?.dataset || {};
  if (full && [first, last].filter(Boolean).join(' ') === full) return { first_name: first, last_name: last };
  const parts = full.split(' ');
  return { first_name: parts[0] || '', last_name: parts.slice(1).join(' ') };
}

// Só o ano (há documentos sem dia nem mês): 1 de janeiro, a regra do SIBA.
function normalizeBirthDateValue(value) {
  if (/^\d{4}$/.test(String(value || '').trim())) value = `${String(value).trim()}-01-01`;
  return window.ReservationDates?.normalizeIsoDate(value, {
    minYear: 1900,
    maxYear: new Date().getFullYear()
  }) || '';
}

function isValidDateParts(year, month, day) {
  return window.ReservationDates?.isValidDateParts(year, month, day, {
    minYear: 1900,
    maxYear: new Date().getFullYear()
  }) || false;
}

function getBirthDateValue(input) {
  return normalizeBirthDateValue(input?.value || '');
}

function handleBirthDateInput(input) {
  const digits = String(input.value || '').replace(/\D/g, '');
  if (digits.length === 8) normalizeBirthDateInput(input);
}

function normalizeBirthDateInput(input) {
  if (!input) return;
  const iso = normalizeBirthDateValue(input.value);
  if (iso) input.value = formatDateForBirthInput(iso);
  AppModules.reservas.calcTotal();
  updateSpecialRateHints();
}

function getAgeSpecialRates(suite, birthDates = [], checkIn = null) {
  return window.ReservationPricing?.getAgeSpecialRates(suite, birthDates, checkIn) || [];
}

function getAgeSpecialRateInfo(suite, birthDate, checkIn = null) {
  if (!suite || !birthDate || !checkIn) return null;
  const age = getAgeAtDate(birthDate, checkIn);
  if (age === null) return null;
  const babyLimit = Number(suite.baby_age_limit ?? 2);
  const childLimit = Number(suite.child_age_limit ?? 12);
  if (age <= babyLimit) {
    return { type: 'bebé', label: 'Preço de bebé aplicado', price: Number(suite.baby_price ?? 0), age };
  }
  if (age > babyLimit && age < childLimit) {
    return { type: 'criança', label: 'Preço de criança aplicado', price: Number(suite.child_price ?? 0), age };
  }
  return null;
}

function updateSpecialRateHints() {
  const suite = AppModules.core.accommodations.find(a => a.id === document.getElementById('f-aloj')?.value);
  const checkIn = document.getElementById('f-checkin')?.value || window.ReservationDates.localIso();
  const included = Math.max(1, Math.min(
    Number(suite?.base_guests_included) || Math.min(Number(suite?.max_guests) || 2, 2),
    Number(suite?.max_guests) || 20
  ));
  const setHint = (el, birthDate, guestIndex = 0) => {
    if (!el) return;
    const info = getAgeSpecialRateInfo(suite, birthDate, checkIn);
    el.style.display = info ? '' : 'none';
    if (!info) {
      el.textContent = '';
      return;
    }
    const applied = guestIndex >= included;
    el.textContent = `${info.label}${applied ? '' : ' se for hóspede adicional'} · ${ReservationMoney.format(info.price)}/noite`;
  };

  setHint(
    document.getElementById('f-nascimento-rate-hint'),
    getBirthDateValue(document.getElementById('f-nascimento')),
    0
  );
  document.querySelectorAll('.extra-guest-row').forEach((row, idx) => {
    setHint(
      row.querySelector('.guest-rate-hint'),
      getBirthDateValue(row.querySelector('[data-field="birth_date"]')),
      idx + 1
    );
  });
}

function getAgeAtDate(birthDate, refDate) {
  return window.ReservationDates?.ageAtDate(birthDate, refDate) ?? null;
}

function renderExtraGuests() {
  const n = parseInt(document.getElementById('f-num-hospedes').value) || 1;
  const wrap = document.getElementById('extra-guests-wrap');
  const container = document.getElementById('extra-guests-container');
  if (!wrap || !container) return;
  if (n <= 1) { wrap.style.display = 'none'; container.innerHTML = ''; return; }
  wrap.style.display = '';

  const existing = Array.from(container.querySelectorAll('.extra-guest-row')).map(row => ({
    guest_id:        row.dataset.guestId || '',
    nome_completo:   row.querySelector('[data-field="nome_completo"]')?.value   || '',
    first:           row.querySelector('[data-field="nome_completo"]')?.dataset.first || '',
    last:            row.querySelector('[data-field="nome_completo"]')?.dataset.last || '',
    residence:       row.querySelector('[data-field="residence"]')?.value       || '',
    city:            row.querySelector('[data-field="city"]')?.value            || '',
    email:           row.querySelector('[data-field="email"]')?.value           || '',
    tel_prefix:      row.querySelector('[data-field="tel_prefix"]')?.value      || '+351',
    tel_num:         row.querySelector('[data-field="tel_num"]')?.value         || '',
    country:         row.querySelector('[data-field="country"]')?.value         || '',
    birth_date:      formatDateForBirthInput(row.querySelector('[data-field="birth_date"]')?.value || ''),
    birth_city:      row.querySelector('[data-field="birth_city"]')?.value      || '',
    doc_type:        row.querySelector('[data-field="doc_type"]')?.value        || '',
    doc_number:      row.querySelector('[data-field="doc_number"]')?.value      || '',
    doc_emissor:     row.querySelector('[data-field="doc_emissor"]')?.value     || '',
    nif:             row.querySelector('[data-field="nif"]')?.value             || '',
  }));

  const prefixOpts = AppModules.reservas.DIAL_COUNTRIES.map(c =>
    `<option value="${c.dial}" data-flag="${c.code.toLowerCase()}">${c.dial}</option>`
  ).join('');
  const countryOpts = '<option value="">— País —</option>' +
    AppModules.reservas.DIAL_COUNTRIES.map(c => `<option value="${c.name}" data-flag="${c.code.toLowerCase()}">${c.name}</option>`).join('');

  const numAdultos = parseInt(document.getElementById('f-num-adultos')?.value) || 1;
  const parts = [];
  for (let i = 2; i <= n; i++) {
    const idx = i - 2;
    const p = existing[idx] || {};
    const isChild = i > numAdultos;
    const rowLabel = isChild ? `Hóspede ${i} — criança` : `Hóspede ${i}`;
    parts.push(`
      <div class="extra-guest-row" data-extra-idx="${idx}" data-is-child="${isChild}" data-guest-id="${AppModules.core.escapeHtml(p.guest_id || '')}" style="background:var(--cinza-claro);border-radius:10px;padding:14px;margin-bottom:12px;">
        <div style="font-size:12px;font-weight:700;color:var(--cinza);text-transform:uppercase;letter-spacing:.5px;margin-bottom:10px;">${rowLabel}</div>
        ${!isChild ? `<div class="form-group form-full" style="margin-bottom:12px;">
          <label class="form-label">Pesquisa rápida (hóspede existente)</label>
          <div class="guest-search-wrap">
            <input class="form-control extra-guest-search-input" placeholder="Nome, email ou telefone…" autocomplete="off"
              ${AppActions.attrs("input", "datas-hospedes-extra-guest-search-dd52ef7", [idx])}>
            <div class="guest-drop" id="extra-guest-drop-${idx}"></div>
          </div>
        </div>` : ''}
        <div class="form-grid" style="margin:0;gap:12px;">
          <div class="form-group form-full" style="margin-bottom:0;">
            <label class="form-label">Nome Completo <span class="req-star">*</span></label>
            <input class="form-control" data-field="nome_completo" placeholder="Nome completo" data-first="${AppModules.core.escapeHtml(p.first || '')}" data-last="${AppModules.core.escapeHtml(p.last || '')}" value="${AppModules.core.escapeHtml(p.nome_completo || '')}" autocomplete="off">
          </div>
          ${!isChild ? `<div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Email</label>
            <input class="form-control" data-field="email" type="email" placeholder="email@exemplo.com" value="${p.email || ''}" autocomplete="off">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Telefone</label>
            <div class="phone-group">
              <select class="form-control phone-prefix" data-field="tel_prefix">${prefixOpts}</select>
              <input class="form-control phone-number" data-field="tel_num" type="tel" placeholder="912 345 678" value="${p.tel_num || ''}" autocomplete="off">
            </div>
          </div>` : ''}
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">País</label>
            <select class="form-control guest-country" data-field="country"
              data-on-change="datas-hospedes-update-extra-foreign-reqs-b3323d9">${countryOpts}</select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Data de Nascimento</label>
            <div class="birth-date-control">
              <input class="form-control birth-date-input" data-field="birth_date" type="text" inputmode="numeric" maxlength="10" placeholder="dd-mm-aaaa" data-date-format="pt" value="${formatDateForBirthInput(p.birth_date || '')}" data-on-input="datas-hospedes-handle-birth-date-input-6742f58" data-on-blur="datas-hospedes-normalize-birth-date-input-19ea83e" autocomplete="off">
              <button class="birth-date-picker-btn" type="button" data-on-click="datas-hospedes-open-52fb94f" aria-label="Abrir calendário">
                <i data-lucide="calendar-days"></i>
              </button>
            </div>
            <div class="guest-rate-hint"></div>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Local de Nascimento <span class="req-foreign-extra" style="display:none;color:var(--vermelho)">*</span></label>
            <input class="form-control" data-field="birth_city" placeholder="Cidade de nascimento" value="${p.birth_city || ''}" autocomplete="off">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Tipo de Documento <span class="req-foreign-extra" style="display:none;color:var(--vermelho)">*</span></label>
            <select class="form-control" data-field="doc_type">
              <option value="">— Selecionar —</option>
              <option value="cc">Cartão de Cidadão</option>
              <option value="bi">Bilhete de Identidade</option>
              <option value="passaporte">Passaporte</option>
              <option value="nie">NIE</option>
              <option value="outro">Outro</option>
            </select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Nº de Documento <span class="req-foreign-extra" style="display:none;color:var(--vermelho)">*</span></label>
            <input class="form-control" data-field="doc_number" placeholder="XX000000" value="${p.doc_number || ''}" autocomplete="off">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">País Emissor do Documento <span class="req-foreign-extra" style="display:none;color:var(--vermelho)">*</span></label>
            <select class="form-control" data-field="doc_emissor">${countryOpts}</select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">País de residência</label>
            <select class="form-control" data-field="residence">${countryOpts}</select>
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">Localidade de residência</label>
            <input class="form-control" data-field="city" value="${AppModules.core.escapeHtml(p.city || '')}" autocomplete="off">
          </div>
          <div class="form-group" style="margin-bottom:0;">
            <label class="form-label">NIF</label>
            <input class="form-control" data-field="nif" placeholder="000 000 000" value="${p.nif || ''}" autocomplete="off">
          </div>
        </div>
      </div>`);
  }
  container.innerHTML = parts.join('');

  // Attach date pickers to newly inserted birth date inputs
  if (window.AppDatePicker) {
    container.querySelectorAll('.birth-date-input').forEach(input =>
      AppDatePicker.attach(input, { isBirthDate: true })
    );
  }

  // Restore select values + update foreign requirements after DOM insertion
  container.querySelectorAll('.extra-guest-row').forEach((row, idx) => {
    const p = existing[idx] || {};
    const prefixSel = row.querySelector('[data-field="tel_prefix"]');
    if (prefixSel && p.tel_prefix) prefixSel.value = p.tel_prefix;
    const countrySel = row.querySelector('[data-field="country"]');
    if (p.country) setField(countrySel, p.country);
    const docSel = row.querySelector('[data-field="doc_type"]');
    if (docSel && p.doc_type) docSel.value = p.doc_type;
    const emissorSel = row.querySelector('[data-field="doc_emissor"]');
    if (p.doc_emissor) setField(emissorSel, p.doc_emissor);
    const residenceSel = row.querySelector('[data-field="residence"]');
    if (p.residence) setField(residenceSel, p.residence);
    updateExtraForeignReqs(row);
  });

  AppModules.reservas.enhanceReservationSelects(container);
  AppUI.refreshDropdowns(container);
  if (window.lucide) lucide.createIcons();
  updateSpecialRateHints();
}

function updateExtraForeignReqs(row) {
  const isForeign = (row.querySelector('[data-field="country"]')?.value || '') !== 'Portugal'
    && row.querySelector('[data-field="country"]')?.value !== '';
  row.querySelectorAll('.req-foreign-extra').forEach(el => {
    el.style.display = isForeign ? '' : 'none';
  });
}

// ── EXTRA GUEST SEARCH ──
const _extraSearchTimers = {};
const _extraSearchResultsMap = {};

async function extraGuestSearch(q, idx) {
  const drop = document.getElementById(`extra-guest-drop-${idx}`);
  if (!drop) return;
  if (!q || q.length < 2) {
    _extraSearchResultsMap[idx] = [];
    drop.innerHTML = '';
    drop.classList.remove('open');
    return;
  }
  clearTimeout(_extraSearchTimers[idx]);
  _extraSearchTimers[idx] = setTimeout(async () => {
    try {
      const data = await AppModules.core.apiGet(`/api/guests?search=${encodeURIComponent(q)}`);
      _extraSearchResultsMap[idx] = (data.data || []).slice(0, 8);
      if (!_extraSearchResultsMap[idx].length) {
        drop.innerHTML = '<div style="padding:10px 14px;font-size:12px;color:var(--cinza);">Sem resultados</div>';
        drop.classList.add('open');
        return;
      }
      drop.innerHTML = _extraSearchResultsMap[idx].map((g, gIdx) => {
        const name = [g.first_name, g.last_name].filter(Boolean).join(' ') || g.name || '—';
        const meta = [g.email, g.phone].filter(Boolean).join(' · ');
        return `<div class="guest-drop-item" ${AppActions.attrs("click", "datas-hospedes-extra-guest-select-204e203", [idx, gIdx])}>
          <div class="gdi-name">${name.replace(/</g,'&lt;')}</div>
          <div class="gdi-meta">${meta.replace(/</g,'&lt;')}</div>
        </div>`;
      }).join('');
      drop.classList.add('open');
    } catch (e) { drop.classList.remove('open'); }
  }, 280);
}

function extraGuestSelect(idx, gIdx) {
  const g = (_extraSearchResultsMap[idx] || [])[gIdx];
  if (!g) return;
  const row = document.querySelector(`.extra-guest-row[data-extra-idx="${idx}"]`);
  if (!row) return;
  const setVal = (field, val) => { const el = row.querySelector(`[data-field="${field}"]`); setField(el, val); };
  row.dataset.guestId = g.id || '';
  setVal('nome_completo', [g.first_name, g.last_name].filter(Boolean).join(' ') || g.name || '');
  keepNameParts(row.querySelector('[data-field="nome_completo"]'), g);
  setVal('email',       g.email);
  const rawPhone = g.phone || '';
  const mc = AppModules.reservas.DIAL_COUNTRIES.find(c => rawPhone.startsWith(c.dial));
  setVal('tel_prefix',  mc ? mc.dial : '+351');
  setVal('tel_num',     mc ? rawPhone.slice(mc.dial.length).trim() : rawPhone);
  setVal('country',     g.country || g.nationality);
  setVal('birth_date',  formatDateForBirthInput(g.birth_date));
  setVal('birth_city',  g.birth_city);
  setVal('doc_type',    g.document_type);
  setVal('doc_number',  g.document_number);
  setVal('doc_emissor', g.document_issuer_country);
  setVal('residence',   g.residence_country);
  setVal('city',        g.city);
  setVal('nif',         g.nif);
  updateExtraForeignReqs(row);
  AppUI.refreshDropdowns(row);
  AppModules.reservas.calcTotal();
  const drop = document.getElementById(`extra-guest-drop-${idx}`);
  if (drop) { drop.innerHTML = ''; drop.classList.remove('open'); }
  const si = row.querySelector('.extra-guest-search-input');
  if (si) si.value = '';
  AppModules.core.toast('✅ Dados preenchidos.', 'success');
}

// ── WIZARD FUNCTIONS ──

let _unavailableSuites = new Set();
let _availTimer = null;


AppActions.register({
  "datas-hospedes-update-extra-foreign-reqs-b3323d9": (el, event, args) => { updateExtraForeignReqs(el.closest('.extra-guest-row')) },
  "datas-hospedes-on-wiz-child-age-change-afbbccf": (el, event, args) => { onWizChildAgeChange() },
}, "change");

AppActions.register({
  "datas-hospedes-handle-birth-date-input-6742f58": (el, event, args) => { handleBirthDateInput(el) },
}, "input");

AppActions.register({
  "datas-hospedes-normalize-birth-date-input-19ea83e": (el, event, args) => { normalizeBirthDateInput(el);AppModules.reservas.calcTotal();updateSpecialRateHints() },
}, "blur");

AppActions.register({
  "datas-hospedes-open-52fb94f": (el, event, args) => { AppDatePicker.open(el.closest('.birth-date-control').querySelector('.birth-date-input'),{isBirthDate:true}) },
}, "click");

AppActions.register({
  "datas-hospedes-extra-guest-select-204e203": (el, event, args) => { extraGuestSelect(args[0],args[1]) },
}, "click");

AppActions.register({
  "datas-hospedes-extra-guest-search-dd52ef7": (el, event, args) => { extraGuestSearch(el.value,args[0]) },
}, "input");

// Limpeza da funcionalidade ao sair ou trocar de organização.
AppModules.onReset('features/reserva-wizard/datas-hospedes.js', () => {
  _unavailableSuites = new Set();
  clearTimeout(_availTimer); clearInterval(_availTimer); _availTimer = null;
});

})();
