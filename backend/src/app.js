require('./services/stagingPolicy').assertStagingEnvironment();
const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const compression = require('compression');
const { initDatabase } = require('./config/database');
const requireAuth = require('./middleware/requireAuth');
const errorHandler = require('./middleware/errorHandler');
const verifyRequestOrigin = require('./middleware/verifyRequestOrigin');
const { clearExpiredSessions } = require('./services/authService');
const { configuredOrigin } = require('./services/publicOrigin');

// Rotas
const reservationRoutes = require('./routes/reservations');
const accommodationRoutes = require('./routes/accommodations');
const calendarRoutes = require('./routes/calendar');
const authRoutes = require('./routes/auth');
const guestRoutes = require('./routes/guests');
const emailTemplateRoutes = require('./routes/emailTemplates');
const expenseRoutes = require('./routes/expenses');
const supplierRoutes = require('./routes/suppliers');
const backupRoutes = require('./routes/backup');
const teamRoutes   = require('./routes/team');
const reportRoutes = require('./routes/reports');
const publicBookingRoutes = require('./routes/publicBooking');
const eventRoutes = require('./routes/events');
const voucherRoutes = require('./routes/vouchers');
const googleTasksRoutes = require('./routes/googleTasks');
const pushRoutes = require('./routes/push');

const app = express();
const IS_PROD = process.env.NODE_ENV === 'production';
// Em produção o pedido chega pelo cloudflared e pelo Docker: dentro do
// contentor vem do gateway da rede Docker (172.x), não do loopback. Sem
// confiar nesse salto, todos os visitantes tinham o mesmo IP e os limites de
// tentativas (login, reservas, pré-check-in) ficavam partilhados por todos.
// O IP do visitante é o último do X-Forwarded-For que não é rede privada.
const DEFAULT_TRUST_PROXY = 'loopback,uniquelocal';
const trustProxy = String(process.env.TRUST_PROXY || (IS_PROD ? DEFAULT_TRUST_PROXY : '')).trim();
if (/^(true|false)$/i.test(trustProxy)) throw new Error('TRUST_PROXY deve indicar proxies concretos; não use true/false.');
if (trustProxy) app.set('trust proxy', trustProxy.split(',').map(value => value.trim()).filter(Boolean));
if (IS_PROD) configuredOrigin();
app.disable('x-powered-by');
// Ambiente de testes: identificado nas respostas e fora dos motores de busca.
if (require('./services/stagingPolicy').isStaging()) {
  app.use((_req, res, next) => {
    res.set({ 'X-App-Environment': 'staging', 'X-Robots-Tag': 'noindex, nofollow, noarchive' });
    next();
  });
}

// Eventos e scripts da aplicação são externos. CSS inline continua necessário
// nos componentes e nos modelos; não dá permissão para executar JavaScript.
const CSP_DIRECTIVES = {
  defaultSrc: ["'self'"],
  scriptSrc: [
    "'self'",
    'https://unpkg.com/lucide@1.17.0/dist/umd/lucide.min.js',
    'https://unpkg.com/leaflet@1.9.4/dist/leaflet.js',
    'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js',
    'https://cdn.jsdelivr.net/npm/heic2any@0.0.4/dist/heic2any.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf/4.2.1/jspdf.umd.min.js',
    'https://cdnjs.cloudflare.com/ajax/libs/jspdf-autotable/5.0.8/jspdf.plugin.autotable.min.js',
    'https://challenges.cloudflare.com', // Cloudflare Turnstile
  ],
  scriptSrcAttr: ["'none'"],
  styleSrc: [
    "'self'",
    "'unsafe-inline'",                  // CSS inline em widgets/templates
    'https://fonts.googleapis.com',
    'https://unpkg.com',                // Leaflet CSS
  ],
  fontSrc: [
    "'self'",
    'https://fonts.gstatic.com',
    'data:',
  ],
  imgSrc: [
    "'self'",
    'data:',                            // upload preview, ícones inline
    'https:',                           // logos de email/etc em CDN externa
    'blob:',                            // canvas captures (XLSX/PDF preview)
  ],
  // connect-src também governa os fetch() feitos DENTRO do service worker —
  // que interceta os CDNs (cache-first). Sem estes hosts, o SW devolve 503
  // para todos os assets externos e a app fica sem ícones/fonts/libs.
  connectSrc: [
    "'self'",
    'https://challenges.cloudflare.com',
    'https://unpkg.com',
    'https://cdn.jsdelivr.net',
    'https://cdnjs.cloudflare.com',
    'https://fonts.googleapis.com',
    'https://fonts.gstatic.com',
  ],
  frameSrc: [
    'https://challenges.cloudflare.com', // widget Turnstile
  ],
  formAction: ["'self'"],
  baseUri: ["'self'"],
  objectSrc: ["'none'"],
  // Previne clickjacking de fora. Só /reservar/<slug>?embed=1 acrescenta os
  // sites que o cliente autorizou (services/bookingEmbed.js); vazio no resto.
  frameAncestors: ["'self'", (_req, res) => (res.locals.embedFrameAncestors || []).join(' ')],
  ...(IS_PROD ? { upgradeInsecureRequests: [] } : {}),
};

