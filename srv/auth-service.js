// Handlers do AuthService (issues #5 e #6; seções 3.2 e 5.1 da especificação).
//
// Multi-grupo (#49; seção 11.4): o login é da conta (Accounts), e a sessão abre
// no último grupo usado (ou no primeiro em que a conta entrou). Senha, bloqueio
// e links de redefinição são da conta; o convite é do grupo.
import cds from '@sap/cds';
import { issueSession, clearSession } from './lib/auth.js';
import { hashPassword, verifyPassword } from './lib/password.js';
import { newToken, hashToken, resetLink, verificationLink } from './lib/tokens.js';
import { send } from './lib/mailer.js';
import { emailVerification, passwordReset } from './lib/mail-templates.js';
import { isValidCpf, normalizeCpf } from './lib/cpf.js';
import * as settings from './lib/settings.js';
import { allGroups, forGroup } from './lib/group-scope.js';
import { defaultGroup, PERSONAL } from './lib/accounts.js';
import { APP_BRAND } from './lib/branding.js';
import { EMAIL_VERIFICATION_HOURS, LOGIN_LOCK_MINUTES, MAX_LOGIN_ATTEMPTS, MIN_PASSWORD_LENGTH, RESET_VALIDITY_MINUTES } from './lib/account-policy.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const LOG = cds.log('auth');
const ACCOUNTS = 'futebol.Accounts';

// Fica fixo o intervalo mínimo entre dois e-mails de redefinição para a mesma
// conta: é proteção contra abuso.
export const RESET_COOLDOWN_MINUTES = 2;

