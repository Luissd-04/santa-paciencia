// Estado privado; interface partilhada em AppModules.booking.
(() => {
AppModules.define('booking', {
  getBirthDates: { get: () => getBirthDates },
  quote: { get: () => quote },
  recalc: { get: () => recalc },
});
const { t, plural } = window.GuestI18n;

function specialRate(unit, birthDate, index) {
  const ci = AppModules.booking.iso(AppModules.booking.$('pb-checkin').value) || window.ReservationDates.localIso();
  const age = ageAt(AppModules.booking.iso(birthDate), ci);
  if (age === null) return null;
  const included = Math.max(1, Math.min(unit.base_guests_included || 2, unit.max_guests || 2));
  if (index < included) return null;
  if (age <= unit.baby_age_limit) return { label: t('Preço de bebé aplicado'), price: unit.baby_price || 0 };
  if (age > unit.baby_age_limit && age < unit.child_age_limit) return { label: t('Preço de criança aplicado'), price: unit.child_price || 0 };
  return null;
}

function ageAt(birthIso, refIso) {
  return window.ReservationDates?.ageAtDate(birthIso, refIso) ?? null;
}

function getBirthDates() {
  return [
    AppModules.booking.iso(AppModules.booking.$('pb-birth').value),
    ...Array.from(document.querySelectorAll('.extra-guest-box [data-field="birth_date"]')).map(input => AppModules.booking.iso(input.value))
  ].filter(Boolean);
}

function extraCharge(unit, n) {
  return window.ReservationPricing?.getExtraOccupancyCharge(
    unit,
    AppModules.booking.totalGuests(),
    n,
    AppModules.booking.effectiveBirthDates(),
    AppModules.booking.iso(AppModules.booking.$('pb-checkin').value)
  ) || 0;
}

// Total da estadia para um quarto (ou, sem quarto, para a casa inteira) com as
// datas e os hóspedes escolhidos: o resumo e a ficha do quarto usam este.
function quote(unit) {
  const common = {
    check_in: AppModules.booking.iso(AppModules.booking.$('pb-checkin').value),
    check_out: AppModules.booking.iso(AppModules.booking.$('pb-checkout').value),
    num_guests: AppModules.booking.totalGuests(),
    breakfast_included: false,
  };
  if (unit) {
    return window.ReservationPricing.calculateReservationTotal(unit, AppModules.booking.state.services, {
      ...common, birth_dates: AppModules.booking.effectiveBirthDates(), children_ages: AppModules.booking.childAges(),
      parent_accommodation: AppModules.booking.state.property, pricing_periods: unit.pricing_periods || []
    });
  }
  const property = AppModules.booking.state.property;
  const rawTotals = window.ReservationPricing.calculateReservationTotal(property, AppModules.booking.state.services, {
    ...common, birth_dates: [], children_ages: AppModules.booking.childAges(), pricing_periods: property?.pricing_periods || []
  });
  return { ...rawTotals, extraOccupancyCost: 0, totalAmount: rawTotals.baseAmount + rawTotals.breakfastCost + rawTotals.touristTax };
}

function recalc() {
  AppModules.booking.updateChildAgeHints();
  const unit = AppModules.booking.selectedUnit();
  const n = AppModules.booking.nights();
  const adults = Number(AppModules.booking.$('pb-adults').value) || 1;
  const children = Number(AppModules.booking.$('pb-children').value) || 0;
  const guests = adults + children;
  const isPropertySelected = AppModules.booking.state.selectedUnitId === 'property' || AppModules.booking.state.selectedUnitId === AppModules.booking.state.property?.id;
  const hasDates = !!n;

  AppModules.booking.$('summary-guests').textContent = children > 0
    ? `${plural(adults, 'adulto', 'adultos')} · ${plural(children, 'criança', 'crianças')}`
    : plural(adults, 'adulto', 'adultos');
  AppModules.booking.$('summary-dates').textContent = AppModules.booking.iso(AppModules.booking.$('pb-checkin').value) && AppModules.booking.iso(AppModules.booking.$('pb-checkout').value) ? `${window.ReservationDates.formatDayLabel(AppModules.booking.iso(AppModules.booking.$('pb-checkin').value), { year: true })} → ${window.ReservationDates.formatDayLabel(AppModules.booking.iso(AppModules.booking.$('pb-checkout').value), { year: true })}` : '-';
  AppModules.booking.$('summary-nights').textContent = n ? plural(n, 'noite', 'noites') : '-';

  document.querySelectorAll('.summary-row.muted:not(#summary-discount-row)').forEach(row => row.style.display = hasDates ? '' : 'none');
  const totalRow = document.querySelector('.summary-total');
  if (totalRow) totalRow.style.display = hasDates ? '' : 'none';

  // Sem escolha disponível não há total a mostrar (antes ficava a taxa
  // turística sozinha, ex. 18,00 €, com o nome da casa ocupada).
  const selection = AppModules.booking.selectionAvailability();
  if ((!isPropertySelected && !unit) || (selection && !selection.available)) {
    AppModules.booking.$('summary-unit').textContent = t('Escolha um quarto');
    AppModules.booking.$('summary-media').style.backgroundImage = '';
    AppModules.booking.$('summary-media').hidden = true;
    document.querySelectorAll('.summary-row.muted:not(#summary-discount-row)').forEach(row => row.style.display = 'none');
    if (totalRow) totalRow.style.display = 'none';
    AppModules.booking.novo?.afterRecalc(null);
    return;
  }

  if (isPropertySelected) {
    AppModules.booking.$('summary-unit').textContent = AppModules.booking.state.property?.name || t('Alojamento completo');
    const propertyImage = AppModules.booking.state.property?.images?.[0]?.url;
    AppModules.booking.$('summary-media').hidden = !propertyImage;
    AppModules.booking.$('summary-media').style.backgroundImage = propertyImage ? `url(${JSON.stringify(AppModules.booking.mediaThumb(propertyImage, 1024))})` : '';
  } else {
    AppModules.booking.$('summary-unit').textContent = unit.name;
    const cover = AppModules.booking.coverOf(unit, 'landscape');
    AppModules.booking.$('summary-media').hidden = !cover.src;
    AppModules.booking.$('summary-media').style.backgroundImage = cover.src ? `url(${JSON.stringify(AppModules.booking.mediaThumb(cover.src, 1024))})` : '';
    AppModules.booking.$('summary-media').style.backgroundPosition = cover.position;
  }

  if (!n) { AppModules.booking.novo?.afterRecalc(null); return; }

  const totals = quote(isPropertySelected ? null : unit);
  if (!isPropertySelected) updateRateHints(unit);

  const discountAmount = window.ReservationPricing.voucherDiscount(AppModules.booking._voucherData, totals.totalAmount, totals.nightlyPrices, totals.touristTax);
  const finalTotal = Math.max(0, totals.totalAmount - discountAmount);

  AppModules.booking.$('summary-base').textContent = AppModules.booking.fmtCurrency(totals.baseAmount);
  AppModules.booking.$('summary-extras').textContent = AppModules.booking.fmtCurrency(totals.extraOccupancyCost);
  AppModules.booking.$('summary-services').textContent = AppModules.booking.fmtCurrency(totals.breakfastCost + totals.touristTax);
  // Sem valor, a linha não aparece (nada de «Extras 0,00 €»).
  AppModules.booking.$('summary-extras-row').style.display = totals.extraOccupancyCost > 0 ? '' : 'none';
  AppModules.booking.$('summary-services-row').style.display = totals.breakfastCost + totals.touristTax > 0 ? '' : 'none';

  const discRow = AppModules.booking.$('summary-discount-row');
  if (discRow) {
    discRow.style.display = discountAmount > 0 ? '' : 'none';
    if (AppModules.booking.$('summary-discount')) AppModules.booking.$('summary-discount').textContent = `−${AppModules.booking.fmtCurrency(discountAmount)}`;
  }

  AppModules.booking.$('summary-total').textContent = AppModules.booking.fmtCurrency(finalTotal);
  AppModules.booking.novo?.afterRecalc({ unit: isPropertySelected ? AppModules.booking.state.property : unit, nights: n, guests, totals, discountAmount, finalTotal });
}

function updateRateHints(unit) {
  const main = specialRate(unit, AppModules.booking.$('pb-birth').value, 0);
  AppModules.booking.$('pb-main-rate').textContent = main ? `${main.label} · ${t`${AppModules.booking.fmtCurrency(main.price)}/noite`}` : '';
  document.querySelectorAll('.extra-guest-box').forEach((box, idx) => {
    const hint = box.querySelector('.rate-hint');
    if (!hint) return; // acompanhante só com o nome (versão nova)
    const info = specialRate(unit, box.querySelector('[data-field="birth_date"]').value, idx + 1);
    hint.textContent = info ? `${info.label} · ${t`${AppModules.booking.fmtCurrency(info.price)}/noite`}` : '';
  });
}


})();