// Página de reservas incorporada noutro site (?embed=1): o pacote e os sites
// autorizados da organização, antes do helmet escrever o CSP.
const EMBED_PAGE = /^\/reservar\/([^/]+)\/?$/;
app.use((req, res, next) => {
  if (!['GET', 'HEAD'].includes(req.method) || req.query.embed !== '1') return next();
  const slug = EMBED_PAGE.exec(req.path)?.[1];
  if (!slug) return next();
  try {
    const embed = require('./services/bookingEmbed').embedFor(decodeURIComponent(slug));
    res.locals.embed = embed;
    if (embed?.available && embed.origins.length) res.locals.embedFrameAncestors = embed.origins;
  } catch { /* sem incorporação: fica 'self' */ }
  next();
});
app.use(helmet({
  contentSecurityPolicy: {
    useDefaults: false,
    directives: CSP_DIRECTIVES,
  },
  crossOriginEmbedderPolicy: false,
  // COOP pode partir o popup OAuth (window.close em callback) — desligar.
  crossOriginOpenerPolicy: false,
}));
// O X-Frame-Options (SAMEORIGIN) não sabe listar sites: onde o frame-ancestors
// autoriza outros sites, é ele que decide e o cabeçalho antigo sai.
app.use((_req, res, next) => {
  if (res.locals.embedFrameAncestors?.length) res.removeHeader('X-Frame-Options');
  next();
});
// Carregador que o cliente cola no site dele (frontend/embed.js). É pedido de
// outra origem: fica antes do CORS e com Cross-Origin-Resource-Policy
// cross-origin. O endereço não tem versão; uma hora de cache.
if (process.env.FRONTEND_PATH) {
  app.get('/embed.js', (_req, res) => {
    res.set({ 'Cache-Control': 'public, max-age=3600', 'Cross-Origin-Resource-Policy': 'cross-origin' });
    res.sendFile(path.join(path.resolve(process.env.FRONTEND_PATH), 'embed.js'), {
      headers: { 'Content-Type': 'text/javascript; charset=utf-8' }, cacheControl: false,
    });
  });
}
app.use(compression({ threshold: 1024 }));

// CORS — em produção só aceita a origem do domínio; em dev aceita localhost e túneis
const ALLOWED_ORIGINS_DEV = [
  /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/,
  /^https:\/\/[a-z0-9-]+\.ngrok[a-z0-9.-]*$/,
  /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$/,
  // LAN privada + Tailscale (CGNAT 100.64.0.0/10) + MagicDNS *.ts.net —
  // para abrir a app noutro PC da rede durante o desenvolvimento.
  /^https?:\/\/(10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)(:\d+)?$/,
  /^https?:\/\/100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7])\.\d+\.\d+(:\d+)?$/,
  /^https?:\/\/[a-z0-9-]+(\.[a-z0-9-]+)*\.ts\.net(:\d+)?$/i,
  /^https?:\/\/[a-z0-9-]+(:\d+)?$/i, // hostname simples (MagicDNS curto, ex. http://mac:3001)
];
const ALLOWED_ORIGINS_PROD = [
  /^https?:\/\/santapaciencia\.xyz$/,
];
const ALLOWED_ORIGINS = IS_PROD ? ALLOWED_ORIGINS_PROD : [...ALLOWED_ORIGINS_DEV, /^https?:\/\/santapaciencia\.xyz$/];

