// Handlers do AccountService (multi-grupo, #49; seção 11.4).
import cds from '@sap/cds';
import { issueSession } from './lib/auth.js';
import { memberships, membershipIn } from './lib/accounts.js';

const { UPDATE } = cds.ql;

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

    return super.init();
  }
}
