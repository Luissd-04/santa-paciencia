// Consola da plataforma: Hoje. Quatro números, uma só lista do que há para
// fazer (GET /api/platform/today, já por prioridade) e o sistema numa linha.
(() => {
AppModules.define('consola', {
  hoje: { get: () => page },
});

const fmt = AppModules.consola.fmt;
const api = AppModules.consola.api;
const { esc, num } = fmt;
const MINUTE = 60000;
const live = { ctx: null, at: 0, busy: false, timer: 0 };

function updatedText() {
  const minutes = Math.max(0, Math.floor((Date.now() - live.at) / MINUTE));
  return minutes < 1 ? 'Atualizado agora mesmo' : `Atualizado há ${minutes} min`;
}

function startClock() {
  clearInterval(live.timer);
  live.timer = setInterval(() => {
    const el = document.getElementById('pl-hoje-quando');
    if (!el || !live.ctx || live.ctx.stale()) { clearInterval(live.timer); return; }
    el.textContent = updatedText();
  }, 30000);
}

function kpisHtml(k) {
  const can = AppModules.consola.pode;
  return `<div class="v2-kpis pl-hoje-kpis">
    ${fmt.tile(k.active_clients === 1 ? 'Cliente ativo' : 'Clientes ativos', k.active_clients, 'com a conta ativa', '/plataforma/clientes?filtro=ativos')}
    ${fmt.tile(k.at_risk === 1 ? 'Cliente em risco' : 'Clientes em risco', k.at_risk, k.at_risk ? 'com pouco uso ou problemas' : 'ninguém em risco', '/plataforma/clientes?filtro=risco')}
    ${fmt.tile(k.trials_running === 1 ? 'Teste a decorrer' : 'Testes a decorrer', k.trials_running, k.trials_pending ? `${num(k.trials_pending)} por começar` : 'nenhum por começar', can('sales') ? '/plataforma/comercial/acessos' : '/plataforma/clientes?filtro=testes')}
    ${fmt.tile(k.open_requests === 1 ? 'Pedido em aberto' : 'Pedidos em aberto', k.open_requests, 'no suporte', can('support') ? '/plataforma/suporte' : '')}
  </div>`;
}

function dueText(item) {
  const today = new Date().toLocaleDateString('sv-SE');
  if (item.due_date === today) return 'para hoje';
  return item.late ? `atrasada desde ${fmt.weekLabel(item.due_date)}` : `até ${fmt.weekLabel(item.due_date)}`;
}

function rowHtml(item) {
  const extra = item.due_date ? dueText(item) : item.at ? fmt.relativo(item.at, '') : '';
  const tone = ['ok', 'warn', 'bad', 'info', 'violet', 'neutral'].includes(item.tone) ? item.tone : 'neutral';
  const mine = item.kind === 'task' && item.own;
  // As tarefas próprias concluem-se aqui; o título abre-as no quadro.
  const title = mine ? fmt.link(item.href, esc(item.title)) : esc(item.title);
  const action = mine
    ? `<button type="button" class="btn btn-ghost pl-do-cta" aria-label="${esc(`Concluir: ${item.title}`)}" ${AppActions.attrs('click', 'pl-hoje-concluir', [item.task_id])}>${esc(item.action)}</button>`
    : fmt.link(item.href, esc(item.action), 'btn btn-ghost pl-do-cta');
  return `<li class="pl-do" data-kind="${esc(item.kind)}">
    <div class="pl-do-text"><b>${title}</b><span>${esc([item.detail, extra].filter(Boolean).join(' · '))}</span></div>
    ${fmt.chip(tone, item.tag)}${action}</li>`;
}

function listHtml(data) {
  const rest = data.total - data.items.length;
  return `<section class="v2-card v2-dense" aria-labelledby="pl-hoje-h">
    <div class="v2-card-h"><h3 id="pl-hoje-h" tabindex="-1">Para fazer</h3>${data.total ? fmt.chip('neutral', num(data.total)) : fmt.chip('ok', 'Tudo tratado')}</div>
    ${data.items.length ? `<ul class="pl-do-list">${data.items.map(rowHtml).join('')}</ul>` : fmt.empty('Nada para fazer neste momento. Pedidos, clientes em risco, testes a acabar e tarefas com prazo aparecem aqui.', 'check-circle')}
    ${rest > 0 ? `<p class="pl-note">Estão aqui as ${num(data.items.length)} mais urgentes. Faltam ${num(rest)}, que aparecem à medida que estas forem tratadas.</p>` : ''}
    <p class="pl-note">${fmt.link('/plataforma/tarefas', 'Abrir o quadro de tarefas da equipa', 'v2-link pl-hoje-quadro')}</p></section>`;
}

function systemHtml(system) {
  const lines = system.lines.map(l => `${l.label} ${l.at ? fmt.relativo(l.at) : 'ainda sem execuções'}`).join(' · ');
  return `<section class="v2-card v2-dense pl-hoje-sys" aria-labelledby="pl-sys-h">
    <div class="v2-card-h"><h3 id="pl-sys-h">Sistema</h3>${fmt.chip(system.state, system.label)}</div>
    <p class="pl-muted">${esc(lines ? lines.charAt(0).toUpperCase() + lines.slice(1) : 'Sem tarefas automáticas registadas.')}</p>
    ${fmt.link('/plataforma/operacoes', 'Ver estado do sistema', 'v2-link')}</section>`;
}

const page = {
  async render(ctx) {
    live.ctx = ctx;
    const data = await api.today({ fresh: true });
    if (ctx.stale()) return;
    live.at = Date.now();
    live.busy = false;
    AppModules.consola.contadorHoje?.(data.total);
    ctx.host.innerHTML = `<div class="pl-page">
      <div class="pl-refresh"><span class="pl-muted" id="pl-hoje-quando">${esc(updatedText())}</span>
        <button type="button" class="btn btn-ghost btn-sm" id="pl-hoje-atualizar" ${AppActions.attrs('click', 'pl-hoje-atualizar')}>Atualizar</button></div>
      ${kpisHtml(data.kpis)}
      ${listHtml(data)}
      ${systemHtml(data.system)}</div>`;
    if (window.lucide) lucide.createIcons();
    startClock();
  },
};

// Volta a pedir a lista e desenha-a no sítio.
async function reload() {
  const ctx = live.ctx;
  if (!ctx || live.busy || ctx.stale()) return false;
  live.busy = true;
  const button = document.getElementById('pl-hoje-atualizar');
  if (button) button.disabled = true;
  try {
    api.reset();
    await page.render(ctx);
    return !ctx.stale();
  } catch (error) {
    if (ctx.stale()) return false;
    if (error?.status === 423) { AppModules.consola.mostrarBloqueio(); return false; }
    AppModules.core.toast('Não foi possível atualizar. Tente novamente.', 'error');
    if (button) button.disabled = false;
    return false;
  } finally { live.busy = false; }
}

async function finish(button, id) {
  const ctx = live.ctx;
  button.disabled = true;
  try {
    await AppModules.core.apiPut(`/api/platform/tasks/${encodeURIComponent(id)}`, { status: 'done' });
    AppModules.core.toast('Tarefa concluída.', 'success');
    if (await reload()) document.getElementById('pl-hoje-h')?.focus({ preventScroll: true });
  } catch (error) {
    if (ctx.stale()) return;
    if (error?.status === 423) { AppModules.consola.mostrarBloqueio(); return; }
    button.disabled = false;
    AppModules.core.toast(error?.payload?.error || 'Não foi possível concluir a tarefa.', 'error');
  }
}

AppActions.register({
  'pl-hoje-atualizar': () => reload(),
  'pl-hoje-concluir': (el, event, [id]) => finish(el, id),
}, 'click');
})();
