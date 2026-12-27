// Estado privado; interface partilhada em AppModules.core.
(() => {
AppModules.define('core', {
  normalizeIsoDateValue: { get: () => normalizeIsoDateValue },
  formatDateForStandardInput: { get: () => formatDateForStandardInput },
  apiDelete: { get: () => apiDelete },
  apiGet: { get: () => apiGet },
  apiPost: { get: () => apiPost },
  apiPut: { get: () => apiPut },
  apiRequest: { get: () => apiRequest },
  appBuild: { get: () => appBuild },
  appUpdateAvailable: { get: () => appUpdateAvailable },
  badgeEstado: { get: () => badgeEstado },
  badgePagamento: { get: () => badgePagamento },
  badgePrecheckin: { get: () => badgePrecheckin },
  cancelApiRequests: { get: () => cancelApiRequests },
  confirmPriceChange: { get: () => confirmPriceChange },
  escapeHtml: { get: () => escapeHtml },
  initials: { get: () => initials },
  flagHtml: { get: () => flagHtml },
  formatDate: { get: () => formatDate },
  formatEUR: { get: () => formatEUR },
  hideOperationProgress: { get: () => hideOperationProgress },
  imageUrlToDataUrl: { get: () => imageUrlToDataUrl },
  confirmar: { get: () => confirmar },
  lcIcon: { get: () => lcIcon },
  realEmail: { get: () => realEmail },
  mediaThumb: { get: () => mediaThumb },
  coverSrc: { get: () => coverSrc },
  coverImg: { get: () => coverImg },
  coverImgAttrs: { get: () => coverImgAttrs },
  coverPosition: { get: () => coverPosition },
  logoMarkSrc: { get: () => logoMarkSrc },
  putReservationConfirmingTotal: { get: () => putReservationConfirmingTotal },
  safeMediaUrl: { get: () => safeMediaUrl },
  showOperationProgress: { get: () => showOperationProgress },
  toast: { get: () => toast },
  checkImageFiles: { get: () => checkImageFiles },
  showUploadAlert: { get: () => showUploadAlert },
  updateOperationProgress: { get: () => updateOperationProgress },
});

const activeApiRequests = new Set();
function cancelApiRequests() {
  activeApiRequests.forEach(controller => controller.abort());
  activeApiRequests.clear();
}
// ── API ──
async function apiRequest(path, options = {}, config = {}) {
  // O separador que faz o pedido (live.js): as suas alterações não lhe recarregam o ecrã.
  const headers = { ...(AppModules.core.liveClientId ? { 'X-Client-Id': AppModules.core.liveClientId } : {}), ...(options.headers || {}) };
  const request = {
    credentials: 'include',
    ...options,
    headers
  };

  const controller = new AbortController();
  activeApiRequests.add(controller);
  const abort = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener('abort', abort, { once: true });
  const timeout = setTimeout(abort, config.timeoutMs || 30000);
  try {
    const res = await fetch(AppModules.core.API_BASE + path, { ...request, signal: controller.signal });
    noteAppBuild(res.headers?.get?.('X-App-Build'));
    let payload = null;
    try { payload = await res.json(); } catch (error) {
      if (controller.signal.aborted) throw error;
      if (res.ok) throw new Error('O servidor devolveu uma resposta inválida.');
    }
    controller.signal.throwIfAborted();

    if (res.status === 401 && !config.skipAuthRedirect && typeof AppModules.core.handleUnauthorized === 'function') {
      AppModules.core.handleUnauthorized();
    }
    // Sessão só da consola da plataforma: a app de alojamento não a serve.
    if (res.status === 403 && payload?.platform_only && typeof AppModules.core.handlePlatformOnly === 'function') {
      AppModules.core.handlePlatformOnly();
    }
    if (!res.ok) {
      const err = new Error(payload?.error || `HTTP ${res.status}`);
      err.status = res.status;
      err.payload = payload;
      throw err;
    }
    return payload;
  } finally {
    clearTimeout(timeout);
    activeApiRequests.delete(controller);
    options.signal?.removeEventListener('abort', abort);
  }
}

// ── Nova versão publicada durante a sessão ──
// O servidor envia a impressão digital do frontend em cada resposta. Se mudar,
// esta página tem o núcleo antigo em memória e os módulos que ainda faltam já
// seriam da versão nova: avisa e, ao abrir uma secção ainda não carregada,
// recarrega em vez de misturar versões (ver ensureFeature em features.js).
let appBuild = null;
let appUpdateAvailable = false;
function noteAppBuild(value) {
  if (!value) return;
  if (!appBuild) { appBuild = value; return; }
  if (value === appBuild || appUpdateAvailable) return;
  appUpdateAvailable = true;
  showAppUpdateBanner();
}
function showAppUpdateBanner() {
  if (document.getElementById('app-update-banner')) return;
  const banner = document.createElement('div');
  banner.id = 'app-update-banner';
  banner.className = 'app-update-banner';
  banner.setAttribute('role', 'status');
  banner.innerHTML = '<span>Está disponível uma versão nova da aplicação.</span> <button type="button" class="btn btn-primary btn-sm">Recarregar</button>';
  banner.querySelector('button').addEventListener('click', () => location.reload());
  document.body.appendChild(banner);
}

async function apiGet(path, config) {
  return apiRequest(path, {}, config);
}

async function apiPost(path, body, config) {
  return apiRequest(path, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, config);
}

async function apiPut(path, body, config) {
  return apiRequest(path, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  }, config);
}

async function apiDelete(path, config, body) {
  return apiRequest(path, { method: 'DELETE', ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }) }, config);
}

