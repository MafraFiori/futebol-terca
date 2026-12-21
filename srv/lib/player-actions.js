// Ações do admin sobre um jogador (issue #13; seção 5.3): convidar, reenviar
// convite, senha temporária, tornar/remover admin, inativar e reativar.
// Todas gravam no AuditLog. Registradas no AdminService por register(srv).
import { randomInt } from 'node:crypto';
import cds from '@sap/cds';
import { hashPassword } from './password.js';
import { newToken, invitationLink } from './tokens.js';
import { send } from './mailer.js';
import { invitation } from './mail-templates.js';
import * as settings from './settings.js';
import { audit as auditLog } from './audit.js';
import { excuseAbsence } from './standing.js';
import { MIN_PASSWORD_LENGTH } from './account-policy.js';
import { inOtherGroup } from './accounts.js';
import { currentGroup } from './group-scope.js';
import { newPasswordReset, sendPasswordReset } from './password-reset.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const PLAYERS = 'futebol.Players';

// Sem caracteres que se confundem ao ditar ou ler (0/O, 1/l/I).
const PASSWORD_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';

export function register(srv) {
  const { Players } = srv.entities;

  srv.on('invite', Players, (req) => sendInvitation(req, 'INVITE_PLAYER'));

  srv.on('resendInvitation', Players, async (req) => {
    const player = await load(req);
    const previous = await SELECT.one.from('futebol.Invitations').columns('ID').where({ player_ID: player.ID });
    if (!previous) return req.reject(400, 'Este jogador ainda não foi convidado. Use "Convidar"');
    return sendInvitation(req, 'RESEND_INVITATION');
  });

  srv.on('resetPassword', Players, async (req) => {
    const player = await load(req);
    if (player.status !== 'ACTIVE') {
      return req.reject(400, 'Só jogador ativo tem senha. Para convidado, reenvie o convite');
    }
    if (!player.account_ID) return req.reject(400, 'Só jogador ativo tem senha. Para convidado, reenvie o convite');

    // Conta também usada em outro grupo (decisão M6, #51): o admin daqui não
    // pode trocar a senha dela. Sai o link de "criar senha nova" para o e-mail
    // da conta, e a senha atual continua valendo até a pessoa usar o link.
    if (await inOtherGroup(player.account_ID, currentGroup())) {
      const account = await SELECT.one.from('futebol.Accounts', player.account_ID).columns('ID', 'email', 'fullName', 'nickname');
      try {
        await sendPasswordReset(await newPasswordReset(account));
      } catch (err) {
        cds.log('admin').error('Falha ao enviar o e-mail de redefinição:', err.message);
        return req.reject(502, 'Não foi possível enviar o e-mail. Tente de novo em instantes');
      }
      await audit('SEND_PASSWORD_RESET', player.ID, {});
      return { password: null, resetSentTo: account.email };
    }

    const password = temporaryPassword(MIN_PASSWORD_LENGTH);
    await UPDATE('futebol.Accounts', player.account_ID).with({
      passwordHash: await hashPassword(password),
      mustChangePassword: true,
      loginAttempts: 0,
      lockedUntil: null,
      // Derruba as sessões abertas: se a senha vazou, quem a usava sai.
      sessionsValidAfter: new Date().toISOString(),
    });
    // Links de "esqueci a senha" pendentes deixam de valer.
    await DELETE.from('futebol.PasswordResets').where({ account_ID: player.account_ID, usedAt: null });
    // Nunca vai a senha para o histórico nem para o log.
    await audit('RESET_PASSWORD', player.ID, {});
    return { password, resetSentTo: null };
  });

  srv.on('makeAdmin', Players, async (req) => {
    const player = await load(req);
    if (player.isAdmin) return req.reject(400, 'Este jogador já é administrador');
    if (player.status !== 'ACTIVE') return req.reject(400, 'Só jogador ativo pode virar administrador');
    await UPDATE(PLAYERS, player.ID).with({ isAdmin: true });
    await audit('MAKE_ADMIN', player.ID, { isAdmin: { old: false, new: true } });
  });

  srv.on('removeAdmin', Players, async (req) => {
    const player = await load(req);
    if (!player.isAdmin) return req.reject(400, 'Este jogador não é administrador');
    await ensureAnotherAdmin(req, player.ID);
    await UPDATE(PLAYERS, player.ID).with({ isAdmin: false });
    await audit('REMOVE_ADMIN', player.ID, { isAdmin: { old: true, new: false } });
  });

  srv.on('deactivate', Players, async (req) => {
    const player = await load(req);
    if (player.status === 'INACTIVE') return req.reject(400, 'Este jogador já está inativo');
    if (player.ID === req.user.id) return req.reject(400, 'Você não pode inativar a si mesmo');
    if (player.isAdmin && player.status === 'ACTIVE') await ensureAnotherAdmin(req, player.ID);
    await UPDATE(PLAYERS, player.ID).with({ status: 'INACTIVE' });
    // Convite pendente não vale mais (o aceite também exige status INVITED).
    await DELETE.from('futebol.Invitations').where({ player_ID: player.ID, acceptedAt: null });
    await audit('DEACTIVATE_PLAYER', player.ID, { status: { old: player.status, new: 'INACTIVE' } });
  });

  srv.on('excuseAbsence', Players, (req) => excuseAbsence(req, req.params.at(-1)?.ID ?? req.params.at(-1))); // #35

  srv.on('reactivate', Players, async (req) => {
    const player = await load(req);
    if (player.status !== 'INACTIVE') return req.reject(400, 'Este jogador não está inativo');
    if (player.account_ID) {
      const account = await SELECT.one.from('futebol.Accounts', player.account_ID).columns('deletedAt');
      if (account?.deletedAt) return req.reject(400, 'A pessoa excluiu a conta. Para ela voltar, cadastre e convide de novo');
    }
    // Quem já tinha criado a senha volta a entrar; quem nunca aceitou volta a convidado.
    const status = player.account_ID ? 'ACTIVE' : 'INVITED';
    await UPDATE(PLAYERS, player.ID).with({ status });
    await audit('REACTIVATE_PLAYER', player.ID, { status: { old: 'INACTIVE', new: status } });
  });
}

