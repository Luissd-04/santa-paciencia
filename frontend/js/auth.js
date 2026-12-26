// Estado privado; interface partilhada em AppModules.core.
(() => {
AppModules.define('core', {
  boot: { get: () => boot },
  handlePlatformOnly: { get: () => handlePlatformOnly },
  handleUnauthorized: { get: () => handleUnauthorized },
  logout: { get: () => logout },
  loadSessions: { get: () => loadSessions },
  renderProfile: { get: () => renderProfile },
  resetPasswordForm: { get: () => resetPasswordForm },
  revokeOtherSessions: { get: () => revokeOtherSessions },
  setAuthMode: { get: () => setAuthMode },
  submitChangePassword: { get: () => submitChangePassword },
  submitProfile: { get: () => submitProfile },
  switchAccount: { get: () => switchAccount },
  togglePw: { get: () => togglePw },
  toggleUserMenu: { get: () => toggleUserMenu },
  updateProfilePasswordVisibility: { get: () => updateProfilePasswordVisibility },
});

let appBootstrapped = false;
let authMode = 'login';
let inviteToken = null;
let inviteUserExists = false;
let resetToken = null;

function setAuthScreenMessage(message, type = '', detail = '') {
  const el = document.getElementById('login-message');
  const box = document.getElementById('login-feedback');
  const detailEl = document.getElementById('login-message-detail');
  if (!el || !box || !detailEl) return;

  el.textContent = message || '';
  el.className = type ? `login-message ${type}` : 'login-message';
  detailEl.textContent = detail || '';
  detailEl.className = detail ? 'login-message-detail visible' : 'login-message-detail';
  box.className = message ? `login-feedback visible ${type}`.trim() : 'login-feedback';
}

function extractAuthErrorDetail(err) {
  const parts = [];
  if (err?.status) parts.push(`HTTP ${err.status}`);
  if (err?.payload && typeof err.payload === 'object') {
    if (err.payload.error && err.payload.error !== err.message) parts.push(`API: ${err.payload.error}`);
    if (err.payload.stack) parts.push(err.payload.stack);
  }
  if (!parts.length && err?.message) parts.push(err.message);
  return parts.join('\n\n');
}

function friendlyAuthError(err) {
  // Use the server message directly — it's already in Portuguese and specific.
  const serverMsg = err?.payload?.error;
  if (serverMsg) return serverMsg;
  // Fallback for network/unexpected errors
  const raw = (err?.message || '').toLowerCase();
  if (raw.includes('failed to fetch') || raw.includes('network') || raw.includes('load'))
    return 'Sem ligação ao servidor. Verifique a ligação à internet e tente de novo.';
  return err?.message || 'Não foi possível completar a operação. Tente novamente.';
}

function setFieldError(inputId, hasError, hintText) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const field = input.closest('.auth-field');
  if (!field) return;
  field.classList.toggle('has-error', hasError);
  let hint = field.querySelector('.auth-field-hint');
  if (hasError && hintText) {
    if (!hint) { hint = document.createElement('span'); hint.className = 'auth-field-hint'; field.appendChild(hint); }
    hint.textContent = hintText;
  } else if (hint) {
    hint.remove();
  }
  if (hasError) input.focus();
}

function clearFieldErrors() {
  document.querySelectorAll('.auth-field.has-error').forEach(f => {
    f.classList.remove('has-error');
    f.querySelector('.auth-field-hint')?.remove();
  });
}

// A visibilidade de [data-owner-only] vem do CSS (css/styles/base.css), a
// partir desta classe no <body>: assim também vale para a marcação das vistas
// que só chega depois, quando a vista abre (domain/features.js).
function updateOwnerUiVisibility() {
  const role = AppModules.core.currentUser?.role;
  document.body.classList.toggle('role-owner', role === 'owner');
  // Gestão (proprietário ou gestor): [data-manager-only].
  document.body.classList.toggle('role-manager-or-owner', role === 'owner' || role === 'manager');
  window.ReservationStatus?.setHidePayments(role === 'staff');
  // V2 no telemóvel: o «+» da equipa só cria tarefas e lembretes.
  document.getElementById('mobile-fab')?.setAttribute('aria-label', role === 'staff' ? 'Criar' : 'Nova reserva');
}

// ── Contas guardadas neste dispositivo ──
// Só guardamos email + nome (localStorage). A password nunca: fica a cargo do
// Keychain (iPhone/Mac) ou do gestor de passwords do browser.
const SAVED_ACCOUNTS_KEY = 'sp:saved-accounts';
const SAVED_ACCOUNTS_MAX = 5;

function getSavedAccounts() {
  try {
    const list = JSON.parse(localStorage.getItem(SAVED_ACCOUNTS_KEY) || '[]');
    return Array.isArray(list) ? list.filter(a => a && typeof a.email === 'string') : [];
  } catch { return []; }
}

function setSavedAccounts(list) {
  try { localStorage.setItem(SAVED_ACCOUNTS_KEY, JSON.stringify(list.slice(0, SAVED_ACCOUNTS_MAX))); } catch { /* storage bloqueado */ }
}

function rememberAccount(user) {
  if (!user?.email) return;
  const email = user.email.toLowerCase();
  setSavedAccounts([{ email, name: user.name || '' }, ...getSavedAccounts().filter(a => a.email !== email)]);
}

// Foco sem toque do utilizador. No iPhone, um campo focado pelo código fica
// focado sem teclado e o toque seguinte já não mostra a sugestão do Keychain
// (email e palavra-passe guardados); por isso nos ecrãs táteis não se foca.
function focusAuthField(input) {
  if (!input || window.matchMedia?.('(pointer: coarse)').matches) return;
  input.focus();
}

function forgetSavedAccount(email) {
  setSavedAccounts(getSavedAccounts().filter(a => a.email !== email));
  const input = document.getElementById('login-email');
  if (input && input.value.trim().toLowerCase() === email) input.value = '';
  renderSavedAccounts();
  focusAuthField(input);
}

function pickSavedAccount(email) {
  const input = document.getElementById('login-email');
  const pw = document.getElementById('login-password');
  if (input) input.value = email;
  if (pw) pw.value = '';
  clearFieldErrors();
  renderSavedAccounts();
  pw?.focus();   // no iPhone/Mac, o foco na password faz o Keychain sugerir a password guardada
}

function renderSavedAccounts() {
  renderGreeting();
  const wrap = document.getElementById('auth-saved-accounts');
  if (!wrap) return;
  const accounts = authMode === 'login' ? getSavedAccounts() : [];
  if (!accounts.length) { wrap.style.display = 'none'; wrap.innerHTML = ''; return; }
  const selected = (document.getElementById('login-email')?.value || '').trim().toLowerCase();
  wrap.style.display = '';
  wrap.innerHTML = accounts.map(a => {
    const initial = AppModules.core.escapeHtml((a.name || a.email).trim().charAt(0).toUpperCase());
    const email = AppModules.core.escapeHtml(a.email);
    return `<div class="auth-saved-account${a.email === selected ? ' is-selected' : ''}">
      <button type="button" class="auth-saved-account-pick" data-email="${email}" data-on-click="auth-pick-saved-account-a182baa">
        <span class="auth-saved-account-avatar">${initial}</span>
        <span class="auth-saved-account-copy">
          ${a.name ? `<strong>${AppModules.core.escapeHtml(a.name)}</strong>` : ''}
          <span>${email}</span>
        </span>
      </button>
      <button type="button" class="auth-saved-account-forget" data-email="${email}" data-on-click="auth-forget-saved-account-1d31cae" title="Esquecer esta conta neste dispositivo" aria-label="Esquecer ${email}">
        ${AppModules.core.lcIcon('x', 13)}
      </button>
    </div>`;
  }).join('');
}

// Prepara o ecrã de login com a última conta usada (email preenchido, foco na password).
function prefillLastAccount() {
  const input = document.getElementById('login-email');
  const pw = document.getElementById('login-password');
  if (pw) pw.value = '';
  const last = getSavedAccounts()[0];
  if (input && last && !inviteToken && !resetToken) {
    input.value = last.email;
    renderSavedAccounts();
    focusAuthField(pw);
  } else {
    renderSavedAccounts();
  }
}

// ── Página de entrar: saudação, frase do dia a dia, números da semana ──
const QUOTES = [
  { tag: '03:12 · Check-in', line: '«Cheguei. Onde está a chave?»', answer: 'Santa paciência. As instruções de chegada já seguiram por email às 15h.' },
  { tag: 'Domingo · Limpeza', line: 'Saída às 11h, entrada às 15h.', answer: 'Santa paciência. A tarefa de limpeza já está na agenda da equipa.' },
  { tag: 'Agosto · Booking + Airbnb', line: 'Duas reservas para a mesma noite?', answer: 'Santa paciência. O calendário sincronizado não deixa acontecer.' },
  { tag: 'Fim do mês · Contas', line: 'Quanto rendeu a Casa do Largo?', answer: 'Santa paciência. O relatório do mês está pronto, com despesas e tudo.' },
  { tag: 'Sexta · 18:40 · Hóspedes', line: '«Podemos fazer o check-in mais cedo?»', answer: 'Santa paciência. Vê a disponibilidade do dia antes de responder.' },
  { tag: 'Sábado · Wi-Fi', line: '«Qual é a palavra-passe do Wi-Fi?»', answer: 'Santa paciência. Está no guia do hóspede, que já seguiu por email.' },
  { tag: 'Terça · Lavandaria', line: 'Faltam toalhas para as chegadas de amanhã.', answer: 'Santa paciência. A reposição já está na lista de tarefas da equipa.' },
  { tag: 'Janeiro · Preços', line: 'E se subíssemos o preço na semana do festival?', answer: 'Santa paciência. As épocas e os preços ficam definidos de uma só vez.' },
];
let quoteIndex = -1;

function showQuote() {
  const tag = document.getElementById('entrar-frase-tag');
  const line = document.getElementById('entrar-frase-linha');
  const answer = document.getElementById('entrar-frase-resposta');
  if (!tag || !line || !answer) return;
  // Aleatória a cada visita; «Outra frase» nunca repete a que está à vista.
  let next = Math.floor(Math.random() * QUOTES.length);
  if (next === quoteIndex) next = (next + 1) % QUOTES.length;
  quoteIndex = next;
  tag.textContent = QUOTES[next].tag;
  line.textContent = QUOTES[next].line;
  answer.textContent = QUOTES[next].answer;
}

function firstName(full) {
  return String(full || '').trim().split(/\s+/)[0] || '';
}

function initialsOf(text) {
  const parts = String(text || '').trim().split(/\s+/).filter(Boolean);
  return ((parts[0]?.[0] || '') + (parts.length > 1 ? parts[parts.length - 1][0] : '')).toUpperCase() || '?';
}

// Título do ecrã: «Bom dia, Maria» (pela hora do dia e pela conta guardada neste
// aparelho) no login; nos outros modos, o nome do passo.
function renderGreeting(mode = authMode) {
  const el = document.getElementById('auth-title');
  if (!el) return;
  const titles = { register: 'Crie o seu espaço', invite: 'Seja bem-vindo', forgot: 'Recuperar a palavra-passe', reset: 'Nova palavra-passe' };
  if (titles[mode]) { el.textContent = titles[mode]; return; }
  const hour = new Date().getHours();
  const hello = hour >= 6 && hour < 12 ? 'Bom dia' : hour >= 12 && hour < 20 ? 'Boa tarde' : 'Boa noite';
  const typed = (document.getElementById('login-email')?.value || '').trim().toLowerCase();
  const accounts = getSavedAccounts();
  const account = typed ? accounts.find(a => a.email === typed) : accounts[0];
  const name = firstName(account?.name);
  el.textContent = name ? `${hello}, ${name}` : hello;
}

let publicStatsDone = false;
async function loadPublicStats() {
  const box = document.getElementById('entrar-numeros');
  const grid = document.getElementById('entrar-numeros-grelha');
  const line = document.getElementById('entrar-semana');
  if (!box || !grid || !line || publicStatsDone) return;
  const hide = () => { box.hidden = true; line.hidden = true; };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);
  try {
    const res = await fetch(AppModules.core.API_BASE + '/auth/public-stats', { signal: controller.signal });
    if (!res.ok) throw new Error('Números indisponíveis.');
    const week = (await res.json())?.data?.week;
    const items = [['reservations_created', 'reservas criadas'], ['emails_sent', 'emails enviados'], ['accommodations', 'alojamentos']]
      .map(([key, label]) => [week?.[key], label])
      .filter(([value]) => typeof value === 'number' && Number.isFinite(value) && value >= 0);
    // Sem reservas nem emails na semana, os números não dizem nada: esconde-se.
    if (!items.length || !items.slice(0, 2).some(([value]) => value > 0)) throw new Error('Números indisponíveis.');
    const esc = AppModules.core.escapeHtml;
    grid.innerHTML = items.map(([value, label]) => `<div><strong>${esc(value.toLocaleString('pt-PT'))}</strong><span>${esc(label)}</span></div>`).join('');
    line.textContent = `Esta semana: ${items.map(([value, label]) => `${value.toLocaleString('pt-PT')} ${label}`).join(' · ')}`;
    box.hidden = false;
    line.hidden = false;
    publicStatsDone = true;
  } catch {
    hide();   // sem números não se mostra o bloco
  } finally {
    clearTimeout(timer);
  }
}

