// Regras puras do boletim de alojamento (SIBA): prazo, caracteres permitidos e
// passagem da ficha do hóspede aos campos oficiais. Não lê nem escreve na base.
// Fonte: https://siba.ssi.gov.pt/ajuda/modos-de-envio/ e perguntas frequentes.
const { addDays } = require('./dates');
const { toSiba, countryName } = require('./sibaCountries');
const { normalizeDocumentType } = require('./documentType');

// ── Prazo: três dias úteis, por dias inteiros, a contar do dia seguinte ──
const WORKING_DAYS = 3;
const FIXED_HOLIDAYS = new Set(['01-01', '04-25', '05-01', '06-10', '08-15', '10-05', '11-01', '12-01', '12-08', '12-25']);

// Domingo de Páscoa (algoritmo gregoriano anónimo), AAAA-MM-DD.
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return `${year}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}
// Feriados nacionais obrigatórios: fixos, Sexta-Feira Santa, Páscoa e Corpo de
// Deus. Carnaval e feriados municipais não contam (o prazo fica mais curto).
function isHoliday(day) {
  if (FIXED_HOLIDAYS.has(day.slice(5))) return true;
  const sunday = easter(Number(day.slice(0, 4)));
  return [addDays(sunday, -2), sunday, addDays(sunday, 60)].includes(day);
}
function isWorkingDay(day) {
  const weekday = new Date(`${day}T12:00:00Z`).getUTCDay();
  return weekday !== 0 && weekday !== 6 && !isHoliday(day);
}
function addWorkingDays(day, count) {
  let current = day;
  for (let left = count; left > 0;) { current = addDays(current, 1); if (isWorkingDay(current)) left--; }
  return current;
}
// Último dia para comunicar o que aconteceu em `day`.
const deadlineFor = day => addWorkingDays(day, WORKING_DAYS);
// «Hoje» no continente, seja qual for o fuso do servidor.
const today = (date = new Date()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Lisbon', year: 'numeric', month: '2-digit', day: '2-digit' }).format(date);

// ── Texto: A-Z, ÇÃÁÀÉÊÍÕÔÓÚ, apóstrofo, hífen e espaço ──
const ACCENTED = new Set('ÇÃÁÀÉÊÍÕÔÓÚ');
const SPECIAL = { ß: 'SS', ẞ: 'SS', Æ: 'AE', Œ: 'OE', Ø: 'O', Ł: 'L', Đ: 'D', Ð: 'D', Þ: 'TH', İ: 'I', ı: 'I', Ŋ: 'N', Ħ: 'H', Ŧ: 'T' };
// Devolve { text, unsupported }: `unsupported` quando há letras que não se
// conseguem passar ao alfabeto latino (ex.: cirílico, chinês).
function transliterate(value, extra = '') {
  let text = '', unsupported = false;
  for (const original of String(value || '').normalize('NFC')) {
    const char = SPECIAL[original] || original.toUpperCase();
    for (const c of char) {
      if (/[A-Z]/.test(c) || ACCENTED.has(c) || extra.includes(c)) { text += c; continue; }
      if (/['’‘`´ʼ]/.test(c)) { text += "'"; continue; }
      if (/[-‐‑‒–—]/.test(c)) { text += '-'; continue; }
      const special = SPECIAL[c];
      if (special) { text += special; continue; }
      const base = c.normalize('NFD').replace(/\p{M}/gu, '');
      if (/^[A-Z]+$/.test(base)) { text += base; continue; }
      if (/\p{M}/u.test(c)) continue;
      if (/\p{L}/u.test(c)) unsupported = true;
      text += ' ';
    }
  }
  return { text: text.replace(/\s+/g, ' ').trim(), unsupported };
}
const cut = (text, max) => text.slice(0, max).trim();
// Locais e dados da unidade: também algarismos e pontuação simples.
const place = (value, max) => cut(transliterate(value, '0123456789.,/').text, max);

// ── Pessoa → campos do boletim ──
const DOCUMENT_TYPES = { passaporte: 'P', cc: 'B', bi: 'B' };

