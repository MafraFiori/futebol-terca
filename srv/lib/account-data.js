// A pessoa corrige os dados da própria conta pelo perfil (#55; seção 11, M6).
// Nome, nascimento e CPF mudam na hora, com a senha; o e-mail só muda depois
// do link de confirmação enviado ao e-mail novo. Tudo vale em todos os grupos
// (updatePersonal), fica no histórico de cada grupo e gera um aviso por e-mail.
import cds from '@sap/cds';
import { verifyPassword } from './password.js';
import { isValidCpf, normalizeCpf } from './cpf.js';
import { newToken, verificationLink } from './tokens.js';
import { send } from './mailer.js';
import { accountChanged, emailChange } from './mail-templates.js';
import { APP_BRAND } from './branding.js';
import { EMAIL_VERIFICATION_HOURS } from './account-policy.js';
import { updatePersonal } from './accounts.js';
import { allGroups, forGroup } from './group-scope.js';
import { audit } from './audit.js';
import { maskCpf } from './me.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const LOG = cds.log('account');
const ACCOUNTS = 'futebol.Accounts';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

async function checkPassword(req, accountId, password) {
  const account = await SELECT.one.from(ACCOUNTS, accountId).columns('ID', 'fullName', 'nickname', 'email', 'cpf', 'birthDate', 'passwordHash');
  // 400 e não 401: o app trata 401 como "sessão caiu".
  if (!(await verifyPassword(String(password ?? ''), account?.passwordHash))) req.reject(400, 'Senha incorreta', 'password');
  return account;
}

/** Registra a mudança no histórico de cada grupo em que a conta está. */
async function auditEverywhere(accountId, details) {
  const members = await allGroups(() => SELECT.from('futebol.Players').columns('ID', 'group_ID').where({ account_ID: accountId }));
  for (const m of members) await forGroup(m.group_ID, () => audit('UPDATE_ACCOUNT', 'Players', m.ID, details));
}

/** Aviso por e-mail, depois da resposta; falha só vai para o log. */
function notifyLater(to, name, change) {
  Promise.resolve()
    .then(() => send({ to, ...accountChanged({ name, change, groupName: APP_BRAND.groupName }) }))
    .catch((err) => LOG.error('Falha ao enviar o aviso de mudança na conta:', err.message));
}

const LABELS = { fullName: 'nome', birthDate: 'data de nascimento', cpf: 'CPF', email: 'e-mail' };
const shown = (field, value) => (field === 'cpf' ? maskCpf(value) : value);

/**
 * Nome, nascimento e CPF (só os que vieram). Confere a senha, o formato e o
 * CPF único entre as contas.
 * @returns {string[]} campos que mudaram
 */
export async function updateAccountData(req, accountId) {
  const account = await checkPassword(req, accountId, req.data.password);
  const data = {};
  if (req.data.fullName != null) {
    const fullName = String(req.data.fullName).trim().replace(/\s+/g, ' ');
    if (fullName.length < 3 || fullName.length > 120) req.error(400, 'Informe o seu nome completo', 'fullName');
    else data.fullName = fullName;
  }
  if (req.data.birthDate != null) {
    const born = /^\d{4}-\d{2}-\d{2}$/.test(String(req.data.birthDate)) && Date.parse(req.data.birthDate);
    if (!born || born > Date.now() || born < Date.parse('1900-01-01')) req.error(400, 'Informe a data de nascimento', 'birthDate');
    else data.birthDate = req.data.birthDate;
  }
  if (req.data.cpf != null) {
    const cpf = normalizeCpf(req.data.cpf);
    if (!isValidCpf(cpf)) req.error(400, 'CPF inválido. Confira os números', 'cpf');
    else data.cpf = cpf;
  }
  if (req.errors) return [];

  const changed = Object.keys(data).filter((k) => data[k] !== account[k]);
  if (!changed.length) return [];
  if (changed.includes('cpf')) {
    const other = await SELECT.one.from(ACCOUNTS).columns('ID').where({ cpf: data.cpf, ID: { '!=': accountId } });
    if (other) return req.reject(409, 'Este CPF já é de outra conta. Se for o seu, fale com quem administra o app', 'cpf');
  }

  const update = Object.fromEntries(changed.map((k) => [k, data[k]]));
  await updatePersonal(accountId, update);
  await auditEverywhere(accountId, Object.fromEntries(changed.map((k) => [k, { old: shown(k, account[k]), new: shown(k, data[k]) }])));
  req.on('succeeded', () => notifyLater(account.email, account.nickname || account.fullName, changed.map((k) => LABELS[k]).join(', ')));
  return changed;
}

/**
 * Pede a troca de e-mail: grava um token com o e-mail novo e devolve o e-mail
 * de confirmação a enviar. E-mail novo que já é de outra conta não recebe nada,
 * mas a resposta é a mesma (não revela quem tem conta).
 */
export async function requestEmailChange(req, accountId) {
  const account = await checkPassword(req, accountId, req.data.password);
  const newEmail = String(req.data.newEmail ?? '').trim().toLowerCase();
  if (!EMAIL.test(newEmail) || newEmail.length > 120) return req.reject(400, 'Informe um e-mail válido', 'newEmail');
  if (newEmail === account.email.toLowerCase()) return req.reject(400, 'Este já é o e-mail da sua conta', 'newEmail');

  // Só o pedido mais novo vale.
  await DELETE.from('futebol.EmailVerifications').where({ account_ID: accountId, usedAt: null, newEmail: { '!=': null } });
  const taken = await SELECT.one.from(ACCOUNTS).columns('ID').where`tolower(email) = ${newEmail}`;
  if (taken) return null;

  const { token, tokenHash } = newToken();
  await INSERT.into('futebol.EmailVerifications').entries({
    account_ID: accountId,
    newEmail,
    tokenHash,
    expiresAt: new Date(Date.now() + EMAIL_VERIFICATION_HOURS * 3600_000).toISOString(),
  });
  return { to: newEmail, name: account.nickname || account.fullName, token };
}

export function sendEmailChangeLater({ to, name, token }) {
  Promise.resolve()
    .then(() => send({ to, ...emailChange({ name, link: verificationLink(token), hours: EMAIL_VERIFICATION_HOURS, groupName: APP_BRAND.groupName }) }))
    .catch((err) => LOG.error('Falha ao enviar o e-mail de troca de e-mail:', err.message));
}

/**
 * Link do e-mail novo clicado (o token já foi marcado como usado): troca o
 * e-mail na conta e nos membros, derruba as outras sessões e avisa o e-mail antigo.
 */
export async function confirmEmailChange(req, verification) {
  const account = await SELECT.one.from(ACCOUNTS, verification.account_ID).columns('ID', 'email', 'fullName', 'nickname');
  const taken = await SELECT.one.from(ACCOUNTS).columns('ID').where`tolower(email) = ${verification.newEmail} and ID != ${account.ID}`;
  if (taken) return req.reject(409, 'Este e-mail passou a ser de outra conta. Peça a troca de novo com outro e-mail');
  await updatePersonal(account.ID, { email: verification.newEmail });
  await UPDATE(ACCOUNTS, account.ID).with({ sessionsValidAfter: new Date().toISOString() });
  await auditEverywhere(account.ID, { email: { old: account.email, new: verification.newEmail } });
  req.on('succeeded', () => notifyLater(account.email, account.nickname || account.fullName, `o e-mail, que agora é ${verification.newEmail}`));
}