// ── Para onde ir depois do login (destinations) ──
const ENTRY_KEY = 'sp:entrada';   // 'platform' ou o id da organização escolhida
let pendingChoiceUser = null;

function readEntryChoice() {
  try { return localStorage.getItem(ENTRY_KEY) || ''; } catch { return ''; }
}

function saveEntryChoice(value) {
  try {
    if (value) localStorage.setItem(ENTRY_KEY, String(value));
    else localStorage.removeItem(ENTRY_KEY);
  } catch { /* storage bloqueado: a escolha vale só desta vez */ }
}

let redirectingToPlatform = false;
function goToPlatform() {
  if (redirectingToPlatform) return;
  redirectingToPlatform = true;
  location.href = '/plataforma';
}

// 403 {platform_only:true}: a sessão aberta na SPA é só da consola (helpers.js).
function handlePlatformOnly() {
  goToPlatform();
}

const ROLE_LABELS_ENTRADA = { owner: 'Proprietário', manager: 'Gestor', staff: 'Equipa' };

function hideChoice() {
  const box = document.getElementById('auth-choice');
  const card = document.querySelector('#auth-shell .auth-card-premium');
  pendingChoiceUser = null;
  if (box) { box.hidden = true; box.innerHTML = ''; }
  if (card) card.hidden = false;
}

