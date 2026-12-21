// Dia do jogo (issue #29; seção 7.0.2): check-in, organizador do dia, ordem de
// chegada e quem chegou atrasado.
//
// - O jogador toca "Cheguei" na janela da configuração (selfCheckIn).
// - O admin ou o organizador do dia marca Chegou / Faltou a partir do dia do
//   jogo, e inclui na hora quem não confirmou (checkIn, addArrivedPlayer) ou um
//   convidado (addArrivedGuest). Quem é incluído assim vira CONFIRMED mesmo com
//   as vagas cheias: já está na quadra, e o sorteio decide a sobra.
// - Só quem fez check-in entra no sorteio: drawPool() é a lista que a #30 usa.
// - Times já publicados: addLatecomer() põe o atrasado no time de espera ou no
//   mais fraco, sem refazer o sorteio.
//
// gameDayAccess() é a única fonte das permissões (a #30 e a #31 usam a mesma).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { formatInstant, localDate, startInstant } from './time.js';
import { chargeDropIn } from './charges.js';
import { recordArrival, clearArrival } from './arrivals.js';
import { isMatch, loadEvent, lockEvent, closeGap, chargeGuest, positionOf } from './attendance.js';
import { addParticipant } from './guests.js';
import { bibColor } from './draw.js';
import { refreshTeam } from './strength.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const ATTENDANCES = 'futebol.Attendances';
const EVENTS = 'futebol.Events';
const TEAMS = 'futebol.Teams';
const LIVE = ['OPEN', 'CLOSED'];

// ---------------------------------------------------------------- permissão

/**
 * O que a pessoa pode fazer no dia deste jogo, conforme "quem pode sortear":
 * ADMIN, ORGANIZER (admins + organizador do dia) ou CONFIRMED (também qualquer
 * confirmado que já fez check-in). Marcar chegada: o admin e o organizador
 * sempre, e quem pode sortear.
 * @param event { ID, organizer_ID }
 * @param user cds.User
 * @returns {Promise<{ canCheckIn: boolean, canDraw: boolean }>}
 */
export async function gameDayAccess(event, user, s) {
  if (user.is('Admin')) return { canCheckIn: true, canDraw: true };
  const organizer = !!event.organizer_ID && event.organizer_ID === user.id;
  let canDraw = organizer && s.whoDraws !== 'ADMIN';
  if (!canDraw && s.whoDraws === 'CONFIRMED') {
    const mine = await SELECT.one.from(ATTENDANCES).columns('ID').where({ event_ID: event.ID, player_ID: user.id, status: 'CONFIRMED', present: true });
    canDraw = !!mine;
  }
  return { canCheckIn: organizer || canDraw, canDraw };
}

/**
 * Jogos que a pessoa vê no dia do jogo (seen), os que ela organiza (managed) e
 * aqueles em que pode sortear (drawable). null = todos (admin).
 */
export async function visibleGames(user, s) {
  if (user.is('Admin')) return { seen: null, managed: null, drawable: null };
  const mine = await SELECT.from(ATTENDANCES).columns('event_ID', 'status', 'present').where({ player_ID: user.id });
  const organized = (await SELECT.from(EVENTS).columns('ID').where({ organizer_ID: user.id })).map((e) => e.ID);
  const managed = new Set(organized);
  if (s.whoDraws === 'CONFIRMED') for (const a of mine) if (a.status === 'CONFIRMED' && a.present) managed.add(a.event_ID);
  return { seen: [...new Set([...mine.map((a) => a.event_ID), ...organized])], managed: [...managed], drawable: s.whoDraws === 'ADMIN' ? [] : [...managed] };
}

/** É o dia do jogo (ou já passou, com o jogo ainda em aberto)? */
export function isGameDay(event, s, now = Date.now()) {
  if (!isMatch(event)) return false;
  const today = localDate(new Date(now), s.timeZone);
  return today === event.eventDate ? event.status !== 'DRAFT' && event.status !== 'CANCELLED' : today > event.eventDate && LIVE.includes(event.status);
}

