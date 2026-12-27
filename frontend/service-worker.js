/* ═══════════════════════════════════════════════════════════════
   Santa Paciência — Service Worker
   Estratégia: Network-first para API e assets locais (HTML/CSS/JS
               ficam sempre frescos após deploy; cache é só fallback
               offline). Cache-first só para as bibliotecas e letras com
               versão no nome (js/vendor, css/vendor), que nunca mudam.
═══════════════════════════════════════════════════════════════ */

const CACHE_NAME = 'sp-v44';
const CACHE_VERSION = 129;
const CACHE_PREFIX = 'sp-';
const VERSIONED_ASSET = /^\/(?:js|css)\/vendor\/.*\d+\.\d+/;

/* Núcleo da aplicação e páginas públicas: pré-cacheado na instalação */
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/pre-checkin.html',
  '/reservation-status.html',
  '/css/styles.css',
  '/css/styles/base.css',
  '/css/styles/shell.css',
  '/css/styles/alojamentos.css',
  '/css/styles/hospedes.css',
  '/css/styles/emails.css',
  '/css/styles/calendario.css',
  '/css/styles/complementos.css',
  '/css/styles/relatorios.css',
  '/css/anel.css',
  '/css/styles/definicoes.css',
  '/css/styles/formularios.css',
  '/css/styles/proprietario.css',
  '/css/base.css',
  '/css/layout.css',
  '/css/components.css',
  '/css/themes.css',
  '/css/mobile.css',
  '/css/mobile/base.css',
  '/css/mobile/reservas.css',
  '/css/mobile/vouchers-operacoes.css',
  '/css/mobile/hospedes-despesas.css',
  '/css/mobile/alojamentos-eventos.css',
  '/css/mobile/paisagem.css',
  '/css/mobile/ajustes.css',
  '/js/domain/i18n-en.js',
  '/js/domain/i18n.js',
  '/js/public-reservation.js',
  '/js/public-flow.js',
  '/js/public-success.js',
  '/js/features/public-reservation/helpers.js',
  '/js/features/public-reservation/landing.js',
  '/js/features/public-reservation/dados-hospedes.js',
  '/js/features/public-reservation/disponibilidade.js',
  '/js/features/public-reservation/precos.js',
  '/js/features/public-reservation/layout-novo.js',
  '/js/features/public-reservation/submissao.js',
  '/js/features/public-reservation/embed.js',
  '/css/views/dashboard.css',
  '/css/views/reservas.css',
  '/css/views/despesas.css',
  '/css/views/operations.css',
  '/css/views/calendar.css',
  '/css/vendor/flag-icons-7.5.0/flag-icons.min.css',
  '/css/vendor/fontes/inter-6.0.0.css',
  '/css/vendor/fontes/playfair-display-6.0.0.css',
  '/css/vendor/fontes/dm-sans-6.0.0.css',
  '/css/vendor/fontes/ficheiros/inter-latin-wght-normal-6.0.0.woff2',
  '/css/vendor/fontes/ficheiros/playfair-display-latin-wght-normal-6.0.0.woff2',
  '/css/vendor/fontes/ficheiros/dm-sans-latin-wght-normal-6.0.0.woff2',
  '/js/vendor/lucide-1.17.0.min.js',
  '/css/public-reservation.css',
  '/css/public-novo.css',
  '/css/reservation-status.css',
  '/js/app.js',
  '/js/auth.js',
  '/js/state.js',
  '/js/helpers.js',
  '/js/live.js',
  '/js/domain/modules.js',
  '/js/domain/actions.js',
  '/js/index-actions.js',
  '/js/public-reservation-actions.js',
  '/js/ui.js',
  '/js/ui-blocks.js',
  '/js/menu.js',
  '/js/pubsub.js',
  '/js/notifications.js',
  '/js/dashboard.js',
  '/js/pre-checkin.js',
  '/js/reservation-status.js',
  '/js/reservation-status-novo.js',
  '/js/validators.js',
  '/js/domain/pagination.js',
  '/js/domain/event-types.js',
  '/js/domain/channels.js',
  '/js/domain/edit-drafts.js',
  '/js/domain/features.js',
  '/js/domain/telemetry.js',
  '/js/domain/announcements.js',
  '/js/domain/libraries.js',
  '/js/domain/countries.js',
  '/js/domain/dates.js',
  '/js/domain/money.js',
  '/js/domain/image-crops.js',
  '/js/domain/responsive-image.js',
  '/js/domain/reservation-status.js',
  '/js/domain/appearance.js',
  '/css/v2/aparencia.css',
  '/css/v2/painel.css',
  '/js/domain/pricing.js',
  '/js/domain/date-picker.js',
  '/js/domain/swipe.js',
  '/js/domain/anel.js',
  '/js/domain/table-cols.js',
  '/js/domain/export-columns.js',
  '/js/domain/view-prefs.js',
  '/favicon.png',
  // Ícones das notificações: aparecem mesmo com a rede lenta.
  '/img/push/reservation.png', '/img/push/reservation-badge.png',
  '/img/push/request.png', '/img/push/request-badge.png',
  '/img/push/payment.png', '/img/push/payment-badge.png',
  '/img/push/cancellation.png', '/img/push/cancellation-badge.png',
  '/img/push/precheckin.png', '/img/push/precheckin-badge.png',
  '/img/push/summary.png', '/img/push/summary-badge.png',
  '/img/push/app.png', '/img/push/app-badge.png',
];