function showChoice(user, destinations) {
  const box = document.getElementById('auth-choice');
  const card = document.querySelector('#auth-shell .auth-card-premium');
  if (!box || !card) return false;
  const esc = AppModules.core.escapeHtml;
  const name = firstName(user?.name);
  const orgs = destinations.organizations || [];
  pendingChoiceUser = user;
  box.innerHTML = `
    <div class="entrar-escolha-topo">
      <span class="entrar-escolha-avatar" aria-hidden="true">${esc(initialsOf(user?.name || user?.email))}</span>
      <div><h2 id="auth-choice-title">${name ? `Olá, ${esc(name)}` : 'Olá'}</h2><p>Onde quer entrar?</p></div>
    </div>
    <button type="button" class="entrar-destino entrar-destino-plataforma" id="auth-choice-platform" data-dest="platform" data-on-click="auth-choose-destination">
      <span class="entrar-destino-icone" aria-hidden="true">S</span>
      <span class="entrar-destino-texto"><strong>Consola da plataforma</strong><small>Clientes, suporte e tarefas da equipa</small></span>
      <span class="entrar-destino-seta" aria-hidden="true">→</span>
    </button>
    <div class="entrar-escolha-lista">
      <span class="entrar-escolha-secao">Alojamentos</span>
      ${orgs.map(o => `<button type="button" class="entrar-destino" data-dest="${esc(String(o.id))}" data-on-click="auth-choose-destination">
        <span class="entrar-destino-icone" aria-hidden="true">${esc(initialsOf(o.name))}</span>
        <span class="entrar-destino-texto"><strong>${esc(o.name)}</strong><small>${esc(ROLE_LABELS_ENTRADA[o.role] || o.role || '')}</small></span>
        <span class="entrar-destino-seta" aria-hidden="true">→</span>
      </button>`).join('')}
    </div>
    <label class="entrar-lembrar"><input type="checkbox" id="auth-choice-remember"> Lembrar a escolha neste aparelho</label>
    <p class="entrar-escolha-erro" id="auth-choice-erro" role="alert" hidden></p>
    <button type="button" class="auth-link-btn entrar-escolha-sair" data-on-click="auth-choice-logout">Não é você? Sair</button>`;
  card.hidden = true;
  box.hidden = false;
  focusAuthField(document.getElementById('auth-choice-platform'));
  return true;
}

async function enterOrganization(organizationId) {
  const payload = await AppModules.core.apiPost('/auth/switch-org', { organization_id: organizationId, display_mode: window.AppTelemetry?.displayMode?.() }, { skipAuthRedirect: true });
  const user = payload?.data?.user || pendingChoiceUser;
  AppModules.core.currentUser = user;
  rememberAccount(user);
  setAuthenticatedLayout(true);
  await bootstrapApp();
  setAuthScreenMessage('');
}

async function chooseDestination(el) {
  const value = el.dataset.dest;
  const remember = document.getElementById('auth-choice-remember')?.checked === true;
  const errorEl = document.getElementById('auth-choice-erro');
  const buttons = document.querySelectorAll('#auth-choice .entrar-destino');
  if (errorEl) errorEl.hidden = true;
  saveEntryChoice(remember ? value : '');
  if (value === 'platform') { goToPlatform(); return; }
  buttons.forEach(b => { b.disabled = true; });
  try {
    await enterOrganization(value);
  } catch (err) {
    buttons.forEach(b => { b.disabled = false; });
    saveEntryChoice('');
    if (errorEl) { errorEl.textContent = friendlyAuthError(err); errorEl.hidden = false; }
  }
}

// Devolve true se tratou o destino (redireciono ou ecrã de escolha); false
// para seguir o fluxo normal de uma organização.
async function routeByDestinations(data) {
  const destinations = data?.destinations;
  if (!destinations || typeof destinations !== 'object') return false;
  const orgs = Array.isArray(destinations.organizations) ? destinations.organizations : [];
  if (!destinations.platform) return false;
  if (!orgs.length) { goToPlatform(); return true; }
  const user = data.user || null;
  const saved = readEntryChoice();
  if (saved === 'platform') { goToPlatform(); return true; }
  if (saved && orgs.some(o => String(o.id) === saved)) {
    pendingChoiceUser = user;
    try { await enterOrganization(saved); return true; } catch { saveEntryChoice(''); }
  }
  AppModules.core.currentUser = null;
  return showChoice(user, { ...destinations, organizations: orgs });
}

function updateUserBadge() {
  const menuName = document.getElementById('user-menu-name');
  const menuEmail = document.getElementById('user-menu-email');
  if (menuName) menuName.textContent = AppModules.core.currentUser?.name || '';
  if (menuEmail) menuEmail.textContent = AppModules.core.currentUser?.email || '';
  const nameEl = document.getElementById('auth-user-name');
  const roleEl = document.getElementById('auth-user-role');
  if (nameEl) nameEl.textContent = AppModules.core.currentUser?.name || 'Sessão';
  if (roleEl) {
    const org = AppModules.core.currentUser?.organization_name || '';
    const role = AppModules.core.currentUser?.role || '';
    roleEl.textContent = [org, role].filter(Boolean).join(' · ');
  }
  // «Consola da plataforma»: só para administradores da plataforma.
  const platformAdmin = AppModules.core.currentUser?.is_platform_admin === true;
  document.querySelectorAll('[data-platform-admin]').forEach(el => { el.style.display = platformAdmin ? '' : 'none'; });
  // Nome e cargo também na conta fixa no fundo do menu do telemóvel.
  AppModules.core.renderNavigation();
}

function setAuthenticatedLayout(isAuthenticated) {
  const shell = document.getElementById('auth-shell');
  const bg = document.getElementById('auth-bg-pattern');
  const layout = document.getElementById('app-layout');
  if (isAuthenticated) hideChoice();
  if (shell) shell.style.display = isAuthenticated ? 'none' : 'flex';
  if (bg) bg.style.display = isAuthenticated ? 'none' : 'block';
  if (layout) layout.style.display = isAuthenticated ? 'flex' : 'none';
  document.body.classList.toggle('auth-locked', !isAuthenticated);
  document.body.classList.toggle('auth-ready', isAuthenticated);
  let trialBanner=document.getElementById('trial-access-banner');
  const trial=AppModules.core.currentUser?.trial_access;
  if(isAuthenticated && trial && !trial.converted_at) {
    if(!trialBanner){trialBanner=document.createElement('div');trialBanner.id='trial-access-banner';trialBanner.className='trial-access-banner';trialBanner.setAttribute('role','status');document.body.prepend(trialBanner);}
    trialBanner.textContent=(trial.mode==='demo'?'Demonstração — dados fictícios. Email, pagamentos e integrações externas desligados.':'Acesso de teste privado.')+(trial.expires_at?' Válido até '+new Date(trial.expires_at).toLocaleDateString('pt-PT')+'.':'');
  }else trialBanner?.remove();
  // O login fica sempre no Clássico, sem alterar a preferência da conta.
  window.AppAppearance?.setLogin(!isAuthenticated);
  if (isAuthenticated) window.AppAppearance?.apply(AppModules.core.currentUser?.appearance);
  if (isAuthenticated && document.documentElement.dataset.look) AppModules.core.ensureFeature('v2');
  updateUserBadge();
  updateOwnerUiVisibility();
  if (typeof AppModules.core.renderEditDraftsBanner === 'function') AppModules.core.renderEditDraftsBanner();
  if (window.lucide) lucide.createIcons();
}

