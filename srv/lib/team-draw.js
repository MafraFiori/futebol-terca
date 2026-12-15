// Sortear times (issue #30; seção 7.0.2): junta os dados do jogo, chama a função
// pura de srv/lib/draw.js e grava o resultado.
//
// - Cada sorteio é uma linha nova em DrawLogs, com a semente e a entrada completa
//   (forças, configuração, duplas e restrições): dá para refazer e conferir.
// - Teams e Attendances.team guardam o último sorteio. Até publicar (#31) é um
//   rascunho: o app só mostra o time de cada um depois (GameDayPeople).
// - A semente nasce aqui e não vem do app: ninguém escolhe o resultado.
import { randomBytes } from 'node:crypto';
import cds from '@sap/cds';
import { audit } from './audit.js';
import { draw, DrawError } from './draw.js';
import { strengthsOf } from './strength.js';
import { drawPool, openForManager } from './game-day.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const ATTENDANCES = 'futebol.Attendances';
const EVENTS = 'futebol.Events';
const TEAMS = 'futebol.Teams';
const LOGS = 'futebol.DrawLogs';

// O que do Settings muda o resultado (e vai para o DrawLogs).
const CONFIG = [
  'drawMode', 'outfieldPlayersPerTeam', 'goalkeepersPerTeam', 'autoTeamCount', 'fixedTeamCount', 'leftoverPlayers', 'noGoalkeeper',
  'bibColors', 'balancePositions', 'avoidRepeatPairs', 'pairMemoryGames', 'drawSolutions', 'drawTolerancePct',
];

/** Quantas vezes cada dupla de presentes esteve no mesmo time nos últimos M jogos. */
async function repeatedPairs(event, pool, games) {
  const last = await SELECT.from(EVENTS)
    .columns('ID')
    .where({ teamsPublished: true, ID: { '!=': event.ID }, eventDate: { '<=': event.eventDate }, status: { '!=': 'CANCELLED' } })
    .orderBy('eventDate desc', 'startTime desc', 'ID')
    .limit(games);
  const here = new Map(pool.filter((a) => a.player_ID).map((a) => [a.player_ID, a.ID]));
  if (!last.length || !here.size) return [];
  const rows = await SELECT.from(ATTENDANCES)
    .columns('player_ID', 'team_ID')
    .where({ event_ID: { in: last.map((e) => e.ID) }, team_ID: { '!=': null }, player_ID: { in: [...here.keys()] } });
  const teams = Map.groupBy(rows, (r) => r.team_ID);
  const times = new Map();
  for (const members of teams.values()) {
    const ids = members.map((m) => here.get(m.player_ID)).sort();
    ids.forEach((a, i) => ids.slice(i + 1).forEach((b) => times.set(`${a}|${b}`, (times.get(`${a}|${b}`) ?? 0) + 1)));
  }
  return [...times].sort(([a], [b]) => (a < b ? -1 : 1)).map(([key, n]) => [...key.split('|'), n]);
}

/** Restrições ativas entre dois presentes. */
async function activeConstraints(pool) {
  const here = new Map(pool.filter((a) => a.player_ID).map((a) => [a.player_ID, a.ID]));
  const rows = await SELECT.from('futebol.DrawConstraints').columns('playerA_ID', 'playerB_ID', 'constraintType').where({ active: true }).orderBy('ID');
  return rows
    .filter((c) => here.has(c.playerA_ID) && here.has(c.playerB_ID) && c.playerA_ID !== c.playerB_ID && ['TOGETHER', 'APART'].includes(c.constraintType))
    .map((c) => ({ a: here.get(c.playerA_ID), b: here.get(c.playerB_ID), type: c.constraintType }));
}

/** Sortear (ou sortear de novo): só com os times ainda não publicados. */
export async function drawTeams(req, eventId) {
  const { event, s } = await openForManager(req, eventId, 'canDraw');
  if (event.teamsPublished) return req.reject(409, 'Os times já foram publicados e não podem ser sorteados de novo');

  const pool = await drawPool(eventId);
  const strengths = await strengthsOf(pool, s);
  const roles = new Map(
    pool.some((a) => a.player_ID)
      ? (await SELECT.from('futebol.Players').columns('ID', 'fieldRole').where({ ID: { in: pool.map((a) => a.player_ID).filter(Boolean) } })).map((p) => [p.ID, p.fieldRole])
      : [],
  );
  const input = {
    players: pool.map((a) => ({
      id: a.ID,
      strength: strengths.get(a.ID),
      goalkeeper: a.position === 'GOALKEEPER',
      role: roles.get(a.player_ID) ?? null,
      arrivalOrder: a.arrivalOrder,
    })),
    config: Object.fromEntries(CONFIG.map((name) => [name, s[name]])),
    repeats: s.avoidRepeatPairs ? await repeatedPairs(event, pool, s.pairMemoryGames) : [],
    constraints: await activeConstraints(pool),
  };
  const seed = randomBytes(16).toString('hex');
  let result;
  try {
    result = draw({ ...input, seed });
  } catch (err) {
    if (err instanceof DrawError) return req.reject(409, err.message);
    throw err;
  }

  await UPDATE(ATTENDANCES).set({ team_ID: null, rotatingGoalkeeper: false }).where({ event_ID: eventId });
  await DELETE.from(TEAMS).where({ event_ID: eventId });
  for (const team of result.teams) {
    team.ID = cds.utils.uuid();
    const { ID, number, name, color, standby, totalStrength, avgStrength } = team;
    await INSERT.into(TEAMS).entries({ ID, event_ID: eventId, number, name, color, standby, totalStrength, avgStrength });
    await UPDATE(ATTENDANCES).set({ team_ID: ID }).where({ ID: { in: team.players.map((p) => p.id) } });
    const rotating = team.players.find((p) => p.rotatingGoalkeeper);
    if (rotating) await UPDATE(ATTENDANCES, rotating.id).set({ rotatingGoalkeeper: true });
  }

  const last = await SELECT.one.from(LOGS).columns('max(drawNumber) as n').where({ event_ID: eventId });
  const drawNumber = Number(last?.n ?? 0) + 1;
  await INSERT.into(LOGS).entries({
    event_ID: eventId,
    drawNumber,
    mode: s.drawMode,
    seed,
    parameters: JSON.stringify(input),
    result: JSON.stringify(result),
    balancePct: result.balancePct,
  });
  await audit('DRAW_TEAMS', 'Events', eventId, { drawNumber, mode: s.drawMode, balancePct: result.balancePct });
  return {
    drawNumber,
    teamCount: result.teams.filter((t) => !t.standby).length,
    waitingCount: result.teams.find((t) => t.standby)?.players.length ?? 0,
    balancePct: result.balancePct,
    brokenConstraints: result.violations.length,
  };
}
