// Eventos no AdminService (issue #14; seção 5.3): valores padrão copiados da
// Central de Configurações ao criar, regras de edição, publicar e cancelar.
// Registrado no AdminService por register(srv).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { zonedToUtc, addDays, addMinutes } from './time.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const EVENTS = 'futebol.Events';

// Cor do status (UI.Criticality): 3 verde, 2 amarelo, 1 vermelho, 0 neutro.
const EVENT_CRITICALITY = { DRAFT: 0, OPEN: 3, CLOSED: 2, COMPLETED: 0, CANCELLED: 1 };
const ATTENDANCE_CRITICALITY = { PENDING: 0, CONFIRMED: 3, DECLINED: 1, WAITLIST: 2 };

// Encerrado ou cancelado não se edita mais (só por actions das próximas issues).
const LOCKED = ['COMPLETED', 'CANCELLED'];
// Cobrança ainda não quitada: o cancelamento do evento cancela essas.
const OPEN_CHARGE = ['PENDING', 'REPORTED', 'REJECTED'];

export function register(srv) {
  const { Events, Attendances } = srv.entities;

  srv.before('CREATE', Events, fillDefaults);
  srv.before('UPDATE', Events, checkUpdate);
  srv.before('DELETE', Events, async (req) => {
    const event = await load(req);
    if (event.status !== 'DRAFT') {
      req.reject(409, 'Só dá para excluir evento em rascunho. Depois de publicado, cancele');
    }
  });
  srv.after('READ', Events, addEventFigures);
  srv.after('READ', Attendances, (result) => {
    for (const row of [result].flat()) {
      if (row && 'status' in row) row.statusCriticality = ATTENDANCE_CRITICALITY[row.status] ?? 0;
    }
  });

  srv.on('publish', Events, publish);
  srv.on('cancel', Events, cancel);
}

/**
 * Sem efeito retroativo (seção 7.0): ao criar, os valores vigentes da Central
 * de Configurações (e do tipo do evento) são copiados para o registro. Mudar a
 * configuração depois não mexe nos eventos já criados.
 */
async function fillDefaults(req) {
  const { data } = req;
  const s = await settings.getAll();

  const type = data.eventType_ID
    ? await SELECT.one.from('futebol.EventTypes', data.eventType_ID)
    : await SELECT.one.from('futebol.EventTypes').where({ category: 'MATCH', active: true });
  if (!type) return req.reject(400, 'Escolha um tipo de evento válido', 'eventType_ID');
  data.eventType_ID = type.ID;
  data.status = 'DRAFT';

  data.title ??= type.name;
  data.startTime ??= s.defaultTime;
  data.endTime ??= addMinutes(data.startTime, s.durationMin);
  data.location ??= s.defaultLocation;
  data.chargeMode ??= type.defaultChargeMode;

  if (type.category === 'MATCH') {
    data.outfieldSlots ??= s.defaultOutfieldSlots;
    data.goalkeeperSlots ??= s.defaultGoalkeeperSlots;
    data.maxGuests ??= s.guestsInGames ? s.maxGuestsPerPlayer : 0;
    data.pixKey_ID ??= type.defaultPixKey_ID ?? s.gameFeePix_ID;
  } else {
    data.slots ??= type.limitSlots ? type.defaultSlots : null;
    data.maxGuests ??= type.allowGuests ? (type.defaultMaxGuests ?? s.maxGuestsPerPlayer) : 0;
    data.pixKey_ID ??= type.defaultPixKey_ID ?? s.defaultBarbecuePix_ID;
  }

  if (data.eventDate) {
    const hours = type.confirmationDeadlineHours ?? s.confirmationDeadlineHours;
    data.confirmationDeadline ??= new Date(startInstant(data, s.timeZone) - hours * 3600_000).toISOString();
    data.paymentDeadline ??= addDays(data.eventDate, type.paymentDeadlineDays ?? s.paymentDeadlineDays);
  }

  // Faixas de preço do tipo (eventos sociais; o cadastro de tipos é a #25).
  if (!data.prices?.length) {
    const prices = await SELECT.from('futebol.EventTypePrices')
      .columns('description', 'amount', 'forGuest', 'sortOrder')
      .where({ eventType_ID: type.ID });
    if (prices.length) data.prices = prices;
  }

  checkTimes(req, data, s.timeZone);
}

