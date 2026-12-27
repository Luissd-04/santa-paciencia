// Boletins de alojamento de estrangeiros (SIBA/UCFE): configuração por
// estabelecimento, fila durável, tentativas de envio e numeração dos ficheiros.
// As linhas da fila não guardam nomes, documentos nem datas de nascimento: o
// boletim é construído na hora a partir da reserva (services/sibaQueue.js).
module.exports = db => {
  const id = '20261226_siba';
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(id)) return;
  db.transaction(() => {
    db.exec(`
      -- accommodation_id NULL: configuração da organização; preenchido: só desse
      -- alojamento (e das unidades dele). access_key é cifrada (tokenStorage).
      CREATE TABLE IF NOT EXISTS siba_configs (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        accommodation_id TEXT REFERENCES accommodations(id) ON DELETE CASCADE,
        nipc TEXT, establishment INTEGER CHECK (establishment BETWEEN 0 AND 99),
        access_key TEXT,
        unit_name TEXT, unit_abbreviation TEXT, unit_address TEXT, unit_city TEXT,
        unit_postal_code TEXT, unit_postal_zone TEXT, unit_phone TEXT, unit_fax TEXT,
        contact_name TEXT, contact_email TEXT,
        environment TEXT NOT NULL DEFAULT 'test' CHECK (environment IN ('test','production')),
        auto_send INTEGER NOT NULL DEFAULT 0 CHECK (auto_send IN (0,1)),
        start_date TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_siba_configs_scope ON siba_configs(organization_id, COALESCE(accommodation_id, ''));
      CREATE TABLE IF NOT EXISTS siba_counters (
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        nipc TEXT NOT NULL, establishment INTEGER NOT NULL, environment TEXT NOT NULL,
        last_number INTEGER NOT NULL DEFAULT 0,
        PRIMARY KEY (organization_id, nipc, establishment, environment)
      );
      -- Um boletim por pessoa (slot), reserva e tipo. Os resumos (hash) servem
      -- para reconhecer a pessoa e ver se os dados mudaram depois do envio.
      CREATE TABLE IF NOT EXISTS siba_bulletins (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        reservation_id TEXT NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
        slot INTEGER NOT NULL,
        person_index INTEGER NOT NULL,
        kind TEXT NOT NULL CHECK (kind IN ('entry','exit')),
        state TEXT NOT NULL CHECK (state IN ('missing_data','pending','sending','uncertain','sent','rejected','failed')),
        event_date TEXT NOT NULL,
        deadline TEXT NOT NULL,
        identity_hash TEXT, data_hash TEXT,
        environment TEXT CHECK (environment IN ('test','production')),
        channel TEXT CHECK (channel IN ('webservice','manual')),
        sent_at TEXT,
        sent_by_user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        review_reason TEXT CHECK (review_reason IN ('data_changed','cancelled','person_removed','not_foreign')),
        review_ack TEXT,
        attempts INTEGER NOT NULL DEFAULT 0,
        last_attempt_at TEXT, next_attempt_at TEXT,
        last_submission_id TEXT,
        last_code TEXT, last_error TEXT,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (reservation_id, slot, kind)
      );
      CREATE INDEX IF NOT EXISTS idx_siba_bulletins_org ON siba_bulletins(organization_id, state, deadline);
      -- Cada tentativa de envio (ou marcação manual): o comprovativo guardado.
      CREATE TABLE IF NOT EXISTS siba_submissions (
        id TEXT PRIMARY KEY,
        organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
        bulletin_id TEXT NOT NULL REFERENCES siba_bulletins(id) ON DELETE CASCADE,
        environment TEXT, nipc TEXT, establishment INTEGER, file_number INTEGER,
        state TEXT NOT NULL CHECK (state IN ('sending','uncertain','sent','rejected','failed','manual','reopened')),
        return_code TEXT, description TEXT, http_status INTEGER,
        trigger TEXT NOT NULL CHECK (trigger IN ('manual','automatic')),
        user_id TEXT REFERENCES users(id) ON DELETE SET NULL,
        started_at TEXT NOT NULL, finished_at TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_siba_submissions_bulletin ON siba_submissions(bulletin_id, started_at);
      CREATE INDEX IF NOT EXISTS idx_siba_submissions_org ON siba_submissions(organization_id, started_at);`);
    db.prepare('INSERT INTO schema_migrations(id) VALUES (?)').run(id);
  })();
};
