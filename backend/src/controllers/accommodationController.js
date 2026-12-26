const { uploadCover, gallerySizes, removeCover, saveCoverCrops, uploadLogo, removeLogo, trimLogo, saveLogoCrops, uploadImages, deleteImage, patchImages, rotateGalleryImage, parseImageDataUri, UPLOADS_DIR } = require('./accommodationMediaController');
const { db } = require('../config/database');
const { v4: uuidv4 } = require('uuid');
const { purgeReservations } = require('../services/reservationPurge');
const { flushReservationTaskCleanup } = require('../services/operationalTasksService');
const { accommodationUrls, removeUnreferencedImage } = require('../services/mediaStorage');
const { recolorAccommodationCalendar, ensureAllAccommodationCalendars } = require('../services/calendarService');

const { INHERITED_FIELDS } = require('../services/accommodationInheritance');

// Chaves reconhecidas do bloco "Acompanhe-nos" dos emails — lista fechada
// para não guardar lixo arbitrário.
const SOCIAL_LINK_KEYS = ['instagram', 'facebook', 'website', 'tripadvisor'];

// undefined (campo ausente do pedido) preserva o valor guardado; um array
// (mesmo vazio) substitui-o; qualquer outra coisa é ignorada.
function normalizeEmailSocialLinks(value, existingValue) {
  if (value === undefined) return existingValue;
  if (!Array.isArray(value)) return existingValue;
  const keys = value.filter(k => SOCIAL_LINK_KEYS.includes(k));
  return JSON.stringify(keys);
}
const COMMON_AREAS_KEY = 'areas_comuns';
const COMMON_AREAS_LABEL = 'Áreas Comuns';
const ACCOMMODATION_TEXT_LIMITS = Object.freeze({
  name: 160, type: 40, license_number: 120,
  description: 10000, description_en: 10000, description_fr: 10000,
  description_es: 10000, description_de: 10000, description_it: 10000,
  description_nl: 10000, address: 300, postal_code: 32, city: 120,
  region: 120, country: 120, wifi_name: 128, wifi_password: 256,
  door_code: 128, checkin_time: 8, checkout_time: 8, color: 32,
  social_facebook: 2048, social_instagram: 2048, social_website: 2048,
  social_tripadvisor: 2048, google_calendar_id: 512, rgpd_text: 10000,
  airbnb_ical_url: 4096, booking_ical_url: 4096,
});
const guestInfo = require('../services/accommodationGuestInfo');
const icalUrls = require('../services/icalUrls');
const FORBIDDEN_TEXT_CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

function validateTextPayload(body, limits = ACCOMMODATION_TEXT_LIMITS) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Pedido inválido.';
  for (const [field, max] of Object.entries(limits)) {
    const value = body[field];
    if (value === undefined || value === null) continue;
    if (typeof value !== 'string') return `O campo ${field} tem de ser texto.`;
    if (value.length > max) return `O campo ${field} excede o limite de ${max} caracteres.`;
    if (FORBIDDEN_TEXT_CONTROLS.test(value)) return `O campo ${field} contém caracteres inválidos.`;
  }
  return null;
}

// Limite próprio do alojamento: vazio = herda; -1 = sem isenção; 0-17.
function exemptAgeColumn(value) {
  if (value === null || value === undefined || value === '') return null;
  const n = Number(value);
  if (!Number.isInteger(n)) return null;
  return n < 0 ? -1 : Math.min(17, n);
}

function validateServices(services) {
  if (!Array.isArray(services)) return 'Formato inválido';
  if (services.length > 100) return 'O limite é de 100 serviços.';
  for (const service of services) {
    if (!service || typeof service !== 'object' || Array.isArray(service)) return 'Serviço inválido.';
    if (!['service', 'tax'].includes(service.type)) return 'Tipo de serviço inválido.';
    if (typeof service.name !== 'string' || !service.name.trim() || service.name.length > 160 || FORBIDDEN_TEXT_CONTROLS.test(service.name)) {
      return 'O nome do serviço é inválido.';
    }
    const value = Number(service.value);
    if (!Number.isFinite(value) || value < 0 || value > 1000000) return 'O valor do serviço é inválido.';
    if (service.id !== undefined && (typeof service.id !== 'string' || service.id.length > 128)) return 'Identificador de serviço inválido.';
    if (service.exempt_until_age !== undefined && service.exempt_until_age !== null && service.exempt_until_age !== '') {
      const age = Number(service.exempt_until_age);
      if (!Number.isInteger(age) || age < 0 || age > 17) return 'A idade de isenção deve ser um inteiro entre 0 e 17.';
    }
    if (service.unit !== undefined && (typeof service.unit !== 'string' || service.unit.length > 80 || FORBIDDEN_TEXT_CONTROLS.test(service.unit))) {
      return 'Unidade de serviço inválida.';
    }
  }
  return null;
}

function slugify(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 64) || `alojamento-${Date.now()}`;
}

function generatePublicSlug(name, idToExclude = '') {
  const base = slugify(name);
  let slug = base;
  let idx = 1;
  while (db.prepare('SELECT 1 FROM accommodations WHERE public_slug = ? AND id != ?').get(slug, idToExclude)) {
    idx += 1;
    slug = `${base}-${idx}`;
  }
  return slug;
}

