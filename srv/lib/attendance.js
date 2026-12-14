// Regras de presença (issue #15; seções 5.2 e 6.4): confirmar, recusar, vagas
// por posição e lista de espera com promoção automática. A diária do avulso
// (#18) nasce quando a vaga é garantida e cai se ele desistir até o prazo.
//
// evaluate() é a única fonte das regras: as actions a usam para decidir e os
// campos calculados de MyEvents a usam para mostrar, antes do clique, por que
// um botão está desabilitado. Assim a tela e o servidor nunca divergem.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { startInstant, formatInstant, formatWhen } from './time.js';
import { chargeDropIn, cancelDropIn } from './charges.js';
import { chargesPerPerson, playerTier, syncCharges } from './event-charges.js';
import { notify } from './notify.js';

const { SELECT, UPDATE } = cds.ql;
const ATTENDANCES = 'futebol.Attendances';
const EVENTS = 'futebol.Events';

export const ATTENDANCE_CRITICALITY = { PENDING: 0, CONFIRMED: 3, DECLINED: 1, WAITLIST: 2 };

/**
 * Em jogo, vagas e fila são por posição (linha/goleiro). Nos outros eventos há
 * uma fila só, e a posição não conta.
 */
const isMatch = (event) => event.category === 'MATCH';
export const positionOf = (attendance) => attendance.position ?? 'OUTFIELD';
const scopeOf = (event, attendance) => (isMatch(event) ? positionOf(attendance) : 'ALL');

/** Vagas do escopo; null = sem limite. */
function capacity(event, scope) {
  if (scope === 'GOALKEEPER') return event.goalkeeperSlots ?? 0;
  if (scope === 'OUTFIELD') return event.outfieldSlots ?? 0;
  return event.slots ?? null;
}

/**
 * Confirmados por escopo de cada evento: { [eventId]: { OUTFIELD, GOALKEEPER, ALL } }.
 * `ALL` é o total, usado na barra de vagas e nos eventos que não são jogo.
 */
export async function confirmedCounts(eventIds) {
  const out = {};
  for (const id of eventIds) out[id] = { OUTFIELD: 0, GOALKEEPER: 0, ALL: 0 };
  if (!eventIds.length) return out;
  const rows = await SELECT.from(ATTENDANCES)
    .columns('event_ID', 'position', 'count(*) as n')
    .where({ event_ID: { in: eventIds }, status: 'CONFIRMED' })
    .groupBy('event_ID', 'position');
  for (const r of rows) {
    const c = out[r.event_ID];
    c[r.position ?? 'OUTFIELD'] += Number(r.n);
    c.ALL += Number(r.n);
  }
  return out;
}

/** Total de vagas do evento (linha + goleiro no jogo); null = sem limite. */
export function totalSlots(event) {
  return isMatch(event) ? (event.outfieldSlots ?? 0) + (event.goalkeeperSlots ?? 0) : (event.slots ?? null);
}

/**
 * O que o jogador pode fazer agora.
 * @param attendance { status, position, waitlistPosition }
 * @param event { status, category, eventDate, startTime, confirmationDeadline, *Slots }
 * @param counts confirmados do evento (confirmedCounts)
 * @returns {{ confirm: null|'CONFIRMED'|'WAITLIST', confirmHint: string|null,
 *             canDecline: boolean, declineHint: string|null }}
 *   confirm = o que acontece ao clicar em "Vou" (null = não pode, e o hint diz por quê).
 */
export function evaluate(attendance, event, counts, s, now = Date.now()) {
  const closed = blockedEvent(event, s, now);
  if (closed) return { confirm: null, confirmHint: closed, canDecline: false, declineHint: closed };

  const deadline = event.confirmationDeadline ? new Date(event.confirmationDeadline).getTime() : null;
  const afterDeadline = deadline !== null && now > deadline;
  const deadlineText = deadline !== null ? formatInstant(deadline, s.timeZone) : '';

  // ---- Vou ----
  let confirm = null;
  let confirmHint = null;
  const scope = scopeOf(event, attendance);
  const max = capacity(event, scope);
  const hasSpot = max === null || (counts?.[scope] ?? 0) < max;
  const where = scope === 'GOALKEEPER' ? 'de goleiro ' : scope === 'OUTFIELD' ? 'de linha ' : '';

  if (attendance.status === 'CONFIRMED') {
    confirmHint = 'Você já confirmou presença';
  } else if (attendance.status === 'WAITLIST') {
    confirmHint = `Você está na lista de espera (posição ${attendance.waitlistPosition})`;
  } else if (event.status === 'CLOSED') {
    confirmHint = 'A lista deste evento já foi fechada';
  } else if (afterDeadline && !s.allowConfirmAfterDeadline) {
    confirmHint = `Confirmação encerrada em ${deadlineText}`;
  } else if (afterDeadline && !hasSpot) {
    confirmHint = `Prazo encerrado em ${deadlineText} e não há vagas ${where}`.trim();
  } else if (hasSpot) {
    confirm = 'CONFIRMED';
  } else if (s.autoWaitlist) {
    confirm = 'WAITLIST';
    confirmHint = `As vagas ${where}acabaram: você entra na lista de espera`;
  } else {
    confirmHint = `As vagas ${where}acabaram`;
  }

  // ---- Não vou ----
  let canDecline = attendance.status !== 'DECLINED';
  let declineHint = canDecline ? null : 'Você já avisou que não vai';
  // Desistir de uma vaga garantida depois do prazo depende da configuração.
  if (canDecline && attendance.status === 'CONFIRMED' && afterDeadline && !s.allowWithdrawAfterDeadline) {
    canDecline = false;
    declineHint = `Desistência encerrada em ${deadlineText}. Fale com o organizador`;
  }

  return { confirm, confirmHint, canDecline, declineHint };
}

