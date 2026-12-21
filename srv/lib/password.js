// Hash de senha com bcrypt (seção 10.2 da especificação: bcryptjs, custo 12).
// Usado no login e, nas próximas issues, em redefinir senha e aceitar convite.
import bcrypt from 'bcryptjs';

export const BCRYPT_COST = 12;

export function hashPassword(password) {
  return bcrypt.hash(password, BCRYPT_COST);
}

// Hash descartável para comparar quando não há hash de verdade (e-mail
// inexistente, convidado sem senha). Sem isso, essas respostas sairiam bem mais
// rápidas (sem bcrypt) e o tempo de resposta revelaria quais e-mails existem.
let dummyHash;

/** Compara a senha com o hash; sem hash, gasta o mesmo tempo e devolve false. */
export async function verifyPassword(password, hash) {
  if (hash) return bcrypt.compare(password, hash);
  await bcrypt.compare(password, (dummyHash ??= await hashPassword('senha-descartavel')));
  return false;
}
