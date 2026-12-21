// Conta e membros (multi-grupo, #49; seção 11.2, decisão M4).
//
// A conta (Accounts) é a fonte dos dados pessoais. Cada membro (Players, um
// por grupo) guarda uma cópia de leitura deles, para o resto do código (listas,
// cobranças, rankings) continuar lendo de Players sem saber de contas.
// Toda mudança nesses dados passa por aqui, que grava na conta e em todos os
// membros dela, em todos os grupos.
import cds from '@sap/cds';
import { allGroups } from './group-scope.js';

const { SELECT, UPDATE } = cds.ql;

/** Campos pessoais copiados da conta para cada membro. */
export const PERSONAL = ['fullName', 'nickname', 'email', 'cpf', 'birthDate', 'phone'];

/** Grava dados pessoais na conta e na cópia de todos os membros dela. */
export async function updatePersonal(accountId, data) {
  const personal = Object.fromEntries(Object.entries(data).filter(([k]) => PERSONAL.includes(k)));
  if (!Object.keys(personal).length) return;
  await UPDATE('futebol.Accounts', accountId).with(personal);
  await allGroups(() => UPDATE('futebol.Players').with(personal).where({ account_ID: accountId }));
}

/** Conta do membro (ou null, se ele ainda não aceitou o convite). */
export async function accountOf(playerId) {
  const player = await SELECT.one.from('futebol.Players', playerId).columns('account_ID');
  return player?.account_ID ?? null;
}

/**
 * Membros ativos da conta, em grupos ativos, com o nome do grupo e se é admin
 * (lista "Meus grupos" e escolha do grupo no login).
 */
export function memberships(accountId) {
  return allGroups(() =>
    SELECT.from('futebol.Players')
      .columns('ID', 'group_ID', 'group.name as groupName', 'isAdmin', 'createdAt')
      .where({ account_ID: accountId, status: 'ACTIVE', 'group.status': 'ACTIVE' })
      .orderBy('group.name'),
  );
}

/** Membro ativo da conta naquele grupo, ou undefined. */
export async function membershipIn(accountId, groupId) {
  if (!groupId) return undefined;
  return (await memberships(accountId)).find((m) => m.group_ID === groupId);
}

/** Grupo que abre ao entrar: o último usado, se ainda vale; senão o primeiro em que entrou. */
export async function defaultGroup(accountId, lastGroup) {
  const list = await memberships(accountId);
  return list.find((m) => m.group_ID === lastGroup) ?? [...list].sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)))[0];
}

/** Campos só da conta (login, LGPD, foto): não existem em Players. */
export const ACCOUNT_ONLY = ['passwordHash', 'mustChangePassword', 'loginAttempts', 'lockedUntil', 'sessionsValidAfter', 'lgpdAcceptedAt', 'emailVerifiedAt', 'photo', 'photoMimeType'];

/**
 * Grava um membro já ativo no grupo atual, com a conta: usa a conta que já tem
 * o e-mail ou cria uma (com o ID do membro, se nada for dito). Para o admin de
 * desenvolvimento e os testes; no app, a conta nasce no aceite do convite ou no
 * cadastro (#50).
 * @param row campos de Players e de Accounts misturados, como era o Players antes do #49
 * @returns { playerId, accountId }
 */
export async function insertMember(row) {
  const ID = row.ID ?? cds.utils.uuid();
  const accountData = Object.fromEntries(Object.entries(row).filter(([k]) => PERSONAL.includes(k) || ACCOUNT_ONLY.includes(k)));
  const memberData = Object.fromEntries(Object.entries(row).filter(([k]) => !ACCOUNT_ONLY.includes(k) && k !== 'accountId'));
  let accountId = null;
  if (row.status !== 'INVITED') {
    const existing = await SELECT.one.from('futebol.Accounts').columns('ID').where({ email: row.email });
    accountId = existing?.ID ?? row.accountId ?? ID;
    // Conta de dev e de teste já nasce com o e-mail confirmado (#50).
    if (!existing) await cds.ql.INSERT.into('futebol.Accounts').entries({ ID: accountId, emailVerifiedAt: new Date().toISOString(), ...accountData });
  }
  await cds.ql.INSERT.into('futebol.Players').entries({ ...memberData, ID, account_ID: accountId });
  return { playerId: ID, accountId };
}
