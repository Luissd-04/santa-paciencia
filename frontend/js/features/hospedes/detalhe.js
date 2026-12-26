// Estado privado; interface partilhada em AppModules.hospedes.
(() => {
AppModules.define('hospedes', {
  closeGuestModal: { get: () => closeGuestModal },
  deleteGuest: { get: () => deleteGuest },
  openGuestEdit: { get: () => openGuestEdit },
  saveGuestEdit: { get: () => saveGuestEdit },
  showHospedeDetail: { get: () => showHospedeDetail },
});

// ── DETAIL MODAL ──
// A ficha do hóspede é agora uma página completa (view-hospede-detalhe) —
// mantida como alias para os pontos de entrada existentes (cards, lista).
function showHospedeDetail(id, opts = {}) {
  return openGuestEdit(id, opts);
}

function renderGuestReservationsHistory(g) {
  const wrap = document.getElementById('gedit-reservas-historico');
  if (!wrap) return;
  const reservations = g.reservations || [];
  if (!reservations.length) { wrap.innerHTML = ''; return; }
  wrap.innerHTML = `
    <div style="font-size:12px;font-weight:600;text-transform:uppercase;letter-spacing:.5px;color:var(--cinza);margin-bottom:10px;">
      Histórico de reservas (${reservations.length})
    </div>
    ${reservations.map(r => `
      <div ${AppActions.attrs("click", "detalhe-show-detail-3d67b14", [String((r.id) ?? '')])} style="display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;padding:10px 12px;background:var(--cinza-claro);border-radius:8px;margin-bottom:6px;cursor:pointer;transition:background .15s;" data-on-mouseover="detalhe-var-511bff6" data-on-mouseout="detalhe-var-72edc58">
        <div>
          <span style="font-size:12px;color:var(--azul-claro);font-family:monospace;">${AppModules.core.escapeHtml(r.id)}</span>
          <span style="font-size:13px;color:var(--texto);margin-left:8px;">${AppModules.core.escapeHtml(r.accommodation_name)}</span>
        </div>
        <div style="display:flex;align-items:center;gap:10px;">
          <span style="font-size:12px;color:var(--cinza);">${AppModules.core.formatDate(r.check_in)} → ${AppModules.core.formatDate(r.check_out)}</span>
          ${AppModules.core.canSeeMoney() ? `<b>${ReservationMoney.format(r.total_amount||0)}</b>` : ''}
          ${AppModules.core.badgeEstado(r.status)}
        </div>
      </div>`).join('')}`;
}

// ── EDIT MODAL ──
function populateGuestEditSelects() {
  // Country dropdowns (país, país de nascimento, país de residência)
  const countryOptions = placeholder => `<option value="">${placeholder}</option>` +
    AppModules.hospedes.COUNTRIES.map(c => `<option value="${c.name}" data-flag="${c.code}">${c.name}</option>`).join('');
  const countrySel = document.getElementById('gedit-country');
  if (countrySel) countrySel.innerHTML = countryOptions('— Sem país —');
  const birthCountrySel = document.getElementById('gedit-birth-country');
  if (birthCountrySel) birthCountrySel.innerHTML = countryOptions('— Sem país —');
  const residenceCountrySel = document.getElementById('gedit-residence-country');
  if (residenceCountrySel) residenceCountrySel.innerHTML = countryOptions('— Sem país —');
  const issuerSel = document.getElementById('gedit-doc-issuer');
  if (issuerSel) issuerSel.innerHTML = countryOptions('— Sem país —');
  // Phone prefix dropdown — built from DIAL_COUNTRIES defined in reserva-wizard.js
  const prefixSel = document.getElementById('gedit-tel-prefix');
  if (prefixSel && typeof AppModules.reservas.DIAL_COUNTRIES !== 'undefined') {
    prefixSel.innerHTML = AppModules.reservas.DIAL_COUNTRIES.map(c =>
      `<option value="${c.dial}" data-flag="${c.code.toLowerCase()}">${c.dial}</option>`
    ).join('');
  }
  if (window.AppUI) {
    AppUI.enhanceSelect(countrySel, { placeholder: 'País' });
    AppUI.enhanceSelect(birthCountrySel, { placeholder: 'País de nascimento' });
    AppUI.enhanceSelect(residenceCountrySel, { placeholder: 'País de residência' });
    AppUI.enhanceSelect(issuerSel, { placeholder: 'País emissor' });
    AppUI.enhanceSelect(prefixSel, { placeholder: '+351' });
    AppUI.enhanceSelect(document.getElementById('gedit-doc-type'), { placeholder: 'Tipo de documento' });
  }
}

async function openGuestEdit(id, opts = {}) {
  // Cada entrada define a origem de novo, para não herdar a de uma abertura anterior.
  AppModules.hospedes.guestOriginReservationId = opts.fromReservationId || null;
  try {
    const data = await AppModules.core.apiGet(`/api/guests/${id}`);
    const g = data.data;
    AppModules.hospedes.editingGuestId = id;

    populateGuestEditSelects();

    const parts = (g.name || '').trim().split(' ');
    document.getElementById('gedit-first-name').value  = g.first_name || parts[0] || '';
    document.getElementById('gedit-last-name').value   = g.last_name  || parts.slice(1).join(' ') || '';
    document.getElementById('gedit-email').value        = AppModules.core.realEmail(g.email) || '';
    document.getElementById('gedit-email-personal').value = g.email_personal || '';
    document.getElementById('gedit-birth-date').value  = AppModules.core.formatDateForStandardInput(g.birth_date || '');
    document.getElementById('gedit-nif').value          = g.nif || '';
    document.getElementById('gedit-city').value         = g.city || '';
    const setValue = (id, value) => {
      const el = document.getElementById(id);
      if (!el) return;
      // País gravado fora desta lista (pré-check-in, SIBA): sem isto perdia-se ao guardar.
      if (el.tagName === 'SELECT' && value && ![...el.options].some(o => o.value === value)) el.add(new Option(value, value));
      el.value = value || '';
    };
    setValue('gedit-birth-city', g.birth_city);
    setValue('gedit-birth-country', g.birth_country);
    setValue('gedit-residence-country', g.residence_country);
    setValue('gedit-doc-issuer', g.document_issuer_country);
    setValue('gedit-company', g.company);
    setValue('gedit-company-nif', g.company_nif);
    setValue('gedit-notes', g.notes);
    document.getElementById('gedit-favorito').checked   = !!g.is_favorite;
    document.getElementById('gedit-vip').checked        = !!g.is_vip;
    document.getElementById('gedit-nao-desejado').checked = !!g.is_unwanted;

    // Document fields
    const docType = document.getElementById('gedit-doc-type');
    if (docType) docType.value = g.document_type || '';
    const docNum = document.getElementById('gedit-doc-number');
    if (docNum) docNum.value = g.document_number || '';

    // Country
    setValue('gedit-country', g.country || g.nationality);

    // Phone: split into prefix + number
    const rawPhone = g.phone || '';
    const prefixSel = document.getElementById('gedit-tel-prefix');
    const numInput  = document.getElementById('gedit-phone');
    if (prefixSel && typeof AppModules.reservas.DIAL_COUNTRIES !== 'undefined') {
      const mc = AppModules.reservas.DIAL_COUNTRIES.find(c => rawPhone.startsWith(c.dial));
      prefixSel.value = mc ? mc.dial : '+351';
      numInput.value  = mc ? rawPhone.slice(mc.dial.length).trim() : rawPhone;
    } else if (numInput) {
      numInput.value = rawPhone;
    }

    const pageTitle = document.getElementById('gedit-page-title');
    if (pageTitle) pageTitle.textContent = g.name || 'Ficha de hóspede';
    renderGuestReservationsHistory(g);
    AppModules.hospedes.renderFichaV2(g);
    const delBtn = document.getElementById('gedit-delete-btn');
    if (delBtn) delBtn.onclick = async () => {
      await deleteGuest(g.id, g.name);
      if (!AppModules.hospedes.hospedes.find(h => h.id === g.id)) AppModules.core.showView('hospedes');
    };

    // Staff consulta a ficha mas não a altera (o servidor recusa a gravação).
    const canEdit = ['owner', 'manager'].includes(AppModules.core.currentUser?.role);
    const view = document.getElementById('view-hospede-detalhe');
    view?.querySelectorAll('input, select, textarea').forEach(el => { el.disabled = !canEdit; });
    ['btn-guardar-hospede', 'gedit-delete-btn'].forEach(id => {
      const button = document.getElementById(id);
      if (button) button.hidden = !canEdit;
    });
    // Anonimizar: só o proprietário (irreversível); para quem não pode ser apagado.
    const anonBtn = document.getElementById('gedit-anonymize-btn');
    if (anonBtn) {
      anonBtn.hidden = AppModules.core.currentUser?.role !== 'owner' || !!g.anonymized_at;
      anonBtn.onclick = () => anonymizeGuest(g.id);
    }

    // Página completa em vez de modal
    AppModules.core.showView('hospede-detalhe');
    if (window.lucide) lucide.createIcons();
    AppUI.refreshDropdowns(document.getElementById('view-hospede-detalhe'));
  } catch (e) {
    AppModules.core.toast('❌ Erro ao carregar hóspede.', 'error');
  }
}

function closeGuestModal() {
  const reservationId = AppModules.hospedes.guestOriginReservationId;
  AppModules.hospedes.editingGuestId = null;
  AppModules.hospedes.guestOriginReservationId = null;
  // Aberta a partir de uma reserva: "Voltar" regressa ao detalhe dessa reserva.
  if (reservationId && typeof AppModules.reservas?.showDetail === 'function') {
    AppModules.reservas.showDetail(reservationId);
    return;
  }
  AppModules.core.showView('hospedes');
}

// ── DELETE ──
async function deleteGuest(id, name) {
  if (!(await AppModules.core.confirmar(`Tem a certeza que quer remover o hóspede "${name}"?\n\nEsta ação não pode ser desfeita.`))) return;
  try {
    await AppModules.core.apiDelete(`/api/guests/${id}`);
    AppModules.core.toast('🗑 Hóspede removido.', 'info');
    await AppModules.hospedes.loadHospedes();
  } catch (e) {
    const msg = e?.payload?.error || e?.message || 'Erro de ligação ao servidor.';
    AppModules.core.toast('❌ ' + msg, 'error');
  }
}

// Pré-visualização obrigatória: mostra o que muda e o que fica antes de aplicar.
async function anonymizeGuest(id) {
  try {
    const { data } = await AppModules.core.apiGet(`/api/guests/${encodeURIComponent(id)}/anonymization`);
    if (data.blockers?.length) { AppModules.core.toast('❌ ' + data.blockers.join(' '), 'error'); return; }
    const lines = [
      `Reservas afetadas: ${data.reservations} (${data.with_payments} com pagamentos)`,
      `Acompanhantes anonimizados: ${data.companions_anonymized}${data.companions_kept ? ` · mantidos (noutras reservas): ${data.companions_kept}` : ''}`,
      `Mensagens enviadas cujo conteúdo é removido: ${data.messages}`,
      `Removidos: nome, contactos, documentos, morada, NIF, notas das reservas e ligações públicas.`,
      `Mantidos: ${data.kept.join(', ')}.`,
    ];
    if (!(await AppModules.core.confirmar(`Anonimizar este hóspede?\n\n${lines.join('\n')}\n\nEsta ação não pode ser desfeita.`))) return;
    await AppModules.core.apiPost(`/api/guests/${encodeURIComponent(id)}/anonymize`, { expected_reservations: data.reservations });
    AppModules.core.toast('✅ Dados pessoais anonimizados. Registos financeiros mantidos.', 'success');
    await AppModules.hospedes.loadHospedes();
    AppModules.core.showView('hospedes');
  } catch (e) {
    AppModules.core.toast('❌ ' + (e?.payload?.error || e?.message || 'Erro de ligação ao servidor.'), 'error');
  }
}

async function saveGuestEdit() {
  const firstName = document.getElementById('gedit-first-name').value.trim();
  const lastName  = document.getElementById('gedit-last-name').value.trim();
  const telPrefix = document.getElementById('gedit-tel-prefix')?.value || '';
  const telNum    = document.getElementById('gedit-phone').value.trim();
  // Sem número, não gravar o prefixo sozinho (ex.: "+351")
  const phone     = telNum ? telPrefix + telNum.replace(/\s/g, '') : null;
  const email     = document.getElementById('gedit-email').value.trim();
  const country   = document.getElementById('gedit-country').value;

  const btn = document.getElementById('btn-guardar-hospede');
  AppUI.setButtonLoading(btn, true, 'A guardar...');

  try {
    const body = {
      // vazio → null → backend mantém o valor existente
      first_name: firstName || null,
      last_name: lastName || null,
      email: email || null, // vazio → backend mantém o email existente

      email_personal: document.getElementById('gedit-email-personal').value.trim() || null,
      phone,
      birth_date:      AppModules.core.normalizeIsoDateValue(document.getElementById('gedit-birth-date').value) || null,
      nif:             document.getElementById('gedit-nif').value.trim()  || null,
      document_type:   document.getElementById('gedit-doc-type')?.value   || null,
      document_number: document.getElementById('gedit-doc-number')?.value.trim() || null,
      document_issuer_country: document.getElementById('gedit-doc-issuer')?.value || null,
      nationality: country || null,
      country: country || null,
      birth_city:      document.getElementById('gedit-birth-city')?.value.trim()    || null,
      birth_country:   document.getElementById('gedit-birth-country')?.value       || null,
      city:            document.getElementById('gedit-city').value.trim()        || null,
      residence_country: document.getElementById('gedit-residence-country')?.value || null,
      company:         document.getElementById('gedit-company')?.value.trim() || null,
      company_nif:     document.getElementById('gedit-company-nif')?.value.trim() || null,
      notes:           document.getElementById('gedit-notes')?.value.trim() || null,
      is_favorite:     document.getElementById('gedit-favorito').checked,
      is_vip:          document.getElementById('gedit-vip').checked,
      is_unwanted:     document.getElementById('gedit-nao-desejado').checked,
    };

    const res = await AppModules.core.apiPut(`/api/guests/${AppModules.hospedes.editingGuestId}`, body);
    if (res.success) {
      AppModules.core.toast('✅ Hóspede guardado!', 'success');
      closeGuestModal();
      await AppModules.hospedes.loadHospedes();
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao guardar.'), 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ Erro de ligação ao servidor.', 'error');
  } finally {
    AppUI.setButtonLoading(btn, false);
  }
}

AppActions.register({
  "detalhe-show-detail-3d67b14": (el, event, args) => { AppModules.reservas.showDetail(args[0]) },
}, "click");

AppActions.register({
  "detalhe-var-511bff6": (el, event, args) => { el.style.background='var(--creme)' },
}, "mouseover");

AppActions.register({
  "detalhe-var-72edc58": (el, event, args) => { el.style.background='var(--cinza-claro)' },
}, "mouseout");

})();
