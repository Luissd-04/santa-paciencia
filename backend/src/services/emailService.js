// Lido em cada envio: desligar o email (EMAIL_ENABLED=false) não exige reiniciar módulos.
const emailDisabled = () => process.env.EMAIL_ENABLED === 'false' || require('./stagingPolicy').isStaging();
const { httpError } = require('./httpError');

// Lido no momento do envio (e não desestruturado), para a ligação Gmail poder
// ser substituída nos testes.
const googleEmail = require('../config/googleEmail');
const composer = require('./emailComposer');
const guestLanguage = require('./guestLanguage');

const { isDeliverableEmail, isPlaceholderEmail } = require('./emailAddress');

async function sendMail(organizationId, { to, subject, html, bcc, threadId, inReplyTo, references }) {
  if (emailDisabled() || !require('./orgPolicy').externalAllowed(organizationId)) return null;
  if (isPlaceholderEmail(to)) {
    console.warn('⚠️ Email não enviado: destinatário sem endereço real');
    return null;
  }
  if (!organizationId || !googleEmail.isEmailAuthenticated(organizationId)) {
    console.warn('⚠️ Email não enviado: Gmail não ligado para a organização', organizationId || '(sem organização)');
    return null;
  }
  const info = googleEmail.getEmailConnectionInfo(organizationId);
  const fromName = getEmailSettings(null, organizationId).property_name;
  const from = info.email ? `${fromName} <${info.email}>` : fromName;
  return googleEmail.sendViaGmail(organizationId, { to, subject, html, from, bcc: bcc || undefined, threadId, inReplyTo, references });
}

// Janela horária de envio de um template (ex.: só entre as 09:00 e as 20:00).
// Sem janela definida, envia sempre que for chamado.
function isWithinSendWindow(template, now = new Date()) {
  if (!template.window_start || !template.window_end) return true;
  const [sh, sm] = template.window_start.split(':').map(Number);
  const [eh, em] = template.window_end.split(':').map(Number);
  if (Number.isNaN(sh) || Number.isNaN(eh)) return true;
  const { hour, minute } = require('./dates').localTime(now);
  const cur = hour * 60 + minute;
  const start = sh * 60 + (sm || 0);
  const end = eh * 60 + (em || 0);
  return start <= end ? (cur >= start && cur <= end) : (cur >= start || cur <= end);
}

// Próxima abertura da janela de envio do modelo (no fuso do alojamento).
function nextWindowStart(template, now = new Date()) {
  const dates = require('./dates');
  const today = dates.localDay(now);
  const start = dates.zonedDateTime(today, template.window_start);
  return start > now ? start : dates.zonedDateTime(dates.addDays(today, 1), template.window_start);
}

const BRAND_COLOR = composer.PALETTE.brand;
const ACCENT_COLOR = composer.PALETTE.accent;

// Escape de HTML para dados do hóspede/reserva interpolados nos templates (S10).
// O nome/email vêm do formulário público — sem escape, permitem injetar
// links de phishing ou partir a estrutura do email enviado ao owner.
const escapeHtml = composer.escapeHtml;

// Versão escapada das vars para uso em corpos HTML (o subject usa as raw,
// porque é texto simples — entidades HTML apareceriam literalmente).
function escapeVars(vars) {
  const out = {};
  for (const [key, value] of Object.entries(vars)) out[key] = escapeHtml(value);
  return out;
}

