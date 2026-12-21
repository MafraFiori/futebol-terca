// Link de "criar senha nova" da conta (issues #6 e #51). Usado pelo "Esqueci a
// senha" (AuthService) e pelo admin, quando a conta da pessoa também está em
// outro grupo e ele não pode dar senha temporária (decisão M6).
import cds from '@sap/cds';
import { newToken, resetLink } from './tokens.js';
import { send } from './mailer.js';
import { passwordReset } from './mail-templates.js';
import { APP_BRAND } from './branding.js';
import { RESET_VALIDITY_MINUTES } from './account-policy.js';

const { INSERT, DELETE } = cds.ql;

/**
 * Grava um token novo para a conta (só o mais novo vale) e devolve os dados do e-mail.
 * @param account { ID, email, fullName, nickname }
 */
export async function newPasswordReset(account) {
  await DELETE.from('futebol.PasswordResets').where({ account_ID: account.ID, usedAt: null });
  const { token, tokenHash } = newToken();
  await INSERT.into('futebol.PasswordResets').entries({
    account_ID: account.ID,
    tokenHash,
    expiresAt: new Date(Date.now() + RESET_VALIDITY_MINUTES * 60_000).toISOString(),
  });
  // E-mail da conta, não de um grupo: vai com o nome do app.
  return { to: account.email, name: account.nickname || account.fullName, token, minutes: RESET_VALIDITY_MINUTES, groupName: APP_BRAND.groupName };
}

/** Envia o e-mail com o link; devolve o resultado do provedor. */
export async function sendPasswordReset({ to, name, token, minutes, groupName }) {
  return send({ to, ...(await passwordReset({ name, link: resetLink(token), minutes, groupName })) });
}
