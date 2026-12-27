// Língua do hóspede. Fica gravada na reserva
// (`guest_language`) e decide os emails, a Stripe e as mensagens do servidor
// nas páginas públicas. Os emails saem em qualquer língua da lista; as páginas
// só existem em português e inglês (as outras línguas veem-nas em inglês).
//
// Os textos escrevem-se em português no código e o português é a chave do
// dicionário de cada língua (config/guestText*.js), como no gettext:
//   t('Pago na totalidade')          t`Recebemos ${valor}`  → chave «Recebemos {0}»
// Em português o texto sai tal e qual; sem tradução, também.
//
// Línguas aceites: esta é a única lista. Uma língua nova precisa de uma
// entrada aqui, dos modelos em config/emailTemplateTranslations.js e das datas
// em services/dates.js. `page`: também há dicionário das páginas
// (frontend/js/domain/i18n.js) e das mensagens de erro.
const SUPPORTED = {
  pt: { page: true, locale: 'pt-PT', html: 'pt', stripe: 'pt' },
  en: { page: true, locale: 'en-GB', html: 'en-GB', stripe: 'en-GB', ...require('../config/guestTextEn') },
  es: { locale: 'es-ES', html: 'es', stripe: 'es', ...require('../config/guestTextEs') },
  fr: { locale: 'fr-FR', html: 'fr', stripe: 'fr', ...require('../config/guestTextFr') },
  de: { locale: 'de-DE', html: 'de', stripe: 'de', ...require('../config/guestTextDe') },
};
const LANGUAGES = Object.keys(SUPPORTED);

const normalize = value => (LANGUAGES.includes(String(value ?? '').toLowerCase()) ? String(value).toLowerCase() : null);
const languageOf = reservation => normalize(reservation?.guest_language) || 'pt';
const info = lang => SUPPORTED[normalize(lang) || 'pt'];
const locale = lang => info(lang).locale;
const htmlLang = lang => info(lang).html;
const stripeLocale = lang => info(lang).stripe;

// Uma só passagem: um valor com «{0}» lá dentro não é reinterpretado.
const fill = (text, values) => text.replace(/\{(\d+)\}/g, (match, i) => (values[i] === undefined ? match : String(values[i])));

function translator(lang) {
  const { TEXT = {} } = info(lang);
  return (strings, ...values) => {
    const key = Array.isArray(strings) ? strings.reduce((out, part, i) => out + (i ? `{${i - 1}}` : '') + part, '') : String(strings ?? '');
    return fill(TEXT[key] ?? key, values);
  };
}

// ── Mensagens do servidor nas páginas públicas ──
// Os serviços continuam a responder em português; a tradução faz-se à saída.
const escapeRegExp = text => text.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
const patternsOf = messages => Object.entries(messages).filter(([key]) => /\{\d+\}/.test(key)).map(([key, value]) => ({
  order: [...key.matchAll(/\{(\d+)\}/g)].map(m => Number(m[1])), value,
  regex: new RegExp(`^${key.split(/\{\d+\}/).map(escapeRegExp).join('(.+?)')}$`, 's'),
}));

const PATTERNS = Object.fromEntries(LANGUAGES.map(lang => [lang, patternsOf(SUPPORTED[lang].MESSAGES || {})]));

function translateMessage(message, lang) {
  const { MESSAGES } = info(lang);
  if (typeof message !== 'string' || !MESSAGES) return message;
  if (MESSAGES[message]) return MESSAGES[message];
  for (const { regex, order, value } of PATTERNS[lang]) {
    const match = regex.exec(message);
    if (!match) continue;
    const values = [];
    order.forEach((n, i) => { values[n] = match[i + 1]; });
    return fill(value, values);
  }
  return message;
}

function translateBody(body, lang) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return body;
  const out = { ...body };
  for (const key of ['error', 'message']) if (typeof out[key] === 'string') out[key] = translateMessage(out[key], lang);
  if (Array.isArray(out.fieldErrors)) {
    out.fieldErrors = out.fieldErrors.map(item => (item?.message ? { ...item, message: translateMessage(item.message, lang) } : item));
  }
  return out;
}

// Língua do pedido: só a que a página envia (X-Guest-Lang ou ?lang=). O
// Accept-Language não conta — a página já decidiu com ele.
const pageLanguage = value => { const lang = normalize(value); return lang && (SUPPORTED[lang].page ? lang : 'en'); };
const fromRequest = req => pageLanguage(req.get('x-guest-lang')) || pageLanguage(req.query?.lang) || 'pt';

