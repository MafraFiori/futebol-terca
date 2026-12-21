// Custom auth do CAP (issue #5; seções 3.2 e 10.2 da especificação).
//
// Lê o JWT do cookie de sessão e preenche req.user / cds.context.user com os
// papéis Player (+ Admin). Sem cookie, ou com token inválido, expirado ou de um
// jogador que não está ATIVO, o usuário segue anônimo. Quem barra o acesso são
// os @requires dos serviços: 401 para anônimo, 403 para quem não tem o papel.
//
// Configurado em package.json: cds.requires.auth = { kind: "custom", impl: "srv/lib/auth.js" }
import cds from '@sap/cds';
import jwt from 'jsonwebtoken';
import cookieParser from 'cookie-parser';
import * as settings from './settings.js';
import { allGroups, forGroup } from './group-scope.js';

const { SELECT } = cds.ql;

export const COOKIE_NAME = 'ft_session';

// Duração da sessão vem da Central de Configurações (Settings.sessionDays).
// O intervalo da renovação é técnico (não é regra do grupo): no máximo um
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

/** Cria (ou renova) a sessão: assina o JWT e grava o cookie. */
export async function issueSession(res, playerId) {
  const days = await settings.get('sessionDays');
  // issuedAtMs: o iat do JWT é em segundos; para saber se a sessão é anterior a
  // uma redefinição de senha feita no mesmo segundo, precisa de milissegundos.
  const token = jwt.sign({ issuedAtMs: Date.now() }, secret(), { subject: String(playerId), expiresIn: `${days}d` });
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
  // O jogador é procurado em todos os grupos: é ele que diz qual é o grupo da sessão.
  const player = await allGroups(() =>
    cds.db.run(
      SELECT.one.from('futebol.Players').columns('ID', 'group_ID', 'isAdmin', 'status', 'sessionsValidAfter').where({ ID: payload.sub }),
    ),
  );
  if (!player || player.status !== 'ACTIVE' || issuedBefore(payload, player.sessionsValidAfter)) {
    clearSession(res);
    return next();
  }

  const roles = player.isAdmin ? ['Player', 'Admin'] : ['Player'];
  // attr.group: o grupo atual, que o filtro do banco usa (srv/lib/group-scope.js).
  req.user = new cds.User({ id: player.ID, roles, attr: { group: player.group_ID } });
  // Rotas do Express fora dos serviços CAP (foto, comprovante, /auth/me) não
  // têm cds.context: cria um, para o filtro de grupo valer nelas também.
  if (cds.context) cds.context.user = req.user;
  else cds.context = { user: req.user };

  // Refresh deslizante: quem usa o app não é deslogado depois de 7 dias.
  const ageHours = (Date.now() / 1000 - payload.iat) / 3600;
  if (ageHours > REFRESH_AFTER_HOURS) await forGroup(player.group_ID, () => issueSession(res, player.ID));

  next();
}
