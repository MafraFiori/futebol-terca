// Situação do jogador (issue #35; seção 7.0, Inadimplência e Faltas). Tudo vem
// desligado: sem ligar nas configurações, nada aqui bloqueia nem cobra.
//
// - Inadimplência: cobrança pendente ou rejeitada, vencida há mais de
//   blockGraceDays e somando blockMinAmount ou mais, impede confirmar (jogo
//   sempre; evento social e votação, se ligados).
// - Multa por atraso: uma por cobrança, só para vencimentos a partir do dia em
//   que a multa foi ligada (Settings.lateFeeSince). Multa não gera multa.
// - Faltas: confirmou e não fez check-in, ou desistiu depois do limite. Cada jogo
//   é conferido uma vez (Events.absencesCheckedAt), no dia seguinte.
//
// applyLateFees() e processAbsences() são chamadas pelo job diário (#36).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { notify } from './notify.js';
import { addDays, formatWhen, localDate, startInstant } from './time.js';
import { createCharge, money, notifyNewCharge } from './charges.js';
import { leave, loadEvent, lockEvent } from './attendance.js';

const { SELECT, UPDATE } = cds.ql;
const CHARGES = 'futebol.Charges';
const PLAYERS = 'futebol.Players';
const ATTENDANCES = 'futebol.Attendances';
const EVENTS = 'futebol.Events';
const UNPAID = ['PENDING', 'REJECTED'];
const brDate = (iso) => iso.split('-').reverse().join('/');

// ---------------------------------------------------------------- inadimplência

/**
 * Cobranças vencidas por jogador: Map player_ID → { amount, charges, oldest }.
 * @param graceDays dias depois do vencimento que ainda não contam
 */
export async function overdueByPlayer(s, { graceDays = 0, playerId = null } = {}, now = new Date()) {
  const before = addDays(localDate(now, s.timeZone), -graceDays);
  const rows = await SELECT.from(CHARGES)
    .columns('player_ID', 'sum(amount) as amount', 'count(*) as charges', 'min(dueDate) as oldest')
    .where({ status: { in: UNPAID }, dueDate: { '<': before }, ...(playerId && { player_ID: playerId }) })
    .groupBy('player_ID');
  return new Map(rows.map((r) => [r.player_ID, { amount: Number(r.amount), charges: Number(r.charges), oldest: r.oldest }]));
}

/**
 * O que impede o jogador agora, para evaluate() (attendance.js) e a votação.
 * @returns {{ delinquent: { amount }|null, suspendedUntil: string|null }}
 */
export async function standingOf(playerId, s) {
  const standing = { delinquent: null, suspendedUntil: null };
  if (!playerId) return standing;
  if (s.blockDelinquent) {
    const debt = (await overdueByPlayer(s, { graceDays: s.blockGraceDays, playerId })).get(playerId);
    if (debt && debt.amount >= Number(s.blockMinAmount)) standing.delinquent = debt;
  }
  const player = await SELECT.one.from(PLAYERS).columns('suspendedUntil').where({ ID: playerId });
  standing.suspendedUntil = player?.suspendedUntil ?? null;
  return standing;
}

/** Por que a votação está bloqueada para o jogador (ou null). */
export async function votingBlock(playerId, s) {
  if (!s.blockDelinquent || !s.blockVoting) return null;
  const { delinquent } = await standingOf(playerId, s);
  return delinquent ? `Regularize suas pendências para votar (${money(delinquent.amount)} em atraso)` : null;
}

/** Pendências visíveis para o grupo: só com o parâmetro ligado. */
export async function groupPending() {
  const s = await settings.getAll();
  if (!s.showGroupPendingCharges) return [];
  const overdue = await overdueByPlayer(s);
  if (!overdue.size) return [];
  const players = await SELECT.from(PLAYERS).columns('ID', 'fullName', 'nickname').where({ ID: { in: [...overdue.keys()] }, status: 'ACTIVE' });
  return players
    .map((p) => ({ player_ID: p.ID, name: p.nickname || p.fullName, ...overdue.get(p.ID) }))
    .sort((a, b) => b.amount - a.amount);
}

// ---------------------------------------------------------------- multa por atraso

/** Multas em aberto de cobranças que deixaram de valer caem junto. */
export async function cancelPenalties(chargeId) {
  const cancelled = chargeId
    ? [chargeId]
    : (await SELECT.from(CHARGES).columns('penaltyFor_ID').where({ penaltyFor_ID: { '!=': null }, status: { in: UNPAID }, 'penaltyFor.status': 'CANCELLED' })).map((c) => c.penaltyFor_ID);
  if (!cancelled.length) return 0;
  return UPDATE(CHARGES).set({ status: 'CANCELLED' }).where({ penaltyFor_ID: { in: cancelled }, status: { in: UNPAID } });
}