function middleware(req, res, next) {
  req.guestLanguage = fromRequest(req);
  if (!info(req.guestLanguage).MESSAGES) return next();
  const json = res.json.bind(res);
  res.json = body => json(translateBody(body, req.guestLanguage));
  next();
}

// ── Decidir a língua de uma reserva ──
// Só países com uma língua clara da lista; os ambíguos (Suíça, Bélgica…) e os
// outros recebem inglês. Os nomes gravam-se em português (countries.js); as
// outras grafias vêm de fichas antigas ou importadas.
const COUNTRIES = {
  pt: ['portugal', 'pt', 'brasil', 'brazil', 'br', 'angola', 'mocambique', 'cabo verde', 'guine-bissau', 'sao tome e principe', 'timor-leste'],
  es: ['espanha', 'espana', 'spain', 'es', 'mexico', 'argentina', 'chile', 'colombia', 'peru', 'venezuela', 'equador', 'bolivia', 'paraguai', 'uruguai',
    'costa rica', 'cuba', 'el salvador', 'guatemala', 'honduras', 'nicaragua', 'panama', 'republica dominicana'],
  fr: ['franca', 'france', 'fr', 'monaco'],
  de: ['alemanha', 'germany', 'deutschland', 'de', 'austria', 'at', 'liechtenstein'],
};
const PHONES = {
  pt: ['351', '55', '244', '258', '238', '245', '239', '670'],
  es: ['34', '52', '54', '56', '57', '51', '58', '593', '591', '595', '598', '506', '53', '503', '502', '504', '505', '507'],
  fr: ['33', '377'],
  de: ['49', '43', '423'],
};
const languageIn = (table, matches) => Object.keys(table).find(lang => table[lang].some(matches));
const plain = value => String(value || '').normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();

function fromCountry(value) {
  const country = plain(value);
  return country ? languageIn(COUNTRIES, name => name === country) || 'en' : null;
}
function fromPhone(value) {
  const digits = String(value || '').replace(/\(0\)/g, '').replace(/[^\d+]/g, '').replace(/^00/, '+');
  if (/^(9[1236]|[23]\d)\d{7}$/.test(digits)) return 'pt';   // número português sem indicativo
  if (!digits.startsWith('+')) return null;
  return languageIn(PHONES, prefix => digits.startsWith(`+${prefix}`)) || 'en';
}
// Accept-Language: a primeira língua da lista, pela preferência do browser.
function fromBrowser(header) {
  return String(header || '').split(',').map((item, order) => {
    const [tag, ...params] = item.trim().split(';');
    const q = params.map(param => /^\s*q=([\d.]+)\s*$/.exec(param)?.[1]).find(Boolean);
    return { lang: normalize(tag.split('-')[0]), q: q === undefined ? 1 : Number(q), order };
  }).filter(item => item.lang && item.q > 0).sort((a, b) => b.q - a.q || a.order - b.order)[0]?.lang || null;
}

// A única regra, da mais forte para a mais fraca:
//   choice  — o hóspede usou o seletor (ou a equipa indicou a língua);
//   browser — língua do browser quando fez o pedido;
//   guess   — palpite pelo país ou, sem ele, pelo telefone; sem pistas, inglês.
// A origem grava-se em guest_language_source; as reservas anteriores a esta
// coluna ficam em português, sem origem, e não mudam sozinhas.
function decide({ choice, browser, country, nationality, phone } = {}) {
  const chosen = normalize(choice);
  if (chosen) return { language: chosen, source: 'choice' };
  const preferred = fromBrowser(browser);
  if (preferred) return { language: preferred, source: 'browser' };
  return { language: fromCountry(country) || fromCountry(nationality) || fromPhone(phone) || 'en', source: 'guess' };
}

// Escolha explícita: substitui qualquer origem.
function choose(db, organizationId, reservationId, language) {
  db.prepare("UPDATE reservations SET guest_language = ?, guest_language_source = 'choice' WHERE id = ? AND organization_id = ?")
    .run(language, reservationId, organizationId);
}

// A ficha do hóspede mudou (país, telefone): afina os palpites das reservas
// dele. Uma escolha ou a língua do browser nunca mudam aqui.
function refineGuess(db, organizationId, guestId) {
  const guest = db.prepare('SELECT country, nationality, phone FROM guests WHERE id = ? AND organization_id = ?').get(guestId, organizationId);
  if (!guest) return;
  const { language } = decide(guest);
  db.prepare("UPDATE reservations SET guest_language = ? WHERE guest_id = ? AND organization_id = ? AND guest_language_source = 'guess'")
    .run(language, guestId, organizationId);
}

module.exports = { decide, choose, refineGuess, LANGUAGES, normalize, languageOf, locale, htmlLang, stripeLocale, translator, translateMessage, middleware };
