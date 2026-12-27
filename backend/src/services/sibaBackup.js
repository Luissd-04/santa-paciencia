// SIBA na cópia de segurança da organização. A chave de acesso não vai na
// cópia. No restauro, o que esta instalação já sabe (boletins e numeração)
// ganha à cópia: voltar atrás faria comunicar duas vezes a mesma pessoa. O
// envio automático fica sempre desligado até o proprietário o voltar a ligar.
const { randomUUID } = require('crypto');
const { db } = require('../config/database');

const TABLES = { configs: 'siba_configs', counters: 'siba_counters', bulletins: 'siba_bulletins', submissions: 'siba_submissions' };
const ORDER = { configs: 'created_at', counters: 'nipc', bulletins: 'created_at', submissions: 'started_at' };
const columnsOf = table => db.pragma(`table_info(${table})`).map(column => column.name);

function exportSection(organizationId, { withKeys = false } = {}) {
  return Object.fromEntries(Object.entries(TABLES).map(([name, table]) => [name,
    db.prepare(`SELECT * FROM ${table} WHERE organization_id = ? ORDER BY ${ORDER[name]}, rowid`).all(organizationId)
      .map(({ access_key: key, ...row }) => (withKeys && name === 'configs' ? { ...row, access_key: key } : row))]));
}

const invalid = () => { throw new Error('Dados do SIBA inválidos na cópia de segurança.'); };

// Valida e prepara: ids novos se já forem de outra organização, referências
// remapeadas como nas outras tabelas, autores só se forem membros ativos.
function prepareSection(input, organizationId, { maps, ids }) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !Object.hasOwn(TABLES, key))) invalid();
  const renamed = { configs: new Map(), bulletins: new Map(), submissions: new Map() };
  const member = db.prepare('SELECT 1 FROM memberships WHERE organization_id = ? AND user_id = ? AND active = 1');
  const out = {};
  for (const [name, table] of Object.entries(TABLES)) {
    const rows = input[name] ?? [];
    if (!Array.isArray(rows) || rows.length > 100000) invalid();
    const allowed = new Set(columnsOf(table).filter(column => column !== 'access_key'));
    const seen = new Set();
    out[name] = rows.map(source => {
      if (!source || typeof source !== 'object' || Array.isArray(source)) invalid();
      if (Object.entries(source).some(([key, value]) => !allowed.has(key) || (value !== null && !['string', 'number'].includes(typeof value)))) invalid();
      const row = { ...source, organization_id: organizationId };
      if (name !== 'counters') {
        if (typeof row.id !== 'string' || !row.id || seen.has(row.id)) invalid();
        seen.add(row.id);
        const other = db.prepare(`SELECT organization_id FROM ${table} WHERE id = ?`).get(row.id);
        if (other && other.organization_id !== organizationId) row.id = randomUUID();
        renamed[name].set(source.id, row.id);
      }
      for (const [key, target] of [['accommodation_id', 'accommodations'], ['reservation_id', 'reservations']]) {
        if (!row[key]) continue;
        row[key] = maps[target].get(row[key]) || row[key];
        if (!ids[target].has(row[key])) invalid();
      }
      for (const key of ['user_id', 'sent_by_user_id']) if (row[key] && !member.get(organizationId, row[key])) row[key] = null;
      if (name === 'configs') row.auto_send = 0;
      // Um envio que estava a meio quando a cópia foi feita: não se sabe o resultado.
      if (row.state === 'sending') row.state = 'uncertain';
      return row;
    });
  }
  for (const row of out.submissions) { row.bulletin_id = renamed.bulletins.get(row.bulletin_id); if (!row.bulletin_id) invalid(); }
  for (const row of out.bulletins) if (row.last_submission_id) row.last_submission_id = renamed.submissions.get(row.last_submission_id) || null;
  return out;
}

function insert(table, row) {
  const columns = Object.keys(row);
  db.prepare(`INSERT INTO ${table} (${columns.join(',')}) VALUES (${columns.map(() => '?').join(',')})`).run(...columns.map(c => row[c] ?? null));
}

// Dentro da transação do restauro, depois das reservas. `current`: o que havia
// antes (exportSection com a chave); `imported`: a secção preparada, ou null.
function restore(imported, current, organizationId) {
  for (const name of ['submissions', 'bulletins', 'configs']) db.prepare(`DELETE FROM ${TABLES[name]} WHERE organization_id = ?`).run(organizationId);
  const exists = (table, id) => !id || Boolean(db.prepare(`SELECT 1 FROM ${table} WHERE id = ? AND organization_id = ?`).get(id, organizationId));

  const scopes = new Set();
  for (const row of [...current.configs, ...(imported?.configs || [])]) {
    const scope = row.accommodation_id || '';
    if (scopes.has(scope) || !exists('accommodations', row.accommodation_id)) continue;
    scopes.add(scope);
    insert('siba_configs', { ...row, auto_send: 0 });
  }
  for (const row of imported?.counters || []) {
    db.prepare(`INSERT INTO siba_counters (organization_id, nipc, establishment, environment, last_number) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT DO UPDATE SET last_number = MAX(last_number, excluded.last_number)`).run(organizationId, row.nipc, row.establishment, row.environment, row.last_number);
  }
  const kept = new Set(current.bulletins.map(row => row.reservation_id));
  const inserted = new Set();
  for (const row of [...current.bulletins, ...(imported?.bulletins || []).filter(b => !kept.has(b.reservation_id))]) {
    if (!exists('reservations', row.reservation_id)) continue;
    insert('siba_bulletins', row); inserted.add(row.id);
  }
  const done = new Set();
  for (const row of [...current.submissions, ...(imported?.submissions || [])]) {
    if (!inserted.has(row.bulletin_id) || done.has(row.id)) continue;
    done.add(row.id); insert('siba_submissions', row);
  }
}

module.exports = { exportSection, prepareSection, restore };
