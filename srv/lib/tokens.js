// Tokens de uso único dos links de e-mail (issue #6): redefinição de senha e convite.
//
// O link leva o token; o banco guarda só o hash SHA-256 dele. Assim, quem ler o
// banco (um backup vazado, por exemplo) não consegue usar os links. SHA-256 e não
// bcrypt: o token tem 256 bits aleatórios, então não há o que adivinhar, e um
// hash rápido permite procurar o registro direto pelo hash.
import { randomBytes, createHash } from 'node:crypto';

/** SHA-256 em hexadecimal (64 caracteres; cabe no tokenHash String(100)). */
export function hashToken(token) {
  return createHash('sha256').update(String(token)).digest('hex');
}

/** Gera um token novo: `token` vai no link, `tokenHash` vai para o banco. */
export function newToken() {
  const token = randomBytes(32).toString('base64url');
  return { token, tokenHash: hashToken(token) };
}

/** Endereço público do app, para montar os links. Em produção é obrigatório. */
export function appBaseUrl() {
  const url = process.env.APP_BASE_URL;
  if (url) return url.replace(/\/+$/, '');
  if (process.env.NODE_ENV === 'production') throw new Error('APP_BASE_URL não definido (veja o .env.example)');
  return 'http://localhost:4004';
}

export const resetLink = (token) => `${appBaseUrl()}/player/#/redefinir/${token}`;
export const invitationLink = (token) => `${appBaseUrl()}/player/#/convite/${token}`;
export const verificationLink = (token) => `${appBaseUrl()}/player/#/confirmar-email/${token}`;
