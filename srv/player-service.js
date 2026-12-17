// Handlers do PlayerService: agenda e presença (issue #15), cobranças (#18) e votação (#22).
// As regras ficam em srv/lib/attendance.js; aqui só a ligação com o serviço.
import cds from '@sap/cds';
import * as settings from './lib/settings.js';
import { register as registerFixedValues } from './lib/fixed-values.js';
import { register as registerProfile } from './lib/profile.js';
import { addMeFigures, readMatchRatings } from './lib/me.js';
import { startInstant, localDate } from './lib/time.js';
import { CHARGE_CRITICALITY, informPayment } from './lib/charges.js';
import { chargePix } from './lib/pix.js';
import { priceInfo } from './lib/event-charges.js';
import { isOpen, updateBallotItem, submitVotes } from './lib/voting.js';
import {
  gameDayAccess, visibleGames, todaysGame, isGameDay, selfCheckInRule, selfCheckIn, checkIn, addArrivedPlayer, addArrivedGuest, addLatecomer,
} from './lib/game-day.js';
import { drawFigures, drawTeams, publishTeams, swapPlayers, visibleTeamEvents } from './lib/team-draw.js';
import {
  addGoalFigures, addPostGameFigures, addPostGamePeopleFigures, confirmGoal, correctGoal, disputeGoal, lastGame, recordGoal, removeGoal,
} from './lib/goals.js';
import { register as registerRankings } from './lib/rankings.js';
import { groupPending, standingOf, votingBlock } from './lib/standing.js';
import { sendFeedback } from './lib/feedback.js';
import { addGuest, removeGuest, guestRule, guestRulesText } from './lib/guests.js';
import {
  ATTENDANCE_CRITICALITY,
  confirmedCounts,
  totalSlots,
  evaluate,
  confirm,
  decline,
} from './lib/attendance.js';

const { SELECT, UPDATE } = cds.ql;

// Campos calculados da agenda: só são montados se a tela pediu algum deles.
const FIGURES = [
  'statusCriticality', 'confirmedCount', 'outfieldConfirmed', 'goalkeeperConfirmed', 'totalSlots', 'spotsLeft', 'slotsPercent',
  'startsAt', 'canConfirm', 'confirmGoesToWaitlist', 'confirmHint', 'canDecline', 'declineHint', 'paymentBlocked', 'priceInfo',
  'guestsLeft', 'guestHint', 'guestRules', 'myGuests', 'isGameDay',
];