/** Multa de cada cobrança vencida que ainda não tem uma. @returns quantas criou */
export async function applyLateFees(now = new Date()) {
  await cancelPenalties();
  // Trava as configurações: duas execuções juntas não multam duas vezes.
  await SELECT.one.from(settings.ENTITY).columns('ID').where({ ID: 1 }).forUpdate();
  const s = await settings.getAll();
  if (!s.lateFee || !s.lateFeeSince || !(Number(s.lateFeeAmount) > 0)) return 0;
  const today = localDate(now, s.timeZone);
  const overdue = await SELECT.from(CHARGES)
    .columns('ID', 'player_ID', 'description', 'amount', 'dueDate', 'event_ID', 'pixKey_ID')
    .where({ status: { in: UNPAID }, dueDate: { '<': today }, penaltyFor_ID: null })
    .and({ dueDate: { '>=': s.lateFeeSince } });
  if (!overdue.length) return 0;
  // Multa cancelada pelo admin também conta: ele perdoou, não volta.
  const fined = new Set(
    (await SELECT.from(CHARGES).columns('penaltyFor_ID').where({ penaltyFor_ID: { in: overdue.map((c) => c.ID) } })).map((c) => c.penaltyFor_ID),
  );
  let created = 0;
  for (const c of overdue) {
    if (fined.has(c.ID)) continue;
    const amount = s.lateFeeType === 'P' ? Math.round(Number(c.amount) * Number(s.lateFeeAmount)) / 100 : Number(s.lateFeeAmount);
    if (amount < 0.01) continue;
    const penalty = await createCharge({
      player_ID: c.player_ID,
      chargeType: 'OTHER',
      penaltyFor_ID: c.ID,
      event_ID: c.event_ID,
      description: `Multa por atraso: ${c.description ?? 'cobrança'}`.slice(0, 120),
      amount: amount.toFixed(2),
      dueDate: addDays(today, s.paymentDeadlineDays),
      pixKey_ID: c.pixKey_ID,
    });
    await notifyNewCharge(
      c.player_ID,
      penalty,
      `${c.description ?? 'Sua cobrança'} venceu em ${brDate(c.dueDate)} e gerou multa de ${money(amount)}, que vence em ${brDate(penalty.dueDate)}.`,
    );
    created++;
  }
  return created;
}

// ---------------------------------------------------------------- faltas

/** Desistir agora conta como falta? (evaluate() avisa; decline() grava.) */
export function isLateWithdrawal(event, s, now = Date.now()) {
  return !!s.trackAbsences && event.category === 'MATCH' && now > startInstant(event, s.timeZone) - s.withdrawWithoutAbsenceHours * 3600_000;
}

/**
 * Confere os jogos que já passaram. Jogo sem nenhum check-in não gera falta por
 * ausência: ninguém marcou a chegada, então não dá para saber quem faltou. Com
 * as faltas desligadas o jogo é só carimbado, para ligar depois não ser retroativo.
 * @returns quantas faltas registrou
 */
export async function processAbsences(now = new Date()) {
  const s = await settings.getAll();
  const today = localDate(now, s.timeZone);
  const events = await SELECT.from(EVENTS)
    .columns('ID')
    .where({ absencesCheckedAt: null, 'eventType.category': 'MATCH', status: { in: ['OPEN', 'CLOSED', 'COMPLETED'] }, eventDate: { '<': today } })
    .orderBy('eventDate');
  let total = 0;
  for (const { ID } of events) {
    const changed = await UPDATE(EVENTS).set({ absencesCheckedAt: now.toISOString() }).where({ ID, absencesCheckedAt: null });
    if (!changed || !s.trackAbsences) continue;
    const event = await loadEvent(ID);
    const people = await SELECT.from(ATTENDANCES)
      .columns('ID', 'player_ID', 'status', 'present', 'lateWithdrawal')
      .where({ event_ID: ID, player_ID: { '!=': null } });
    const checkedIn = people.some((p) => p.present);
    const absent = people.filter((p) => (p.status === 'CONFIRMED' && checkedIn && !p.present) || (p.status === 'DECLINED' && p.lateWithdrawal));
    for (const attendance of absent) await recordAbsence(event, attendance, s, today);
    total += absent.length;
  }
  return total;
}

