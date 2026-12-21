// Validade do banco gratuito do Render (seção 9.5): expira 30 dias depois de
// criado. Usado pelo aviso por e-mail (#36) e pelo banner do painel (#37).
import cds from '@sap/cds';
import { addDays } from './time.js';
import { allGroups } from './group-scope.js';

/**
 * Data de criação do banco (SystemInfo, do app e não de um grupo) e se o grupo
 * atual é o "dono" do app: o primeiro criado. Até o #53, só os admins dele veem
 * o aviso e o banner, e não os de todo grupo.
 */
export async function dbInfo(groupId) {
  return allGroups(async () => {
    const info = await cds.db.run(cds.ql.SELECT.one.from('futebol.SystemInfo', 1).columns('dbCreatedAt'));
    const first = await cds.db.run(cds.ql.SELECT.one.from('futebol.Groups').columns('ID').where({ status: 'ACTIVE' }).orderBy('createdAt', 'ID'));
    return { dbCreatedAt: info?.dbCreatedAt ?? null, owner: !!groupId && first?.ID === groupId };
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