export default class PlayerService extends cds.ApplicationService {
  init() {
    const { Me, MyEvents, MyGuests, MyCharges, EventAttendees, MyBallots, BallotItems, MyNotifications, GameDays, GameDayPeople, GameDayPlayers, GameDayTeams, GameDayTeamMembers, PostGames, PostGamePeople, GameGoals } = this.entities;

    registerFixedValues(this);
    registerRankings(this); // #33
    registerProfile(this); // #45
    this.on('READ', 'GroupPendingCharges', groupPending); // #35

    this.after('READ', Me, addMeFigures);
    this.on('READ', 'MyMatchRatings', readMatchRatings); // #46

    this.after('READ', MyEvents, addAgendaFigures);
    this.on('confirm', MyEvents, (req) => confirm(req, keyOf(req)));
    this.on('decline', MyEvents, (req) => decline(req, keyOf(req)));

    // Convidados (#27): regras em srv/lib/guests.js.
    this.on('addGuest', addGuest);
    this.on('removeGuest', MyGuests, (req) => removeGuest(req, keyOf(req), req.user.id));
    this.after('READ', MyGuests, (result) => {
      for (const row of [result].flat()) {
        if (row && 'status' in row) row.statusCriticality = ATTENDANCE_CRITICALITY[row.status] ?? 0;
      }
    });

    // Dia do jogo (#29): regras e permissões em srv/lib/game-day.js.
    this.on('selfCheckIn', MyEvents, (req) => selfCheckIn(req, keyOf(req)));
    this.on('checkIn', (req) => checkIn(req, req.data.attendanceId, req.data.arrived));
    this.on('addArrivedPlayer', (req) => addArrivedPlayer(req, req.data.eventId, req.data.playerId));
    this.on('addArrivedGuest', (req) => addArrivedGuest(req, req.data.eventId));
    this.on('addLatecomer', (req) => addLatecomer(req, req.data.attendanceId));
    this.on('drawTeams', (req) => drawTeams(req, req.data.eventId)); // #30
    // Revisar e publicar (#31).
    this.on('swapPlayers', (req) => swapPlayers(req, req.data.attendanceA, req.data.attendanceB));
    this.on('publishTeams', (req) => publishTeams(req, req.data.eventId));
    this.on('todaysGame', async (req) => ({ eventId: await todaysGame(req.user) }));
    this.before('READ', [GameDayTeams, GameDayTeamMembers], async (req) => {
      const events = await visibleTeamEvents(req.user);
      if (events) req.query.where({ eventId: { in: events } });
    });
    this.before('READ', GameDays, async (req) => {
      const { seen } = await visibleGames(req.user, await settings.getAll());
      if (seen) req.query.where({ ID: { in: seen } });
    });
    this.after('READ', GameDays, addGameDayFigures);
    this.before('READ', GameDayPeople, async (req) => {
      const { seen, managed } = await visibleGames(req.user, await settings.getAll());
      if (!seen) return;
      // IDs em vez de `or` no filtro: o que não é visível nunca entra na consulta.
      const rows = await SELECT.from('futebol.Attendances').columns('ID', 'event_ID', 'status').where({ event_ID: { in: seen } });
      const ids = rows.filter((a) => managed.includes(a.event_ID) || ['CONFIRMED', 'WAITLIST'].includes(a.status)).map((a) => a.ID);
      req.query.where({ ID: { in: ids } });
    });
    this.before('READ', GameDayPlayers, async (req) => {
      const { managed } = await visibleGames(req.user, await settings.getAll());
      if (managed && !managed.length) return req.reject(403, 'Só o organizador do dia ou um admin pode ver esta lista');
    });

    this.after('READ', MyCharges, addChargeFigures);
    this.on('informPayment', MyCharges, (req) => informPayment(req, keyOf(req)));

    // Só os eventos para os quais o próprio jogador foi chamado.
    this.before('READ', EventAttendees, (req) => {
      req.query.where({
        eventId: { in: SELECT('event_ID').from('futebol.Attendances').where({ player_ID: req.user.id }) },
      });
      // Confirmados primeiro, depois a fila na ordem (CONFIRMED < WAITLIST). Sem
      // $orderby o CAP ordena só pela chave (paginação): essa dá lugar à nossa.
      const orderBy = req.query.SELECT.orderBy;
      if (!orderBy || orderBy.every((o) => o.ref?.at(-1) === 'ID')) {
        req.query.SELECT.orderBy = ['status', 'waitlistPosition', 'playerName', 'ID'].map((name) => ({ ref: [name], sort: 'asc' }));
      }
    });
    this.after('READ', EventAttendees, (result) => {
      for (const row of [result].flat()) {
        if (row && 'status' in row) row.statusCriticality = ATTENDANCE_CRITICALITY[row.status] ?? 0;
      }
    });

    // Votação (#22): regras em srv/lib/voting.js; erro com status vira resposta.
    const guarded = (fn) => async (req) => {
      try {
        return await fn(req);
      } catch (err) {
        if (err.status) return req.reject(err.status, err.message, err.target);
        throw err;
      }
    };
    this.after('READ', MyBallots, async (result, req) => {
      const blocked = await votingBlock(req.user.id, await settings.getAll());
      for (const row of [result].flat()) {
        if (!row) continue;
        if ('votingOpenUntil' in row) row.isOpen = isOpen(row);
        row.blockedHint = blocked;
      }
    });
    this.on('UPDATE', BallotItems, guarded(async (req) => {
      await updateBallotItem(keyOf(req), req.user.id, req.data);
      return this.run(SELECT.one.from(BallotItems, keyOf(req)));
    }));
    this.on('submitVotes', guarded((req) => submitVotes(req.data.ballotId, req.user.id)));

    // Gols e assistências (#32): regras em srv/lib/goals.js.
    this.before('READ', [PostGames, PostGamePeople, GameGoals], async (req) => {
      const { seen } = await visibleGames(req.user, await settings.getAll());
      if (seen) req.query.where({ [req.target === PostGames ? 'ID' : 'eventId']: { in: seen } });
    });
    this.after('READ', PostGames, addPostGameFigures);
    this.after('READ', PostGamePeople, addPostGamePeopleFigures);
    this.after('READ', GameGoals, addGoalFigures);
    this.on('recordGoal', recordGoal);
    this.on('removeGoal', removeGoal);
    this.on('confirmGoal', confirmGoal);
    this.on('disputeGoal', disputeGoal);
    this.on('correctGoal', correctGoal);
    this.on('lastGame', async (req) => ({ eventId: await lastGame(req.user) }));

    // Notificações (#23): o @restrict já limita ao dono; o where repete por segurança.
    this.on('markAsRead', MyNotifications, async (req) => {
      await UPDATE('futebol.Notifications').set({ isRead: true }).where({ ID: keyOf(req), player_ID: req.user.id });
    });
    this.on('sendFeedback', sendFeedback); // #38
    this.on('markAllAsRead', (req) =>
      UPDATE('futebol.Notifications').set({ isRead: true }).where({ player_ID: req.user.id, isRead: false }),
    );

    return super.init();
  }
}