// Mensagem única para e-mail inexistente, senha errada ou conta sem senha:
// assim a resposta não revela quais e-mails estão cadastrados.
const INVALID = 'E-mail ou senha inválidos';
const LOCKED = 'Muitas tentativas. Tente de novo em alguns minutos';
const UNVERIFIED = 'Confirme o seu e-mail antes de entrar: use o link que enviamos. Não chegou? Faça o cadastro de novo para receber outro';
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export default class AuthService extends cds.ApplicationService {
  init() {
    this.on('login', async (req) => {
      const email = String(req.data.email ?? '').trim().toLowerCase();
      const password = String(req.data.password ?? '');

      // Transação própria: se o login falhar, o req.reject abaixo faz rollback
      // da transação da request. O contador de tentativas e o bloqueio precisam
      // ser gravados mesmo assim, então rodam aqui e já fazem commit ao sair.
      const result = await cds.db.tx((tx) => checkCredentials(tx, email, password));

      if (result.error === 'LOCKED') return req.reject(429, LOCKED);
      // Só depois da senha certa: quem não sabe a senha não descobre que a conta existe.
      if (result.error === 'UNVERIFIED') return req.reject(403, UNVERIFIED);
      if (result.error) return req.reject(401, INVALID);
      return startSession(req, result.account);
    });

    this.on('logout', (req) => {
      if (req.http?.res) clearSession(req.http.res);
    });

    this.on('changePassword', async (req) => {
      const { currentPassword, newPassword } = req.data;
      checkPasswordPolicy(req, newPassword);
      if (req.errors) return;

      const account = await SELECT.one.from(ACCOUNTS, req.user.attr.account).columns('ID', 'passwordHash');
      // 400 e não 401: o app trata 401 como "sessão caiu" e volta para o login.
      if (!(await verifyPassword(String(currentPassword ?? ''), account?.passwordHash))) {
        return req.reject(400, 'Senha atual incorreta', 'currentPassword');
      }
      if (currentPassword === newPassword) {
        return req.reject(400, 'A nova senha precisa ser diferente da atual', 'newPassword');
      }
      await UPDATE(ACCOUNTS, account.ID).with({
        passwordHash: await hashPassword(newPassword),
        mustChangePassword: false,
      });
    });

    // Credentials é só para o metadata das telas (#9): nada é lido nem gravado.
    this.on(['READ', 'CREATE', 'UPDATE', 'DELETE'], 'Credentials', (req) =>
      req.reject(405, 'Credentials não guarda dados; use as actions do serviço'),
    );

    this.on('forgotPassword', async (req) => {
      const email = await createPasswordReset(req.data);
      // O e-mail sai depois da resposta, sem esperar: se a resposta esperasse o
      // Gmail, quem acertou os três dados receberia a resposta bem mais tarde, e
      // o tempo revelaria que eles conferem. Erro no envio só vai para o log.
      if (email) req.on('succeeded', () => sendLater(email));
    });

    this.on('signUp', async (req) => {
      const data = checkSignUp(req);
      if (req.errors) return;
      const mail = await signUp(data);
      // Como no "Esqueci a senha": o e-mail sai depois da resposta, e a resposta
      // é a mesma com e sem e-mail, para o tempo não revelar quem tem conta.
      if (mail) req.on('succeeded', () => sendVerificationLater(mail));
    });

    this.on('verifyEmail', async (req) => {
      const verification = await SELECT.one
        .from('futebol.EmailVerifications')
        .columns('ID', 'account_ID')
        .where`tokenHash = ${hashToken(req.data.token ?? '')} and usedAt is null and expiresAt > ${now()}`;
      const used = verification && (await UPDATE('futebol.EmailVerifications', verification.ID).with({ usedAt: now() }).where({ usedAt: null }));
      if (!used) return req.reject(400, 'Link inválido ou expirado. Faça o cadastro de novo para receber outro');
      await UPDATE(ACCOUNTS, verification.account_ID).with({ emailVerifiedAt: now() });
      return startSession(req, await SELECT.one.from(ACCOUNTS, verification.account_ID));
    });

    this.on('resetPassword', async (req) => {
      const { token, newPassword } = req.data;
      checkPasswordPolicy(req, newPassword);
      if (req.errors) return;

      const reset = await SELECT.one
        .from('futebol.PasswordResets')
        .columns('ID', 'account_ID')
        .where`tokenHash = ${hashToken(token ?? '')} and usedAt is null and expiresAt > ${now()}`;
      // Marca como usado só se ainda não estava: dois cliques no mesmo link ao
      // mesmo tempo, só um passa.
      const used = reset && (await UPDATE('futebol.PasswordResets', reset.ID).with({ usedAt: now() }).where({ usedAt: null }));
      if (!used) return req.reject(400, 'Link inválido ou expirado. Peça um novo em "Esqueci a senha"');

      await UPDATE(ACCOUNTS, reset.account_ID).with({
        passwordHash: await hashPassword(newPassword),
        mustChangePassword: false,
        loginAttempts: 0,
        lockedUntil: null,
        // Quem pediu o link pode estar tirando alguém da conta: as outras sessões caem.
        sessionsValidAfter: now(),
        // O link chegou no e-mail: ele está confirmado (#50).
        emailVerifiedAt: now(),
      });
      return startSession(req, await SELECT.one.from(ACCOUNTS, reset.account_ID));
    });

    this.on('acceptInvitation', async (req) => {
      const { token, password, lgpdAccepted } = req.data;
      checkPasswordPolicy(req, password);
      if (lgpdAccepted !== true) req.error(400, 'Para entrar, aceite os termos de uso', 'lgpdAccepted');
      if (req.errors) return;

      const invitation = await allGroups(() =>
        SELECT.one
          .from('futebol.Invitations as i')
          .columns('i.ID', 'i.player_ID', 'i.group_ID')
          .where`i.tokenHash = ${hashToken(token ?? '')} and i.acceptedAt is null and i.expiresAt > ${now()}
               and i.player.status = 'INVITED'`,
      );
      if (!invitation) return req.reject(400, 'Convite inválido ou expirado. Peça um novo ao administrador');
      return forGroup(invitation.group_ID, () => acceptInGroup(req, invitation, password));
    });

    return super.init();
  }
}

/**
 * Aceite do convite, já no grupo dele. Sem conta com o e-mail do convite, a
 * conta nasce com os dados que o admin cadastrou e a senha escolhida. Com conta,
 * a senha precisa ser a dela: o convite só junta a conta ao grupo (#51 leva
 * isso para dentro do app).
 */
async function acceptInGroup(req, invitation, password) {
  const player = await SELECT.one.from('futebol.Players', invitation.player_ID).columns('ID', ...PERSONAL);
  let account = await SELECT.one.from(ACCOUNTS).where`tolower(email) = ${player.email.toLowerCase()}`;
  if (account && !(await verifyPassword(String(password ?? ''), account.passwordHash))) {
    return req.reject(400, 'Você já tem conta com este e-mail. Use a senha dela para aceitar o convite', 'password');
  }

  const accepted = await UPDATE('futebol.Invitations', invitation.ID).with({ acceptedAt: now() }).where({ acceptedAt: null });
  if (!accepted) return req.reject(400, 'Convite inválido ou expirado. Peça um novo ao administrador');

  if (!account) {
    const ID = cds.utils.uuid();
    await INSERT.into(ACCOUNTS).entries({
      ID,
      ...Object.fromEntries(PERSONAL.map((k) => [k, player[k]])),
      passwordHash: await hashPassword(password),
      mustChangePassword: false,
      lgpdAcceptedAt: now(),
      // O link chegou no e-mail: ele está confirmado.
      emailVerifiedAt: now(),
    });
    account = await SELECT.one.from(ACCOUNTS, ID);
  }
  // O membro passa a mostrar os dados da conta (que pode já existir, com outro nome).
  await UPDATE('futebol.Players', player.ID).with({
    ...Object.fromEntries(PERSONAL.map((k) => [k, account[k]])),
    account_ID: account.ID,
    status: 'ACTIVE',
    acceptedTermsVersion: await settings.get('termsVersion'),
  });
  // O convite chegou no e-mail: ele está confirmado (#50).
  await UPDATE(ACCOUNTS, account.ID).with({ lastGroup_ID: invitation.group_ID, emailVerifiedAt: account.emailVerifiedAt ?? now() });
  return startSession(req, { ...account, lastGroup_ID: invitation.group_ID });
}