// ── Confirmação de alteração de valores da estadia ──
// Mostra o padrão do calendário dinâmico vs o novo valor, e avisa se a reserva
// já tinha sido editada manualmente. Devolve Promise<boolean>.
function confirmPriceChange({ standardTotal, newTotal, editedAt = null, editedByName = null,
  title = 'Alterar valores da estadia?', intro = 'O novo valor difere do preço padrão do calendário dinâmico.',
  standardLabel = 'Padrão (calendário dinâmico)' }) {
  return new Promise(resolve => {
    const fmt = v => `${ReservationMoney.format(v)}`;
    const diff = Number(newTotal) - Number(standardTotal);
    const esc = escapeHtml;
    const reference = standardLabel === 'Padrão (calendário dinâmico)' ? 'ao padrão' : 'ao total atual';
    const diffLine = Math.abs(diff) > 0.005
      ? (diff < 0
        ? `<span style="color:#0f9d58;font-weight:600;">Desconto de ${fmt(Math.abs(diff))} face ${reference}</span>`
        : `<span style="color:#e8710a;font-weight:600;">Acréscimo de ${fmt(diff)} face ${reference}</span>`)
      : '';
    const editedWarn = editedAt ? `
      <div style="background:#fdf3e2;border:1px solid #f0d9a8;border-radius:8px;padding:10px 12px;font-size:12.5px;color:#8a6d1d;">
        ⚠️ Esta reserva já foi editada manualmente em ${window.ReservationDates.formatDateTime(editedAt, 'date')}${editedByName ? ` por ${esc(editedByName)}` : ''}.
      </div>` : '';

    let confirmed = false;
    const overlay = AppUI.openDialog({
      title: esc(title),
      body: `
        <p>${esc(intro)}</p>
        <div style="display:flex;flex-direction:column;gap:8px;font-size:13.5px;">
          <div style="display:flex;justify-content:space-between;color:var(--cinza);">
            <span>${esc(standardLabel)}</span><span style="font-size:12.5px;">${fmt(standardTotal)}</span>
          </div>
          <div style="display:flex;justify-content:space-between;font-weight:700;color:var(--azul);">
            <span>Novo total</span><span>${fmt(newTotal)}</span>
          </div>
          ${diffLine ? `<div style="font-size:12.5px;">${diffLine}</div>` : ''}
        </div>
        ${editedWarn}`,
      footer: `
        <button type="button" class="btn btn-ghost" data-pc-cancel data-dialog-close>Cancelar</button>
        <button type="button" class="btn btn-primary" data-pc-confirm>Confirmar alteração</button>`,
      onClose: () => resolve(confirmed),
    });
    overlay.querySelector('[data-pc-confirm]').onclick = () => { confirmed = true; AppUI.closeDialog(overlay); };
  });
}

