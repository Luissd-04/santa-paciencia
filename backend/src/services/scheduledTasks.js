// As tarefas automáticas do servidor, num só sítio: o que corre, de quanto em
// quanto tempo e com que nome aparece no «Estado do sistema». Todas passam pelo
// executor único (taskRunner), com reserva de execução e registo do resultado.
const runner = require('./taskRunner');

const MINUTE = 60000;
const fromEnv = (name, fallback, min = 10000) => Math.max(min, Number(process.env[name]) || fallback);

runner.register('maintenance', {
  label: 'Manutenção das reservas',
  intervalMs: fromEnv('PENDING_EXPIRY_INTERVAL_MS', 30 * MINUTE),
  run: () => require('./reservationScheduler').runMaintenance(),
});
runner.register('google_tasks', {
  label: 'Google Tasks',
  intervalMs: fromEnv('GOOGLE_TASKS_SYNC_INTERVAL_MS', MINUTE),
  run: () => require('../config/googleTasks').syncEnabledOrganizationsToGoogleTasks(),
});
runner.register('google_calendar', {
  label: 'Google Calendar (repetições)',
  intervalMs: fromEnv('GOOGLE_TASKS_SYNC_INTERVAL_MS', MINUTE),
  run: () => require('./calendarService').processAllCalendarQueues(),
});
runner.register('email', {
  label: 'Emails pela estadia',
  intervalMs: fromEnv('EMAIL_SCHEDULER_INTERVAL_MS', 60 * MINUTE),
  run: assertLease => require('./emailScheduler').runScheduler(assertLease),
});
runner.register('ical_sync', {
  label: 'Calendários do Airbnb e do Booking.com',
  intervalMs: fromEnv('ICAL_SYNC_INTERVAL_MS', 30 * MINUTE, 5 * MINUTE),
  run: assertLease => require('./icalSync').syncAll(assertLease),
});
runner.register('ops_alerts', {
  label: 'Alertas do sistema (push e email)',
  intervalMs: fromEnv('OPS_ALERTS_INTERVAL_MS', 15 * MINUTE),
  run: () => require('./opsAlerts').checkAll(),
});
runner.register('daily_summary', {
  label: 'Resumo diário (push)',
  intervalMs: fromEnv('PUSH_SUMMARY_INTERVAL_MS', 15 * MINUTE),
  run: () => require('./pushScheduler').sendDailySummaries(),
});
runner.register('trial_followups',{label:'Acompanhamento dos acessos de teste',intervalMs:60*MINUTE,run:()=>require('./platformTrials').followups()});
runner.register('support_retention', { label: 'Conservação dos pedidos de suporte', intervalMs: 60 * MINUTE, run: () => require('./platformSupportTools').cleanup() });
runner.register('platform_stats', {
  label: 'Estatísticas da plataforma',
  intervalMs: fromEnv('PLATFORM_STATS_INTERVAL_MS', 60 * MINUTE),
  run: () => require('./usageTelemetry').refreshDailyStats(),
});
runner.register('siba', {
  label: 'Boletins de alojamento (SIBA)',
  intervalMs: fromEnv('SIBA_INTERVAL_MS', 15 * MINUTE),
  run: assertLease => require('./sibaQueue').runScheduled(assertLease),
});

function start() {
  // Uma vez, no arranque: acerto dos estados migrados (20261025_reservation_states).
  try { require('./reservationLifecycle').reconcileLegacyStatuses(); }
  catch (error) { console.error('Acerto dos estados das reservas falhou:', error.message); }
  runner.start();
  console.log('⏰ Tarefas automáticas ativas (manutenção, Google, emails, alertas, resumo diário, estatísticas)');
}

module.exports = { start, stop: runner.stop, status: runner.status, runTask: runner.runTask };