// keepFeedback: refresca o ecrã sem apagar a mensagem nem o campo marcado
// (depois de um pedido que acabou de os mostrar).
function setAuthMode(mode, keepFeedback = false) {
  authMode = mode;
  const isRegister = mode === 'register';
  const isInvite   = mode === 'invite';
  const isForgot   = mode === 'forgot';
  const isReset    = mode === 'reset';

  const form         = document.getElementById('login-form');
  const nameWrap     = document.getElementById('register-name-wrap');
  const orgWrap      = document.getElementById('register-org-wrap');
  const confirmWrap  = document.getElementById('register-confirm-wrap');
  const pwWrap       = document.getElementById('auth-password-wrap');
  const resetPwWrap  = document.getElementById('reset-password-wrap');
  const resetCfWrap  = document.getElementById('reset-confirm-wrap');
  const forgotLink   = document.getElementById('forgot-link-wrap');
  const copy         = document.getElementById('auth-copy');
  const helper       = document.getElementById('auth-helper-text');
  const submitBtn    = document.getElementById('login-submit');
  const emailInput   = document.getElementById('login-email');
  const passwordInput= document.getElementById('login-password');
  const confirmInput = document.getElementById('register-confirm-password');
  const nameInput    = document.getElementById('register-name');
  const orgInput     = document.getElementById('register-organization-name');
  const tabLogin     = document.getElementById('tab-login');
  const tabRegister  = document.getElementById('tab-register');
  const inviteBanner = document.getElementById('auth-invite-banner');

  if (form) {
    form.classList.add('mode-switching');
    setTimeout(() => form.classList.remove('mode-switching'), 380);
  }

  const isNewInvite      = isInvite && !inviteUserExists;
  const isExistingInvite = isInvite && inviteUserExists;
  const hideForReset     = isForgot || isReset;

  if (nameWrap)    nameWrap.classList.toggle('is-hidden', !(isRegister || isNewInvite));
  if (orgWrap)     orgWrap.classList.toggle('is-hidden', !isRegister);
  if (confirmWrap) confirmWrap.classList.toggle('is-hidden', !(isRegister || isNewInvite));
  if (pwWrap)      pwWrap.classList.toggle('is-hidden', hideForReset);
  if (resetPwWrap) resetPwWrap.classList.toggle('is-hidden', !isReset);
  if (resetCfWrap) resetCfWrap.classList.toggle('is-hidden', !isReset);
  if (forgotLink)  forgotLink.style.display = (mode === 'login') ? '' : 'none';

  const emailHidden = isReset;
  const emailWrap = emailInput?.closest('.auth-field');
  if (emailWrap) emailWrap.classList.toggle('is-hidden', emailHidden);

  if (copy) {
    copy.textContent = isReset
      ? 'Defina uma nova palavra-passe para a sua conta.'
      : isForgot
        ? 'Indique o email da sua conta e enviamos-lhe um link para recuperar a palavra-passe.'
        : isExistingInvite
          ? 'Já tem conta na Santa Paciência. Confirme a sua identidade com a palavra-passe para aceitar o convite.'
          : isInvite
            ? 'Aceite o convite e entre diretamente no espaço para o qual foi convidado.'
            : isRegister
              ? 'Crie o seu espaço de proprietário. Depois poderá convidar gestores e equipa.'
              : 'Entre e deixe a paciência connosco.';
  }
  if (helper) {
    helper.textContent = isForgot || isReset
      ? ''
      : isInvite
        ? 'O papel é definido pelo proprietário. Só precisa de criar a sua conta.'
        : isRegister
          ? 'Cada proprietário cria o seu próprio espaço. Gestores e equipa entram por convite.'
          : 'Recebeu um convite? Abra o link do email.';
  }
  if (submitBtn) submitBtn.innerHTML = isReset
    ? `${AppModules.core.lcIcon('key-round', 14)} Guardar nova palavra-passe`
    : isForgot
      ? `${AppModules.core.lcIcon('mail', 14)} Enviar link de recuperação`
      : isInvite
        ? `${AppModules.core.lcIcon('user-check', 14)} Aceitar convite`
        : isRegister
          ? `${AppModules.core.lcIcon('building-2', 14)} Criar espaço`
          : `${AppModules.core.lcIcon('key-round', 14)} Entrar`;

  const hideTabs = isInvite || isForgot || isReset;
  if (tabLogin)    { tabLogin.classList.toggle('active', mode === 'login'); tabLogin.style.display = hideTabs ? 'none' : ''; }
  if (tabRegister) { tabRegister.classList.toggle('active', mode === 'register'); tabRegister.style.display = hideTabs ? 'none' : ''; }
  if (inviteBanner) inviteBanner.style.display = isInvite ? '' : 'none';

  if (passwordInput) passwordInput.autocomplete = (mode === 'login' || isExistingInvite) ? 'current-password' : 'new-password';
  if (confirmInput)  confirmInput.required = isRegister || isNewInvite;
  if (nameInput)     nameInput.required = isRegister || isNewInvite;
  if (orgInput)      orgInput.required = isRegister;
  if (emailInput)    { emailInput.readOnly = isInvite; if (!emailHidden) focusAuthField(emailInput); }

  if (isForgot && !isReset) {
    const backBtn = document.getElementById('auth-back-btn');
    if (!backBtn) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.id = 'auth-back-btn';
      btn.className = 'auth-link-btn';
      btn.textContent = '← Voltar a entrar';
      btn.onclick = () => { setAuthMode('login'); btn.remove(); };
      submitBtn?.after(btn);
    }
  } else {
    document.getElementById('auth-back-btn')?.remove();
  }

  // Campos escondidos ficam desativados: o Keychain do iPhone/Mac (e outros
  // gestores de passwords) ignora-os e reconhece isto como um login simples
  // (email + password atual), em vez de um registo com "nova password".
  document.querySelectorAll('#login-form .auth-field input').forEach(input => {
    input.disabled = !!input.closest('.auth-field.is-hidden');
  });
  renderSavedAccounts();

  renderGreeting(mode);
  if (!keepFeedback) {
    setAuthScreenMessage('');
    clearFieldErrors();
  }
  if (window.lucide) lucide.createIcons();
}

let sessionDestinations = null;
async function fetchCurrentUser() {
  const res = await fetch(AppModules.core.API_BASE + '/auth/me', { credentials: 'include' });
  if (!res.ok) return null;
  const payload = await res.json();
  sessionDestinations = payload?.data?.destinations || null;
  return payload?.data?.user || null;
}

async function fetchInviteDetails(token) {
  return AppModules.core.apiGet(`/auth/invitations/${token}`, { skipAuthRedirect: true });
}

