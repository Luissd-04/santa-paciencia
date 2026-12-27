// Estado privado; interface partilhada em AppModules.hospedes.
(() => {
AppModules.define('hospedes', {
  editingGuestId: { get: () => editingGuestId, set: value => { editingGuestId = value; } },
  guestOriginReservationId: { get: () => guestOriginReservationId, set: value => { guestOriginReservationId = value; } },
  getHospedesQuery: { get: () => getHospedesQuery },
  hospedes: { get: () => hospedes, set: value => { hospedes = value; } },
  hospedesPaged: { get: () => hospedesPaged },
  hospedesSortAsc: { get: () => hospedesSortAsc, set: value => { hospedesSortAsc = value; } },
  hospedesSortCol: { get: () => hospedesSortCol, set: value => { hospedesSortCol = value; } },
  applyViewDefault: { get: () => value => { hospedesViewMode = value === 'list' ? 'list' : 'cards'; AppModules.core.SS.set('hsp:mode', hospedesViewMode); } },
  hospedesViewMode: { get: () => hospedesViewMode, set: value => { hospedesViewMode = value; } },
});

let hospedes = [];
let hospedesViewMode = AppModules.core.SS.get('hsp:mode', 'cards');
let hospedesSortCol  = AppModules.core.SS.get('hsp:sort', 'name');
let hospedesSortAsc  = AppModules.core.SS.get('hsp:asc', true);
let editingGuestId = null;
// Reserva de onde se abriu a ficha (o "Voltar" regressa a ela); null = veio da lista.
let guestOriginReservationId = null;

const hospedesPaged = AppModules.core.createPagedCollection('/api/guests', state => {
  hospedes = state.rows;
  AppModules.hospedes.drawHospedes();
});

function getHospedesQuery() {
  const search = document.getElementById('hospedes-search')?.value.trim() || '';
  // V2: segmento dos filtros rápidos (features/hospedes/lista-v2.js).
  const segment = AppModules.hospedes.hospedesSegment?.() || '';
  // V2: as fichas da mesma pessoa numa linha.
  const group = AppModules.hospedes.hospedesGrouped?.() ? { group: '1' } : {};
  // Uma ordem guardada por quem gere (email, total gasto) não existe para a equipa.
  const sort = ['email', 'total_spent'].includes(hospedesSortCol) && !AppModules.core.canSeeIdentity() ? 'name' : hospedesSortCol;
  return { search, sort, direction: hospedesSortAsc ? 'asc' : 'desc', ...(segment ? { segment } : {}), ...group };
}

// Limpeza da funcionalidade ao sair ou trocar de organização.
AppModules.onReset('hospedes.js', () => {
  hospedes = [];
  editingGuestId = null;
  guestOriginReservationId = null;
  hospedesPaged.reset();
});

})();
