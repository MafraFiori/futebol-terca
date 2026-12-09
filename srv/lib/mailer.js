// Envio de e-mail (issue #7; seção 3.3 da especificação).
//
// Interface única: send({ to, subject, html }). O provedor vem de MAIL_PROVIDER:
//   console (padrão) — só registra no log; para desenvolvimento e testes
//   gmail            — API do Gmail por HTTPS, com OAuth2 e refresh token
//   brevo            — plano B, API da Brevo por HTTPS
//
// Por que HTTPS e não SMTP: o Web Service gratuito do Render bloqueia as portas
// 25, 465 e 587. Por que fetch e não a lib googleapis: só usamos duas chamadas
// (renovar o token e enviar), e a googleapis instala o cliente de todas as APIs
// do Google (~100 MB).
import cds from '@sap/cds';

const LOG = cds.log('mailer');

const GOOGLE_TOKEN_URL = 'https://oauth2.googleapis.com/token';
const GMAIL_SEND_URL = 'https://gmail.googleapis.com/gmail/v1/users/me/messages/send';
const BREVO_SEND_URL = 'https://api.brevo.com/v3/smtp/email';

// Últimos e-mails do provedor console, para os testes lerem o link enviado
// (#6). Limitado para não crescer sem fim num cds watch longo.
export const outbox = [];
const OUTBOX_MAX = 50;

function env(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} não definido (veja o .env.example)`);
  return value;
}

// Quebra de linha em cabeçalho permitiria injetar outros cabeçalhos (Bcc...).
function assertHeader(name, value) {
  if (typeof value !== 'string' || !value.trim()) throw new Error(`E-mail sem ${name}`);
  if (/[\r\n]/.test(value)) throw new Error(`Quebra de linha não permitida em ${name}`);
}

/** Separa "Nome <email>" em { name, email }. Aceita também só o e-mail. */
export function parseAddress(value) {
  const match = /^\s*(.*?)\s*<([^>]+)>\s*$/.exec(value);
  if (!match) return { email: value.trim() };
  const name = match[1].replace(/^"|"$/g, '');
  return name ? { name, email: match[2].trim() } : { email: match[2].trim() };
}

// Cabeçalho com acento precisa da codificação da RFC 2047 ("=?UTF-8?B?...?=").
function encodeHeader(text) {
  // eslint-disable-next-line no-control-regex
  return /^[\x00-\x7F]*$/.test(text) ? text : `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`;
}

function formatAddress({ name, email }) {
  return name ? `${encodeHeader(`"${name}"`)} <${email}>` : email;
}

/** Monta a mensagem MIME (HTML em UTF-8) no formato que a API do Gmail espera. */
export function buildMime({ from, to, subject, html }) {
  const body = Buffer.from(html, 'utf8').toString('base64').replace(/.{76}/g, '$&\r\n');
  return [
    `From: ${formatAddress(parseAddress(from))}`,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    'MIME-Version: 1.0',
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n');
}

async function failIfNotOk(res, what) {
  if (res.ok) return;
  const detail = await res.text().catch(() => '');
  throw new Error(`${what} falhou (HTTP ${res.status}): ${detail.slice(0, 300)}`);
}

// ---------- console ----------
function sendConsole(message) {
  outbox.push(message);
  if (outbox.length > OUTBOX_MAX) outbox.shift();
  // Em produção o corpo NÃO vai para o log: ele tem links com token (redefinir
  // senha, convite), e o log do Render fica guardado no painel.
  if (process.env.NODE_ENV === 'production') {
    LOG.warn(`E-mail NÃO enviado (MAIL_PROVIDER=console em produção) para ${message.to}: ${message.subject}`);
  } else {
    LOG.info(`[e-mail não enviado: MAIL_PROVIDER=console] Para: ${message.to} | ${message.subject}\n${message.html}`);
  }
  return { provider: 'console' };
}

// ---------- gmail ----------
// O access token vale ~1 h; guardamos para não renovar a cada e-mail.
let gmailToken; // { value, expiresAt }

async function gmailAccessToken() {
  if (gmailToken && gmailToken.expiresAt > Date.now()) return gmailToken.value;
  const res = await fetch(GOOGLE_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: env('GMAIL_CLIENT_ID'),
      client_secret: env('GMAIL_CLIENT_SECRET'),
      refresh_token: env('GMAIL_REFRESH_TOKEN'),
      grant_type: 'refresh_token',
    }),
  });
  // invalid_grant aqui = refresh token revogado ou expirado (app OAuth em "Teste").
  await failIfNotOk(res, 'Renovar o token do Gmail');
  const { access_token, expires_in } = await res.json();
  gmailToken = { value: access_token, expiresAt: Date.now() + (expires_in - 60) * 1000 };
  return access_token;
}

async function sendGmail(message) {
  const raw = Buffer.from(buildMime({ ...message, from: env('MAIL_FROM') })).toString('base64url');
  const res = await fetch(GMAIL_SEND_URL, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await gmailAccessToken()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ raw }),
  });
  if (res.status === 401) gmailToken = undefined; // renova na próxima tentativa
  await failIfNotOk(res, 'Envio pelo Gmail');
  const { id } = await res.json();
  return { provider: 'gmail', id };
}

// ---------- brevo ----------
async function sendBrevo(message) {
  const res = await fetch(BREVO_SEND_URL, {
    method: 'POST',
    headers: { 'api-key': env('BREVO_API_KEY'), 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({
      sender: parseAddress(env('MAIL_FROM')),
      to: [{ email: message.to }],
      subject: message.subject,
      htmlContent: message.html,
    }),
  });
  await failIfNotOk(res, 'Envio pela Brevo');
  const { messageId } = await res.json();
  return { provider: 'brevo', id: messageId };
}

const PROVIDERS = { console: sendConsole, gmail: sendGmail, brevo: sendBrevo };

/**
 * Envia um e-mail HTML. Lança erro se o provedor recusar; quem chama decide se
 * isso interrompe a operação (convite) ou só vai para o log (lembretes).
 * @returns {Promise<{ provider: string, id?: string }>}
 */
export async function send({ to, subject, html }) {
  assertHeader('destinatário', to);
  assertHeader('assunto', subject);
  if (!html) throw new Error('E-mail sem corpo');

  const name = process.env.MAIL_PROVIDER || 'console';
  const provider = PROVIDERS[name];
  if (!provider) throw new Error(`MAIL_PROVIDER inválido: ${name} (use gmail, brevo ou console)`);

  const result = await provider({ to, subject, html });
  if (name !== 'console') LOG.info(`E-mail enviado (${name}) para ${to}: ${subject}`);
  return result;
}

/** Só para os testes: esquece o access token guardado do Gmail. */
export function _resetTokenCache() {
  gmailToken = undefined;
}

export default { send };
