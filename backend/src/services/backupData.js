const path = require('path');
const { randomUUID } = require('crypto');
const { db } = require('../config/database');
const { accommodationUrls, uploadPath } = require('./mediaStorage');
const { STORED_NAME } = require('./supportAttachments');

// Ordem das dependências; deletes usam a ordem inversa, numa única transação.
const TABLES = ['organization_settings', 'organization_email_templates', 'accommodations',
  'pricing_periods', 'accommodation_blocks', 'suppliers', 'vouchers', 'guests', 'expenses',
  'reservations', 'stripe_payment_attempts', 'voucher_redemptions', 'reservation_payments', 'reservation_history', 'operational_events',
  'invoice_messages', 'conversation_archives', 'organization_email_log', 'organization_email_queue', 'manual_payment_intents', 'email_deliveries'];
// Pedidos de suporte da organização (versão 10): só têm organization_id os
// pedidos; mensagens e anexos seguem-nos por ticket_id. Os ficheiros dos anexos
// vão no ZIP em uploads/support/<nome guardado>.
const SUPPORT_TABLES = ['support_tickets', 'support_messages', 'support_attachments'];
const SUPPORT_COLUMNS = {
  support_tickets: ['type', 'subject', 'status', 'context_json', 'author_user_id', 'created_at', 'updated_at', 'last_message_at', 'customer_confirmed_at', 'platform_read_at', 'status_notified_at'],
  support_messages: ['side', 'author_user_id', 'body', 'created_at'],
  support_attachments: ['original_name', 'mime', 'size', 'created_at'],
};
// Numeração e chaves próprias da instância: nunca vêm do backup.
const SUPPORT_IGNORED = ['id', 'number', 'org_number', 'organization_id', 'ticket_id', 'message_id', 'stored_name'];
const REFERENCES = { parent_id: 'accommodations', accommodation_id: 'accommodations',
  guest_id: 'guests', reservation_id: 'reservations', used_in_reservation_id: 'reservations',
  supplier_id: 'suppliers', voucher_id: 'vouchers' };

// `organization`: dados da empresa e marca (logótipos incluídos no ZIP).
function uploadUrls(tables, organization) {
  const urls = accommodationUrls(tables.accommodations || []);
  for (const key of ['logo_url', 'logo_original_url']) if (uploadPath(organization?.[key])) urls.add(organization[key]);
  for (const row of tables.expenses || []) if (uploadPath(row.receipt_image)) urls.add(row.receipt_image);
  return urls;
}

function supportRows(organizationId) {
  const tickets = db.prepare('SELECT * FROM support_tickets WHERE organization_id = ? ORDER BY number').all(organizationId);
  const where = 'WHERE ticket_id IN (SELECT id FROM support_tickets WHERE organization_id = ?)';
  return {
    support_tickets: tickets,
    support_messages: db.prepare(`SELECT * FROM support_messages ${where} ORDER BY created_at, rowid`).all(organizationId),
    support_attachments: db.prepare(`SELECT * FROM support_attachments ${where} ORDER BY created_at, rowid`).all(organizationId),
  };
}

// Ficheiros dos anexos (nomes guardados) referenciados pelas linhas exportadas.
function supportFileNames(tables) {
  return (tables.support_attachments || []).map(row => row.stored_name).filter(name => typeof name === 'string');
}

function exportData(organizationId) {
  return db.transaction(() => ({ version: 11, scope: 'client-data', exported_at: new Date().toISOString(),
    // Dados da empresa e marca (Área do proprietário): secção própria, fora de
    // `tables` porque são colunas da organização e não linhas dela.
    organization: require('./ownerArea').exportBackupSection(organizationId),
    // SIBA (versão 11): configuração sem a chave, fila e comprovativos.
    siba: require('./sibaBackup').exportSection(organizationId),
    tables: { ...Object.fromEntries(TABLES.map(table => [table,
      db.prepare(`SELECT * FROM ${table} WHERE organization_id = ?`).all(organizationId)])), ...supportRows(organizationId) } }))();
}