function ensurePublicSlug(accommodation) {
  if (!accommodation || accommodation.type !== 'alojamento') return accommodation?.public_slug || null;
  if (accommodation.public_slug) return accommodation.public_slug;
  const slug = generatePublicSlug(accommodation.name || accommodation.id, accommodation.id);
  db.prepare('UPDATE accommodations SET public_slug = ? WHERE id = ? AND organization_id = ?')
    .run(slug, accommodation.id, accommodation.organization_id);
  accommodation.public_slug = slug;
  return slug;
}

function normalizeSections(images) {
  const safe = images && typeof images === 'object' ? { ...images } : {};
  const sections = Array.isArray(safe._sections) ? [...safe._sections] : [];
  delete safe._sections;
  return { safeImages: safe, sections };
}

function ensureCommonAreasSection(sections) {
  const base = Array.isArray(sections) ? [...sections] : [];
  const exists = base.some(sec => sec?.key === COMMON_AREAS_KEY);
  if (!exists) base.unshift({ key: COMMON_AREAS_KEY, label: COMMON_AREAS_LABEL });
  return base;
}

function resolveAccommodation(raw, parent = null) {
  const data = parseJson(raw);
  const resolved = {
    ...data,
    _parent: parent || null,
    _parent_name: parent?.name || null,
    own_amenities: Array.isArray(data.amenities) ? [...data.amenities] : [],
    inherited_amenities: [],
    effective_amenities: Array.isArray(data.amenities) ? [...data.amenities] : [],
    common_area_images: [],
    own_images: {},
    images: {},
  };

  const { safeImages, sections } = normalizeSections(data.images);
  resolved.own_images = { ...safeImages };
  resolved.images = { ...safeImages };
  resolved.image_sections = data.parent_id
    ? sections.filter(sec => sec?.key !== COMMON_AREAS_KEY)
    : ensureCommonAreasSection(sections);

  if (!parent) return resolved;

  INHERITED_FIELDS.forEach(field => {
    // email_social_links é array-ou-null, não string — '' quebraria .includes().
    resolved[field] = field === 'email_social_links' ? (parent[field] ?? null) : (parent[field] ?? '');
  });

  resolved.inherited_amenities = Array.isArray(parent.effective_amenities)
    ? [...parent.effective_amenities]
    : Array.isArray(parent.amenities)
      ? [...parent.amenities]
      : [];
  resolved.effective_amenities = Array.from(new Set([
    ...resolved.inherited_amenities,
    ...resolved.own_amenities
  ]));

  const parentImages = parent.own_images && typeof parent.own_images === 'object'
    ? parent.own_images
    : parent.images && typeof parent.images === 'object'
      ? parent.images
      : {};
  resolved.common_area_images = Array.isArray(parentImages[COMMON_AREAS_KEY]) ? [...parentImages[COMMON_AREAS_KEY]] : [];
  return resolved;
}

function getResolvedAccommodationsForOrg(orgId) {
  const rows = db.prepare(`
    SELECT * FROM accommodations
    WHERE organization_id = ?
    ORDER BY name
  `).all(orgId);

  const base = rows.map(parseJson);
  const byId = new Map(base.map(row => [row.id, row]));
  const cache = new Map();

  function resolveById(id) {
    if (!id || !byId.has(id)) return null;
    if (cache.has(id)) return cache.get(id);
    const current = byId.get(id);
    const parent = current.parent_id ? resolveById(current.parent_id) : null;
    const resolved = resolveAccommodation(current, parent);
    cache.set(id, resolved);
    return resolved;
  }

  return base.map(row => {
    if (row.type === 'alojamento') ensurePublicSlug(row);
    return resolveById(row.id);
  });
}

function getResolvedAccommodationById(orgId, id) {
  const rows = db.prepare(`
    SELECT a.*, p.id as _pid FROM accommodations a
    LEFT JOIN accommodations p ON p.id = a.parent_id AND p.organization_id = a.organization_id
    WHERE a.organization_id = ? AND (a.id = ? OR a.id = (
      SELECT parent_id FROM accommodations WHERE id = ? AND organization_id = ?
    ))
  `).all(orgId, id, id, orgId);
  if (!rows.length) return null;
  const base = rows.map(parseJson);
  const byId = new Map(base.map(r => [r.id, r]));
  const target = byId.get(id);
  if (!target) return null;
  if (target.type === 'alojamento') ensurePublicSlug(target);
  const parent = target.parent_id ? byId.get(target.parent_id) : null;
  return resolveAccommodation(target, parent || null);
}

// ─── GET ALL ───────────────────────────────────────────────
function getAll(req, res) {
  if (req.user.role === 'staff') {
    // O calendário precisa do catálogo, mas não das credenciais nem de _parent.
    const data = db.prepare(`SELECT id, name, type, parent_id, color, max_guests,
      price_per_night, cover_image, cover_focal, cover_crops, checkin_time, checkout_time
      FROM accommodations WHERE organization_id = ? ORDER BY name`)
      .all(req.user.organization_id);
    return res.json({ success: true, data });
  }
  const resolved = getResolvedAccommodationsForOrg(req.user.organization_id);
  res.json({ success: true, data: resolved });
}

// ─── GET BY ID ─────────────────────────────────────────────
function getById(req, res) {
  const resolved = getResolvedAccommodationById(req.user.organization_id, req.params.id);
  if (!resolved) return res.status(404).json({ error: 'Alojamento não encontrado' });
  res.json({ success: true, data: resolved });
}