async function checkCredentials(tx, email, password) {
  const account = await tx.run(
    SELECT.one
      .from(ACCOUNTS)
      .columns('ID', 'mustChangePassword', 'passwordHash', 'loginAttempts', 'lockedUntil', 'lastGroup_ID', 'emailVerifiedAt')
      .where`tolower(email) = ${email}`,
  );

  if (!account?.passwordHash) {
    await verifyPassword(password, null); // gasta o mesmo tempo de uma senha de verdade
    return { error: 'INVALID' };
  }

  // Bloqueado: recusa sem nem testar a senha, senão o bloqueio não segura força bruta.
  if (account.lockedUntil && new Date(account.lockedUntil) > new Date()) return { error: 'LOCKED' };

  if (!(await verifyPassword(password, account.passwordHash))) {
    const attempts = (account.loginAttempts ?? 0) + 1;
    const lock = attempts >= MAX_LOGIN_ATTEMPTS;
    await tx.run(
      UPDATE(ACCOUNTS, account.ID).with({
        loginAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? new Date(Date.now() + LOGIN_LOCK_MINUTES * 60_000).toISOString() : null,
      }),
    );
    return { error: lock ? 'LOCKED' : 'INVALID' };
  }

  if (account.loginAttempts || account.lockedUntil) {
    await tx.run(UPDATE(ACCOUNTS, account.ID).with({ loginAttempts: 0, lockedUntil: null }));
  }
  if (!account.emailVerifiedAt) return { error: 'UNVERIFIED' };
  return { account };
}

/** Confere os dados do cadastro; devolve os dados limpos (erros vão em req.errors). */
function checkSignUp(req) {
  const fullName = String(req.data.fullName ?? '').trim().replace(/\s+/g, ' ');
  const email = String(req.data.email ?? '').trim().toLowerCase();
  const cpf = normalizeCpf(req.data.cpf);
  const { birthDate, password, lgpdAccepted } = req.data;
  if (fullName.length < 3 || fullName.length > 120) req.error(400, 'Informe o seu nome completo', 'fullName');
  if (!EMAIL.test(email) || email.length > 120) req.error(400, 'Informe um e-mail válido', 'email');
  if (!isValidCpf(cpf)) req.error(400, 'CPF inválido. Confira os números', 'cpf');
  const born = /^\d{4}-\d{2}-\d{2}$/.test(String(birthDate ?? '')) && Date.parse(birthDate);
  if (!born || born > Date.now() || born < Date.parse('1900-01-01')) req.error(400, 'Informe a data de nascimento', 'birthDate');
  checkPasswordPolicy(req, password);
  if (lgpdAccepted !== true) req.error(400, 'Para criar a conta, aceite os termos de uso', 'lgpdAccepted');
  return { fullName, email, cpf, birthDate, password };
}

/**
 * Grava (ou refaz) o cadastro ainda não confirmado e devolve o e-mail a enviar.
 * Não devolve nada quando o e-mail ou o CPF já são de uma conta confirmada, ou
 * quando já saiu um link há menos de RESET_COOLDOWN_MINUTES: a resposta da
 * action é a mesma, e quem já tem conta usa o "Esqueci a senha".
 */
