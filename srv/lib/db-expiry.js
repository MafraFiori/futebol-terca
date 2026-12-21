// Validade do banco gratuito do Render (seção 9.5): expira 30 dias depois de
// criado. Usado pelo aviso por e-mail (#36) e pelo banner do painel (#37).
import cds from '@sap/cds';
import { addDays } from './time.js';
import { allGroups } from './group-scope.js';

/**
 * Data de criação do banco (SystemInfo, do app e não de um grupo) e quem
 * administra o app (#53; seção 11.5): o banco é um só, então o aviso de
 * expiração vai para uma pessoa, e não para os admins de todo grupo.
 * - APP_OWNER_EMAIL definido: o membro admin com esse e-mail (no primeiro grupo
 *   em que ele é admin) recebe o aviso e vê o banner do painel;
 * - sem ele (ou se o e-mail não é admin de nenhum grupo): os admins do primeiro
 *   grupo criado, como antes.
 * @returns {{ dbCreatedAt, owner: boolean, ownerMember: string|null }}
 *   owner: o grupo atual é o que recebe; ownerMember: só esse membro recebe
 */
export async function dbInfo(groupId) {
  return allGroups(async () => {
    const { SELECT } = cds.ql;
    const info = await cds.db.run(SELECT.one.from('futebol.SystemInfo', 1).columns('dbCreatedAt'));
    const email = String(process.env.APP_OWNER_EMAIL ?? '').trim().toLowerCase();
    const member =
      email &&
      (await cds.db.run(
        SELECT.one
          .from('futebol.Players')
          .columns('ID', 'group_ID')
          .where`tolower(email) = ${email} and isAdmin = true and status = 'ACTIVE' and group.status = 'ACTIVE'`
          .orderBy('createdAt', 'ID'),
      ));
    const first = member ? { ID: member.group_ID } : await cds.db.run(SELECT.one.from('futebol.Groups').columns('ID').where({ status: 'ACTIVE' }).orderBy('createdAt', 'ID'));
    return { dbCreatedAt: info?.dbCreatedAt ?? null, owner: !!groupId && first?.ID === groupId, ownerMember: member?.ID ?? null };
  });
}

const WARN_FROM = 20; // dias de vida em que o aviso começa

/** Dias de vida do banco; DB_LIFETIME_DAYS=0 desliga (ex.: plano pago). */
export function lifetimeDays(value = process.env.DB_LIFETIME_DAYS) {
  const days = Number(value ?? 30);
  return Number.isFinite(days) && days >= 0 ? days : 30;
}

/**
 * @param createdAt SystemInfo.dbCreatedAt (AAAA-MM-DD)
 * @param today data local de hoje
 * @returns {{ age, daysLeft, expiresOn } | null} null = ainda longe, ou sem validade
 */
export function dbExpiry(createdAt, today, lifetime = lifetimeDays()) {
  if (!createdAt || !lifetime) return null;
  const age = Math.round((Date.parse(today) - Date.parse(createdAt)) / 86400_000);
  if (age < WARN_FROM) return null;
  return { age, daysLeft: lifetime - age, expiresOn: addDays(createdAt, lifetime) };
}
