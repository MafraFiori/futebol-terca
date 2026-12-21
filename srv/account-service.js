// Handlers do AccountService (multi-grupo, #49; seção 11.4).
import cds from '@sap/cds';
import { issueSession, clearSession } from './lib/auth.js';
import { verifyPassword } from './lib/password.js';
import { leaveGroup, deleteAccount } from './lib/account-removal.js';
import { updateAccountData, requestEmailChange, sendEmailChangeLater } from './lib/account-data.js';
import { defaultGroup, joinByInvitation, memberships, membershipIn, pendingInvitations, PERSONAL } from './lib/accounts.js';
import { createGroup } from './lib/seed.js';
import { forGroup } from './lib/group-scope.js';
import * as settings from './lib/settings.js';
import { MAX_OWNED_GROUPS } from './lib/account-policy.js';
import { isValidTimeZone } from './lib/time.js';

const { SELECT, INSERT, UPDATE } = cds.ql;

export default class AccountService extends cds.ApplicationService {
  init() {
    this.on('myGroups', async (req) => {
      const current = req.user.attr.group;
      return (await memberships(req.user.attr.account)).map((m) => ({
        ID: m.group_ID,
        name: m.groupName,
        isAdmin: !!m.isAdmin,
        current: m.group_ID === current,
      }));
    });

    this.on('switchGroup', async (req) => {
      const account = req.user.attr.account;
      const member = await membershipIn(account, req.data.groupId);
      // 404 também para grupo que existe mas não é dele: não revela quais grupos existem.
      if (!member) return req.reject(404, 'Você não participa deste grupo');
      await UPDATE('futebol.Accounts', account).with({ lastGroup_ID: member.group_ID });
      if (req.http?.res) await issueSession(req.http.res, account, member.group_ID);
      return { isAdmin: !!member.isAdmin };
    });

    this.on('myInvitations', async (req) => {
      const account = await SELECT.one.from('futebol.Accounts', req.user.attr.account).columns('email');
      return (await pendingInvitations(account?.email)).map(({ ID, groupName, expiresAt }) => ({ ID, groupName, expiresAt }));
    });

    this.on('joinGroup', async (req) => {
      const accountId = req.user.attr.account;
      const account = await SELECT.one.from('futebol.Accounts', accountId);
      // Só convite para o e-mail desta conta; o de outra pessoa dá o mesmo 404.
      const invitation = (await pendingInvitations(account?.email)).find((i) => i.ID === req.data.invitationId);
      if (!invitation || !(await joinByInvitation(invitation, account))) {
        return req.reject(404, 'Convite não encontrado ou expirado. Peça um novo ao administrador');
      }
      if (req.http?.res) await issueSession(req.http.res, accountId, invitation.group_ID);
      const member = await membershipIn(accountId, invitation.group_ID);
      return { isAdmin: !!member?.isAdmin };
    });

    this.on('leaveGroup', async (req) => {
      await leaveGroup(req);
      // A sessão vai para outro grupo da conta, ou fica só como conta.
      const accountId = req.user.attr.account;
      const next = await defaultGroup(accountId, null);
      if (next) await UPDATE('futebol.Accounts', accountId).with({ lastGroup_ID: next.group_ID });
      if (req.http?.res) await issueSession(req.http.res, accountId, next?.group_ID);
      return { hasGroup: !!next };
    });

    this.on('deleteAccount', async (req) => {
      const accountId = req.user.attr.account;
      const account = await SELECT.one.from('futebol.Accounts', accountId).columns('passwordHash');
      // 400 e não 401: o app trata 401 como "sessão caiu".
      if (!(await verifyPassword(String(req.data.password ?? ''), account?.passwordHash))) {
        return req.reject(400, 'Senha incorreta', 'password');
      }
      await deleteAccount(req, accountId);
      if (req.http?.res) clearSession(req.http.res);
    });

    this.on('updateAccount', (req) => updateAccountData(req, req.user.attr.account));

    this.on('requestEmailChange', async (req) => {
      const mail = await requestEmailChange(req, req.user.attr.account);
      if (mail) req.on('succeeded', () => sendEmailChangeLater(mail));
    });

    this.on('createGroup', async (req) => {
      const data = checkNewGroup(req);
      if (req.errors) return;
      const accountId = req.user.attr.account;
      const owned = await SELECT.one.from('futebol.Groups').columns('count(1) as n').where({ owner_ID: accountId, status: 'ACTIVE' });
      if (Number(owned?.n ?? 0) >= MAX_OWNED_GROUPS) {
        return req.reject(409, `Você já criou ${MAX_OWNED_GROUPS} grupos, o máximo por conta`);
      }

      const { name, ...groupSettings } = data;
      const groupId = await createGroup({ name, owner_ID: accountId, settings: groupSettings });
      // Quem criou vira o primeiro admin, com os dados da conta.
      const account = await SELECT.one.from('futebol.Accounts', accountId).columns(...PERSONAL);
      await forGroup(groupId, async () =>
        INSERT.into('futebol.Players').entries({
          ...account,
          account_ID: accountId,
          status: 'ACTIVE',
          isAdmin: true,
          playerType: 'MONTHLY',
          acceptedTermsVersion: await settings.get('termsVersion'),
        }),
      );
      await UPDATE('futebol.Accounts', accountId).with({ lastGroup_ID: groupId });
      if (req.http?.res) await issueSession(req.http.res, accountId, groupId);
      return { groupId };
    });

    return super.init();
  }
}

/** Confere nome, dia, hora e fuso do grupo novo; devolve os dados limpos. */
function checkNewGroup(req) {
  const name = String(req.data.name ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 3 || name.length > 60) req.error(400, 'Dê um nome ao grupo (de 3 a 60 letras)', 'name');
  const data = { name };
  const { defaultWeekday, defaultTime, timeZone } = req.data;
  if (defaultWeekday != null) {
    if (!Number.isInteger(defaultWeekday) || defaultWeekday < 1 || defaultWeekday > 7) req.error(400, 'Escolha o dia do jogo', 'defaultWeekday');
    else data.defaultWeekday = defaultWeekday;
  }
  if (defaultTime != null) {
    if (!/^([01]\d|2[0-3]):[0-5]\d(:00)?$/.test(defaultTime)) req.error(400, 'Informe a hora do jogo', 'defaultTime');
    else data.defaultTime = defaultTime.length === 5 ? `${defaultTime}:00` : defaultTime;
  }
  if (timeZone != null) {
    if (!isValidTimeZone(timeZone)) req.error(400, 'Fuso horário inválido', 'timeZone');
    else data.timeZone = timeZone;
  }
  return data;
}