app.use(cors({
  origin: function (origin, callback) {
    if (!origin) return callback(null, true);
    if (IS_PROD ? origin === configuredOrigin() : ALLOWED_ORIGINS.some(r => r.test(origin))) return callback(null, true);
    callback(Object.assign(new Error('Origem não permitida pelo CORS: ' + origin), { status: 403, code: 'ORIGIN_NOT_ALLOWED' }));
  },
  credentials: true
}));

// Os parsers maiores só ficam acessíveis depois de autenticar e autorizar.
// Stripe signs the original bytes. This route must precede JSON parsing and
// browser origin/auth middleware; its authentication is the webhook signature.
app.post('/api/stripe/webhook', express.raw({ type: 'application/json', limit: '256kb' }),
  require('./controllers/stripePaymentsController').webhook);
app.use('/api/backup/import', requireAuth, require('./middleware/requireRole')('owner'), express.json({ limit: '100mb' }));
// Logótipo da organização (Área do proprietário → Marca): o mesmo limite dos logótipos dos alojamentos.
app.use('/api/owner/brand/logo', requireAuth, require('./middleware/requireRole')('owner'), express.json({ limit: '15mb' }));
const uploadParser = express.json({ limit: '15mb' });
app.use(['/api/accommodations', '/api/expenses'], (req, res, next) => {
  if (!['POST', 'PUT', 'PATCH'].includes(req.method)) return next();
  requireAuth(req, res, () => require('./middleware/requireRole')('manager')(req, res, () => uploadParser(req, res, next)));
});
// Suporte: só as rotas que recebem anexos (pedido novo e mensagens); na
// consola, só depois de confirmar o admin e a consola desbloqueada.
// Sem distinguir maiúsculas, como o encaminhamento do Express. As rotas voltam
// a aplicar o limite se este reconhecedor falhar (routes/support.js).
const SUPPORT_UPLOADS = /^\/api\/(?:support\/tickets(?:\/[^/]+\/messages)?|platform\/support\/tickets\/[^/]+\/messages)\/?$/i;
app.use((req, res, next) => {
  if (req.method !== 'POST' || !SUPPORT_UPLOADS.test(req.path)) return next();
  requireAuth(req, res, () => {
    if (!/^\/api\/platform\//i.test(req.path)) {
      // Limite por conta antes de ler o corpo (até 15 MB).
      const limiters = require('./middleware/rateLimiter');
      const limiter = /\/messages\/?$/i.test(req.path) ? limiters.supportMessageLimiter : limiters.supportTicketLimiter;
      return limiter(req, res, () => { req.supportLimitApplied = true; uploadParser(req, res, next); });
    }
    require('./middleware/requirePlatformAdmin')(req, res, () => uploadParser(req, res, next));
  });
});
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '256kb', parameterLimit: 200 }));

const path = require('path');