/** Evento cancelado, realizado ou já começado: nada mais muda pela agenda. */
function blockedEvent(event, s, now) {
  if (event.status === 'CANCELLED') return 'Evento cancelado';
  if (event.status === 'COMPLETED') return 'O evento já aconteceu';
  if (event.status === 'DRAFT') return 'O evento ainda não foi publicado';
  if (now >= startInstant(event, s.timeZone)) return 'O evento já começou';
  return null;
}

/** Evento com a categoria do tipo, para as regras. */
export function loadEvent(eventId) {
  return SELECT.one
    .from(EVENTS)
    .columns(
      'ID', 'title', 'status', 'eventDate', 'startTime', 'location', 'confirmationDeadline',
      'outfieldSlots', 'goalkeeperSlots', 'slots', 'eventType.category as category',
      'chargeMode', 'pixKey_ID', 'paymentDeadline', 'totalCost',
    )
    .where({ ID: eventId });
}

/**
 * Trava a linha do evento até o fim da transação. Consulta separada e sem
 * junção: no Postgres, FOR UPDATE não aceita o LEFT JOIN do tipo do evento.
 */
function lockEvent(eventId) {
  return SELECT.one.from(EVENTS).columns('ID').where({ ID: eventId }).forUpdate();
}

/**
 * Confirma a presença. Corrida pela última vaga: a linha do evento é travada
 * (forUpdate) antes de contar, então duas confirmações do mesmo evento são
 * feitas uma depois da outra, na mesma transação da gravação.
 */
export async function confirm(req, attendanceId) {
  const attendance = await SELECT.one.from(ATTENDANCES, attendanceId);
  if (!attendance) return req.reject(404);
  const s = await settings.getAll();
  // Trava o evento e só então relê a presença e conta as vagas.
  await lockEvent(attendance.event_ID);
  const event = await loadEvent(attendance.event_ID);
  const current = await SELECT.one.from(ATTENDANCES, attendanceId);
  const counts = (await confirmedCounts([event.ID]))[event.ID];
  const rule = evaluate(current, event, counts, s);
  if (!rule.confirm) return req.reject(409, rule.confirmHint);

  const position = positionOf(current);
  const data = { status: rule.confirm, position, respondedAt: new Date().toISOString(), waitlistPosition: null };
  // Evento social por pessoa (#26): a faixa escolhida (ou a de jogador) define o valor.
  if (chargesPerPerson(event)) {
    const tier = await playerTier(event.ID, req.data?.priceTierId);
    if (tier?.error) return req.reject(400, tier.error, 'priceTierId');
    data.priceTier_ID = tier?.ID ?? null;
  }
  if (rule.confirm === 'WAITLIST') data.waitlistPosition = (await lastInQueue(event, current)) + 1;
  await UPDATE(ATTENDANCES, attendanceId).set(data);
  // Vaga garantida: a diária do avulso (#18) ou a cobrança do evento social (#26),
  // no nome dele (o app oferece pagar na hora).
  const charge =
    data.status !== 'CONFIRMED'
      ? null
      : chargesPerPerson(event)
        ? await syncCharges(event, current.player_ID, s)
        : await chargeDropIn(event, current.player_ID, s);
  const linked = isMatch(event) && s.suggestBarbecue ? await linkedOffer(event.ID, current.player_ID) : null;
  return {
    status: data.status,
    waitlistPosition: data.waitlistPosition,
    chargeId: charge?.ID ?? null,
    chargeAmount: charge?.amount ?? null,
    linkedAttendanceId: linked?.attendanceId ?? null,
    linkedTitle: linked?.title ?? null,
    linkedAmount: linked?.amount ?? null,
    linkedConfirmed: linked?.confirmed ?? null,
  };
}

/**
 * Evento social aberto vinculado ao jogo (o churrasco do dia, #25) em que o
 * jogador ainda não respondeu: o app oferece "Bora pro churrasco?". O valor é
 * o da faixa de jogador (a primeira que não é de convidado), se for por pessoa.
 */
