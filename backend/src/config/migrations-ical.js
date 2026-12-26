// Calendários iCal do Airbnb e do Booking.com. Os eventos importados são linhas
// de accommodation_blocks com `source` da plataforma, para todas as verificações
// de disponibilidade os verem; os bloqueios da equipa ficam com 'manual'.
//  - sync_state: 'block' (ocupa), 'held' (ocupa, mas repete o que a outra
//    plataforma já trouxe: não volta a ser exportado) ou 'echo' (a plataforma
//    devolveu datas que esta aplicação lhe deu: não ocupa nem aparece);
//  - echo_until: até quando um eco continua a sê-lo depois de a origem sair;
//  - conflict_ack: reservas (JSON) cujo aviso de reserva dupla foi ignorado.
const has = (db, table, column) => db.pragma(`table_info(${table})`).some(c => c.name === column);

module.exports = db => {
  const id = '20261226_ical_sync';
  if (db.prepare('SELECT 1 FROM schema_migrations WHERE id = ?').get(id)) return;
  db.transaction(() => {
    for (const [column, type] of [['source', "TEXT NOT NULL DEFAULT 'manual'"], ['external_uid', 'TEXT'], ['external_kind', 'TEXT'],
      ['sync_state', "TEXT NOT NULL DEFAULT 'block'"], ['echo_until', 'TEXT'], ['conflict_ack', 'TEXT']]) {
      if (!has(db, 'accommodation_blocks', column)) db.exec(`ALTER TABLE accommodation_blocks ADD COLUMN ${column} ${type}`);
    }
    // Estado da importação por alojamento e plataforma. O endereço só existe em
    // accommodations; aqui fica a impressão digital, para saber se mudou.
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_ab_external ON accommodation_blocks(accommodation_id, source, external_uid) WHERE source != 'manual';
    CREATE INDEX IF NOT EXISTS idx_ab_imported ON accommodation_blocks(organization_id, end_date) WHERE source != 'manual';
    CREATE TABLE IF NOT EXISTS ical_feeds (
      accommodation_id TEXT NOT NULL REFERENCES accommodations(id) ON DELETE CASCADE,
      platform TEXT NOT NULL CHECK (platform IN ('airbnb','booking')),
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      url_fingerprint TEXT, last_attempt_at TEXT, last_ok_at TEXT, last_error_at TEXT, last_error TEXT, failing_since TEXT,
      last_warning TEXT, events_count INTEGER,
      PRIMARY KEY(accommodation_id, platform)
    );
    CREATE INDEX IF NOT EXISTS idx_ical_feeds_org ON ical_feeds(organization_id);
    CREATE TABLE IF NOT EXISTS ical_exports (
      accommodation_id TEXT PRIMARY KEY REFERENCES accommodations(id) ON DELETE CASCADE,
      organization_id TEXT NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
      token TEXT NOT NULL UNIQUE,
      created_at TEXT NOT NULL,
      airbnb_read_at TEXT, booking_read_at TEXT, any_read_at TEXT,
      airbnb_served TEXT, booking_served TEXT, any_served TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_ical_exports_org ON ical_exports(organization_id)`);
    db.prepare('INSERT INTO schema_migrations(id) VALUES (?)').run(id);
  }).immediate();
};
