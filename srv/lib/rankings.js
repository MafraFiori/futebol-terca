// Rankings e "Meus números" (issue #33; seção 7.0.3).
//
// Cinco quadros sobre os mesmos números: artilharia, assistências, participações
// em gol (G+A), craque (votos) e presença. Nada fica gravado: o grupo é pequeno,
// e calcular na leitura garante que um gol corrigido ou contestado mude o
// ranking na hora.
//
// - Só gol VALID conta, e gol contra nunca. Convidado não entra.
// - Jogo = partida que já começou, confirmada e sem falta marcada no check-in.
// - Craque = votos recebidos nas votações já encerradas.
// - Desempate: rankingTiebreaker, critérios em ordem. Empate que sobra divide a posição.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { localDate, addDays, startInstant } from './time.js';

const { SELECT } = cds.ql;

/** Quadro → número que ordena. */
export const BOARDS = { GOALS: 'goals', ASSISTS: 'assists', CONTRIBUTIONS: 'contributions', MVP: 'mvpVotes', ATTENDANCE: 'games' };

/** Critérios de desempate aceitos na configuração: comparam a com b (negativo = a na frente). */
export const TIEBREAKERS = {
  FEWER_GAMES: (a, b) => a.games - b.games,
  MORE_GAMES: (a, b) => b.games - a.games,
  MORE_GOALS: (a, b) => b.goals - a.goals,
  MORE_ASSISTS: (a, b) => b.assists - a.assists,
  MORE_MVP: (a, b) => b.mvpVotes - a.mvpVotes,
};

/** "FEWER_GAMES, MORE_ASSISTS" → lista; critério desconhecido é ignorado aqui (o AdminService recusa ao salvar). */
export const tiebreakers = (text) =>
  String(text ?? '')
    .split(',')
    .map((c) => c.trim())
    .filter((c) => c in TIEBREAKERS);

/** Início da temporada: o da configuração ou 1º de janeiro do ano corrente. */
export const seasonStart = (s, now = new Date()) => s.seasonStart ?? `${localDate(now, s.timeZone).slice(0, 4)}-01-01`;

/**
 * Período do filtro em datas locais.
 * @returns {{ from: string|null, to: string|null }} null = sem limite
 */
export function periodRange(period, s, now = new Date()) {
  const today = localDate(now, s.timeZone);
  const year = Number(today.slice(0, 4));
  const month = today.slice(0, 7);
  switch (period) {
    case 'ALL':
      return { from: null, to: null };
    case 'MONTH':
      return { from: `${month}-01`, to: null };
    case 'LAST_MONTH': {
      const to = addDays(`${month}-01`, -1);
      return { from: `${to.slice(0, 7)}-01`, to };
    }
    case 'YEAR':
      return { from: `${year}-01-01`, to: null };
    case 'LAST_YEAR':
      return { from: `${year - 1}-01-01`, to: `${year - 1}-12-31` };
    default:
      return { from: seasonStart(s, now), to: null };
  }
}

const tally = (map, key, n = 1) => map.set(key, (map.get(key) ?? 0) + n);

/**
 * Números de cada jogador no período.
 * @returns {Promise<object[]>} { player_ID, fullName, nickname, goals, assists, contributions, games, called, average, attendanceRate, mvpVotes }
 */
export async function playerStats({ period = 'SEASON', eventTypeId = null } = {}, now = new Date()) {
  const s = await settings.getAll();
  const { from, to } = periodRange(period, s, now);
  const query = SELECT.from('futebol.Events')
    .columns('ID', 'eventDate', 'startTime', 'votingClosedAt')
    .where({ 'eventType.category': 'MATCH', status: { in: ['OPEN', 'CLOSED', 'COMPLETED'] }, eventDate: { '<=': to ?? localDate(now, s.timeZone) } });
  if (from) query.and({ eventDate: { '>=': from } });
  if (eventTypeId) query.and({ eventType_ID: eventTypeId });
  const events = (await query).filter((e) => startInstant(e, s.timeZone) <= now.getTime());
  if (!events.length) return [];
  const ids = events.map((e) => e.ID);

  const attendances = await SELECT.from('futebol.Attendances')
    .columns('player_ID', 'status', 'present')
    .where({ event_ID: { in: ids }, player_ID: { '!=': null } });
  const [games, called, goals, assists, mvp] = Array.from({ length: 5 }, () => new Map());
  for (const a of attendances) {
    tally(called, a.player_ID);
    if (a.status === 'CONFIRMED' && (a.present == null || a.present)) tally(games, a.player_ID);
  }

  const scored = await SELECT.from('futebol.Goals')
    .columns('scorer.player_ID as scorer', 'assistant.player_ID as assistant', 'ownGoal')
    .where({ event_ID: { in: ids }, status: 'VALID' });
  for (const g of scored) {
    if (g.ownGoal) continue;
    if (g.scorer) tally(goals, g.scorer);
    if (g.assistant) tally(assists, g.assistant);
  }

  const voted = events.filter((e) => e.votingClosedAt).map((e) => e.ID);
  if (voted.length) {
    const votes = await SELECT.from('futebol.Votes')
      .columns('ratedPlayer_ID', 'count(*) as n')
      .where({ event_ID: { in: voted }, mvp: true })
      .groupBy('ratedPlayer_ID');
    for (const v of votes) tally(mvp, v.ratedPlayer_ID, Number(v.n));
  }

  const players = await SELECT.from('futebol.Players')
    .columns('ID', 'fullName', 'nickname', 'photoUrl')
    .where({ ID: { in: [...new Set([...called.keys(), ...mvp.keys()])] } });
  return players.map((p) => {
    const row = {
      player_ID: p.ID, fullName: p.fullName, nickname: p.nickname, photoUrl: p.photoUrl,
      goals: goals.get(p.ID) ?? 0, assists: assists.get(p.ID) ?? 0, games: games.get(p.ID) ?? 0,
      called: called.get(p.ID) ?? 0, mvpVotes: mvp.get(p.ID) ?? 0,
    };
    row.contributions = row.goals + row.assists;
    row.attendanceRate = row.called ? Math.round((row.games / row.called) * 100) : null;
    return row;
  });
}

