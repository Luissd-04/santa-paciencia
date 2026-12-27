// Configuração do SIBA: uma por organização e, quando uma propriedade tem outro
// registo na UCFE, uma própria desse alojamento (vale também para as unidades
// dele). A chave de acesso só entra: é cifrada e nunca volta a sair pela API,
// pelos registos, pela auditoria nem pela cópia de segurança.
const { randomUUID } = require('crypto');
const { db } = require('../config/database');
const { httpError } = require('./httpError');
const { encodeTokens, decodeTokens } = require('../config/tokenStorage');
const { place, today } = require('./sibaRules');
const { addDays } = require('./dates');
const { normalizeDateValue } = require('./reservationRules');

// Até onde se olha para trás: estadias mais antigas já passaram muito do prazo.
const LOOKBACK_DAYS = 60;
const FILE_NUMBER_MAX = 99999;
const context = (organizationId, id) => `siba:${organizationId}:${id}`;
const fail = (message, field) => { throw httpError(message, 400, { code: 'SIBA_CONFIG', details: { field } }); };

// Dados da unidade: [campo da API, coluna, máximo de BAL.XSD, nome].
const UNIT_TEXT = [
  ['name', 'unit_name', 40, 'O nome'], ['abbreviation', 'unit_abbreviation', 15, 'A abreviatura'],
  ['address', 'unit_address', 40, 'A morada'], ['city', 'unit_city', 30, 'A localidade'],
  ['contact_name', 'contact_name', 40, 'O nome do contacto'],
];

function text(value, field) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string' || value.length > 300) fail('Valor inválido.', field);
  return value.trim();
}
function phone(value, field) {
  const digits = text(value, field).replace(/[\s().-]/g, '').replace(/^(?:\+|00)351/, '');
  if (digits && !/^\d{9}$/.test(digits)) fail('O número tem de ter 9 algarismos.', field);
  return digits || null;
}

// Só os campos enviados mudam. Devolve as colunas a gravar.
function clean(input, current) {
  const out = {};
  const has = (object, key) => Object.hasOwn(object, key);
  if (has(input, 'nipc')) {
    out.nipc = text(input.nipc, 'nipc').replace(/\s/g, '') || null;
    if (out.nipc && !/^\d{9}$/.test(out.nipc)) fail('O NIPC tem de ter 9 algarismos.', 'nipc');
  }
  if (has(input, 'establishment')) {
    const value = String(input.establishment ?? '').trim();
    if (value && !/^\d{1,2}$/.test(value)) fail('O número de estabelecimento vai de 00 a 99.', 'establishment');
    out.establishment = value ? Number(value) : null;
  }
  if (input.unit !== undefined) {
    const unit = input.unit;
    if (!unit || typeof unit !== 'object' || Array.isArray(unit)) fail('Dados da unidade inválidos.', 'unit');
    for (const [key, column, max, label] of UNIT_TEXT) {
      if (!has(unit, key)) continue;
      const value = text(unit[key], `unit.${key}`);
      if (place(value, 1000).length > max) fail(`${label} pode ter até ${max} caracteres.`, `unit.${key}`);
      out[column] = value || null;
    }
    if (has(unit, 'postal_code')) {
      const value = text(unit.postal_code, 'unit.postal_code');
      const match = /^(\d{4})[\s-]?(\d{3})$/.exec(value);
      if (value && !match) fail('O código postal tem o formato 0000-000.', 'unit.postal_code');
      out.unit_postal_code = match?.[1] || null; out.unit_postal_zone = match?.[2] || null;
    }
    if (has(unit, 'phone')) out.unit_phone = phone(unit.phone, 'unit.phone');
    if (has(unit, 'fax')) out.unit_fax = phone(unit.fax, 'unit.fax');
    if (has(unit, 'contact_email')) {
      const value = text(unit.contact_email, 'unit.contact_email');
      if (value && (value.length > 140 || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(value))) fail('Email inválido.', 'unit.contact_email');
      out.contact_email = value || null;
    }
  }
  if (has(input, 'environment')) {
    if (!['test', 'production'].includes(input.environment)) fail('Ambiente inválido.', 'environment');
    out.environment = input.environment;
  }
  if (has(input, 'auto_send')) {
    if (typeof input.auto_send !== 'boolean') fail('Valor inválido.', 'auto_send');
    if (input.auto_send) require('./sibaClient').assertSending();
    out.auto_send = input.auto_send ? 1 : 0;
  }
  if (has(input, 'start_date')) {
    const value = normalizeDateValue(input.start_date);
    const oldest = addDays(today(), -LOOKBACK_DAYS);
    // Uma data antiga já gravada continua válida.
    if (!value || (value < oldest && value !== current?.start_date)) fail(`A data de início não pode ser anterior a ${oldest}.`, 'start_date');
    out.start_date = value;
  }
  // O envio automático só existe no serviço real; mudar para testes desliga-o.
  const environment = out.environment || current?.environment || 'test';
  if (environment === 'test') {
    if (out.auto_send) fail('O envio automático só pode ser ligado no ambiente de produção.', 'auto_send');
    out.auto_send = 0;
  }
  return out;
}