// Alterações à reserva fora do assistente (arrastar no calendário, adicionar
// hóspede). Numa reserva com o preço editado à mão (ou com voucher que deixa
// de valer) o servidor não recalcula o total sem confirmação: mostra o total
// atual e o novo e grava com o total confirmado. Devolve null se cancelar.
const TOTAL_CONFIRMATION_CODES = new Set(['total_confirmation', 'voucher_min_nights', 'voucher_accommodation']);
async function putReservationConfirmingTotal(id, body, currentTotal) {
  try {
    return await apiPut(`/api/reservations/${id}`, body);
  } catch (error) {
    const payload = error?.payload;
    if (error?.status !== 409 || !TOTAL_CONFIRMATION_CODES.has(payload?.code) || payload?.details?.total_amount == null) throw error;
    const ok = await confirmPriceChange({
      title: 'Confirmar o novo total?', intro: payload.error,
      standardLabel: 'Total atual', standardTotal: Number(currentTotal) || 0, newTotal: payload.details.total_amount,
    });
    if (!ok) return null;
    return apiPut(`/api/reservations/${id}`, { ...body, total_amount: payload.details.total_amount });
  }
}

// Returns the email only if it's a real one (not an internal placeholder)
function realEmail(e) {
  if (!e) return null;
  return /@(reserva|sem-email)\.local$/i.test(e) ? null : e;
}