// Servir ficheiros de upload (imagens dos alojamentos)
// Documentos de despesas nunca são recursos públicos.
app.use('/uploads/receipts', requireAuth, require('./middleware/requireRole')('manager'), (req, res, next) => {
  const url = '/uploads/receipts' + req.path;
  const owned = require('./config/database').db.prepare('SELECT 1 FROM expenses WHERE organization_id = ? AND receipt_image = ?').get(req.user.organization_id, url);
  res.set('Cache-Control', 'no-store');
  if (!owned) return res.status(404).json({ success: false, error: 'Documento não encontrado.' });
  next();
}, express.static(path.resolve('./data/uploads/receipts'), { fallthrough: false }));
// Os nomes dos ficheiros carregados são UUID e nunca são reescritos, por isso
// o browser pode guardá-los 30 dias sem voltar a perguntar ao servidor.
const UPLOAD_CACHE = 'public, max-age=2592000';
app.use('/uploads', (req, res, next) => {
  // Impede contornar a rota privada com nomes de pasta percent-encoded.
  if (!/^\/[A-Za-z0-9_.-]+$/.test(req.path)) return res.status(404).end();
  next();
}, async (req, res, next) => {
  // `?crop=<formato>[&w=…]`: recorte da capa ou do logótipo (services/imageCrops).
  if (req.query.crop === undefined) return next();
  const file = await require('./services/imageCropRoute').serve('/uploads' + req.path, req.query);
  if (!file) return res.status(file === null ? 404 : 400).end();
  if (file.status) return res.status(file.status).end();
  // Com `v` (muda quando o recorte muda) a cache é longa; sem ele, curta.
  res.set('Cache-Control', req.query.v ? UPLOAD_CACHE : 'public, max-age=300');
  res.type(file.type);
  res.sendFile(file.file, { dotfiles: 'allow' });
}, async (req, res, next) => {
  // `?w=160|480|1024|1600|2048`: miniatura WebP gerada uma vez e guardada em disco.
  if (req.query.w === undefined) return next();
  const { thumbnail, THUMB_WIDTHS } = require('./services/imageOptimizer');
  const width = Number(req.query.w);
  if (!THUMB_WIDTHS.has(width)) return res.status(400).end();
  const file = await thumbnail('/uploads' + req.path, width);
  if (!file) return res.status(404).end();
  res.set('Cache-Control', UPLOAD_CACHE);
  res.type('image/webp');
  // A pasta `.thumbs` é escondida para o express.static não a servir
  // diretamente; aqui o caminho já foi validado, por isso é permitido.
  res.sendFile(file, { dotfiles: 'allow' });
}, express.static(path.resolve('./data/uploads'), {
  setHeaders(res) { res.setHeader('Cache-Control', UPLOAD_CACHE); },
}));
const appBuild = require('./services/appBuild');
app.use(['/api', '/auth'], (_req, res, next) => {
  res.set('Cache-Control', 'no-store');
  // Versão do frontend servido: o browser deteta uma publicação a meio da sessão.
  if (appBuild.value) res.set('X-App-Build', appBuild.value);
  next();
});

// Servir frontend estático (apenas em produção via Docker)
if (process.env.FRONTEND_PATH) {
  app.use(express.static(process.env.FRONTEND_PATH, {
    setHeaders(res, filePath) {
      const name = path.basename(filePath);
      if (name === 'service-worker.js' || filePath.endsWith('.html')) {
        res.setHeader('Cache-Control', 'no-cache');
      } else if (/[/\\](?:vendor|img)[/\\]/.test(filePath) || /(?:^|[-.])v?\d+(?:\.\d+)+/.test(name)) {
        res.setHeader('Cache-Control', 'public, max-age=604800, immutable');
      } else {
        res.setHeader('Cache-Control', 'public, max-age=0, must-revalidate');
      }
    },
  }));
}

// Inicializar base de dados
initDatabase();
clearExpiredSessions();