const pad = value => (value === null || value === undefined ? null : String(value).padStart(2, '0'));
const REQUIRED = [['nipc', 'nipc'], ['establishment', 'establishment'], ['access_key', 'access_key'], ...UNIT_TEXT.map(([key, column]) => [`unit.${key}`, column]),
  ['unit.postal_code', 'unit_postal_code'], ['unit.phone', 'unit_phone'], ['unit.contact_email', 'contact_email']];
const missingOf = row => REQUIRED.filter(([, column]) => row[column] === null || row[column] === undefined || row[column] === '').map(([key]) => key);

const counter = row => (row.nipc === null || row.establishment === null ? 0
  : db.prepare('SELECT last_number FROM siba_counters WHERE organization_id = ? AND nipc = ? AND establishment = ? AND environment = ?')
    .get(row.organization_id, row.nipc, row.establishment, row.environment)?.last_number || 0);

function view(row) {
  const missing = missingOf(row);
  return {
    id: row.id, accommodation_id: row.accommodation_id, accommodation_name: row.accommodation_name || null,
    nipc: row.nipc, establishment: pad(row.establishment), has_access_key: Boolean(row.access_key),
    unit: { name: row.unit_name, abbreviation: row.unit_abbreviation, address: row.unit_address, city: row.unit_city,
      postal_code: row.unit_postal_code ? `${row.unit_postal_code}-${row.unit_postal_zone}` : null, phone: row.unit_phone, fax: row.unit_fax,
      contact_name: row.contact_name, contact_email: row.contact_email },
    environment: row.environment, auto_send: Boolean(row.auto_send), start_date: row.start_date,
    next_file_number: (counter(row) % FILE_NUMBER_MAX) + 1, ready: !missing.length, missing, updated_at: row.updated_at,
  };
}

const rows = organizationId => db.prepare(`SELECT c.*, a.name AS accommodation_name FROM siba_configs c
  LEFT JOIN accommodations a ON a.id = c.accommodation_id AND a.organization_id = c.organization_id
  WHERE c.organization_id = ? ORDER BY c.accommodation_id IS NOT NULL, a.name COLLATE NOCASE`).all(organizationId);
const list = organizationId => rows(organizationId).map(view);

// Qual a configuração de cada alojamento: a dele, a do principal ou a da organização.
function resolver(organizationId) {
  const configs = new Map(rows(organizationId).map(row => [row.accommodation_id || '', row]));
  if (!configs.size) return null;
  const parents = new Map(db.prepare('SELECT id, parent_id FROM accommodations WHERE organization_id = ?').all(organizationId).map(a => [a.id, a.parent_id]));
  return accommodationId => {
    const seen = new Set();
    for (let id = accommodationId; id && !seen.has(id); id = parents.get(id)) { seen.add(id); if (configs.has(id)) return configs.get(id); }
    return configs.get('') || null;
  };
}