/* Módulos carregados pela vista que os usa (ver js/domain/features.js).
   Não entram no pré-cache: são guardados em cache no primeiro pedido, pelo
   network-first abaixo. A lista existe para o verificador de recursos poder
   confirmar que o service worker e o registo dizem o mesmo. */
const FEATURE_ASSETS = [
  '/js/reserva-wizard.js',
  '/js/features/reserva-wizard/editor.js',
  '/js/features/reserva-wizard/rascunhos.js',
  '/js/features/reserva-wizard/precos.js',
  '/js/features/reserva-wizard/datas-hospedes.js',
  '/js/features/reserva-wizard/disponibilidade.js',
  '/js/features/reserva-wizard/passos.js',
  '/js/features/reserva-wizard/resumo.js',
  '/js/features/reserva-wizard/guardar.js',
  '/js/reserva-lista.js',
  '/js/features/reserva-lista/lista-dados.js',
  '/js/features/reserva-lista/lista-colunas.js',
  '/js/features/reserva-lista/lista-render.js',
  '/js/features/reserva-lista/lista-v2.js',
  '/js/features/reserva-lista/detalhe.js',
  '/js/features/reserva-lista/detalhe-formularios.js',
  '/js/features/documentos/dados.js',
  '/js/features/documentos/pdf.js',
  '/js/features/documentos/xlsx.js',
  '/js/features/reserva-lista/documentos.js',
  '/js/features/reserva-lista/alojamento-painel.js',
  '/js/features/reserva-lista/acoes.js',
  '/js/features/reserva-lista/exportacao.js',
  '/js/reserva-detalhe-tabs.js',
  '/js/blocks.js',
  '/js/calendario.js',
  '/js/features/calendario/dados.js',
  '/js/features/calendario/mes-agenda.js',
  '/js/features/calendario/paisagem.js',
  '/js/features/calendario/timeline.js',
  '/js/features/calendario/interacoes.js',
  '/js/eventos.js',
  '/js/features/eventos/semana.js',
  '/js/hospedes.js',
  '/js/features/hospedes/paises.js',
  '/js/features/hospedes/lista.js',
  '/js/features/hospedes/lista-v2.js',
  '/js/features/hospedes/detalhe.js',
  '/js/features/hospedes/ficha-v2.js',
  '/js/features/hospedes/exportacao.js',
  '/js/features/siba/pagina.js',
  '/js/features/siba/boletim.js',
  '/js/features/siba/configuracao.js',
  '/js/alojamentos.js',
  '/js/features/alojamentos/galeria.js',
  '/js/features/alojamentos/recortes.js',
  '/js/features/alojamentos/servicos-heranca.js',
  '/js/features/alojamentos/novo-alojamento.js',
  '/js/features/alojamentos/exportacao.js',
  '/js/features/alojamentos/configuracao.js',
  '/js/features/alojamentos/cartoes-v2.js',
  '/js/features/alojamentos/config-v2.js',
  '/js/features/alojamentos/prontidao-emails.js',
  '/js/features/alojamentos/calendarios-ligados.js',
  '/js/despesas.js',
  '/js/features/despesas/resumo-v2.js',
  '/js/relatorios.js',
  '/js/vouchers.js',
  '/js/features/vouchers/bilhetes-v2.js',
  '/js/precos.js',
  '/js/features/notificacoes/pagina.js',
  '/js/features/ajuda/pagina.js',
  '/js/features/ajuda/novo-pedido.js',
  '/js/features/proprietario/pagina.js',
  '/js/features/proprietario/seccoes.js',
  '/js/features/proprietario/gestao.js',
  '/js/features/v2/folha.js',
  '/js/features/v2/barra.js',
  '/js/features/v2/formularios.js',
  '/js/features/v2/janelas.js',
  '/js/invoice.js',
  '/js/features/invoice/historico.js',
  '/js/features/invoice/arquivo.js',
  '/js/features/invoice/composicao.js',
  '/js/features/invoice/auxiliares.js',
  '/js/features/invoice/contexto-v2.js',
  '/js/emails.js',
  '/js/features/emails/blocos.js',
  '/js/features/emails/codes.js',
  '/js/features/emails/editor.js',
  '/js/features/emails/preview.js',
  '/js/fornecedores.js',
  '/js/payment-policy.js',
  '/js/push.js',
  '/js/appearance-settings.js',
];

