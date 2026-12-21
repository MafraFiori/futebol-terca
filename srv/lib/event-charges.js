// Cobrança dos eventos sociais (issue #26; seção 7.0.1): por pessoa com faixas
// de preço, rateio e gratuito.
//
// - Por pessoa: a cobrança nasce quando a presença é confirmada, com o valor da
//   faixa escolhida (Attendances.priceTier) e o PIX do evento. Quem responde
//   pela cobrança é o jogador; os convidados dele (#27) entram na conta dele.
//   Com `groupedCharges` ligado, uma cobrança só com o total; desligado, uma
//   por participante (Charges.attendance).
// - Rateio: confirmar só registra. Ao fechar a lista, o custo total é dividido
//   pelos confirmados (pagantes), arredondando para cima no centavo, e as
//   cobranças nascem de uma vez.
// - Rateio com pagamento depois (#39): fechar a lista não cobra; splitCosts()
//   divide o custo real depois do evento.
// - Gratuito: nunca cobra.
//
// syncCharges() é a única que mexe nas cobranças por pessoa: recalcula o que o
// jogador deve agora e acerta as cobranças em aberto. Confirmar, desistir, sair
// da fila e levar ou tirar convidado (#27, srv/lib/guests.js) chamam a mesma função.
import cds from '@sap/cds';
import { createCharge, notifyNewCharge, money } from './charges.js';
import { addDays, localDate } from './time.js';
import { audit } from './audit.js';

const { SELECT, UPDATE } = cds.ql;
const CHARGES = 'futebol.Charges';
const ATTENDANCES = 'futebol.Attendances';
const UNPAID = ['PENDING', 'REJECTED'];
const PAID = ['REPORTED', 'APPROVED'];

const cents = (value) => Math.round(Number(value ?? 0) * 100);
const fromCents = (n) => (n / 100).toFixed(2);
const brDay = (iso) => iso.split('-').reverse().join('/').slice(0, 5); // 2026-12-10 → 10/12

/** Evento social que cobra por pessoa? (O jogo tem a diária do avulso, #18.) */
export const chargesPerPerson = (event) => event.category === 'SOCIAL' && event.chargeMode === 'PER_PERSON';

/**
 * Valor de cada um no rateio: custo ÷ pagantes, para cima no centavo
 * (R$ 100 ÷ 3 = R$ 33,34). Ninguém confirmado: null.
 */
export function splitShare(totalCost, payers) {
  if (!payers || !(cents(totalCost) > 0)) return null;
  return fromCents(Math.ceil(cents(totalCost) / payers));
}

/**
 * Faixa do jogador ao confirmar: a escolhida (precisa ser deste evento e não
 * ser de convidado) ou a primeira faixa que não é de convidado.
 * @returns a faixa, null se o evento não tem faixas, ou { error } se a escolhida não serve
 */
export async function playerTier(eventId, priceTierId) {
  const tiers = await SELECT.from('futebol.EventPrices')
    .columns('ID', 'description', 'amount', 'forGuest')
    .where({ event_ID: eventId })
    .orderBy('sortOrder');
  if (priceTierId) {
    const tier = tiers.find((t) => t.ID === priceTierId);
    if (!tier || tier.forGuest) return { error: 'Escolha uma faixa de preço deste evento' };
    return tier;
  }
  return tiers.find((t) => !t.forGuest) ?? tiers[0] ?? null;
}

/**
 * Faixa do convidado (#27): a escolhida (deste evento e de convidado) ou a
 * primeira de convidado; sem faixa de convidado, a primeira do evento.
 * @returns a faixa, null se o evento não tem faixas, ou { error }
 */
export async function guestTier(eventId, priceTierId) {
  const tiers = await SELECT.from('futebol.EventPrices')
    .columns('ID', 'description', 'amount', 'forGuest')
    .where({ event_ID: eventId })
    .orderBy('sortOrder');
  const forGuest = tiers.filter((t) => t.forGuest);
  if (priceTierId) {
    const tier = (forGuest.length ? forGuest : tiers).find((t) => t.ID === priceTierId);
    return tier ?? { error: 'Escolha uma faixa de convidado deste evento' };
  }
  return forGuest[0] ?? tiers[0] ?? null;
}

/**
 * Quem confirmou e conta na conta do jogador: ele e os convidados dele. Com
 * "cobrar o anfitrião" desligado (#27), só ele.
 */
function participantsOf(eventId, hostId, s) {
  return SELECT.from(ATTENDANCES)
    .columns('ID', 'player_ID', 'guest.name as guestName', 'priceTier.description as tier', 'priceTier.amount as amount')
    .where({ event_ID: eventId, status: 'CONFIRMED' })
    .and(s.chargeHost ? { player_ID: hostId, or: { 'guest.invitedBy_ID': hostId } } : { player_ID: hostId });
}

/**
 * Vencimento. Quem confirma depois do prazo de pagar antes, ou um rateio feito
 * semanas depois do evento, não recebe uma cobrança que já nasce vencida (#39).
 */