// Rotas
// Páginas do hóspede em inglês: antes de tudo o que lhes possa responder.
app.use('/api/public', require('./services/guestLanguage').middleware);
app.use(['/auth', '/api'], verifyRequestOrigin);
app.use('/auth', authRoutes);
app.use('/api/public', require('./middleware/rateLimiter').publicApiLimiter, publicBookingRoutes);
app.use('/api', requireAuth, require('./middleware/staffResponse'));
// Avisos em direto às páginas abertas: a ligação e o aviso depois de cada alteração.
const liveUpdates = require('./services/liveUpdates');
app.get('/api/live', liveUpdates.subscribe);
app.use('/api', liveUpdates.afterWrite);
app.use('/api/reservations', reservationRoutes);
app.use('/api/accommodations', accommodationRoutes);
app.use('/api/calendar', calendarRoutes);
app.use('/api/guests', guestRoutes);
app.use('/api/email-templates', emailTemplateRoutes);
app.use('/api/expenses', expenseRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/backup', backupRoutes);
app.use('/api/team', teamRoutes);
app.use('/api/owner', require('./routes/owner'));
app.use('/api/reports', reportRoutes);
app.use('/api/events', eventRoutes);
app.use('/api/payment-policy', require('./routes/paymentPolicy'));
app.use('/api/vouchers', voucherRoutes);
app.use('/api/tasks', googleTasksRoutes);
app.use('/api/geocode', require('./routes/geocode'));
app.use('/api/push', pushRoutes);
app.use('/api/ops', require('./routes/ops'));
app.use('/api/telemetry', require('./routes/telemetry'));
app.use('/api/support', require('./routes/support'));
app.use('/api/announcements', require('./routes/announcements'));
// Consola da plataforma: depois do requireAuth de /api. O staffResponse só
// esconde chaves que estas respostas não têm e o liveUpdates é silenciado lá.
app.use('/api/platform', require('./routes/platform'));
app.use('/api/embed', require('./routes/embed'));
app.use('/api/siba', require('./routes/siba'));

// Health check
app.get('/health', (req, res) => {
  try {
    require('./config/database').db.prepare('SELECT 1').get();
    res.json({ status: 'ok', apiVersion: 2 });
  } catch { res.status(503).json({ status: 'unavailable' }); }
});

// 404 explícito para /api/* — evita que o SPA catch-all engula erros e
// devolva HTML em vez de JSON para um endpoint que não existe.
app.use('/api', (req, res) => {
  res.status(404).json({ success: false, error: 'Endpoint não encontrado.' });
});

// SPA catch-all: serve index.html para todas as rotas de frontend
if (process.env.FRONTEND_PATH) {
  app.get('/reservar/:slug', (req, res) => {
    const file = path.join(path.resolve(process.env.FRONTEND_PATH), 'public-reservation.html');
    // Incorporada noutro site (?embed=1): sem o pacote, uma página curta a
    // explicar; com ele, a página marcada com data-embed (sem o topo nem o
    // fundo, e fora dos motores de busca: o original é /reservar/<slug>).
    const embed = req.query.embed === '1' ? res.locals.embed : null;
    if (embed && !embed.available) return res.type('html').send(require('./services/bookingEmbed').unavailablePage(req.query.lang));
    // Pré-visualização do link (WhatsApp, Facebook): nome, descrição e o
    // recorte «Partilha» (1.91:1) da capa, no próprio HTML.
    const tags = embed ? '<meta name="robots" content="noindex">' : require('./services/openGraph').bookingTags(req, req.params.slug);
    if (!tags) return res.sendFile(file);
    // Incorporada: o aspeto (tema, letra, cantos, cor) vai já nos atributos de
    // <html>, para não haver um instante com o tema errado. Os valores vêm de
    // listas fechadas e cores #rrggbb (services/embedStyle.js).
    let look = null;
    if (embed) {
      try { look = require('./services/bookingEmbed').pageStyle(embed, req.query, req.get('referer') || ''); } catch { look = null; }
    }
    require('fs').promises.readFile(file, 'utf8')
      .then(html => {
        const page = embed ? html.replace('<html lang="pt" data-layout="novo">', `<html lang="pt" data-layout="novo" data-embed="1"${look?.attributes || ''}>`) : html;
        res.type('html').send(page.replace('</head>', `${tags}${look?.head ? `\n${look.head}` : ''}\n</head>`));
      })
      .catch(() => res.sendFile(file));
  });
  app.get('/reserva/:token', (req, res) => {
    res.sendFile(path.join(path.resolve(process.env.FRONTEND_PATH), 'reservation-status.html'));
  });
  app.get('/pre-checkin/:token', (req, res) => {
    res.sendFile(path.join(path.resolve(process.env.FRONTEND_PATH), 'pre-checkin.html'));
  });
  // Consola da plataforma: página própria, sem segredos (a proteção é a API,
  // requirePlatformAdmin). Sem o ficheiro, 404 em vez da aplicação.
  app.get(['/plataforma', '/plataforma/*rest'], (req, res) => {
    const file = path.join(path.resolve(process.env.FRONTEND_PATH), 'plataforma.html');
    if (!require('fs').existsSync(file)) return res.status(404).end();
    res.sendFile(file);
  });
  app.use((req, res) => {
    res.sendFile(path.join(path.resolve(process.env.FRONTEND_PATH), 'index.html'));
  });
}

// Tratamento global de erros
app.use(errorHandler);

module.exports = app;
