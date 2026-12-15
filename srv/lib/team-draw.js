// Sortear times (issue #30; seção 7.0.2): junta os dados do jogo, chama a função
// pura de srv/lib/draw.js e grava o resultado.
//
// - Cada sorteio é uma linha nova em DrawLogs, com a semente e a entrada completa
//   (forças, configuração, duplas e restrições): dá para refazer e conferir.
// - Teams e Attendances.team guardam o último sorteio. Até publicar (#31) é um
//   rascunho: só quem pode sortear vê os times (visibleTeamEvents).
// - Trocar (swapPlayers) é só no rascunho e fica contado no DrawLogs; publicar
//   (publishTeams) trava os times, avisa todo mundo e não tem volta.
// - A semente nasce aqui e não vem do app: ninguém escolhe o resultado.
import { randomBytes } from 'node:crypto';
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { draw, DrawError, balanceOf } from './draw.js';
import { notify } from './notify.js';
import { refreshTeam, strengthsOf } from './strength.js';
import { formatWhen } from './time.js';
import { drawPool, openForManager, visibleGames } from './game-day.js';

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

// ---------------------------------------------------------------- revisar e publicar (#31)

/**
 * Jogos cujos times a pessoa pode ver: publicados, para quem vê o jogo; e o
 * rascunho, só para quem pode sortear. null = todos (admin).
 */
export async function visibleTeamEvents(user) {
  const { seen, drawable } = await visibleGames(user, await settings.getAll());
  if (!seen) return null;
  if (!seen.length) return [];
  const published = await SELECT.from(EVENTS).columns('ID').where({ ID: { in: seen }, teamsPublished: true });
  return [...new Set([...published.map((e) => e.ID), ...drawable])];
}

const listNames = (names) => new Intl.ListFormat('pt-BR', { type: 'conjunction' }).format(names);

/**
 * O que todos veem do sorteio de cada jogo: equilíbrio atual e o aviso de que o
 * sorteio foi refeito ou alterado à mão (transparência contra "panela").
 * @returns {Promise<Map<string, { drawCount, drawNotice, balancePct }>>}
 */
export async function drawFigures(eventIds) {
  const out = new Map(eventIds.map((id) => [id, { drawCount: 0, drawNotice: null, balancePct: null }]));
  if (!eventIds.length) return out;
  const logs = await SELECT.from(LOGS).columns('event_ID', 'drawNumber', 'createdBy', 'swapCount').where({ event_ID: { in: eventIds } }).orderBy('drawNumber');
  if (!logs.length) return out;
  const teams = await SELECT.from(TEAMS).columns('event_ID', 'totalStrength').where({ event_ID: { in: eventIds }, standby: false });
  const people = await SELECT.from('futebol.Players').columns('ID', 'fullName', 'nickname').where({ ID: { in: [...new Set(logs.map((l) => l.createdBy))] } });
  const nameOf = new Map(people.map((p) => [p.ID, p.nickname || p.fullName]));
  for (const [id, figures] of out) {
    const mine = logs.filter((l) => l.event_ID === id);
    if (!mine.length) continue;
    const again = mine.length - 1;
    const swaps = mine.at(-1).swapCount ?? 0; // as trocas dos sorteios desfeitos não contam
    const parts = [];
    if (again) {
      const who = [...new Set(mine.slice(1).map((l) => nameOf.get(l.createdBy)).filter(Boolean))];
      parts.push(`Sorteio refeito ${again} ${again === 1 ? 'vez' : 'vezes'}${who.length ? ` por ${listNames(who)}` : ''}`);
    }
    if (swaps) parts.push(`${swaps} ${swaps === 1 ? 'troca manual' : 'trocas manuais'} depois do sorteio`);
    Object.assign(figures, {
      drawCount: mine.length,
      drawNotice: parts.join(' · ') || null,
      balancePct: balanceOf(teams.filter((t) => t.event_ID === id).map((t) => Number(t.totalStrength))),
    });
  }
  return out;
}

/** Depois de uma troca: no time sem goleiro com rodízio, exatamente um começa no gol. */
async function refreshRotation(teamId, s) {
  const team = await SELECT.one.from(TEAMS, teamId).columns('standby');
  const members = await SELECT.from(ATTENDANCES).columns('ID', 'position', 'rotatingGoalkeeper').where({ team_ID: teamId }).orderBy('arrivalOrder');
  const hasKeeper = s.goalkeepersPerTeam > 0 && members.some((m) => m.position === 'GOALKEEPER');
  const rotates = !team.standby && !hasKeeper && s.noGoalkeeper === 'ROTATION';
  const chosen = rotates ? (members.find((m) => m.rotatingGoalkeeper) ?? members.at(-1))?.ID : null;
  for (const m of members) {
    if (!!m.rotatingGoalkeeper !== (m.ID === chosen)) await UPDATE(ATTENDANCES, m.ID).set({ rotatingGoalkeeper: m.ID === chosen });
  }
}

