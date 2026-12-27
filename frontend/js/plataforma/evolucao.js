// Consola da plataforma: Evolução (Sistema). Os números, a saúde dos clientes e
// os gráficos de 12 semanas que antes abriam a consola.
(() => {
AppModules.define('consola', {
  evolucao: { get: () => page },
});

const fmt = AppModules.consola.fmt;
const api = AppModules.consola.api;
const charts = AppModules.consola.charts;
const { esc, num } = fmt;
const RECENT = 6;
const HEALTH_ROWS = 8;
const RISK = { high: ['bad', 'Alto'], medium: ['warn', 'Médio'], low: ['ok', 'Baixo'] };

// Extras: um erro não parte a página; só o desbloqueio (423) e a sessão (401) sobem à moldura.
const optional = promise => promise.catch(error => { if (error?.status === 423 || error?.status === 401) throw error; return null; });

function hoursText(hours) {
  if (hours === null || hours === undefined) return 'Ainda sem respostas';
  if (hours < 1) return `1.ª resposta em média: ${Math.max(1, Math.round(hours * 60))} min`;
  return `1.ª resposta em média: ${hours.toLocaleString('pt-PT', { maximumFractionDigits: 1 })} h`;
}

function trendText(f) {
  const t = f?.reservations_trend;
  if (t === null || t === undefined) return f?.reservations_4w ? `${num(f.reservations_4w)} novas` : '—';
  return `${t > 0 ? '+' : t < 0 ? '−' : ''}${Math.abs(t)}%`;
}

const meter = (score, risk) => `<span class="pl-meter-wrap"><progress class="pl-meter pl-${esc(risk)}" max="100" value="${Number(score) || 0}" aria-label="Saúde ${Number(score) || 0} em 100"></progress><b class="pl-score">${Number(score) || 0}</b></span>`;

function healthHtml(health, orgs) {
  const byId = new Map(orgs.map(o => [String(o.id), o]));
  const order = { high: 0, medium: 1, low: 2 };
  const rows = health.filter(h => byId.has(String(h.organization_id)))
    .sort((a, b) => order[a.risk] - order[b.risk] || a.score - b.score).slice(0, HEALTH_ROWS);
  const body = rows.map(h => {
    const org = byId.get(String(h.organization_id));
    const [tone, label] = RISK[h.risk] || RISK.low;
    const plan = org.plan?.name || (typeof org.plan === 'string' ? org.plan : '') || 'Sem pacote';
    const members = Number(org.members) || 0;
    return fmt.link(fmt.orgHref(org.id), `<span class="pl-hs-name"><b>${esc(org.name)}</b><span>${esc(plan)} · ${num(members)} ${members === 1 ? 'pessoa' : 'pessoas'}</span></span>
      ${meter(h.score, h.risk)}<span class="pl-hs-trend pl-num">${esc(trendText(h.factors))}</span>
      <span class="pl-hs-last pl-muted">${esc(fmt.relativo(org.last_activity_at))}</span>
      <span class="pl-hs-risk">${fmt.chip(tone, label)}</span>`, 'pl-hs-row');
  }).join('');
  return `<section class="v2-card" aria-labelledby="pl-hs-h"><div class="v2-card-h"><h3 id="pl-hs-h">Saúde dos clientes</h3><span class="pl-muted">Ordenado por risco</span></div>
    ${body ? `<div class="pl-hs"><div class="pl-hs-row pl-hs-head"><span>Cliente</span><span>Saúde</span><span>Reservas (4 sem.)</span><span>Último acesso</span><span>Risco</span></div>${body}</div>
      <p class="pl-note pl-hs-foot">A saúde junta dias com atividade, tendência de reservas, integrações ligadas, problemas abertos e pedidos por resolver. ${fmt.link('/plataforma/clientes', 'Ver todos os clientes', 'v2-link')}</p>`
    : fmt.empty('Ainda sem clientes para avaliar.', 'heart-pulse')}</section>`;
}

function recentRow(org) {
  return fmt.link(fmt.orgHref(org.id), `<span class="v2-row-text"><b>${esc(org.name)}</b><span>${esc(org.slug || '')} · ${esc(fmt.relativo(org.created_at, 'sem data'))}</span></span>
    ${fmt.stateHtml(org)}<span class="pl-go" aria-hidden="true">${fmt.icon('chevron-right', 16)}</span>`, 'v2-row pl-link-row');
}

function trendCards(trends) {
  const labels = (trends?.weeks || []).map(fmt.weekLabel);
  const since = trends?.collecting_since;
  const note = since ? `A recolher dados desde ${fmt.dateLong(since)}.` : 'A recolher dados.';
  const series = key => (Array.isArray(trends?.[key]) ? trends[key] : []);
  const spec = (title, key, kind, tone) => ({ title, sub: 'Últimas 12 semanas', kind, labels, datasets: [{ label: title, data: series(key), tone }], emptyText: note });
  return [
    spec('Reservas criadas', 'reservations_created', 'bar', 'primary'),
    spec('Organizações ativas', 'active_organizations', 'line', 'primary'),
    spec('Utilizadores ativos', 'active_users', 'line', 'violet'),
    spec('Incidentes abertos', 'incidents_open', 'line', 'bad'),
  ].map(charts.card).join('');
}

const page = {
  async render(ctx) {
    const [overview, orgs, trends, health, stats, workspace] = await Promise.all([api.overview(), api.orgs(), api.trends(12),
      optional(api.health()), AppModules.consola.pode('support') ? optional(api.supportStats()) : null,
      optional(AppModules.core.apiGet('/api/platform/workspace/summary').then(r => r.data))]);
    if (ctx.stale()) return;
    const recent = [...orgs].sort((a, b) => (fmt.parseDate(b.created_at)?.getTime() || 0) - (fmt.parseDate(a.created_at)?.getTime() || 0)).slice(0, RECENT);
    const weekAgo = Date.now() - 7 * 86400000;
    const active7 = orgs.filter(o => (fmt.parseDate(o.last_activity_at)?.getTime() || 0) >= weekAgo).length;
    const scores = (health || []).map(h => Number(h.score) || 0);
    const average = scores.length ? Math.round(scores.reduce((sum, v) => sum + v, 0) / scores.length) : null;
    const atRisk = (health || []).filter(h => h.at_risk).length;
    const business = workspace ? [['lead', 'contactos comerciais'], ['campaign', 'campanhas'], ['issue', 'bugs e sugestões']]
      .map(([kind, label]) => [AppModules.consola.areas.listRoute(kind), num(workspace.counts[kind]), label])
      .filter(([route]) => AppModules.consola.pode(route.cap)) : [];
    charts.disposeAll();
    ctx.host.innerHTML = `<div class="pl-page">
      <div class="v2-kpis">
        ${fmt.tile('Com acesso na última semana', `${num(active7)} / ${num(orgs.length)}`, 'organizações', '/plataforma/clientes')}
        ${fmt.tile('Saúde média', average === null ? '—' : average, average === null ? 'sem dados ainda' : `${num(atRisk)} ${atRisk === 1 ? 'cliente em risco' : 'clientes em risco'}`, '/plataforma/clientes?filtro=risco')}
        ${fmt.tile('Pedidos por resolver', overview.open_requests, stats ? hoursText(stats.avg_first_response_hours) : 'no suporte', AppModules.consola.pode('support') ? '/plataforma/suporte' : '')}
        ${fmt.tile('Inativos há 14+ dias', overview.inactive_14d, 'organizações sem atividade', '/plataforma/clientes?filtro=inativos')}
      </div>
      <div class="pl-charts">${trendCards(trends)}</div>
      ${healthHtml(health || [], orgs)}
      <div class="v2-card v2-dense"><div class="v2-card-h"><h3>Organizações recentes</h3>${fmt.link('/plataforma/clientes', 'Ver todas', 'v2-link')}</div>
        ${recent.length ? recent.map(recentRow).join('') : fmt.empty('Ainda sem organizações.')}</div>
      ${business.length ? `<div class="ws-tabs">${business.map(([route, n, label]) => fmt.link(route.path, `${n} ${label}`)).join('')}</div>` : ''}
    </div>`;
    charts.flush(ctx.host);
    if (window.lucide) lucide.createIcons();
  },
};
})();