// Valida e prepara os pedidos de suporte do backup: ids novos, ligações
// remapeadas, autores só se forem membros ativos, numeração atribuída no
// restauro. Devolve null se o backup não os traz (versões anteriores): nesse
// caso o restauro não mexe nos pedidos existentes.
function prepareSupport(payload, organizationId) {
  const present = SUPPORT_TABLES.filter(table => Object.hasOwn(payload.tables, table));
  if (!present.length && payload.version < 10) return null;
  if (present.length !== SUPPORT_TABLES.length) throw new Error('O backup não contém os pedidos de suporte; restauro recusado.');
  for (const table of SUPPORT_TABLES) {
    const rows = payload.tables[table];
    if (!Array.isArray(rows) || rows.length > 100000) throw new Error(`Dados inválidos: ${table}.`);
  }
  const memberCache = new Map();
  const author = id => {
    if (typeof id !== 'string' || !id) return null;
    if (!memberCache.has(id)) memberCache.set(id, !!db.prepare('SELECT 1 FROM memberships WHERE organization_id = ? AND user_id = ? AND active = 1').get(organizationId, id));
    return memberCache.get(id) ? id : null;
  };
  const build = (table, input) => {
    if (!input || typeof input !== 'object' || Array.isArray(input)) throw new Error(`Dados inválidos: ${table}.`);
    const allowed = new Set([...SUPPORT_COLUMNS[table], ...SUPPORT_IGNORED]);
    if (Object.keys(input).some(key => !allowed.has(key))) throw new Error(`Colunas inválidas: ${table}.`);
    const row = {};
    for (const key of SUPPORT_COLUMNS[table]) if (Object.hasOwn(input, key)) row[key] = input[key];
    if ('author_user_id' in row) row.author_user_id = author(row.author_user_id);
    if (typeof input.id !== 'string' || !input.id) throw new Error(`Identificador inválido ou repetido: ${table}.`);
    return row;
  };
  const tickets = new Map(); const messages = new Map(); const seen = { support_tickets: new Set(), support_messages: new Set(), support_attachments: new Set() };
  const claim = (table, id) => { if (seen[table].has(id)) throw new Error(`Identificador inválido ou repetido: ${table}.`); seen[table].add(id); };
  const ordered = [...payload.tables.support_tickets].sort((a, b) => (Number(a?.number) || 0) - (Number(b?.number) || 0));
  const outTickets = ordered.map(input => {
    const row = build('support_tickets', input); claim('support_tickets', input.id);
    row.id = randomUUID(); row.organization_id = organizationId; tickets.set(input.id, row.id);
    return row;
  });
  const outMessages = payload.tables.support_messages.map(input => {
    const row = build('support_messages', input); claim('support_messages', input.id);
    if (!tickets.has(input.ticket_id)) throw new Error('Referência inválida: ticket_id.');
    row.id = randomUUID(); row.ticket_id = tickets.get(input.ticket_id); messages.set(input.id, { id: row.id, ticket: row.ticket_id });
    return row;
  });
  const files = []; const names = new Set();
  const outAttachments = payload.tables.support_attachments.map(input => {
    const row = build('support_attachments', input); claim('support_attachments', input.id);
    const message = messages.get(input.message_id);
    if (!message || tickets.get(input.ticket_id) !== message.ticket) throw new Error('Referência inválida: anexo de suporte.');
    if (typeof input.stored_name !== 'string' || !STORED_NAME.test(input.stored_name) || names.has(input.stored_name)) throw new Error('Backup inválido: nome de anexo de suporte inválido.');
    names.add(input.stored_name);
    row.id = randomUUID(); row.message_id = message.id; row.ticket_id = message.ticket;
    row.stored_name = `${randomUUID()}${path.extname(input.stored_name)}`;
    files.push({ from: input.stored_name, to: row.stored_name, row });
    return row;
  });
  return { tickets: outTickets, messages: outMessages, attachments: outAttachments, files };
}