/** O jogo de hoje para o item "Dia do jogo" do menu (#31): ID, ou null. */
export async function todaysGame(user) {
  const s = await settings.getAll();
  const { seen } = await visibleGames(user, s);
  const games = await SELECT.from(EVENTS)
    .columns('ID', 'status')
    .where({
      'eventType.category': 'MATCH',
      eventDate: localDate(new Date(), s.timeZone),
      status: { in: [...LIVE, 'COMPLETED'] },
      ...(seen && { ID: { in: seen } }),
    })
    .orderBy('startTime');
  return (games.find((g) => LIVE.includes(g.status)) ?? games[0])?.ID ?? null;
}

/** Por que ninguém mexe no check-in agora (ou null). */
function closedReason(event, s, now) {
  if (!isMatch(event)) return 'Só jogo tem check-in';
  if (event.status === 'DRAFT') return 'O jogo ainda não foi publicado';
  if (event.status === 'CANCELLED') return 'O jogo foi cancelado';
  if (event.status === 'COMPLETED') return 'O jogo já foi encerrado';
  if (localDate(new Date(now), s.timeZone) < event.eventDate) return 'O check-in abre no dia do jogo';
  return null;
}

/**
 * Trava o jogo e confere permissão e estado para as ações do organizador.
 * @param need 'canCheckIn' (marcar chegada) ou 'canDraw' (sortear, #30)
 */
export async function openForManager(req, eventId, need = 'canCheckIn') {
  const s = await settings.getAll();
  await lockEvent(eventId);
  const event = await loadEvent(eventId);
  if (!event) return req.reject(404, 'Jogo não encontrado');
  if (!(await gameDayAccess(event, req.user, s))[need]) {
    return req.reject(403, need === 'canDraw' ? 'Você não tem permissão para sortear os times deste jogo' : 'Só o organizador do dia ou um admin pode fazer isso');
  }
  const closed = closedReason(event, s, Date.now());
  if (closed) return req.reject(409, closed);
  return { event, s };
}

// ---------------------------------------------------------------- "Cheguei"

/**
 * O jogador pode tocar "Cheguei" agora? Regra única da action e da tela.
 * @param attendance { status, present, arrivalOrder } ou null (não foi chamado)
 * @returns {{ can: boolean, hint: string|null }}
 */
export function selfCheckInRule(event, attendance, s, now = Date.now()) {
  const no = (hint) => ({ can: false, hint });
  if (attendance?.present) return no(`Você chegou em ${attendance.arrivalOrder}º`);
  if (isMatch(event) && event.status !== 'OPEN' && event.status !== 'CLOSED') return no(closedReason(event, s, now));
  if (!isMatch(event)) return no('Só jogo tem check-in');
  if (!s.selfCheckin) return no('O organizador marca quem chegou');
  if (attendance?.status !== 'CONFIRMED') return no('Você não está entre os confirmados. Fale com o organizador para entrar');
  const start = startInstant(event, s.timeZone);
  const opens = start - s.checkinMinBefore * 60_000;
  const closes = start + s.checkinMinAfter * 60_000;
  if (now < opens) return no(`O check-in abre em ${formatInstant(opens, s.timeZone)}`);
  if (now > closes) return no(`O check-in fechou em ${formatInstant(closes, s.timeZone)}. Fale com o organizador`);
  return { can: true, hint: null };
}

/** "Cheguei" (bound em MyEvents: só a própria presença). */
export async function selfCheckIn(req, attendanceId) {
  const found = await SELECT.one.from(ATTENDANCES).columns('event_ID').where({ ID: attendanceId });
  if (!found) return req.reject(404);
  const s = await settings.getAll();
  await lockEvent(found.event_ID);
  const event = await loadEvent(found.event_ID);
  const attendance = await SELECT.one.from(ATTENDANCES, attendanceId);
  const rule = selfCheckInRule(event, attendance, s);
  if (!rule.can) return req.reject(409, rule.hint);
  return { attendanceId, present: true, arrivalOrder: await recordArrival(attendance) };
}