// ─── CREATE ────────────────────────────────────────────────
function create(req, res) {
  const invalid = validateTextPayload(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  const { type, price_per_night, max_guests, license_number, parent_id } = req.body;
  const name = String(req.body.name || '').trim();
  if (!name) return res.status(400).json({ error: 'Nome obrigatório' });

  // Limite de alojamentos do pacote (sem pacote, sem limite). A verificação e
  // o INSERT correm sem await pelo meio, por isso não há corrida.
  try {
    require('../services/plansService').assertWithinLimit(req.user.organization_id, 'accommodations');
  } catch (err) {
    if (err.limit) return res.status(403).json({ success: false, error: err.message, limit: err.limit });
    throw err;
  }

  if (parent_id) {
    const parent = db.prepare(`
      SELECT id FROM accommodations
      WHERE id = ? AND organization_id = ? AND type = 'alojamento'
    `).get(parent_id, req.user.organization_id);
    if (!parent) return res.status(400).json({ error: 'Alojamento principal inválido' });
  }

  const id = name.toLowerCase()
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\s+/g, '-').replace(/[^a-z0-9-]/g, '') +
    '-' + Date.now().toString().slice(-4);

  const guestsMax = Number(max_guests) || 2;
  const baseGuestsIncluded = Math.min(guestsMax, 2);

  const publicSlug = (type || 'suite') === 'alojamento' ? generatePublicSlug(name) : null;

  db.prepare(`INSERT INTO accommodations (
      id, organization_id, name, type, price_per_night, max_guests, license_number, parent_id,
      base_guests_included, extra_bed_enabled, extra_bed_type, extra_bed_capacity, extra_bed_price, extra_bed_charge_type,
      extra_occupancy_options, baby_age_limit, baby_price, child_age_limit, child_price, public_slug
    )
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 'sofa_cama', 0, 0, 'per_guest_night', '[]', 2, 0, 12, 0, ?)`)
    .run(id, req.user.organization_id, name, type || 'suite', price_per_night || 100, guestsMax,
      license_number || '',
      parent_id || null, baseGuestsIncluded, publicSlug);

  // Calendário Google próprio desde o início — vale tanto para suites como para
  // o alojamento completo, que também pode ser arrendado. Best-effort, sem
  // bloquear a resposta (igual ao recolor em update()).
  ensureAllAccommodationCalendars(req.user.id, req.user.organization_id)
    .catch(err => console.error('Erro ao criar calendário do alojamento:', err.message));

  const created = getResolvedAccommodationsForOrg(req.user.organization_id).find(a => a.id === id);
  res.status(201).json({ success: true, data: created });
}

// ─── EMAILS AO HÓSPEDE: O QUE FALTA ───────────────────────
// GET /api/accommodations/:id/email-readiness — para o cartão «Emails aos
// hóspedes» da ficha: cada email ativo e os dados que lhe faltam.
function emailReadiness(req, res) {
  const accommodation = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?').get(req.params.id, req.user.organization_id);
  if (!accommodation) return res.status(404).json({ error: 'Alojamento não encontrado' });
  res.json({ success: true, data: require('../services/emailReadiness').forAccommodation(req.user.organization_id, accommodation) });
}

