// Handlers do AuthService (issue #5; seções 3.2 e 5.1 da especificação).
import cds from '@sap/cds';
import { issueSession, clearSession } from './lib/auth.js';
import { verifyPassword } from './lib/password.js';

const { SELECT, UPDATE } = cds.ql;

// Valores padrão do bloqueio. A issue #11 troca por settings.get()
// (Settings.maxLoginAttempts / Settings.loginLockMinutes).
export function loginConfig() {
  return { maxAttempts: 5, lockMinutes: 15 };
}

// Mensagem única para e-mail inexistente, senha errada, convidado sem senha ou
// inativo: assim a resposta não revela quais e-mails estão cadastrados.
const INVALID = 'E-mail ou senha inválidos';
const LOCKED = 'Muitas tentativas. Tente de novo em alguns minutos';

export default class AuthService extends cds.ApplicationService {
  init() {
    this.on('login', async (req) => {
      const email = String(req.data.email ?? '').trim().toLowerCase();
      const password = String(req.data.password ?? '');

      // Transação própria: se o login falhar, o req.reject abaixo faz rollback
      // da transação da request. O contador de tentativas e o bloqueio precisam
      // ser gravados mesmo assim, então rodam aqui e já fazem commit ao sair.
      const result = await cds.db.tx((tx) => checkCredentials(tx, email, password));

      if (result.error === 'LOCKED') return req.reject(429, LOCKED);
      if (result.error) return req.reject(401, INVALID);

      const { player } = result;
      if (req.http?.res) issueSession(req.http.res, player.ID);
      return { mustChangePassword: !!player.mustChangePassword, isAdmin: !!player.isAdmin };
    });

    this.on('logout', (req) => {
      if (req.http?.res) clearSession(req.http.res);
    });

    return super.init();
  }
}

async function checkCredentials(tx, email, password) {
  const player = await tx.run(
    SELECT.one
      .from('futebol.Players')
      .columns('ID', 'status', 'isAdmin', 'mustChangePassword', 'passwordHash', 'loginAttempts', 'lockedUntil')
      .where`tolower(email) = ${email}`,
  );

  if (!player?.passwordHash || player.status !== 'ACTIVE') {
    await verifyPassword(password, null); // gasta o mesmo tempo de uma senha de verdade
    return { error: 'INVALID' };
  }

  // Bloqueado: recusa sem nem testar a senha, senão o bloqueio não segura força bruta.
  if (player.lockedUntil && new Date(player.lockedUntil) > new Date()) return { error: 'LOCKED' };

  if (!(await verifyPassword(password, player.passwordHash))) {
    const { maxAttempts, lockMinutes } = loginConfig();
    const attempts = (player.loginAttempts ?? 0) + 1;
    const lock = attempts >= maxAttempts;
    await tx.run(
      UPDATE('futebol.Players', player.ID).with({
        loginAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? new Date(Date.now() + lockMinutes * 60_000).toISOString() : null,
      }),
    );
    return { error: lock ? 'LOCKED' : 'INVALID' };
  }

  if (player.loginAttempts || player.lockedUntil) {
    await tx.run(UPDATE('futebol.Players', player.ID).with({ loginAttempts: 0, lockedUntil: null }));
  }
  return { player };
}