// ---------------------------------------------------------------- organizador

/**
 * Chegou: garante a pessoa entre os confirmados (inclusão na hora, com a
 * cobrança que o confirmar geraria) e numera a chegada.
 */
async function arrive(event, attendance, s) {
  if (attendance.status !== 'CONFIRMED') {
    await UPDATE(ATTENDANCES, attendance.ID).set({
      status: 'CONFIRMED',
      position: positionOf(attendance),
      waitlistPosition: null,
      respondedAt: new Date().toISOString(),
    });
    if (attendance.status === 'WAITLIST') await closeGap(event, attendance, attendance.waitlistPosition);
    if (attendance.player_ID) {
      await chargeDropIn(event, attendance.player_ID, s);
    } else {
      const guest = await SELECT.one.from('futebol.Guests').columns('name', 'invitedBy_ID').where({ ID: attendance.guest_ID });
      await chargeGuest(event, { attendanceId: attendance.ID, hostId: guest?.invitedBy_ID, name: guest?.name }, s);
    }
  }
  return recordArrival(attendance);
}

/** Chegou (arrived = true) ou Faltou (false). */
export async function checkIn(req, attendanceId, arrived) {
  const found = await SELECT.one.from(ATTENDANCES).columns('event_ID').where({ ID: attendanceId });
  if (!found) return req.reject(404, 'Participante não encontrado');
  if (typeof arrived !== 'boolean') return req.reject(400, 'Informe se a pessoa chegou ou faltou', 'arrived');
  const { event, s } = await openForManager(req, found.event_ID);
  const attendance = await SELECT.one.from(ATTENDANCES, attendanceId);

  let arrivalOrder = null;
  if (arrived) {
    arrivalOrder = await arrive(event, attendance, s);
  } else {
    if (attendance.status !== 'CONFIRMED') return req.reject(409, 'Só quem confirmou pode ser marcado como falta');
    if (event.teamsPublished && attendance.team_ID) return req.reject(409, 'Esta pessoa já está num time publicado');
    await clearArrival(attendanceId, false);
  }
  await audit('CHECK_IN', 'Attendances', attendanceId, { event: event.ID, arrived, included: arrived && attendance.status !== 'CONFIRMED' });
  return { attendanceId, present: arrived, arrivalOrder };
}

/** Jogador do grupo que apareceu sem ter sido chamado (ex.: jogo só de mensalistas). */
export async function addArrivedPlayer(req, eventId, playerId) {
  const { event, s } = await openForManager(req, eventId);
  const player = await SELECT.one.from('futebol.Players').columns('ID', 'position').where({ ID: playerId, status: 'ACTIVE' });
  if (!player) return req.reject(400, 'Escolha um jogador ativo', 'playerId');
  let attendance = await SELECT.one.from(ATTENDANCES).where({ event_ID: eventId, player_ID: playerId });
  if (!attendance) {
    attendance = { ID: cds.utils.uuid(), event_ID: eventId, player_ID: playerId, status: 'PENDING', position: player.position };
    await INSERT.into(ATTENDANCES).entries(attendance);
  }
  const arrivalOrder = await arrive(event, attendance, s);
  await audit('CHECK_IN', 'Attendances', attendance.ID, { event: eventId, arrived: true, included: attendance.status !== 'CONFIRMED' });
  return { attendanceId: attendance.ID, present: true, arrivalOrder };
}

/**
 * Convidado que apareceu na hora. A cobrança é de quem o trouxe; "sem cobrança"
 * (hostId vazio) é só do admin, e o organizador escolhe entre os confirmados.
 */
