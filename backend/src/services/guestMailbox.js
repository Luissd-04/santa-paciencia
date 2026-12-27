// O que a equipa pode ler do Gmail ligado: só conversas com hóspedes. A mesma
// caixa recebe e envia emails de conta (recuperar a palavra-passe, convites),
// que dariam a um gestor o acesso de proprietário.
const { db } = require('../config/database');

// Um só endereço, sem caracteres com significado na pesquisa do Gmail.
const ADDRESS = /^[a-z0-9._%+'-]+@[a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z0-9-]{2,}$/i;
function normalizeAddress(value) {
  const email = typeof value === 'string' ? value.trim().toLowerCase() : '';
  return email.length <= 254 && ADDRESS.test(email) ? email : null;
}

// Endereços de quem entra na conta desta organização (ou foi convidado).
function accountAddresses(organizationId) {
  return new Set(db.prepare(`
    SELECT lower(u.email) AS email FROM users u JOIN memberships m ON m.user_id = u.id WHERE m.organization_id = :org
    UNION SELECT lower(c.new_email) FROM email_changes c JOIN memberships m ON m.user_id = c.user_id WHERE m.organization_id = :org
    UNION SELECT lower(email) FROM invitations WHERE organization_id = :org`).all({ org: organizationId }).map(row => row.email));
}

function isKnownContact(organizationId, email) {
  return Boolean(db.prepare(`SELECT 1 FROM guests WHERE organization_id = :org
      AND :email IN (lower(email), lower(COALESCE(email_personal, '')), lower(COALESCE(email_canal, '')))
    UNION ALL SELECT 1 FROM invoice_messages WHERE organization_id = :org AND lower(to_email) = :email LIMIT 1`)
    .get({ org: organizationId, email }));
}

// Hóspede (ou destinatário de uma mensagem enviada pela app) cuja conversa se pode abrir.
function canReadConversation(organizationId, email, mailbox) {
  return email !== String(mailbox || '').toLowerCase() && !accountAddresses(organizationId).has(email) && isKnownContact(organizationId, email);
}

function addressesOf(message, names) {
  return (message?.payload?.headers || []).filter(h => names.includes(String(h.name).toLowerCase()))
    .flatMap(h => String(h.value || '').toLowerCase().match(/[a-z0-9._%+'-]+@[a-z0-9.-]+/g) || []);
}

// Confirma cada mensagem que o Gmail devolveu: a pesquisa dele é aproximada e
// uma mensagem pode ter sido pedida só pelo id (anexos). `contact`: a conversa aberta.
function isGuestMessage(organizationId, message, { mailbox, contact = null, accounts = accountAddresses(organizationId) }) {
  const own = String(mailbox || '').toLowerCase();
  const from = addressesOf(message, ['from']);
  const to = addressesOf(message, ['to', 'cc', 'bcc']);
  // Enviada por esta caixa a alguém da equipa: email de conta ou aviso interno.
  if ((!own || from.includes(own)) && to.some(address => address !== own && accounts.has(address))) return false;
  if (from.includes(own) && !to.some(address => address !== own)) return false; // de si para si
  const others = [...from, ...to].filter(address => address !== own && !accounts.has(address));
  return contact ? others.includes(contact) : others.some(address => isKnownContact(organizationId, address));
}

module.exports = { normalizeAddress, accountAddresses, canReadConversation, isGuestMessage };