async function linkedOffer(gameId, playerId) {
  const offer = await SELECT.one
    .from(ATTENDANCES)
    .columns('ID', 'event_ID', 'event.title as title', 'event.chargeMode as chargeMode')
    .where({ player_ID: playerId, status: 'PENDING', 'event.linkedGame_ID': gameId, 'event.status': 'OPEN' })
    .orderBy('event.startTime');
  if (!offer) return null;
  const price =
    offer.chargeMode === 'PER_PERSON'
      ? await SELECT.one.from('futebol.EventPrices').columns('amount').where({ event_ID: offer.event_ID, forGuest: false }).orderBy('sortOrder')
      : null;
  const counts = (await confirmedCounts([offer.event_ID]))[offer.event_ID];
  return { attendanceId: offer.ID, title: offer.title, amount: price?.amount ?? null, confirmed: counts?.ALL ?? 0 };
}

/** Recusa (ou desiste). Se liberou uma vaga, promove o 1º da fila e avisa. */
export async function decline(req, attendanceId) {
  const attendance = await SELECT.one.from(ATTENDANCES, attendanceId);
  if (!attendance) return req.reject(404);
  const s = await settings.getAll();
  await lockEvent(attendance.event_ID);
  const event = await loadEvent(attendance.event_ID);
  const current = await SELECT.one.from(ATTENDANCES, attendanceId);
  const counts = (await confirmedCounts([event.ID]))[event.ID];
  const rule = evaluate(current, event, counts, s);
  if (!rule.canDecline) return req.reject(409, rule.declineHint);

  await UPDATE(ATTENDANCES, attendanceId).set({
    status: 'DECLINED',
    respondedAt: new Date().toISOString(),
    waitlistPosition: null,
  });
  if (current.status === 'CONFIRMED') {
    await cancelDropIn(event, current.player_ID);
    // Social por pessoa: a cobrança em aberto cai junto (a já paga fica com o admin).
    await syncCharges(event, current.player_ID, s);
  }

  let promoted = null;
  if (current.status === 'WAITLIST') {
    await closeGap(event, current, current.waitlistPosition);
  } else if (current.status === 'CONFIRMED' && s.autoWaitlist) {
    promoted = await promoteFirst(event, current, s);
  }
  return { status: 'DECLINED', waitlistPosition: null, promoted: !!promoted, chargeId: null, chargeAmount: null };
}

/** Promove o 1º da fila do mesmo escopo (posição, no jogo), se houver vaga. */
async function promoteFirst(event, freed, s) {
  const scope = scopeOf(event, freed);
  const counts = (await confirmedCounts([event.ID]))[event.ID];
  const max = capacity(event, scope);
  if (max !== null && counts[scope] >= max) return null; // o admin reduziu as vagas

  const first = await SELECT.one
    .from(ATTENDANCES)
    .where({ event_ID: event.ID, status: 'WAITLIST', ...scopeFilter(event, freed) })
    .orderBy('waitlistPosition', 'createdAt');
  if (!first) return null;

  await UPDATE(ATTENDANCES, first.ID).set({ status: 'CONFIRMED', waitlistPosition: null });
  await closeGap(event, first, first.waitlistPosition);
  if (first.player_ID) {
    const when = formatWhen(event, s.timeZone);
    await notify(first.player_ID, 'PROMOTED_FROM_WAITLIST', {
      title: `Abriu vaga: ${event.title}`,
      text: `Você saiu da lista de espera e está confirmado para ${when}${event.location ? ` (${event.location})` : ''}. Se não puder ir, avise no app.`,
      link: `#/agenda/${event.ID}`,
      vars: { titulo: event.title, data: when, local: event.location },
    });
    if (chargesPerPerson(event)) await syncCharges(event, first.player_ID, s);
    else await chargeDropIn(event, first.player_ID, s);
  }
  return first;
}

// Quem entra na fila ou confirma tem a posição gravada (confirm), então a fila
// do jogo filtra direto pela posição.
function scopeFilter(event, attendance) {
  return isMatch(event) ? { position: positionOf(attendance) } : {};
}

async function lastInQueue(event, attendance) {
  const row = await SELECT.one
    .from(ATTENDANCES)
    .columns('max(waitlistPosition) as last')
    .where({ event_ID: event.ID, status: 'WAITLIST', ...scopeFilter(event, attendance) });
  return Number(row?.last ?? 0);
}

/** Quem estava atrás de quem saiu da fila sobe uma posição. */
async function closeGap(event, attendance, position) {
  if (!position) return;
  await UPDATE(ATTENDANCES)
    .set({ waitlistPosition: { '-=': 1 } })
    .where({ event_ID: event.ID, status: 'WAITLIST', waitlistPosition: { '>': position }, ...scopeFilter(event, attendance) });
}
