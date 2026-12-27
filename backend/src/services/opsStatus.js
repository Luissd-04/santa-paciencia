// Estado operacional para o proprietário: filas, falhas pendentes e o estado
// das tarefas automáticas. Só contagens e datas — sem dados pessoais nem segredos.
const fs = require('fs');
const path = require('path');
const { db } = require('../config/database');

function one(sql, ...params) {
  try { return db.prepare(sql).get(...params); } catch { return null; }
}

function failingFeeds(organizationId) {
  try { return require('./icalSync').failingFeeds(organizationId); } catch { return null; }
}

function opsStatus(organizationId, { includeUploads = false } = {}) {
  const dbPath = process.env.DB_PATH && process.env.DB_PATH !== ':memory:' ? path.resolve(process.env.DB_PATH) : null;
  const size = file => { try { return fs.statSync(file).size; } catch { return 0; } };
  let disk = null;
  if (dbPath && typeof fs.statfsSync === 'function') {
    try { const s = fs.statfsSync(path.dirname(dbPath)); disk = { free_bytes: s.bavail * s.bsize, total_bytes: s.blocks * s.bsize }; } catch { /* sem informação */ }
  }
  const status = {
    generated_at: new Date().toISOString(),
    process: { uptime_seconds: Math.round(process.uptime()), node: process.version, app_build: require('./appBuild').value },
    storage: { database_bytes: dbPath ? size(dbPath) + size(`${dbPath}-wal`) : null, disk },
    // Tarefas automáticas (scheduledTasks): intervalo, próxima passagem e último resultado.
    tasks: require('./scheduledTasks').status(),
    email: {
      // «uncertain»/«blocked»: a equipa decide em Notificações (já entregue / enviar de novo).
      deliveries_needing_decision: one("SELECT COUNT(*) AS n FROM email_deliveries WHERE organization_id = ? AND state IN ('uncertain', 'blocked')", organizationId)?.n ?? null,
      deliveries_failed_retrying: one("SELECT COUNT(*) AS n FROM email_deliveries WHERE organization_id = ? AND state NOT IN ('sent', 'superseded', 'uncertain', 'blocked') AND attempts > 0", organizationId)?.n ?? null,
      // Envios ao hóspede ainda por fazer na fila de acontecimentos (à espera da
      // janela do modelo, do Gmail ou de nova tentativa) e os que desistiram.
      queue: one(`SELECT COUNT(*) AS n, MIN(e.created_at) AS oldest FROM reservation_event_effects f
        JOIN reservation_events e ON e.id = f.event_id
        WHERE e.organization_id = ? AND f.effect LIKE 'guest\_%' ESCAPE '\\' AND f.state IN ('pending', 'running')`, organizationId),
      failed: one(`SELECT COUNT(*) AS n FROM reservation_event_effects f JOIN reservation_events e ON e.id = f.event_id
        WHERE e.organization_id = ? AND f.state = 'failed'`, organizationId)?.n ?? null,
    },
    google: {
      calendar_queue: one(`SELECT COUNT(*) AS pending, SUM(CASE WHEN attempts > 0 THEN 1 ELSE 0 END) AS failing, MIN(created_at) AS oldest
        FROM google_calendar_queue WHERE organization_id = ?`, organizationId),
      tasks_cleanup_queue: one('SELECT COUNT(*) AS n, MIN(created_at) AS oldest FROM google_task_cleanup_queue WHERE organization_id = ?', organizationId),
    },
    // Calendários do Airbnb e do Booking.com sem importar há mais de 6 horas.
    ical: { failing_over_6h: failingFeeds(organizationId) },
    payments: {
      stripe_stuck_over_1h: one(`SELECT COUNT(*) AS n FROM stripe_payment_attempts WHERE organization_id = ?
        AND state IN ('creating', 'processing') AND updated_at < datetime('now', '-1 hour')`, organizationId)?.n ?? null,
      cancellations_manual_review: one(`SELECT COUNT(*) AS n FROM reservations WHERE organization_id = ?
        AND json_valid(policy_cancellation_json) AND json_extract(policy_cancellation_json, '$.state') = 'manual_review'`, organizationId)?.n ?? null,
    },
    // Boletins de alojamento (só contagens).
    siba: organizationId ? require('./sibaQueue').attention(organizationId) : null,
  };
  if (includeUploads) {
    const { count, bytes } = require('./uploadOrphans').findOrphans();
    status.uploads = { orphans: count, orphan_bytes: bytes, note: 'Ficheiros de todas as organizações da instância.' };
  }
  return status;
}

module.exports = { opsStatus };