// ─── UPDATE ────────────────────────────────────────────────
function update(req, res) {
  const { id } = req.params;
  const existing = db.prepare(`
    SELECT * FROM accommodations WHERE id = ? AND organization_id = ?
  `).get(id, req.user.organization_id);
  if (!existing) return res.status(404).json({ error: 'Alojamento não encontrado' });

  const invalid = validateTextPayload(req.body);
  if (invalid) return res.status(400).json({ error: invalid });
  // Dados dos emails ao hóspede: validados antes de gravar o resto da ficha.
  try { guestInfo.normalize(req.body); } catch (error) { return res.status(error.status || 400).json({ error: error.message }); }

  const {
    name, type, price_per_night, max_guests, license_number,
    description, description_en, description_fr, description_es,
    description_de, description_it, description_nl,
    address, postal_code, city, region, country,
    area, num_rooms, num_bathrooms, amenities, own_amenities, google_calendar_id, google_calendar_manual,
    wifi_name, wifi_password, door_code, checkin_time, checkout_time, color,
    social_facebook, social_instagram, social_website, social_tripadvisor, email_social_links, parent_id,
    base_guests_included, extra_bed_enabled, extra_bed_type,
    extra_bed_capacity, extra_bed_price, extra_bed_charge_type,
    extra_occupancy_options, baby_age_limit, baby_price, child_age_limit, child_price,
    min_nights, rgpd_text, tourist_tax_exempt_age
  } = req.body;
  const normalizedName = name === undefined ? undefined : String(name || '').trim();
  if (name !== undefined && !normalizedName) return res.status(400).json({ error: 'Nome obrigatório' });
  let airbnbIcalUrl, bookingIcalUrl;
  try {
    airbnbIcalUrl = icalUrls.normalizeForSave('airbnb', req.body.airbnb_ical_url, existing.airbnb_ical_url);
    bookingIcalUrl = icalUrls.normalizeForSave('booking', req.body.booking_ical_url, existing.booking_ical_url);
  } catch (error) { return res.status(error.status || 400).json({ error: error.message }); }

  // Resolve effective parent_id (explicit set, keep existing, or null to unlink)
  const effectiveParentId = parent_id !== undefined ? (parent_id || null) : existing.parent_id;
  if (effectiveParentId) {
    const parent = db.prepare(`
      SELECT id FROM accommodations
      WHERE id = ? AND organization_id = ? AND type = 'alojamento'
    `).get(effectiveParentId, req.user.organization_id);
    if (!parent) return res.status(400).json({ error: 'Alojamento principal inválido' });
  }

  // If this accommodation has a parent, inherited fields come from the parent — don't overwrite them
  const hasParent = !!effectiveParentId;
  const inh = (val, existing_val) => hasParent ? existing_val : (val !== undefined ? val : existing_val);

  // "Manual" faz a app deixar de reaplicar a cor do alojamento a este calendário,
  // para o utilizador poder afiná-la no próprio Google Calendar. Fica marcado
  // automaticamente quando se cola um ID de calendário diferente do atual, mas
  // pode também ser ligado/desligado explicitamente (checkbox "Gerir a cor...")
  // mesmo sem mudar o ID — útil para um calendário criado automaticamente pela
  // app que o utilizador só decidiu querer afinar mais tarde. Limpar o ID repõe
  // sempre o automático.
  const nextGoogleCalendarId = google_calendar_id !== undefined ? (google_calendar_id || null) : existing.google_calendar_id;
  const nextGoogleCalendarManual = google_calendar_manual !== undefined
    ? (nextGoogleCalendarId ? (google_calendar_manual ? 1 : 0) : 0)
    : (google_calendar_id !== undefined
        ? (nextGoogleCalendarId && nextGoogleCalendarId !== existing.google_calendar_id ? 1 : (nextGoogleCalendarId ? existing.google_calendar_manual : 0))
        : existing.google_calendar_manual);

  const incomingOwnAmenities = Array.isArray(own_amenities)
    ? own_amenities
    : Array.isArray(amenities)
      ? amenities
      : null;

  const nextMaxGuests = max_guests !== undefined ? (Number(max_guests) || existing.max_guests) : existing.max_guests;
  const nextBaseGuests = Math.max(1, Math.min(
    Number(base_guests_included) || existing.base_guests_included || Math.min(nextMaxGuests, 2),
    nextMaxGuests
  ));
  const nextExtraBedEnabled = extra_bed_enabled !== undefined ? (extra_bed_enabled ? 1 : 0) : (existing.extra_bed_enabled || 0);
  const nextExtraBedCapacity = Math.max(0, Math.min(
    extra_bed_capacity !== undefined ? (Number(extra_bed_capacity) || 0) : (existing.extra_bed_capacity || 0),
    Math.max(0, nextMaxGuests - nextBaseGuests)
  ));
  const nextExtraOccupancyOptions = extra_occupancy_options !== undefined
    ? normalizeExtraOccupancyOptions(extra_occupancy_options, {
        extra_bed_enabled: nextExtraBedEnabled,
        extra_bed_type,
        extra_bed_capacity: nextExtraBedCapacity,
        extra_bed_price,
        extra_bed_charge_type
      })
    : normalizeExtraOccupancyOptions(existing.extra_occupancy_options, existing);
  const nextBabyAgeLimit = Math.max(0, Number(baby_age_limit ?? existing.baby_age_limit ?? 2) || 0);
  const nextChildAgeLimit = Math.max(nextBabyAgeLimit, Number(child_age_limit ?? existing.child_age_limit ?? 12) || nextBabyAgeLimit);

  db.prepare(`UPDATE accommodations SET
    name = COALESCE(?, name),
    type = COALESCE(?, type),
    price_per_night = COALESCE(?, price_per_night),
    max_guests = COALESCE(?, max_guests),
    license_number = COALESCE(?, license_number),
    description = COALESCE(?, description),
    description_en = COALESCE(?, description_en),
    description_fr = COALESCE(?, description_fr),
    description_es = COALESCE(?, description_es),
    description_de = COALESCE(?, description_de),
    description_it = COALESCE(?, description_it),
    description_nl = COALESCE(?, description_nl),
    address = ?, postal_code = ?, city = ?, region = ?, country = ?,
    area = COALESCE(?, area),
    num_rooms = COALESCE(?, num_rooms),
    num_bathrooms = COALESCE(?, num_bathrooms),
    amenities = COALESCE(?, amenities),
    wifi_name = ?, wifi_password = ?, door_code = ?,
    checkin_time = ?, checkout_time = ?,
    color = COALESCE(?, color),
    social_facebook = ?, social_instagram = ?, social_website = ?, social_tripadvisor = ?, email_social_links = ?,
    google_calendar_id = ?,
    google_calendar_manual = ?,
    parent_id = ?,
    base_guests_included = ?,
    extra_bed_enabled = ?,
    extra_bed_type = ?,
    extra_bed_capacity = ?,
    extra_bed_price = ?,
    extra_bed_charge_type = ?,
    extra_occupancy_options = ?,
    baby_age_limit = ?,
    baby_price = ?,
    child_age_limit = ?,
    child_price = ?,
    tourist_tax_exempt_age = ?,
    min_nights = COALESCE(?, min_nights),
    rgpd_text = COALESCE(?, rgpd_text),
    airbnb_ical_url = ?,
    booking_ical_url = ?
    WHERE id = ? AND organization_id = ?`)
    .run(
      normalizedName, type, price_per_night, max_guests, license_number,
      description, description_en || null, description_fr || null,
      description_es || null, description_de || null, description_it || null, description_nl || null,
      inh(address, existing.address),
      inh(postal_code, existing.postal_code),
      inh(city, existing.city),
      inh(region, existing.region),
      inh(country, existing.country),
      area, num_rooms, num_bathrooms,
      incomingOwnAmenities ? JSON.stringify(incomingOwnAmenities) : null,
      inh(wifi_name !== undefined ? (wifi_name || null) : null, existing.wifi_name),
      inh(wifi_password !== undefined ? (wifi_password || null) : null, existing.wifi_password),
      inh(door_code !== undefined ? (door_code || null) : null, existing.door_code),
      inh(checkin_time !== undefined ? (checkin_time || null) : null, existing.checkin_time),
      inh(checkout_time !== undefined ? (checkout_time || null) : null, existing.checkout_time),
      color !== undefined ? (color || null) : null,
      inh(social_facebook !== undefined ? (social_facebook || null) : null, existing.social_facebook),
      inh(social_instagram !== undefined ? (social_instagram || null) : null, existing.social_instagram),
      inh(social_website !== undefined ? (social_website || null) : null, existing.social_website),
      inh(social_tripadvisor !== undefined ? (social_tripadvisor || null) : null, existing.social_tripadvisor),
      inh(normalizeEmailSocialLinks(email_social_links, existing.email_social_links), existing.email_social_links),
      nextGoogleCalendarId,
      nextGoogleCalendarManual,
      effectiveParentId,
      nextBaseGuests,
      nextExtraBedEnabled,
      extra_bed_type || existing.extra_bed_type || 'sofa_cama',
      nextExtraBedCapacity,
      extra_bed_price !== undefined ? (Number(extra_bed_price) || 0) : (existing.extra_bed_price || 0),
      extra_bed_charge_type || existing.extra_bed_charge_type || 'per_guest_night',
      JSON.stringify(nextExtraOccupancyOptions),
      nextBabyAgeLimit,
      Number(baby_price ?? existing.baby_price ?? 0) || 0,
      nextChildAgeLimit,
      Number(child_price ?? existing.child_price ?? 0) || 0,
      tourist_tax_exempt_age !== undefined ? exemptAgeColumn(tourist_tax_exempt_age) : (existing.tourist_tax_exempt_age ?? null),
      min_nights !== undefined ? (Number(min_nights) || 1) : null,
      rgpd_text !== undefined ? (rgpd_text || null) : null,
      req.body.airbnb_ical_url !== undefined ? airbnbIcalUrl : existing.airbnb_ical_url,
      req.body.booking_ical_url !== undefined ? bookingIcalUrl : existing.booking_ical_url,
      id,
      req.user.organization_id
    );

  guestInfo.save(req.user.organization_id, id, req.body, { hasParent });
  require('../services/icalSync').urlsChanged(req.user.organization_id, id, existing, {
    airbnb_ical_url: req.body.airbnb_ical_url !== undefined ? airbnbIcalUrl : existing.airbnb_ical_url,
    booking_ical_url: req.body.booking_ical_url !== undefined ? bookingIcalUrl : existing.booking_ical_url,
  });
  const resolved = getResolvedAccommodationsForOrg(req.user.organization_id).find(a => a.id === id);
  res.json({ success: true, data: resolved });

  if (color !== undefined && resolved?.google_calendar_id && !resolved?.google_calendar_manual) {
    recolorAccommodationCalendar(resolved).catch(err => console.error('Erro ao recolorir calendário:', err.message));
  }
}