function dueDateOf(event, s) {
  const due = event.paymentDeadline ?? addDays(event.eventDate, event.paymentTiming === 'BEFORE' ? -1 : s.paymentDeadlineDays);
  if (!event.paymentTiming) return due;
  const today = localDate(new Date(), s.timeZone);
  const earliest = splitsLater(event) ? addDays(today, s.paymentDeadlineDays) : today;
  return due < earliest ? earliest : due;
}

/** Cobrança nova do evento no nome do jogador, com aviso. */
async function newCharge(event, hostId, s, { amount, description, attendanceId = null }) {
  const charge = await createCharge({
    player_ID: hostId,
    chargeType: 'EVENT',
    event_ID: event.ID,
    attendance_ID: attendanceId,
    description: description.slice(0, 120),
    amount,
    dueDate: dueDateOf(event, s),
    pixKey_ID: event.pixKey_ID ?? s.defaultBarbecuePix_ID ?? null,
  });
  await notifyNewCharge(
    hostId,
    charge,
    `${charge.description}: ${money(charge.amount)}, vence em ${brDay(charge.dueDate)}. Pague com PIX no app.`,
  );
  return charge;
}

const cancelCharges = (ids) => ids.length && UPDATE(CHARGES).set({ status: 'CANCELLED' }).where({ ID: { in: ids }, status: { in: UNPAID } });

/**
 * Acerta as cobranças por pessoa do jogador neste evento com quem está
 * confirmado agora. Cobrança paga ou em análise não muda (devolução é com o
 * admin); a em aberto que ficou com valor errado é cancelada e sai outra, com
 * o PIX do valor novo.
 * @param event loadEvent() de attendance.js
 * @returns a cobrança em aberto do jogador neste evento, ou null
 */
export async function syncCharges(event, hostId, s) {
  if (!chargesPerPerson(event) || !hostId) return null;
  const people = await participantsOf(event.ID, hostId, s);
  const charges = await SELECT.from(CHARGES)
    .columns('ID', 'amount', 'status', 'attendance_ID', 'description', 'dueDate')
    .where({ player_ID: hostId, event_ID: event.ID, chargeType: 'EVENT', status: { '!=': 'CANCELLED' } });
  const open = charges.filter((c) => UNPAID.includes(c.status));
  const label = (p) => `${event.title} ${brDay(event.eventDate)} · ${p.guestName ?? 'você'} (${p.tier ?? 'sem faixa'})`;

  if (s.groupedCharges) {
    const due = people.reduce((sum, p) => sum + cents(p.amount), 0);
    const covered = charges.filter((c) => PAID.includes(c.status)).reduce((sum, c) => sum + cents(c.amount), 0);
    const remaining = due - covered;
    if (open.length === 1 && cents(open[0].amount) === remaining) return open[0];
    await cancelCharges(open.map((c) => c.ID));
    if (remaining <= 0) return null;
    const description =
      people.length === 1 && !covered
        ? label(people[0])
        : `${event.title} ${brDay(event.eventDate)} · ${people.length} pessoa(s)${covered ? ' (diferença)' : ''}`;
    return newCharge(event, hostId, s, { amount: fromCents(remaining), description });
  }

  // Uma cobrança por participante.
  const byAttendance = new Map(charges.map((c) => [c.attendance_ID, c]));
  const keep = new Set();
  let mine = null;
  for (const p of people) {
    const current = byAttendance.get(p.ID);
    const amount = cents(p.amount);
    let charge = current;
    if (current && UNPAID.includes(current.status) && cents(current.amount) !== amount) {
      await cancelCharges([current.ID]);
      charge = null;
    }
    if (!charge && amount > 0) charge = await newCharge(event, hostId, s, { amount: fromCents(amount), description: label(p), attendanceId: p.ID });
    if (charge) keep.add(charge.ID);
    if (charge && p.player_ID === hostId && UNPAID.includes(charge.status)) mine = charge;
  }
  await cancelCharges(open.filter((c) => !keep.has(c.ID)).map((c) => c.ID));
  return mine;
}

/**
 * Fechar lista (admin): ninguém mais confirma. No rateio, divide o custo pelos
 * confirmados e gera as cobranças (agrupadas por jogador ou uma por pessoa).
 */
export async function closeList(req, event, s) {
  if (event.status !== 'OPEN') return req.reject(409, 'Só dá para fechar a lista de um evento aberto');
  return closeEventList(event, s);
}

/** Fecha a lista de um evento aberto. Também é o job do prazo (#36). */
export async function closeEventList(event, s) {
  await UPDATE('futebol.Events', event.ID).set({ status: 'CLOSED' });
  let result = { payers: 0, splitAmount: null, charges: 0 };
  if (event.category === 'SOCIAL' && event.chargeMode === 'SPLIT') {
    // Pagamento depois do evento (#39): o custo real ainda não existe, ninguém é cobrado.
    result = splitsLater(event) ? { ...result, payers: (await payersOf(event, s)).length } : await chargeSplit(event, event.totalCost, s);
  }
  await audit('CLOSE_EVENT_LIST', 'Events', event.ID, result);
  return result;
}

