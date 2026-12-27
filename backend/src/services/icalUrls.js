// Endereços iCal aceites: só https, só os domínios oficiais de cada plataforma,
// sem porta nem credenciais. O pedido sai do servidor, por isso qualquer outro
// destino (rede interna incluída) é recusado — ao guardar e em cada
// redirecionamento. O endereço é uma credencial: nunca vai para erros nem registos.
const { createHash } = require('crypto');
const { httpError } = require('./httpError');

const PLATFORMS = {
  airbnb: { label: 'Airbnb', column: 'airbnb_ical_url', domains: [
    'airbnb.com', 'airbnb.pt', 'airbnb.es', 'airbnb.fr', 'airbnb.de', 'airbnb.it', 'airbnb.co.uk', 'airbnb.ie',
    'airbnb.nl', 'airbnb.be', 'airbnb.ch', 'airbnb.at', 'airbnb.dk', 'airbnb.se', 'airbnb.no', 'airbnb.fi',
    'airbnb.is', 'airbnb.pl', 'airbnb.cz', 'airbnb.hu', 'airbnb.gr', 'airbnb.ca', 'airbnb.com.au', 'airbnb.co.nz',
    'airbnb.com.br', 'airbnb.mx', 'airbnb.cl', 'airbnb.com.ar', 'airbnb.com.co', 'airbnb.jp', 'airbnb.co.kr',
    'airbnb.com.sg', 'airbnb.com.hk', 'airbnb.com.tw', 'airbnb.co.in', 'airbnb.com.tr', 'airbnb.co.za'] },
  // ical.booking.com e admin.booking.com, mais os subdomínios regionais.
  booking: { label: 'Booking.com', column: 'booking_ical_url', domains: ['booking.com'] },
};

function isAllowed(platform, value) {
  let url;
  try { url = new URL(String(value)); } catch { return false; }
  if (url.protocol !== 'https:' || url.port || url.username || url.password) return false;
  const host = url.hostname.toLowerCase();
  return PLATFORMS[platform].domains.some(domain => host === domain || host.endsWith(`.${domain}`));
}

// Valor a gravar na ficha. Um endereço igual ao já guardado passa sempre: os
// antigos não podem impedir de gravar o resto da ficha (a importação recusa-os).
function normalizeForSave(platform, value, stored) {
  const url = String(value || '').trim();
  if (!url) return null;
  if (url === stored) return stored;
  if (!isAllowed(platform, url)) {
    throw httpError(`O endereço do calendário do ${PLATFORMS[platform].label} não é válido. Copie o endereço de exportação (começa por https://) da sua conta ${PLATFORMS[platform].label}.`, 400);
  }
  return url;
}

const fingerprint = url => createHash('sha256').update(String(url)).digest('hex');

module.exports = { PLATFORMS, isAllowed, normalizeForSave, fingerprint };
