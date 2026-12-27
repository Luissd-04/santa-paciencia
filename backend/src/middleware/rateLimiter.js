const rateLimit = require('express-rate-limit');

// Login — máximo 10 tentativas por IP em 15 minutos
const loginLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiadas tentativas. Tenta novamente em 15 minutos.' },
});

// Reservas públicas — máximo 20 reservas por IP por hora
const publicBookingLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 20,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiados pedidos. Tenta novamente mais tarde.' },
});

// Validação de voucher público — máximo 30 tentativas por IP por hora (anti-enumeration)
const voucherLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiadas tentativas. Tenta novamente mais tarde.' },
});

// O token de pré-check-in é uma credencial por posse. Limites separados
// evitam enumeração no GET e spam/replays no POST sem penalizar reservas
// públicas normais.
const preCheckinLookupLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiadas tentativas. Tenta novamente mais tarde.' },
});

const preCheckinSubmitLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 10,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiadas tentativas de envio. Tenta novamente mais tarde.' },
});

// Mudar de língua no portal ou no pré-check-in: um clique, sem dados pessoais.
const guestLanguageLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiadas tentativas. Tenta novamente mais tarde.' },
});

// Forgot password — máximo 5 por IP por hora
const forgotPasswordLimiter = rateLimit({
  windowMs: 60 * 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiados pedidos de recuperação. Tenta novamente em 1 hora.' },
});

// OAuth callbacks (Google Calendar/Email/Tasks) — máximo 30 por IP em 15 min.
// O `state` é HMAC-SHA256 truncado a 32 chars (~128 bits de entropia), praticamente
// impossível de brute-forçar, mas o limiter previne abuso do endpoint
// (DoS por chamadas repetidas que tocam DB e disco).
const oauthCallbackLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { success: false, error: 'Demasiadas tentativas. Tenta novamente em 15 minutos.' },
});

// Login por conta, venham as tentativas de onde vierem (ataque distribuído
// por muitos IPs). 50 palavras-passe erradas por hora: um só IP não chega lá
// (o limite por IP são 10 em 15 minutos), por isso não serve para bloquear a
// conta de alguém de propósito. O orçamento é partilhado por todas as rotas que
// verificam a palavra-passe de uma conta (login e aceitação de convite de
// utilizador existente): a chave é sempre o email normalizado.
const ACCOUNT_LOGIN_WINDOW_MS = 60 * 60 * 1000;
const ACCOUNT_LOGIN_MAX = 50;
const ACCOUNT_LOGIN_MESSAGE = { success: false, error: 'Demasiadas tentativas nesta conta. Tenta novamente mais tarde.' };
const accountAttempts = new Map(); // email -> { count, resetAt }

const accountKey = email => String(email || '').trim().toLowerCase();

// Gasta uma tentativa do orçamento da conta. Devolve false (sem gastar) quando
// o orçamento já está esgotado. Conta-se antes de verificar a palavra-passe,
// para que pedidos em paralelo não passem o limite; quem acerta devolve-a.
function consumeAccountAttempt(email, now = Date.now()) {
  const key = accountKey(email);
  let entry = accountAttempts.get(key);
  if (!entry || entry.resetAt <= now) {
    entry = { count: 0, resetAt: now + ACCOUNT_LOGIN_WINDOW_MS };
    accountAttempts.set(key, entry);
  }
  if (entry.count >= ACCOUNT_LOGIN_MAX) return false;
  entry.count += 1;
  return true;
}

// Devolve a tentativa gasta (login bem-sucedido: só contam as falhas).
function refundAccountAttempt(email) {
  const entry = accountAttempts.get(accountKey(email));
  if (entry && entry.count > 0) entry.count -= 1;
}

// Limpeza das contas cujo período já passou, para a memória não crescer.
setInterval(() => {
  const now = Date.now();
  for (const [key, entry] of accountAttempts) if (entry.resetAt <= now) accountAttempts.delete(key);
}, 10 * 60 * 1000).unref();

