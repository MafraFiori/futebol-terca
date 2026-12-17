// Convidados (issue #27; seções 5.2 e 6.4): o jogador leva gente de fora para o
// jogo e/ou o evento social, e o admin inclui participantes direto no evento.
//
// - Até `maxGuests` do evento por jogador (o evento copia o máximo da
//   configuração ou do tipo ao ser criado; 0 = não aceita convidados), com os
//   switches "convidados no jogo / no churrasco" da configuração.
// - Só leva convidado quem confirmou presença: a cobrança sai no nome dele.
// - "Convidado só garante vaga após o prazo": num evento com vagas limitadas,
//   o convidado entra na lista de espera e só é promovido depois do prazo
//   (jogadores do grupo têm prioridade; ver promoteFirst em attendance.js).
// - Cobrança no nome de quem convidou quando a vaga é garantida: a diária do
//   convidado no jogo (charges.js) ou a faixa de convidado no evento social
//   por pessoa (syncCharges). No rateio, ele entra na divisão ao fechar a lista.
// - Convidado não tem login: não vota nem é votado (voting.js só olha player_ID).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { clearArrival } from './arrivals.js';
import { cancelGuestGame } from './charges.js';
import { chargesPerPerson, guestTier, syncCharges } from './event-charges.js';
import {
  isMatch,
  scopeOf,
  capacity,
  confirmedCounts,
  evaluate,
  blockedEvent,
  loadEvent,
  lockEvent,
  guestsWait,
  totalSlots,
  promoteFirst,
  chargeGuest,
  lastInQueue,
  closeGap,
} from './attendance.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const ATTENDANCES = 'futebol.Attendances';
const GUESTS = 'futebol.Guests';
const ACTIVE = ['CONFIRMED', 'WAITLIST'];
const POSITIONS = ['OUTFIELD', 'GOALKEEPER'];

/**
 * Pode levar convidado a este evento? Devolve o motivo de não poder (ou null).
 * Também usada pela agenda, para a tela explicar antes do clique.
 * @param host a presença do jogador no evento ({ status })
 * @param used quantos convidados ele já tem no evento (confirmados ou na fila)
 */
export function guestRule(event, host, used, s, now = Date.now()) {
  const allowed = isMatch(event) ? s.guestsInGames : s.guestsInBarbecue;
  const max = event.maxGuests ?? s.maxGuestsPerPlayer ?? 0;
  if (!allowed || !(max > 0)) return { max: 0, left: 0, hint: 'Este evento não aceita convidados' };
  const left = Math.max(max - used, 0);
  const blocked =
    blockedEvent(event, s, now) ??
    (event.status === 'CLOSED' ? 'A lista deste evento já foi fechada' : null) ??
    (host?.status !== 'CONFIRMED' ? 'Confirme a sua presença antes de levar convidado' : null) ??
    (left === 0 ? `Você já levou ${max} convidado(s), o máximo deste evento` : null);
  return { max, left: blocked ? 0 : left, hint: blocked };
}

/** Texto das regras para a tela ("convidado entra na lista de espera..."). */
export function guestRulesText(event, s) {
  const max = event.maxGuests ?? s.maxGuestsPerPlayer ?? 0;
  const parts = [`Você pode levar até ${max} convidado(s).`];
  if (s.guestsOnlyAfterDeadline && totalSlots(event) !== null && event.confirmationDeadline) {
    parts.push('O convidado entra na lista de espera e é confirmado depois do prazo, se sobrar vaga (o grupo tem prioridade).');
  }
  if (s.chargeHost && event.chargeMode !== 'FREE') parts.push('A cobrança do convidado fica no seu nome.');
  return parts.join(' ');
}

/** Convidados ativos (confirmados ou na fila) do jogador no evento. */
function guestsOf(eventId, hostId) {
  return SELECT.from(ATTENDANCES)
    .columns('ID', 'status', 'position', 'waitlistPosition', 'guest_ID', 'guest.name as name')
    .where({ event_ID: eventId, status: { in: ACTIVE }, 'guest.invitedBy_ID': hostId });
}

/** Valida nome, telefone e posição; devolve os dados limpos ou { error, target }. */
function guestData(data) {
  const name = String(data.name ?? '').trim();
  if (!name) return { error: 'Informe o nome do convidado', target: 'name' };
  if (name.length > 120) return { error: 'O nome pode ter até 120 caracteres', target: 'name' };
  const phone = String(data.phone ?? '').trim() || null;
  if (phone && phone.length > 20) return { error: 'O telefone pode ter até 20 caracteres', target: 'phone' };
  const position = data.position || 'OUTFIELD';
  if (!POSITIONS.includes(position)) return { error: 'Posição inválida', target: 'position' };
  return { name, phone, position };
}

/**
 * Grava o convidado no evento: cadastro (novo ou o mesmo de outro evento, no
 * "Jogo e churrasco") e a presença, com a faixa do evento social.
 */
