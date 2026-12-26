// Página de reservas: capa, quartos com ficha, barra com o total e confirmação.
// Só desenha: disponibilidade, preços, validação e envio estão nos outros
// ficheiros desta pasta, que chamam estes ganchos através de AppModules.booking.novo.
(() => {
const B = AppModules.booking;
const esc = value => B.escapeHtml(value);
const money = value => B.fmtCurrency(value);
const day = (value, options) => window.ReservationDates.formatDayLabel(value, { year: true, ...options });
const { t, plural, own, amenity, hours } = window.GuestI18n;
let plan = null;
let planKey = '';
let planTimer = null;
let lastInfo = null;

AppModules.define('booking', {
  novo: { get: () => Object.freeze({ companionsNameOnly: true, afterLanding, texts, unitExtras, afterUnits, afterRecalc, afterStep }) },
});

function dates() {
  return { checkIn: B.iso(B.$('pb-checkin').value), checkOut: B.iso(B.$('pb-checkout').value) };
}

function stayLine() {
  const { checkIn, checkOut } = dates();
  const n = B.nights();
  return checkIn && checkOut && n > 0 ? `${day(checkIn)} → ${day(checkOut)} · ${plural(n, 'noite', 'noites')}` : '';
}

// ── Topo: foto grande, descrição e destaques ─────────────────────────────
function afterLanding() {
  const p = B.state.property;
  B.$('pn-brand').textContent = p.name;
  if (B.$('pn-mark')) B.$('pn-mark').textContent = (p.name || '').trim().charAt(0).toUpperCase();
  B.$('pn-name').textContent = p.name;
  // A região («Continente») vem de um valor por omissão: mostra-se a cidade e o país.
  B.$('pn-location').textContent = [p.city, p.country].filter(Boolean).join(' · ');
  const images = B.allImages();
  // Topo: o recorte 16:9 da capa, com o ponto principal no que fica à vista.
  const hero = p.cover ? B.coverOf(p, 'landscape') : { src: p.cover_image || images[0], position: '50% 50%' };
  // A foto é um <img> (não um fundo) para ter srcset: 480/1024/1600/2048 px
  // até à largura do recorte, que ocupa o ecrã todo.
  const attrs = B.imgAttrs(hero.src, { maxWidth: hero.maxWidth, sizes: '100vw' });
  const box = B.$('pn-hero');
  box.querySelector('.pn-hero-img')?.remove();
  if (attrs) box.insertAdjacentHTML('afterbegin', `<img class="pn-hero-img" ${attrs} alt="" decoding="async" fetchpriority="high" style="object-position:${esc(hero.position)}">`);
  box.classList.toggle('no-photo', !attrs);
  const photos = B.$('pn-photos-btn');
  photos.hidden = images.length < 2;
  photos.addEventListener('click', () => openGallery(p.name, images));

  // Entrada e saída numa só caixa; hóspedes com botões − e +.
  B.$('pb-checkin').closest('.field-grid').classList.add('pn-dates');
  ['pb-adults', 'pb-children'].forEach(addStepper);
  B.$('pb-adults').closest('.field-grid').classList.add('pn-guests');

  // Os pedidos especiais passam para o passo dos dados; o voucher fica num link.
  const notes = B.$('pb-notes').closest('label');
  B.$('pb-notes').rows = 3;
  notes.classList.add('pn-notes');
  document.querySelector('.form-step[data-step="2"]').append(notes);
  const voucher = B.$('voucher-row');
  const details = document.createElement('details');
  details.className = 'pn-voucher';
  details.append(document.createElement('summary'));
  voucher.before(details);
  details.append(voucher);
  document.addEventListener('click', onUnitDetails, true);
  texts();
}

// Textos do topo e dos campos que não vêm do HTML (também ao mudar de língua).
function texts() {
  const p = B.state.property;
  B.$('pn-description').textContent = own(p, 'description');
  B.$('pn-photos-btn').textContent = t`Ver as ${B.allImages().length} fotos`;
  const minNights = Number(p.min_nights || 1);
  const chips = [`Check-in ${p.checkin_time}`, `Check-out ${p.checkout_time}`, ...(p.amenities || []).slice(0, 4).map(amenity)];
  if (minNights > 1) chips.push(t`Mínimo ${minNights} noites`);
  B.$('pn-chips').innerHTML = chips.map(c => `<li>${esc(c)}</li>`).join('');
  B.$('pb-checkin').closest('label').querySelector('span').textContent = t('Entrada');
  B.$('pb-checkout').closest('label').querySelector('span').textContent = t('Saída');
  B.$('pb-notes').closest('label').querySelector('span').textContent = t('Algum pedido especial?');
  B.$('pb-notes').placeholder = t('Por exemplo: chegada depois das 20:00, berço, alergias');
  document.querySelector('.pn-voucher summary').textContent = t('Tenho um código de desconto');
  document.querySelector('.form-step[data-step="2"] .step-heading h2').textContent = t('Os seus dados');
  document.querySelector('.form-step[data-step="3"] .step-heading h2').textContent = t('Confirme a reserva');
  document.querySelectorAll('.pn-stepper button').forEach(b => {
    const name = b.closest('label').querySelector('span').textContent.toLowerCase();
    b.setAttribute('aria-label', b.dataset.delta === '-1' ? t`Menos ${name}` : t`Mais ${name}`);
  });
}

function addStepper(id) {
  const input = B.$(id);
  const wrap = document.createElement('div');
  wrap.className = 'pn-stepper';
  input.before(wrap);
  const button = delta => {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = delta < 0 ? '−' : '+';
    b.dataset.delta = String(delta);
    b.addEventListener('click', () => {
      const min = Number(input.min) || 0;
      const max = Number(input.max) || 20;
      const next = Math.min(max, Math.max(min, (Number(input.value) || 0) + delta));
      if (String(next) === input.value) return;
      input.value = String(next);
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
    });
    return b;
  };
  wrap.append(button(-1), input, button(1));
}

// ── Quartos ───────────────────────────────────────────────────────────────
function unitExtras(unit, { blocked }) {
  const chips = [t`Até ${plural(Number(unit.max_guests) || 1, 'hóspede', 'hóspedes')}`, ...(unit.amenities || []).slice(0, 3).map(amenity)];
  return `<div class="pn-unit-extra">
    <ul class="pn-chips small">${chips.map(c => `<li>${esc(c)}</li>`).join('')}</ul>
    ${own(unit, 'description') && !blocked ? `<p class="pn-unit-desc">${esc(own(unit, 'description'))}</p>` : ''}
    <button type="button" class="pn-link" data-pn-unit="${esc(unit.id)}">${t('Ver quarto')}</button>
  </div>`;
}

function afterUnits() {
  const { checkIn, checkOut } = dates();
  const sub = B.$('pn-units-sub');
  if (!checkIn || !checkOut || B.nights() <= 0 || !B.state.availability.length) {
    sub.textContent = t('Escolha as datas para ver os quartos livres.');
    return;
  }
  const free = B.state.units.filter(u => B.availabilityFor(u.id)?.available).length;
  const total = B.state.units.length;
  const from = day(checkIn, { weekday: false }), to = day(checkOut, { weekday: false });
  sub.textContent = total === 1 ? t`${free} de ${total} quarto livre de ${from} a ${to}.` : t`${free} de ${total} quartos livres de ${from} a ${to}.`;
}

function onUnitDetails(event) {
  const trigger = event.target.closest('[data-pn-unit]');
  if (!trigger) return;
  event.stopPropagation();
  event.preventDefault();
  const unit = B.state.units.find(u => u.id === trigger.dataset.pnUnit);
  if (unit) openUnit(unit);
}

function dialog(className, html) {
  const el = document.createElement('dialog');
  el.className = `pn-dialog ${className}`;
  el.innerHTML = `<button type="button" class="pn-dialog-close" aria-label="${t('Fechar')}">×</button>${html}`;
  el.querySelector('.pn-dialog-close').addEventListener('click', () => el.close());
  el.addEventListener('click', e => { if (e.target === el) el.close(); });
  el.addEventListener('close', () => el.remove());
  document.body.append(el);
  el.showModal();
  return el;
}

// Largura conhecida dos ficheiros (a API só a traz para as capas).
function knownWidth(url) {
  const all = [...(B.state.property?.images || []), ...B.state.units.flatMap(u => u.images || [])];
  const hit = all.find(img => B.safeMediaUrl(img?.url) === url && img.w > 0);
  return hit?.w;
}

// `images`: endereços ou { url, w } (w = largura do ficheiro, quando conhecida).
function photosHtml(images, name, sizes = '(max-width: 640px) 90vw, 360px') {
  const loading = B.embed?.active ? 'eager' : 'lazy';
  return images.map((img, i) => {
    const url = typeof img === 'string' ? img : img.url;
    const attrs = B.imgAttrs(url, { maxWidth: img?.w || knownWidth(url), sizes }) || `src="${esc(url)}"`;
    return `<img ${attrs} alt="${esc(t`${name}, fotografia ${i + 1}`)}" loading="${loading}" decoding="async">`;
  }).join('');
}

function openGallery(name, images) {
  dialog('pn-gallery', `<h2>${esc(name)}</h2><div class="pn-gallery-grid">${photosHtml(images, name)}</div>`);
}

function openUnit(unit) {
  const av = B.availabilityFor(unit.id);
  const blocked = av && !av.available;
  const seen = new Set();
  const images = (unit.images || []).map(img => ({ url: B.safeMediaUrl(img?.url), w: img?.w })).filter(img => img.url && !seen.has(img.url) && seen.add(img.url));
  const facts = [
    t`Até ${plural(Number(unit.max_guests) || 1, 'hóspede', 'hóspedes')}`,
    unit.area ? `${unit.area} m²` : '',
    plural(Number(unit.num_rooms) || 1, 'quarto', 'quartos'),
    plural(Number(unit.num_bathrooms) || 1, 'casa de banho', 'casas de banho'),
  ].filter(Boolean);
  const list = items => items.length ? `<ul class="pn-amenities">${items.map(a => `<li>${esc(amenity(a))}</li>`).join('')}</ul>` : '';
  const n = B.nights();
  let price = '';
  if (n > 0 && !blocked) {
    const totals = B.quote(unit);
    price = `<dl class="pn-lines">
      <div><dt>${esc(stayLine())}</dt><dd></dd></div>
      ${linesHtml(totals, n, 0)}
      <div class="pn-total"><dt>${t('Total')}</dt><dd>${money(totals.totalAmount)}</dd></div>
    </dl>`;
  }
  const el = dialog('pn-unit', `
    ${images.length ? `<div class="pn-unit-photos">${photosHtml(images.slice(0, 3), unit.name, '(max-width: 640px) 90vw, 560px')}</div>` : ''}
    <h2>${esc(unit.name)}</h2>
    <ul class="pn-chips">${facts.map(f => `<li>${esc(f)}</li>`).join('')}</ul>
    ${own(unit, 'description') ? `<p>${esc(own(unit, 'description'))}</p>` : ''}
    ${(unit.amenities || []).length ? `<h3>${t('No quarto')}</h3>${list(unit.amenities)}` : ''}
    ${(B.state.property?.amenities || []).length ? `<h3>${t('Na casa')}</h3>${list(B.state.property.amenities)}` : ''}
    ${price}
    <button type="button" class="primary-btn pn-choose" ${blocked ? 'disabled' : ''}>${blocked ? t('Ocupado nestas datas') : t('Escolher este quarto')}</button>`);
  el.querySelector('.pn-choose').addEventListener('click', () => {
    B.state.selectedUnitId = unit.id;
    B.renderUnits();
    B.recalc();
    el.close();
  });
}

// ── Resumo, barra fixa e plano de pagamento ───────────────────────────────
function linesHtml(totals, n, discount, guests) {
  const rows = [[plural(n, 'noite', 'noites'), totals.baseAmount]];
  if (totals.extraOccupancyCost > 0) rows.push([t('Ocupação extra'), totals.extraOccupancyCost]);
  if (totals.breakfastCost > 0) rows.push([t('Pequeno-almoço'), totals.breakfastCost]);
  if (totals.touristTax > 0 || totals.exemptGuests > 0) {
    const exempt = totals.exemptGuests || 0;
    rows.push([exempt > 0 ? t`Taxa turística (${plural(guests, 'hóspede', 'hóspedes')}, ${plural(exempt, 'isento', 'isentos')})` : t('Taxa turística'), totals.touristTax]);
  }
  const html = rows.map(([label, value]) => `<div><dt>${esc(label)}</dt><dd>${money(value)}</dd></div>`).join('');
  return html + (discount > 0 ? `<div class="pn-discount"><dt>${t('Desconto')}</dt><dd>−${money(discount)}</dd></div>` : '');
}

function afterRecalc(info) {
  lastInfo = info;
  renderConfirm();
  renderBar();
  schedulePlan();
}

function renderBar() {
  const total = B.$('pn-bar-total');
  const sub = B.$('pn-bar-sub');
  const info = lastInfo;
  if (!info) {
    total.textContent = B.nights() > 0 ? t('Escolha um quarto') : t('Escolha as datas');
    sub.textContent = '';
    return;
  }
  // O pedido não se paga já: o sinal só depois de o alojamento aceitar.
  if (B.state.step === 3 && plan && plan.depositPercent < 100) {
    total.textContent = money(info.finalTotal);
    sub.textContent = t`sinal de ${money(plan.depositCents / 100)} depois de aceite`;
    return;
  }
  total.textContent = money(info.finalTotal);
  sub.textContent = `${plural(info.nights, 'noite', 'noites')} · ${info.unit?.name || ''}`;
}

function renderConfirm() {
  const box = B.$('pn-confirm');
  const info = lastInfo;
  if (!info) { box.innerHTML = ''; return; }
  const thumb = B.mediaThumb(B.coverOf(info.unit, 'square').src, 480);
  box.innerHTML = `
    <div class="pn-stay">
      ${thumb ? `<img src="${esc(thumb)}" alt="" decoding="async">` : ''}
      <div><strong>${esc(info.unit?.name || '')}</strong><small>${esc(stayLine())}</small><small>${esc(plural(info.guests, 'hóspede', 'hóspedes'))}</small></div>
    </div>
    <dl class="pn-lines">
      ${linesHtml(info.totals, info.nights, info.discountAmount, info.guests)}
      <div class="pn-total"><dt>${t('Total')}</dt><dd>${money(info.finalTotal)}</dd></div>
    </dl>
    ${planHtml()}`;
}

function refundLabel(rule) {
  if (rule.maxDays === null) return t`${rule.minDays} ou mais dias antes`;
  if (rule.minDays === 0) return t`Menos de ${rule.maxDays + 1} dias antes`;
  return t`${rule.minDays} a ${rule.maxDays} dias antes`;
}

function planHtml() {
  if (!plan) return `<p class="pn-note">${esc(B.$('pb-payment-note').textContent)}</p>`;
  const due = plan.dueAt ? day(plan.dueAt.slice(0, 10)) : '';
  const rows = plan.depositPercent >= 100 || !plan.balanceCents
    ? `<div><span><strong>${t('Depois de aceite')}</strong> · ${t('pagamento total')}</span><strong>${money(plan.depositCents / 100)}</strong></div>`
    : `<div><span><strong>${t('Depois de aceite')}</strong> · ${t`sinal de ${plan.depositPercent}%`}</span><strong>${money(plan.depositCents / 100)}</strong></div>
       <div><span>${t`Até ${esc(due)} · restante`}</span><span>${money(plan.balanceCents / 100)}</span></div>`;
  const refunds = [...plan.refundRules].sort((a, b) => b.minDays - a.minDays).map(r => `<div><dt>${esc(refundLabel(r))}</dt><dd>${
    r.percent >= 100 ? t('Reembolso total') : r.percent <= 0 ? t('Sem reembolso') : t`${r.percent}% do pago`}</dd></div>`).join('');
  return `<section class="pn-plan-box">
    <h3>${t('Como paga')}</h3>
    <div class="pn-plan">${rows}</div>
    <p class="pn-note">${t`Hoje não paga nada. Primeiro confirmamos a disponibilidade; depois de aceite, recebe por email o link para pagar com cartão ou MB WAY e tem ${hours(B.state.depositTtlHours)} para o fazer.`}${plan.balanceCents && plan.automaticCharge ? ` ${t('Se autorizar, o restante é cobrado no cartão na data indicada; senão, enviamos um link.')}` : ''}</p>
    <h3>${t('Se precisar de cancelar')}</h3>
    <dl class="pn-lines pn-refunds">${refunds}</dl>
    ${plan.refundBasis === 'booking' ? `<p class="pn-note">${t('Os dias contam-se desde a data da reserva até à chegada.')}</p>` : ''}
  </section>`;
}

function schedulePlan() {
  const { checkIn } = dates();
  const key = lastInfo && checkIn && B.state.onlinePayment ? `${checkIn}|${lastInfo.finalTotal}` : '';
  if (key === planKey) return;
  planKey = key;
  clearTimeout(planTimer);
  if (!key) { plan = null; renderConfirm(); renderBar(); return; }
  planTimer = setTimeout(async () => {
    const result = await B.api(`/api/public/booking/${encodeURIComponent(B.state.slug)}/payment-plan?check_in=${checkIn}&total=${lastInfo.finalTotal}`).catch(() => null);
    if (planKey !== key) return;
    plan = result?.data || null;
    renderConfirm();
    renderBar();
  }, 250);
}

function afterStep() {
  const step = B.state.step;
  B.$('next-btn').textContent = step < 3 ? t('Continuar') : t('Enviar pedido');
  renderBar();
}

})();
