// Estado privado; interface partilhada em AppModules.calendario.
(() => {
AppModules.define('calendario', {
  drawCal: { get: () => drawCal },
  calAgendaSelectedDate: { get: () => calAgendaSelectedDate, set: value => { calAgendaSelectedDate = value; } },
  openCalendarOverflow: { get: () => openCalendarOverflow },
});

let calAgendaSelectedDate = null;

function drawCal() {
  // Deslizar muda de mês; na timeline (scroll horizontal) fica desligado.
  if (window.SwipeNav) {
    const opts = {
      onPrev: () => AppModules.calendario.calPrev(),
      onNext: () => AppModules.calendario.calNext(),
      enabled: () => AppModules.calendario.calMode !== 'timeline',
    };
    // Grelha de secretária/tablet, agenda do telemóvel e grelha deitada.
    ['cal-grid', 'calendar-agenda-mobile', 'cal-landscape'].forEach(id => SwipeNav.attach(document.getElementById(id), opts));
  }
  AppModules.core.SS.set('calYear', AppModules.core.calYear);
  AppModules.core.SS.set('calMonth', AppModules.core.calMonth);
  const filters = AppModules.calendario.getCalendarFilters();
  AppModules.calendario.updateCalendarLegendUi();
  const months = ['Janeiro','Fevereiro','Março','Abril','Maio','Junho','Julho','Agosto','Setembro','Outubro','Novembro','Dezembro'];
  document.getElementById('cal-label').textContent = months[AppModules.core.calMonth] + ' ' + AppModules.core.calYear;

  const firstDay = new Date(AppModules.core.calYear, AppModules.core.calMonth, 1).getDay();
  const daysInM  = new Date(AppModules.core.calYear, AppModules.core.calMonth + 1, 0).getDate();
  const prevDays = new Date(AppModules.core.calYear, AppModules.core.calMonth, 0).getDate();
  const now = new Date();
  const todayStr = window.ReservationDates.localIso(now);

  const grid = document.getElementById('cal-grid');
  applyDayPanel();

  // Build all visible days (prev-month padding + current month + next-month padding)
  const allDays = [];

  for (let i = firstDay - 1; i >= 0; i--) {
    const dayNum = prevDays - i;
    const pm = AppModules.core.calMonth === 0 ? 11 : AppModules.core.calMonth - 1;
    const py = AppModules.core.calMonth === 0 ? AppModules.core.calYear - 1 : AppModules.core.calYear;
    allDays.push({ dateStr: `${py}-${String(pm+1).padStart(2,'0')}-${String(dayNum).padStart(2,'0')}`, dayNum, otherMonth: true });
  }
  for (let d = 1; d <= daysInM; d++) {
    const dateStr = `${AppModules.core.calYear}-${String(AppModules.core.calMonth+1).padStart(2,'0')}-${String(d).padStart(2,'0')}`;
    allDays.push({ dateStr, dayNum: d, otherMonth: false, isToday: dateStr === todayStr });
  }
  const total  = firstDay + daysInM;
  const remain = total % 7 === 0 ? 0 : 7 - (total % 7);
  for (let i = 1; i <= remain; i++) {
    const nm = AppModules.core.calMonth === 11 ? 0 : AppModules.core.calMonth + 1;
    const ny = AppModules.core.calMonth === 11 ? AppModules.core.calYear + 1 : AppModules.core.calYear;
    allDays.push({ dateStr: `${ny}-${String(nm+1).padStart(2,'0')}-${String(i).padStart(2,'0')}`, dayNum: i, otherMonth: true });
  }

  const monthDays = allDays.filter(day => !day.otherMonth).map(day => day.dateStr);
  const selectedDay = normalizeAgendaSelection(monthDays);

  // Reservations visible in this calendar view, sorted longest-first for better lane packing
  const visStart = allDays[0].dateStr;
  const visEnd   = allDays[allDays.length - 1].dateStr;
  const visReservas = AppModules.calendario.calendarReservas.filter(r => {
    if (!AppModules.calendario.reservationMatchesCalendarFilters(r, filters)) return false;
    return r.check_out >= visStart && r.check_in <= visEnd;
  }).sort((a, b) => {
    const lenA = new Date(a.check_out) - new Date(a.check_in);
    const lenB = new Date(b.check_out) - new Date(b.check_in);
    return lenA !== lenB ? lenB - lenA : a.check_in.localeCompare(b.check_in);
  });

  AppModules.calendario.setCalCount(visReservas.length, visReservas.length === 1 ? 'reserva visível' : 'reservas visíveis');

  // Acumula o HTML de cada semana e escreve o #cal-grid uma só vez (antes o
  // grid.innerHTML += dentro do loop re-parseava toda a grelha a cada semana).
  const weeksHtml = [];

  for (let w = 0; w < allDays.length; w += 7) {
    const week     = allDays.slice(w, w + 7);
    const weekStart = week[0].dateStr;
    const weekEnd   = week[6].dateStr;

    // Reservations overlapping this week
    const weekRes = visReservas.filter(r => r.check_out >= weekStart && r.check_in <= weekEnd);

    // Greedy lane assignment: each lane holds non-overlapping reservations
    const lanes = [];
    weekRes.forEach(r => {
      const effStart = r.check_in  < weekStart ? weekStart : r.check_in;
      const effEnd   = r.check_out > weekEnd   ? weekEnd   : r.check_out;
      let placed = false;
      for (let l = 0; l < lanes.length; l++) {
        const last = lanes[l][lanes[l].length - 1];
        // Two reservations can share a lane when A ends in this week, B starts in this week,
        // and B's bar (starting at mid check-in) begins at or after A's bar (ending at mid check-out).
        const aEndsInWeek   = last.r.check_out <= weekEnd;
        const bStartsInWeek = r.check_in >= weekStart;
        if (aEndsInWeek && bStartsInWeek && effStart >= last.effEnd) {
          lanes[l].push({ r, effStart, effEnd }); placed = true; break;
        }
      }
      if (!placed) lanes.push([{ r, effStart, effEnd }]);
    });

    // Day cells — just the day number, click opens new-reservation modal
    const dayIsBlocked = day => !day.otherMonth && typeof AppModules.bloqueios.isDateBlockedAnywhere === 'function' && (
      filters.suite
        ? AppModules.bloqueios.isDateBlockedForAccommodation(filters.suite, day.dateStr)
        : AppModules.bloqueios.isDateBlockedAnywhere(day.dateStr)
    );
    // Dia bloqueado: o clique abre o bloqueio para edição em vez de nova reserva
    const dayClickAttr = day => day.otherMonth ? '' : (dayIsBlocked(day)
      ? `${AppActions.attrs("click", "mes-agenda-open-block-from-calendar-969183d", [String((day.dateStr) ?? ''), String((filters.suite || '') ?? '')])}`
      : `${AppActions.attrs("click", "mes-agenda-open-modal-from-calendar-76a36bf", [String((day.dateStr) ?? '')])}`);

    const dayCells = week.map(day => {
      const blocked = dayIsBlocked(day);
      return `<div class="cal-day${day.otherMonth ? ' other-month' : ''}${day.isToday ? ' today' : ''}${day.dateStr === selectedDay ? ' is-selected' : ''}${blocked ? ' cal-day-blocked' : ''}" ${dayClickAttr(day)}${blocked ? ` title="${AppModules.core.escapeHtml(AppModules.bloqueios.dayBlockTitle(day.dateStr, filters.suite))}"` : ''}>
        <div class="day-num">${day.dayNum}</div>
        ${blocked ? '<span class="cal-day-lock">🔒</span>' : ''}
      </div>`;
    }).join('');

    // Event spans — absolutely positioned so bars start/end at the midpoint of each day column
    let eventHtml = '';
    const { laneH: LANE_H, laneGap: LANE_GAP, maxSuiteRows: MAX_SUITE_ROWS,
      maxDesktopLaneRows: MAX_LANE_ROWS } = AppModules.calendario.CAL;

    // Altura de cada lane = maior barra nela. Reservas multi-suíte ocupam a
    // espessura de várias reservas (uma linha por suíte).
    const laneRows = l => Math.max(1, ...lanes[l].map(({ r }) => Math.min(AppModules.calendario.calReservationSuites(r).length, MAX_SUITE_ROWS)));
    let visLanes = 0;
    let visibleRows = 0;
    while (visLanes < lanes.length) {
      const rows = laneRows(visLanes);
      if (visLanes > 0 && visibleRows + rows > MAX_LANE_ROWS) break;
      visibleRows += rows;
      visLanes++;
    }
    const hiddenEntries = lanes.slice(visLanes).flat();
    const laneTops = [];
    let stackTop = 0;
    for (let l = 0; l < visLanes; l++) {
      laneTops[l] = stackTop;
      stackTop += laneRows(l) * LANE_H + LANE_GAP;
    }

    for (let l = 0; l < visLanes; l++) {
      for (const { r, effStart, effEnd } of lanes[l]) {
        const color      = AppModules.calendario.calAccColor(r.accommodation_id);
        const statusCls  = r.status === 'pendente' ? 'cal-event-pending' : ['aguardar_pagamento', 'pre_reserva'].includes(r.status) ? 'cal-event-awaiting' : 'cal-event-confirmed';
        const col0       = week.findIndex(d => d.dateStr === effStart); // 0-indexed
        const col1       = week.findIndex(d => d.dateStr === effEnd);   // 0-indexed
        const startsHere = r.check_in  >= weekStart;
        const endsHere   = r.check_out <= weekEnd;
        const markCls = AppModules.calendario.calTaskMarkCls(r, { start: startsHere, end: endsHere });
        const sameDay    = col0 === col1 && startsHere && endsHere;
        // Bar starts at midpoint of check-in column, ends at midpoint of check-out column.
        // For same-day bookings fall back to a full column.
        const leftPct  = sameDay ? col0 / 7 * 100 : (startsHere ? (col0 + 0.5) / 7 * 100 : 0);
        const rightPct = sameDay ? (col0 + 1) / 7 * 100 : (endsHere ? (col1 + 0.5) / 7 * 100 : 100);
        const widthPct = rightPct - leftPct;
        const roundCls   = (startsHere ? 'cal-span-round-left ' : '') + (endsHere ? 'cal-span-round-right' : '');
        const borderLeft = startsHere ? `3px solid ${color}` : '3px solid transparent';
        const topPx      = laneTops[l];
        const suiteInfos = AppModules.calendario.calReservationSuiteInfo(r);
        const isMulti    = suiteInfos.length > 1;
        const barH       = Math.min(suiteInfos.length, MAX_SUITE_ROWS) * LANE_H;
        const firstName  = AppModules.core.escapeHtml(r.guest_name.split(' ')[0]);
        const inner      = isMulti
          ? suiteInfos.slice(0, MAX_SUITE_ROWS).map((s, idx) => {
              const rowBorder = startsHere ? `3px solid ${s.color}` : '3px solid transparent';
              return `<div class="cal-span-row" style="top:${idx * LANE_H}px;height:${LANE_H}px;background:${s.color}${AppModules.calendario.CAL.alpha.gridFill};color:${s.color};border-left:${rowBorder};">
                <span class="cal-span-text">${firstName} · ${AppModules.core.escapeHtml(s.name.replace('Suite ',''))}</span>
              </div>`;
            }).join('')
          : `<span class="cal-span-text">${firstName} · ${AppModules.core.escapeHtml(r.accommodation_name.replace('Suite ',''))}</span>`;
        eventHtml += `<div class="cal-event-span ${statusCls}${markCls} ${roundCls}${isMulti ? ' cal-event-multi' : ''}"
          style="left:${leftPct.toFixed(2)}%;width:${widthPct.toFixed(2)}%;top:${topPx}px;height:${barH}px;${isMulti ? '' : `background:${color}${AppModules.calendario.CAL.alpha.gridFill};color:${color};border-left:${borderLeft};`}"
          ${AppActions.attrs("click", "mes-agenda-stop-propagation-eb43f3e", [String((r.id) ?? '')])}
          title="${AppModules.core.escapeHtml(r.guest_name)} — ${AppModules.core.escapeHtml(suiteInfos.map(s => s.name).join(' + '))}">
          ${inner}
        </div>`;
      }
    }

    const overflowTop = stackTop;
    const overflowHtml = week.map((day, col) => {
      if (day.otherMonth) return '';
      const hiddenCount = hiddenEntries.filter(({ r }) => r.check_in <= day.dateStr && r.check_out >= day.dateStr).length;
      if (!hiddenCount) return '';
      const label = `Mostrar ${hiddenCount} reserva${hiddenCount !== 1 ? 's' : ''} em ${day.dateStr}`;
      return `<button type="button" class="cal-overflow-btn" style="left:${(col / 7 * 100).toFixed(2)}%;width:${(100 / 7).toFixed(2)}%;top:${overflowTop}px;" aria-label="${label}" ${AppActions.attrs("click", "mes-agenda-open-overflow-87a42f1", [day.dateStr])}>+ ${hiddenCount} mais</button>`;
    }).join('');
    const containerH = stackTop + (hiddenEntries.length ? LANE_H + LANE_GAP : 0);
    const clickOverlays = week.map((day, col) =>
      day.otherMonth ? '' : `<div class="cal-day-click-area" style="left:${(col/7*100).toFixed(2)}%;width:${(100/7).toFixed(2)}%;" ${dayClickAttr(day)}></div>`
    ).join('');
    const eventsRow  = `<div class="cal-week-events" style="height:${containerH}px;">${clickOverlays}${eventHtml}${overflowHtml}</div>`;
    const colSeps    = [1,2,3,4,5,6].map(i => `<div class="cal-col-sep" style="left:calc(${i}*100%/7)"></div>`).join('');
    // Coluna de hoje: um fundo do topo ao fundo da semana (dia + barras).
    const todayCol   = week.findIndex(day => day.isToday && !day.otherMonth);
    const todayBg    = todayCol < 0 ? '' : `<div class="cal-today-col" style="left:calc(${todayCol}*100%/7);width:calc(100%/7)" aria-hidden="true"></div>`;
    weeksHtml.push(`<div class="cal-week">${todayBg}${colSeps}<div class="cal-week-days">${dayCells}</div>${eventsRow}</div>`);
  }

  grid.innerHTML = weeksHtml.join('');

  const emptyBox = document.getElementById('cal-grid-empty');
  if (emptyBox) {
    emptyBox.innerHTML = visReservas.length ? '' : AppModules.core.emptyStateHtml(
      '📅', 'Sem reservas neste mês', 'Nenhuma reserva visível com estes filtros.', { inline: true }
    );
  }

  renderCalendarAgenda(monthDays, filters);
  AppModules.calendario.renderCalLandscape(allDays, filters);
}

function closeCalendarOverflow() {
  AppUI.closeDialog('calendar-overflow-modal');
}

function openCalendarOverflow(dateStr) {
  const filters = AppModules.calendario.getCalendarFilters();
  const reservations = AppModules.calendario.calendarReservas
    .filter(r => AppModules.calendario.reservationMatchesCalendarFilters(r, filters))
    .filter(r => r.check_in <= dateStr && r.check_out >= dateStr)
    .sort((a, b) => a.check_in.localeCompare(b.check_in) || a.guest_name.localeCompare(b.guest_name));
  const dateLabel = new Date(`${dateStr}T12:00:00`).toLocaleDateString('pt-PT', {
    weekday: 'long', day: '2-digit', month: 'long', year: 'numeric',
  });
  // Janela única da aplicação (AppUI.openDialog): foco, Escape e fecho iguais
  // às restantes.
  AppUI.openDialog({
    id: 'calendar-overflow-modal',
    title: 'Reservas do dia',
    className: 'calendar-overflow-dialog',
    body: `<p class="calendar-overflow-date">${AppModules.core.escapeHtml(dateLabel)}</p>
    <div class="calendar-overflow-list">
      ${reservations.map(r => `<button type="button" class="calendar-overflow-item" ${AppActions.attrs("click", "mes-agenda-open-overflow-reservation-b4219da", [String(r.id)])}>
        <span class="calendar-overflow-dot" style="background:${AppModules.calendario.calAccColor(r.accommodation_id)}"></span>
        <span><strong>${AppModules.core.escapeHtml(r.guest_name || 'Reserva')}</strong><small>${AppModules.core.escapeHtml(r.accommodation_name || 'Alojamento')} · ${AppModules.core.escapeHtml(r.status ? window.ReservationStatus.label(r.status) : '—')}</small></span>
      </button>`).join('')}
    </div>`,
  });
}

function openOverflowReservation(id) {
  closeCalendarOverflow();
  AppModules.reservas.showDetail(id);
}

function selectAgendaDate(dateStr) {
  calAgendaSelectedDate = dateStr;
  AppModules.calendario.drawCal();
  document.querySelector(`[data-agenda-date="${dateStr}"]`)?.focus({ preventScroll: true });
}

// Dia escolhido na agenda: fica no mês visível (hoje, se for este mês).
function normalizeAgendaSelection(monthDays) {
  if (!monthDays.includes(calAgendaSelectedDate)) {
    const today = window.ReservationDates.localIso(new Date());
    calAgendaSelectedDate = monthDays.includes(today) ? today : monthDays[0];
  }
  return calAgendaSelectedDate;
}

// ── V2: painel do dia ao lado do mês (ecrã grande) ──
// A mesma agenda do telemóvel (#calendar-agenda-mobile) fica à direita da
// grelha; o botão da barra recolhe-a para o lado e a escolha fica guardada
// neste aparelho. Com o painel à vista, tocar num dia mostra-o no painel; a
// nova reserva desse dia abre pelo botão do painel. Na V1 o painel não aparece
// e tocar num dia continua a abrir a nova reserva.
const DAY_PANEL_KEY = 'sp-cal-painel-dia';
let dayPanelClosed = (() => { try { return localStorage.getItem(DAY_PANEL_KEY) === 'fechado'; } catch { return false; } })();

function applyDayPanel() {
  document.querySelector('#view-calendario .section-card-calendar')?.classList.toggle('cal-day-panel-closed', dayPanelClosed);
  const button = document.getElementById('cal-day-panel-toggle');
  if (!button) return;
  button.setAttribute('aria-pressed', String(!dayPanelClosed));
  button.title = dayPanelClosed ? 'Mostrar o painel do dia' : 'Recolher o painel do dia';
}

function toggleDayPanel() {
  dayPanelClosed = !dayPanelClosed;
  try { localStorage.setItem(DAY_PANEL_KEY, dayPanelClosed ? 'fechado' : 'aberto'); } catch { /* Vale só nesta página. */ }
  applyDayPanel();
}

function dayPanelShown() {
  const agenda = document.getElementById('calendar-agenda-mobile');
  return Boolean(document.documentElement.dataset.look && agenda && agenda.getClientRects().length
    && window.matchMedia('(min-width: 901px)').matches);
}

function pickCalendarDay(dateStr) {
  // A equipa não cria reservas: sem painel, tocar num dia não faz nada.
  if (dayPanelShown()) selectAgendaDate(dateStr);
  else if (AppModules.core.canManage()) AppModules.reservas.openModalFromCalendar(dateStr);
}

function renderCalendarAgenda(monthDays, filters = AppModules.calendario.getCalendarFilters(), targetId = 'calendar-agenda-mobile') {
  const agenda = document.getElementById(targetId);
  if (!agenda || !monthDays.length) return;
  const esc = AppModules.core.escapeHtml;
  const selected = normalizeAgendaSelection(monthDays);
  const reservations = AppModules.calendario.calendarReservas
    .filter(r => AppModules.calendario.reservationMatchesCalendarFilters(r, filters));
  const dayReservations = reservations.filter(r => r.check_in <= selected && r.check_out >= selected)
    .sort((a, b) => a.check_in.localeCompare(b.check_in) || (a.guest_name || '').localeCompare(b.guest_name || ''));
  const counts = [
    ['Check-ins', dayReservations.filter(r => r.check_in === selected).length],
    ['Estadias', dayReservations.filter(r => r.check_in < selected && r.check_out > selected).length],
    ['Check-outs', dayReservations.filter(r => r.check_out === selected).length],
  ];
  agenda.innerHTML = AppModules.core.monthAgendaHtml({
    days: monthDays,
    selected,
    dayAttrs: date => AppActions.attrs('click', 'mes-agenda-select-date', [date]),
    info: date => {
      const count = reservations.filter(r => r.check_in <= date && r.check_out >= date).length;
      const label = new Date(`${date}T12:00:00`).toLocaleDateString('pt-PT', { day: 'numeric', month: 'long', year: 'numeric' });
      return { label: `${label}, ${count} reserva${count === 1 ? '' : 's'}`, dots: count ? ['currentColor'] : [] };
    },
    summary: counts,
    headingActions: !AppModules.core.canManage() ? '' : `<button type="button" class="btn btn-ghost btn-sm agenda-day-new" ${AppActions.attrs('click', 'mes-agenda-new-for-day', [selected])}>${AppModules.core.lcIcon('plus', 14)} Nova reserva</button>`,
    listHtml: dayReservations.map(r => {
        const suites = AppModules.calendario.calReservationSuiteInfo(r);
        const taskMarks = AppModules.calendario.calTaskMarkLabels(r);
        const marker = r.check_in === selected && r.check_out === selected ? 'Check-in e check-out' : r.check_in === selected ? 'Check-in' : r.check_out === selected ? 'Check-out' : 'Estadia';
        const nights = Number(r.nights) || Math.round((new Date(`${r.check_out}T12:00:00Z`) - new Date(`${r.check_in}T12:00:00Z`)) / 86400000);
        const adults = r.num_adults == null ? `${Number(r.num_guests) || 1} hóspedes` : `${Number(r.num_adults)} adulto${Number(r.num_adults) === 1 ? '' : 's'}`;
        const children = Number(r.num_children) ? ` · ${Number(r.num_children)} criança${Number(r.num_children) === 1 ? '' : 's'}` : '';
        return `<button type="button" class="agenda-reservation" style="--agenda-color:${suites[0].color}" ${AppActions.attrs('click', 'mes-agenda-show-detail-3d67b14', [String(r.id)])}>
          <span class="agenda-reservation-top"><span class="agenda-reservation-status">${esc(r.status ? window.ReservationStatus.label(r.status) : 'Reserva')}</span><span>${marker}</span></span>
          ${taskMarks.length ? `<span class="agenda-task-marks">${taskMarks.map(([kind, label]) => `<span class="agenda-task-mark agenda-task-mark-${kind}">${label}</span>`).join('')}</span>` : ''}
          <strong class="agenda-reservation-name">${esc(r.guest_name || 'Reserva')}</strong>
          <span class="agenda-reservation-suites">${esc(suites.map(suite => suite.name).join(' · '))}</span>
          <span class="agenda-reservation-meta">${AppModules.core.lcIcon('calendar-days', 16)} ${AppModules.calendario.shortDatePt(r.check_in)} – ${AppModules.calendario.shortDatePt(r.check_out)}</span>
          <span class="agenda-reservation-meta">${AppModules.core.lcIcon('moon', 16)} ${nights} noite${nights === 1 ? '' : 's'}</span>
          <span class="agenda-reservation-meta">${AppModules.core.lcIcon('users', 16)} ${adults}${children}</span>
        </button>`;
      }).join('') + (AppModules.bloqueios.dayBlocksHtml?.(selected, filters.suite) || ''),
    emptyText: 'Sem reservas visíveis neste dia.',
  });
  if (window.lucide) lucide.createIcons();
}

// ── TELEMÓVEL EM PAISAGEM: grelha mensal dedicada a ecrã inteiro ──
// Chamada a partir de renderCal() com os dias já calculados (allDays),
// evita repetir a matemática do mês. Só tem efeito visual dentro do
// media query de paisagem (ver mobile.css) — em qualquer outra
// orientação/largura fica escondida, por isso é barato renderizar sempre.

AppActions.register({
  "mes-agenda-select-date": (el, event, args) => { selectAgendaDate(args[0]) },
  "mes-agenda-show-detail-3d67b14": (el, event, args) => { AppModules.reservas.showDetail(args[0]) },
  "mes-agenda-stop-propagation-eb43f3e": (el, event, args) => { event.stopPropagation();AppModules.reservas.showDetail(args[0]) },
  "mes-agenda-open-overflow-87a42f1": (el, event, args) => { event.stopPropagation();openCalendarOverflow(args[0]) },
  "mes-agenda-open-overflow-reservation-b4219da": (el, event, args) => { openOverflowReservation(args[0]) },
  "mes-agenda-open-modal-from-calendar-76a36bf": (el, event, args) => { pickCalendarDay(args[0]) },
  "mes-agenda-new-for-day": (el, event, args) => { AppModules.reservas.openModalFromCalendar(args[0]) },
  "mes-agenda-toggle-day-panel": () => { toggleDayPanel() },
  "mes-agenda-open-block-from-calendar-969183d": (el, event, args) => {
    // Com o painel do dia à vista, é lá que se veem os bloqueios importados.
    if (dayPanelShown() && AppModules.bloqueios.hasImportedBlockOn(args[0], args[1])) selectAgendaDate(args[0]);
    else AppModules.bloqueios.openBlockFromCalendar(args[0], args[1]);
  },
}, "click");

})();