async function checkUpdate(req) {
  const event = await load(req);
  if (LOCKED.includes(event.status)) {
    return req.reject(409, 'Evento encerrado ou cancelado não pode mais ser editado');
  }
  const { data } = req;
  if ('eventType_ID' in data && data.eventType_ID !== event.eventType_ID && event.status !== 'DRAFT') {
    req.error(400, 'O tipo só pode mudar enquanto o evento é rascunho', 'eventType_ID');
  }

  const merged = { ...event, ...data };
  const tz = await settings.get('timeZone');
  // Mudou a data ou a hora e o prazo não veio junto: o prazo acompanha,
  // mantendo a mesma antecedência que o evento tinha (inclusive se o admin ajustou).
  const moved = ['eventDate', 'startTime'].some((f) => f in data && data[f] !== event[f]);
  if (moved && !('confirmationDeadline' in data) && event.confirmationDeadline) {
    const gap = startInstant(event, tz) - new Date(event.confirmationDeadline).getTime();
    data.confirmationDeadline = new Date(startInstant(merged, tz) - gap).toISOString();
    merged.confirmationDeadline = data.confirmationDeadline;
  }
  checkTimes(req, merged, tz);
}

/** Fim depois do início; prazo de confirmação até o início do evento. */
function checkTimes(req, event, timeZone) {
  if (event.startTime && event.endTime && event.endTime <= event.startTime) {
    req.error(400, 'O fim precisa ser depois do início', 'endTime');
  }
  if (event.eventDate && event.confirmationDeadline) {
    if (new Date(event.confirmationDeadline).getTime() > startInstant(event, timeZone)) {
      req.error(400, 'O prazo de confirmação precisa ser até o início do evento', 'confirmationDeadline');
    }
  }
}

/** Instante (ms, UTC) do início do evento, a partir da data e hora locais do grupo. */
function startInstant(event, timeZone) {
  return zonedToUtc(event.eventDate, event.startTime ?? '00:00:00', timeZone).getTime();
}

async function load(req) {
  const key = req.params.at(-1);
  const event = await SELECT.one.from(EVENTS, key?.ID ?? key);
  if (!event) req.reject(404, 'Evento não encontrado');
  return event;
}

/**
 * RASCUNHO → ABERTO: cria a presença PENDING de cada jogador ativo (do público
 * do evento) e avisa cada um no app. Os e-mails seguem as regras da #23.
 */
async function publish(req) {
  const event = await load(req);
  if (event.status !== 'DRAFT') return req.reject(409, 'Só evento em rascunho pode ser publicado');
  const tz = await settings.get('timeZone');
  if (startInstant(event, tz) <= Date.now()) {
    return req.reject(400, 'Este evento já começou. Ajuste a data ou a hora antes de publicar');
  }

  const audience = { status: 'ACTIVE' };
  if (event.audience === 'MONTHLY') audience.playerType = 'MONTHLY';
  const players = await SELECT.from('futebol.Players').columns('ID', 'position').where(audience);
  const already = new Set(
    (await SELECT.from('futebol.Attendances').columns('player_ID').where({ event_ID: event.ID })).map((a) => a.player_ID),
  );
  const fresh = players.filter((p) => !already.has(p.ID));

  if (fresh.length) {
    await INSERT.into('futebol.Attendances').entries(
      fresh.map((p) => ({ event_ID: event.ID, player_ID: p.ID, status: 'PENDING', position: p.position })),
    );
    const when = formatWhen(event, tz);
    const deadline = event.confirmationDeadline ? ` Confirme até ${formatInstant(event.confirmationDeadline, tz)}.` : '';
    await INSERT.into('futebol.Notifications').entries(
      fresh.map((p) => ({
        player_ID: p.ID,
        title: `Novo evento: ${event.title}`.slice(0, 80),
        text: `${when}${event.location ? `, ${event.location}` : ''}.${deadline}`.slice(0, 300),
        link: `#/agenda/${event.ID}`,
      })),
    );
  }

  await UPDATE(EVENTS, event.ID).with({ status: 'OPEN' });
  await audit('PUBLISH_EVENT', 'Events', event.ID, { invited: fresh.length });
  return fresh.length;
}

