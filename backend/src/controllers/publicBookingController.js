const { normalizeDocumentType } = require('../services/documentType');
const { httpError } = require('../services/httpError');
const { findUsableVoucher } = require('../services/voucherService');
const { findConflict } = require('../services/reservationAvailability');
const { validateReservationInput } = require('../services/reservationValidation');
const { db } = require('../config/database');
const { recordConsent } = require('../services/rgpdService');
const creation = require('../services/reservationCreation');
const { getEmailSettings, resolveAccommodationInheritance } = require('../services/emailService');
const { normalizeDateValue, parseChildrenAges, parseExemptAge } = require('../services/reservationRules');
const { cents, MIN_ONLINE_CENTS } = require('../services/money');
const turnstile = require('../services/turnstileService');
const guestLanguage = require('../services/guestLanguage');
const { recordHistory } = require('../services/reservationHistoryService');
const { publicOrigin } = require('../services/publicOrigin');
const { stripeEnabled } = require('../services/stripeClient');
const { paymentSummary } = require('../services/stripePayments');

const { createReservationGuest, savePrecheckin } = require('../services/publicGuestService');

// Link que não corresponde a nenhuma reserva: diz o que fazer a seguir.
const INVALID_LINK_HELP = 'Não encontrámos esta reserva. Verifique se abriu o link completo do email que recebeu; se o problema continuar, contacte o alojamento.';

const COMMON_AREAS_KEY = 'areas_comuns';

const { safeJson: parseJson } = require('../services/json');

function publicUrl(req) {
  return publicOrigin(req);
}