/** O que a pessoa pode fazer em cada jogo, a chegada dela e as contagens (#29). */
async function addGameDayFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const s = await settings.getAll();
  const ids = rows.map((r) => r.ID);
  const events = await SELECT.from('futebol.Events')
    .columns('ID', 'status', 'eventDate', 'startTime', 'organizer_ID', 'eventType.category as category')
    .where({ ID: { in: ids } });
  const people = await SELECT.from('futebol.Attendances')
    .columns('ID', 'event_ID', 'player_ID', 'status', 'present', 'arrivalOrder')
    .where({ event_ID: { in: ids } });
  const draws = await drawFigures(ids);
  for (const row of rows) {
    const event = events.find((e) => e.ID === row.ID);
    const all = people.filter((p) => p.event_ID === row.ID);
    const mine = all.find((p) => p.player_ID === req.user.id) ?? null;
    const rule = selfCheckInRule(event, mine, s);
    const confirmed = all.filter((p) => p.status === 'CONFIRMED');
    Object.assign(row, await gameDayAccess(event, req.user, s), {
      myAttendanceId: mine?.ID ?? null,
      myPresent: mine?.present ?? null,
      myArrivalOrder: mine?.arrivalOrder ?? null,
      canSelfCheckIn: rule.can,
      selfCheckInHint: rule.hint,
      presentCount: confirmed.filter((p) => p.present).length,
      confirmedCount: confirmed.length,
      ...draws.get(row.ID),
    });
  }
}

const CHARGE_FIGURES = ['statusCriticality', 'overdue', 'payable', 'hasReceipt', 'pixCopyPaste', 'qrCodeUrl', 'txid'];

/**
 * Cor do status e "vencida" (pendente ou rejeitada com vencimento antes de hoje,
 * no fuso do grupo). Status e vencimento vêm do banco pelo ID, sem depender do
 * $select da tela.
 */
async function addChargeFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const columns = req.query.SELECT.columns;
  const wanted = !columns || columns.some((c) => c === '*' || CHARGE_FIGURES.includes(c.ref?.at(-1)));
  if (!wanted) return;

  const today = localDate(new Date(), await settings.get('timeZone'));
  const charges = await SELECT.from('futebol.Charges')
    .columns('ID', 'status', 'dueDate', 'receiptMimeType', 'amount', 'pixKey_ID', 'pixCopyPaste')
    .where({ ID: { in: rows.map((r) => r.ID) } });
  const byId = new Map(charges.map((c) => [c.ID, c]));
  for (const row of rows) {
    const c = byId.get(row.ID);
    if (!c) continue;
    row.statusCriticality = CHARGE_CRITICALITY[c.status] ?? 0;
    const payable = ['PENDING', 'REJECTED'].includes(c.status);
    row.overdue = payable && !!c.dueDate && c.dueDate < today;
    row.payable = payable;
    row.hasReceipt = !!c.receiptMimeType;
    // Cobrança sem o código gravado (criada à mão ou antes da #18): calcula na
    // hora, igual ao que a rota do QR grava no primeiro pedido (srv/lib/pix.js).
    if (payable && !c.pixCopyPaste && c.pixKey_ID && ('pixCopyPaste' in row || 'qrCodeUrl' in row)) {
      const pix = await chargePix(c);
      if (pix) for (const field of ['pixCopyPaste', 'qrCodeUrl', 'txid']) if (field in row) row[field] = pix[field];
    }
  }
}