/** Cancela o evento, as cobranças ainda não quitadas e avisa quem foi chamado. */
async function cancel(req) {
  const event = await load(req);
  if (LOCKED.includes(event.status)) return req.reject(409, 'Este evento já foi encerrado ou cancelado');
  const reason = String(req.data.reason ?? '').trim();

  const notes = [event.notes, reason && `Cancelado: ${reason}`].filter(Boolean).join('\n').slice(0, 500);
  await UPDATE(EVENTS, event.ID).with({ status: 'CANCELLED', notes: notes || null });
  const charges = await UPDATE('futebol.Charges')
    .set({ status: 'CANCELLED' })
    .where({ event_ID: event.ID, status: { in: OPEN_CHARGE } });

  // Rascunho nunca foi publicado: ninguém foi chamado, ninguém é avisado.
  let notified = 0;
  if (event.status !== 'DRAFT') {
    const tz = await settings.get('timeZone');
    const attendees = await SELECT.from('futebol.Attendances')
      .columns('player_ID')
      .where({ event_ID: event.ID, status: { '!=': 'DECLINED' }, player_ID: { '!=': null } });
    if (attendees.length) {
      await INSERT.into('futebol.Notifications').entries(
        attendees.map((a) => ({
          player_ID: a.player_ID,
          title: `Cancelado: ${event.title}`.slice(0, 80),
          text: `O evento de ${formatWhen(event, tz)} foi cancelado.${reason ? ` Motivo: ${reason}` : ''}`.slice(0, 300),
          link: `#/agenda/${event.ID}`,
        })),
      );
    }
    notified = attendees.length;
  }

  await audit('CANCEL_EVENT', 'Events', event.ID, { reason, chargesCancelled: charges, notified });
}

/** Contagens e cor do status, só quando pedidas no $select. */
async function addEventFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const columns = req.query.SELECT.columns;
  const wants = (name) => !columns || columns.some((c) => c === '*' || c.ref?.at(-1) === name);

  if (wants('statusCriticality')) for (const r of rows) r.statusCriticality = EVENT_CRITICALITY[r.status] ?? 0;
  if (!wants('confirmedCount') && !wants('waitlistCount')) return;

  const counts = await SELECT.from('futebol.Attendances')
    .columns('event_ID', 'status', 'count(*) as total')
    .where({ event_ID: { in: rows.map((r) => r.ID) }, status: { in: ['CONFIRMED', 'WAITLIST'] } })
    .groupBy('event_ID', 'status');
  const count = (id, status) => Number(counts.find((c) => c.event_ID === id && c.status === status)?.total ?? 0);
  for (const r of rows) {
    r.confirmedCount = count(r.ID, 'CONFIRMED');
    r.waitlistCount = count(r.ID, 'WAITLIST');
  }
}

/** "ter., 15/12 às 20:00" no fuso do grupo. */
function formatWhen(event, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone,
    weekday: 'short',
    day: '2-digit',
    month: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  })
    .format(new Date(startInstant(event, timeZone)))
    .replace(',', '')
    .replace(/ (\d{2}:\d{2})$/, ' às $1');
}

/** "15/12 16:00" no fuso do grupo. */
function formatInstant(instant, timeZone) {
  return new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })
    .format(new Date(instant))
    .replace(',', '');
}