function prepareImport(payload, organizationId) {
  if (![3, 4, 5, 6, 7, 8, 9, 10, 11].includes(payload.version) || !payload.tables || Array.isArray(payload.tables)) throw new Error('Versão ou estrutura de backup inválida.');
  if (Object.keys(payload.tables).some(table => !TABLES.includes(table) && !SUPPORT_TABLES.includes(table))) throw new Error('Backup contém tabelas não permitidas.');
  if (payload.version < 6 && !Object.hasOwn(payload.tables, 'stripe_payment_attempts')) {
    if (db.prepare('SELECT 1 FROM stripe_payment_attempts WHERE organization_id=?').get(organizationId)) {
      throw new Error('O backup não contém o histórico Stripe; restauro recusado.');
    }
    payload = { ...payload, tables: { ...payload.tables, stripe_payment_attempts: [] } };
  }
  if (payload.version < 7 && Object.hasOwn(payload.tables, 'stripe_payment_attempts')) {
    payload = { ...payload, tables: { ...payload.tables,
      stripe_payment_attempts: payload.tables.stripe_payment_attempts.map(row => ({ ...row, livemode: 0 })) } };
  }
  // Backups anteriores só tinham uma referência por voucher. Reconstruir esse
  // registo sem perder utilizações cujo original já tenha sido eliminado.
  if (payload.version < 5 && !Object.hasOwn(payload.tables, 'voucher_redemptions')) {
    const reservations = new Set((payload.tables.reservations || []).map(row => row.id));
    const vouchers = (payload.tables.vouchers || []).map(row => ({ ...row,
      used_in_reservation_id: reservations.has(row.used_in_reservation_id) ? row.used_in_reservation_id : null,
    }));
    const redemptions = (payload.tables.vouchers || []).filter(row => row.status === 'used' || row.used_at || row.used_in_reservation_id)
      .map(row => ({ id: randomUUID(), organization_id: organizationId, voucher_id: row.id,
        reservation_id: reservations.has(row.used_in_reservation_id) ? row.used_in_reservation_id : null,
        reservation_reference: row.used_in_reservation_id || null,
        used_at: row.used_at || row.updated_at || row.created_at || new Date().toISOString(), discount_amount: null }));
    payload = { ...payload, tables: { ...payload.tables, vouchers, voucher_redemptions: redemptions } };
  }
  for (const table of ['manual_payment_intents', 'email_deliveries']) {
    if (payload.version < 9 && !Object.hasOwn(payload.tables, table)) {
      if (db.prepare(`SELECT 1 FROM ${table} WHERE organization_id=?`).get(organizationId)) throw new Error(`O backup não contém ${table}; restauro recusado.`);
      payload = { ...payload, tables: { ...payload.tables, [table]: [] } };
    }
  }
  const tables = {};
  const maps = Object.fromEntries(TABLES.map(table => [table, new Map()]));
  for (const table of TABLES) {
    if (!Object.hasOwn(payload.tables, table)) {
      if (payload.version >= 4 || db.prepare(`SELECT 1 FROM ${table} WHERE organization_id = ? LIMIT 1`).get(organizationId)) {
        throw new Error(`O backup não contém ${table}; restauro recusado para evitar perda de dados.`);
      }
    }
    const rows = payload.tables[table] ?? [];
    if (!Array.isArray(rows) || rows.length > 100000) throw new Error(`Dados inválidos: ${table}.`);
    const columns = new Set(db.pragma(`table_info(${table})`).map(column => column.name));
    const seen = new Set();
    tables[table] = rows.map(input => {
      if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !columns.has(key))) throw new Error(`Colunas inválidas: ${table}.`);
      const row = { ...input, organization_id: organizationId };
      if (table === 'accommodation_blocks' && ![undefined, 'manual', 'airbnb', 'booking'].includes(row.source)) throw new Error('Origem de bloqueio inválida.');
      if (table === 'reservations' && input.payment_policy_json && input.organization_id !== organizationId) {
        throw new Error('Políticas e autorizações de pagamento não podem ser transferidas entre organizações.');
      }
      if (table === 'stripe_payment_attempts') {
        row.kind = row.kind || 'checkout';
        if (input.organization_id !== organizationId) throw new Error('Pagamentos Stripe não podem ser transferidos entre organizações.');
        if (['creating', 'open', 'processing'].includes(row.state)) throw new Error('O backup contém pagamentos Stripe em curso. Reconcilie-os antes do restauro.');
      }
      if (columns.has('id')) {
        if (typeof row.id !== 'string' || !row.id || seen.has(row.id)) throw new Error(`Identificador inválido ou repetido: ${table}.`);
        seen.add(row.id);
        const other = db.prepare(`SELECT organization_id FROM ${table} WHERE id = ?`).get(row.id);
        if (other && other.organization_id !== organizationId) {
          const id = randomUUID(); maps[table].set(row.id, id); row.id = id;
        }
      }
      return row;
    });
  }
  const ids = Object.fromEntries(TABLES.map(table => [table, new Set(tables[table].map(row => row.id))]));
  function remapReference(key, value) {
    const target = REFERENCES[key];
    if (!target || !value) return value;
    const mapped = maps[target].get(value) || value;
    if (!ids[target].has(mapped)) throw new Error(`Referência inválida: ${key}.`);
    return mapped;
  }
  for (const table of TABLES) for (const row of tables[table]) {
    if (table === 'stripe_payment_attempts' && (maps[table].size || maps.reservations.has(row.reservation_id))) {
      throw new Error('Os identificadores associados à Stripe não podem ser remapeados.');
    }
    for (const key of Object.keys(row)) {
      if (REFERENCES[key]) row[key] = remapReference(key, row[key]);
      if ((key.endsWith('_user_id') || key === 'user_id') && row[key]) {
        const member = db.prepare('SELECT 1 FROM memberships WHERE organization_id = ? AND user_id = ? AND active = 1').get(organizationId, row[key]);
        if (!member) row[key] = null;
      }
    }
    if (table === 'voucher_redemptions' && row.reservation_reference) {
      row.reservation_reference = maps.reservations.get(row.reservation_reference) || row.reservation_reference;
    }
    if (table === 'reservations') {
      const units = JSON.parse(row.accommodations_data || '[]');
      if (!Array.isArray(units)) throw new Error('Unidades da reserva inválidas.');
      row.accommodations_data = JSON.stringify(units.map(unit => ({ ...unit, accommodation_id: remapReference('accommodation_id', unit.accommodation_id) })));
      row.google_event_id = null; row.google_calendar_user_id = null;
      // Tokens de outra organização nunca são reutilizados.
      if ([...maps.reservations.values()].includes(row.id)) {
        row.public_token = require('crypto').randomBytes(32).toString('hex');
        row.precheckin_token = require('crypto').randomBytes(32).toString('hex');
      }
    }
    if (table === 'operational_events') {
      row.google_task_id = null;
      if (row.auto_key && row.reservation_id) {
        const parts = row.auto_key.split(':'); parts[0] = row.reservation_id; parts[3] = row.accommodation_id || 'geral'; row.auto_key = parts.join(':');
      }
    }
    if (table === 'conversation_archives' && row.key_type === 'reservation') row.thread_key = maps.reservations.get(row.thread_key) || row.thread_key;
  }
  // Backups anteriores à secção não a trazem: a empresa e a marca ficam como estão.
  tables.organization = Object.hasOwn(payload, 'organization') ? require('./ownerArea').validateBackupSection(payload.organization) : null;
  tables.siba = Object.hasOwn(payload, 'siba') ? require('./sibaBackup').prepareSection(payload.siba, organizationId, { maps, ids }) : null;
  const support = prepareSupport(payload, organizationId);
  if (support) {
    tables.support_tickets = support.tickets; tables.support_messages = support.messages;
    tables.support_attachments = support.attachments; tables.support_files = support.files;
  }
  return tables;
}

