// Validade do banco gratuito do Render (seção 9.5): expira 30 dias depois de
// criado. Usado pelo aviso por e-mail (#36) e pelo banner do painel (#37).
import { addDays } from './time.js';

const WARN_FROM = 20; // dias de vida em que o aviso começa

/** Dias de vida do banco; DB_LIFETIME_DAYS=0 desliga (ex.: plano pago). */
export function lifetimeDays(value = process.env.DB_LIFETIME_DAYS) {
  const days = Number(value ?? 30);
  return Number.isFinite(days) && days >= 0 ? days : 30;
}

/**
 * @param createdAt Settings.dbCreatedAt (AAAA-MM-DD)
 * @param today data local de hoje
 * @returns {{ age, daysLeft, expiresOn } | null} null = ainda longe, ou sem validade
 */
export function dbExpiry(createdAt, today, lifetime = lifetimeDays()) {
  if (!createdAt || !lifetime) return null;
  const age = Math.round((Date.parse(today) - Date.parse(createdAt)) / 86400_000);
  if (age < WARN_FROM) return null;
  return { age, daysLeft: lifetime - age, expiresOn: addDays(createdAt, lifetime) };
}