async function recordAbsence(event, attendance, s, today) {
  const { player_ID: playerId } = attendance;
  await UPDATE(ATTENDANCES, attendance.ID).set({ absence: true });
  const player = await SELECT.one.from(PLAYERS).columns('absences').where({ ID: playerId });
  let absences = (player?.absences ?? 0) + 1;
  const when = formatWhen(event, s.timeZone);
  const why = attendance.status === 'DECLINED' ? 'você desistiu em cima da hora' : 'você confirmou e não foi';
  const notes = [`Falta em ${event.title} (${when}): ${why}.`];

  let suspendedUntil = null;
  if (s.suspendForAbsences) {
    if (absences >= s.absencesToSuspend) {
      suspendedUntil = await suspensionEnd(s.suspensionGames, today, event.eventDate);
      absences -= s.absencesToSuspend; // a contagem recomeça depois da suspensão
      notes.push(`Você está suspenso dos jogos até ${brDate(suspendedUntil)}.`);
    } else {
      notes.push(`São ${absences} de ${s.absencesToSuspend} para a suspensão.`);
    }
  }
  await UPDATE(PLAYERS, playerId).set({ absences, ...(suspendedUntil && { suspendedUntil }) });
  if (suspendedUntil) await leaveGamesUntil(playerId, suspendedUntil, today, s);

  if (s.absenceFee && Number(s.absenceFeeAmount) > 0) {
    const charge = await createCharge({
      player_ID: playerId,
      chargeType: 'OTHER',
      event_ID: event.ID,
      attendance_ID: attendance.ID,
      description: `Multa por falta: ${event.title} ${brDate(event.eventDate).slice(0, 5)}`.slice(0, 120),
      amount: s.absenceFeeAmount,
      dueDate: addDays(today, s.paymentDeadlineDays),
      pixKey_ID: event.pixKey_ID ?? s.gameFeePix_ID ?? null,
    });
    notes.push(`A multa é de ${money(charge.amount)} e vence em ${brDate(charge.dueDate)}.`);
  }
  await notify(playerId, 'ABSENCE', {
    title: `Falta registrada: ${event.title}`,
    text: notes.join(' '),
    link: `#/agenda/${event.ID}`,
    vars: { titulo: event.title, data: when, motivo: notes.slice(1).join(' ') },
  });
  await audit('RECORD_ABSENCE', 'Players', playerId, { event: event.ID, absences, suspendedUntil });
}

/** Data do N-ésimo próximo jogo; sem tantos jogos marcados, conta semanas. */
async function suspensionEnd(games, today, eventDate) {
  const next = await SELECT.from(EVENTS)
    .columns('eventDate')
    .where({ 'eventType.category': 'MATCH', status: { in: ['DRAFT', 'OPEN', 'CLOSED'] }, eventDate: { '>=': today } })
    .orderBy('eventDate')
    .limit(games);
  if (next.length >= games) return next.at(-1).eventDate;
  return addDays(next.at(-1)?.eventDate ?? eventDate, 7 * (games - next.length));
}

/** Suspenso sai dos jogos em que já estava confirmado ou na fila. */
async function leaveGamesUntil(playerId, until, today, s) {
  const rows = await SELECT.from(ATTENDANCES)
    .columns('ID', 'event_ID')
    .where({
      player_ID: playerId, status: { in: ['CONFIRMED', 'WAITLIST'] }, 'event.eventType.category': 'MATCH',
      'event.status': { in: ['OPEN', 'CLOSED'] }, 'event.eventDate': { between: today, and: until },
    });
  for (const row of rows) {
    await lockEvent(row.event_ID);
    await leave(await loadEvent(row.event_ID), await SELECT.one.from(ATTENDANCES, row.ID), s);
  }
}

/**
 * Abonar (admin): tira a última falta, a multa dela em aberto e a suspensão que
 * estiver valendo.
 */
export async function excuseAbsence(req, playerId) {
  const player = await SELECT.one.from(PLAYERS).columns('ID', 'absences', 'suspendedUntil').where({ ID: playerId });
  if (!player) return req.reject(404, 'Jogador não encontrado');
  const last = await SELECT.one
    .from(ATTENDANCES)
    .columns('ID', 'event.title as title')
    .where({ player_ID: playerId, absence: true })
    .orderBy('event.eventDate desc');
  if (!last) return req.reject(409, 'Este jogador não tem falta para abonar');

  const s = await settings.getAll();
  const suspended = !!player.suspendedUntil && player.suspendedUntil >= localDate(new Date(), s.timeZone);
  // A suspensão zerou a contagem: devolve as faltas que a causaram, menos a abonada.
  const before = (player.absences ?? 0) + (suspended ? s.absencesToSuspend : 0);
  const absences = Math.max(0, before - 1);
  await UPDATE(ATTENDANCES, last.ID).set({ absence: false });
  await UPDATE(PLAYERS, playerId).set({ absences, suspendedUntil: suspended ? null : player.suspendedUntil });
  await UPDATE(CHARGES).set({ status: 'CANCELLED' }).where({ attendance_ID: last.ID, chargeType: 'OTHER', status: { in: UNPAID } });
  await audit('EXCUSE_ABSENCE', 'Players', playerId, { attendance: last.ID, absences: { old: player.absences, new: absences }, suspensionLifted: suspended });
  return { absences, title: last.title };
}
