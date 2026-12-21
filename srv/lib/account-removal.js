// Sair do grupo e excluir a conta (multi-grupo, #54; seção 11.5). As duas lojas
// exigem que a pessoa consiga excluir a conta pelo próprio app.
//
// Nada some do caixa: cobranças, pagamentos e despesas continuam com os valores,
// e o membro fica no histórico como inativo (ou como "Jogador removido").
import cds from '@sap/cds';
import { allGroups, forGroup } from './group-scope.js';
import { audit } from './audit.js';

const { SELECT, UPDATE, DELETE } = cds.ql;
const PLAYERS = 'futebol.Players';

/**
 * Confere se o membro pode sair do grupo: o único admin de um grupo que ainda
 * tem outros membros ativos precisa passar o admin antes. Roda no grupo do membro.
 * @returns {{ others: number }} membros ativos que ficam
 */
async function checkLeave(req, member, groupName) {
  const others = await SELECT.one.from(PLAYERS).columns('count(1) as n').where({ status: 'ACTIVE', ID: { '!=': member.ID } });
  const n = Number(others?.n ?? 0);
  if (member.isAdmin && n > 0) {
    const admins = await SELECT.one.from(PLAYERS).columns('count(1) as n').where({ status: 'ACTIVE', isAdmin: true, ID: { '!=': member.ID } });
    if (!Number(admins?.n ?? 0)) {
      req.reject(409, `Você é o único administrador de ${groupName}. Torne outro jogador administrador antes de sair`);
    }
  }
  return { others: n };
}

/** Grupo sem ninguém ativo deixa de existir para o app (jobs, Meus grupos). */
async function closeIfEmpty(groupId, others) {
  if (!others) await UPDATE('futebol.Groups', groupId).with({ status: 'DELETED' });
}

/**
 * Sai do grupo da sessão: o membro fica inativo (o histórico e o caixa ficam).
 * Para voltar, o admin reativa ou convida de novo.
 */
export async function leaveGroup(req) {
  const { group } = req.user.attr;
  const member = group && (await SELECT.one.from(PLAYERS, req.user.id).columns('ID', 'isAdmin', 'status', 'group.name as groupName'));
  if (!member || member.status !== 'ACTIVE') return req.reject(400, 'Você não está em nenhum grupo');
  const { others } = await checkLeave(req, member, member.groupName);
  await UPDATE(PLAYERS, member.ID).with({ status: 'INACTIVE', isAdmin: false });
  await audit('LEAVE_GROUP', 'Players', member.ID, {});
  await closeIfEmpty(group, others);
  await UPDATE('futebol.Accounts', req.user.attr.account).with({ lastGroup_ID: null });
}

const anonymousCpf = () => `X${cds.utils.uuid().replace(/-/g, '').slice(0, 10)}`;

/**
 * Exclui a conta: anonimiza a conta e o membro em cada grupo ("Jogador
 * removido"), apaga foto, comprovantes, notificações e links pendentes. Os
 * valores do caixa e o histórico (presenças, gols, votos) ficam, sem o nome.
 */
export async function deleteAccount(req, accountId) {
  const members = await allGroups(() =>
    SELECT.from(PLAYERS).columns('ID', 'group_ID', 'isAdmin', 'status', 'group.name as groupName', 'group.status as groupStatus').where({ account_ID: accountId }),
  );
  // Primeiro confere todos os grupos: ou sai de todos, ou de nenhum.
  const others = new Map();
  for (const m of members) {
    if (m.status !== 'ACTIVE' || m.groupStatus !== 'ACTIVE') continue;
    others.set(m.ID, (await forGroup(m.group_ID, () => checkLeave(req, m, m.groupName))).others);
  }

  const now = new Date().toISOString();
  for (const m of members) {
    await forGroup(m.group_ID, async () => {
      await UPDATE(PLAYERS, m.ID).with({
        fullName: 'Jogador removido',
        nickname: null,
        email: `removido-${m.ID}@conta.invalid`,
        cpf: anonymousCpf(),
        birthDate: '1900-01-01',
        phone: null,
        photoUrl: null,
        status: 'INACTIVE',
        isAdmin: false,
      });
      await UPDATE('futebol.Charges').with({ receipt: null, receiptMimeType: null }).where({ player_ID: m.ID });
      await DELETE.from('futebol.Notifications').where({ player_ID: m.ID });
      await DELETE.from('futebol.Invitations').where({ player_ID: m.ID });
      await audit('DELETE_ACCOUNT', 'Players', m.ID, {});
      if (others.has(m.ID)) await closeIfEmpty(m.group_ID, others.get(m.ID));
    });
  }

  // E-mails ainda na fila para o endereço da conta não saem mais.
  const account = await SELECT.one.from('futebol.Accounts', accountId).columns('email');
  if (account) await DELETE.from('futebol.EmailOutbox').where`tolower(recipient) = ${account.email.toLowerCase()} and sentAt is null`;
  await DELETE.from('futebol.PasswordResets').where({ account_ID: accountId });
  await DELETE.from('futebol.EmailVerifications').where({ account_ID: accountId });
  await UPDATE('futebol.Accounts', accountId).with({
    fullName: 'Conta excluída',
    nickname: null,
    email: `excluida-${accountId}@conta.invalid`,
    cpf: anonymousCpf(),
    birthDate: '1900-01-01',
    phone: null,
    photo: null,
    photoMimeType: null,
    passwordHash: null,
    mustChangePassword: false,
    lockedUntil: null,
    lastGroup_ID: null,
    emailVerifiedAt: null,
    // Derruba as sessões abertas em outros aparelhos.
    sessionsValidAfter: now,
    deletedAt: now,
  });
}
