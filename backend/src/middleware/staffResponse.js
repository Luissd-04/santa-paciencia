// O que um funcionário recebe da API. Fica com o que precisa para receber o
// hóspede e fazer as tarefas (nome, telefone, datas, alojamento, estado, notas).
// Não recebe credenciais, valores em dinheiro nem dados de identificação.

// Credenciais: tokens das páginas públicas e links iCal (abrem o calendário).
const CREDENTIALS = ['public_token', 'precheckin_token', 'pre_checkin_url', 'public_url', 'airbnb_ical_url', 'booking_ical_url',
  'ical_export_urls'];

const MONEY = ['total_amount', 'amount_paid', 'total_spent', 'nightly_prices', 'standard_total', 'standard_nightly_prices', 'payments',
  'paid', 'paid_at', 'missing', 'online_payment_status', 'can_pay_online', 'pays_in_full', 'deposit_amount', 'deposit_deadline',
  'due_now', 'due_now_kind', 'cancel_money', 'voucher', 'tourist_tax', 'receivable',
  'totalReserved', 'totalInvoiced', 'totalReceived', 'totalBilled', 'pendingPayments'];
const MONEY_PREFIX = /^(?:stripe|policy|payment|invoice|balance|money|price|extra_bed_price|baby_price|child_price)(?:_|$)/;

// Identificação e contactos que só a gestão usa. Aplica-se às rotas com
// hóspedes: noutras, «email» ou «address» são de quem trabalha na conta.
const IDENTITY = new Set(['email', 'guest_email', 'email_personal', 'email_canal', 'birth_date', 'birth_city', 'birth_country',
  'nif', 'guest_nif', 'company', 'guest_company', 'company_nif', 'document_type', 'document_number', 'document_issuer_country', 'id_type',
  'address', 'postal_code', 'city', 'residence_country', 'rgpd_consent_ip', 'rgpd_consent_date', 'guest_snapshot', 'auto_source_snapshot']);
const GUEST_ROUTES = /^\/(?:guests|reservations|calendar|events)(?:\/|$)/i;

// Colunas que guardam JSON em texto: também se limpam por dentro.
const JSON_TEXT = new Set(['guests_data', 'accommodations_data', 'changes', 'meta']);
// Registos do histórico que só falam de dinheiro.
const MONEY_ACTION = /^(?:payment|invoice|stripe|cancelled_money)_/;

const isMoney = key => MONEY.includes(key) || MONEY_PREFIX.test(key);

function redactText(text, hidden) {
  if (typeof text !== 'string') return redact(text, hidden);
  try { return JSON.stringify(redact(JSON.parse(text), hidden)); } catch { return null; }
}

function redact(value, hidden) {
  if (Array.isArray(value)) {
    return value
      .filter(item => !(item && typeof item === 'object' && ((typeof item.field === 'string' && hidden(item.field))
        || (item.reservation_id && typeof item.action === 'string' && MONEY_ACTION.test(item.action)))))
      .map(item => redact(item, hidden));
  }
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => !hidden(key))
    .map(([key, item]) => [key, JSON_TEXT.has(key) && item != null ? redactText(item, hidden) : redact(item, hidden)]));
}

module.exports = function staffResponse(req, res, next) {
  // A consola (/platform) tem os seus próprios papéis: lá só saem as credenciais.
  if (req.user.role === 'staff') {
    const platform = /^\/platform(?:\/|$)/i.test(req.path);
    const guests = GUEST_ROUTES.test(req.path);
    const hidden = platform ? key => CREDENTIALS.includes(key)
      : key => CREDENTIALS.includes(key) || isMoney(key) || (guests && IDENTITY.has(key));
    const json = res.json.bind(res);
    res.json = body => json(redact(body, hidden));
  }
  next();
};

// Listas: ordenar ou filtrar por dinheiro revelaria o que a resposta esconde.
module.exports.listQuery = req => {
  if (req.user.role !== 'staff') return req.query;
  const query = { ...req.query };
  delete query.payment_status;
  if (isMoney(String(query.sort || '')) || IDENTITY.has(String(query.sort || ''))) { delete query.sort; delete query.direction; }
  return query;
};