async function enroll(req, event, { hostId, guestId, data, status, priceTierId }) {
  let guest;
  if (guestId) {
    guest = await SELECT.one.from(GUESTS).columns('ID', 'name', 'position', 'invitedBy_ID').where({ ID: guestId });
    if (!guest || (hostId && guest.invitedBy_ID !== hostId)) return req.reject(404, 'Convidado não encontrado', 'guestId');
  } else {
    guest = { ID: cds.utils.uuid(), name: data.name, phone: data.phone, position: data.position, invitedBy_ID: hostId ?? null };
    await INSERT.into(GUESTS).entries(guest);
  }

  let tierId = null;
  if (chargesPerPerson(event)) {
    const tier = await guestTier(event.ID, priceTierId);
    if (tier?.error) return req.reject(400, tier.error, 'priceTierId');
    tierId = tier?.ID ?? null;
  }

  const position = isMatch(event) ? (guest.position ?? data?.position ?? 'OUTFIELD') : null;
  const row = { status, position, priceTier_ID: tierId, respondedAt: new Date().toISOString(), waitlistPosition: null };
  if (status === 'WAITLIST') row.waitlistPosition = (await lastInQueue(event, { position })) + 1;

  // O mesmo convidado já esteve neste evento (saiu e voltou): reaproveita a linha.
  const previous = await SELECT.one.from(ATTENDANCES).columns('ID', 'status').where({ event_ID: event.ID, guest_ID: guest.ID });
  if (previous && ACTIVE.includes(previous.status)) return req.reject(409, `${guest.name} já está neste evento`);
  const attendanceId = previous?.ID ?? cds.utils.uuid();
  if (previous) await UPDATE(ATTENDANCES, attendanceId).set(row);
  else await INSERT.into(ATTENDANCES).entries({ ID: attendanceId, event_ID: event.ID, guest_ID: guest.ID, ...row });
  return { attendanceId, guest, ...row };
}

/**
 * "+ Levar convidado" (app do jogador). Para o "Jogo e churrasco", o app chama
 * de novo com o guestId devolvido e o outro evento.
 * @returns GuestResult
 */
export async function addGuest(req) {
  const hostId = req.user.id;
  const { eventId, guestId, priceTierId } = req.data;
  const data = guestId ? null : guestData(req.data);
  if (data?.error) return req.reject(400, data.error, data.target);

  const s = await settings.getAll();
  await lockEvent(eventId);
  const event = await loadEvent(eventId);
  const host = event && (await SELECT.one.from(ATTENDANCES).columns('status').where({ event_ID: eventId, player_ID: hostId }));
  if (!host) return req.reject(404, 'Evento não encontrado', 'eventId');

  const now = Date.now();
  const used = (await guestsOf(eventId, hostId)).length;
  const rule = guestRule(event, host, used, s, now);
  if (rule.hint) return req.reject(409, rule.hint);

  // Vaga: as mesmas regras do "Vou" (prazo, vagas por posição, fila), mais a
  // espera até o prazo quando o evento tem vagas limitadas.
  let status;
  const position = data?.position ?? (await SELECT.one.from(GUESTS).columns('position').where({ ID: guestId }))?.position;
  if (guestsWait(event, s, now) && totalSlots(event) !== null) {
    status = 'WAITLIST';
  } else {
    const counts = (await confirmedCounts([eventId]))[eventId];
    const spot = evaluate({ status: 'PENDING', position }, event, counts, s, now);
    if (!spot.confirm) return req.reject(409, spot.confirmHint);
    status = spot.confirm;
  }

  const added = await enroll(req, event, { hostId, guestId, data, status, priceTierId });
  if (!added?.attendanceId) return added; // req.reject
  const charge =
    status === 'CONFIRMED' ? await chargeGuest(event, { attendanceId: added.attendanceId, hostId, name: added.guest.name }, s) : null;
  return {
    attendanceId: added.attendanceId,
    guestId: added.guest.ID,
    status,
    waitlistPosition: added.waitlistPosition,
    chargeId: charge?.ID ?? null,
    chargeAmount: charge?.amount ?? null,
  };
}

/**
 * Tira o convidado do evento (o jogador, ou o admin pela lista de presença).
 * A vaga vai para a fila; a cobrança segue a regra da desistência.
 * @param hostId quem pode tirar (o anfitrião); null = admin
 */