function imageUrl(req, url) {
  if (!url) return '';
  if (/^https?:\/\//i.test(url)) return url;
  return `${publicUrl(req)}${url}`;
}

// A linha da reserva traz os campos da capa do alojamento (r.* + a.cover_*).
function reservationCover(req, reservation) {
  return require('../services/imageCrops').publicCover({
    id: reservation.accommodation_id, cover_image: reservation.cover_image,
    cover_focal: reservation.cover_focal, cover_crops: reservation.cover_crops, cover_size: reservation.cover_size,
  }, url => imageUrl(req, url));
}

function normalizeImages(req, accommodation) {
  const images = parseJson(accommodation.images, {});
  const entries = [];
  if (accommodation.cover_image) {
    // `w`: largura do ficheiro da capa (quando conhecida), para a página só pedir larguras que ele tem.
    const size = require('../services/imageCrops').parse(accommodation.cover_size);
    const entry = { url: imageUrl(req, accommodation.cover_image), label: 'Capa' };
    if (size?.w > 0) entry.w = size.w;
    entries.push(entry);
  }
  Object.entries(images || {}).forEach(([key, list]) => {
    if (key === '_sections' || !Array.isArray(list)) return;
    list.forEach(url => entries.push({ url: imageUrl(req, url), label: key }));
  });
  return entries;
}

function serializeAccommodation(req, row, parent = null) {
  const images = normalizeImages(req, row);
  const parentImages = parent ? normalizeImages(req, parent).filter(img => img.label === COMMON_AREAS_KEY || img.label === 'Capa') : [];
  return {
    id: row.id,
    name: row.name,
    type: row.type,
    public_slug: row.public_slug,
    parent_id: row.parent_id || null,
    description: row.description || '',
    description_en: row.description_en || '',
    address: row.address || parent?.address || '',
    city: row.city || parent?.city || '',
    region: row.region || parent?.region || '',
    country: row.country || parent?.country || 'Portugal',
    area: row.area || null,
    num_rooms: row.num_rooms || 1,
    num_bathrooms: row.num_bathrooms || 1,
    price_per_night: Number(row.price_per_night || 0),
    max_guests: Number(row.max_guests || 1),
    base_guests_included: Number(row.base_guests_included || Math.min(Number(row.max_guests || 2), 2)),
    baby_age_limit: Number(row.baby_age_limit ?? 2),
    baby_price: Number(row.baby_price ?? 0),
    child_age_limit: Number(row.child_age_limit ?? 12),
    child_price: Number(row.child_price ?? 0),
    tourist_tax_exempt_age: row.tourist_tax_exempt_age ?? null,
    checkin_time: row.checkin_time || parent?.checkin_time || '15:00',
    checkout_time: row.checkout_time || parent?.checkout_time || '11:00',
    min_nights: Number(row.min_nights || parent?.min_nights || 1),
    amenities: parseJson(row.amenities, []),
    extra_occupancy_options: normalizeExtraOccupancyOptions(row),
    images: [...images, ...parentImages],
    cover_image: imageUrl(req, row.cover_image) || images[0]?.url || parentImages[0]?.url || '',
    // Recortes da capa por formato (services/imageCrops.js); null sem capa própria.
    cover: require('../services/imageCrops').publicCover(row, url => imageUrl(req, url)),
    rgpd_text: row.rgpd_text || null
  };
}

function normalizeExtraOccupancyOptions(accommodation) {
  let options = parseJson(accommodation.extra_occupancy_options, []);
  if (!Array.isArray(options)) options = [];
  if (!options.length && accommodation.extra_bed_enabled) {
    options = [{
      type: accommodation.extra_bed_type || 'sofa_cama',
      capacity: Number(accommodation.extra_bed_capacity) || 0,
      price: Number(accommodation.extra_bed_price) || 0,
      charge_type: accommodation.extra_bed_charge_type || 'per_guest_night',
      notes: ''
    }];
  }
  return options.map(option => ({
    type: option?.type || 'sofa_cama',
    custom_name: String(option?.custom_name || ''),
    capacity: Math.max(0, Number(option?.capacity) || 0),
    price: Math.max(0, Number(option?.price) || 0),
    charge_type: option?.charge_type === 'per_bed_night' ? 'per_bed_night' : 'per_guest_night',
    notes: String(option?.notes || '')
  }));
}

function getPropertyBySlug(slug) {
  return db.prepare(`
    SELECT * FROM accommodations
    WHERE public_slug = ? AND type = 'alojamento'
  `).get(slug);
}

function getChildren(parent) {
  return db.prepare(`
    SELECT * FROM accommodations
    WHERE organization_id = ? AND parent_id = ?
    ORDER BY name
  `).all(parent.organization_id, parent.id);
}




function getPricingPeriods(organizationId, accommodationId) {
  return db.prepare(`
    SELECT * FROM pricing_periods
    WHERE organization_id = ? AND accommodation_id = ?
    ORDER BY start_date
  `).all(organizationId, accommodationId);
}


function getLanding(req, res) {
  const parent = getPropertyBySlug(req.params.slug);
  if (!parent) return res.status(404).json({ success: false, error: 'Alojamento não encontrado. Verifique o link do alojamento ou peça-o de novo a quem lho enviou.' });
  const children = getChildren(parent);
  const reservable = children.length ? children : [parent];
  res.json({
    success: true,
    data: {
      property: {
        ...serializeAccommodation(req, parent),
        pricing_periods: getPricingPeriods(parent.organization_id, parent.id)
      },
      units: reservable.map(unit => ({
        ...serializeAccommodation(req, unit, parent),
        pricing_periods: getPricingPeriods(parent.organization_id, unit.id)
      })),
      online_payment_available: stripeEnabled(parent.organization_id),
      online_payment_test: !require('../services/stripeClient').stripeConfig().livemode,
      // Prazo para pagar depois de aceite (DEPOSIT_TTL_HOURS), para os textos das páginas públicas.
      deposit_ttl_hours: require('../services/reservationLifecycle').DEPOSIT_TTL_HOURS,
      payment_policy: require('../services/paymentPolicy').getPolicy(parent.organization_id),
      services: require('../services/reservationSupport').getOrganizationServices(parent.organization_id)
        .filter(s => ['breakfast', 'tourist_tax'].includes(s.id))
        .map(s => ({ id: s.id, name: s.name, value: Number(s.value || 0), unit: s.unit, active: s.active !== false,
          ...(s.id === 'tourist_tax' ? { exempt_until_age: parseExemptAge(s.exempt_until_age) ?? null } : {}) })),
      captcha: {
        provider: 'turnstile',
        site_key: turnstile.getSiteKey(),
      }
    }
  });
}

function validatePublicVoucher(req, res) {
  const parent = getPropertyBySlug(req.params.slug);
  if (!parent) return res.status(404).json({ success: false, error: 'Alojamento não encontrado. Verifique o link do alojamento ou peça-o de novo a quem lho enviou.' });
  const rawCode = String(req.query.code || '').toUpperCase().trim();
  if (!rawCode) return res.status(400).json({ success: false, error: 'Código obrigatório.' });
  if (!/^[A-Z0-9]{3,20}$/.test(rawCode)) return res.status(400).json({ success: false, error: 'Formato de código inválido.' });

  try {
    const voucher = findUsableVoucher(parent.organization_id, rawCode);
    res.json({ success: true, data: {
      id: voucher.id, code: voucher.code, type: voucher.type, value: voucher.value,
      description: voucher.description, min_nights: voucher.min_nights, accommodation_id: voucher.accommodation_id
    }});
  } catch (err) { res.status(err.status || 500).json({ success: false, error: err.message }); }
}

function getAvailability(req, res) {
  const parent = getPropertyBySlug(req.params.slug);
  if (!parent) return res.status(404).json({ success: false, error: 'Alojamento não encontrado. Verifique o link do alojamento ou peça-o de novo a quem lho enviou.' });
  const checkIn = normalizeDateValue(req.query.check_in);
  const checkOut = normalizeDateValue(req.query.check_out);
  const guests = Math.max(1, Number(req.query.num_guests) || 1);
  // Datas passadas nunca estão disponíveis (a criação também as recusa).
  const past = Boolean(checkIn) && checkIn < require('../services/paymentPolicy').localDay();
  const children = getChildren(parent);
  const reservable = children.length ? children : [parent];

  const available = [
    {
      id: parent.id,
      name: 'Alojamento completo',
      type: 'property',
      available: reservable.every(child => {
        const conflict = checkIn && checkOut ? findConflict(parent.organization_id, child.id, checkIn, checkOut) : null;
        return !past && !conflict && guests <= Number(parent.max_guests || 0);
      }),
      occupied: reservable.some(child => {
        const conflict = checkIn && checkOut ? findConflict(parent.organization_id, child.id, checkIn, checkOut) : null;
        return !!conflict;
      }),
      over_capacity: guests > Number(parent.max_guests || 0),
      max_guests: Number(parent.max_guests || 0)
    }
  ];

  reservable.forEach(unit => {
    const conflict = checkIn && checkOut ? findConflict(parent.organization_id, unit.id, checkIn, checkOut) : null;
    available.push({
      id: unit.id,
      name: unit.name,
      type: 'unit',
      available: !past && !conflict && guests <= Number(unit.max_guests || 0),
      occupied: !!conflict,
      over_capacity: guests > Number(unit.max_guests || 0),
      max_guests: Number(unit.max_guests || 0)
    });
  });

  res.json({ success: true, data: available });
}

// Pré-visualização do plano de pagamento (página de reservas nova): quanto se
// paga hoje, o restante e até quando, e o reembolso por antecedência. Usa o
// mesmo cálculo do pagamento real; o total vem do cliente porque é só uma
// estimativa — a reserva volta a calcular tudo no servidor.
function getPaymentPlan(req, res) {
  const parent = getPropertyBySlug(req.params.slug);
  if (!parent) return res.status(404).json({ success: false, error: 'Alojamento não encontrado. Verifique o link do alojamento ou peça-o de novo a quem lho enviou.' });
  const policy = require('../services/paymentPolicy');
  const rules = policy.getPolicy(parent.organization_id);
  if (!rules.enabled || !stripeEnabled(parent.organization_id)) return res.json({ success: true, data: null });
  const checkIn = normalizeDateValue(req.query.check_in);
  const total = Number(req.query.total);
  const today = policy.localDay();
  if (!checkIn || checkIn < today || !Number.isFinite(total) || total <= 0 || total > 999999) {
    return res.status(400).json({ success: false, error: 'Datas ou total inválidos.' });
  }
  const plan = policy.calculate(rules, { total, bookedOn: today, checkIn });
  res.json({ success: true, data: {
    depositPercent: plan.depositPercent, depositCents: plan.depositCents, balanceCents: plan.balanceCents, dueAt: plan.dueAt,
    automaticCharge: rules.automaticCharge, graceHours: rules.graceHours, refundBasis: rules.refundBasis, refundRules: rules.refundRules,
  } });
}

// Mensagem genérica para qualquer rejeição anti-bot — não dar pistas a quem
// está a tentar contornar (honeypot, timing, captcha) sobre QUAL camada falhou.
const ANTIBOT_GENERIC_ERROR = 'Não foi possível processar o pedido. Por favor recarregue a página e tente de novo.';
const MIN_FORM_FILL_MS = 8000; // 8 segundos — humano dificilmente preenche tudo mais rápido

async function createReservation(req, res, next) {
  try {
    const parent = getPropertyBySlug(req.params.slug);
    if (!parent) return res.status(404).json({ success: false, error: 'Alojamento não encontrado. Verifique o link do alojamento ou peça-o de novo a quem lho enviou.' });
    const payload = req.body || {};
    validateReservationInput({ ...payload, nightly_prices: undefined, total_amount: undefined, amount_paid: undefined, status: undefined, payment_status: undefined });

    // Anti-bot camada 1 — Honeypot. Bots de auto-fill preenchem o campo
    // escondido; humanos nunca o vêem.
    if (payload.hp_website && String(payload.hp_website).trim().length > 0) {
      return res.status(400).json({ success: false, error: ANTIBOT_GENERIC_ERROR });
    }

    // Anti-bot camada 2 — Timing. Scripts que fazem POST directo enviam
    // imediatamente; humanos demoram a preencher 3 passos.
    const elapsed = Number(payload.elapsed_ms);
    if (!Number.isFinite(elapsed) || elapsed < MIN_FORM_FILL_MS) {
      return res.status(400).json({ success: false, error: ANTIBOT_GENERIC_ERROR });
    }

    // Anti-bot camada 3 — CAPTCHA Turnstile.
    const captchaResult = await turnstile.verify(payload.captcha_token, req.ip);
    if (!captchaResult.success) {
      return res.status(400).json({ success: false, error: captchaResult.error || 'CAPTCHA inválido.' });
    }

    let unit, isCompleteProperty = false;
    if (payload.accommodation_id === 'property') {
      unit = parent;
      isCompleteProperty = true;
    } else {
      unit = db.prepare(`
        SELECT * FROM accommodations
        WHERE id = ? AND organization_id = ? AND (parent_id = ? OR id = ?)
      `).get(payload.accommodation_id, parent.organization_id, parent.id, parent.id);
    }
    if (!unit) return res.status(400).json({ success: false, error: 'Alojamento inválido.' });

    if (isCompleteProperty) {
      const children = getChildren(parent);
      for (const child of children) {
        const conflict = findConflict(parent.organization_id, child.id, payload.check_in, payload.check_out);
        if (conflict) {
          return res.status(409).json({ success: false, error: `${child.name} já está ocupado nessas datas.` });
        }
      }
    }
    if (!payload.guest?.name || !require('../services/authService').isValidEmail(String(payload.guest?.email || ''))) {
      return res.status(400).json({ success: false, error: 'Dados do hóspede principal em falta.' });
    }
    const guestsData = Array.isArray(payload.guests_data) ? payload.guests_data : [];
    const guestCount = Math.max(1, Number(payload.num_guests) || 1);
    // Os nomes dos acompanhantes são opcionais no pedido: pedem-se no pré-check-in.
    // Mesmo cálculo de preço e voucher do backoffice (reservationQuote).
    const { pricePublic } = require('../services/reservationQuote');
    // Idades das crianças (0-17): só as que o pedido declara como crianças.
    payload.children_ages = parseChildrenAges(payload.children_ages).slice(0, Math.max(0, Number(payload.num_children) || 0));
    const childrenAges = payload.children_ages;
    const pricing = pricePublic(parent.organization_id, unit, payload);
    const { totals } = pricing;
    // Datas de calendário do alojamento (Lisboa): não se reserva o passado.
    if (totals.checkIn < require('../services/paymentPolicy').localDay()) {
      return res.status(400).json({ success: false, error: 'A data de chegada já passou.' });
    }
    const minNights = Number(unit.min_nights || parent.min_nights || 1);
    if (totals.nights < minNights) {
      return res.status(400).json({ success: false, error: `A estadia mínima é de ${minNights} noite${minNights !== 1 ? 's' : ''}.` });
    }
    if (findConflict(parent.organization_id, unit.id, totals.checkIn, totals.checkOut)) {
      return res.status(409).json({ success: false, error: 'Este alojamento já está ocupado nessas datas.' });
    }
    if (!payload.rgpd_consent) return res.status(400).json({ success: false, error: 'É necessário aceitar o RGPD.' });

    let { finalTotal, voucherDiscount } = pricing;
    const onlinePayment = stripeEnabled(parent.organization_id);

    const { newToken } = require('../services/publicLinks');
    const token = newToken();
    // Token distinto para pre-checkin (S2): TTL = check_out (deixa de funcionar
    // depois da estadia). Evita que quem tenha só o link de pre-checkin aceda
    // à página de gestão e vice-versa.
    const precheckinToken = newToken();
    const precheckinExpiresAt = totals.checkOut;
    // Só os campos conhecidos e apenas os acompanhantes declarados: o corpo do
    // pedido é público e acaba no backoffice.
    const normalizedGuestsData = guestsData.slice(0, guestCount - 1).map(g => cleanGuestData(g));
    const arrivalTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(String(payload.arrival_time || '').trim())
      ? String(payload.arrival_time).trim() : null;
    const accommodationId = isCompleteProperty ? parent.id : unit.id;
    const licenseNumber = isCompleteProperty ? parent.license_number : unit.license_number;
    const accommodationName = isCompleteProperty ? parent.name : unit.name;

    // Transação atómica: guest + reserva + marcar voucher como usado em simultâneo
    const txResult = db.transaction(() => {
      if (findConflict(parent.organization_id, accommodationId, totals.checkIn, totals.checkOut)) throw httpError('Alojamento indisponível.', 409);
      const g = createReservationGuest(parent.organization_id, {
        ...cleanGuestData(payload.guest), phone: String(payload.guest.phone || '').slice(0, 40),
      });

      // Revalidar o voucher dentro da mesma transação da reserva: duas reservas
      // não podem consumir a última utilização.
      let confirmedVoucherId = null;
      if (pricing.voucherCode) {
        const locked = pricePublic(parent.organization_id, unit, payload);
        confirmedVoucherId = locked.voucher.id;
        ({ voucherDiscount, finalTotal } = locked);
      }

      // `language` só vem quando o hóspede usou o seletor da página.
      const spoken = guestLanguage.decide({ choice: payload.language, browser: req.get('accept-language'), country: g.country, nationality: g.nationality, phone: g.phone });
      const reservation = creation.create(parent.organization_id, {
        guest_id: g.id, accommodation_id: accommodationId, check_in: totals.checkIn, check_out: totals.checkOut,
        nights: totals.nights, num_guests: totals.guests, total_amount: finalTotal,
        breakfast_included: payload.breakfast_included ? 1 : 0, tourist_tax: totals.touristTax,
        channel: 'website', payment_method: null, notes: payload.notes || null, license_number: licenseNumber,
        // Todos os pedidos esperam pela equipa. O sinal (online, com a Stripe)
        // só se paga depois de aceite, com prazo (reservationLifecycle.approve).
        status: 'pendente',
        guests_data: JSON.stringify(normalizedGuestsData), public_token: token, precheckin_token: precheckinToken,
        precheckin_token_expires_at: precheckinExpiresAt, arrival_time: arrivalTime,
        guest_snapshot: JSON.stringify({ name: g.name, email: g.email, phone: g.phone }),
        children_ages: JSON.stringify(childrenAges),
        guest_language: spoken.language, guest_language_source: spoken.source,
      }, {
        source: 'public', voucher: confirmedVoucherId ? { id: confirmedVoucherId, discount: voucherDiscount } : null,
        eventPayload: { appUrl: publicUrl(req) },
      });
      return { guest: g, reservation };
    }).immediate();

    recordConsent(txResult.guest.id, req.ip, parent.organization_id);
    const { reservation } = txResult;
    creation.afterCreate(reservation, { guestName: txResult.guest.name, accommodationName });

    res.status(201).json({
      success: true,
      data: {
        id: reservation.id,
        status: reservation.status,
        // Pagamento online disponível depois de a equipa aceitar o pedido.
        online_payment_available: onlinePayment && cents(finalTotal) >= MIN_ONLINE_CENTS,
        total_amount: finalTotal,
        public_token: token,
        public_url: `${publicUrl(req)}/reserva/${token}`,
        precheckin_url: `${publicUrl(req)}/pre-checkin/${precheckinToken}`,
      }
    });
  } catch (err) {
    next(err);
  }
}

function lookupReservationByPrecheckinToken(token) {
  // Lookup primário: token dedicado ao pre-checkin (S2). Fallback para o
  // `public_token` mantém compatibilidade com links já emitidos antes da
  // separação de tokens. Se ambos baterem, prefere o precheckin_token.
  return db.prepare(`
    SELECT r.*, g.name as guest_name, g.email as guest_email, g.phone as guest_phone,
           g.first_name, g.last_name, g.birth_date, g.nationality, g.country,
           g.document_type, g.document_number, g.document_issuer_country,
           g.birth_city, g.birth_country, g.address, g.postal_code, g.city, g.residence_country,
           g.nif, g.company, g.company_nif,
           a.name as accommodation_name, a.checkin_time, a.checkout_time, a.cover_image, a.images,
           a.cover_focal, a.cover_crops, a.cover_size
    FROM reservations r
    JOIN guests g ON g.id = r.guest_id AND g.organization_id = r.organization_id
    JOIN accommodations a ON a.id = r.accommodation_id AND a.organization_id = r.organization_id
    WHERE r.precheckin_token = ? OR (r.precheckin_token IS NULL AND r.public_token = ?)
  `).get(token, token);
}

function getReservationStatus(req, res) {
  const token = String(req.params.token || '').trim();
  // Tokens emitidos pela aplicação têm 256 bits em hexadecimal. Validar o
  // formato antes da consulta reduz ruído e enumeração acidental.
  if (!/^[a-f0-9]{64}$/i.test(token)) {
    return res.status(404).json({ success: false, error: INVALID_LINK_HELP });
  }
  const reservation = db.prepare(`
    SELECT r.*,
           a.name AS accommodation_name, a.cover_image, a.images, a.cover_focal, a.cover_crops, a.cover_size
    FROM reservations r
    JOIN accommodations a ON a.id = r.accommodation_id AND a.organization_id = r.organization_id
    WHERE r.public_token = ?
  `).get(token);
  if (!reservation) return res.status(404).json({ success: false, error: INVALID_LINK_HELP });
  // «Aberto pelo hóspede» na ficha da reserva (a equipa com sessão não conta).
  try { require('../services/portalTracking').recordOpen(req, reservation); } catch (err) { console.warn('Abertura do portal não registada:', err.message); }
  const brand = publicBrand(reservation);

  res.json({
    success: true,
    data: {
      id: reservation.id,
      language: reservation.guest_language_source === 'guess' ? null : guestLanguage.languageOf(reservation),
      accommodation_name: reservation.accommodation_name,
      // Marca e contactos do alojamento (nunca os da plataforma).
      brand_name: brand.name,
      contact: brand.contact,
      // Prazo do sinal depois de a equipa aceitar o pedido.
      deposit_deadline: reservation.status === 'aguardar_pagamento' ? reservation.deposit_deadline || null : null,
      check_in: reservation.check_in,
      check_out: reservation.check_out,
      num_guests: reservation.num_guests,
      status: reservation.status,
      payment_status: reservation.payment_status,
      online_payment: paymentSummary(reservation),
      // Desfecho do dinheiro numa reserva cancelada (sem o motivo interno).
      money_resolution: reservation.status === 'cancelada' ? reservation.money_resolution || null : null,
      money_refunded: reservation.status === 'cancelada' && reservation.money_resolution === 'refunded'
        ? Math.abs(db.prepare('SELECT COALESCE(SUM(amount),0) s FROM reservation_payments WHERE reservation_id=? AND organization_id=? AND amount<0').get(reservation.id, reservation.organization_id).s) : 0,
      // Sem política de pagamento ativa paga-se o total: os textos dizem «pagamento», não «sinal».
      pays_in_full: require('../services/paymentPolicy').paysInFull(reservation),
      total_amount: Number(reservation.total_amount || 0),
      amount_paid: Number(reservation.amount_paid || 0),
      // O que falta pagar agora (o mesmo valor do painel e da ficha) e os prazos configurados.
      due_now: require('../services/paymentPolicy').dueNow(reservation).cents / 100,
      pending_ttl_hours: require('../services/reservationScheduler').PENDING_TTL_HOURS,
      deposit_ttl_hours: require('../services/reservationLifecycle').DEPOSIT_TTL_HOURS,
      created_at: reservation.created_at,
      // Link para o pré-check-in (antes só chegava por email): só depois de a
      // reserva ser aceite e enquanto o pré-check-in estiver aberto.
      precheckin: precheckinLink(reservation),
      cover_image: imageUrl(req, reservation.cover_image),
      cover: reservationCover(req, reservation),
      images: normalizeImages(req, reservation).map(img => img.url).filter(Boolean),
      // Portal do hóspede: marca, chegada, saída e, perto da chegada, os
      // códigos (services/guestPortal.js decide o que pode ir).
      portal: require('../services/guestPortal').build(reservation, { mediaUrl: url => imageUrl(req, url) }),
    },
  });
}

// Nome e contactos do alojamento (o principal, num quarto) para o topo e o
// rodapé das páginas do hóspede.
function publicBrand(reservation) {
  const accommodation = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?').get(reservation.accommodation_id, reservation.organization_id);
  const settings = require('../services/emailService').getEmailSettings(accommodation || null, reservation.organization_id);
  return { name: settings.property_name || reservation.accommodation_name || '',
    contact: { email: settings.email_contact || null, phone: settings.phone || null } };
}

function precheckinLink(reservation) {
  if (reservation.status === 'pendente' || precheckinClosed(reservation)) return null;
  const token = reservation.precheckin_token || reservation.public_token;
  return { path: `/pre-checkin/${encodeURIComponent(token)}`, submitted: Boolean(reservation.precheckin_submitted_at) };
}

// O hóspede pode abrir e corrigir o pré-check-in quantas vezes quiser até ao
// fim do dia de chegada. Depois disso os dados já seguiram para o SIBA e
// qualquer correção passa pelo alojamento.
function precheckinClosed(reservation) {
  if (reservation.status === 'cancelada') return { status: 400, error: 'Esta reserva está cancelada. Se precisar de ajuda, contacte o alojamento.' };
  const now = new Date();
  if (reservation.precheckin_token_expires_at &&
      new Date(reservation.precheckin_token_expires_at + 'T23:59:59') < now) {
    return { status: 410, error: 'Este link de pré-check-in expirou. Contacte o alojamento para receber um novo.' };
  }
  if (reservation.check_in && new Date(reservation.check_in + 'T23:59:59') < now) {
    return { status: 410, error: 'O prazo para alterar o pré-check-in terminou. Contacte o alojamento.' };
  }
  return null;
}

// Hora de check-in efetiva: a da unidade, senão a do alojamento-pai, senão a
// das definições da organização (15:00 por omissão).
function effectiveCheckinTime(reservation) {
  const accommodation = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?')
    .get(reservation.accommodation_id, reservation.organization_id);
  const resolved = resolveAccommodationInheritance(accommodation, reservation.organization_id);
  return getEmailSettings(resolved, reservation.organization_id).checkin_time || '15:00';
}

function getPreCheckin(req, res) {
  const token = String(req.params.token || '').trim();
  const reservation = lookupReservationByPrecheckinToken(token);
  if (!reservation) return res.status(404).json({ success: false, error: INVALID_LINK_HELP });
  const closed = precheckinClosed(reservation);
  if (closed) return res.status(closed.status).json({ success: false, error: closed.error, contact: publicBrand(reservation).contact });
  // O formulário é pré-preenchido com a ficha atual do hóspede (não com o
  // `guest_snapshot`, que congela no momento da reserva) — assim uma correção
  // feita no backoffice aparece de imediato no link do hóspede.
  // Exceção: links antigos podem apontar para uma ficha partilhada por várias
  // reservas. Aí só o contacto é devolvido, nunca documento/fiscais de terceiros.
  const shared = (db.prepare(`SELECT COUNT(*) AS total FROM reservations
    WHERE guest_id = ? AND organization_id = ?`)
    .get(reservation.guest_id, reservation.organization_id)?.total || 0) > 1;
  const snapshot = shared ? parseJson(reservation.guest_snapshot, {}) : {};
  const own = field => (shared ? '' : (reservation[field] || ''));
  const accommodation = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?')
    .get(reservation.accommodation_id, reservation.organization_id);
  const parentPrivacy = accommodation?.parent_id
    ? db.prepare('SELECT rgpd_text FROM accommodations WHERE id = ? AND organization_id = ?').get(accommodation.parent_id, reservation.organization_id)?.rgpd_text
    : '';
  const privacyText = require('sanitize-html')(accommodation?.rgpd_text || parentPrivacy || '', { allowedTags: [], allowedAttributes: {} });
  const onlinePayment = paymentSummary(reservation);
  res.json({
    success: true,
    data: {
      reservation: {
        id: reservation.id,
        language: reservation.guest_language_source === 'guess' ? null : guestLanguage.languageOf(reservation),
        accommodation_name: reservation.accommodation_name,
        brand_name: publicBrand(reservation).name,
        check_in: reservation.check_in,
        check_out: reservation.check_out,
        num_guests: reservation.num_guests,
        num_adults: reservation.num_adults || reservation.num_guests,
        num_children: reservation.num_children || 0,
        cover_image: imageUrl(req, reservation.cover_image),
        cover: reservationCover(req, reservation),
        images: normalizeImages(req, reservation).map(img => img.url).filter(Boolean),
        arrival_time: reservation.arrival_time || '',
        checkin_time: effectiveCheckinTime(reservation),
        status: reservation.status,
        precheckin_submitted_at: reservation.precheckin_submitted_at || null,
        precheckin_updated_at: reservation.precheckin_updated_at || null,
        editable_until: reservation.check_in,
        payment_path: onlinePayment.available && reservation.public_token ? `/reserva/${reservation.public_token}` : null,
        // Voltar à reserva (sempre que existir página) e o valor ainda em dívida.
        reservation_path: reservation.public_token ? `/reserva/${reservation.public_token}` : null,
        due_now: require('../services/paymentPolicy').dueNow(reservation).cents / 100,
      },
      guest: {
        name: (shared ? snapshot.name : reservation.guest_name) || '',
        email: (shared ? snapshot.email : reservation.guest_email) || '',
        phone: (shared ? snapshot.phone : reservation.guest_phone) || '',
        first_name: own('first_name'),
        last_name: own('last_name'),
        birth_date: shared ? null : (reservation.birth_date || null),
        nationality: own('nationality'),
        country: own('country'),
        document_type: own('document_type'),
        document_number: own('document_number'),
        document_issuer_country: own('document_issuer_country'),
        birth_city: own('birth_city'),
        birth_country: own('birth_country'),
        address: own('address'),
        postal_code: own('postal_code'),
        city: own('city'),
        residence_country: own('residence_country'),
        nif: own('nif'),
        company: own('company'),
        company_nif: own('company_nif'),
      },
      guests_data: parseJson(reservation.guests_data, []),
      privacy_text: privacyText,
    }
  });
}

// O hóspede mudou de língua no portal ou no pré-check-in: os próximos emails e
// a página da Stripe seguem a escolha. Só com o token da própria reserva.
const saveLanguage = lookup => (req, res) => {
  const token = String(req.params.token || '').trim();
  const reservation = /^[a-f0-9]{64}$/i.test(token) ? lookup(token) : null;
  if (!reservation) return res.status(404).json({ success: false, error: INVALID_LINK_HELP });
  const language = guestLanguage.normalize(req.body?.language);
  if (!language) return res.status(400).json({ success: false, error: 'Língua inválida.' });
  guestLanguage.choose(db, reservation.organization_id, reservation.id, language);
  res.json({ success: true, data: { language } });
};
const saveReservationLanguage = saveLanguage(token =>
  db.prepare('SELECT id, organization_id FROM reservations WHERE public_token = ?').get(token));
const savePreCheckinLanguage = saveLanguage(token =>
  db.prepare('SELECT id, organization_id FROM reservations WHERE precheckin_token = ? OR (precheckin_token IS NULL AND public_token = ?)').get(token, token));

function cleanGuestData(item = {}) {
  const fullName = String(item.name || '').trim();
  const parts = fullName.split(/\s+/).filter(Boolean);
  return {
    name: fullName,
    email: String(item.email || '').trim(),
    phone: String(item.phone || '').trim().slice(0, 40),
    first_name: String(item.first_name || parts[0] || '').trim(),
    last_name: String(item.last_name || parts.slice(1).join(' ') || '').trim(),
    // Documento só com o ano (ou ano e mês) de nascimento: 1 de janeiro, como manda o SIBA.
    birth_date: require('../services/sibaRules').birthDate(item.birth_date) || null,
    nationality: String(item.nationality || '').trim(),
    country: String(item.country || item.nationality || '').trim(),
    document_type: normalizeDocumentType(item.document_type),
    document_number: String(item.document_number || '').trim(),
    document_issuer_country: String(item.document_issuer_country || item.nationality || '').trim(),
    birth_city: String(item.birth_city || '').trim().slice(0, 120),
    birth_country: String(item.birth_country || '').trim().slice(0, 80),
    address: String(item.address || '').trim().slice(0, 200),
    postal_code: String(item.postal_code || '').trim().slice(0, 20),
    city: String(item.city || '').trim().slice(0, 120),
    residence_country: String(item.residence_country || '').trim().slice(0, 80),
    is_company: typeof item.is_company === 'boolean' ? item.is_company : undefined,
    nif: String(item.nif || '').trim().slice(0, 20),
    company: String(item.company || '').trim().slice(0, 160),
    company_nif: String(item.company_nif || '').trim().slice(0, 20),
  };
}

function submitPreCheckin(req, res) {
  const token = String(req.params.token || '').trim();
  const reservation = db.prepare(`
    SELECT * FROM reservations
    WHERE precheckin_token = ? OR (precheckin_token IS NULL AND public_token = ?)
  `).get(token, token);
  if (!reservation) return res.status(404).json({ success: false, error: INVALID_LINK_HELP });
  const closed = precheckinClosed(reservation);
  if (closed) return res.status(closed.status).json({ success: false, error: closed.error, contact: publicBrand(reservation).contact });

  const mainGuest = cleanGuestData(req.body?.guest || {});
  const expectedGuests = Math.max(1, Number(reservation.num_guests || 1));
  const extraGuests = Array.isArray(req.body?.guests_data) ? req.body.guests_data.map(cleanGuestData) : [];
  const allGuests = [mainGuest, ...extraGuests].slice(0, expectedGuests);
  const isPortuguese = g => (g.nationality || '').toLowerCase().trim() === 'portugal';
  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  // Campos obrigatórios do boletim do SIBA para estrangeiros, menores
  // incluídos. Local de nascimento e localidade de residência são opcionais;
  // país de nascimento, morada e código postal não fazem parte do boletim.
  const fieldErrors = [];
  allGuests.forEach((g, idx) => {
    const required = ['name', 'nationality'];
    if (!isPortuguese(g)) required.push('birth_date', 'residence_country', 'document_type', 'document_number', 'document_issuer_country');
    required.forEach(field => {
      if (!g[field]) fieldErrors.push({ guest_index: idx, field, message: 'Preencha este campo.' });
    });
    if (idx === 0 && !emailRegex.test(g.email || '')) fieldErrors.push({ guest_index: idx, field: 'email', message: 'Introduza um email válido.' });
  });
  if (fieldErrors.length || allGuests.length < expectedGuests) {
    return res.status(400).json({ success: false, error: 'Preencha os dados obrigatórios de todos os hóspedes.', fieldErrors });
  }
  if (!req.body?.rgpd_consent) {
    return res.status(400).json({ success: false, error: 'É necessário aceitar o tratamento dos dados (RGPD).' });
  }

  const arrivalTimeRaw = String(req.body?.arrival_time || '').trim();
  const arrivalTime = /^([01]\d|2[0-3]):[0-5]\d$/.test(arrivalTimeRaw) ? arrivalTimeRaw : null;

  const isResubmission = Boolean(reservation.precheckin_submitted_at);
  const savedGuest = savePrecheckin(reservation, mainGuest, allGuests.slice(1), arrivalTime);

  if (savedGuest?.id) recordConsent(savedGuest.id, req.ip, reservation.organization_id);

  recordHistory({
    organizationId: reservation.organization_id,
    reservationId: reservation.id,
    action: 'precheckin_submitted',
    meta: { source: 'public_link', guest_count: allGuests.length, resubmission: isResubmission },
  });

  require('../services/reservationEvents').emit('precheckin.submitted', { organizationId: reservation.organization_id,
    reservationId: reservation.id, payload: { resubmission: isResubmission } });

  res.json({ success: true, data: { resubmission: isResubmission } });
}

module.exports = {
  getLanding,
  getAvailability,
  validatePublicVoucher,
  getPaymentPlan,
  createReservation,
  getReservationStatus,
  getPreCheckin,
  submitPreCheckin,
  saveReservationLanguage,
  savePreCheckinLanguage,
};
