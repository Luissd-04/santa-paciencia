// Chamada ao web service EntregaBoletinsAlojamento. Os endereços são fixos (os
// oficiais); nunca repete um pedido sozinho: quem decide é a fila (sibaQueue).
const { buildEnvelope, parseResponse } = require('./sibaXml');

const ENDPOINTS = {
  production: 'https://siba.ssi.gov.pt/baws/boletinsalojamento.asmx',
  test: 'https://siba.ssi.gov.pt/bawsdev/boletinsalojamento.asmx',
};
const SOAP_ACTION = '"http://sef.pt/EntregaBoletinsAlojamento"';
const MAX_RESPONSE_BYTES = 64 * 1024;
const refuse = message => { throw require('./httpError').httpError(message, 409, { code: 'SIBA_ENDPOINT' }); };

// Interruptor da instalação: sem SIBA_SENDING_ENABLED=true nada sai, nem para o
// ambiente de testes. A fila confirma-o antes de reservar o boletim e o número
// de ficheiro; `endpoint` e `deliver` voltam a confirmar.
const SENDING_OFF = 'O envio pela aplicação está desligado. Comunique no portal do SIBA e marque aqui o boletim como comunicado.';
const sendingEnabled = () => process.env.SIBA_SENDING_ENABLED === 'true';
function assertSending() {
  if (!sendingEnabled()) throw require('./httpError').httpError(SENDING_OFF, 409, { code: 'SIBA_SENDING_OFF', details: { reason: 'sending_off' } });
}

// SIBA_ENDPOINT_OVERRIDE só serve aos testes: recusado em produção e só para
// esta máquina. Fora de produção não se fala com o serviço oficial real, e nos
// testes automáticos com nenhum dos dois.
function endpoint(environment) {
  assertSending();
  const override = String(process.env.SIBA_ENDPOINT_OVERRIDE || '').trim();
  const production = process.env.NODE_ENV === 'production';
  if (override) {
    if (production) refuse('SIBA_ENDPOINT_OVERRIDE não é permitido em produção.');
    const url = new URL(override);
    if (!['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)) refuse('SIBA_ENDPOINT_OVERRIDE só aceita um endereço local.');
    return url.href;
  }
  if (!Object.hasOwn(ENDPOINTS, environment)) refuse('Ambiente do SIBA inválido.');
  if (process.env.NODE_ENV === 'test' || process.env.NODE_TEST_CONTEXT) refuse('Os testes não contactam o serviço oficial.');
  if (environment === 'production' && !production) refuse('O serviço oficial do SIBA só é usado pelo servidor em produção.');
  return ENDPOINTS[environment];
}

const timeoutMs = () => Math.min(60000, Math.max(50, Number(process.env.SIBA_TIMEOUT_MS) || 30000));

// Erros em que a ligação nem chegou a abrir: o pedido não saiu.
const NOT_CONNECTED = new Set(['ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'EHOSTUNREACH', 'ENETUNREACH', 'UND_ERR_CONNECT_TIMEOUT',
  'CERT_HAS_EXPIRED', 'DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'ERR_TLS_CERT_ALTNAME_INVALID']);
// Respostas que mostram que o serviço não tratou o pedido.
const NOT_PROCESSED = new Set([401, 403, 404, 405, 408, 413, 415, 429, 503]);

async function readLimited(response) {
  const chunks = []; let size = 0;
  for await (const chunk of response.body || []) {
    size += chunk.length;
    if (size > MAX_RESPONSE_BYTES) { await response.body.cancel?.().catch(() => {}); return null; }
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

// Resultado: { state: 'sent'|'rejected'|'failed'|'uncertain', code, description, httpStatus }.
// «uncertain»: o pedido pode ter sido aceite; não se repete às cegas.
async function deliver({ url, nipc, establishment, accessKey, xml }) {
  assertSending();
  let response, body;
  try {
    response = await fetch(url, {
      method: 'POST', redirect: 'manual', signal: AbortSignal.timeout(timeoutMs()),
      // Ligação nova em cada envio: reutilizar uma já fechada pelo servidor
      // parecia um envio incerto.
      headers: { 'Content-Type': 'text/xml; charset=utf-8', SOAPAction: SOAP_ACTION, Connection: 'close' },
      body: buildEnvelope({ nipc, establishment, accessKey, xml }),
    });
    body = await readLimited(response);
  } catch (error) {
    // O fetch junta as tentativas IPv4/IPv6 num AggregateError.
    const codes = [error.cause?.code, error.code, ...(error.cause?.errors || []).map(e => e.code)].filter(value => typeof value === 'string');
    if (!response && codes.some(code => NOT_CONNECTED.has(code))) {
      return { state: 'failed', code: 'NETWORK', description: 'Não foi possível ligar ao SIBA.', httpStatus: null };
    }
    return { state: 'uncertain', code: 'NO_RESPONSE', description: 'O SIBA não respondeu a tempo. O boletim pode ter sido recebido.', httpStatus: response?.status || null };
  }
  const httpStatus = response.status;
  if (NOT_PROCESSED.has(httpStatus) || (httpStatus >= 300 && httpStatus < 400)) {
    return { state: 'failed', code: `HTTP_${httpStatus}`, description: 'O serviço do SIBA não está disponível.', httpStatus };
  }
  const parsed = body === null ? { kind: 'unknown' } : parseResponse(body);
  if (parsed.kind === 'accepted' && httpStatus === 200) return { state: 'sent', code: '0', description: null, httpStatus };
  if (parsed.kind === 'rejected') return { state: 'rejected', code: parsed.code, description: parsed.description || 'Recusado sem explicação.', httpStatus };
  if (parsed.kind === 'fault' && parsed.client) return { state: 'rejected', code: 'SOAP_CLIENT', description: 'O SIBA não aceitou o formato do pedido.', httpStatus };
  return { state: 'uncertain', code: 'UNEXPECTED', description: 'O SIBA deu uma resposta inesperada. O boletim pode ter sido recebido.', httpStatus };
}

module.exports = { SENDING_OFF, sendingEnabled, assertSending, ENDPOINTS, MAX_RESPONSE_BYTES, endpoint, deliver };
