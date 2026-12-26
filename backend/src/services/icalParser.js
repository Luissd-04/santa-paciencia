// Leitor de calendários iCal (RFC 5545), só com o que o Airbnb e o Booking.com
// usam: noites ocupadas entre dois dias. Um corpo que não seja um calendário
// completo lança erro, para quem importa nunca apagar nada por causa dele.
const { businessTimeZone, localDay, addDays } = require('./dates');

const MAX_EVENTS = 3000;
const MAX_LINE = 20000;

class IcalError extends Error {}

// Nome, parâmetros e valor; os «:» e «;» entre aspas não separam.
function parseLine(line) {
  let quoted = false, colon = -1;
  const cuts = [];
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === ';') cuts.push(i);
    else if (!quoted && char === ':') { colon = i; break; }
  }
  if (colon < 1) return null;
  const parts = [];
  let start = 0;
  for (const cut of [...cuts, colon]) { parts.push(line.slice(start, cut)); start = cut + 1; }
  const params = {};
  for (const part of parts.slice(1)) {
    const eq = part.indexOf('=');
    if (eq > 0) params[part.slice(0, eq).trim().toUpperCase()] = part.slice(eq + 1).trim().replace(/^"|"$/g, '');
  }
  return { name: parts[0].trim().toUpperCase(), params, value: line.slice(colon + 1) };
}

function validZone(name) {
  try { new Intl.DateTimeFormat('en-CA', { timeZone: name }); return name; } catch { return null; }
}

// Hora de parede numa zona → instante (corrige a mudança de hora).
function wallToInstant(wall, zone) {
  const format = new Intl.DateTimeFormat('en-CA', { timeZone: zone, hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit' });
  const offsetAt = instant => {
    const p = Object.fromEntries(format.formatToParts(new Date(instant)).map(part => [part.type, part.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - instant;
  };
  return wall - offsetAt(wall - offsetAt(wall));
}

// DATE → { day }; DATE-TIME → { day, instant }, com o dia no alojamento (uma
// hora sem zona, ou com zona desconhecida, é tomada como do alojamento).
function parseDate({ value, params }) {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [y, mo, d] = [+m[1], +m[2], +m[3]];
  const date = new Date(Date.UTC(y, mo - 1, d));
  if (y < 2000 || y > 2100 || date.getUTCMonth() !== mo - 1 || date.getUTCDate() !== d) return null;
  if (m[4] === undefined) return { day: `${m[1]}-${m[2]}-${m[3]}` };
  const [h, min, s] = [+m[4], +m[5], Math.min(59, +(m[6] || 0))];
  if (h > 23 || min > 59) return null;
  const wall = Date.UTC(y, mo - 1, d, h, min, s);
  const instant = m[7] ? wall : wallToInstant(wall, (params.TZID && validZone(params.TZID)) || businessTimeZone());
  return { day: localDay(new Date(instant)), instant };
}

// Duração em dias e milissegundos (P3D, P1W, PT36H, P1DT12H).
function parseDuration(value) {
  const m = /^\+?P(?:(\d{1,4})W|(?:(\d{1,4})D)?(?:T(?:(\d{1,5})H)?(?:(\d{1,6})M)?(?:(\d{1,7})S)?)?)$/.exec(value.trim());
  if (!m || !m.slice(1).some(Boolean)) return null;
  const n = i => Number(m[i] || 0);
  return { days: n(1) * 7 + n(2), ms: (n(3) * 60 + n(4)) * 60000 + n(5) * 1000 };
}

// Noites ocupadas: `start` inclusive, `end` exclusivo (o dia da saída fica livre).
function eventDates(props) {
  const start = props.DTSTART && parseDate(props.DTSTART);
  if (!start) return null;
  let end;
  if (props.DTEND) {
    const parsed = parseDate(props.DTEND);
    if (!parsed) return null;
    end = parsed.day;
  } else if (props.DURATION) {
    const duration = parseDuration(props.DURATION.value);
    if (!duration) return null;
    end = start.instant === undefined ? addDays(start.day, duration.days + Math.ceil(duration.ms / 86400000))
      : addDays(localDay(new Date(start.instant + duration.ms)), duration.days);
  } else end = addDays(start.day, 1);
  // No mesmo dia (ou ao contrário): conta uma noite, para nunca libertar datas.
  return { start: start.day, end: end > start.day ? end : addDays(start.day, 1) };
}

// Devolve { events: [{ uid, start, end, summary }], ignored, recurring }.
// `ignored` são eventos com datas ilegíveis: quem importa não pode concluir que
// o que falta foi removido.
function parseCalendar(text) {
  const body = String(text).replace(/^\uFEFF/, '').trim();
  if (!/^BEGIN:VCALENDAR[ \t]*\r?(?:\n|\r)/i.test(body)) throw new IcalError('A resposta não é um calendário iCal.');
  if (!/(?:\n|\r)END:VCALENDAR$/i.test(body)) throw new IcalError('O calendário chegou incompleto.');
  const lines = body.replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
  const stack = [], events = [], uids = new Map();
  let props = null, ignored = 0, recurring = 0, total = 0;
  for (const raw of lines) {
    if (!raw.trim()) continue;
    if (raw.length > MAX_LINE) throw new IcalError('O calendário tem linhas demasiado longas.');
    const line = parseLine(raw);
    if (!line) throw new IcalError('O calendário tem linhas inválidas.');
    if (line.name === 'BEGIN') {
      const component = line.value.trim().toUpperCase();
      if ((component === 'VCALENDAR') !== (stack.length === 0) || stack.length > 5) throw new IcalError('A estrutura do calendário é inválida.');
      stack.push(component);
      if (component === 'VEVENT') {
        if (++total > MAX_EVENTS) throw new IcalError(`O calendário tem mais de ${MAX_EVENTS} eventos.`);
        props = {};
      }
      continue;
    }
    if (line.name === 'END') {
      const component = line.value.trim().toUpperCase();
      if (stack.pop() !== component) throw new IcalError('A estrutura do calendário é inválida.');
      if (component !== 'VEVENT') continue;
      const current = props;
      props = null;
      if (String(current.STATUS?.value).trim().toUpperCase() === 'CANCELLED') continue;
      const dates = eventDates(current);
      if (!dates) { ignored++; continue; }
      // Repetições: não são esperadas; entra a primeira ocorrência e fica o aviso.
      if (current.RRULE || current.RDATE) recurring++;
      let uid = (current.UID?.value || '').trim().slice(0, 500) || `sem-uid:${dates.start}:${dates.end}`;
      // O mesmo identificador outra vez: conta se tiver outras datas.
      const span = `${dates.start}:${dates.end}`;
      if (uids.get(uid) === span || uids.has(`${uid}#${span}`)) continue;
      if (uids.has(uid)) uid = `${uid}#${span}`;
      uids.set(uid, span);
      events.push({ uid, ...dates, summary: (current.SUMMARY?.value || '').trim().slice(0, 200) });
      continue;
    }
    if (!stack.length) throw new IcalError('A estrutura do calendário é inválida.');
    // Só as propriedades do próprio evento (não as de um VALARM lá dentro).
    if (props && stack.at(-1) === 'VEVENT' && !props[line.name]) props[line.name] = line;
  }
  if (stack.length) throw new IcalError('O calendário chegou incompleto.');
  return { events, ignored, recurring };
}

module.exports = { parseCalendar, IcalError, MAX_EVENTS };