async function handleLoginSubmit(event) {
  event.preventDefault();

  clearFieldErrors();
  setAuthScreenMessage('');

  const name        = document.getElementById('register-name')?.value.trim() || '';
  const orgName     = document.getElementById('register-organization-name')?.value.trim() || '';
  const email       = document.getElementById('login-email')?.value.trim() || '';
  const password    = document.getElementById('login-password')?.value || '';
  const confirm     = document.getElementById('register-confirm-password')?.value || '';
  const emailRegex  = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  // ── Field-by-field validation ──
  if (authMode === 'register' && !name) {
    setFieldError('register-name', true, 'Obrigatório — introduz o teu nome completo.');
    setAuthScreenMessage('Introduz o teu nome completo para criar um espaço.', 'error');
    return;
  }
  if (authMode === 'invite' && !inviteUserExists && !name) {
    setFieldError('register-name', true, 'Obrigatório — introduz o teu nome completo.');
    setAuthScreenMessage('Introduz o teu nome para aceitar o convite.', 'error');
    return;
  }
  if (authMode === 'register' && !orgName) {
    setFieldError('register-organization-name', true, 'Obrigatório — ex: Casas da Serra, Villa Azul…');
    setAuthScreenMessage('Dá um nome ao teu espaço de alojamento.', 'error');
    return;
  }
  if (!email) {
    setFieldError('login-email', true, 'Obrigatório.');
    setAuthScreenMessage('Introduz o teu email para continuar.', 'error');
    return;
  }
  if (!emailRegex.test(email)) {
    setFieldError('login-email', true, 'Formato inválido — ex: nome@dominio.com');
    setAuthScreenMessage('O email não tem um formato válido.', 'error');
    return;
  }
  if (!password) {
    setFieldError('login-password', true, authMode === 'login' ? 'Obrigatório.' : 'Cria uma password para a tua conta.');
    setAuthScreenMessage(authMode === 'login' ? 'Introduz a tua password.' : 'Cria uma password para a tua conta.', 'error');
    return;
  }
  if ((authMode === 'register' || (authMode === 'invite' && !inviteUserExists))) {
    if (password.length < 8) {
      setFieldError('login-password', true, 'Mínimo de 8 caracteres.');
      setAuthScreenMessage('A password é demasiado curta — usa pelo menos 8 caracteres.', 'error');
      return;
    }
    if (!/[A-Z]/.test(password)) {
      setFieldError('login-password', true, 'Precisa de pelo menos uma letra maiúscula.');
      setAuthScreenMessage('Inclui pelo menos uma letra maiúscula na password.', 'error');
      return;
    }
    if (!/[0-9]/.test(password)) {
      setFieldError('login-password', true, 'Precisa de pelo menos um número.');
      setAuthScreenMessage('Inclui pelo menos um número na password.', 'error');
      return;
    }
  }
  const needsConfirm = authMode === 'register' || (authMode === 'invite' && !inviteUserExists);
  if (needsConfirm) {
    if (!confirm) {
      setFieldError('register-confirm-password', true, 'Repete a password que escolheste.');
      setAuthScreenMessage('Confirma a tua password antes de continuar.', 'error');
      return;
    }
    if (password !== confirm) {
      setFieldError('register-confirm-password', true, 'Não coincide com a password acima.');
      setAuthScreenMessage('As passwords não coincidem. Verifica e tenta de novo.', 'error');
      return;
    }
  }

  // ── Forgot password mode ──
  if (authMode === 'forgot') {
    if (!email) {
      setFieldError('login-email', true, 'Introduz o teu email.');
      setAuthScreenMessage('Introduz o email da tua conta.', 'error');
      return;
    }
    const submitBtn = document.getElementById('login-submit');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'A enviar…'; }
    try {
      await AppModules.core.apiPost('/auth/forgot-password', { email }, { skipAuthRedirect: true });
      setAuthScreenMessage('Se o email existir, receberás um link de recuperação em breve. Verifica a caixa de entrada.', 'success');
    } catch {
      setAuthScreenMessage('Não foi possível processar o pedido. Tenta de novo.', 'error');
    } finally {
      if (submitBtn) { submitBtn.disabled = false; setAuthMode('forgot', true); }
    }
    return;
  }

  // ── Reset password mode ──
  if (authMode === 'reset') {
    const newPw  = document.getElementById('reset-password')?.value || '';
    const cfmPw  = document.getElementById('reset-confirm-password')?.value || '';
    if (!newPw) { setFieldError('reset-password', true, 'Escolhe uma nova palavra-passe.'); return; }
    if (newPw.length < 8) { setFieldError('reset-password', true, 'Mínimo de 8 caracteres.'); return; }
    if (!/[A-Z]/.test(newPw)) { setFieldError('reset-password', true, 'Precisa de pelo menos uma maiúscula.'); return; }
    if (!/[0-9]/.test(newPw)) { setFieldError('reset-password', true, 'Precisa de pelo menos um número.'); return; }
    if (!cfmPw) { setFieldError('reset-confirm-password', true, 'Confirma a nova palavra-passe.'); return; }
    if (newPw !== cfmPw) { setFieldError('reset-confirm-password', true, 'Não coincide.'); return; }
    const submitBtn = document.getElementById('login-submit');
    if (submitBtn) { submitBtn.disabled = true; submitBtn.textContent = 'A guardar…'; }
    try {
      await AppModules.core.apiPost('/auth/reset-password', { token: resetToken, password: newPw, confirm_password: cfmPw }, { skipAuthRedirect: true });
      resetToken = null;
      history.replaceState({}, '', '/');
      setAuthMode('login');
      setAuthScreenMessage('Palavra-passe alterada com sucesso! Já pode entrar.', 'success');
    } catch (err) {
      setAuthMode('reset', true);
      setAuthScreenMessage(friendlyAuthError(err), 'error');
    } finally {
      if (submitBtn) { submitBtn.disabled = false; }
    }
    return;
  }

  const submitBtn = document.getElementById('login-submit');
  if (submitBtn) {
    submitBtn.disabled = true;
    submitBtn.textContent = authMode === 'invite' ? 'A aceitar convite…' : authMode === 'register' ? 'A criar espaço…' : 'A entrar…';
  }

  try {
    const payload = authMode === 'invite'
      ? await AppModules.core.apiPost('/auth/invitations/accept', { token: inviteToken, name, password, confirm_password: confirm }, { skipAuthRedirect: true })
      : authMode === 'register'
        ? await AppModules.core.apiPost('/auth/register', { name, organization_name: orgName, email, password, confirm_password: confirm }, { skipAuthRedirect: true })
        : await AppModules.core.apiPost('/auth/login', { email, password, display_mode: window.AppTelemetry?.displayMode?.() }, { skipAuthRedirect: true });
    AppModules.core.currentUser = payload?.data?.user || null;
    rememberAccount(AppModules.core.currentUser);
    // Tell the browser to offer to save/update credentials
    if (window.PasswordCredential && (authMode === 'login' || authMode === 'register' || authMode === 'invite')) {
      try {
        const cred = new PasswordCredential({ id: email, password });
        await navigator.credentials.store(cred);
      } catch (_) {}
    }
    // Contas só da plataforma, ou da plataforma e de organizações: o destino vem do servidor.
    if (authMode === 'login' && await routeByDestinations(payload?.data)) return;
    setAuthenticatedLayout(true);
    await bootstrapApp();
    setAuthScreenMessage('');
  } catch (err) {
    // 401 no login: palavra-passe errada. Outros erros (suspensa, limite de tentativas…) trazem a mensagem do servidor.
    const wrongPassword = authMode === 'login' && err?.status === 401;
    const msg = wrongPassword ? 'Palavra-passe errada. Respire fundo e tente outra vez.' : friendlyAuthError(err);
    setAuthScreenMessage(msg, 'error');
    // Highlight likely field based on error content
    const raw = (err?.payload?.error || err?.message || '').toLowerCase();
    if (wrongPassword) setFieldError('login-password', true);
    else if (raw.includes('email')) setFieldError('login-email', true);
    else if (raw.includes('password') || raw.includes('credentials')) setFieldError('login-password', true);
    AppModules.core.currentUser = null;
    setAuthenticatedLayout(false);
  } finally {
    if (submitBtn) {
      submitBtn.disabled = false;
      setAuthMode(authMode, true);
    }
  }
}

