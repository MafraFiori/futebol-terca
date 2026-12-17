// Números do Início do jogador (issue #16; seção 6.3): CPF mascarado, "em
// avaliação", pendências, presença no ano e votação aberta. Pago no ano (#19).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { localDate, zonedToUtc } from './time.js';
import { myNumbers } from './rankings.js';
import { positionNote } from './profile.js';

const { SELECT } = cds.ql;

// Cobrança ainda não quitada: pendente, em análise ou rejeitada.
const OPEN_CHARGE = ['PENDING', 'REPORTED', 'REJECTED'];

/** "12345678901" → "***.456.789-**": mostra só o meio, como nos comprovantes. */
export function maskCpf(cpf) {
  const digits = String(cpf ?? '').replace(/\D/g, '');
  if (digits.length !== 11) return null;
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

/** Menos jogos avaliados que o mínimo: nem o rating nem as notas por jogo aparecem. */
const isInEvaluation = (totalGames, s) => (totalGames ?? 0) < (s.minGamesForRating ?? 3);

/** on READ de MyMatchRatings (#46): vazia para quem ainda está em avaliação. */
export async function readMatchRatings(req, next) {
  const s = await settings.getAll();
  const player = await SELECT.one.from('futebol.Players').columns('totalGames').where({ ID: req.user.id });
  if (!isInEvaluation(player?.totalGames, s)) return next();
  const { SELECT: q } = req.query;
  if (q.columns?.some((c) => c.as === '$count')) return [{ $count: 0 }];
  return q.one ? null : Object.assign([], { $count: 0 });
}

/** after READ de Me: busca no banco o que precisa, sem depender do $select. */
export async function addMeFigures(result, req) {
  const me = [result].flat().find((r) => r?.ID);
  if (!me) return;
  const s = await settings.getAll();

  const player = await SELECT.one.from('futebol.Players').columns('cpf', 'totalGames', 'position').where({ ID: me.ID });
  me.maskedCpf = maskCpf(player?.cpf);
  me.inEvaluation = isInEvaluation(player?.totalGames, s);
  // Antes do mínimo de jogos avaliados, o rating não sai nem pela API (#22).
  if (me.inEvaluation && 'rating' in me) me.rating = null;

  const open = await SELECT.one
    .from('futebol.Charges')
    .columns('sum(amount) as total', 'count(*) as n')
    .where({ player_ID: me.ID, status: { in: OPEN_CHARGE } });
  me.openAmount = Number(open?.total ?? 0);
  me.openCharges = Number(open?.n ?? 0);

  // Pago no ano (tile do Financeiro): aprovadas desde 1º de janeiro no fuso do grupo.
  const thisYear = localDate(new Date(), s.timeZone).slice(0, 4);
  const paid = await SELECT.one
    .from('futebol.Charges')
    .columns('sum(amount) as total')
    .where({
      player_ID: me.ID,
      status: 'APPROVED',
      approvedAt: { '>=': zonedToUtc(`${thisYear}-01-01`, '00:00', s.timeZone).toISOString() },
    });
  me.paidThisYear = Number(paid?.total ?? 0);

  // Presença no ano: dos jogos realizados neste ano para os quais foi chamado,
  // em quantos confirmou. "Ano" no fuso do grupo.
  const year = localDate(new Date(), s.timeZone).slice(0, 4);
  const games = await SELECT.from('futebol.Attendances')
    .columns('status')
    .where({
      player_ID: me.ID,
      'event.status': 'COMPLETED',
      'event.eventType.category': 'MATCH',
      'event.eventDate': { between: `${year}-01-01`, and: `${year}-12-31` },
    });
  me.gamesThisYear = games.filter((g) => g.status === 'CONFIRMED').length;
  me.attendanceRate = games.length ? Math.round((me.gamesThisYear / games.length) * 100) : null;

  // Votação aberta esperando o voto dele: cédula ainda não enviada de um jogo
  // com a votação na janela (#22).
  const pending = await SELECT.one
    .from('futebol.Ballots')
    .columns('ID')
    .where({
      voter_ID: me.ID,
      submittedAt: null,
      'event.votingClosedAt': null,
      'event.votingOpenUntil': { '>': new Date().toISOString() },
    });
  me.votingOpen = s.votingEnabled !== false && !!pending;
  Object.assign(me, await myNumbers(me.ID)); // #33
  // Só o perfil pede (#45); sem $select vem tudo.
  const columns = req?.query?.SELECT?.columns;
  if (!columns || columns.some((c) => c === '*' || c.ref?.at(-1) === 'positionNote')) me.positionNote = await positionNote(me.ID, player?.position);
}