// Substitui os pedidos de suporte da organização. A numeração é atribuída como
// na criação (MAX+1, global à instância; e por organização se existir
// org_number), pela ordem original, dentro da mesma transação.
function restoreSupport(tables, organizationId) {
  const owned = '(SELECT id FROM support_tickets WHERE organization_id = ?)';
  for (const table of ['support_reads', 'support_attachments', 'support_messages']) db.prepare(`DELETE FROM ${table} WHERE ticket_id IN ${owned}`).run(organizationId);
  db.prepare('DELETE FROM support_tickets WHERE organization_id = ?').run(organizationId);
  const perOrganization = db.pragma('table_info(support_tickets)').some(column => column.name === 'org_number');
  let number = db.prepare('SELECT COALESCE(MAX(number), 0) AS n FROM support_tickets').get().n;
  let orgNumber = perOrganization ? db.prepare('SELECT COALESCE(MAX(org_number), 0) AS n FROM support_tickets WHERE organization_id = ?').get(organizationId).n : 0;
  const insert = (table, row) => {
    const cols = Object.keys(row);
    db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(col => row[col] ?? null));
  };
  for (const row of tables.support_tickets) insert('support_tickets', { ...row, number: ++number, ...(perOrganization ? { org_number: ++orgNumber } : {}) });
  for (const row of tables.support_messages) insert('support_messages', row);
  for (const row of tables.support_attachments) insert('support_attachments', row);
}