function keyOf(req) {
  const key = req.params.at(-1);
  return key?.ID ?? key;
}

/**
 * Vagas, "posso confirmar?" e o motivo de não poder, por linha. Busca no banco
 * o que precisa (presença + evento) pelo ID, sem depender do $select da tela.
 */
async function addAgendaFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const columns = req.query.SELECT.columns;
  const wanted = !columns || columns.some((c) => c === '*' || FIGURES.includes(c.ref?.at(-1)));
  if (!wanted) return;

  const attendances = await SELECT.from('futebol.Attendances')
    .columns(
      'ID', 'status', 'position', 'waitlistPosition', 'event.ID as eventId', 'event.title as title',
      'event.status as eventStatus', 'event.eventDate as eventDate', 'event.startTime as startTime',
      'event.confirmationDeadline as confirmationDeadline', 'event.outfieldSlots as outfieldSlots',
      'event.goalkeeperSlots as goalkeeperSlots', 'event.slots as slots',
      'event.eventType.category as category', 'event.chargeMode as chargeMode', 'event.paymentTiming as paymentTiming', 'event.totalCost as totalCost',
      'event.splitAmount as splitAmount', 'event.maxGuests as maxGuests', 'player_ID',
    )
    .where({ ID: { in: rows.map((r) => r.ID) } });
  // Convidados do jogador em cada evento (#27), para o "+ Levar convidado".
  const guests = attendances.length
    ? await SELECT.from('futebol.Attendances')
        .columns('event_ID', 'count(*) as n')
        .where({
          event_ID: { in: attendances.map((a) => a.eventId) },
          status: { in: ['CONFIRMED', 'WAITLIST'] },
          'guest.invitedBy_ID': req.user.id,
        })
        .groupBy('event_ID')
    : [];
  const guestCount = new Map(guests.map((g) => [g.event_ID, Number(g.n)]));
  // Faixas dos eventos sociais por pessoa (#26), para o resumo do valor.
  const perPerson = attendances.filter((a) => a.category === 'SOCIAL' && a.chargeMode === 'PER_PERSON').map((a) => a.eventId);
  const tiers = perPerson.length
    ? await SELECT.from('futebol.EventPrices').columns('event_ID', 'description', 'amount').where({ event_ID: { in: perPerson } }).orderBy('sortOrder')
    : [];
  const byId = new Map(attendances.map((a) => [a.ID, a]));
  const counts = await confirmedCounts([...new Set(attendances.map((a) => a.eventId))]);
  const s = await settings.getAll();
  const now = Date.now();
  const standing = await standingOf(req.user.id, s); // só o próprio jogador lê MyEvents

  for (const row of rows) {
    const a = byId.get(row.ID);
    if (!a) continue;
    const event = { ...a, ID: a.eventId, status: a.eventStatus };
    const c = counts[a.eventId];
    const total = totalSlots(event);
    const rule = evaluate(a, event, c, s, now, standing);

    row.statusCriticality = ATTENDANCE_CRITICALITY[a.status] ?? 0;
    row.confirmedCount = c.ALL;
    row.outfieldConfirmed = c.OUTFIELD;
    row.goalkeeperConfirmed = c.GOALKEEPER;
    row.totalSlots = total;
    row.spotsLeft = total === null ? null : Math.max(total - c.ALL, 0);
    row.slotsPercent = total ? Math.min(Math.round((c.ALL / total) * 100), 100) : 0;
    row.startsAt = new Date(startInstant(event, s.timeZone)).toISOString();
    row.canConfirm = !!rule.confirm;
    row.confirmGoesToWaitlist = rule.confirm === 'WAITLIST';
    row.confirmHint = rule.confirmHint;
    row.paymentBlocked = !!rule.paymentBlocked;
    row.canDecline = rule.canDecline;
    row.declineHint = rule.declineHint;
    row.priceInfo = priceInfo(event, c.ALL, tiers.filter((t) => t.event_ID === a.eventId));
    row.isGameDay = isGameDay(event, s, now);
    const used = guestCount.get(a.eventId) ?? 0;
    const guest = guestRule(event, a, used, s, now);
    row.myGuests = used;
    row.guestsLeft = guest.left;
    row.guestHint = guest.hint;
    row.guestRules = guest.max ? guestRulesText(event, s) : null;
  }
}