/** Rateio do custo real, cobrado só depois do evento (#39)? */
export const splitsLater = (event) => event.category === 'SOCIAL' && event.chargeMode === 'SPLIT' && event.paymentTiming === 'AFTER';

/**
 * Pagantes do rateio: os jogadores e os convidados com responsável (com "cobrar
 * o anfitrião" ligado). Quem o admin incluiu "sem cobrança" não divide o custo.
 */
async function payersOf(event, s) {
  const confirmed = await SELECT.from(ATTENDANCES)
    .columns('ID', 'player_ID', 'guest.invitedBy_ID as hostId', 'guest.name as guestName')
    .where({ event_ID: event.ID, status: 'CONFIRMED' });
  return confirmed.filter((p) => p.player_ID || (p.hostId && s.chargeHost));
}

/** Divide o custo pelos pagantes e gera as cobranças (por jogador ou por pessoa). */
async function chargeSplit(event, totalCost, s) {
  const people = await payersOf(event, s);
  const share = splitShare(totalCost, people.length);
  await UPDATE('futebol.Events', event.ID).set({ splitAmount: share });
  let charges = 0;
  if (share) {
    const byHost = new Map();
    for (const p of people) {
      const host = p.player_ID ?? p.hostId;
      if (!byHost.has(host)) byHost.set(host, []);
      byHost.get(host).push(p);
    }
    const what = `Rateio: ${event.title} ${brDay(event.eventDate)}`;
    for (const [host, group] of byHost) {
      if (s.groupedCharges) {
        const description = group.length > 1 ? `${what} · ${group.length} pessoas` : what;
        await newCharge(event, host, s, { amount: fromCents(cents(share) * group.length), description });
        charges++;
      } else {
        for (const p of group) {
          await newCharge(event, host, s, { amount: share, description: `${what} · ${p.guestName ?? 'você'}`, attendanceId: p.ID });
          charges++;
        }
      }
    }
  }
  return { payers: people.length, splitAmount: share, charges };
}

/**
 * Ratear custo (#39), depois do evento: divide o custo real entre quem confirmou,
 * uma vez só. Sem valor informado, usa a soma das despesas do evento no Caixa.
 */
export async function splitCosts(req, event, s) {
  if (!splitsLater(event)) return req.reject(409, 'Só o rateio com pagamento depois do evento é dividido aqui');
  if (event.status === 'OPEN') return req.reject(409, 'Feche a lista antes de ratear o custo');
  if (!['CLOSED', 'COMPLETED'].includes(event.status)) return req.reject(409, 'Este evento não está publicado');
  if (event.splitAmount != null) return req.reject(409, 'O custo deste evento já foi rateado');
  let total = req.data.totalCost;
  if (total == null) {
    total = (await SELECT.one.from('futebol.Expenses').columns('sum(amount) as total').where({ event_ID: event.ID }))?.total;
  }
  if (!(cents(total) > 0)) return req.reject(400, 'Informe o custo total, ou lance antes as despesas do evento', 'totalCost');
  if (!(await payersOf(event, s)).length) return req.reject(409, 'Ninguém confirmado para dividir o custo');
  await UPDATE('futebol.Events', event.ID).set({ totalCost: fromCents(cents(total)) });
  const result = { ...(await chargeSplit(event, total, s)), totalCost: fromCents(cents(total)) };
  await audit('SPLIT_EVENT_COST', 'Events', event.ID, result);
  return result;
}

/**
 * O que o jogador vê sobre o valor (agenda e detalhe): as faixas, a estimativa
 * do rateio ("~R$ 45,00 por pessoa com 20 confirmados") ou "Gratuito".
 */
export function priceInfo(event, confirmed, tiers) {
  if (event.category !== 'SOCIAL') return null;
  if (event.chargeMode === 'FREE') return 'Gratuito';
  if (event.chargeMode === 'SPLIT') {
    if (splitsLater(event) && event.splitAmount == null) {
      const guess = splitShare(event.totalCost, confirmed);
      return `Rateio do custo real, cobrado depois do evento${guess ? ` (estimativa: ~${money(guess)} por pessoa)` : ''}`;
    }
    const total = money(event.totalCost ?? 0);
    if (event.splitAmount != null) return `${money(event.splitAmount)} por pessoa (rateio de ${total})`;
    const estimate = splitShare(event.totalCost, confirmed);
    return estimate
      ? `~${money(estimate)} por pessoa com ${confirmed} confirmado(s) (rateio de ${total})`
      : `Rateio de ${total} entre os confirmados`;
  }
  if (!tiers?.length) return null;
  const prices = tiers.map((t) => `${t.description} ${Number(t.amount) ? money(t.amount) : 'grátis'}`).join(' · ');
  return event.paymentTiming === 'BEFORE' ? `${prices} · pagamento antes do evento` : prices;
}
