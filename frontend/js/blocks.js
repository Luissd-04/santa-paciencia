// Estado privado; interface partilhada em AppModules.bloqueios.
(() => {
AppModules.define('bloqueios', {
  blockBandsHtml: { get: () => blockBandsHtml },
  dayBlocksHtml: { get: () => dayBlocksHtml },
  dayBlockTitle: { get: () => dayBlockTitle },
  ensureBlocksLoaded: { get: () => ensureBlocksLoaded },
  hasImportedBlockOn: { get: () => hasImportedBlockOn },
  isDateBlockedAnywhere: { get: () => isDateBlockedAnywhere },
  isDateBlockedForAccommodation: { get: () => isDateBlockedForAccommodation },
  openBlockFromCalendar: { get: () => openBlockFromCalendar },
  openBlockModal: { get: () => openBlockModal },
  refreshBlocks: { get: () => refreshBlocks },
  reloadBlocks: { get: () => reloadBlocks },
  renderAccommodationBlocks: { get: () => renderAccommodationBlocks },
});

// ── Bloqueios de datas dos alojamentos (manutenção, uso pessoal, etc.) ──
// A API usa datas inclusivas (start_date..end_date, ambos bloqueados).
// O backend impede reservas nessas datas; aqui tratamos da visualização/gestão.

let accommodationBlocks = [];
let blocksLoaded = false;

async function loadBlocks() {
  // Os bloqueios são da gestão (403 para o funcionário).
  if (!AppModules.core.canManage()) { accommodationBlocks = []; return accommodationBlocks; }
  try {
    const res = await AppModules.core.apiGet('/api/accommodations/blocks');
    accommodationBlocks = res.data || [];
  } catch (e) {
    // Fica o que já estava à vista.
  }
  blocksLoaded = true;
  return accommodationBlocks;
}

// Os bloqueios chegam com a primeira vista que os desenha (calendário ou ficha
// do alojamento) e ficam em memória; reloadBlocks() volta a pedi-los.
async function ensureBlocksLoaded() {
  if (blocksLoaded) return accommodationBlocks;
  return loadBlocks();
}

// Volta a pedir os que já tinham sido carregados (a equipa não os recebe).
async function refreshBlocks() {
  if (blocksLoaded && AppModules.core.currentUser?.role !== 'staff') await loadBlocks();
}

// Depois de uma sincronização: pede de novo e redesenha o que estiver aberto.
async function reloadBlocks() {
  if (!blocksLoaded) return;
  await refreshBlocks();
  if (document.getElementById('view-calendario')?.classList.contains('active')) AppModules.calendario.renderCalView?.();
  const editingId = document.getElementById('aloj-editing-id')?.value;
  if (editingId) renderAccommodationBlocks(editingId);
}

// ── Bloqueios importados do Airbnb e do Booking.com ──
// Só de leitura: mudam-se na plataforma de onde vieram.
const originName = b => AppModules.core.channelLabel(b.source);
// «Airbnb · Reserva» (o servidor dá o motivo como «Reserva no Airbnb»).
const originLabel = b => [originName(b), (b.reason || '').replace(` no ${originName(b)}`, '')].filter(Boolean).join(' · ');

function blkFmt(iso) {
  const d = new Date(`${iso}T12:00:00`);
  return d.toLocaleDateString('pt-PT', { day: '2-digit', month: '2-digit', year: 'numeric' });
}

// Bloqueios diretos de um alojamento (para a ficha do alojamento).
function blocksForAccommodation(accId) {
  return accommodationBlocks
    .filter(b => b.accommodation_id === accId)
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}

// Scope de um alojamento: ele próprio + pai (se for suite) ou + filhas (se for
// 'alojamento'). Espelha getAccommodationScope do backend.
function accommodationScope(accId) {
  const list = typeof AppModules.core.accommodations !== 'undefined' ? AppModules.core.accommodations : [];
  const acc = list.find(a => a.id === accId);
  if (!acc) return [accId];
  const ids = new Set([accId]);
  if (acc.parent_id) ids.add(acc.parent_id);
  else if (acc.type === 'alojamento') list.filter(a => a.parent_id === accId).forEach(a => ids.add(a.id));
  return [...ids];
}

// Bloqueios que se aplicam (visualmente) a este alojamento: um bloqueio aplica-se
// a X se X estiver no scope da sua origem (mesma regra da disponibilidade).
function effectiveBlocksForAccommodation(accId) {
  return accommodationBlocks
    .filter(b => accommodationScope(b.accommodation_id).includes(accId))
    .map(b => ({ ...b, inherited: b.accommodation_id !== accId }))
    .sort((a, b) => a.start_date.localeCompare(b.start_date));
}

// True se existe algum bloqueio efetivo a cobrir 'iso' (end_date inclusivo).
function isDateBlockedForAccommodation(accId, iso) {
  return effectiveBlocksForAccommodation(accId).some(b => b.start_date <= iso && b.end_date >= iso);
}

// True se existe algum bloqueio (qualquer unidade) a cobrir 'iso'.
function isDateBlockedAnywhere(iso) {
  return accommodationBlocks.some(b => b.start_date <= iso && b.end_date >= iso);
}

// ── Timeline: faixas cinza por bloqueio numa linha de alojamento (com cascata) ──
// Devolve HTML absoluto (mesma matemática dos blocos de reserva na timeline).
function blockBandsHtml(accId, yearStart, totalDays, dayW) {
  const totalWidth = totalDays * dayW;
  return effectiveBlocksForAccommodation(accId).map(b => {
    const start = new Date(b.start_date + 'T00:00:00');
    const endExclusive = new Date(window.ReservationDates.addDays(b.end_date, 1) + 'T00:00:00');
    const offset = Math.round((start - yearStart) / 86400000);
    const days = Math.round((endExclusive - start) / 86400000);
    const left = Math.max(0, offset * dayW);
    const right = Math.min(totalWidth, (offset + days) * dayW);
    const width = right - left;
    if (right <= 0 || left >= totalWidth || width <= 0) return '';
    const label = b.inherited
      ? AppModules.core.escapeHtml([b.accommodation_name || 'Alojamento inteiro', b.imported ? originName(b) : ''].filter(Boolean).join(' · '))
      : AppModules.core.escapeHtml(b.imported ? originLabel(b) : (b.reason || 'Bloqueado'));
    const title = b.imported
      ? AppModules.core.escapeHtml(`🔒 ${[b.inherited ? b.accommodation_name : '', originLabel(b)].filter(Boolean).join(' · ')}: ${blkFmt(b.start_date)} → ${blkFmt(b.end_date)}`)
      : b.inherited
      ? `🔒 Bloqueado via ${AppModules.core.escapeHtml(b.accommodation_name || 'alojamento')}: ${blkFmt(b.start_date)} → ${blkFmt(b.end_date)}${b.reason ? ' · ' + AppModules.core.escapeHtml(b.reason) : ''}`
      : `🔒 Bloqueado: ${blkFmt(b.start_date)} → ${blkFmt(b.end_date)}${b.reason ? ' · ' + AppModules.core.escapeHtml(b.reason) : ''}`;
    return `<div class="tl-block-blocked${b.inherited ? ' tl-block-blocked--inherited' : ''}${b.imported ? ' tl-block-blocked--imported' : ''}" style="left:${left}px;width:${width}px;"
                 title="${title}"
                 ${AppActions.attrs("click", "blocks-stop-propagation-85e9e28", [String((b.id) ?? '')])}>
      <span class="tl-block-blocked-label">🔒 ${label}</span>
    </div>`;
  }).join('');
}

// Abrir o bloqueio que cobre uma data (clique num dia bloqueado do calendário).
// Com filtro de suite ativa usa os bloqueios efetivos dessa suite; senão, qualquer um.
function openBlockFromCalendar(iso, accId = '') {
  const candidates = blocksOn(iso, accId);
  if (candidates.some(b => b.imported)) openBlocksDialog(candidates, iso);
  else if (candidates.length) openBlockEditModal(candidates[0].id);
}

function blocksOn(iso, accId = '') {
  return (accId ? effectiveBlocksForAccommodation(accId) : accommodationBlocks).filter(b => b.start_date <= iso && b.end_date >= iso);
}
const hasImportedBlockOn = (iso, accId = '') => blocksOn(iso, accId).some(b => b.imported);

// Dica do dia bloqueado no mês.
function dayBlockTitle(iso, accId = '') {
  const imported = blocksOn(iso, accId).filter(b => b.imported);
  return imported.length ? `🔒 ${imported.map(b => `${b.accommodation_name || 'Alojamento'}: ${originLabel(b)}`).join(', ')}` : '🔒 Data bloqueada — clique para editar';
}

// Uma linha por bloqueio: alojamento, origem ou motivo, e datas.
function blockRowHtml(b) {
  const esc = AppModules.core.escapeHtml;
  return `<div><div class="aloj-block-dates">${esc(b.accommodation_name || 'Alojamento')}</div>
      <div class="aloj-block-reason">${esc(b.imported ? originLabel(b) : (b.reason || 'Bloqueado'))} · ${blkFmt(b.start_date)} → ${blkFmt(b.end_date)}</div></div>`;
}

// Painel do dia (V2) e agenda do telemóvel.
function dayBlocksHtml(iso, accId = '') {
  return blocksOn(iso, accId).map(b => `<button type="button" class="aloj-block-row agenda-block" ${AppActions.attrs('click', 'blocks-stop-propagation-85e9e28', [String(b.id)])}>
      ${blockRowHtml(b)}${AppModules.core.lcIcon('lock', 15)}</button>`).join('');
}

// Ver bloqueios importados. `iso`: veio de um dia do calendário, onde pode
// haver outros alojamentos livres (daí o botão da nova reserva).
function openBlocksDialog(blocks, iso = '') {
  const esc = AppModules.core.escapeHtml;
  const names = [...new Set(blocks.filter(b => b.imported).map(originName))];
  const [first] = blocks;
  const overlay = AppUI.openDialog({
    title: iso ? `Bloqueios de ${blkFmt(iso)}` : esc(originLabel(first)),
    body: `${blocks.map(b => `<div class="aloj-block-row">${blockRowHtml(b)}${b.imported ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-blk-edit="${esc(b.id)}">Editar</button>`}</div>`).join('')}
      <p class="aloj-block-reason">O que veio do ${esc(names.join(' ou do '))} muda-se lá e chega aqui na sincronização seguinte. Se for uma reserva, registe-a com esse canal e as mesmas datas para juntar os dados do hóspede.</p>`,
    footer: `<button type="button" class="btn btn-ghost" data-dialog-close>Fechar</button>
      ${iso ? '<button type="button" class="btn btn-primary" data-blk-new>Nova reserva</button>' : ''}`,
  });
  overlay.querySelectorAll('[data-blk-edit]').forEach(btn => { btn.onclick = () => { AppUI.closeDialog(overlay); openBlockEditModal(btn.dataset.blkEdit); }; });
  const add = overlay.querySelector('[data-blk-new]');
  if (add) add.onclick = () => { AppUI.closeDialog(overlay); AppModules.reservas.openModalFromCalendar(iso); };
}

// ── Modal de criação de bloqueio (programático, self-contained) ──
function openBlockModal(prefillAccId = '', prefillStart = '') {
  const opts = (typeof AppModules.core.accommodations !== 'undefined' ? AppModules.core.accommodations : [])
    .map(a => `<option value="${a.id}"${a.id === prefillAccId ? ' selected' : ''}>${AppModules.core.escapeHtml(a.name)}</option>`)
    .join('');

  const overlay = AppUI.openDialog({
    title: 'Bloquear datas',
    body: `
      <p>Nenhuma reserva poderá ser criada nestas datas para o alojamento escolhido.</p>
      <div class="form-group">
        <label class="form-label" for="blk-acc">Alojamento</label>
        <select class="form-control" id="blk-acc">${opts}</select>
      </div>
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="blk-start">De</label>
          <input type="date" class="form-control" id="blk-start" value="${prefillStart}" autocomplete="off">
        </div>
        <div class="form-group">
          <label class="form-label" for="blk-end">Até (inclusive)</label>
          <input type="date" class="form-control" id="blk-end" value="${prefillStart}" autocomplete="off">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="blk-reason">Motivo (opcional)</label>
        <input type="text" class="form-control" id="blk-reason" placeholder="Ex.: manutenção, uso pessoal" autocomplete="off" maxlength="120">
      </div>`,
    footer: `
      <button type="button" class="btn btn-ghost" data-dialog-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="blk-save">Bloquear</button>`,
  });
  const close = () => AppUI.closeDialog(overlay);
  overlay.querySelector('#blk-save').onclick = async () => {
    const accId = overlay.querySelector('#blk-acc').value;
    const start = overlay.querySelector('#blk-start').value;
    const end = overlay.querySelector('#blk-end').value;
    const reason = overlay.querySelector('#blk-reason').value.trim();
    if (!accId || !start || !end) { AppModules.core.toast('Escolhe alojamento e datas.', 'error'); return; }
    if (end < start) { AppModules.core.toast('A data de fim não pode ser anterior à de início.', 'error'); return; }
    try {
      const res = await AppModules.core.apiPost(`/api/accommodations/${accId}/blocks`, { start_date: start, end_date: end, reason });
      if (res.success) {
        AppModules.core.toast('🔒 Datas bloqueadas.', 'success');
        close();
        await loadBlocks();
        if (typeof AppModules.calendario.renderCalView === 'function') AppModules.calendario.renderCalView();
        const editingId = document.getElementById('aloj-editing-id')?.value;
        if (editingId) renderAccommodationBlocks(editingId);
      } else {
        AppModules.core.toast('❌ ' + (res.error || 'Erro ao bloquear.'), 'error');
      }
    } catch (e) {
      AppModules.core.toast('❌ ' + (e?.payload?.error || 'Erro de ligação.'), 'error');
    }
  };
}

// ── Modal de edição de bloqueio (datas/motivo) com botão Eliminar ──
function openBlockEditModal(blockId) {
  const b = accommodationBlocks.find(x => x.id === blockId);
  if (!b) return;
  if (b.imported) { openBlocksDialog([b]); return; }
  const accName = b.accommodation_name
    || (typeof AppModules.core.accommodations !== 'undefined' ? AppModules.core.accommodations.find(a => a.id === b.accommodation_id)?.name : '')
    || 'Alojamento';

  const overlay = AppUI.openDialog({
    title: 'Editar bloqueio',
    body: `
      <p>${AppModules.core.escapeHtml(accName)}</p>
      <div class="form-grid">
        <div class="form-group">
          <label class="form-label" for="blk-edit-start">De</label>
          <input type="date" class="form-control" id="blk-edit-start" value="${b.start_date}" autocomplete="off">
        </div>
        <div class="form-group">
          <label class="form-label" for="blk-edit-end">Até (inclusive)</label>
          <input type="date" class="form-control" id="blk-edit-end" value="${b.end_date}" autocomplete="off">
        </div>
      </div>
      <div class="form-group">
        <label class="form-label" for="blk-edit-reason">Motivo (opcional)</label>
        <input type="text" class="form-control" id="blk-edit-reason" value="${AppModules.core.escapeHtml(b.reason || '')}" placeholder="Ex.: manutenção, uso pessoal" autocomplete="off" maxlength="120">
      </div>`,
    footer: `
      <button type="button" class="btn btn-ghost" id="blk-edit-delete" style="color:var(--vermelho);margin-right:auto;"><i data-lucide="trash-2"></i> Eliminar</button>
      <button type="button" class="btn btn-ghost" data-dialog-close>Cancelar</button>
      <button type="button" class="btn btn-primary" id="blk-edit-save">Guardar</button>`,
  });
  const close = () => AppUI.closeDialog(overlay);
  overlay.querySelector('#blk-edit-delete').onclick = () => { close(); confirmDeleteBlock(blockId); };
  overlay.querySelector('#blk-edit-save').onclick = async () => {
    const start = overlay.querySelector('#blk-edit-start').value;
    const end = overlay.querySelector('#blk-edit-end').value;
    const reason = overlay.querySelector('#blk-edit-reason').value.trim();
    if (!start || !end) { AppModules.core.toast('Escolhe as datas.', 'error'); return; }
    if (end < start) { AppModules.core.toast('A data de fim não pode ser anterior à de início.', 'error'); return; }
    try {
      const res = await AppModules.core.apiPut(`/api/accommodations/blocks/${blockId}`, { start_date: start, end_date: end, reason });
      if (res.success) {
        AppModules.core.toast('🔒 Bloqueio atualizado.', 'success');
        close();
        await loadBlocks();
        if (typeof AppModules.calendario.renderCalView === 'function') AppModules.calendario.renderCalView();
        const editingId = document.getElementById('aloj-editing-id')?.value;
        if (editingId) renderAccommodationBlocks(editingId);
      } else {
        AppModules.core.toast('❌ ' + (res.error || 'Erro ao guardar.'), 'error');
      }
    } catch (e) {
      AppModules.core.toast('❌ ' + (e?.payload?.error || 'Erro de ligação.'), 'error');
    }
  };
}

async function confirmDeleteBlock(blockId) {
  const b = accommodationBlocks.find(x => x.id === blockId);
  if (!b) return;
  if (!(await AppModules.core.confirmar(`Remover o bloqueio de ${blkFmt(b.start_date)} a ${blkFmt(b.end_date)}?`))) return;
  try {
    const res = await AppModules.core.apiDelete(`/api/accommodations/blocks/${blockId}`);
    if (res.success) {
      AppModules.core.toast('🔓 Bloqueio removido.', 'info');
      await loadBlocks();
      if (typeof AppModules.calendario.renderCalView === 'function') AppModules.calendario.renderCalView();
      const editingId = document.getElementById('aloj-editing-id')?.value;
      if (editingId) renderAccommodationBlocks(editingId);
    } else {
      AppModules.core.toast('❌ ' + (res.error || 'Erro ao remover.'), 'error');
    }
  } catch (e) {
    AppModules.core.toast('❌ Erro de ligação.', 'error');
  }
}

// ── Ficha do alojamento: lista + adicionar + remover ──
function renderAccommodationBlocks(accId) {
  const wrap = document.getElementById('aloj-blocks-list');
  if (!wrap) return;
  const list = blocksForAccommodation(accId);
  const rows = list.length
    ? list.map(b => b.imported ? `
        <div class="aloj-block-row">
          <div>
            <div class="aloj-block-dates">${blkFmt(b.start_date)} → ${blkFmt(b.end_date)}</div>
            <div class="aloj-block-reason">${AppModules.core.escapeHtml(originLabel(b))} · Muda-se no ${AppModules.core.escapeHtml(originName(b))}.</div>
          </div>
        </div>` : `
        <div class="aloj-block-row">
          <div style="cursor:pointer;" ${AppActions.attrs("click", "blocks-open-block-edit-modal-f1c3b14", [String((b.id) ?? '')])} title="Editar bloqueio">
            <div class="aloj-block-dates">${blkFmt(b.start_date)} → ${blkFmt(b.end_date)}</div>
            ${b.reason ? `<div class="aloj-block-reason">${AppModules.core.escapeHtml(b.reason)}</div>` : ''}
          </div>
          <button class="btn btn-ghost btn-sm" ${AppActions.attrs("click", "blocks-confirm-delete-block-5fabfb9", [String((b.id) ?? '')])} title="Remover">
            <i data-lucide="trash-2"></i>
          </button>
        </div>`).join('')
    : `<div class="aloj-block-empty">Sem datas bloqueadas.</div>`;
  wrap.innerHTML = rows;
  if (window.lucide) lucide.createIcons();
}

AppActions.register({
  "blocks-open-block-edit-modal-f1c3b14": (el, event, args) => { openBlockEditModal(args[0]) },
  "blocks-confirm-delete-block-5fabfb9": (el, event, args) => { confirmDeleteBlock(args[0]) },
  "blocks-stop-propagation-85e9e28": (el, event, args) => { event.stopPropagation();openBlockEditModal(args[0]) },
}, "click");

// Importação automática ou alteração feita noutro separador.
AppModules.core.onLive('events', reloadBlocks);

// Limpeza da funcionalidade ao sair ou trocar de organização.
AppModules.onReset('blocks.js', () => {
  accommodationBlocks = [];
  blocksLoaded = false;
});

})();