// Middleware do /login: a conta vem do email do corpo do pedido.
function loginAccountLimiter(req, res, next) {
  const email = req.body?.email;
  if (!consumeAccountAttempt(email)) return res.status(429).json(ACCOUNT_LOGIN_MESSAGE);
  res.on('finish', () => { if (res.statusCode < 400) refundAccountAttempt(email); });
  next();
}

// Todas as rotas públicas (página de reservas, estado, pré-check-in): um teto
// largo por IP contra recolha automática e excesso de pedidos.
const publicApiLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 600, standardHeaders: true, legacyHeaders: false,
  message: { success: false, error: 'Demasiados pedidos. Tenta novamente mais tarde.' },
});

const sensitiveAccountLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => req.user.id,
  message: { success: false, error: 'Demasiadas tentativas nesta conta. Tente novamente em 15 minutos.' },
});
const receiptLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => req.user.organization_id,
  message: { success: false, error: 'Limite de leitura de talões atingido. Tente mais tarde.' },
});
// Desbloqueio da consola da plataforma: só contam as palavras-passe erradas,
// por conta (a rota já exige sessão de dono da instância).
const platformUnlockLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 5, standardHeaders: true, legacyHeaders: false,
  skipSuccessfulRequests: true,
  keyGenerator: req => `plataforma:${req.user.id}`,
  message: { success: false, error: 'Demasiadas tentativas. Tente novamente em 15 minutos.' },
});
// Totais de utilização: 60 envios por minuto por sessão (o browser junta as
// vistas e envia de vez em quando; isto só trava abusos).
const telemetryLimiter = rateLimit({
  windowMs: 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `telemetria:${require('../services/authService').digestToken(req.sessionId)}`,
  message: { success: false, error: 'Demasiados pedidos. Tente novamente mais tarde.' },
});
// Pesquisa de moradas (Nominatim): 10 por minuto por utilizador. O serviço
// ainda espaça os pedidos externos a 1 por segundo no total.
const geocodeLimiter = rateLimit({
  windowMs: 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `geocode:${req.user.id}`,
  message: { success: false, error: 'Demasiadas pesquisas de moradas. Tente novamente dentro de um minuto.' },
});
// Suporte, por conta: pedidos novos e mensagens (cada um pode levar anexos de
// vários MB), para ninguém encher o disco da instância.
const supportTicketLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `suporte-pedido:${req.user.id}`,
  message: { success: false, error: 'Enviou demasiados pedidos de suporte. Tente novamente dentro de uma hora.' },
});
const supportMessageLimiter = rateLimit({
  windowMs: 60 * 60 * 1000, max: 30, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `suporte-mensagem:${req.user.id}`,
  message: { success: false, error: 'Enviou demasiadas mensagens de suporte. Tente novamente dentro de uma hora.' },
});
// Importar já os calendários de um alojamento: pedidos às plataformas, por organização.
const icalSyncLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `ical-importar:${req.user.organization_id}`,
  message: { success: false, error: 'Demasiadas sincronizações seguidas. Tente novamente dentro de alguns minutos.' },
});
// Calendário lido pelas plataformas: por endereço (o teto geral por IP também
// conta). As plataformas leem de hora a hora ou menos.
const icalExportLimiter = rateLimit({
  windowMs: 15 * 60 * 1000, max: 60, standardHeaders: true, legacyHeaders: false,
  keyGenerator: req => `ical-ler:${require('crypto').createHash('sha256').update(String(req.params.file)).digest('hex')}`,
  message: { success: false, error: 'Demasiados pedidos. Tente novamente mais tarde.' },
});
module.exports = {
  icalSyncLimiter, icalExportLimiter, geocodeLimiter, supportTicketLimiter, supportMessageLimiter, telemetryLimiter, platformUnlockLimiter, sensitiveAccountLimiter, receiptLimiter, loginLimiter, loginAccountLimiter, consumeAccountAttempt, refundAccountAttempt, ACCOUNT_LOGIN_MESSAGE, publicApiLimiter, publicBookingLimiter, voucherLimiter, preCheckinLookupLimiter,
  preCheckinSubmitLimiter, guestLanguageLimiter, forgotPasswordLimiter, oauthCallbackLimiter,
};