/** Jogador da action (bound): o ID vem em req.params. */
async function load(req) {
  const key = req.params.at(-1);
  const id = key?.ID ?? key;
  const player = await SELECT.one
    .from(PLAYERS, id)
    .columns('ID', 'fullName', 'nickname', 'email', 'status', 'isAdmin', 'account_ID');
  if (!player) req.reject(404, 'Jogador não encontrado');
  return player;
}

/**
 * Cria um convite novo (os anteriores não aceitos deixam de valer) e envia o
 * e-mail na hora: se o envio falhar, a action falha e nada é gravado, para o
 * admin saber que o convite não chegou.
 */
async function sendInvitation(req, action) {
  const player = await load(req);
  if (player.status !== 'INVITED') {
    return req.reject(400, 'Só jogador com status Convidado recebe convite');
  }

  const days = await settings.get('inviteValidityDays');
  const expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
  await DELETE.from('futebol.Invitations').where({ player_ID: player.ID, acceptedAt: null });
  const { token, tokenHash } = newToken();
  await INSERT.into('futebol.Invitations').entries({ player_ID: player.ID, tokenHash, expiresAt });

  const link = invitationLink(token);
  const mail = await invitation({
    name: player.nickname || player.fullName,
    link,
    days,
    groupName: await settings.get('groupName'),
  });
  let result;
  try {
    result = await send({ to: player.email, ...mail });
  } catch (err) {
    cds.log('admin').error('Falha ao enviar o convite:', err.message);
    return req.reject(502, 'Não foi possível enviar o e-mail do convite. Tente de novo em instantes');
  }

  await audit(action, player.ID, { email: player.email, expiresAt });
  // O link volta para o admin poder repassar por WhatsApp, se o e-mail não
  // chegar (ou enquanto o envio de e-mail não estiver configurado).
  return { email: player.email, expiresAt, emailSent: result?.provider !== 'console', link };
}

/**
 * Recusa se o jogador for o último administrador ativo. Trava as linhas dos
 * admins (forUpdate): duas remoções ao mesmo tempo esperam uma pela outra, e a
 * segunda já vê que só sobrou um.
 */
async function ensureAnotherAdmin(req, playerId) {
  const admins = await SELECT.from(PLAYERS).columns('ID').where({ isAdmin: true, status: 'ACTIVE' }).forUpdate();
  if (!admins.some((a) => a.ID !== playerId)) {
    req.reject(409, 'Não é possível: este é o último administrador ativo. Torne outro jogador admin antes');
  }
}

/** Senha temporária aleatória (crypto), do tamanho mínimo configurado e nunca menor que 12. */
export function temporaryPassword(minLength = 8) {
  const length = Math.max(12, minLength);
  let password = '';
  for (let i = 0; i < length; i++) password += PASSWORD_ALPHABET[randomInt(PASSWORD_ALPHABET.length)];
  return password;
}

function audit(action, playerId, details) {
  return auditLog(action, 'Players', playerId, details);
}
