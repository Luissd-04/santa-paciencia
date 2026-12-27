// XML do SIBA: o ficheiro MovimentoBAL (ordem dos elementos de BAL.XSD, que o
// esquema obriga), o pedido SOAP e a leitura da resposta. Módulo puro.
const NAMESPACE = 'http://sef.pt/BAws';

// Caracteres que o XML 1.0 não admite saem; o resto é escapado.
const escape = value => String(value ?? '')
  .replace(/[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/gu, '')
  .replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;').replaceAll("'", '&apos;');
const tag = (name, value) => `<${name}>${escape(value)}</${name}>`;
const optional = (name, value) => (value ? tag(name, value) : '');
const dateTime = day => `${day}T00:00:00`;
const two = value => String(value).padStart(2, '0');

function buildMovimento({ unit, bulletins, fileNumber, date }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<MovimentoBAL xmlns="${NAMESPACE}"><Unidade_Hoteleira>${[
  tag('Codigo_Unidade_Hoteleira', unit.nipc), tag('Estabelecimento', two(unit.establishment)),
  tag('Nome', unit.name), tag('Abreviatura', unit.abbreviation), tag('Morada', unit.address), tag('Localidade', unit.city),
  tag('Codigo_Postal', unit.postalCode), tag('Zona_Postal', unit.postalZone), tag('Telefone', unit.phone), tag('Fax', unit.fax),
  tag('Nome_Contacto', unit.contactName), optional('Email_Contacto', unit.contactEmail)].join('')}</Unidade_Hoteleira>${
  bulletins.map(b => `<Boletim_Alojamento>${[
    tag('Apelido', b.Apelido), optional('Nome', b.Nome), tag('Nacionalidade', b.Nacionalidade),
    tag('Data_Nascimento', dateTime(b.Data_Nascimento)), optional('Local_Nascimento', b.Local_Nascimento),
    tag('Documento_Identificacao', b.Documento_Identificacao), tag('Pais_Emissor_Documento', b.Pais_Emissor_Documento),
    tag('Tipo_Documento', b.Tipo_Documento), tag('Data_Entrada', dateTime(b.Data_Entrada)),
    b.Data_Saida ? tag('Data_Saida', dateTime(b.Data_Saida)) : '',
    tag('Pais_Residencia_Origem', b.Pais_Residencia_Origem), tag('Local_Residencia_Origem', b.Local_Residencia_Origem)].join('')}</Boletim_Alojamento>`).join('')
}<Envio>${tag('Numero_Ficheiro', fileNumber)}${tag('Data_Movimento', dateTime(date))}</Envio></MovimentoBAL>`;
}

function buildEnvelope({ nipc, establishment, accessKey, xml }) {
  return `<?xml version="1.0" encoding="utf-8"?>
<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><EntregaBoletinsAlojamento xmlns="http://sef.pt/">${
  tag('UnidadeHoteleira', nipc)}${tag('Estabelecimento', Number(establishment))}${tag('ChaveAcesso', accessKey)}${
  tag('Boletins', Buffer.from(xml, 'utf8').toString('base64'))}</EntregaBoletinsAlojamento></soap:Body></soap:Envelope>`;
}

// Leitura sem analisador de XML: só se procuram elementos conhecidos e só se
// trocam as cinco entidades do XML e as numéricas. Com DOCTYPE ou ENTITY a
// resposta é recusada inteira.
const ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decode(text) {
  return text.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(lt|gt|amp|quot|apos));/gi, (whole, hex, dec, name) => {
    if (name) return ENTITIES[name.toLowerCase()];
    const code = parseInt(hex || dec, hex ? 16 : 10);
    return code > 0 && code <= 0x10ffff && !(code >= 0xd800 && code <= 0xdfff) ? String.fromCodePoint(code) : '';
  });
}
function content(xml, name) {
  const open = new RegExp(`<(?:[A-Za-z_][\\w.-]*:)?${name}(?:\\s[^<>]*)?>`).exec(xml);
  if (!open) return null;
  const rest = xml.slice(open.index + open[0].length);
  const close = new RegExp(`</(?:[A-Za-z_][\\w.-]*:)?${name}\\s*>`).exec(rest);
  if (!close) return null;
  const inner = rest.slice(0, close.index);
  const cdata = /^\s*<!\[CDATA\[([\s\S]*)\]\]>\s*$/.exec(inner);
  return cdata ? cdata[1] : decode(inner);
}
const forbidden = xml => /<!(?:DOCTYPE|ENTITY)/i.test(xml);

// { kind: 'accepted' } | { kind: 'rejected', code, description }
// | { kind: 'fault', client } | { kind: 'unknown' }
function parseResponse(body) {
  const xml = String(body || '');
  if (forbidden(xml)) return { kind: 'unknown' };
  const result = content(xml, 'EntregaBoletinsAlojamentoResult');
  if (result === null) {
    const fault = content(xml, 'faultcode');
    return fault === null ? { kind: 'unknown' } : { kind: 'fault', client: /(?:^|:)Client$/i.test(fault.trim()) };
  }
  if (result.trim() === '0') return { kind: 'accepted' };
  if (forbidden(result)) return { kind: 'unknown' };
  const code = content(result, 'Codigo_Retorno')?.trim();
  if (!code || code === '0') return { kind: 'unknown' };
  return { kind: 'rejected', code: code.slice(0, 20), description: (content(result, 'Descricao') || '').replace(/\s+/g, ' ').trim().slice(0, 500) };
}

module.exports = { NAMESPACE, escape, buildMovimento, buildEnvelope, parseResponse };
