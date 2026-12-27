// Estado privado; interface partilhada em AppModules.booking.
(() => {
AppModules.define('booking', {
  applyVoucher: { get: () => applyVoucher },
  bindEvents: { get: () => bindEvents },
  clearStepError: { get: () => clearStepError },
  showFieldError: { get: () => showFieldError },
  showStepError: { get: () => showStepError },
  renderExtraGuests: { get: () => renderExtraGuests },
  renderVoucherStatus: { get: () => renderVoucherStatus },
});
const { t } = window.GuestI18n;

async function applyVoucher() {
  const code = (AppModules.booking.$('pb-voucher')?.value || '').trim().toUpperCase();
  const statusEl = AppModules.booking.$('pb-voucher-status');
  if (!statusEl) return;
  if (!code) {
    AppModules.booking._voucherData = null;
    statusEl.style.display = 'none';
    AppModules.booking.recalc();
    return;
  }
  statusEl.style.display = '';
  statusEl.dataset.state = 'checking';
  statusEl.style.background = '#f5f5f5';
  statusEl.style.color = '#666';
  statusEl.textContent = t('A verificar...');
  try {
    const res = await AppModules.booking.api(`/api/public/booking/${AppModules.booking.state.slug}/voucher?code=${encodeURIComponent(code)}`);
    AppModules.booking._voucherData = res.data;
    statusEl.dataset.state = 'ok';
    statusEl.style.background = '#f0faf4';
    statusEl.style.color = '#2d6a4f';
    renderVoucherStatus();
    AppModules.booking.recalc();
  } catch (err) {
    AppModules.booking._voucherData = null;
    statusEl.dataset.state = 'error';
    statusEl.style.background = '#fef0f0';
    statusEl.style.color = '#c0392b';
    statusEl.textContent = err.message;
    AppModules.booking.recalc();
  }
}

// Texto do código aplicado (também ao mudar de língua). Um erro sai, para não
// ficar na língua anterior.
function renderVoucherStatus() {
  const statusEl = AppModules.booking.$('pb-voucher-status');
  const voucher = AppModules.booking._voucherData;
  if (statusEl && voucher) statusEl.textContent = `✓ ${voucher.description ? voucher.description + ' · ' : ''}${window.ReservationPricing.voucherLabel(voucher)}`;
  else if (statusEl) statusEl.style.display = 'none';
}

let _availTimer = null;
function scheduleAvailabilityFetch() {
  clearTimeout(_availTimer);
  _availTimer = setTimeout(fetchAvailability, 300);
}

function showStepError(msg) {
  const el = AppModules.booking.$('step-error');
  if (!el) return;
  el.textContent = msg;
  el.style.display = '';
  el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

function clearStepError() {
  const el = AppModules.booking.$('step-error');
  if (el) el.style.display = 'none';
  document.querySelectorAll('.pb-field-error').forEach(node => node.remove());
  document.querySelectorAll('[aria-invalid="true"]').forEach(node => node.removeAttribute('aria-invalid'));
}

// Erro junto do campo (em vez de só no topo do passo).
function showFieldError(input, message) {
  AppModules.booking.clearStepError();
  const holder = input.closest('label') || input.parentElement;
  const note = document.createElement('small');
  note.className = 'pb-field-error';
  note.setAttribute('role', 'alert');
  note.textContent = message;
  holder.appendChild(note);
  input.setAttribute('aria-invalid', 'true');
  // O erro sai assim que o hóspede mexe no campo.
  const clear = () => { note.remove(); input.removeAttribute('aria-invalid'); };
  input.addEventListener('input', clear, { once: true });
  input.addEventListener('change', clear, { once: true });
  input.scrollIntoView({ behavior: 'smooth', block: 'center' });
  input.focus({ preventScroll: true });
}

function bindEvents() {
  AppModules.booking.setupCountrySearch('pb-country', 'pb-country-dropdown', AppModules.booking.recalc);
  AppModules.booking.setupPhoneCodeSearch();

  const checkinEl = AppModules.booking.$('pb-checkin');
  const checkoutEl = AppModules.booking.$('pb-checkout');
  function openCheckin() {
    AppDatePicker.open(checkinEl, {
      onChange: (isoDate) => {
        if (!AppModules.booking.iso(checkoutEl.value)) {
          setTimeout(() => AppDatePicker.open(checkoutEl, { minDate: isoDate }), 60);
        }
      }
    });
  }
  function openCheckout() {
    AppDatePicker.open(checkoutEl, { minDate: AppModules.booking.iso(checkinEl.value) || undefined });
  }
  checkinEl.addEventListener('focus', openCheckin);
  checkinEl.addEventListener('click', openCheckin);
  checkinEl.addEventListener('input', () => {
    if (checkinEl.value.replace(/\D/g, '').length === 8) checkinEl.value = AppModules.booking.ptDate(checkinEl.value);
    clearStepError();
    AppModules.booking.recalc();
  });
  checkoutEl.addEventListener('focus', openCheckout);
  checkoutEl.addEventListener('click', openCheckout);
  checkoutEl.addEventListener('input', () => {
    if (checkoutEl.value.replace(/\D/g, '').length === 8) checkoutEl.value = AppModules.booking.ptDate(checkoutEl.value);
    clearStepError();
    AppModules.booking.recalc();
  });
  const birthEl = AppModules.booking.$('pb-birth');
  birthEl.addEventListener('focus', () => AppDatePicker.open(birthEl, { isBirthDate: true }));
  birthEl.addEventListener('click', () => AppDatePicker.open(birthEl, { isBirthDate: true }));
  AppModules.booking.$('pb-children').addEventListener('input', () => { clearStepError(); AppModules.booking.renderChildAges(); AppModules.booking.recalc(); });
  ['pb-checkin','pb-checkout','pb-adults','pb-children','pb-birth'].forEach(id => AppModules.booking.$(id).addEventListener('change', () => {
    // Um erro do passo (ex.: estadia mínima) deixa de valer assim que o hóspede
    // altera datas, hóspedes ou quarto; validateStep volta a avaliá-lo.
    clearStepError();
    scheduleAvailabilityFetch();
    AppModules.booking.renderChildAges();
    if (id === 'pb-adults' || id === 'pb-children') renderExtraGuests();
    AppModules.booking.recalc();
  }));
  AppModules.booking.$('unit-list').addEventListener('click', (e) => {
    const card = e.target.closest('.unit-card');
    if (!card || card.classList.contains('blocked')) return;
    AppModules.booking.state.selectedUnitId = card.dataset.unit;
    clearStepError();
    AppModules.booking.renderUnits();
    AppModules.booking.recalc();
  });
  const voucherInput = AppModules.booking.$('pb-voucher');
  voucherInput?.addEventListener('input', () => {
    const typedCode = voucherInput.value.trim().toUpperCase();
    if (typedCode === AppModules.booking._voucherData?.code) return;
    AppModules.booking._voucherData = null;
    const statusEl = AppModules.booking.$('pb-voucher-status');
    if (statusEl) statusEl.style.display = 'none';
    AppModules.booking.recalc();
  });
  voucherInput?.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); applyVoucher(); } });
  AppModules.booking.$('next-btn').addEventListener('click', AppModules.booking.nextStep);
  AppModules.booking.$('prev-btn').addEventListener('click', AppModules.booking.prevStep);
  AppModules.booking.$('public-booking-form').addEventListener('submit', event => {
    event.preventDefault();
    AppModules.booking.nextStep();
  });
  renderExtraGuests();
}