// ─── UPLOAD COVER IMAGE ────────────────────────────────────
// ─── SETTINGS (serviços e taxas) ──────────────────────────
function getSettings(req, res) {
  res.json({ success: true, data: require('../services/settingsService').services(req.user.organization_id) });
}

function saveSettings(req, res) {
  const { services } = req.body;
  const invalid = validateServices(services);
  if (invalid) return res.status(400).json({ error: invalid });

  const normalized = services.map(service => ({
    id: String(service.id || `sv-${uuidv4()}`).slice(0, 128),
    name: service.name.trim(),
    type: service.type,
    value: Number(service.value),
    unit: typeof service.unit === 'string' ? service.unit.trim() : '€/hóspede/noite',
    active: service.active !== false,
    ...(service.id === 'tourist_tax' && service.exempt_until_age !== undefined && service.exempt_until_age !== null && service.exempt_until_age !== ''
      ? { exempt_until_age: Number(service.exempt_until_age) } : {}),
  }));

  require('../services/settingsService').set(req.user.organization_id, 'services', normalized);
  res.json({ success: true, data: normalized });
}

// ─── HELPER ───────────────────────────────────────────────
function parseJson(a) {
  return {
    ...a,
    amenities: safeJson(a.amenities, []),
    images: safeJson(a.images, {}),
    extra_occupancy_options: normalizeExtraOccupancyOptions(a.extra_occupancy_options, a),
    // null = mostrar todos os links configurados (nenhuma preferência guardada).
    email_social_links: safeJson(a.email_social_links, null),
    // Recortes das imagens (services/imageCrops.js).
    cover_focal: safeJson(a.cover_focal, null),
    cover_crops: safeJson(a.cover_crops, null),
    cover_size: safeJson(a.cover_size, null),
    logo_crop: safeJson(a.logo_crop, null),
    logo_square_crop: safeJson(a.logo_square_crop, null),
  };
}
const { safeJson } = require('../services/json');