// Data de nascimento; sem dia ou mês conhecidos (só o ano), 1 de janeiro.
function birthDate(value) {
  const raw = String(value || '').trim();
  const year = raw.match(/^(\d{4})(?:-00(?:-00)?)?$/);
  if (year) return `${year[1]}-01-01`;
  const month = raw.match(/^(\d{4}-(?:0[1-9]|1[0-2]))(?:-00)?$/);
  if (month) return `${month[1]}-01`;
  return require('./reservationRules').normalizeDateValue(raw);
}

const MESSAGES = {
  required: 'Falta preencher.',
  unsupported: 'Escreva com letras do alfabeto latino, como no documento.',
  unknown_country: 'País não reconhecido.',
  too_long: 'Tem mais de 16 caracteres.',
  invalid: 'Valor inválido.',
  future: 'Tem de ser anterior a hoje.',
};

// `person`: linha de guests ou acompanhante de guests_data. Devolve
// { foreign, fields, issues, warnings }; foreign é null sem nacionalidade.
function buildPerson(person = {}, now = today()) {
  const issues = [], warnings = [], fields = {};
  const issue = (field, code) => issues.push({ field, code, message: MESSAGES[code] });
  const warn = (field, message) => warnings.push({ field, message });

  // Na aplicação «país» é a nacionalidade; fichas antigas podem ter só o país,
  // mas um «Portugal» que venha só daí não chega para excluir a pessoa.
  let nationality = toSiba(person.nationality);
  if (!nationality && !person.nationality) { const country = toSiba(person.country); if (country !== 'PRT') nationality = country; }
  if (nationality === 'PRT') return { foreign: false, fields: null, issues, warnings };
  if (!nationality) issue('nationality', person.nationality ? 'unknown_country' : 'required');
  fields.Nacionalidade = nationality;

  // Um só nome vai no apelido. Sem apelido separado, o primeiro nome é o nome
  // próprio e o resto o apelido (é assim que a aplicação o guarda).
  const words = String(person.name || '').trim().split(/\s+/).filter(Boolean);
  const split = person.first_name || person.last_name;
  let given = transliterate(split ? person.first_name : words[0]);
  let surname = transliterate(split ? person.last_name : words.slice(1).join(' '));
  if (!surname.text && !surname.unsupported) { surname = given; given = { text: '', unsupported: false }; }
  if (surname.unsupported || given.unsupported) issue('name', 'unsupported');
  else if (!surname.text) issue('name', 'required');
  if (surname.text.length > 40 || given.text.length > 40) warn('name', 'O nome tem mais de 40 caracteres e vai cortado.');
  fields.Apelido = cut(surname.text, 40);
  fields.Nome = cut(given.text, 40);

  const birth = birthDate(person.birth_date);
  if (!person.birth_date) issue('birth_date', 'required');
  else if (!birth || birth < '1890-01-01') issue('birth_date', 'invalid');
  else if (birth >= now) issue('birth_date', 'future');
  fields.Data_Nascimento = birth || null;
  fields.Local_Nascimento = place(person.birth_city, 30);

  const number = transliterate(person.document_number, '0123456789').text.normalize('NFD').replace(/[^0-9A-Z]/g, '');
  if (!number) issue('document_number', person.document_number ? 'invalid' : 'required');
  else if (number.length > 16) issue('document_number', 'too_long');
  fields.Documento_Identificacao = number;
  const type = normalizeDocumentType(person.document_type);
  if (!type) issue('document_type', 'required');
  fields.Tipo_Documento = type ? DOCUMENT_TYPES[type] || 'O' : null;

  for (const [key, field] of [['document_issuer_country', 'Pais_Emissor_Documento'], ['residence_country', 'Pais_Residencia_Origem']]) {
    const code = toSiba(person[key]);
    if (!code) issue(key, person[key] ? 'unknown_country' : 'required');
    fields[field] = code;
  }
  fields.Local_Residencia_Origem = place(person.city, 30);
  if (!fields.Local_Residencia_Origem) warn('city', 'Sem localidade de residência: segue em branco.');
  return { foreign: nationality ? true : null, fields, issues, warnings };
}

module.exports = { WORKING_DAYS, easter, isHoliday, isWorkingDay, addWorkingDays, deadlineFor, today, transliterate, place, birthDate, buildPerson, countryName };