/* Marcação por vista (frontend/views/*.html), pedida por ensureViewMarkup()
   na primeira abertura — mesma estratégia network-first dos módulos acima,
   nunca pré-cacheada no arranque. */
const VIEW_ASSETS = [
  '/views/reservas.html',
  '/views/calendario.html',
  '/views/eventos.html',
  '/views/alojamentos.html',
  '/views/alojamento-detalhe.html',
  '/views/hospedes.html',
  '/views/hospede-detalhe.html',
  '/views/siba.html',
  '/views/invoice.html',
  '/views/despesas.html',
  '/views/relatorios.html',
  '/views/vouchers.html',
  '/views/precos.html',
  '/views/ajuda.html',
  '/views/proprietario.html',
  '/views/definicoes.html',
  '/views/conta.html',
];

/* ─── Install: pré-cachear assets estáticos ─── */
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      /* addAll falha silenciosamente se algum asset não existir ainda */
      return Promise.allSettled(
        STATIC_ASSETS.map((url) =>
          cache.add(url).catch(() => { /* ignorar assets em falta */ })
        )
      );
    }).then(() => self.skipWaiting())
  );
});

/* ─── Activate: limpar caches antigas ─── */
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys
          .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map((key) => caches.delete(key))
      )
    ).then(() => self.clients.claim())
  );
});

/* ─── Fetch: estratégia por tipo de pedido ─── */
self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);

  /* Ignorar pedidos não-GET e extensões do browser */
  if (request.method !== 'GET') return;
  /* Avisos em direto (EventSource): ligação aberta, direta ao servidor. */
  if (url.pathname === '/api/live') return;
  if (url.protocol === 'chrome-extension:') return;

  // Dados autenticados, documentos e URLs com tokens nunca vão para a Cache API.
  if (url.origin === self.location.origin && !STATIC_ASSETS.includes(url.pathname) &&
      !/^\/(?:js|css|views)\//.test(url.pathname)) {
    event.respondWith(fetch(request, { cache: 'no-store' }));
    return;
  }

  /* Bibliotecas e letras com versão no nome → Cache-first */
  if (url.origin === self.location.origin && VERSIONED_ASSET.test(url.pathname)) {
    event.respondWith(cacheFirst(request));
    return;
  }

  /* Assets locais (HTML, CSS, JS, imagens) → Network-first para updates imediatos */
  if (url.origin === self.location.origin) {
    event.respondWith(networkFirst(request));
    return;
  }
});

/* ─── Estratégias ─── */

async function cacheFirst(request) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    /* Offline e não em cache: devolver página principal em cache */
    if (request.destination === 'document') {
      return caches.match('/') || caches.match('/index.html');
    }
    return new Response('Offline', { status: 503 });
  }
}

async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_NAME);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;
    return new Response(
      JSON.stringify({ error: 'offline', message: 'Sem ligação à internet' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

/* ─── Push Notifications ───
   O servidor (staffNotifier) escolhe o ícone, o ícone da barra do Android e o
   botão de cada tipo de aviso; sem eles, o logótipo. */
self.addEventListener('push', (event) => {
  if (!event.data) return;

  let data;
  try {
    data = event.data.json();
  } catch {
    data = { title: 'Santa Paciência', body: event.data.text() };
  }

  const options = {
    body: data.body || '',
    icon: data.icon || '/img/push/app.png',
    badge: data.badge || '/img/push/app-badge.png',
    tag: data.tag || 'sp-notification',
    // Aviso novo com a mesma etiqueta (mesma reserva) volta a tocar em vez de substituir em silêncio.
    renotify: Boolean(data.renotify && data.tag),
    data: { url: data.url || '/' },
    requireInteraction: data.requireInteraction || false,
    actions: Array.isArray(data.actions) ? data.actions.slice(0, 2) : [],
  };

  event.waitUntil(
    self.registration.showNotification(data.title || 'Santa Paciência', options)
  );
});

// Tocar na notificação ou no seu botão («Ver reserva») abre o mesmo endereço.
self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const targetUrl = event.notification.data?.url || '/';

  event.waitUntil((async () => {
    const windowClients = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    /* Só janelas da app (excluir páginas públicas, que não têm o handler de message) */
    const isApp = (w) => {
      const p = new URL(w.url).pathname;
      return !p.startsWith('/pre-checkin') && !p.startsWith('/plataforma') && !p.startsWith('/reservar') && !/^\/reserva\//.test(p);
    };
    const client = windowClients.find((w) => new URL(w.url).origin === self.location.origin && isApp(w));
    if (client) {
      if ('focus' in client) await client.focus();
      client.postMessage({ type: 'sp-navigate', url: targetUrl });
      return;
    }
    if (clients.openWindow) await clients.openWindow(targetUrl);
  })());
});