function normalizeExtraOccupancyOptions(value, legacy = {}) {
  let options = [];
  if (Array.isArray(value)) {
    options = value;
  } else if (typeof value === 'string' && value.trim()) {
    try { options = JSON.parse(value); } catch { options = []; }
  }

  if (!options.length && legacy.extra_bed_enabled) {
    options = [{
      type: legacy.extra_bed_type || 'sofa_cama',
      custom_name: '',
      capacity: Number(legacy.extra_bed_capacity) || 0,
      price: Number(legacy.extra_bed_price) || 0,
      charge_type: legacy.extra_bed_charge_type || 'per_guest_night',
      notes: legacy.extra_bed_notes || ''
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

// ─── DELETE ───────────────────────────────────────────────
function remove(req, res) {
  const acc = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?').get(req.params.id, req.user.organization_id);
  if (!acc) return res.status(404).json({ success: false, error: 'Alojamento não encontrado.' });

  const organizationId = req.user.organization_id;
  // reservation_units inclui também as reservas onde o alojamento é unidade
  // adicional, não só a principal.
  const linked = db.prepare(`SELECT DISTINCT r.id, r.status FROM reservation_units u
    JOIN reservations r ON r.id = u.reservation_id AND r.organization_id = u.organization_id
    WHERE u.accommodation_id = ? AND u.organization_id = ?`).all(req.params.id, organizationId);
  const active = linked.filter(r => r.status !== 'cancelada').length;
  if (active > 0) {
    return res.status(409).json({
      success: false,
      error: `Não é possível apagar: o alojamento tem ${active} reserva(s) ativa(s).`
    });
  }
  if (db.prepare('SELECT 1 FROM accommodations WHERE parent_id = ? AND organization_id = ?').get(req.params.id, organizationId)) {
    return res.status(409).json({ success: false, error: 'Não é possível apagar: o alojamento tem unidades associadas.' });
  }

  db.transaction(() => {
    purgeReservations(organizationId, linked.map(r => r.id));
    // Preços e bloqueios saem por ON DELETE CASCADE.
    db.prepare('DELETE FROM accommodations WHERE id = ? AND organization_id = ?').run(req.params.id, organizationId);
    require('../services/auditLog').recordAudit({ organizationId, userId: req.user.id, action: 'accommodation.deleted', targetType: 'accommodation', targetId: req.params.id,
      meta: { reservations_deleted: linked.length } });
  })();
  flushReservationTaskCleanup(organizationId).catch(() => {});
  for (const url of accommodationUrls([acc])) removeUnreferencedImage(url);
  res.json({ success: true });
}

// ─── PRICING PERIODS ───────────────────────────────────────
function getPricingPeriods(req, res) {
  const { id } = req.params;
  const acc = db.prepare('SELECT id FROM accommodations WHERE id = ? AND organization_id = ?').get(id, req.user.organization_id);
  if (!acc) return res.status(404).json({ error: 'Alojamento não encontrado' });
  const periods = db.prepare(`
    SELECT * FROM pricing_periods WHERE accommodation_id = ? AND organization_id = ? ORDER BY start_date ASC
  `).all(id, req.user.organization_id);
  res.json({ success: true, data: periods });
}

function createPricingPeriod(req, res) {
  const { id } = req.params;
  const acc = db.prepare('SELECT id FROM accommodations WHERE id = ? AND organization_id = ?').get(id, req.user.organization_id);
  if (!acc) return res.status(404).json({ error: 'Alojamento não encontrado' });

  const { name, start_date, end_date, price_per_night, min_nights } = req.body;
  if (!name || !start_date || !end_date || price_per_night == null) {
    return res.status(400).json({ error: 'Nome, datas e preço são obrigatórios' });
  }
  // start == end é válido: período de 1 dia (edição de preço noite-a-noite)
  if (start_date > end_date) return res.status(400).json({ error: 'A data de fim não pode ser anterior à data de início' });
  if (Number(price_per_night) < 0) return res.status(400).json({ error: 'O preço não pode ser negativo' });

  const periodId = uuidv4().slice(0, 8);
  db.prepare(`
    INSERT INTO pricing_periods (id, organization_id, accommodation_id, name, start_date, end_date, price_per_night, min_nights)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)
  `).run(periodId, req.user.organization_id, id, name, start_date, end_date, Number(price_per_night), Number(min_nights) || 1);
  res.status(201).json({ success: true, data: db.prepare('SELECT * FROM pricing_periods WHERE id = ? AND organization_id = ?').get(periodId, req.user.organization_id) });
}

function updatePricingPeriod(req, res) {
  const { id, periodId } = req.params;
  const existing = db.prepare('SELECT * FROM pricing_periods WHERE id = ? AND accommodation_id = ? AND organization_id = ?').get(periodId, id, req.user.organization_id);
  if (!existing) return res.status(404).json({ error: 'Período não encontrado' });

  const { name, start_date, end_date, price_per_night, min_nights } = req.body;
  const newStart = start_date || existing.start_date;
  const newEnd = end_date || existing.end_date;
  if (newStart > newEnd) return res.status(400).json({ error: 'A data de fim não pode ser anterior à data de início' });

  db.prepare(`
    UPDATE pricing_periods SET
      name = COALESCE(?, name), start_date = ?, end_date = ?,
      price_per_night = COALESCE(?, price_per_night),
      min_nights = COALESCE(?, min_nights),
      updated_at = datetime('now')
    WHERE id = ? AND organization_id = ?
  `).run(name ?? null, newStart, newEnd, price_per_night != null ? Number(price_per_night) : null, min_nights != null ? Number(min_nights) : null, periodId, req.user.organization_id);
  res.json({ success: true, data: db.prepare('SELECT * FROM pricing_periods WHERE id = ? AND organization_id = ?').get(periodId, req.user.organization_id) });
}

function deletePricingPeriod(req, res) {
  const { id, periodId } = req.params;
  const existing = db.prepare('SELECT id FROM pricing_periods WHERE id = ? AND accommodation_id = ? AND organization_id = ?').get(periodId, id, req.user.organization_id);
  if (!existing) return res.status(404).json({ error: 'Período não encontrado' });
  db.prepare('DELETE FROM pricing_periods WHERE id = ? AND organization_id = ?').run(periodId, req.user.organization_id);
  res.json({ success: true });
}

function bulkCreatePricingPeriods(req, res) {
  const { id } = req.params;
  const acc = db.prepare('SELECT id FROM accommodations WHERE id = ? AND organization_id = ?').get(id, req.user.organization_id);
  if (!acc) return res.status(404).json({ error: 'Alojamento não encontrado' });

  const { name, start_date, end_date, price_per_night, min_nights, days_of_week } = req.body;
  if (!name || !start_date || !end_date || price_per_night == null) {
    return res.status(400).json({ error: 'Nome, datas e preço são obrigatórios' });
  }
  // start == end é válido: período de 1 dia (edição de preço noite-a-noite)
  if (start_date > end_date) return res.status(400).json({ error: 'A data de fim não pode ser anterior à data de início' });

  // days_of_week: array of integers 0-6 (0=Sun). Empty/missing = all days.
  const hasDowFilter = Array.isArray(days_of_week) && days_of_week.length > 0 && days_of_week.length < 7;
  const dowJson = hasDowFilter ? JSON.stringify(days_of_week.map(Number).sort()) : null;

  const periodId = uuidv4().slice(0, 8);
  db.prepare(`
    INSERT INTO pricing_periods (id, organization_id, accommodation_id, name, start_date, end_date, price_per_night, min_nights, days_of_week)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
  `).run(periodId, req.user.organization_id, id, name, start_date, end_date, Number(price_per_night), Number(min_nights) || 1, dowJson);

  const created = db.prepare('SELECT * FROM pricing_periods WHERE id = ? AND organization_id = ?').get(periodId, req.user.organization_id);
  res.status(201).json({ success: true, data: [created], count: 1 });
}

// ─── Bloqueios de datas (manutenção, uso pessoal, encerramento) ───
// Contrato da API: start_date e end_date são dias INCLUSIVOS (ambos bloqueados).
// Internamente end_date é guardado exclusivo (fim+1) para o overlap bater certo
// com as reservas (check_in inclusivo / check_out exclusivo).
const { getAccommodationScope } = require('../services/availabilityRules');

const { addDays } = require('../services/dates');
const { assertManual, MATCHED_SQL } = require('../services/accommodationBlockService');

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

// Reserva ativa que colide com [checkIn, checkOut) para o alojamento (e scope).
function reservationOverlaps(organizationId, accommodationId, checkIn, checkOut) {
  const accommodations = db.prepare('SELECT id, type, parent_id FROM accommodations WHERE organization_id = ?').all(organizationId);
  const ids = getAccommodationScope(accommodations, accommodationId);
  if (!ids.length) return null;
  const placeholders = ids.map(() => '?').join(',');
  return db.prepare(`
    SELECT id FROM reservations
    WHERE status != 'cancelada' AND organization_id = ?
      AND check_in < ? AND check_out > ? AND accommodation_id IN (${placeholders})
    LIMIT 1
  `).get(organizationId, checkOut, checkIn, ...ids) || null;
}

// Dos importados do Airbnb e do Booking.com só se mostram os que acrescentam
// alguma coisa: não os ecos, nem os que repetem uma reserva já registada ou um
// bloqueio que veio da outra plataforma.
const VISIBLE_BLOCK_SQL = `(b.source = 'manual' OR (b.sync_state != 'echo' AND NOT ${MATCHED_SQL}
  AND NOT (b.sync_state = 'held' AND EXISTS (SELECT 1 FROM accommodation_blocks o WHERE o.accommodation_id = b.accommodation_id
    AND o.sync_state = 'block' AND o.id != b.id AND o.start_date <= b.start_date AND o.end_date >= b.end_date))))`;

function serializeBlock(row) {
  return {
    id: row.id,
    accommodation_id: row.accommodation_id,
    accommodation_name: row.accommodation_name || null,
    start_date: row.start_date,
    end_date: addDays(row.end_date, -1), // devolver dia final inclusivo
    reason: row.reason || null,
    created_at: row.created_at,
    source: row.source, // 'manual', 'airbnb' ou 'booking'
    imported: row.source !== 'manual',
  };
}

// GET /api/accommodations/blocks?from=&to=&accommodation_id=
function listBlocks(req, res) {
  const organizationId = req.user.organization_id;
  const { from, to, accommodation_id } = req.query;
  let query = `
    SELECT b.*, a.name AS accommodation_name
    FROM accommodation_blocks b
    LEFT JOIN accommodations a ON a.id = b.accommodation_id
    WHERE b.organization_id = ? AND ${VISIBLE_BLOCK_SQL}
  `;
  const params = [organizationId];
  if (from) { query += ' AND b.end_date > ?'; params.push(from); }
  if (to) { query += ' AND b.start_date < ?'; params.push(addDays(to, 1)); }
  if (accommodation_id) { query += ' AND b.accommodation_id = ?'; params.push(accommodation_id); }
  query += ' ORDER BY b.start_date ASC';
  const rows = db.prepare(query).all(...params);
  res.json({ success: true, data: rows.map(serializeBlock) });
}

// POST /api/accommodations/:id/blocks  { start_date, end_date, reason }
function createBlock(req, res) {
  const organizationId = req.user.organization_id;
  const { id } = req.params;
  const acc = db.prepare('SELECT id FROM accommodations WHERE id = ? AND organization_id = ?').get(id, organizationId);
  if (!acc) return res.status(404).json({ error: 'Alojamento não encontrado' });

  const { start_date, end_date, reason } = req.body;
  if (!ISO_DATE.test(start_date || '') || !ISO_DATE.test(end_date || '')) {
    return res.status(400).json({ error: 'Datas inválidas (formato AAAA-MM-DD).' });
  }
  if (end_date < start_date) {
    return res.status(400).json({ error: 'A data de fim não pode ser anterior à de início.' });
  }
  const endExclusive = addDays(end_date, 1);

  const conflict = reservationOverlaps(organizationId, id, start_date, endExclusive);
  if (conflict) {
    return res.status(409).json({ error: `Já existe uma reserva nessas datas (${conflict.id}). Cancele-a ou ajuste as datas.` });
  }

  const blockId = uuidv4().slice(0, 8);
  db.prepare(`
    INSERT INTO accommodation_blocks (id, organization_id, accommodation_id, start_date, end_date, reason, created_by_user_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(blockId, organizationId, id, start_date, endExclusive, (reason || '').trim() || null, req.user.id || null);

  const row = db.prepare(`
    SELECT b.*, a.name AS accommodation_name FROM accommodation_blocks b
    LEFT JOIN accommodations a ON a.id = b.accommodation_id
    WHERE b.id = ? AND b.organization_id = ?
  `).get(blockId, organizationId);
  res.status(201).json({ success: true, data: serializeBlock(row) });
}

// PUT /api/accommodations/blocks/:blockId — editar datas/motivo de um bloqueio.
function updateBlock(req, res) {
  const organizationId = req.user.organization_id;
  const { blockId } = req.params;
  const existing = db.prepare('SELECT * FROM accommodation_blocks WHERE id = ? AND organization_id = ?').get(blockId, organizationId);
  if (!existing) return res.status(404).json({ error: 'Bloqueio não encontrado' });
  assertManual(existing);

  const { start_date, end_date, reason } = req.body;
  if (!ISO_DATE.test(start_date || '') || !ISO_DATE.test(end_date || '')) {
    return res.status(400).json({ error: 'Datas inválidas (formato AAAA-MM-DD).' });
  }
  if (end_date < start_date) {
    return res.status(400).json({ error: 'A data de fim não pode ser anterior à de início.' });
  }
  const endExclusive = addDays(end_date, 1);

  const conflict = reservationOverlaps(organizationId, existing.accommodation_id, start_date, endExclusive);
  if (conflict) {
    return res.status(409).json({ error: `Já existe uma reserva nessas datas (${conflict.id}). Cancele-a ou ajuste as datas.` });
  }

  db.prepare(`
    UPDATE accommodation_blocks SET start_date = ?, end_date = ?, reason = ?, updated_at = datetime('now')
    WHERE id = ? AND organization_id = ?
  `).run(start_date, endExclusive, (reason || '').trim() || null, blockId, organizationId);

  const row = db.prepare(`
    SELECT b.*, a.name AS accommodation_name FROM accommodation_blocks b
    LEFT JOIN accommodations a ON a.id = b.accommodation_id
    WHERE b.id = ? AND b.organization_id = ?
  `).get(blockId, organizationId);
  res.json({ success: true, data: serializeBlock(row) });
}

// DELETE /api/accommodations/blocks/:blockId
function deleteBlock(req, res) {
  const organizationId = req.user.organization_id;
  const { blockId } = req.params;
  const existing = db.prepare('SELECT id, source FROM accommodation_blocks WHERE id = ? AND organization_id = ?').get(blockId, organizationId);
  if (!existing) return res.status(404).json({ error: 'Bloqueio não encontrado' });
  assertManual(existing);
  db.prepare('DELETE FROM accommodation_blocks WHERE id = ? AND organization_id = ?').run(blockId, organizationId);
  res.json({ success: true });
}

module.exports = {
  emailReadiness, getAll, getById, create, update, remove, uploadCover, gallerySizes, removeCover, saveCoverCrops, uploadLogo, removeLogo, trimLogo, saveLogoCrops, uploadImages, deleteImage, patchImages, rotateGalleryImage, getSettings, saveSettings, getPricingPeriods, createPricingPeriod, updatePricingPeriod, deletePricingPeriod, bulkCreatePricingPeriods, listBlocks, createBlock, updateBlock, deleteBlock, parseImageDataUri, UPLOADS_DIR };