function save(organizationId, input, userId) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) throw httpError('Configuração inválida.', 400);
  const accommodationId = input.accommodation_id || null;
  if (accommodationId && !db.prepare('SELECT 1 FROM accommodations WHERE id = ? AND organization_id = ?').get(String(accommodationId), organizationId)) {
    throw httpError('Alojamento não encontrado.', 404);
  }
  return db.transaction(() => {
    const current = rows(organizationId).find(row => (row.accommodation_id || null) === accommodationId) || null;
    const values = clean(input, current);
    const id = current?.id || randomUUID();
    // A chave pertence ao estabelecimento: ao mudar de NIPC ou de número, a antiga sai.
    const moved = current && ['nipc', 'establishment'].some(key => key in values && values[key] !== current[key]);
    let keyChanged = false;
    if (input.access_key !== undefined && input.access_key !== null && input.access_key !== '') {
      const key = String(input.access_key).replace(/\s/g, '');
      if (!/^\d{1,40}$/.test(key)) fail('A chave de ativação só tem algarismos.', 'access_key');
      values.access_key = encodeTokens({ key }, context(organizationId, id)); keyChanged = true;
    } else if ((moved || input.access_key === null) && current?.access_key) { values.access_key = null; keyChanged = true; }

    if (!current) {
      values.start_date ||= today();
      db.prepare('INSERT INTO siba_configs (id, organization_id, accommodation_id, start_date) VALUES (?, ?, ?, ?)').run(id, organizationId, accommodationId, values.start_date);
    }
    const columns = Object.keys(values);
    db.prepare(`UPDATE siba_configs SET ${columns.map(c => `${c} = ?, `).join('')}updated_at = ? WHERE id = ?`)
      .run(...columns.map(c => values[c]), new Date().toISOString(), id);
    const saved = rows(organizationId).find(row => row.id === id);
    if (saved.auto_send && missingOf(saved).length) fail('Preencha todos os dados antes de ligar o envio automático.', 'auto_send');

    // Quem já enviava por outro programa pode continuar a numeração.
    if (input.next_file_number !== undefined) {
      const next = Number(input.next_file_number);
      if (!Number.isInteger(next) || next < 1 || next > FILE_NUMBER_MAX) fail(`O número do ficheiro vai de 1 a ${FILE_NUMBER_MAX}.`, 'next_file_number');
      if (saved.nipc === null || saved.establishment === null) fail('Indique primeiro o NIPC e o estabelecimento.', 'next_file_number');
      setCounter(saved, next - 1);
    }
    require('./auditLog').recordAudit({ organizationId, userId, action: 'siba.config_updated', targetType: accommodationId ? 'accommodation' : 'organization',
      targetId: accommodationId || organizationId, meta: { fields: columns.filter(c => c !== 'access_key'), key_changed: keyChanged, environment: saved.environment, auto_send: Boolean(saved.auto_send) } });
    return view(saved);
  }).immediate();
}

function remove(organizationId, id, userId) {
  const row = db.prepare('SELECT * FROM siba_configs WHERE id = ? AND organization_id = ?').get(id, organizationId);
  if (!row) throw httpError('Configuração não encontrada.', 404);
  db.prepare('DELETE FROM siba_configs WHERE id = ?').run(id);
  require('./auditLog').recordAudit({ organizationId, userId, action: 'siba.config_removed', targetType: row.accommodation_id ? 'accommodation' : 'organization',
    targetId: row.accommodation_id || organizationId });
}

function setCounter(row, value) {
  db.prepare(`INSERT INTO siba_counters (organization_id, nipc, establishment, environment, last_number) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT DO UPDATE SET last_number = excluded.last_number`).run(row.organization_id, row.nipc, row.establishment, row.environment, value);
}
// Número do próximo ficheiro (5 algarismos; depois de 99999 recomeça). Chamar
// dentro da transação que reserva o boletim.
function nextFileNumber(row) {
  const next = (counter(row) % FILE_NUMBER_MAX) + 1;
  setCounter(row, next);
  return next;
}

function accessKey(row) {
  try { return decodeTokens(row.access_key, context(row.organization_id, row.id)).key; }
  catch { throw httpError('Não foi possível abrir a chave do SIBA. Volte a escrevê-la na configuração.', 409, { code: 'SIBA_KEY', details: { reason: 'key_unreadable' } }); }
}

// Dados da unidade tal como seguem no XML.
const unitOf = row => ({ nipc: row.nipc, establishment: row.establishment, name: place(row.unit_name, 40), abbreviation: place(row.unit_abbreviation, 15),
  address: place(row.unit_address, 40), city: place(row.unit_city, 30), postalCode: row.unit_postal_code, postalZone: row.unit_postal_zone,
  phone: row.unit_phone, fax: row.unit_fax || '', contactName: place(row.contact_name, 40), contactEmail: row.contact_email });

module.exports = { LOOKBACK_DAYS, list, rows, resolver, save, remove, missingOf, nextFileNumber, accessKey, unitOf };