async function signUp({ fullName, email, cpf, birthDate, password }) {
  const taken = await SELECT.from(ACCOUNTS)
    .columns('ID', 'email', 'emailVerifiedAt')
    .where`tolower(email) = ${email} or cpf = ${cpf}`;
  if (taken.some((a) => a.emailVerifiedAt)) return;

  // Cadastro anterior sem confirmar (com este e-mail ou este CPF): quem confirmar o
  // e-mail é o dono. O do mesmo e-mail é refeito; o de outro e-mail com o CPF sai.
  const same = taken.find((a) => a.email.toLowerCase() === email);
  for (const other of taken.filter((a) => a !== same)) {
    await DELETE.from('futebol.EmailVerifications').where({ account_ID: other.ID });
    await DELETE.from(ACCOUNTS, other.ID);
  }
  if (same) {
    const recent = await SELECT.one
      .from('futebol.EmailVerifications')
      .columns('ID')
      .where`account_ID = ${same.ID} and usedAt is null and expiresAt > ${minutesFromNow(EMAIL_VERIFICATION_HOURS * 60 - RESET_COOLDOWN_MINUTES)}`;
    if (recent) return;
  }

  const ID = same?.ID ?? cds.utils.uuid();
  const account = { fullName, email, cpf, birthDate, passwordHash: await hashPassword(password), lgpdAcceptedAt: now() };
  if (same) await UPDATE(ACCOUNTS, ID).with(account);
  else await INSERT.into(ACCOUNTS).entries({ ID, ...account });

  await DELETE.from('futebol.EmailVerifications').where({ account_ID: ID, usedAt: null });
  const { token, tokenHash } = newToken();
  await INSERT.into('futebol.EmailVerifications').entries({ account_ID: ID, tokenHash, expiresAt: minutesFromNow(EMAIL_VERIFICATION_HOURS * 60) });
  return { to: email, name: fullName.split(' ')[0], token };
}

function sendVerificationLater({ to, name, token }) {
  Promise.resolve()
    .then(() => send({ to, ...emailVerification({ name, link: verificationLink(token), hours: EMAIL_VERIFICATION_HOURS, groupName: APP_BRAND.groupName }) }))
    .catch((err) => LOG.error('Falha ao enviar o e-mail de confirmação do cadastro:', err.message));
}

const now = () => new Date().toISOString();
const minutesFromNow = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();

function checkPasswordPolicy(req, password) {
  if (typeof password !== 'string' || password.length < MIN_PASSWORD_LENGTH) {
    req.error(400, `A senha precisa ter pelo menos ${MIN_PASSWORD_LENGTH} caracteres`, 'password');
  }
}

/**
 * Abre a sessão no grupo padrão da conta (o último usado ou o primeiro). Conta
 * sem grupo ativo entra só como conta (hasGroup = false): o app mostra "Meus grupos".
 */
async function startSession(req, account) {
  const member = await defaultGroup(account.ID, account.lastGroup_ID);
  if (req.http?.res) await issueSession(req.http.res, account.ID, member?.group_ID);
  return { mustChangePassword: !!account.mustChangePassword, isAdmin: !!member?.isAdmin, hasGroup: !!member };
}

/**
 * Se e-mail, CPF e nascimento conferirem com uma conta com senha, grava um
 * token novo (apagando os anteriores) e devolve os dados do e-mail a enviar.
 * Senão, ou se já saiu um link há menos de RESET_COOLDOWN_MINUTES, devolve undefined.
 */
async function createPasswordReset({ email, cpf, birthDate }) {
  email = String(email ?? '').trim().toLowerCase();
  cpf = String(cpf ?? '').replace(/\D/g, ''); // aceita com ou sem pontuação
  if (!email || !cpf || !birthDate) return;

  const account = await SELECT.one
    .from(ACCOUNTS)
    .columns('ID', 'fullName', 'nickname', 'email', 'passwordHash')
    .where`tolower(email) = ${email} and cpf = ${cpf} and birthDate = ${birthDate}`;
  if (!account?.passwordHash) return;

  // Limite por conta: o rate limit por IP só conta falhas, e esta action
  // sempre responde 200. Sem isso daria para encher a caixa de alguém.
  const recent = await SELECT.one
    .from('futebol.PasswordResets')
    .columns('ID')
    .where`account_ID = ${account.ID} and usedAt is null and expiresAt > ${minutesFromNow(RESET_VALIDITY_MINUTES - RESET_COOLDOWN_MINUTES)}`;
  if (recent) return;

  // Só o link mais novo vale.
  await DELETE.from('futebol.PasswordResets').where({ account_ID: account.ID, usedAt: null });
  const { token, tokenHash } = newToken();
  await INSERT.into('futebol.PasswordResets').entries({
    account_ID: account.ID,
    tokenHash,
    expiresAt: minutesFromNow(RESET_VALIDITY_MINUTES),
  });
  return {
    to: account.email,
    name: account.nickname || account.fullName,
    token,
    minutes: RESET_VALIDITY_MINUTES,
    // E-mail da conta, não de um grupo: vai com o nome do app.
    groupName: APP_BRAND.groupName,
  };
}

function sendLater({ to, name, token, minutes, groupName }) {
  Promise.resolve()
    .then(async () => send({ to, ...(await passwordReset({ name, link: resetLink(token), minutes, groupName })) }))
    .catch((err) => LOG.error('Falha ao enviar o e-mail de redefinição de senha:', err.message));
}