/**
 * Ordena um quadro e numera as posições. Quem está zerado não entra; quem
 * continua empatado depois do desempate fica na mesma posição (1, 1, 3).
 */
export function rank(stats, board, tiebreaker) {
  const metric = BOARDS[board];
  const criteria = [(a, b) => b[metric] - a[metric], ...tiebreakers(tiebreaker).map((c) => TIEBREAKERS[c])];
  // Na presença, "menos jogos" não desempata nada: vale quem faltou menos.
  if (board === 'ATTENDANCE') criteria.splice(1, 0, (a, b) => (b.attendanceRate ?? 0) - (a.attendanceRate ?? 0));
  const compare = (a, b) => criteria.reduce((result, c) => result || c(a, b), 0);
  const name = (r) => r.nickname || r.fullName || '';
  const rows = stats.filter((r) => r[metric] > 0).sort((a, b) => compare(a, b) || name(a).localeCompare(name(b), 'pt-BR'));
  let position = 0;
  return rows.map((r, i) => {
    if (i === 0 || compare(rows[i - 1], r) !== 0) position = i + 1;
    return { ...r, position, total: r[metric], average: r.games ? Math.round((r[metric] / r.games) * 100) / 100 : null };
  });
}

/** "Meus números" da temporada, para o Início. */
export async function myNumbers(playerId) {
  const s = await settings.getAll();
  const stats = await playerStats();
  const mine = stats.find((r) => r.player_ID === playerId);
  const place = rank(stats, 'GOALS', s.rankingTiebreaker).find((r) => r.player_ID === playerId);
  return {
    seasonGoals: mine?.goals ?? 0,
    seasonAssists: mine?.assists ?? 0,
    seasonGames: mine?.games ?? 0,
    scorerPosition: place?.position ?? null,
  };
}

// ---------------------------------------------------------------- PlayerService

/** "1,25 por jogo"; na presença, a % dos jogos para os quais foi chamado. */
function detailOf(row, board) {
  if (board === 'ATTENDANCE') return row.attendanceRate == null ? null : `${row.attendanceRate}% dos jogos`;
  return row.average == null ? null : `${row.average.toLocaleString('pt-BR', { minimumFractionDigits: 2 })} por jogo`;
}

const FILTERS = ['board', 'period', 'eventType_ID'];

/** Igualdades do $filter (e da chave) ligadas por `and`, o que os smart controls mandam. */
function filtersOf(req) {
  const { SELECT: q } = req.query;
  const found = {};
  const walk = (where = []) => {
    for (let i = 0; i < where.length; i += 4) {
      const [left, op, right, joiner] = where.slice(i, i + 4);
      if (left?.xpr && (!op || op === 'and')) {
        walk(left.xpr);
        i -= 2; // ( ... ) ocupa uma posição só, mais o `and`
        continue;
      }
      const field = left?.ref?.at(-1);
      if (!FILTERS.includes(field) || op !== '=' || !right || !('val' in right) || (joiner && joiner !== 'and')) {
        req.reject(400, 'Os rankings aceitam só filtro por igualdade em quadro, período e tipo de evento');
      }
      found[field] = right.val;
    }
  };
  walk(q.from?.ref?.[0]?.where);
  walk(q.where);
  return found;
}

export function register(srv) {
  const { Rankings } = srv.entities;
  srv.on('READ', Rankings, async (req) => {
    const { board = 'GOALS', period = 'SEASON', eventType_ID = null } = filtersOf(req);
    if (!(board in BOARDS)) return req.reject(400, 'Ranking desconhecido', 'board');
    const s = await settings.getAll();
    const off = s.statsEnabled === false && ['GOALS', 'ASSISTS', 'CONTRIBUTIONS'].includes(board);
    let rows = off ? [] : rank(await playerStats({ period, eventTypeId: eventType_ID }), board, s.rankingTiebreaker);
    rows = rows.map((r) => ({ ...r, board, period, eventType_ID, name: r.nickname || r.fullName, detail: detailOf(r, board), mine: r.player_ID === req.user.id }));

    const { SELECT: q } = req.query;
    const count = rows.length;
    if (q.columns?.some((c) => c.as === '$count')) return [{ $count: count }];
    for (const order of [...(q.orderBy ?? [])].reverse()) {
      const field = order.ref?.at(-1);
      if (field === 'player_ID' || field === 'board') continue; // chave que o CAP acrescenta: manteria a posição embaralhada
      const direction = order.sort === 'desc' ? -1 : 1;
      rows = [...rows].sort((a, b) => direction * (typeof a[field] === 'string' ? a[field].localeCompare(b[field], 'pt-BR') : (a[field] ?? 0) - (b[field] ?? 0)));
    }
    const offset = q.limit?.offset?.val ?? 0;
    const top = q.limit?.rows?.val;
    rows = rows.slice(offset, top == null ? undefined : offset + top);
    if (q.one) return rows[0] ?? null;
    if (q.count) rows.$count = count;
    return rows;
  });
}