/** Trocar dois jogadores de time, antes de publicar. */
export async function swapPlayers(req, attendanceA, attendanceB) {
  const first = attendanceA && (await SELECT.one.from(ATTENDANCES).columns('event_ID').where({ ID: attendanceA }));
  if (!first) return req.reject(404, 'Participante não encontrado');
  const { event, s } = await openForManager(req, first.event_ID, 'canDraw');
  if (event.teamsPublished) return req.reject(409, 'Os times já foram publicados e não podem mais ser trocados');
  const rows = await SELECT.from(ATTENDANCES)
    .columns('ID', 'team_ID', 'position', 'rotatingGoalkeeper')
    .where({ ID: { in: [attendanceA, attendanceB] }, event_ID: event.ID });
  const a = rows.find((r) => r.ID === attendanceA);
  const b = rows.find((r) => r.ID === attendanceB);
  if (!b) return req.reject(400, 'Escolha dois jogadores do mesmo jogo', 'attendanceB');
  if (!a.team_ID || !b.team_ID) return req.reject(409, 'Os dois precisam estar num time. Atualize a tela e tente de novo');
  if (a.team_ID === b.team_ID) return req.reject(409, 'Os dois estão no mesmo time');

  // O lugar no gol em rodízio é do time: entre dois de linha, passa para quem entra.
  const keeper = a.position === 'GOALKEEPER' || b.position === 'GOALKEEPER';
  await UPDATE(ATTENDANCES, a.ID).set({ team_ID: b.team_ID, rotatingGoalkeeper: !!(keeper ? a : b).rotatingGoalkeeper });
  await UPDATE(ATTENDANCES, b.ID).set({ team_ID: a.team_ID, rotatingGoalkeeper: !!(keeper ? b : a).rotatingGoalkeeper });
  for (const team of [a.team_ID, b.team_ID]) {
    await refreshTeam(team, s);
    await refreshRotation(team, s);
  }
  const log = await SELECT.one.from(LOGS).columns('ID').where({ event_ID: event.ID }).orderBy('drawNumber desc');
  if (log) await UPDATE(LOGS, log.ID).set({ swapCount: { '+=': 1 } });
  await audit('SWAP_PLAYERS', 'Events', event.ID, { a: a.ID, b: b.ID });
  return { balancePct: (await drawFigures([event.ID])).get(event.ID).balancePct };
}

/** Publicar: trava os times, mostra para todos e avisa cada um do seu time. */
export async function publishTeams(req, eventId) {
  const { event, s } = await openForManager(req, eventId, 'canDraw');
  if (event.teamsPublished) return req.reject(409, 'Os times já foram publicados');
  const teams = await SELECT.from(TEAMS).columns('ID', 'name', 'number', 'standby').where({ event_ID: eventId }).orderBy('number');
  if (!teams.length) return req.reject(409, 'Sorteie os times antes de publicar');
  const members = await SELECT.from(ATTENDANCES).columns('player_ID', 'team_ID').where({ event_ID: eventId, team_ID: { '!=': null } });
  if (teams.some((t) => !t.standby && !members.some((m) => m.team_ID === t.ID))) {
    return req.reject(409, 'Um dos times ficou sem ninguém. Sorteie de novo antes de publicar');
  }
  await UPDATE(EVENTS, eventId).set({ teamsPublished: true });
  const log = await SELECT.one.from(LOGS).columns('ID', 'drawNumber').where({ event_ID: eventId }).orderBy('drawNumber desc');
  if (log) await UPDATE(LOGS, log.ID).set({ published: true });

  let notified = 0;
  for (const team of teams) {
    const players = members.filter((m) => m.team_ID === team.ID && m.player_ID).map((m) => m.player_ID);
    notified += players.length;
    await notify(players, 'TEAMS_PUBLISHED', {
      title: `Times de hoje: ${event.title ?? 'jogo'}`,
      text: `Você está no ${team.name ?? `Time ${team.number}`}. Veja quem joga com você.`,
      link: `#/jogo/${eventId}/dia`,
      vars: { titulo: event.title ?? 'jogo', data: formatWhen(event, s.timeZone), time: team.name ?? `Time ${team.number}` },
    });
  }
  await audit('PUBLISH_TEAMS', 'Events', eventId, { drawNumber: log?.drawNumber ?? null, notified });
  return { notified };
}