// Descarrega uma imagem (mesma origem, com cookies) e devolve como data URL —
// usado para embutir imagens (capas, logótipo) em PDFs gerados no cliente.
async function imageUrlToDataUrl(url) {
  if (!url) return null;
  try {
    const res = await fetch(url, { credentials: 'include' });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise(resolve => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

// ── FORMAT ──
function formatDate(s) {
  return window.ReservationDates?.formatShortPtDate(s) || '—';
}

// Rótulos e classes em js/domain/reservation-status.js (iguais em todos os ecrãs).
// Iniciais de um nome para os avatares («Beatriz Pinto» → «BP»).
function initials(name) {
  return String(name || '?').trim().split(/\s+/).slice(0, 2).map(part => part[0] || '').join('').toUpperCase() || '?';
}

function badgeEstado(e) {
  const S = window.ReservationStatus;
  return `<span class="badge ${S.badge(e)}">${escapeHtml(S.label(e))}</span>`;
}

function badgePagamento(p) {
  const S = window.ReservationStatus;
  return `<span class="badge ${S.paymentBadge(p)}">${escapeHtml(S.paymentLabel(p))}</span>`;
}

function badgePrecheckin(p) {
  const S = window.ReservationStatus;
  return `<span class="badge ${S.precheckinBadge(p)}">${escapeHtml(S.precheckinLabel(p))}</span>`;
}

// `abrir`: põe «Abrir» no aviso (o que se acabou de criar); com ele, o aviso
// fica mais tempo.
function toast(msg, type = 'info', dur = 3500, abrir = null) {
  const c = document.getElementById('toast-container');
  const t = document.createElement('div');
  t.className = 'toast ' + type;
  const text = document.createElement('span');
  text.className = 'toast-msg';
  text.textContent = msg;
  t.appendChild(text);
  if (abrir) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toast-action';
    btn.textContent = 'Abrir';
    btn.addEventListener('click', () => { t.remove(); abrir(); });
    t.appendChild(btn);
    dur = Math.max(dur, 7000);
  }
  c.appendChild(t);
  setTimeout(() => {
    t.style.opacity = '0';
    t.style.transform = 'translateX(60px)';
    t.style.transition = 'all .3s';
    setTimeout(() => t.remove(), 300);
  }, dur);
}

// Confirmar: V2 numa janela (v2/janelas.js), V1 com confirm().
function confirmar(message, opts) {
  return document.documentElement.dataset.look && AppModules.v2.confirmar ? AppModules.v2.confirmar(message, opts) : Promise.resolve(window.confirm(message));
}

function lcIcon(name, size = 14) {
  return `<i data-lucide="${name}" style="width:${size}px;height:${size}px;"></i>`;
}

function showOperationProgress(title = 'A processar...', detail = 'A preparar...', percent = 5) {
  const wrap = document.getElementById('operation-progress');
  if (!wrap) return;
  wrap.hidden = false;
  updateOperationProgress(percent, detail, title);
}

function updateOperationProgress(percent = 0, detail = '', title = '') {
  const wrap = document.getElementById('operation-progress');
  if (!wrap) return;
  const pct = Math.max(0, Math.min(100, Math.round(Number(percent) || 0)));
  const titleEl = document.getElementById('operation-progress-title');
  const percentEl = document.getElementById('operation-progress-percent');
  const detailEl = document.getElementById('operation-progress-detail');
  const bar = document.getElementById('operation-progress-bar');
  if (title && titleEl) titleEl.textContent = title;
  if (percentEl) percentEl.textContent = `${pct}%`;
  if (detailEl) detailEl.textContent = detail || '';
  if (bar) bar.style.width = `${pct}%`;
}

function hideOperationProgress(delay = 450) {
  const wrap = document.getElementById('operation-progress');
  if (!wrap) return;
  setTimeout(() => {
    wrap.hidden = true;
    updateOperationProgress(0, 'A preparar...');
  }, delay);
}

async function runWithOperationProgress(title, steps, work) {
  showOperationProgress(title, steps?.[0]?.detail || 'A preparar...', steps?.[0]?.percent || 5);
  try {
    const setProgress = (percent, detail) => updateOperationProgress(percent, detail, title);
    const result = await work(setProgress);
    updateOperationProgress(100, 'Concluído.', title);
    return result;
  } finally {
    hideOperationProgress();
  }
}


// ── Carregamento de imagens: validação e aviso visível junto da zona ──
// Mesmos tipos e limite que o servidor (accommodationMediaController: JPEG, PNG,
// GIF, WebP e AVIF; o corpo do pedido aceita até 15 MB, a app limita a 5 MB).
const IMAGE_UPLOAD_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/webp', 'image/avif'];
const IMAGE_UPLOAD_EXT = /\.(jpe?g|png|gif|webp|avif)$/i;
const IMAGE_UPLOAD_MAX = 5 * 1024 * 1024;
function checkImageFiles(files) {
  const ok = [], errors = [];
  for (const f of Array.from(files || [])) {
    const typeOk = f.type ? IMAGE_UPLOAD_TYPES.includes(f.type) : IMAGE_UPLOAD_EXT.test(f.name);
    if (!typeOk) errors.push(`${f.name} — ficheiro não compatível: só JPG, PNG, GIF, WebP ou AVIF`);
    else if (f.size > IMAGE_UPLOAD_MAX) errors.push(`${f.name} — tamanho superior a 5 MB (${(f.size / 1048576).toFixed(1).replace('.', ',')} MB)`);
    else ok.push(f);
  }
  return { ok, errors };
}
// Mostra (ou limpa, com a lista vazia) um aviso role="alert" logo a seguir à zona.
function showUploadAlert(anchor, errors) {
  if (!anchor) return;
  let box = anchor.nextElementSibling?.classList.contains('upload-alert') ? anchor.nextElementSibling : null;
  if (!errors?.length) { box?.remove(); return; }
  if (!box) {
    box = document.createElement('div');
    box.className = 'upload-alert';
    box.setAttribute('role', 'alert');
    anchor.insertAdjacentElement('afterend', box);
  }
  const head = errors.length > 1 ? `<strong>${errors.length} ficheiros não foram carregados</strong>` : '';
  box.innerHTML = `${head}<ul>${errors.map(e => `<li>${escapeHtml(e)}</li>`).join('')}</ul>
    <button type="button" class="upload-alert-x" aria-label="Fechar aviso">×</button>`;
  box.querySelector('.upload-alert-x').addEventListener('click', () => box.remove());
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, ch => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;'
  }[ch]));
}

