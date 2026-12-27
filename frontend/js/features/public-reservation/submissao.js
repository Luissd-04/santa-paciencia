// Estado privado; interface partilhada em AppModules.booking.
(() => {
AppModules.define('booking', {
  nextStep: { get: () => nextStep },
  prevStep: { get: () => prevStep },
  renderStep: { get: () => renderStep },
});
const { t } = window.GuestI18n;

function renderStep(focus = false) {
  document.querySelectorAll('.form-step').forEach(step => step.classList.toggle('active', Number(step.dataset.step) === AppModules.booking.state.step));
  document.querySelectorAll('[data-step-dot]').forEach(dot => {
    dot.classList.toggle('active', Number(dot.dataset.stepDot) === AppModules.booking.state.step);
    dot.classList.toggle('done', Number(dot.dataset.stepDot) < AppModules.booking.state.step);
  });
  document.body.dataset.bookingStep = String(AppModules.booking.state.step);
  AppModules.booking.$('prev-btn').style.display = AppModules.booking.state.step > 1 ? '' : 'none';
  AppModules.booking.$('next-btn').textContent = AppModules.booking.state.step === 3
    ? (AppModules.booking.state.onlinePayment ? t('Reservar e continuar para pagamento') : t('Enviar pedido')) : t('Seguinte');
  if (AppModules.booking.state.step === 3) AppModules.booking.renderTurnstile();
  AppModules.booking.novo?.afterStep();
  if (focus) AppModules.publicFlow.focusStep(document.querySelector('.form-step.active h2'));
}

function nextStep() {
  if (AppModules.booking.$('next-btn').disabled) return;
  if (!validateStep()) return;
  if (AppModules.booking.state.step === 3) return submitReservation();
  AppModules.booking.state.step++;
  renderStep(true);
}

function prevStep() {
  if (AppModules.booking.$('prev-btn').disabled) return;
  if (AppModules.booking.state.step > 1) {
    AppModules.booking.clearStepError();
    AppModules.booking.state.step--;
    renderStep(true);
  }
}

function validateStep() {
  AppModules.booking.clearStepError();
  if (AppModules.booking.state.step === 1) {
    if (!AppModules.booking.iso(AppModules.booking.$('pb-checkin').value) || !AppModules.booking.iso(AppModules.booking.$('pb-checkout').value) || AppModules.booking.nights() <= 0) { AppModules.booking.showStepError(t('Escolha datas válidas.')); return false; }
    const _minN = Number(AppModules.booking.selectedUnit()?.min_nights || AppModules.booking.state.property?.min_nights || 1);
    if (AppModules.booking.nights() < _minN) { AppModules.booking.showStepError(t`A estadia mínima é de ${window.GuestI18n.plural(_minN, 'noite', 'noites')}.`); return false; }
    if (!AppModules.booking.state.selectedUnitId) { AppModules.booking.showStepError(t('Escolha um alojamento disponível.')); return false; }
  }
  if (AppModules.booking.state.step === 2) {
    const name = AppModules.booking.$('pb-name').value.trim();
    const email = AppModules.booking.$('pb-email').value.trim();
    const phone = AppModules.booking.$('pb-phone').value.trim();
    const country = AppModules.booking.$('pb-country').value.trim();

    const missing = [['pb-name', name, t('Indique o seu nome.')], ['pb-email', email, t('Indique o seu email.')],
      ['pb-phone', phone, t('Indique o seu telefone.')], ['pb-country', country, t('Indique a sua nacionalidade.')]]
      .find(([, value]) => !value);
    if (missing) { AppModules.booking.showFieldError(AppModules.booking.$(missing[0]), missing[2]); return false; }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      AppModules.booking.showFieldError(AppModules.booking.$('pb-email'), t('Email inválido.'));
      return false;
    }

    // O nome dos acompanhantes é opcional: fica para o pré-check-in. Só se
    // validam os campos que o formulário mostra e que foram preenchidos.
    const guestSections = Array.from(document.querySelectorAll('.extra-guest-box'));
    for (const section of guestSections) {
      const idx = Number(section.dataset.guestIndex);
      const emailInput = section.querySelector('[data-field="email"]');
      const guestEmail = emailInput?.value.trim() || '';
      if (emailInput && guestEmail && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(guestEmail)) {
        AppModules.booking.showFieldError(emailInput, t`Email inválido para o hóspede ${idx}.`);
        return false;
      }
    }
  }
  if (AppModules.booking.state.step === 3 && !AppModules.booking.$('pb-rgpd').checked) { AppModules.booking.showFieldError(AppModules.booking.$('pb-rgpd'), t('Aceite a política de privacidade para continuar.')); return false; }
  return true;
}

function collectPayload() {
  const nameParts = AppModules.booking.$('pb-name').value.trim().split(' ');
  const accommodationId = AppModules.booking.state.selectedUnitId === AppModules.booking.state.property?.id ? 'property' : AppModules.booking.state.selectedUnitId;
  const phoneCode = AppModules.booking.$('pb-phone-code').value;
  const phone = AppModules.booking.$('pb-phone').value.trim();

  const payload = {
    accommodation_id: accommodationId,
    language: window.GuestI18n.choice || undefined,
    check_in: AppModules.booking.iso(AppModules.booking.$('pb-checkin').value),
    check_out: AppModules.booking.iso(AppModules.booking.$('pb-checkout').value),
    num_guests: AppModules.booking.totalGuests(),
    num_adults: Number(AppModules.booking.$('pb-adults').value) || 1,
    num_children: Number(AppModules.booking.$('pb-children').value) || 0,
    children_ages: AppModules.booking.childAges().filter(a => a !== null),
    breakfast_included: false,
    // O servidor volta sempre a validar o código. Enviar o valor escrito evita
    // perder o voucher quando o hóspede não carrega primeiro em «Aplicar».
    voucher_code: AppModules.booking.$('pb-voucher')?.value.trim().toUpperCase() || null,
    notes: AppModules.booking.$('pb-notes').value.trim() || null,
    rgpd_consent: AppModules.booking.$('pb-rgpd').checked,
    captcha_token: AppModules.booking._turnstileToken || null,
    // Anti-bot
    hp_website: AppModules.booking.$('pb-hp')?.value || '',
    elapsed_ms: Date.now() - AppModules.booking.state.pageLoadedAt,
    guest: {
      name: AppModules.booking.$('pb-name').value.trim(),
      first_name: nameParts[0] || '',
      last_name: nameParts.slice(1).join(' '),
      email: AppModules.booking.$('pb-email').value.trim(),
      phone: phone ? `${phoneCode} ${phone}` : null,
      nationality: AppModules.countries.normalize(AppModules.booking.$('pb-country').value),
      birth_date: AppModules.booking.iso(AppModules.booking.$('pb-birth').value) || null
    },
    guests_data: Array.from(document.querySelectorAll('.extra-guest-box')).map(guestSection => {
      const value = name => guestSection.querySelector(`[data-field="${name}"]`)?.value.trim() || '';
      const fullName = value('name');
      const parts = fullName.split(' ');
      const guestPhone = value('phone');
      return {
        name: fullName,
        first_name: parts[0] || '',
        last_name: parts.slice(1).join(' '),
        email: value('email'),
        phone: guestPhone ? `${guestSection.querySelector('input[data-field="phone_code"]')?.value || '+351'} ${guestPhone}` : null,
        nationality: AppModules.countries.normalize(value('country')),
        birth_date: AppModules.booking.iso(value('birth_date')) || null
      };
    })
  };
  return payload;
}

async function submitReservation() {
  const btn = AppModules.booking.$('next-btn');
  if (AppModules.booking.state.captcha?.site_key && !AppModules.booking._turnstileToken) {
    AppModules.booking.showStepError(t('Por favor confirme que não é um robô (CAPTCHA).'));
    return;
  }
  try {
    const payload = collectPayload();
    AppUI.setButtonLoading(btn, true, t('A processar...'));
    window.GuestI18n.lock(true);
    AppModules.booking.$('prev-btn').disabled = true;

    const result = await AppModules.booking.api(`/api/public/booking/${AppModules.booking.state.slug}/reservations`, {
      method: 'POST',
      body: JSON.stringify(payload)
    });

    // Dentro do site do cliente: a confirmação fica no iframe, com a página do
    // pedido num separador novo (o pagamento não funciona num iframe).
    if (AppModules.booking.embed.active) {
      AppModules.booking.embed.showConfirmation({
        token: result.data.public_token,
        reference: result.data.id,
        brand: AppModules.booking.state.property?.name || '',
        total: result.data.total_amount,
      });
      window.GuestI18n.lock(false);
      return;
    }
    // O hóspede segue para a página do pedido: é lá que o acompanha e, depois
    // de aceite, paga o sinal.
    if (/^[a-f0-9]{64}$/i.test(result.data.public_token || '')) {
      location.assign(`/reserva/${result.data.public_token}`);
      return;
    }
    AppModules.publicFlow.complete('reserva', {
      reference: result.data.id,
      brand: AppModules.booking.state.property?.name || '',
      total: AppModules.booking.fmtCurrency(result.data.total_amount),
      totalAmount: result.data.total_amount,
    });
  } catch (err) {
    AppModules.booking.showStepError(t`Erro ao enviar pedido: ${err.message}`);
    AppUI.setButtonLoading(btn, false);
    AppModules.booking.$('prev-btn').disabled = false;
    window.GuestI18n.lock(false);
    AppModules.booking.resetTurnstile();
  }
}


AppModules.publicFlow.setupNavigation();
AppModules.booking.init();

})();