async function logout() {
  if (typeof AppModules.core.cancelApiRequests === 'function') AppModules.core.cancelApiRequests();
  if (typeof AppModules.core.resetPrivateLists === 'function') AppModules.core.resetPrivateLists();
  if (typeof AppModules.invoice._stopInvoicePoll === 'function') AppModules.invoice._stopInvoicePoll();
  if (typeof AppModules.reservas.clearReservaDraft === 'function') AppModules.reservas.clearReservaDraft();
  try {
    localStorage.removeItem('sp_reserva_draft_v1');
    Object.keys(sessionStorage).filter(key => key.startsWith('sp_reserva_draft_')).forEach(key => sessionStorage.removeItem(key));
    // Alterações por guardar das edições (edit-drafts.js) também saem com o logout.
    Object.keys(localStorage).filter(key => key.startsWith(AppModules.core.EDIT_DRAFTS_PREFIX)).forEach(key => localStorage.removeItem(key));
    if ('caches' in window) await Promise.all((await caches.keys()).filter(key => key.startsWith('sp-')).map(key => caches.delete(key)));
  } catch (_) {}
  try {
    await fetch(AppModules.core.API_BASE + '/auth/logout', {
      method: 'POST',
      credentials: 'include'
    });
  } catch (_) {}

  AppModules.core.currentUser = null;
  setAuthenticatedLayout(false);
  hideChoice();
  setAuthMode(inviteToken ? 'invite' : 'login');
  prefillLastAccount();
  loadPublicStats();
  setAuthScreenMessage('Sessão terminada.', 'info');
}

// Termina a sessão e deixa o login pronto para outra conta (email em branco,
// contas guardadas visíveis para escolher).
async function switchAccount() {
  document.getElementById('user-menu').style.display = 'none';
  await logout();
  const input = document.getElementById('login-email');
  if (input) input.value = '';
  renderSavedAccounts();
  setAuthScreenMessage(getSavedAccounts().length ? 'Escolha uma conta ou escreva outro email.' : '', 'info');
  focusAuthField(input);
}

async function handleUnauthorized() {
  if (typeof AppModules.core.resetPrivateLists === 'function') AppModules.core.resetPrivateLists({ keepDraft: true });
  AppModules.core.currentUser = null;
  setAuthenticatedLayout(false);
  hideChoice();
  setAuthMode(inviteToken ? 'invite' : 'login');
  prefillLastAccount();
  loadPublicStats();
  setAuthScreenMessage('A sua sessão expirou. Entre novamente para continuar.', 'error');
}

let _userMemberships = [];

async function loadMemberships() {
  try {
    const payload = await AppModules.core.apiGet('/auth/memberships');
    _userMemberships = payload?.data?.memberships || [];
  } catch (_) {
    _userMemberships = [];
  }
  renderOrgSwitcher();
}

// "Trocar de espaço" vive no menu da conta; só aparece com 2+ espaços.
function renderOrgSwitcher() {
  const el = document.getElementById('user-menu-orgs');
  if (!el) return;
  if (_userMemberships.length <= 1) { el.innerHTML = ''; return; }
  const currentOrgId = AppModules.core.currentUser?.organization_id;
  el.innerHTML = `
    <div class="user-menu-sep"></div>
    <div class="user-menu-label">Trocar de espaço</div>
    ${_userMemberships.map(m => {
      const active = m.organization_id === currentOrgId;
      return `<button class="user-menu-item${active ? ' is-active' : ''}" data-org="${AppModules.core.escapeHtml(m.organization_id)}" data-on-click="auth-switch-org-afb0d97">
        ${AppModules.core.lcIcon(active ? 'check' : 'building-2', 14)}
        <span style="flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;">${AppModules.core.escapeHtml(m.organization_name)}</span>
        <span class="user-menu-role">${AppModules.core.escapeHtml(m.role)}</span>
      </button>`;
    }).join('')}`;
  if (window.lucide) lucide.createIcons();
}

async function switchOrg(organizationId) {
  const menu = document.getElementById('user-menu');
  if (menu) menu.style.display = 'none';
  if (organizationId === AppModules.core.currentUser?.organization_id) return;
  try {
    if (typeof AppModules.reservas.clearReservaDraft === 'function') AppModules.reservas.clearReservaDraft();
    if (typeof AppModules.core.clearUserEditDrafts === 'function') AppModules.core.clearUserEditDrafts();
    if (typeof AppModules.core.cancelApiRequests === 'function') AppModules.core.cancelApiRequests();
    if (typeof AppModules.core.resetPrivateLists === 'function') AppModules.core.resetPrivateLists();
    if (typeof AppModules.invoice._stopInvoicePoll === 'function') AppModules.invoice._stopInvoicePoll();
    const payload = await AppModules.core.apiPost('/auth/switch-org', { organization_id: organizationId, display_mode: window.AppTelemetry?.displayMode?.() });
    AppModules.core.currentUser = payload?.data?.user || null;
    window.location.reload();
  } catch (err) {
    AppModules.core.toast(err?.payload?.error || 'Não foi possível mudar de espaço.', 'error');
  }
}

async function bootstrapApp() {
  window.AppTelemetry?.start();
  if (!appBootstrapped) {
    appBootstrapped = true;
    await AppModules.core.initApp();
    await loadMemberships();
    AppModules.core.startNotifPolling();
    return;
  }

  await AppModules.core.loadAccommodations();
  await AppModules.core.renderDashboard();
  await loadMemberships();
  AppModules.core.startNotifPolling();
}

async function prepareInviteMode(token) {
  const inviteBanner = document.getElementById('auth-invite-banner');
  const emailInput = document.getElementById('login-email');
  try {
    const payload = await fetchInviteDetails(token);
    const info = payload?.data;
    inviteToken = token;
    inviteUserExists = !!info.user_exists;
    if (emailInput) emailInput.value = info.email || '';
    if (inviteBanner) {
      inviteBanner.style.display = '';
      inviteBanner.innerHTML = `
        <strong>Convite para ${info.organization_name}</strong><br>
        Vais entrar como <strong>${info.role}</strong>.
        ${info.user_exists ? '<br><em>Já tens conta — confirma apenas com a tua password.</em>' : ''}
      `;
    }
    setAuthMode('invite');
  } catch (err) {
    inviteToken = null;
    inviteUserExists = false;
    if (inviteBanner) {
      inviteBanner.style.display = '';
      inviteBanner.textContent = err?.payload?.error || 'Este convite já não está disponível.';
    }
    setAuthMode('login');
  }
}

function togglePw(inputId, btn) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  const icon = btn.querySelector('i[data-lucide]');
  if (icon) { icon.setAttribute('data-lucide', show ? 'eye-off' : 'eye'); if (window.lucide) lucide.createIcons(); }
}

async function prepareResetMode(token) {
  try {
    const payload = await AppModules.core.apiGet(`/auth/reset-password/${token}`, { skipAuthRedirect: true });
    resetToken = token;
    const emailInput = document.getElementById('login-email');
    if (emailInput) emailInput.value = payload?.data?.email || '';
    setAuthMode('reset');
  } catch (err) {
    resetToken = null;
    setAuthMode('login');
    setAuthScreenMessage(err?.payload?.error || 'Este link de recuperação é inválido ou já expirou.', 'error');
  }
}