export async function addArrivedGuest(req, eventId) {
  const { hostId } = req.data;
  await openForManager(req, eventId);
  if (!req.user.is('Admin')) {
    const host = hostId && (await SELECT.one.from(ATTENDANCES).columns('ID').where({ event_ID: eventId, player_ID: hostId, status: 'CONFIRMED' }));
    if (!host) return req.reject(400, 'Escolha quem trouxe o convidado, entre os confirmados', 'hostId');
  }
  const added = await addParticipant(req, eventId, { onSite: true });
  const attendance = await SELECT.one.from(ATTENDANCES, added.attendanceId);
  return { attendanceId: added.attendanceId, present: true, arrivalOrder: await recordArrival(attendance) };
}

// ---------------------------------------------------------------- sorteio

/**
 * Quem entra no sorteio (#30): confirmado e com check-in feito, na ordem de
 * chegada. Nenhuma outra consulta deve escolher os sorteados.
 */
export function drawPool(eventId) {
  return SELECT.from(ATTENDANCES)
    .columns('ID', 'player_ID', 'guest_ID', 'position', 'arrivalOrder')
    .where({ event_ID: eventId, status: 'CONFIRMED', present: true })
    .orderBy('arrivalOrder');
}

/**
 * Atrasado com os times já publicados: vai para o time de espera (criado se não
 * existe) ou para o mais fraco (menor força total), conforme a configuração.
 */
export async function addLatecomer(req, attendanceId) {
  const found = await SELECT.one.from(ATTENDANCES).columns('event_ID').where({ ID: attendanceId });
  if (!found) return req.reject(404, 'Participante não encontrado');
  const { event, s } = await openForManager(req, found.event_ID);
  if (!event.teamsPublished) return req.reject(409, 'Os times ainda não foram publicados: marque só a chegada');
  const attendance = await SELECT.one.from(ATTENDANCES, attendanceId);
  if (attendance.team_ID) return req.reject(409, 'Esta pessoa já está num time');

  const teams = await SELECT.from(TEAMS).where({ event_ID: event.ID }).orderBy('number');
  const playing = teams.filter((t) => !t.standby);
  let team;
  if (s.latecomerGoesTo === 'WEAKEST' && playing.length) {
    team = playing.reduce((weakest, t) => (Number(t.totalStrength ?? 0) < Number(weakest.totalStrength ?? 0) ? t : weakest));
  } else {
    team = teams.find((t) => t.standby);
    if (!team) {
      const number = Math.max(0, ...teams.map((t) => t.number ?? 0)) + 1;
      team = { ID: cds.utils.uuid(), event_ID: event.ID, number, name: 'Time de espera', color: bibColor(s.bibColors, number - 1), totalStrength: 0, avgStrength: 0, standby: true };
      await INSERT.into(TEAMS).entries(team);
    }
  }

  const arrivalOrder = await arrive(event, attendance, s);
  await UPDATE(ATTENDANCES, attendanceId).set({ team_ID: team.ID });
  await refreshTeam(team.ID, s);
  await audit('ADD_LATECOMER', 'Attendances', attendanceId, { event: event.ID, team: team.name ?? team.number });
  return { attendanceId, present: true, arrivalOrder, teamId: team.ID, teamName: team.name ?? `Time ${team.number}` };
}

// ---------------------------------------------------------------- admin

/** Designar (ou tirar, com playerId vazio) o organizador do dia. */
export async function setOrganizer(req, eventId) {
  const playerId = req.data.playerId || null;
  const event = await loadEvent(eventId);
  if (!event) return req.reject(404, 'Evento não encontrado');
  if (!isMatch(event)) return req.reject(409, 'Só jogo tem organizador do dia');
  if (['CANCELLED', 'COMPLETED'].includes(event.status)) return req.reject(409, 'O jogo já foi encerrado');
  if (playerId && !(await SELECT.one.from('futebol.Players').columns('ID').where({ ID: playerId, status: 'ACTIVE' }))) {
    return req.reject(400, 'Escolha um jogador ativo', 'playerId');
  }
  await UPDATE(EVENTS, eventId).set({ organizer_ID: playerId });
  await audit('SET_ORGANIZER', 'Events', eventId, { organizer: playerId });
}
