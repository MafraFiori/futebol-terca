// Custom auth do CAP (issue #5; seções 3.2 e 10.2 da especificação).
//
// Lê o JWT do cookie de sessão e preenche req.user / cds.context.user.
//
// Multi-grupo (#49; seção 11.4): o token traz a conta (sub) e o grupo atual
// (gid). Com um membro ativo da conta naquele grupo, o usuário é o membro:
// req.user.id = ID do jogador (como antes), papéis Player (+ Admin) do membro e
// attr = { account, group }, que o filtro de grupo usa. Sem membro ativo no
// grupo (conta nova, saiu do grupo), só o papel Account, que dá acesso ao
// AccountService (criar grupo, meus grupos, trocar de grupo).
//
// Sem cookie, ou com token inválido ou expirado, o usuário segue anônimo. Quem
// barra o acesso são os @requires dos serviços: 401 para anônimo, 403 para quem
// não tem o papel.
//
// Configurado em package.json: cds.requires.auth = { kind: "custom", impl: "srv/lib/auth.js" }
import cds from '@sap/cds';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import { SESSION_DAYS } from './account-policy.js';
import { membershipIn } from './accounts.js';

const { SELECT } = cds.ql;

export const COOKIE_NAME = 'ft_session';

// Duração da sessão: regra do app (account-policy.js). O intervalo da renovação é técnico (não é regra do grupo): no máximo um
// cookie novo por dia para quem está usando o app.
export const REFRESH_AFTER_HOURS = 24;

function secret() {
  const value = process.env.JWT_SECRET;
  if (!value) throw new Error('JWT_SECRET não definido (veja o .env.example)');
  return value;
}

function cookieOptions() {
  return { httpOnly: true, secure: true, sameSite: 'strict', path: '/' };
}

/**
 * Cria (ou renova) a sessão: assina o JWT e grava o cookie.
 * @param accountId a conta (Accounts.ID)
 * @param groupId o grupo atual; vazio = conta ainda sem grupo
 */
export async function issueSession(res, accountId, groupId = null) {
  const days = SESSION_DAYS;
  // issuedAtMs: o iat do JWT é em segundos; para saber se a sessão é anterior a
  // uma redefinição de senha feita no mesmo segundo, precisa de milissegundos.
  const token = jwt.sign({ issuedAtMs: Date.now(), gid: groupId ?? undefined }, secret(), { subject: String(accountId), expiresIn: `${days}d` });
  res.cookie(COOKIE_NAME, token, { ...cookieOptions(), maxAge: days * 24 * 60 * 60 * 1000 });
}

/** Encerra a sessão apagando o cookie (logout, token inválido, jogador inativo). */
export function clearSession(res) {
  res.clearCookie(COOKIE_NAME, cookieOptions());
}

const parseCookies = cookieParser();

/** Token emitido antes de a senha ser redefinida (#13)? A sessão criada depois vale. */
function issuedBefore(payload, validAfter) {
  if (!validAfter) return false;
  const issuedAt = payload.issuedAtMs ?? payload.iat * 1000;
  return issuedAt < new Date(validAfter).getTime();
}

// Precisa declarar os 3 parâmetros: com menos, o CAP trata a função como fábrica.
export default async function auth(req, res, next) {
  if (!req.cookies) await new Promise((done) => parseCookies(req, res, done));

  const token = req.cookies?.[COOKIE_NAME];
  if (!token) return next();

  let payload;
  try {
    payload = jwt.verify(token, secret(), { algorithms: ['HS256'] });
  } catch {
    clearSession(res); // expirado ou adulterado
    return next();
  }

  // Busca papel e status no banco a cada request (e não no token), para que
  // inativar um jogador ou tirar o admin valha na hora, sem esperar o token expirar.
  const account = await cds.db.run(SELECT.one.from('futebol.Accounts').columns('ID', 'sessionsValidAfter').where({ ID: payload.sub }));
  if (!account || issuedBefore(payload, account.sessionsValidAfter)) {
    clearSession(res);
    return next();
  }

  // Busca o membro (papel, status) no banco a cada request, e não no token, para
  // que inativar um jogador ou tirar o admin valha na hora.
  const member = await membershipIn(account.ID, payload.gid);
  if (member) {
    const roles = member.isAdmin ? ['Account', 'Player', 'Admin'] : ['Account', 'Player'];
    // attr.group: o grupo atual, que o filtro do banco usa (srv/lib/group-scope.js).
    req.user = new cds.User({ id: member.ID, roles, attr: { account: account.ID, group: member.group_ID } });
  } else {
    req.user = new cds.User({ id: account.ID, roles: ['Account'], attr: { account: account.ID } });
  }
  // Rotas do Express fora dos serviços CAP (foto, comprovante, /auth/me) não
  // têm cds.context: cria um, para o filtro de grupo valer nelas também.
  if (cds.context) cds.context.user = req.user;
  else cds.context = { user: req.user, http: { req, res } };

  // Refresh deslizante: quem usa o app não é deslogado depois de 7 dias.
  const ageHours = (Date.now() / 1000 - payload.iat) / 3600;
  if (ageHours > REFRESH_AFTER_HOURS) await issueSession(res, account.ID, member?.group_ID);

  next();
}
