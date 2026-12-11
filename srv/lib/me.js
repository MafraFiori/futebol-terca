// Números do Início do jogador (issue #16; seção 6.3): CPF mascarado, "em
// avaliação", pendências, presença no ano e votação aberta. Pago no ano (#19).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { localDate, zonedToUtc } from './time.js';

const { SELECT } = cds.ql;

// Cobrança ainda não quitada: pendente, em análise ou rejeitada.
const OPEN_CHARGE = ['PENDING', 'REPORTED', 'REJECTED'];

/** "12345678901" → "***.456.789-**": mostra só o meio, como nos comprovantes. */
export function maskCpf(cpf) {
  const digits = String(cpf ?? '').replace(/\D/g, '');
  if (digits.length !== 11) return null;
  return `***.${digits.slice(3, 6)}.${digits.slice(6, 9)}-**`;
}

/** after READ de Me: busca no banco o que precisa, sem depender do $select. */
export async function addMeFigures(result) {
  const me = [result].flat().find((r) => r?.ID);
  if (!me) return;
  const s = await settings.getAll();

  const player = await SELECT.one.from('futebol.Players').columns('cpf', 'totalGames').where({ ID: me.ID });
  me.maskedCpf = maskCpf(player?.cpf);
  me.inEvaluation = (player?.totalGames ?? 0) < (s.minGamesForRating ?? 3);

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

  // Votação aberta esperando o voto dele: jogo realizado em que confirmou,
  // ainda na janela, e sem voto enviado (#22).
  const now = new Date().toISOString();
  const ballots = await SELECT.from('futebol.Attendances')
    .columns('event_ID')
    .where({ player_ID: me.ID, status: 'CONFIRMED', 'event.status': 'COMPLETED', 'event.votingOpenUntil': { '>': now } });
  let votingOpen = false;
  if (ballots.length && s.votingEnabled !== false) {
    const voted = await SELECT.from('futebol.Votes')
      .columns('event_ID')
      .where({ voter_ID: me.ID, event_ID: { in: ballots.map((b) => b.event_ID) } });
    const done = new Set(voted.map((v) => v.event_ID));
    votingOpen = ballots.some((b) => !done.has(b.event_ID));
  }
  me.votingOpen = votingOpen;
}