// URLs colocados em atributos ou estilos têm um contexto diferente de texto
// HTML. Aceitamos apenas recursos HTTP(S) e caminhos da própria aplicação;
// a função de escape continua a ser necessária ao inserir o resultado num
// template literal.
function safeMediaUrl(value) {
  const raw = String(value ?? '').trim();
  if (!raw) return '';
  try {
    const base = globalThis.location?.origin || 'http://localhost';
    const parsed = new URL(raw, base);
    if (!['http:', 'https:'].includes(parsed.protocol)) return '';
    if (raw.startsWith('/') && !raw.startsWith('//')) return `${parsed.pathname}${parsed.search}${parsed.hash}`;
    return parsed.href;
  } catch {
    return '';
  }
}

// Pede ao servidor uma miniatura (`?w=`) em vez da foto original, que pode
// ter vários MB. Só para fotos carregadas na própria aplicação; URLs externos
// e de outras origens ficam como estão. O servidor só gera as larguras de
// THUMB_WIDTHS (imageOptimizer.js): pede-se a primeira que chega à pedida.
const THUMB_WIDTHS = [160, 480, 1024, 1600, 2048];
function mediaThumb(value, width) {
  const safe = safeMediaUrl(value);
  if (!safe) return '';
  try {
    const origin = globalThis.location?.origin || 'http://localhost';
    const parsed = new URL(safe, origin);
    if (parsed.origin !== origin || !/^\/uploads\/[^/]+$/.test(parsed.pathname)) return safe;
    parsed.searchParams.set('w', String(THUMB_WIDTHS.find(w => w >= width) || THUMB_WIDTHS.at(-1)));
    return safe.startsWith('/') ? `${parsed.pathname}${parsed.search}` : parsed.href;
  } catch {
    return safe;
  }
}

// Capa de um alojamento no formato certo para cada sítio (PENDENTES, ponto 15):
// `square` nas listas e miniaturas, `banner` no cabeçalho da ficha,
// `landscape` nos cartões grandes. O servidor recorta o original segundo o
// ponto principal ou o retângulo afinado à mão (`?crop=`); capas externas
// (URL) ficam como estão.
const LOCAL_UPLOAD = /^\/uploads\/[A-Za-z0-9_.-]+$/;
function coverSrc(a, format, width) {
  const url = a?.cover_image;
  if (!url || !safeMediaUrl(url)) return '';
  if (!LOCAL_UPLOAD.test(url) || !globalThis.ImageCrops) return mediaThumb(url.startsWith('http') ? url : (AppModules.core.API_BASE || '') + url, width);
  const C = globalThis.ImageCrops;
  const v = C.version(C.parse(a.cover_focal), C.parse(a.cover_crops)?.[format] || null);
  return mediaThumb(`${AppModules.core.API_BASE || ''}${url}?crop=${format}&a=${encodeURIComponent(a.id || '')}&v=${v}`, width);
}

// Capa com `srcset` (domain/responsive-image.js): só as larguras que o recorte
// tem (a partir de `cover_size`; sem ele, todas) e `sizes` do sítio onde cabe.
// Devolve { src, srcset, sizes } (vazios sem capa).
function coverImg(a, format, sizes) {
  const url = a?.cover_image;
  if (!url || !safeMediaUrl(url)) return { src: '', srcset: '', sizes: '' };
  const RI = globalThis.ResponsiveImage;
  if (!RI || !LOCAL_UPLOAD.test(url) || !globalThis.ImageCrops) return { src: coverSrc(a, format, 1024), srcset: '', sizes: '' };
  const C = globalThis.ImageCrops;
  const v = C.version(C.parse(a.cover_focal), C.parse(a.cover_crops)?.[format] || null);
  const base = `${AppModules.core.API_BASE || ''}${url}?crop=${format}&a=${encodeURIComponent(a.id || '')}&v=${v}`;
  return RI.build(base, { sizes, maxWidth: RI.coverWidth(format, a.cover_size, a.cover_focal, a.cover_crops) });
}
// Os mesmos valores como atributos de <img> (escapados).
function coverImgAttrs(a, format, sizes) {
  const r = coverImg(a, format, sizes);
  return r.src ? `src="${escapeHtml(r.src)}"${r.srcset ? ` srcset="${escapeHtml(r.srcset)}" sizes="${escapeHtml(r.sizes)}"` : ''}` : '';
}