function toggleUserMenu(e) {
  e.stopPropagation();
  const menu = document.getElementById('user-menu');
  if (!menu) return;
  menu.style.display = menu.style.display === 'none' ? '' : 'none';
}

// Palavra-passe e acesso (Definições da conta): campos vazios ao entrar na secção.
function resetPasswordForm() {
  ['cp-current', 'cp-new', 'cp-confirm'].forEach(id => {
    const el = document.getElementById(id);
    if (el) el.value = '';
  });
  const fb = document.getElementById('cp-feedback');
  if (fb) { fb.style.display = 'none'; fb.textContent = ''; }
}

async function submitChangePassword() {
  const current = document.getElementById('cp-current')?.value || '';
  const newPw   = document.getElementById('cp-new')?.value || '';
  const confirm = document.getElementById('cp-confirm')?.value || '';
  const fb      = document.getElementById('cp-feedback');

  function showCpMsg(msg, ok) {
    fb.textContent = msg;
    fb.style.display = '';
    fb.style.color = ok ? 'var(--verde, #2a7d4f)' : 'var(--vermelho, #c0392b)';
  }

  if (!current || !newPw || !confirm) { showCpMsg('Preenche todos os campos.'); return; }
  if (newPw.length < 8) { showCpMsg('A nova password precisa de ter pelo menos 8 caracteres.'); return; }
  if (!/[A-Z]/.test(newPw)) { showCpMsg('Inclui pelo menos uma letra maiúscula.'); return; }
  if (!/[0-9]/.test(newPw)) { showCpMsg('Inclui pelo menos um número.'); return; }
  if (newPw !== confirm) { showCpMsg('As passwords não coincidem.'); return; }

  const btn = document.getElementById('cp-save-btn');
  if (btn) { btn.disabled = true; btn.textContent = 'A guardar…'; }
  try {
    await AppModules.core.apiPost('/auth/change-password', { current_password: current, password: newPw, confirm_password: confirm });
    showCpMsg('Palavra-passe alterada com sucesso!', true);
    AppModules.core.toast('Palavra-passe alterada.', 'success');
    resetPasswordForm();
    showCpMsg('Palavra-passe alterada com sucesso!', true);
  } catch (err) {
    showCpMsg(err?.payload?.error || 'Não foi possível alterar a palavra-passe.');
  } finally {
    if (btn) { btn.disabled = false; btn.innerHTML = '<i data-lucide="key-round" style="width:14px;height:14px;"></i> Alterar'; if (window.lucide) lucide.createIcons(); }
  }
}

// ── O meu perfil ──
function renderProfile() {
  const user = AppModules.core.currentUser || {};
  const name = document.getElementById('pf-name');
  if (!name) return;
  name.value = user.name || '';
  document.getElementById('pf-email').value = user.email || '';
  document.getElementById('pf-password').value = '';
  const fb = document.getElementById('pf-feedback');
  fb.style.display = 'none'; fb.textContent = '';
  updateProfilePasswordVisibility();
  renderProfileOrgs();
}

// Organizações a que a pessoa pertence, com o papel em cada uma. Quem não é
// proprietário pode sair de uma organização (o servidor recusa a única que resta).
async function renderProfileOrgs() {
  const box = document.getElementById('conta-orgs');
  if (!box) return;
  const esc = AppModules.core.escapeHtml;
  try {
    await loadMemberships();
    const currentOrgId = AppModules.core.currentUser?.organization_id;
    box.innerHTML = _userMemberships.map(m => {
      const role = ROLE_LABELS_ENTRADA[m.role] || m.role;
      const current = m.organization_id === currentOrgId;
      const leave = m.role !== 'owner' && _userMemberships.length > 1
        ? `<button type="button" class="btn btn-ghost btn-sm" data-org="${esc(m.organization_id)}" data-on-click="auth-leave-org">Sair desta organização</button>` : '';
      return `<div class="conta-org${current ? ' is-current' : ''}">
        <span class="conta-org-name">${esc(m.organization_name)}${current ? ' <span class="session-row-badge">Atual</span>' : ''}</span>
        <span class="conta-org-role">${esc(role)}</span>${leave}
      </div>`;
    }).join('') || '<p class="conta-hint">Sem organizações.</p>';
  } catch (_) {
    box.innerHTML = '<p class="conta-hint">Não foi possível carregar as organizações.</p>';
  }
}

async function leaveOrganization(organizationId, btn) {
  const membership = _userMemberships.find(m => m.organization_id === organizationId);
  if (!membership) return;
  if (!await AppModules.core.confirmar(`Sair de ${membership.organization_name}? Deixa de ter acesso a esta organização e só volta a entrar com um novo convite.`, { label: 'Sair', danger: true })) return;
  if (btn) btn.disabled = true;
  try {
    const payload = await AppModules.core.apiDelete(`/auth/memberships/${encodeURIComponent(organizationId)}`);
    AppModules.core.toast('Saiu da organização.', 'success');
    // Saiu do espaço em que estava: o servidor passou a sessão para outro.
    if (payload?.data?.switched) { window.location.reload(); return; }
    renderProfileOrgs();
  } catch (err) {
    if (btn) btn.disabled = false;
    AppModules.core.toast(err?.payload?.error || 'Não foi possível sair da organização.', 'error');
  }
}

// A palavra-passe só é pedida quando o email muda.
function updateProfilePasswordVisibility() {
  const email = (document.getElementById('pf-email')?.value || '').trim().toLowerCase();
  const changed = !!email && email !== (AppModules.core.currentUser?.email || '').toLowerCase();
  const group = document.getElementById('pf-password-group');
  if (group) group.style.display = changed ? '' : 'none';
}

async function submitProfile() {
  const name = document.getElementById('pf-name').value.trim();
  const email = document.getElementById('pf-email').value.trim();
  const password = document.getElementById('pf-password').value;
  const fb = document.getElementById('pf-feedback');
  const showMsg = (msg) => { fb.textContent = msg; fb.style.display = ''; fb.style.color = 'var(--vermelho, #c0392b)'; };

  if (!name) return showMsg('O nome é obrigatório.');
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return showMsg('O email não tem um formato válido.');
  const emailChanged = email.toLowerCase() !== (AppModules.core.currentUser?.email || '').toLowerCase();
  if (emailChanged && !password) return showMsg('Para mudar o email, confirma a palavra-passe atual.');

  const btn = document.getElementById('pf-save-btn');
  btn.disabled = true;
  try {
    const oldEmail = (AppModules.core.currentUser?.email || '').toLowerCase();
    const payload = await AppModules.core.apiPut('/auth/profile', { name, email, current_password: password });
    AppModules.core.currentUser = { ...AppModules.core.currentUser, ...(payload?.data?.user || {}) };
    if (emailChanged && !payload?.data?.email_pending) setSavedAccounts(getSavedAccounts().filter(a => a.email !== oldEmail));
    rememberAccount(AppModules.core.currentUser);
    updateUserBadge();
    AppModules.core.toast(payload?.data?.email_pending ? 'Confirme o link enviado ao novo email. Até lá, continue a usar o endereço atual.' : 'Perfil guardado.', 'success');
    renderProfile();
    if (emailChanged && payload?.data?.email_pending) { fb.textContent = `À espera de confirmação em ${payload.data.email_pending}. Até lá, continua a entrar com ${AppModules.core.currentUser.email}.`; fb.style.color = 'var(--cinza)'; fb.style.display = ''; }
  } catch (err) {
    showMsg(err?.payload?.error || 'Não foi possível guardar o perfil.');
  } finally {
    btn.disabled = false;
  }
}