export async function removeGuest(req, attendanceId, hostId = null) {
  const attendance = await SELECT.one
    .from(ATTENDANCES)
    .columns('ID', 'event_ID', 'guest_ID', 'status', 'guest.invitedBy_ID as hostId')
    .where({ ID: attendanceId });
  if (!attendance?.guest_ID || (hostId && attendance.hostId !== hostId)) return req.reject(404, 'Convidado não encontrado');

  const s = await settings.getAll();
  await lockEvent(attendance.event_ID);
  const event = await loadEvent(attendance.event_ID);
  const current = await SELECT.one.from(ATTENDANCES, attendanceId);
  if (!ACTIVE.includes(current.status)) return req.reject(409, 'Este convidado já saiu do evento');
  if (hostId) {
    const counts = (await confirmedCounts([event.ID]))[event.ID];
    const rule = evaluate(current, event, counts, s);
    if (!rule.canDecline) return req.reject(409, rule.declineHint.replace('Desistência encerrada', 'Não dá mais para tirar convidado: prazo encerrado'));
  } else if (['CANCELLED', 'COMPLETED'].includes(event.status)) {
    return req.reject(409, 'O evento já foi encerrado');
  }

  await release(event, [current], attendance.hostId, s);
  await audit('REMOVE_GUEST', 'Attendances', attendanceId, { event: event.ID, by: hostId ? 'HOST' : 'ADMIN' });
  return { status: 'DECLINED' };
}

/** O anfitrião desistiu do evento: os convidados dele saem junto. */
export async function dropGuests(event, hostId, s) {
  if (!hostId) return;
  const guests = await guestsOf(event.ID, hostId);
  if (guests.length) await release(event, guests, hostId, s);
}

/**
 * Tira as presenças (de convidado) do evento: DECLINED, fila fechada, cobrança
 * acertada e a vaga para o próximo da fila.
 */
async function release(event, rows, hostId, s) {
  await UPDATE(ATTENDANCES)
    .set({ status: 'DECLINED', waitlistPosition: null, respondedAt: new Date().toISOString() })
    .where({ ID: { in: rows.map((r) => r.ID) } });
  for (const r of rows) await clearArrival(r.ID); // se já tinha feito check-in (#29)
  // Da última posição para a primeira: cada uma fecha o próprio buraco.
  const queued = rows.filter((r) => r.status === 'WAITLIST').sort((a, b) => b.waitlistPosition - a.waitlistPosition);
  for (const r of queued) await closeGap(event, r, r.waitlistPosition);

  const freed = rows.filter((r) => r.status === 'CONFIRMED');
  if (chargesPerPerson(event)) await syncCharges(event, hostId, s);
  else for (const r of freed) await cancelGuestGame(event, r.ID);
  if (s.autoWaitlist) for (const r of freed) await promoteFirst(event, r, s);
}

/**
 * Adicionar participante (admin): convidado ou avulso sem login, com um
 * responsável pela cobrança ou "sem cobrança" (hostId vazio). Não conta no
 * limite do jogador nem espera o prazo: entra se há vaga, senão na fila.
 * Com `onSite` (chegou na hora do jogo, #29), entra mesmo com as vagas cheias.
 */
export async function addParticipant(req, eventId, { onSite = false } = {}) {
  const { hostId, priceTierId } = req.data;
  const data = guestData(req.data);
  if (data.error) return req.reject(400, data.error, data.target);

  const s = await settings.getAll();
  await lockEvent(eventId);
  const event = await loadEvent(eventId);
  if (!event) return req.reject(404);
  if (event.status === 'DRAFT') return req.reject(409, 'Publique o evento antes de incluir participantes');
  if (['CANCELLED', 'COMPLETED'].includes(event.status)) return req.reject(409, 'O evento já foi encerrado');
  // No rateio depois do evento (#39), o custo só é dividido mais tarde: ainda dá para incluir.
  const pending = event.paymentTiming === 'AFTER' && event.splitAmount == null;
  if (event.status === 'CLOSED' && event.chargeMode === 'SPLIT' && !isMatch(event) && !pending) {
    return req.reject(409, 'O rateio já foi calculado ao fechar a lista: não dá mais para incluir participantes');
  }
  if (hostId) {
    const host = await SELECT.one.from('futebol.Players').columns('ID').where({ ID: hostId });
    if (!host) return req.reject(400, 'Responsável não encontrado', 'hostId');
  }

  const counts = (await confirmedCounts([eventId]))[eventId];
  const scope = scopeOf(event, data);
  const max = capacity(event, scope);
  const status = onSite || max === null || counts[scope] < max ? 'CONFIRMED' : 'WAITLIST';

  const added = await enroll(req, event, { hostId: hostId || null, data, status, priceTierId });
  if (!added?.attendanceId) return added;
  const charge =
    status === 'CONFIRMED' && hostId
      ? await chargeGuest(event, { attendanceId: added.attendanceId, hostId, name: added.guest.name }, s)
      : null;
  await audit('ADD_PARTICIPANT', 'Attendances', added.attendanceId, {
    event: eventId,
    name: added.guest.name,
    host: hostId || null,
    status,
  });
  return {
    attendanceId: added.attendanceId,
    guestId: added.guest.ID,
    status,
    waitlistPosition: added.waitlistPosition,
    chargeId: charge?.ID ?? null,
    chargeAmount: charge?.amount ?? null,
  };
}