// `object-position` do ponto principal dentro do recorte (para quando a caixa
// ainda corta mais do que o formato).
function coverPosition(a, format) {
  const C = globalThis.ImageCrops;
  if (!C) return '50% 50%';
  const size = C.parse(a?.cover_size);
  const rect = format && size?.w ? C.effectiveCrop(format, size.w, size.h, a.cover_focal, a.cover_crops) : null;
  return C.focalPosition(a?.cover_focal, rect);
}

// Barra lateral recolhida: o recorte quadrado do logótipo, se houver.
function logoMarkSrc(a, width = 160) {
  const url = a?.logo_url;
  const square = globalThis.ImageCrops?.parse(a?.logo_square_crop);
  if (!url || !LOCAL_UPLOAD.test(url) || !square) return '';
  return `${AppModules.core.API_BASE || ''}${url}?crop=mark&w=${width}&v=${globalThis.ImageCrops.version(square)}`;
}

// Um argumento de evento HTML precisa de duas codificações: literal JavaScript
// e atributo HTML. escapeHtml, por si só, não protege as aspas após o parsing.
function inlineArg(value) {
  return escapeHtml(JSON.stringify(String(value ?? '')));
}

// Montante em euros, no formato de js/domain/money.js («1 234,56 €»).
function formatEUR(value) {
  return ReservationMoney.format(value || 0);
}

/* ═══════════════════════════════════════════════════════════════
   Bandeiras de país — SVG via flag-icons (css/vendor/flag-icons-7.5.0/flag-icons.min.css).
   Substitui os emoji de bandeira (regional indicators), que o Windows
   não desenha (mostra "PT", "GB"...). Recebe um código ISO 3166-1
   alpha-2; devolve um <span class="fi fi-xx"> ou um globo de fallback.
   NOTA: não funciona dentro de <option> (elemento nativo, sem HTML) —
   aí mantém-se o emoji.
═══════════════════════════════════════════════════════════════ */
// O CSS das bandeiras (~57 KB) só se descarrega quando aparece a primeira:
// o arranque não precisa dele. As páginas públicas carregam-no no <head>.
let flagStylesLoaded = false;
function ensureFlagStyles() {
  if (flagStylesLoaded || typeof document === 'undefined') return;
  flagStylesLoaded = true;
  if (document.querySelector('link[href*="flag-icons"]')) return;
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = '/css/vendor/flag-icons-7.5.0/flag-icons.min.css';
  document.head.append(link);
}

function flagHtml(code, opts = {}) {
  const size = opts.size || 20;
  const extra = opts.className ? ' ' + opts.className : '';
  const cc = String(code || '').trim().toLowerCase();
  const h = Math.round(size * 0.75);
  if (!/^[a-z]{2}$/.test(cc)) {
    return `<span class="flag-fallback${extra}" role="img" aria-label="País desconhecido" title="${opts.title || ''}" style="width:${size}px;height:${h}px;font-size:${Math.round(size * 0.7)}px;">🌐</span>`;
  }
  const label = opts.title || cc.toUpperCase();
  ensureFlagStyles();
  return `<span class="fi fi-${cc}${extra}" role="img" aria-label="${label}" title="${label}" style="width:${size}px;height:${h}px;"></span>`;
}

// type=date exige ISO; as máscaras de texto usam formatPtDate separadamente.
function normalizeIsoDateValue(value) {
  return window.ReservationDates?.normalizeIsoDate(value) || '';
}
function formatDateForStandardInput(value) {
  return normalizeIsoDateValue(value);
}

})();