// ── Sessões ativas ──
function describeUserAgent(ua) {
  ua = ua || '';
  const os = /iPhone/.test(ua) ? 'iPhone'
    : /iPad/.test(ua) ? 'iPad'
    : /Android/.test(ua) ? 'Android'
    : /Macintosh|Mac OS X/.test(ua) ? 'Mac'
    : /Windows/.test(ua) ? 'Windows'
    : /Linux/.test(ua) ? 'Linux' : '';
  const browser = /Edg\//.test(ua) ? 'Edge'
    : /OPR\//.test(ua) ? 'Opera'
    : /Firefox\/|FxiOS/.test(ua) ? 'Firefox'
    : /Chrome\/|CriOS/.test(ua) ? 'Chrome'
    : /Safari\//.test(ua) ? 'Safari' : '';
  const icon = os === 'iPhone' || os === 'Android' ? 'smartphone' : os === 'iPad' ? 'tablet' : 'monitor';
  const label = [browser, os].filter(Boolean).join(' em ') || 'Dispositivo desconhecido';
  return { label, icon };
}

function sessionTimeAgo(sqlDate) {
  if (!sqlDate) return '';
  const t = new Date(sqlDate.replace(' ', 'T') + (/[zZ]|[+-]\d\d:?\d\d$/.test(sqlDate) ? '' : 'Z')).getTime();
  const diff = Math.max(0, (Date.now() - t) / 1000);
  if (diff < 90) return 'agora mesmo';
  if (diff < 3600) return `há ${Math.round(diff / 60)} min`;
  if (diff < 86400) return `há ${Math.round(diff / 3600)} h`;
  const days = Math.round(diff / 86400);
  return days === 1 ? 'ontem' : `há ${days} dias`;
}

async function loadSessions() {
  const list = document.getElementById('sessions-list');
  const revokeBtn = document.getElementById('sessions-revoke-others-btn');
  list.innerHTML = `<p style="font-size:13px;color:var(--cinza);">A carregar…</p>`;
  try {
    const sessions = (await AppModules.core.apiGet('/auth/sessions')).data || [];
    if (revokeBtn) revokeBtn.style.display = sessions.some(s => !s.current) ? '' : 'none';
    list.innerHTML = sessions.map(s => {
      const d = describeUserAgent(s.user_agent);
      const meta = [
        s.current ? 'Este dispositivo' : `Ativa ${sessionTimeAgo(s.last_seen_at)}`,
        s.ip ? AppModules.core.escapeHtml(s.ip) : '',
        s.organization_name ? AppModules.core.escapeHtml(s.organization_name) : '',
      ].filter(Boolean).join(' · ');
      return `<div class="session-row${s.current ? ' is-current' : ''}">
        <span class="session-row-icon">${AppModules.core.lcIcon(d.icon, 18)}</span>
        <div class="session-row-copy">
          <strong>${AppModules.core.escapeHtml(d.label)}${s.current ? ' <span class="session-row-badge">Atual</span>' : ''}</strong>
          <span>${meta}</span>
          <span>Iniciada ${sessionTimeAgo(s.created_at)}</span>
        </div>
        ${s.current ? '' : `<button type="button" class="btn btn-ghost btn-sm" data-id="${AppModules.core.escapeHtml(s.id)}" data-on-click="auth-revoke-session-c61d749">Terminar</button>`}
      </div>`;
    }).join('') || `<p style="font-size:13px;color:var(--cinza);">Sem sessões.</p>`;
    if (window.lucide) lucide.createIcons();
  } catch (err) {
    list.innerHTML = `<p style="font-size:13px;color:var(--vermelho);">${AppModules.core.escapeHtml(err?.payload?.error || 'Não foi possível carregar as sessões.')}</p>`;
  }
}

async function revokeSession(id, btn) {
  if (btn) btn.disabled = true;
  try {
    await AppModules.core.apiDelete(`/auth/sessions/${encodeURIComponent(id)}`);
    AppModules.core.toast('Sessão terminada.', 'success');
    loadSessions();
  } catch (err) {
    if (btn) btn.disabled = false;
    AppModules.core.toast(err?.payload?.error || 'Não foi possível terminar a sessão.', 'error');
  }
}

async function revokeOtherSessions() {
  const btn = document.getElementById('sessions-revoke-others-btn');
  btn.disabled = true;
  try {
    const res = await AppModules.core.apiPost('/auth/sessions/revoke-others', {});
    const n = res?.data?.removed || 0;
    AppModules.core.toast(n === 1 ? '1 sessão terminada.' : `${n} sessões terminadas.`, 'success');
    loadSessions();
  } catch (err) {
    AppModules.core.toast(err?.payload?.error || 'Não foi possível terminar as sessões.', 'error');
  } finally {
    btn.disabled = false;
  }
}

async function boot() {
  const form = document.getElementById('login-form');
  if (form) form.addEventListener('submit', handleLoginSubmit);
  document.getElementById('tab-login')?.addEventListener('click', () => setAuthMode('login'));
  document.getElementById('tab-register')?.addEventListener('click', () => setAuthMode('register'));
  document.getElementById('login-email')?.addEventListener('input', () => renderGreeting());
  showQuote();
  document.addEventListener('click', function(e) {
    const userMenu = document.getElementById('user-menu');
    if (userMenu && userMenu.style.display !== 'none') {
      if (!e.target.closest('#auth-user-chip')) userMenu.style.display = 'none';
    }
  });

  const params = new URLSearchParams(window.location.search);
  const inviteParam = params.get('invite');
  const resetParam  = params.get('reset');
  if (inviteParam) {
    await prepareInviteMode(inviteParam);
  } else if (resetParam) {
    await prepareResetMode(resetParam);
  } else {
    setAuthMode('login');
  }

  AppModules.core.currentUser = await fetchCurrentUser();
  // Sessão só da plataforma: não há app de alojamento para abrir.
  if (AppModules.core.currentUser && !AppModules.core.currentUser.organization_id && sessionDestinations?.platform) {
    AppModules.core.currentUser = null;
    goToPlatform();
    return;
  }
  if (!AppModules.core.currentUser && !inviteParam && !resetParam) prefillLastAccount();
  if (!AppModules.core.currentUser) loadPublicStats();
  if (AppModules.core.currentUser) {
    setAuthenticatedLayout(true);
    await bootstrapApp();
  } else {
    setAuthenticatedLayout(false);
  }

  if (window.lucide) lucide.createIcons();
}

AppActions.register({
  "auth-leave-org": (el) => leaveOrganization(el.dataset.org, el),
  "auth-revoke-session-c61d749": (el, event, args) => { revokeSession(el.dataset.id, el) },
  "auth-switch-org-afb0d97": (el, event, args) => { switchOrg(el.dataset.org) },
  "auth-pick-saved-account-a182baa": (el, event, args) => { pickSavedAccount(el.dataset.email) },
  "auth-forget-saved-account-1d31cae": (el, event, args) => { forgetSavedAccount(el.dataset.email) },
  "auth-next-quote": () => { showQuote() },
  "auth-choose-destination": (el) => chooseDestination(el),
  "auth-choice-logout": () => logout(),
}, "click");

// Limpeza da funcionalidade ao sair ou trocar de organização.
AppModules.onReset('auth.js', () => {
  appBootstrapped = false;
  inviteToken = null;
  resetToken = null;
  _userMemberships = [];
});

})();