// Logótipo configurável por alojamento (herdado pelas suites do principal —
// ver services/accommodationInheritance.js). Guardado como caminho relativo
// (/uploads/...) — resolve para absoluto porque os clientes de email
// carregam a imagem a partir da internet, não do servidor local. Sem logótipo,
// o cabeçalho mostra o nome do alojamento em texto (emailComposer.buildHeader):
// nunca a marca de outra organização.
function resolveLogoUrl(value) {
  if (!value) return '';
  if (/^https?:\/\//i.test(value)) return value;
  try { return require('./publicLinks').absoluteUrl(value); } catch { return ''; }
}

// Aceita string JSON crua (linha da base) ou já em array (chamadas em teste).
function parseSocialLinksEnabled(value) {
  if (Array.isArray(value)) return value;
  if (typeof value !== 'string' || !value) return null;
  try {
    const parsed = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Dados de cada email ao hóspede: só os do alojamento (herdados do principal
// pelas suites) e, quando o alojamento não os tem, os da organização. Nada
// vem fixo no código: um dado em falta fica vazio, e emailReadiness decide se
// o email pode sair assim.
function getEmailSettings(accommodation, organizationId) {
  const { db } = require('../config/database');
  const orgId = organizationId || accommodation?.organization_id;
  const keys = ['checkin_time','checkout_time','social_facebook','social_instagram','social_website','social_tripadvisor',
                'property_name','property_address','license_number','email_contact','payment_instructions'];
  let s = {};
  try { if (orgId) s = require('./settingsService').getMany(orgId, keys); } catch { s = {}; }
  const org = orgId ? db.prepare('SELECT name, logo_url FROM organizations WHERE id = ?').get(orgId) : null;

  // Sem alojamento (pré-visualização da organização, avisos à equipa): o único
  // alojamento principal, se houver só um. Com vários, a organização.
  if (!accommodation && orgId) {
    const roots = db.prepare(`SELECT * FROM accommodations
      WHERE organization_id = ? AND (parent_id IS NULL OR parent_id = '') LIMIT 2`).all(orgId);
    if (roots.length === 1) accommodation = roots[0];
  }
  const a = accommodation ? resolveAccommodationInheritance(accommodation, orgId) : {};
  // A marca é a do alojamento principal: um quarto aparece como «Casa do Monte».
  const parent = a.parent_id ? db.prepare('SELECT name, license_number FROM accommodations WHERE id = ? AND organization_id = ?').get(a.parent_id, orgId) : null;
  const brand = parent?.name || (accommodation ? a.name : '') || s.property_name || org?.name || '';
  const cityLine = [a.postal_code, a.city].filter(Boolean).join(' ');
  const address = a.address ? [a.address, cityLine].filter(Boolean).join(', ') : '';
  return {
    checkin_time:     a.checkin_time  || s.checkin_time  || '',
    checkout_time:    a.checkout_time || s.checkout_time || '',
    facebook:         a.social_facebook    || s.social_facebook    || '',
    instagram:        a.social_instagram   || s.social_instagram   || '',
    website:          a.social_website     || s.social_website     || '',
    tripadvisor:      a.social_tripadvisor || s.social_tripadvisor || '',
    // null = mostrar todos os configurados (omisso, comportamento anterior
    // a este campo); um array filtra o bloco "Acompanhe-nos" mesmo que o
    // link esteja preenchido.
    social_links_enabled: parseSocialLinksEnabled(a.email_social_links),
    property_name:    brand,
    property_address: address || s.property_address || '',
    license_number:   a.license_number || parent?.license_number || s.license_number || '',
    email_contact:    a.contact_email || s.email_contact || '',
    // Como pagar sem Stripe (Definições → Pagamentos): vale para toda a organização.
    payment_instructions: String(s.payment_instructions || '').trim(),
    phone:            a.contact_phone || '',
    arrival_instructions:  a.arrival_instructions || '',
    entry_instructions:    a.entry_instructions || '',
    checkout_instructions: a.checkout_instructions || '',
    review_url:       a.review_url || '',
    no_wifi:          Boolean(a.no_wifi),
    booking_url:      bookingUrl(a, parent, orgId),
    // Sem logótipo próprio (nem herdado do principal): o da organização.
    logo_url:         resolveLogoUrl(a.logo_url || org?.logo_url),
  };
}

// Página pública de reservas do alojamento (a do principal, num quarto).
function bookingUrl(a, parent, orgId) {
  try {
    const { db } = require('../config/database');
    const slug = a.public_slug || (a.parent_id ? db.prepare('SELECT public_slug FROM accommodations WHERE id = ? AND organization_id = ?').get(a.parent_id, orgId)?.public_slug : '');
    return slug ? require('./publicLinks').absoluteUrl(`/reservar/${encodeURIComponent(slug)}`) : '';
  } catch { return ''; }
}

// O desenho vive todo em emailComposer.js — envio e pré-visualização usam a
// mesma composição, por isso não podem divergir. baseTemplate() mantém-se como
// ponto de entrada porque há mensagens avulsas (pagamento, pré-check-in,
// notificação ao owner) que compõem o conteúdo em código e não por template.
function baseTemplate(content, settings, options = {}) {
  const s = settings || getEmailSettings();
  return composer.composeEmail(composer.sanitizeBodyHtml(content, { placeholders: false }), s, options);
}

// Mantido para os testes e chamadas antigas; o bloco social passou a ser
// inserido pelo próprio corpo do template, via {{acompanhe_nos}}, porque só o
// email de boas-vindas o mostra (ver prints de referência).
function buildSocialButtons(settings) {
  return composer.buildSocialBlock(settings || getEmailSettings());
}

// Como cada estado de reserva se apresenta ao hóspede: etiqueta, cor, frase
// principal e mensagem. O modelo "confirmacao" dispara na criação da reserva,
// que aceita pré-reserva, pendente e aguardar_pagamento — sem isto uma reserva
// por aprovar chegava ao hóspede anunciada como confirmada.
const CONFIRMED = {
  title: 'Reserva confirmada', eyebrow: 'Reserva confirmada', tone: 'ok',
  headline: (v, t) => v.data_checkin_extenso ? t`Está tudo pronto para ${v.data_checkin_extenso}` : t('A sua reserva está confirmada'),
  message: 'A sua reserva está confirmada. Guardámos aqui o essencial.',
};
const STATUS_PRESENTATION = {
  confirmada: CONFIRMED,
  check_in: CONFIRMED,
  checkin: CONFIRMED,
  checked_in: CONFIRMED,
  pre_reserva:        { title: 'Pré-reserva', eyebrow: 'Pré-reserva', tone: 'muted', headline: (_v, t) => t('Datas guardadas para si'),
    message: 'Guardámos estas datas para si. Falta confirmar a reserva; entramos em contacto com os próximos passos.' },
  pendente:           { title: 'Pedido de reserva recebido', eyebrow: 'Pedido recebido', tone: 'muted', headline: (_v, t) => t('Recebemos o seu pedido'),
    message: 'Vamos confirmar a disponibilidade e responder em breve. Ainda não precisa de pagar nada.' },
  aguardar_pagamento: { title: 'Reserva por confirmar', eyebrow: 'Aguarda o sinal', tone: 'warn', headline: (_v, t) => t('Falta o sinal para confirmar'),
    message: 'Guardámos as datas. A reserva fica confirmada assim que recebermos o sinal.' },
  cancelada:          { title: 'Reserva cancelada', eyebrow: 'Reserva cancelada', tone: 'muted', headline: (_v, t) => t('A sua reserva foi cancelada'),
    message: 'A sua reserva foi cancelada.' },
};

const STATUS_FALLBACK = { title: 'A sua reserva', eyebrow: '', tone: 'brand', headline: (_v, t) => t('A sua reserva'), message: 'Aqui ficam os detalhes da sua reserva.' };

function statusPresentation(reservation) {
  const pres = STATUS_PRESENTATION[String(reservation?.status || '').toLowerCase()] || STATUS_FALLBACK;
  const t = guestLanguage.translator(guestLanguage.languageOf(reservation));
  return { ...pres, title: t(pres.title), eyebrow: pres.eyebrow && t(pres.eyebrow), message: t(pres.message), headline: v => pres.headline(v, t) };
}

const plural = (n, one, many) => `${n} ${Number(n) === 1 ? one : many}`;

// Blocos gerados pelo servidor e inseridos no corpo por {{nome}}. Ao contrário
// das variáveis de texto (que são escapadas), estes são HTML de confiança —
// por isso são construídos aqui e nunca a partir do que o utilizador escreve.
function buildBlocks(vars, settings, reservation) {
  const lang = guestLanguage.languageOf(reservation);
  const t = guestLanguage.translator(lang);
  const full = Boolean(vars.pagamento_total);   // sem política: paga-se o total, não há «sinal»
  const pres = full && String(reservation?.status || '').toLowerCase() === 'aguardar_pagamento'
    ? { ...statusPresentation(reservation), eyebrow: t('Aguarda o pagamento'), headline: () => t('Falta o pagamento para confirmar'),
      message: t('Guardámos as datas. A reserva fica confirmada assim que recebermos o pagamento.') }
    : statusPresentation(reservation);
  const s = settings || {};
  const status = String(reservation?.status || '').toLowerCase();
  const esc = escapeHtml;
  const button = (url, label, options) => composer.buildButton(url, label, options);
  const cardRows = [
    { label: t('Alojamento'), value: vars.alojamento },
    { label: t('Check-in'),   value: vars.data_checkin  ? t`${vars.data_checkin} às ${vars.hora_checkin}` : '' },
    { label: t('Check-out'),  value: vars.data_checkout ? t`${vars.data_checkout} até às ${vars.hora_checkout}` : '' },
    { label: t('Noites'),     value: vars.noites },
    { label: t('Hóspedes'),   value: vars.num_hospedes },
    { label: t('Referência'), value: vars.referencia },
  ];
  const stay = composer.buildStay({ lang,
    checkin: vars.data_checkin_curta, checkinNote: vars.hora_checkin ? t`a partir das ${vars.hora_checkin}` : '',
    checkout: vars.data_checkout_curta, checkoutNote: vars.hora_checkout ? t`até às ${vars.hora_checkout}` : '',
    summary: [vars.alojamento, vars.noites && plural(vars.noites, t('noite'), t('noites')), vars.num_hospedes && plural(vars.num_hospedes, t('hóspede'), t('hóspedes')), vars.referencia && t`Ref. ${vars.referencia}`].filter(Boolean).join(' · '),
  });
  const progress = composer.buildPaymentProgress({ lang,
    paid: vars.total_pago, total: vars.total, missing: vars.valor_em_falta, deadline: vars.prazo_pagamento_curto,
    percent: vars.percentagem_paga, settled: Boolean(vars.pagamento_liquidado),
  });
  const mapButton = button(vars.link_mapa, t('Como chegar'), { secondary: true });
  const precheckinDone = Boolean(reservation?.precheckin_submitted_at);

  // O que o hóspede faz a seguir, segundo o estado da reserva.
  const nextStep = {
    confirmada: () => (vars.link_pre_checkin && !precheckinDone
      ? composer.buildNote({ heading: t('Próximo passo'), html: t('Complete o pré-check-in: hora de chegada e dados dos hóspedes.') })
        + button(vars.link_pre_checkin, t('Fazer o pré-check-in'))
      : '') + mapButton,
    aguardar_pagamento: () => button(vars.link_reserva, `${full ? t('Pagar a reserva') : t('Pagar o sinal')}${vars.valor_sinal ? ` · ${vars.valor_sinal}` : ''}`),
    pendente: () => composer.buildSteps([t('Confirmamos a disponibilidade'), full ? t('Enviamos o link para pagar a reserva') : t('Enviamos o link para pagar o sinal'), t('Prepara a chegada com o pré-check-in')])
      + button(vars.link_reserva, t('Acompanhar o pedido'), { secondary: true }),
    pre_reserva: () => button(vars.link_reserva, t('Ver a reserva'), { secondary: true }),
  };
  nextStep.check_in = nextStep.confirmada;

  const para = composer.buildParagraph;
  const label = composer.buildSectionLabel;
  const strong = value => `<strong>${esc(value)}</strong>`;
  const depositDue = Boolean(vars.valor_sinal);
  const reason = vars.motivo_cancelamento;
  const checkoutSteps = String(s.checkout_instructions || '').split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  const entryCodes = [
    { label: t('Código da porta'), value: vars.codigo_porta && vars.codigo_porta !== '—' ? vars.codigo_porta : '' },
    ...(!s.no_wifi && vars.wifi_password && vars.wifi_password !== '—' ? [
      { label: t('Rede Wi-Fi'), value: vars.wifi_nome && vars.wifi_nome !== '—' ? vars.wifi_nome : '' },
      { label: t('Senha do Wi-Fi'), value: vars.wifi_password },
    ] : []),
  ];
  const cancellation = {
    ttl: { eyebrow: t('Pedido expirado'), headline: t('Não conseguimos confirmar o seu pedido'),
      text: t`O seu pedido para ${strong(vars.datas_curtas)} em ${strong(vars.alojamento)} não chegou a ser confirmado e as datas ficaram livres. Não lhe foi cobrado nada.`, rebook: true },
    deposit: { eyebrow: t('Prazo terminado'), headline: t('As datas voltaram a ficar livres'),
      text: t`Não recebemos ${full ? t('o pagamento') : t('o sinal')} da sua reserva para ${strong(vars.datas_curtas)} em ${strong(vars.alojamento)} dentro do prazo, por isso as datas voltaram a ficar livres. Não lhe foi cobrado nada.`, rebook: true },
    // Pagamento online que entrou depois de a reserva ser cancelada.
    payment_after: { eyebrow: t('Reserva cancelada'), headline: t('Vamos tratar do reembolso'),
      text: t`A sua reserva (${strong(vars.alojamento)}) estava cancelada quando recebemos ${vars.valor_pagamento ? t`o pagamento de ${strong(vars.valor_pagamento)}` : t('um pagamento')}. O alojamento vai tratar do reembolso e entra em contacto consigo. Não precisa de fazer nada.` },
    // A equipa recusou um pedido ainda por aprovar: não houve reserva a cancelar.
    refused: { eyebrow: t('Pedido não aceite'), headline: t('Não foi possível aceitar o seu pedido'),
      text: t`Lamentamos, mas o seu pedido para ${strong(vars.datas_curtas)} em ${strong(vars.alojamento)} não pôde ser aceite. As datas escolhidas já não estão disponíveis para si${s.booking_url ? t('; pode escolher outras datas na nossa página de reservas') : ''}. Não lhe foi cobrado nada.`,
      rebook: true, rebookLabel: t('Escolher outras datas') },
    staff: { eyebrow: t('Reserva cancelada'), headline: t('A sua reserva foi cancelada'),
      text: t`A sua reserva (${strong(vars.alojamento)}) foi cancelada. Se não esperava este email ou tem alguma pergunta, responda a esta mensagem.` },
    guest: { eyebrow: t('Reserva cancelada'), headline: t('A sua reserva foi cancelada'),
      text: t`Confirmamos o cancelamento da sua reserva (${strong(vars.alojamento)}).` },
  }[reason] || { eyebrow: t('Reserva cancelada'), headline: t('A sua reserva foi cancelada'),
    text: t`A sua reserva (${strong(vars.alojamento)}) foi cancelada.` };

  return {
    // ── Reserva aceite (pedido aprovado pela equipa) ──
    titulo_aceite: composer.buildTitle(depositDue
      ? { eyebrow: t('Reserva aceite'), tone: 'ok', headline: t('Aceitámos o seu pedido') }
      : { eyebrow: t('Reserva confirmada'), tone: 'ok', headline: t('Está tudo marcado') }),
    mensagem_aceite: depositDue
      ? para(t`Aceitámos o seu pedido. Para confirmar a reserva, falta pagar ${full ? '' : t('o sinal de ')}${strong(vars.valor_sinal)}${vars.prazo_sinal ? t` até ${strong(vars.prazo_sinal)}. Depois disso, as datas voltam a ficar livres` : ''}.`)
      : para(t`Aceitámos o seu pedido e a sua reserva (${strong(vars.alojamento)}) está confirmada.`),
    botao_pagar_sinal: depositDue && vars.pagamento_online
      ? button(vars.link_reserva, `${full ? t('Pagar a reserva') : t('Pagar o sinal')} · ${vars.valor_sinal}`)
        + para(t('Pagamento seguro através da Stripe.'), 'font-size:13.5px;text-align:center;margin:6px 0 0;')
      // Sem pagamentos online: as instruções do alojamento, no lugar do botão.
      : depositDue && vars.instrucoes_pagamento
      ? composer.buildNote({ heading: t('Como pagar'), html: esc(vars.instrucoes_pagamento).replace(/\r?\n/g, '<br>')
        + `<br><br>${t`Indique a referência ${strong(vars.referencia)} no pagamento. Assim que o recebermos, confirmamos a reserva.`}` })
      : '',
    proximo_pre_checkin: vars.link_pre_checkin && !precheckinDone && status !== 'cancelada'
      ? label(t('A seguir')) + para(t('Complete o pré-check-in: hora de chegada e dados de cada hóspede, que a lei nos obriga a registar.'))
        + button(vars.link_pre_checkin, t('Fazer o pré-check-in'), { secondary: true })
      : '',

    // ── Pagamento recebido ──
    mensagem_pagamento: vars.pagamento_confirma && vars.pagamento_liquidado
      ? para(t`Obrigado. Recebemos o pagamento de ${strong(vars.valor_pagamento)}: a sua reserva (${strong(vars.alojamento)}) está confirmada e paga na totalidade.`)
      : vars.pagamento_confirma
      ? para(vars.valor_sinal_exigido && vars.valor_sinal_exigido !== vars.valor_pagamento
        ? t`Obrigado. Recebemos ${strong(vars.valor_pagamento)}, que completam o sinal de ${strong(vars.valor_sinal_exigido)}: a sua reserva (${strong(vars.alojamento)}) está confirmada.`
        : t`Obrigado. Recebemos o sinal de ${strong(vars.valor_pagamento)} e a sua reserva (${strong(vars.alojamento)}) está confirmada.`)
      : para(t`Obrigado. Registámos o pagamento de ${strong(vars.valor_pagamento)} da sua reserva (${strong(vars.alojamento)}).${vars.pagamento_liquidado ? t(' Não falta pagar nada.')
        : vars.valor_sinal ? t` Para confirmar a reserva ainda falta ${strong(vars.valor_sinal)}${vars.prazo_sinal ? t` até ${strong(vars.prazo_sinal)}` : ''}.` : ''}`),

    // ── Tudo para a sua chegada ──
    como_chegar: s.property_address || s.arrival_instructions
      ? label(t('Como chegar')) + para([s.property_address ? strong(s.property_address) : '', esc(s.arrival_instructions || '')].filter(Boolean).join('<br>'))
        + button(vars.link_mapa, t('Abrir no mapa'), { secondary: true })
      : '',
    como_entrar: s.entry_instructions || entryCodes.some(c => c.value)
      ? label(t('Como entrar')) + (s.entry_instructions ? para(esc(s.entry_instructions)) : '') + composer.buildCodes(entryCodes)
      : '',
    dia_saida: label(vars.hora_checkout ? t`No dia da saída · até às ${vars.hora_checkout}` : t('No dia da saída'))
      + (checkoutSteps.length ? composer.buildChecklist(checkoutSteps) : '')
      + para(t('Precisa de sair mais tarde? Responda a este email: se o alojamento estiver livre, tentamos ajudar.')),

    // ── Cancelamento, segundo o motivo ──
    titulo_cancelamento: composer.buildTitle({ eyebrow: cancellation.eyebrow, tone: 'muted', headline: cancellation.headline }),
    mensagem_cancelamento: para(cancellation.text),
    botao_novo_pedido: cancellation.rebook ? button(s.booking_url, cancellation.rebookLabel || t('Fazer um novo pedido')) : '',

    // ── Título segundo o estado (modelo da reserva) ──
    titulo_reserva: composer.buildTitle({ eyebrow: pres.eyebrow, tone: pres.tone, headline: pres.headline(vars) }),
    estadia: stay,
    // Pedidos ainda sem pagamento mostram só o total previsto.
    resumo_pagamento: ['pendente', 'pre_reserva'].includes(status)
      ? composer.buildRows([{ label: t('Total previsto'), value: vars.total }])
      : progress,
    proximo_passo: (nextStep[status] || (() => ''))(),
    // Portal do hóspede («A sua reserva»): o passo do momento e o botão para
    // a página da reserva, que já tem o pagamento e o pré-check-in.
    proximo_passo_portal: (() => {
      const note = html => composer.buildNote({ heading: t('Próximo passo'), html });
      const portal = labelText => button(vars.link_reserva, labelText);
      if (status === 'cancelada') return '';
      if (status === 'pendente') return note(t('Estamos a confirmar a disponibilidade. Avisamos por email assim que o pedido for aceite; até lá não precisa de pagar nada.'))
        + portal(t('Acompanhar o pedido'));
      if (['aguardar_pagamento', 'pre_reserva'].includes(status) && depositDue) {
        return note(t`Para confirmar a reserva, falta pagar ${full ? '' : t('o sinal de ')}${strong(vars.valor_sinal)}${vars.prazo_sinal ? t` até ${strong(vars.prazo_sinal)}` : ''}.`)
          + portal(vars.pagamento_online ? `${full ? t('Pagar a reserva') : t('Pagar o sinal')} · ${vars.valor_sinal}` : t('Ver a reserva'));
      }
      if (['confirmada', 'check_in'].includes(status) && !precheckinDone) {
        return note(t('Complete o pré-check-in: hora de chegada e dados de cada hóspede, que a lei nos obriga a registar.'))
          + portal(t('Fazer o pré-check-in'));
      }
      if (['confirmada', 'check_in'].includes(status) && !vars.pagamento_liquidado) {
        return note(t`Falta pagar ${strong(vars.valor_em_falta)}${vars.prazo_pagamento ? t` até ${strong(vars.prazo_pagamento)}` : ''}.`)
          + portal(vars.pagamento_online ? t`Pagar ${vars.valor_em_falta}` : t('Ver a reserva'));
      }
      if (status === 'check_out') return portal(t('Ver a reserva'));
      return note(t('Está tudo tratado. Perto da chegada, enviamos as informações para chegar e entrar.')) + portal(t('Ver a reserva'));
    })(),
    contacto: composer.buildContactLine({ ...s, lang }),
    botao_mapa: mapButton,

    // ── Pré-check-in ──
    titulo_pre_checkin: composer.buildTitle({ eyebrow: t('Falta um passo'), tone: 'warn', headline: t('Complete o pré-check-in') }),
    lista_pre_checkin: composer.buildChecklist([t('Hora prevista de chegada'), t('Nome e documento de cada hóspede (obrigatório por lei)'), t('Pedidos especiais (berço, almofadas, alergias)')]),
    botao_pre_checkin: button(vars.link_pre_checkin, t('Completar o pré-check-in')),

    // ── Chegada ──
    titulo_chegada: composer.buildTitle({ eyebrow: t('Chegada'), tone: 'ok', headline: t('Tudo para a sua chegada') }),
    // Só com a reserva paga na totalidade (emailEligibility): sem isso os
    // códigos chegam vazios e as linhas não aparecem.
    // O nome da rede fica num valor (e não no rótulo em maiúsculas): tem de
    // aparecer exatamente como está escrito.
    codigos_acesso: composer.buildCodes([
      { label: t('Código da porta'), value: vars.codigo_porta && vars.codigo_porta !== '—' ? vars.codigo_porta : '' },
      ...(vars.wifi_password && vars.wifi_password !== '—' ? [
        { label: t('Rede Wi-Fi'), value: vars.wifi_nome && vars.wifi_nome !== '—' ? vars.wifi_nome : '' },
        { label: t('Senha do Wi-Fi'), value: vars.wifi_password },
      ] : []),
    ]),

    // ── Durante a estadia ──
    titulo_boas_vindas: composer.buildTitle({ headline: vars.primeiro_nome ? t`Boas-vindas, ${vars.primeiro_nome}` : t`Boas-vindas a ${s.property_name || vars.alojamento}` }),
    info_estadia: composer.buildRows([
      { label: 'Wi-Fi', value: vars.wifi_nome && vars.wifi_nome !== '—' ? vars.wifi_nome : '' },
      { label: t('Senha'), value: vars.wifi_password && vars.wifi_password !== '—' ? vars.wifi_password : '' },
      { label: t('Check-out'), value: vars.data_checkout_curta ? t`${vars.data_checkout_curta}, até às ${vars.hora_checkout}` : '' },
    ]),
    botao_alojamento: button(s.website, t('Conhecer o alojamento'), { secondary: true }),

    // ── Saída e depois ──
    titulo_checkout: composer.buildTitle({ eyebrow: t('Lembrete'), tone: 'muted', headline: vars.data_checkout_curta ? t`Check-out ${vars.data_checkout_curta}, até às ${vars.hora_checkout}` : t('Lembrete de check-out') }),
    lista_checkout: composer.buildChecklist([t('Deixe as chaves conforme o combinado'), t('Feche as janelas e desligue as luzes e o ar condicionado'), t('Verifique se não fica nada esquecido')]),
    nota_checkout_tardio: composer.buildNote({ heading: t('Precisa de mais tempo?'), html: t('Responda a este email: se o alojamento estiver livre, tentamos ajudar com um check-out mais tarde.') }),
    titulo_obrigado: composer.buildTitle({ eyebrow: t('Obrigado'), tone: 'brand', headline: vars.primeiro_nome ? t`Obrigado pela visita, ${vars.primeiro_nome}` : t('Obrigado pela visita') }),
    botao_avaliar: composer.buildButtonPair(
      { url: s.review_url || s.tripadvisor, label: t('Deixar uma avaliação') },
      { url: s.booking_url, label: t('Voltar a reservar') }),

    // ── Cancelamento ──
    resumo_cancelamento: composer.buildRows([
      { label: t('Alojamento'), value: vars.alojamento },
      { label: t('Datas'), value: vars.datas_curtas },
      { label: t('Referência'), value: vars.referencia },
    ]),
    titulo_reembolso: composer.buildTitle({ eyebrow: t('Reserva cancelada'), tone: 'muted', headline: vars.valor_reembolso ? t`Reembolso de ${vars.valor_reembolso}` : t('A sua reserva foi cancelada') }),
    resumo_reembolso: composer.buildRows([
      { label: t('Total pago'), value: vars.total_pago },
      { label: t('A devolver'), value: vars.valor_reembolso },
    ]),

    // ── Reserva alterada (datas ou total mudados com pagamento feito) ──
    titulo_alteracao: composer.buildTitle({ eyebrow: t('Reserva alterada'), tone: 'warn', headline: t('Alterámos a sua reserva') }),
    mensagem_alteracao: para(t`Fizemos uma alteração à sua reserva (${strong(vars.alojamento)}). ${status === 'cancelada' ? '' : t('A reserva continua confirmada.')} Aqui ficam os valores atuais.`),
    resumo_alteracao: composer.buildRows([
      { label: t('Datas'), value: vars.alteracao_datas_antes ? t`${vars.datas_curtas} (antes: ${vars.alteracao_datas_antes})` : vars.datas_curtas },
      { label: t('Total'), value: vars.alteracao_total_antes ? t`${vars.total} (antes: ${vars.alteracao_total_antes})` : vars.total },
      { label: t('Já pago'), value: vars.total_pago },
      { label: vars.alteracao_a_devolver ? t('A devolver') : t('Falta pagar'), value: vars.alteracao_a_devolver || (vars.pagamento_liquidado ? t('Nada') : vars.valor_em_falta) },
      { label: t('Referência'), value: vars.referencia },
    ]),
    aviso_alteracao: vars.alteracao_a_devolver
      ? composer.buildNote({ heading: t('Diferença a devolver'), html: t`Já pagou mais do que o novo total. O alojamento entra em contacto consigo para devolver ${esc(vars.alteracao_a_devolver)}.` })
      : (!vars.pagamento_liquidado && vars.alteracao_prazo
        ? composer.buildNote({ tone: 'warn', heading: t('Falta pagar'), html: t`Faltam ${strong(vars.valor_em_falta)}, até ${strong(vars.alteracao_prazo)}. Pode pagar na página da sua reserva.` })
        : ''),

    // ── Pagamentos ──
    titulo_pagamento: composer.buildTitle(vars.pagamento_confirma && !vars.pagamento_liquidado
      ? { eyebrow: t('Reserva confirmada'), tone: 'ok', headline: vars.valor_sinal_exigido || vars.valor_pagamento ? t`Recebemos o sinal de ${vars.valor_sinal_exigido || vars.valor_pagamento}` : t('Recebemos o sinal') }
      : vars.pagamento_liquidado
      ? { eyebrow: t('Pagamento concluído'), tone: 'ok', headline: t('A reserva está paga na totalidade') }
      : { eyebrow: t('Pagamento recebido'), tone: 'ok', headline: vars.valor_pagamento ? t`Recebemos ${vars.valor_pagamento}` : t('Pagamento recebido') }),
    titulo_aviso_pagamento: composer.buildTitle({ eyebrow: t('Pagamento em falta'), tone: 'warn', headline: vars.valor_em_falta ? t`Faltam ${vars.valor_em_falta} para concluir` : t('Pagamento em falta') }),
    botao_pagar: button(vars.link_reserva, vars.valor_em_falta ? t`Pagar ${vars.valor_em_falta}` : t('Pagar')),
    aviso_prazo: vars.prazo_pagamento
      ? composer.buildNote({ tone: 'warn', heading: t('Importante'), html: t`Se o pagamento não chegar até ${strong(vars.prazo_pagamento)} (hora de Lisboa), a reserva é cancelada e os montantes já pagos não são devolvidos.` })
      : '',
    botao_reserva: button(vars.link_reserva, t('Ver a reserva e os pagamentos'), { secondary: true }),

    // ── Blocos dos modelos antigos (continuam a funcionar nos textos guardados) ──
    cartao_reserva: composer.buildReservationCard(cardRows, vars.total),
    // Mesmo cartão sem a faixa do total — numa reserva cancelada, mostrar um
    // total a pagar seria enganador.
    cartao_reserva_sem_total: composer.buildReservationCard(cardRows, ''),
    cartao_pagamento: composer.buildReservationCard([
      { label: t('Alojamento'), value: vars.alojamento },
      { label: t('Referência'), value: vars.referencia },
      { label: t('Total pago'), value: vars.total_pago },
      ...(vars.pagamento_liquidado ? [] : [{ label: t('Em falta'), value: vars.valor_em_falta }]),
    ], vars.total),
    // As redes sociais passaram para o rodapé de todos os emails ao hóspede.
    acompanhe_nos: '',
  };
}


// Composição única: o corpo editável é sanitizado, as variáveis de texto são
// escapadas e os blocos entram como HTML. Uma única passagem de substituição
// impede que um valor interpolado seja re-analisado (um hóspede chamado
// "{{acompanhe_nos}}" não injeta o bloco).
function renderEmail({ subject, body, vars, blocks, settings }) {
  const merged = { ...escapeVars(vars || {}), ...(blocks || {}) };
  const renderedSubject = interpolate(String(subject || ''), vars || {});
  const renderedBody = interpolate(composer.sanitizeBodyHtml(body || ''), merged);
  return {
    subject: renderedSubject,
    html: composer.composeEmail(composer.sanitizeBodyHtml(renderedBody, { placeholders: false }), settings, { title: renderedSubject }),
  };
}

// As mensagens escolhidas manualmente no separador Mensagens usam exatamente
// a mesma composição dos envios automáticos. O cliente interpola texto para
// feedback imediato, mas deixa blocos como {{cartao_reserva}} intactos; esses
// blocos só podem ser gerados com segurança no servidor.
function renderManualEmail({ organizationId, subject, body, context }) {
  const guest = context?.guest || null;
  const reservation = context?.reservation ? { ...context.reservation, guest_language: 'pt' } : null;
  const accommodation = context?.accommodation || null;
  const settings = getEmailSettings(accommodation, organizationId);
  if (!require('./emailEligibility').canSendTemplate({ subject, body }, reservation) && /\{\{\s*(codigo_porta|door_code|wifi_password|password_wifi|codigos_acesso)\s*\}\}/i.test(`${subject} ${body}`)) {
    throw httpError('Os códigos de acesso só podem ser enviados numa reserva confirmada e integralmente paga.', 409);
  }
  let vars = { ...(context?.vars || {}) };
  let blocks = {};

  if (guest && reservation && accommodation) {
    // Mensagem escrita pela equipa: os blocos ficam na língua do texto (português).
    const extra = {};
    if (reservation.precheckin_token) extra.link_pre_checkin = require('./publicLinks').precheckinUrl(reservation);
    vars = sanitizeUrlVars(buildVars(guest, reservation, accommodation, settings, extra));
    blocks = buildBlocks(vars, settings, reservation);
  }

  return renderEmail({ subject, body, vars, blocks, settings });
}

function interpolate(body, vars) {
  return body.replace(/\{\{(\w+)\}\}/g, (match, key) =>
    vars[key] !== undefined && vars[key] !== null ? vars[key] : match
  );
}

function buildVars(guest, reservation, accommodation, settings, extra) {
  const lang = guestLanguage.languageOf(reservation);
  const t = guestLanguage.translator(lang);
  extra = localizeExtra(extra, lang);
  const s = settings || getEmailSettings();
  const firstName = guest.first_name || (guest.name || '').split(' ')[0] || '';
  return {
    nome_hospede: guest.name || '',
    primeiro_nome: firstName,
    alojamento: accommodation.name || accommodation.accommodation_name || '',
    data_checkin: formatDate(reservation.check_in, lang),
    hora_checkin: s.checkin_time || '',
    data_checkout: formatDate(reservation.check_out, lang),
    hora_checkout: s.checkout_time || '',
    // Formas curtas para os blocos: «sáb, 14 nov» e «14 de novembro».
    data_checkin_curta: formatWeekdayDate(reservation.check_in, lang),
    data_checkout_curta: formatWeekdayDate(reservation.check_out, lang),
    data_checkin_extenso: formatDayMonth(reservation.check_in, lang),
    datas_curtas: reservation.check_in && reservation.check_out ? require('./dates').shortRange(reservation.check_in, reservation.check_out, { lang }) : '',
    link_mapa: mapUrl(accommodation, s),
    noites: String(reservation.nights || ''),
    num_hospedes: String(reservation.num_guests || ''),
    // Formato português: 240,00 € — o símbolo vem do Intl, por isso os
    // templates nunca devem acrescentar outro.
    total: composer.formatCurrency(reservation.total_amount || 0, lang),
    referencia: reservation.id || '',
    // Localidade do alojamento (herdada do alojamento principal pelas suites).
    // Cai no nome quando a cidade não está preenchida, para a frase de
    // boas-vindas não ficar truncada.
    localidade: accommodation.city || accommodation.name || accommodation.accommodation_name || '',
    // Estado real da reserva, em texto — para o assunto, que não aceita blocos.
    titulo_estado: statusPresentation(reservation).title,
    mensagem_estado: statusPresentation(reservation).message,
    ...paymentVars(reservation),
    instrucoes_pagamento: s.payment_instructions || '',
    wifi_nome: accommodation.wifi_name || '—',
    wifi_password: require('./emailEligibility').canSendTemplate({ slug: 'codigo_porta' }, reservation) ? (accommodation.wifi_password || '—') : '',
    codigo_porta: require('./emailEligibility').canSendTemplate({ slug: 'codigo_porta' }, reservation) ? (accommodation.door_code || '—') : '',
    // «Reserva cancelada» ou, quando a equipa recusa um pedido por aprovar, «Pedido não aceite».
    assunto_cancelamento: extra?.motivo_cancelamento === 'refused' ? t('Pedido não aceite') : t('Reserva cancelada'),
    // «Pagamento recebido» ou, quando o pagamento confirma a reserva, «Reserva confirmada» (assunto do modelo «pagamento»).
    assunto_pagamento: extra?.pagamento_confirma ? t('Reserva confirmada') : t('Pagamento recebido'),
    ...extra,
  };
}

// Valores extra que dependem da língua ({ money }, { day }, { from, to },
// { datetime }): formatados só aqui, para um email retido ou repetido sair na
// língua que a reserva tiver nesse momento. Textos já prontos passam iguais.
function localizeExtra(extra, lang) {
  if (!extra) return extra;
  const dates = require('./dates');
  return Object.fromEntries(Object.entries(extra).map(([key, value]) => {
    if (!value || typeof value !== 'object') return [key, value];
    if (value.money !== undefined) return [key, composer.formatCurrency(value.money, lang)];
    if (value.day) return [key, dates.weekdayDate(value.day, { lang })];
    if (value.datetime) return [key, formatDateTimeLisbon(value.datetime, lang)];
    return [key, value.from && value.to ? dates.shortRange(value.from, value.to, { lang }) : ''];
  }));
}

// Variáveis cujo valor acaba num href têm de passar pelo filtro de protocolos
// antes de chegar ao template — o sanitizador do corpo deixa passar o
// marcador {{...}} intacto, por isso a validação tem de ser feita no valor.
const URL_VARS = ['link_pre_checkin', 'link_reserva', 'link_mapa'];
function sanitizeUrlVars(vars) {
  for (const key of URL_VARS) {
    if (vars[key] !== undefined) vars[key] = composer.safeUrl(vars[key]);
  }
  return vars;
}

// Suites/quartos filhos herdam Wi-Fi, redes sociais, etc. do alojamento
// principal (services/accommodationInheritance.js).
const resolveAccommodationInheritance = (accommodation, organizationId) =>
  require('./accommodationInheritance').withInheritedFields(accommodation, organizationId);

const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

// Calcula o intervalo real de estadia (check-in/check-out ajustados às horas
// configuradas para o alojamento) — extraído para reutilizar entre a escolha
// de reserva "ativa" e a nova janela de elegibilidade de templates.
function computeStayWindow(reservation, settings) {
  const { zonedDateTime } = require('./dates');
  const checkinDt  = zonedDateTime(reservation.check_in, settings.checkin_time || '15:00');
  const checkoutDt = zonedDateTime(reservation.check_out, settings.checkout_time || '11:00');
  return { checkinDt, checkoutDt };
}

// Para mensagens avulsas (separador Mensagens): dado um email de destino,
// encontra o hóspede e a reserva mais relevante para lhe escrever agora.
// Prioridade: estadia ativa neste momento > check-in nos próximos 7 dias >
// check-out nos últimos 7 dias — usada para decidir se os templates (que só
// fazem sentido junto de uma reserva) devem ficar disponíveis (`eligible`).
function findGuestEmailContext(organizationId, email) {
  const empty = { guest: null, reservation: null, accommodation: null, active: false, eligible: false, eligible_reason: null, vars: {} };
  const normalizedEmail = String(email || '').trim().toLowerCase();
  if (!normalizedEmail || !organizationId) return empty;

  const { db } = require('../config/database');
  const guest = db.prepare(
    'SELECT * FROM guests WHERE organization_id = ? AND lower(email) = ? ORDER BY created_at DESC LIMIT 1'
  ).get(organizationId, normalizedEmail);
  if (!guest) return empty;

  const candidates = db.prepare(`
    SELECT * FROM reservations
    WHERE organization_id = ? AND guest_id = ? AND status != 'cancelada'
    ORDER BY check_in DESC
  `).all(organizationId, guest.id);

  const now = new Date();
  const PRIORITY = { active: 3, upcoming_checkin: 2, recent_checkout: 1 };
  let best = null; // { reservation, accommodation, reason }

  for (const r of candidates) {
    const accom = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?').get(r.accommodation_id, organizationId);
    if (!accom) continue;
    const resolvedAccom = resolveAccommodationInheritance(accom, organizationId);
    const settings = getEmailSettings(resolvedAccom, organizationId);
    const { checkinDt, checkoutDt } = computeStayWindow(r, settings);

    let reason = null;
    if (now >= checkinDt && now <= checkoutDt) reason = 'active';
    else if (checkinDt > now && (checkinDt - now) <= SEVEN_DAYS_MS) reason = 'upcoming_checkin';
    else if (checkoutDt < now && (now - checkoutDt) <= SEVEN_DAYS_MS) reason = 'recent_checkout';

    if (reason && (!best || PRIORITY[reason] > PRIORITY[best.reason])) {
      best = { reservation: r, accommodation: resolvedAccom, reason };
    }
  }

  const reservation   = best?.reservation   || null;
  const accommodation = best?.accommodation || null;

  const vars = {
    nome_hospede: guest.name || '',
    primeiro_nome: guest.first_name || (guest.name || '').split(' ')[0] || '',
  };
  if (reservation && accommodation) {
    const settings = getEmailSettings(accommodation, organizationId);
    Object.assign(vars, buildVars(guest, { ...reservation, guest_language: 'pt' }, accommodation, settings));
  }

  return {
    guest, reservation, accommodation,
    active: best?.reason === 'active',
    eligible: !!best,
    eligible_reason: best?.reason || null,
    vars,
  };
}

// «sáb, 14 nov» (com o ano só quando não é o corrente).
const formatWeekdayDate = (dateStr, lang) => (dateStr ? require('./dates').weekdayDate(dateStr, { lang }) : '');

// «14 de novembro».
function formatDayMonth(dateStr, lang) {
  if (!dateStr) return '';
  return new Date(dateStr + 'T12:00:00').toLocaleDateString(guestLanguage.locale(lang), { day: 'numeric', month: 'long' });
}

// Ligação para o mapa a partir da morada do alojamento (ou a da organização).
function mapUrl(accommodation, settings) {
  const address = [accommodation?.address, accommodation?.postal_code, accommodation?.city].filter(Boolean).join(', ')
    || String(settings?.property_address || '').trim();
  return address ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}` : '';
}

function formatDate(dateStr, lang) {
  if (!dateStr) return '';
  return new Date(dateStr + 'T12:00:00').toLocaleDateString(guestLanguage.locale(lang), {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  });
}

// Avisos com prazo (política de pagamento): a janela horária não os adia.
const IMMEDIATE_TEMPLATES = new Set(['aviso_restante', 'cancelamento_politica', 'reserva_alterada']);

// Devolve { id } quando enviado, null quando não se aplica, ou { queued, until }
// quando tem de esperar (janela de envio, Gmail indisponível, envio por
// confirmar): a fila de acontecimentos volta a tentar a essa hora.
// `ignoreWindow`: envio pedido pela equipa nesse momento.
// Dados, variáveis e blocos de um modelo para uma reserva: os mesmos no envio
// e na pré-visualização com uma reserva real (o editor de emails).
// `accommodation` já com a herança resolvida.
function templateContext(slug, guest, reservation, accommodation, extraVars, orgId) {
  let extra = extraVars || {};
  if (['pre_checkin', 'reserva_aceite', 'pagamento'].includes(slug) && !extra.link_pre_checkin && reservation.precheckin_token) {
    extra = { ...extra, link_pre_checkin: require('./publicLinks').precheckinUrl(reservation) };
  }
  const settings = { ...getEmailSettings(accommodation, orgId), lang: guestLanguage.languageOf(reservation) };
  const vars = sanitizeUrlVars(buildVars(guest, reservation, accommodation, settings, extra));
  return { settings, vars, blocks: buildBlocks(vars, settings, reservation) };
}

// Assunto e corpo de um modelo na língua do hóspede. A única regra:
//   1. o texto que a organização escreveu nessa língua;
//   2. português personalizado pela organização: segue tal como está escrito,
//      nunca trocado pelo de origem nem traduzido (e os blocos em português);
//   3. o modelo de origem nessa língua.
// Um modelo criado pela organização, sem origem, sai em português.
function templateContent(template, lang) {
  const portuguese = { lang: 'pt', subject: template.subject, body: template.body };
  if (lang === 'pt' || !guestLanguage.normalize(lang)) return portuguese;
  const usable = String(template.own_translations || '').split(',').includes(lang);
  const own = field => (usable && String(template[`${field}_${lang}`] || '').trim() ? template[`${field}_${lang}`] : '');
  if (own('subject') && own('body')) return { lang, subject: own('subject'), body: own('body') };
  const original = require('../config/emailTemplateTranslations')[lang]?.[template.slug];
  if (!original || isCustomized(template)) return portuguese;
  return { lang, subject: own('subject') || original.subject, body: own('body') || original.body };
}
// Texto português diferente do de origem.
function isCustomized(template) {
  const original = require('../config/emailTemplateDefaults').TEMPLATES[template.slug];
  return Boolean(original) && (template.subject !== original.subject || template.body !== original.body);
}

async function sendTemplatedEmail(slug, guest, reservation, accommodation, extraVars, { ignoreWindow = false, fromHold = false, resendKey = '' } = {}) {
  if (emailDisabled()) { console.log(`Email ${slug} ignorado (EMAIL_ENABLED=false)`); return null; }
  const { db } = require('../config/database');
  const orgId = reservation.organization_id || accommodation.organization_id;
  const template = orgId
    ? db.prepare('SELECT * FROM organization_email_templates WHERE organization_id = ? AND slug = ? AND active=1').get(orgId, slug)
    : db.prepare('SELECT * FROM email_templates WHERE slug=? AND active=1').get(slug);
  if (!template) { console.log(`Template ${slug} não encontrado ou inativo`); return null; }
  if (!require('./emailEligibility').canSendTemplate(template, reservation)) return null;
  const current = db.prepare('SELECT * FROM reservations WHERE id=? AND organization_id=?').get(reservation.id, orgId);
  if (current) reservation = current;
  if (!require('./emailEligibility').canSendTemplate(template, reservation)) return null;
  const to = guest.email;
  if (!isDeliverableEmail(to)) return null;

  accommodation = resolveAccommodationInheritance(accommodation, orgId);
  // Texto na língua da reserva; as regras dos códigos valem também para ele.
  const content = templateContent(template, guestLanguage.languageOf(reservation));
  if (!require('./emailEligibility').canSendTemplate({ ...template, ...content }, reservation)) return null;
  reservation = { ...reservation, guest_language: content.lang };

  // Fora da janela de envio configurada para este template: espera pela
  // próxima abertura (a fila de acontecimentos repete-o a essa hora).
  if (orgId && !ignoreWindow && !IMMEDIATE_TEMPLATES.has(slug) && !isWithinSendWindow(template)) {
    console.log(`📧 Email ${slug} → reserva ${reservation.id} adiado (fora da janela de envio)`);
    return { queued: true, delivery_status: 'window', until: nextWindowStart(template) };
  }

  const { settings, vars, blocks } = templateContext(slug, guest, reservation, accommodation, extraVars, orgId);
  // Sem os dados obrigatórios do alojamento, o email fica retido e o sino diz
  // o que falta (emailReadiness); não sai incompleto.
  const readiness = require('./emailReadiness');
  if (orgId) {
    const missing = readiness.missingFor(slug, { settings, accommodation, organizationId: orgId, reservation });
    if (missing.length) {
      readiness.hold({ organizationId: orgId, reservationId: reservation.id, slug, missing, extra: extraVars || {} });
      console.log(`📧 Email ${slug} → reserva ${reservation.id} retido: faltam ${missing.map(m => m.label).join(', ')}`);
      return { held: true, missing };
    }
  }
  const rendered = renderEmail({ subject: content.subject, body: content.body, vars, blocks, settings });
  const delivery = require('./emailDelivery');
  const result = await delivery.deliverTemplate({ orgId, slug, reservation, to, rendered, resendKey }, () => sendMail(orgId, {
    to, subject: rendered.subject, html: rendered.html, bcc: template.bcc || undefined,
  }));
  if (result?.id) {
    db.transaction(() => delivery.afterSent({ orgId, reservationId: reservation.id, slug, timingEvent: template.timing_event }))();
    readiness.resolve(orgId, reservation.id, slug, fromHold ? 'sent' : 'sent_later');
  }
  return result;
}

async function sendConfirmationEmail(guest, reservation, accommodation) {
  return sendTemplatedEmail('confirmacao', guest, reservation, accommodation);
}

async function sendCancellationEmail(guest, reservation, accommodation, reason = '') {
  return sendTemplatedEmail('cancelamento', guest, reservation, accommodation, reason ? { motivo_cancelamento: reason } : {});
}

// «Enviar» num email retido (sino): repete o envio com os mesmos dados extra,
// já com o alojamento completo. Recusa se ainda faltar algo.
async function sendHeldEmail(organizationId, reservationId, slug) {
  const { db } = require('../config/database');
  const { httpError } = require('./httpError');
  const held = db.prepare('SELECT * FROM email_holds WHERE organization_id = ? AND reservation_id = ? AND template_slug = ? AND resolved_at IS NULL').get(organizationId, reservationId, slug);
  if (!held) throw httpError('Este email já não está retido.', 404);
  const reservation = db.prepare('SELECT * FROM reservations WHERE id = ? AND organization_id = ?').get(reservationId, organizationId);
  if (!reservation) throw httpError('Reserva não encontrada.', 404);
  const guest = db.prepare('SELECT * FROM guests WHERE id = ? AND organization_id = ?').get(reservation.guest_id, organizationId) || {};
  const accommodation = db.prepare('SELECT * FROM accommodations WHERE id = ? AND organization_id = ?').get(reservation.accommodation_id, organizationId) || {};
  let extra = {};
  try { extra = JSON.parse(held.extra || '{}'); } catch { extra = {}; }
  const result = await sendTemplatedEmail(slug, guest, reservation, accommodation, extra, { ignoreWindow: true, fromHold: true });
  if (result?.held) throw httpError(`Ainda falta: ${result.missing.map(m => m.label).join(', ')}.`, 409);
  if (!result?.id && !result?.queued) throw httpError('O email não pôde ser enviado (Gmail desligado ou a reserva já não o permite).', 409);
  return result;
}

// Pedido aceite pela equipa: sinal a pagar (com o prazo) e pré-check-in.
async function sendReservationAcceptedEmail(guest, reservation, accommodation, preCheckinUrl) {
  return sendTemplatedEmail('reserva_aceite', guest, reservation, accommodation, preCheckinUrl ? { link_pre_checkin: preCheckinUrl } : {});
}

// Datas ou total alterados com pagamento feito: o hóspede recebe os valores
// novos, o que falta e até quando. `change`: { before: { check_in, check_out, total } }
// (do acontecimento reservation.changed).
async function sendReservationChangedEmail(guest, reservation, accommodation, change = {}) {
  const { cents } = require('./money');
  const dates = require('./dates');
  const before = change.before || {};
  const extra = {};
  if (before.check_in && before.check_out && (before.check_in !== reservation.check_in || before.check_out !== reservation.check_out)) {
    extra.alteracao_datas_antes = { from: before.check_in, to: before.check_out };
  }
  if (before.total != null && cents(before.total) !== cents(reservation.total_amount || 0)) extra.alteracao_total_antes = { money: before.total };
  const over = cents(reservation.amount_paid || 0) - cents(reservation.total_amount || 0);
  if (over > 0) extra.alteracao_a_devolver = { money: over / 100 };
  else {
    // Com política, o restante vence na data da política; sem ela, até à chegada.
    let due = reservation.check_in;
    try { const plan = require('./paymentPolicy').planFor(reservation); if (plan?.balanceCents) due = dates.localDay(new Date(plan.dueAt)); } catch { /* sem política */ }
    if (due) extra.alteracao_prazo = { day: due };
  }
  return sendTemplatedEmail('reserva_alterada', guest, reservation, accommodation, extra);
}

// Valores de pagamento e da política, calculados a partir da reserva, para
// que um envio repetido mais tarde (fila) mostre os mesmos dados.
function paymentVars(reservation) {
  const lang = guestLanguage.languageOf(reservation);
  const t = guestLanguage.translator(lang);
  const money = value => composer.formatCurrency(value, lang);
  const { cents } = require('./money');
  const paidCents = cents(reservation.amount_paid || 0);
  const missingCents = Math.max(0, cents(reservation.total_amount || 0) - paidCents);
  let refund = '';
  try {
    const cancellation = reservation.policy_cancellation_json && JSON.parse(reservation.policy_cancellation_json);
    if (cancellation && cancellation.refundCents > 0) refund = money(cancellation.refundCents / 100);
  } catch { /* sem cancelamento por política */ }
  let link = '';
  try { link = require('./publicLinks').reservationPageUrl(reservation); } catch { /* origem por configurar */ }
  const totalCents = cents(reservation.total_amount || 0);
  let depositCents = 0;
  let fullPayment = false;
  try {
    const policy = require('./paymentPolicy');
    depositCents = policy.requiredDepositCents(reservation);
    fullPayment = policy.paysInFull(reservation);
  } catch { /* sem política */ }
  return {
    percentagem_paga: totalCents > 0 ? String(Math.round(Math.min(paidCents, totalCents) / totalCents * 100)) : '0',
    // Sem política ativa o «sinal» é o total: os textos dizem «pagamento».
    pagamento_total: depositCents > paidCents && fullPayment ? '1' : '',
    valor_sinal_exigido: depositCents > 0 && !fullPayment ? money(depositCents / 100) : '',
    valor_sinal: depositCents > paidCents ? money((depositCents - paidCents) / 100) : '',
    prazo_pagamento_curto: reservation.balance_deadline ? formatWeekdayDate(require('./dates').localDay(new Date(reservation.balance_deadline)), lang) : '',
    total_pago: money(paidCents / 100),
    valor_pagamento: money(paidCents / 100),
    valor_em_falta: money(missingCents / 100),
    pagamento_liquidado: missingCents === 0 ? '1' : '',
    prazo_pagamento: reservation.balance_deadline ? formatDateTimeLisbon(reservation.balance_deadline, lang) : '',
    valor_reembolso: refund,
    link_reserva: link,
    prazo_sinal: depositCents > paidCents && reservation.deposit_deadline ? formatDeadline(reservation.deposit_deadline, lang) : '',
    titulo_aceite_assunto: depositCents > paidCents ? (fullPayment ? t('Reserva aceite — falta o pagamento') : t('Reserva aceite — falta o sinal')) : t('Reserva confirmada'),
    pagamento_online: onlinePaymentEnabled(reservation.organization_id) ? '1' : '',
  };
}

// «sáb, 21 nov, às 10:30», na hora do alojamento.
function formatDeadline(value, lang) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const dates = require('./dates');
  const time = date.toLocaleTimeString(guestLanguage.locale(lang), { timeZone: dates.businessTimeZone(), hour: '2-digit', minute: '2-digit' });
  return guestLanguage.translator(lang)`${dates.weekdayDate(dates.localDay(date), { lang })}, às ${time}`;
}

function onlinePaymentEnabled(organizationId) {
  try { return Boolean(organizationId) && require('./stripeClient').stripeEnabled(organizationId); } catch { return false; }
}

function formatDateTimeLisbon(value, lang) {
  return new Date(value).toLocaleString(guestLanguage.locale(lang), { timeZone: require('./dates').businessTimeZone(), dateStyle: 'long', timeStyle: 'short' });
}

// Enviado em cada pagamento recebido (sinal, restante ou pagamento único);
// `payment.amount` é o valor deste pagamento.
async function sendPaymentConfirmationEmail(guest, reservation, accommodation, payment = {}) {
  const extra = payment.amount != null ? { valor_pagamento: { money: Number(payment.amount) } } : {};
  // O pagamento que completa o sinal confirma a reserva: o email diz isso.
  if (payment.amount != null) {
    const { cents } = require('./money');
    let depositCents = 0;
    try { depositCents = require('./paymentPolicy').requiredDepositCents(reservation); } catch { /* sem política */ }
    const before = cents(reservation.amount_paid || 0) - cents(Number(payment.amount));
    if (depositCents > 0 && before < depositCents && cents(reservation.amount_paid || 0) >= depositCents) extra.pagamento_confirma = '1';
  }
  return sendTemplatedEmail('pagamento', guest, reservation, accommodation, extra);
}

async function sendPreCheckinEmail(guest, reservation, accommodation, preCheckinUrl, options) {
  return sendTemplatedEmail('pre_checkin', guest, reservation, accommodation, preCheckinUrl ? { link_pre_checkin: preCheckinUrl } : {}, options);
}

// «Enviar link ao hóspede» no cartão «Portal do hóspede» da ficha: pedido pela
// equipa nesse momento (sem janela de envio). `resendKey` distingue um
// reenvio pedido de propósito de uma repetição do mesmo envio.
async function sendGuestPortalEmail(guest, reservation, accommodation, { resendKey } = {}) {
  return sendTemplatedEmail('portal_hospede', guest, reservation, accommodation, {}, { ignoreWindow: true, resendKey });
}

async function sendReservationRequestApprovedEmail(guest, reservation, accommodation, preCheckinUrl) {
  return sendPreCheckinEmail(guest, reservation, accommodation, preCheckinUrl);
}

// Aviso à equipa de um pedido novo do site público (staffNotifier).
// Pedidos por aprovar ou à espera do sinal chamam a atenção (âmbar).
const STAFF_NEW_LABEL = { pendente: ['Novo pedido · por aprovar', 'warn'], aguardar_pagamento: ['Nova reserva · aguarda sinal', 'warn'] };

// Aviso à equipa de uma reserva nova (também usado pelos exemplos).
function ownerNewReservationMessage(guest, reservation, accommodation, appUrl) {
  const dates = require('./dates');
  const [eyebrow, tone] = STAFF_NEW_LABEL[reservation.status] || ['Nova reserva', 'ok'];
  const nights = Number(reservation.nights) || dates.daysBetween(reservation.check_in, reservation.check_out);
  return {
    subject: `${reservation.status === 'pendente' ? 'Novo pedido' : 'Nova reserva'} — ${guest.name} · ${reservation.id}`,
    eyebrow, tone,
    headline: `${guest.name || 'Hóspede'} · ${dates.shortRange(reservation.check_in, reservation.check_out)}`,
    accommodation,
    rows: [
      { label: 'Alojamento',        value: accommodation.name || '' },
      { label: 'Noites · hóspedes', value: `${nights} · ${reservation.num_guests || 1}` },
      { label: 'Canal',             value: require('../config/channels').channelLabel(reservation.channel || 'website') },
      { label: 'Total',             value: composer.formatCurrency(reservation.total_amount || 0) },
      { label: 'Email',             value: isDeliverableEmail(guest.email) ? guest.email : '' },
      { label: 'Telefone',          value: guest.phone || '' },
    ],
    url: appUrl ? `${appUrl}/reservas?reserva=${encodeURIComponent(reservation.id)}` : '',
    footnote: `Referência ${reservation.id}`,
  };
}

async function sendOwnerNewReservationEmail(organizationId, guest, reservation, accommodation, appUrl) {
  if (emailDisabled()) return null;
  return require('./staffNotifier').email(organizationId, ownerNewReservationMessage(guest, reservation, accommodation, appUrl));
}

// Nomes dos blocos {{…}} que o servidor constrói. Fonte única para quem
// precisa de os distinguir de variáveis em falta (ex.: envio manual).
const BLOCK_NAMES = Object.freeze(Object.keys(buildBlocks({}, {}, null)));

module.exports = {
  emailDisabled,
  isDeliverableEmail,
  sendMail,
  sendConfirmationEmail,
  sendCancellationEmail,
  sendPaymentConfirmationEmail,
  sendPreCheckinEmail,
  sendGuestPortalEmail,
  sendReservationAcceptedEmail,
  sendReservationChangedEmail,
  sendHeldEmail,
  templateContext,
  templateContent, isCustomized,
  sendReservationRequestApprovedEmail,
  sendOwnerNewReservationEmail,
  ownerNewReservationMessage,
  sendTemplatedEmail,
  baseTemplate,
  buildSocialButtons,
  interpolate,
  buildVars,
  buildBlocks,
  BLOCK_NAMES,
  renderEmail,
  renderManualEmail,
  statusPresentation,
  sanitizeUrlVars,
  escapeVars,
  getEmailSettings,
  formatDate,
  formatDateTimeLisbon,
  paymentVars,
  resolveAccommodationInheritance,
  findGuestEmailContext,
};