async function fetchAvailability() {
  const ci = AppModules.booking.iso(AppModules.booking.$('pb-checkin').value);
  const co = AppModules.booking.iso(AppModules.booking.$('pb-checkout').value);
  if (!ci || !co || AppModules.booking.nights() <= 0) {
    AppModules.booking.state.availability = [];
    AppModules.booking.renderUnits();
    return;
  }
  const guests = AppModules.booking.totalGuests();
  const payload = await AppModules.booking.api(`/api/public/booking/${AppModules.booking.state.slug}/availability?check_in=${ci}&check_out=${co}&num_guests=${guests}`).catch(() => null);
  AppModules.booking.state.availability = payload?.data || [];
  // A escolha (quarto ou casa inteira) deixou de estar disponível: passa para
  // o primeiro quarto livre, ou para nenhuma escolha.
  const selection = AppModules.booking.selectionAvailability();
  if (selection && !selection.available) {
    AppModules.booking.state.selectedUnitId = AppModules.booking.state.units.find(u => AppModules.booking.availabilityFor(u.id)?.available)?.id || '';
  }
  AppModules.booking.renderUnits();
  // O resumo foi calculado antes de a disponibilidade chegar.
  AppModules.booking.recalc();
}

const guestDrafts = new Map();
function renderExtraGuests() {
  const count = Math.max(1, AppModules.booking.totalGuests());
  const wrap = AppModules.booking.$('extra-guests');
  wrap.querySelectorAll('.extra-guest-box').forEach(section => {
    const index = Number(section.dataset.guestIndex);
    guestDrafts.set(index, {
      index,
      name: section.querySelector('[data-field="name"]')?.value || '',
      email: section.querySelector('[data-field="email"]')?.value || '',
      phone_code: section.querySelector('input[data-field="phone_code"]')?.value || '+351',
      phone: section.querySelector('[data-field="phone"]')?.value || '',
      country: section.querySelector('[data-field="country"]')?.value || '',
      birth_date: section.querySelector('[data-field="birth_date"]')?.value || ''
    });
  });

  // A versão nova pede aos acompanhantes só o nome; o resto fica para o pré-check-in.
  const nameOnly = AppModules.booking.novo?.companionsNameOnly === true;
  const parts = [];
  for (let i = 2; i <= count; i++) {
    const prev = guestDrafts.get(i) || {};
    const country = prev.country || '';

    parts.push(`
      <div class="extra-guest-box" data-guest-index="${i}" style="border-top: 1px solid var(--line); padding-top: 18px; margin-top: 18px;">
        <h3 style="margin: 0 0 18px; font-size: 18px; color: var(--brand);">${t`Hóspede ${i}`}</h3>
        <label>
          <span>${t('Nome completo')} <em class="opt-hint">${t('(opcional — pode indicar no pré-check-in)')}</em></span>
          <input data-field="name" value="${AppModules.booking.escapeHtml(prev.name || '')}" placeholder="${t('Nome completo')}" autocomplete="off">
        </label>
        ${nameOnly ? '' : `<div class="field-grid two">
          <label>
            <span>${t('Email *')}</span>
            <input data-field="email" type="email" required value="${AppModules.booking.escapeHtml(prev.email || '')}" placeholder="${t('email@exemplo.com')}" autocomplete="off">
          </label>
          <label>
            <span>${t('Telefone *')}</span>
            <div class="phone-input-group">
              <div class="phone-code-wrap">
                <button type="button" class="phone-code-btn guest-phone-code-btn"><span class="fi fi-pt"></span> +351</button>
                <input type="hidden" data-field="phone_code" value="${AppModules.booking.escapeHtml(prev.phone_code || '+351')}">
              </div>
              <input data-field="phone" type="tel" required value="${AppModules.booking.escapeHtml(prev.phone || '')}" placeholder="912 345 678" autocomplete="off">
            </div>
          </label>
        </div>
        <div class="field-grid two">
          <label>
            <span>${t('Nacionalidade *')}</span>
            <div class="country-search">
              <input data-field="country" class="country-input guest-country-input" required value="${AppModules.booking.escapeHtml(country)}" placeholder="Portugal" autocomplete="off">
              <div class="country-dropdown" style="display: none;"></div>
            </div>
          </label>
          <label>
            <span>${t('Data de nascimento')}</span>
            <input class="birth-input guest-birth-input" data-field="birth_date" type="text" inputmode="numeric" value="${AppModules.booking.escapeHtml(prev.birth_date || '')}" placeholder="${t('dd-mm-aaaa')}" maxlength="10" autocomplete="off">
            <small class="rate-hint"></small>
          </label>
        </div>`}
      </div>`);
  }
  wrap.innerHTML = parts.join('');

  // Setup date pickers for all guest birth dates
  wrap.querySelectorAll('.guest-birth-input').forEach(input => {
    input.addEventListener('focus', () => AppDatePicker.open(input, { isBirthDate: true, onChange: () => AppModules.booking.recalc() }));
    input.addEventListener('click', () => AppDatePicker.open(input, { isBirthDate: true, onChange: () => AppModules.booking.recalc() }));
    input.addEventListener('input', () => {
      if (input.value.replace(/\D/g, '').length === 8) input.value = AppModules.booking.ptDate(input.value);
      AppModules.booking.recalc();
    });
  });

  // Setup country selectors and phone codes for all guests
  wrap.querySelectorAll('.extra-guest-box').forEach(guestSection => {
    const guestIndex = guestSection.dataset.guestIndex;
    const countryInput = guestSection.querySelector('.guest-country-input');
    const phoneCodeBtn = guestSection.querySelector('.guest-phone-code-btn');

    if (countryInput) {
      const countryDropdown = countryInput.parentElement.querySelector('.country-dropdown');
      AppModules.booking.setupCountrySearch(countryInput, countryDropdown, AppModules.booking.recalc);
    }

    if (phoneCodeBtn) {
      AppModules.booking.setupGuestPhoneCodeSearch(guestIndex);
    }
  });
}


})();
