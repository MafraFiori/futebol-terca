// Votação pós-jogo (issue #22; seções 5.2, 5.4 e 6.5).
//
// - Abrir (admin agora; o job da #36 depois): o jogo vira realizado e cada
//   jogador cadastrado que confirmou recebe uma cédula com uma linha por colega
//   confirmado (nunca ele mesmo; convidados ficam fora).
// - A cédula é rascunho (BallotItems): o jogador dá as notas e marca o craque.
//   Enviar valida tudo, grava os Votes sem o eleitor (anônimos) e apaga o rascunho.
// - Encerrar: rascunhos não enviados são descartados e o rating de todos é
//   recalculado pelo método da configuração (seção 5.4).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { formatInstant, formatWhen, startInstant } from './time.js';
import { notify } from './notify.js';
import { votingBlock } from './standing.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const EVENTS = 'futebol.Events';
const BALLOTS = 'futebol.Ballots';
const ITEMS = 'futebol.BallotItems';

/** Fisher–Yates: cada ordem com a mesma chance. */
function shuffle(list) {
  for (let i = list.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}

const fail = (status, message, target) => Object.assign(new Error(message), { status, target });

/** A votação do evento aceita voto agora? */
export function isOpen(event, now = new Date()) {
  return !!event?.votingOpenUntil && !event.votingClosedAt && new Date(event.votingOpenUntil) > now;
}

// ---------------------------------------------------------------- admin

/**
 * Abre a votação do jogo: realizado, janela de votingWindowHours e cédulas.
 * @returns {{ voters: number, openUntil: string }}
 */
export async function openVoting(eventId, now = new Date()) {
  const s = await settings.getAll();
  if (s.votingEnabled === false) throw fail(409, 'A votação está desligada nas configurações');

  const event = await SELECT.one
    .from(EVENTS)
    .columns('ID', 'title', 'status', 'eventDate', 'startTime', 'votingOpenUntil', 'votingClosedAt', 'eventType.category as category')
    .where({ ID: eventId });
  if (!event) throw fail(404, 'Evento não encontrado');
  if (event.category !== 'MATCH') throw fail(409, 'Só jogo tem votação');
  if (['DRAFT', 'CANCELLED'].includes(event.status)) throw fail(409, 'Este jogo não foi realizado (rascunho ou cancelado)');
  if (event.votingOpenUntil || event.votingClosedAt) throw fail(409, 'A votação deste jogo já foi aberta');
  if (startInstant(event, s.timeZone) > now.getTime()) throw fail(409, 'O jogo ainda não começou');

  // Só jogador cadastrado e confirmado vota e é votado (decisão 5).
  const confirmed = await SELECT.from('futebol.Attendances')
    .columns('player_ID')
    .where({ event_ID: eventId, status: 'CONFIRMED', player_ID: { '!=': null } });
  const players = [...new Set(confirmed.map((a) => a.player_ID))];
  if (players.length < 2) throw fail(409, 'A votação precisa de pelo menos 2 jogadores confirmados');

  const openUntil = new Date(now.getTime() + s.votingWindowHours * 3600 * 1000).toISOString();
  // Condição de novo no UPDATE: dois cliques (ou o job) ao mesmo tempo abrem uma vez só.
  const changed = await UPDATE(EVENTS)
    .set({ status: 'COMPLETED', votingOpenUntil: openUntil })
    .where({ ID: eventId, votingOpenUntil: null, votingClosedAt: null });
  if (!changed) throw fail(409, 'A votação deste jogo já foi aberta');

  for (const voter of players) {
    const ballot = cds.utils.uuid();
    await INSERT.into(BALLOTS).entries({ ID: ballot, event_ID: eventId, voter_ID: voter });
    await INSERT.into(ITEMS).entries(
      players.filter((p) => p !== voter).map((ratedPlayer) => ({ ballot_ID: ballot, ratedPlayer_ID: ratedPlayer })),
    );
  }
  const until = formatInstant(openUntil, s.timeZone);
  await notify(players, 'VOTING_OPEN', {
    title: `Votação aberta: ${event.title ?? 'jogo'}`,
    text: `Dê nota para quem jogou com você${s.mvpEnabled !== false ? ' e escolha o craque' : ''}. Vale até ${until}.`,
    link: '#/votacao',
    vars: { titulo: event.title ?? 'jogo', data: formatWhen(event, s.timeZone), prazo: until },
  });
  await audit('OPEN_VOTING', 'Events', eventId, { voters: players.length, openUntil });
  return { voters: players.length, openUntil };
}

/**
 * Encerra a votação: descarta os rascunhos não enviados e recalcula os ratings.
 * @returns {{ submitted: number, voters: number }}
 */
export async function closeVoting(eventId, now = new Date()) {
  const event = await SELECT.one.from(EVENTS).columns('ID', 'votingOpenUntil', 'votingClosedAt').where({ ID: eventId });
  if (!event) throw fail(404, 'Evento não encontrado');
  if (!event.votingOpenUntil) throw fail(409, 'A votação deste jogo ainda não foi aberta');
  if (event.votingClosedAt) throw fail(409, 'A votação deste jogo já foi encerrada');

  const closedAt = now.toISOString();
  const until = new Date(event.votingOpenUntil) < now ? event.votingOpenUntil : closedAt;
  const changed = await UPDATE(EVENTS).set({ votingClosedAt: closedAt, votingOpenUntil: until }).where({ ID: eventId, votingClosedAt: null });
  if (!changed) throw fail(409, 'A votação deste jogo já foi encerrada');

  const ballots = await SELECT.from(BALLOTS).columns('ID', 'submittedAt').where({ event_ID: eventId });
  const pending = ballots.filter((b) => !b.submittedAt).map((b) => b.ID);
  if (pending.length) await DELETE.from(ITEMS).where({ ballot_ID: { in: pending } });

  await recomputeRatings();
  const result = { submitted: ballots.length - pending.length, voters: ballots.length };
  await audit('CLOSE_VOTING', 'Events', eventId, result);
  return result;
}

/** Cédulas enviadas e total, por evento (contador do admin enquanto a votação corre). */
export async function ballotCounts(eventIds) {
  if (!eventIds.length) return new Map();
  const rows = await SELECT.from(BALLOTS)
    .columns('event_ID', 'count(1) as total', 'count(submittedAt) as submitted')
    .where({ event_ID: { in: eventIds } })
    .groupBy('event_ID');
  return new Map(rows.map((r) => [r.event_ID, { total: Number(r.total), submitted: Number(r.submitted) }]));
}

// ---------------------------------------------------------------- rating (seção 5.4)

const round2 = (n) => Math.round(n * 100) / 100;

/**
 * Rating de cada jogador a partir das partidas com votação encerrada.
 * GAME_AVG: média das médias por partida (cada jogo pesa igual; padrão).
 * SIMPLE: média de todas as notas recebidas. LAST_N: média das médias dos N
 * jogos mais recentes. totalGames = partidas avaliadas (todas).
 * @returns {Map<string, { rating: number|null, totalGames: number }>}
 */
export function computeRatings(votes, method = 'GAME_AVG', lastN = 10) {
  const byPlayer = new Map();
  for (const v of votes) {
    const games = byPlayer.get(v.player) ?? new Map();
    const game = games.get(v.event) ?? { date: v.date, sum: 0, n: 0 };
    game.sum += v.rating;
    game.n += 1;
    games.set(v.event, game);
    byPlayer.set(v.player, games);
  }
  const result = new Map();
  for (const [player, gamesMap] of byPlayer) {
    const games = [...gamesMap.values()].sort((a, b) => (a.date < b.date ? 1 : -1)); // mais recente primeiro
    const avg = (list) => list.reduce((acc, g) => acc + g.sum / g.n, 0) / list.length;
    let rating;
    if (method === 'SIMPLE') {
      rating = games.reduce((acc, g) => acc + g.sum, 0) / games.reduce((acc, g) => acc + g.n, 0);
    } else if (method === 'LAST_N') {
      rating = avg(games.slice(0, Math.max(1, lastN || 1)));
    } else {
      rating = avg(games);
    }
    result.set(player, { rating: round2(rating), totalGames: games.length });
  }
  return result;
}

/** Recalcula e grava Players.rating e totalGames de todo mundo (grupo pequeno). */
export async function recomputeRatings() {
  const s = await settings.getAll();
  const votes = await SELECT.from('futebol.Votes')
    .columns('ratedPlayer_ID as player', 'event_ID as event', 'event.eventDate as date', 'rating')
    .where({ 'event.votingClosedAt': { '!=': null } });
  const ratings = computeRatings(votes, s.ratingMethod, s.lastNGames);

  const players = await SELECT.from('futebol.Players').columns('ID', 'rating', 'totalGames');
  let changed = 0;
  for (const p of players) {
    const next = ratings.get(p.ID) ?? { rating: null, totalGames: 0 };
    const current = { rating: p.rating == null ? null : Number(p.rating), totalGames: p.totalGames ?? 0 };
    if (current.rating === next.rating && current.totalGames === next.totalGames) continue;
    await UPDATE('futebol.Players', p.ID).set(next);
    changed++;
  }
  return changed;
}

// ---------------------------------------------------------------- jogador

/** Cédula do eleitor com o evento; erro se não for dele. */
async function ownBallot(ballotId, voterId) {
  const ballot = await SELECT.one
    .from(BALLOTS)
    .columns('ID', 'voter_ID', 'submittedAt', 'event_ID', 'event.votingOpenUntil as votingOpenUntil', 'event.votingClosedAt as votingClosedAt')
    .where({ ID: ballotId });
  if (!ballot || ballot.voter_ID !== voterId) throw fail(404, 'Cédula não encontrada');
  return ballot;
}

function assertVotable(ballot) {
  if (ballot.submittedAt) throw fail(409, 'Você já enviou seus votos deste jogo');
  if (!isOpen(ballot)) throw fail(409, 'A votação deste jogo já encerrou');
}

/**
 * Nota ou craque numa linha da cédula (rascunho). Marcar um craque desmarca o
 * anterior: no máximo um por cédula.
 */
export async function updateBallotItem(itemId, voterId, data) {
  const item = await SELECT.one.from(ITEMS).columns('ID', 'ballot_ID').where({ ID: itemId });
  if (!item) throw fail(404, 'Cédula não encontrada');
  const ballot = await ownBallot(item.ballot_ID, voterId);
  assertVotable(ballot);

  const set = {};
  if ('rating' in data) {
    const rating = data.rating == null ? null : Number(data.rating);
    if (rating !== null && !(Number.isInteger(rating) && rating >= 1 && rating <= 5)) throw fail(400, 'A nota vai de 1 a 5 estrelas', 'rating');
    set.rating = rating;
  }
  if ('mvp' in data) {
    set.mvp = !!data.mvp;
    if (set.mvp && (await settings.get('mvpEnabled')) === false) throw fail(400, 'O craque da partida está desligado nas configurações', 'mvp');
  }
  if (!Object.keys(set).length) return;
  if (set.mvp) await UPDATE(ITEMS).set({ mvp: false }).where({ ballot_ID: ballot.ID, ID: { '!=': itemId } });
  await UPDATE(ITEMS, itemId).set(set);
}

/**
 * Envia a cédula: todos avaliados, no máximo um craque. Grava os Votes (sem o
 * eleitor, se anônimos) e apaga o rascunho; depois disso, nada muda.
 */
export async function submitVotes(ballotId, voterId) {
  const s = await settings.getAll();
  if (s.votingEnabled === false) throw fail(409, 'A votação está desligada nas configurações');
  const ballot = await ownBallot(ballotId, voterId);
  assertVotable(ballot);
  const blocked = await votingBlock(voterId, s); // #35
  if (blocked) throw fail(409, blocked);

  const items = await SELECT.from(ITEMS)
    .columns('ratedPlayer_ID', 'rating', 'mvp', 'ratedPlayer.nickname as nickname', 'ratedPlayer.fullName as fullName')
    .where({ ballot_ID: ballot.ID });
  const missing = items.filter((i) => i.rating == null).map((i) => i.nickname || i.fullName);
  if (missing.length) throw fail(400, `Falta dar nota para: ${missing.join(', ')}`);
  const mvps = items.filter((i) => i.mvp);
  if (mvps.length > 1) throw fail(400, 'Escolha só um craque da partida');

  // Condição no envio: dois toques (ou duas abas) gravam uma vez só.
  const submittedAt = new Date().toISOString();
  const changed = await UPDATE(BALLOTS).set({ submittedAt }).where({ ID: ballot.ID, submittedAt: null });
  if (!changed) throw fail(409, 'Você já enviou seus votos deste jogo');

  const anonymous = s.anonymousVotes !== false;
  // Ordem embaralhada: nem a ordem de gravação liga os votos à lista da cédula.
  const votes = shuffle(
    items.map((i) => ({
      event_ID: ballot.event_ID,
      voter_ID: anonymous ? null : voterId,
      ratedPlayer_ID: i.ratedPlayer_ID,
      rating: i.rating,
      mvp: s.mvpEnabled !== false && !!i.mvp,
    })),
  );
  if (votes.length) await INSERT.into('futebol.Votes').entries(votes);
  await DELETE.from(ITEMS).where({ ballot_ID: ballot.ID });
  return { submittedAt, votes: votes.length, resultsAt: ballot.votingOpenUntil };
}

// ---------------------------------------------------------------- AdminService

/** Ações e contadores da votação no AdminService (Events). */
export function register(srv) {
  const { Events } = srv.entities;
  const run = (fn) => async (req) => {
    const key = req.params.at(-1);
    try {
      return await fn(key?.ID ?? key);
    } catch (err) {
      if (err.status) return req.reject(err.status, err.message, err.target);
      throw err;
    }
  };
  srv.on('openVoting', Events, run((id) => openVoting(id)));
  srv.on('closeVoting', Events, run((id) => closeVoting(id)));

  srv.after('READ', Events, async (result, req) => {
    const rows = [result].flat().filter((r) => r?.ID);
    const columns = req.query.SELECT.columns;
    const wanted = !columns || columns.some((c) => c === '*' || ['ballotsTotal', 'ballotsSubmitted'].includes(c.ref?.at(-1)));
    if (!rows.length || !wanted) return;
    const counts = await ballotCounts(rows.map((r) => r.ID));
    for (const r of rows) {
      const c = counts.get(r.ID);
      r.ballotsTotal = c?.total ?? 0;
      r.ballotsSubmitted = c?.submitted ?? 0;
    }
  });
}
