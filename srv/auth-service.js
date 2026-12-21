// Handlers do AuthService (issues #5 e #6; seções 3.2 e 5.1 da especificação).
import cds from '@sap/cds';
import { issueSession, clearSession } from './lib/auth.js';
import { hashPassword, verifyPassword } from './lib/password.js';
import { newToken, hashToken, resetLink } from './lib/tokens.js';
import { send } from './lib/mailer.js';
import { passwordReset } from './lib/mail-templates.js';
import * as settings from './lib/settings.js';
import { allGroups, forGroup } from './lib/group-scope.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const LOG = cds.log('auth');

// Bloqueio de login, validade do link e tamanho da senha vêm da Central de
// Configurações (settings.get). Fica fixo só o intervalo mínimo entre dois
// e-mails de redefinição para o mesmo jogador: é proteção contra abuso, não
// regra do grupo.
export const RESET_COOLDOWN_MINUTES = 2;

// Mensagem única para e-mail inexistente, senha errada, convidado sem senha ou
// inativo: assim a resposta não revela quais e-mails estão cadastrados.
const INVALID = 'E-mail ou senha inválidos';
const LOCKED = 'Muitas tentativas. Tente de novo em alguns minutos';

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
      if (result.error) return req.reject(401, INVALID);

      const { player } = result;
      if (req.http?.res) await forGroup(player.group_ID, () => issueSession(req.http.res, player.ID));
      return { mustChangePassword: !!player.mustChangePassword, isAdmin: !!player.isAdmin };
    });

    this.on('logout', (req) => {
      if (req.http?.res) clearSession(req.http.res);
    });

    this.on('changePassword', async (req) => {
      const { currentPassword, newPassword } = req.data;
      await checkPasswordPolicy(req, newPassword);
      if (req.errors) return;

      const player = await SELECT.one.from('futebol.Players', req.user.id).columns('ID', 'passwordHash');
      // 400 e não 401: o app trata 401 como "sessão caiu" e volta para o login.
      if (!(await verifyPassword(String(currentPassword ?? ''), player?.passwordHash))) {
        return req.reject(400, 'Senha atual incorreta', 'currentPassword');
      }
      if (currentPassword === newPassword) {
        return req.reject(400, 'A nova senha precisa ser diferente da atual', 'newPassword');
      }
      await UPDATE('futebol.Players', player.ID).with({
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

    this.on('resetPassword', async (req) => {
      const { token, newPassword } = req.data;
      // O jogador do link (e o grupo dele) vem antes da regra da senha, que é do grupo.
      const reset = await allGroups(() =>
        SELECT.one
          .from('futebol.PasswordResets as r')
          .columns('r.ID', 'r.player_ID', 'r.player.group_ID as group_ID')
          .where`r.tokenHash = ${hashToken(token ?? '')} and r.usedAt is null and r.expiresAt > ${now()}
               and r.player.status = 'ACTIVE'`,
      );
      if (reset) return forGroup(reset.group_ID, () => finishReset(req, reset, newPassword));
      await checkPasswordPolicyDefault(req, newPassword);
      if (req.errors) return;
      return req.reject(400, 'Link inválido ou expirado. Peça um novo em "Esqueci a senha"');
    });

    async function finishReset(req, reset, newPassword) {
      await checkPasswordPolicy(req, newPassword);
      if (req.errors) return;
      // Marca como usado só se ainda não estava: dois cliques no mesmo link ao
      // mesmo tempo, só um passa.
      const used = reset && (await UPDATE('futebol.PasswordResets', reset.ID).with({ usedAt: now() }).where({ usedAt: null }));
      if (!used) return req.reject(400, 'Link inválido ou expirado. Peça um novo em "Esqueci a senha"');

      await UPDATE('futebol.Players', reset.player_ID).with({
        passwordHash: await hashPassword(newPassword),
        mustChangePassword: false,
        loginAttempts: 0,
        lockedUntil: null,
        // Quem pediu o link pode estar tirando alguém da conta: as outras sessões caem.
        sessionsValidAfter: now(),
      });
      return startSession(req, reset.player_ID);
    }

    this.on('acceptInvitation', async (req) => {
      const { token, password, lgpdAccepted } = req.data;
      const invitation = await allGroups(() =>
        SELECT.one
          .from('futebol.Invitations as i')
          .columns('i.ID', 'i.player_ID', 'i.group_ID')
          .where`i.tokenHash = ${hashToken(token ?? '')} and i.acceptedAt is null and i.expiresAt > ${now()}
               and i.player.status = 'INVITED'`,
      );
      if (!invitation) {
        await checkPasswordPolicyDefault(req, password);
        if (lgpdAccepted !== true) req.error(400, 'Para entrar, aceite os termos de uso', 'lgpdAccepted');
        if (req.errors) return;
        return req.reject(400, 'Convite inválido ou expirado. Peça um novo ao administrador');
      }
      return forGroup(invitation.group_ID, () => finishInvitation(req, invitation, password, lgpdAccepted));
    });

    async function finishInvitation(req, invitation, password, lgpdAccepted) {
      await checkPasswordPolicy(req, password);
      if (lgpdAccepted !== true) req.error(400, 'Para entrar, aceite os termos de uso', 'lgpdAccepted');
      if (req.errors) return;

      const accepted =
        invitation && (await UPDATE('futebol.Invitations', invitation.ID).with({ acceptedAt: now() }).where({ acceptedAt: null }));
      if (!accepted) return req.reject(400, 'Convite inválido ou expirado. Peça um novo ao administrador');

      await UPDATE('futebol.Players', invitation.player_ID).with({
        passwordHash: await hashPassword(password),
        status: 'ACTIVE',
        mustChangePassword: false,
        lgpdAcceptedAt: now(),
        acceptedTermsVersion: await settings.get('termsVersion'),
      });
      return startSession(req, invitation.player_ID);
    }

    return super.init();
  }
}

async function checkCredentials(tx, email, password) {
  const player = await allGroups(() =>
    tx.run(
      SELECT.one
        .from('futebol.Players')
        .columns('ID', 'group_ID', 'status', 'isAdmin', 'mustChangePassword', 'passwordHash', 'loginAttempts', 'lockedUntil')
        .where`tolower(email) = ${email}`,
    ),
  );

  if (!player?.passwordHash || player.status !== 'ACTIVE') {
    await verifyPassword(password, null); // gasta o mesmo tempo de uma senha de verdade
    return { error: 'INVALID' };
  }
  return forGroup(player.group_ID, () => checkPassword(tx, player, password));
}

async function checkPassword(tx, player, password) {
  // Bloqueado: recusa sem nem testar a senha, senão o bloqueio não segura força bruta.
  if (player.lockedUntil && new Date(player.lockedUntil) > new Date()) return { error: 'LOCKED' };

  if (!(await verifyPassword(password, player.passwordHash))) {
    const maxAttempts = await settings.get('maxLoginAttempts');
    const lockMinutes = await settings.get('loginLockMinutes');
    const attempts = (player.loginAttempts ?? 0) + 1;
    const lock = attempts >= maxAttempts;
    await tx.run(
      UPDATE('futebol.Players', player.ID).with({
        loginAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? new Date(Date.now() + lockMinutes * 60_000).toISOString() : null,
      }),
    );
    return { error: lock ? 'LOCKED' : 'INVALID' };
  }

  if (player.loginAttempts || player.lockedUntil) {
    await tx.run(UPDATE('futebol.Players', player.ID).with({ loginAttempts: 0, lockedUntil: null }));
  }
  return { player };
}

const now = () => new Date().toISOString();
const minutesFromNow = (minutes) => new Date(Date.now() + minutes * 60_000).toISOString();

async function checkPasswordPolicy(req, password, minPasswordLength) {
  minPasswordLength ??= await settings.get('minPasswordLength');
  if (typeof password !== 'string' || password.length < minPasswordLength) {
    req.error(400, `A senha precisa ter pelo menos ${minPasswordLength} caracteres`, 'password');
  }
}

/** Sem grupo ainda (link inválido): confere com o padrão do modelo, para a resposta ser a mesma. */
function checkPasswordPolicyDefault(req, password) {
  return checkPasswordPolicy(req, password, settings.defaults().minPasswordLength);
}

async function startSession(req, playerId) {
  const player = await SELECT.one.from('futebol.Players', playerId).columns('isAdmin');
  if (req.http?.res) await issueSession(req.http.res, playerId);
  return { mustChangePassword: false, isAdmin: !!player.isAdmin };
}

/**
 * Se e-mail, CPF e nascimento conferirem com um jogador ativo, grava um token
 * novo (apagando os anteriores) e devolve os dados do e-mail a enviar. Senão,
 * ou se já saiu um link há menos de resetCooldownMinutes, devolve undefined.
 */
async function createPasswordReset({ email, cpf, birthDate }) {
  email = String(email ?? '').trim().toLowerCase();
  cpf = String(cpf ?? '').replace(/\D/g, ''); // aceita com ou sem pontuação
  if (!email || !cpf || !birthDate) return;

  const player = await allGroups(() =>
    SELECT.one
      .from('futebol.Players')
      .columns('ID', 'group_ID', 'fullName', 'nickname', 'email')
      .where`tolower(email) = ${email} and cpf = ${cpf} and birthDate = ${birthDate} and status = 'ACTIVE'`,
  );
  if (!player) return;
  return forGroup(player.group_ID, () => newPasswordReset(player));
}

async function newPasswordReset(player) {
  // Limite por jogador: o rate limit por IP só conta falhas, e esta action
  // sempre responde 200. Sem isso daria para encher a caixa de alguém.
  const resetMinutes = await settings.get('resetValidityMinutes');
  const recent = await SELECT.one
    .from('futebol.PasswordResets')
    .columns('ID')
    .where`player_ID = ${player.ID} and usedAt is null and expiresAt > ${minutesFromNow(resetMinutes - RESET_COOLDOWN_MINUTES)}`;
  if (recent) return;

  // Só o link mais novo vale.
  await DELETE.from('futebol.PasswordResets').where({ player_ID: player.ID, usedAt: null });
  const { token, tokenHash } = newToken();
  await INSERT.into('futebol.PasswordResets').entries({
    player_ID: player.ID,
    tokenHash,
    expiresAt: minutesFromNow(resetMinutes),
  });
  return {
    to: player.email,
    name: player.nickname || player.fullName,
    token,
    minutes: resetMinutes,
    groupName: await settings.get('groupName'),
  };
}

function sendLater({ to, name, token, minutes, groupName }) {
  Promise.resolve()
    .then(async () => send({ to, ...(await passwordReset({ name, link: resetLink(token), minutes, groupName })) }))
    .catch((err) => LOG.error('Falha ao enviar o e-mail de redefinição de senha:', err.message));
}