function restoreData(tables, organizationId) {
  db.transaction(() => {
    // Never rewind the financial ledger independently of Stripe. Missing event
    // IDs are safe after a fresh restore because captured/refunded amounts and
    // deterministic ledger IDs also make reconciliation idempotent.
    const existing = db.prepare('SELECT * FROM stripe_payment_attempts WHERE organization_id=?').all(organizationId);
    for (const attempt of existing) {
      if (['creating', 'open', 'processing'].includes(attempt.state)) throw new Error('Existem pagamentos Stripe em curso. Aguarde a reconciliação antes do restauro.');
      const restored = tables.stripe_payment_attempts.find(row => row.id === attempt.id);
      if (!restored || ['reservation_id', 'organization_id', 'amount_cents', 'currency', 'livemode', 'snapshot', 'request_json',
        'checkout_session_id', 'payment_intent_id', 'captured_cents', 'refunded_cents', 'state', 'kind'].some(key => restored[key] !== attempt[key])) {
        throw new Error('O backup alteraria o histórico Stripe. Use um backup atualizado.');
      }
      const payments = db.prepare("SELECT * FROM reservation_payments WHERE reservation_id=? AND id LIKE 'stripe-%' ORDER BY id").all(attempt.reservation_id);
      for (const payment of payments) {
        const restored = tables.reservation_payments.find(row => row.id === payment.id);
        if (!restored || restored.reservation_id !== payment.reservation_id || restored.amount !== payment.amount) {
          throw new Error('O backup alteraria movimentos Stripe já registados.');
        }
      }
    }
    for (const r of db.prepare('SELECT * FROM reservations WHERE organization_id=? AND payment_policy_json IS NOT NULL').all(organizationId)) {
      const restored = tables.reservations.find(item => item.id === r.id);
      const fields = ['payment_policy_json','policy_accepted_at','policy_auto_consent','stripe_customer_id','stripe_payment_method_id',
        'stripe_saved_livemode','balance_attempted_at','balance_deadline','balance_notice_sent_at','policy_cancellation_json','policy_cancel_notice_at'];
      if (!restored || fields.some(key => (restored[key] ?? null) !== r[key])) throw new Error('O backup alteraria políticas, cobranças ou reembolsos agendados. Use um backup atualizado.');
    }
    db.pragma('defer_foreign_keys = ON');
    // Calendários iCal: o endereço que as plataformas leem (credencial) e o
    // estado da importação não vão no backup, mas têm de sobreviver ao restauro.
    // Sem eles as plataformas deixavam de receber as datas ocupadas.
    const calendars = ['ical_exports', 'ical_feeds'].map(table => [table, db.prepare(`SELECT * FROM ${table} WHERE organization_id = ?`).all(organizationId)]);
    // Os boletins desaparecem com as reservas: guardam-se antes e voltam no fim.
    const siba = require('./sibaBackup');
    const communicated = siba.exportSection(organizationId, { withKeys: true });
    for (const table of [...TABLES].reverse()) db.prepare(`DELETE FROM ${table} WHERE organization_id = ?`).run(organizationId);
    for (const table of TABLES) for (const row of tables[table]) {
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...cols.map(col => row[col] ?? null));
    }
    const restoredUnits = new Set(tables.accommodations.map(row => row.id));
    for (const [table, rows] of calendars) for (const row of rows) {
      if (!restoredUnits.has(row.accommodation_id)) continue;
      const cols = Object.keys(row);
      db.prepare(`INSERT INTO ${table} (${cols.join(',')}) VALUES (${cols.map(() => '?').join(',')})`).run(...Object.values(row));
    }
    siba.restore(tables.siba || null, communicated, organizationId);
    if (tables.support_tickets) restoreSupport(tables, organizationId);
    // Só os campos da empresa e marca; nome, slug, estado e pacote ficam.
    if (tables.organization) {
      const { BACKUP_FIELDS } = require('./ownerArea');
      db.prepare(`UPDATE organizations SET ${BACKUP_FIELDS.map(f => `${f} = ?`).join(', ')}, updated_at = datetime('now') WHERE id = ?`)
        .run(...BACKUP_FIELDS.map(f => tables.organization[f] ?? (f === 'tax_country' ? 'PT' : null)), organizationId);
    }
  })();
}

module.exports = { TABLES, SUPPORT_TABLES, exportData, prepareImport, restoreData, uploadUrls, supportFileNames };
