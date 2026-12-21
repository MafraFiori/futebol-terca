// Eventos no AdminService (issue #14; seção 5.3): valores padrão copiados da
// Central de Configurações ao criar, regras de edição, publicar e cancelar.
// Registrado no AdminService por register(srv).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit, auditChanges } from './audit.js';
import { notify } from './notify.js';
import { loadEvent, fillSpots } from './attendance.js';
import { setOrganizer } from './game-day.js';
import { addParticipant, removeGuest } from './guests.js';
import { eventAccounts, eventAccount, balanceText } from './accountability.js';
import { money } from './charges.js';
import { closeList, splitCosts } from './event-charges.js';
import { addDays, addMinutes, startInstant, formatWhen, formatInstant } from './time.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const EVENTS = 'futebol.Events';

// Cor do status (UI.Criticality): 3 verde, 2 amarelo, 1 vermelho, 0 neutro.
const EVENT_CRITICALITY = { DRAFT: 0, OPEN: 3, CLOSED: 2, COMPLETED: 0, CANCELLED: 1 };
const ATTENDANCE_CRITICALITY = { PENDING: 0, CONFIRMED: 3, DECLINED: 1, WAITLIST: 2 };

// Encerrado ou cancelado não se edita mais (só por actions das próximas issues).
const LOCKED = ['COMPLETED', 'CANCELLED'];
// Cobrança ainda não quitada: o cancelamento do evento cancela essas.
const OPEN_CHARGE = ['PENDING', 'REPORTED', 'REJECTED'];
// Quem é chamado ao publicar: todos os ativos, só mensalistas ou a seleção feita no assistente.
const AUDIENCES = ['ALL', 'MONTHLY', 'SELECTED'];
// Campos que o Duplicar copia (o resto é do evento novo: status, presenças, placar...).
const COPY_FIELDS = [
  'eventType_ID', 'title', 'description', 'startTime', 'endTime', 'location', 'outfieldSlots', 'goalkeeperSlots', 'slots',
  'chargeMode', 'paymentTiming', 'totalCost', 'pixKey_ID', 'maxGuests', 'audience',
];

// Dados do evento na auditoria; status, times e votação têm as suas próprias ações.
const EVENT_AUDIT = {
  actions: { CREATE: 'CREATE_EVENT', UPDATE: 'UPDATE_EVENT', DELETE: 'DELETE_EVENT' },
  fields: [
    'title', 'eventType_ID', 'eventDate', 'startTime', 'endTime', 'location', 'description', 'outfieldSlots', 'goalkeeperSlots', 'slots',
    'confirmationDeadline', 'maxGuests', 'audience', 'chargeMode', 'paymentTiming', 'totalCost', 'pixKey_ID', 'paymentDeadline',
    'linkedGame_ID', 'score', 'notes',
  ],
};

const fail = (status, message) => Object.assign(new Error(message), { status });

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
  auditChanges(srv, Events, 'Events', EVENT_AUDIT);
  srv.after('READ', Events, addEventFigures);
  srv.after('READ', Attendances, async (result, req) => {
    const rows = [result].flat().filter(Boolean);
    for (const row of rows) {
      if ('status' in row) row.statusCriticality = ATTENDANCE_CRITICALITY[row.status] ?? 0;
    }
    // Nome de quem participa: o jogador, ou o convidado com quem trouxe (#27).
    // Só se a tela pediu (com $select o campo virtual não vem na linha).
    const columns = req.query.SELECT.columns;
    const wanted = !columns || columns.some((c) => c === '*' || ['participantName', 'isGuest'].includes(c.ref?.at(-1)));
    const named = wanted ? rows.filter((r) => r.ID) : [];
    if (!named.length) return;
    const people = await SELECT.from('futebol.Attendances')
      .columns('ID', 'player.fullName as player', 'player.nickname as nickname', 'guest.name as guest', 'guest.invitedBy.fullName as host')
      .where({ ID: { in: named.map((r) => r.ID) } });
    const byId = new Map(people.map((p) => [p.ID, p]));
    for (const row of named) {
      const p = byId.get(row.ID);
      if (!p) continue;
      row.isGuest = !!p.guest;
      row.participantName = p.guest
        ? `${p.guest} (convidado ${p.host ? `de ${p.host}` : 'sem cobrança'})`
        : p.nickname ? `${p.player} (${p.nickname})` : p.player;
    }
  });

  srv.on('publish', Events, publish);
  srv.on('cancel', Events, cancel);
  srv.on('duplicate', Events, duplicate);
  srv.on('createLinkedEvent', Events, createLinkedEvent);
  srv.on('eventDefaults', eventDefaults);
  srv.on('closeList', Events, async (req) => {
    const key = req.params.at(-1);
    const event = await loadEvent(key?.ID ?? key);
    if (!event) return req.reject(404, 'Evento não encontrado');
    await SELECT.one.from(EVENTS).columns('ID').where({ ID: event.ID }).forUpdate();
    const s = await settings.getAll();
    // O prazo acabou para todos: a fila ocupa as vagas que sobraram (grupo
    // primeiro, depois os convidados, #27) antes de fechar e ratear.
    const promoted = event.status === 'OPEN' ? await fillSpots(event, s) : 0;
    const result = await closeList(req, event, s);
    return result && { ...result, promoted };
  });

  // Pagamento depois do evento (#39): divide o custo real entre os confirmados.
  srv.on('splitCosts', Events, async (req) => {
    const key = req.params.at(-1);
    const eventId = key?.ID ?? key;
    await SELECT.one.from(EVENTS).columns('ID').where({ ID: eventId }).forUpdate(); // dois cliques não cobram duas vezes
    const event = await loadEvent(eventId);
    if (!event) return req.reject(404, 'Evento não encontrado');
    return splitCosts(req, event, await settings.getAll());
  });

  // Convidados (#27): o admin inclui participante (com responsável ou "sem
  // cobrança") e tira convidado da lista de presença.
  srv.on('addParticipant', Events, (req) => {
    const key = req.params.at(-1);
    return addParticipant(req, key?.ID ?? key);
  });
  // Organizador do dia (#29): faz o check-in e, conforme a configuração, sorteia.
  srv.on('setOrganizer', Events, (req) => {
    const key = req.params.at(-1);
    return setOrganizer(req, key?.ID ?? key);
  });
  srv.on('removeGuest', Attendances, (req) => {
    const key = req.params.at(-1);
    return removeGuest(req, key?.ID ?? key);
  });

  // Faixas do evento (#26): editáveis enquanto o evento não acabou. Faixa já
  // escolhida por alguém não se apaga (a presença aponta para ela).
  const { EventPrices } = srv.entities;
  srv.before(['CREATE', 'UPDATE', 'DELETE'], EventPrices, async (req) => {
    const key = req.params.at(-1);
    const priceId = key?.ID ?? key;
    const price = priceId ? await SELECT.one.from('futebol.EventPrices').columns('ID', 'event_ID').where({ ID: priceId }) : null;
    const eventId = price?.event_ID ?? req.data.event_ID;
    const event = eventId && (await SELECT.one.from(EVENTS).columns('status').where({ ID: eventId }));
    if (!event) return req.reject(400, 'Faixa sem evento', 'event_ID');
    if (LOCKED.includes(event.status)) return req.reject(409, 'Evento encerrado ou cancelado não muda mais');
    if (req.event === 'DELETE') {
      const used = await SELECT.one.from('futebol.Attendances').columns('ID').where({ priceTier_ID: priceId });
      if (used) return req.reject(409, 'Alguém já confirmou nesta faixa. Mude o valor em vez de apagar');
      return;
    }
    const { data } = req;
    if ('description' in data && !String(data.description ?? '').trim()) req.error(400, 'Informe o nome da faixa', 'description');
    if ('amount' in data && (data.amount == null || Number(data.amount) < 0)) {
      req.error(400, 'O valor da faixa não pode ser negativo (use 0 para grátis)', 'amount');
    }
  });

  // Mudar faixa é mudar o evento: fica na auditoria dele.
  const tiers = new WeakMap();
  const tierOf = (id) => SELECT.one.from('futebol.EventPrices').columns('event_ID', 'description', 'amount', 'forGuest').where({ ID: id });
  const tierText = (t) => (t ? `${t.description} · ${money(t.amount)}${t.forGuest ? ' (convidado)' : ''}` : null);
  const tierId = (req) => req.params?.at(-1)?.ID ?? req.params?.at(-1) ?? req.data.ID;
  srv.before(['UPDATE', 'DELETE'], EventPrices, async (req) => {
    tiers.set(req, await tierOf(tierId(req)));
  });
  srv.after(['CREATE', 'UPDATE', 'DELETE'], EventPrices, async (_result, req) => {
    const old = tiers.get(req);
    const now = req.event === 'DELETE' ? null : await tierOf(req.event === 'CREATE' ? req.data.ID : tierId(req));
    const price = { old: tierText(old), new: tierText(now) };
    if (price.old !== price.new) await audit('UPDATE_EVENT', 'Events', (now ?? old).event_ID, { price });
  });
}

/** Prévia dos padrões de um tipo numa data (assistente Novo evento, #25). Não grava nada. */
async function eventDefaults(req) {
  const { eventTypeId, eventDate, startTime, paymentTiming } = req.data;
  const type = await SELECT.one.from('futebol.EventTypes', eventTypeId);
  if (!type) return req.reject(404, 'Tipo de evento não encontrado');
  const s = await settings.getAll();
  // Com a hora, o prazo de confirmação sai calculado a partir dela.
  const given = { eventDate: eventDate || null, startTime: startTime || undefined, paymentTiming: paymentTiming || undefined };
  const data = await applyTypeDefaults(given, type, s);
  delete data.prices; // o assistente lê as faixas do tipo em EventTypePrices
  const allowGuests = type.category === 'MATCH' ? data.maxGuests > 0 : type.allowGuests !== false;
  return { ...data, category: type.category, allowGuests, limitSlots: !!type.limitSlots };
}

/**
 * Copia o evento para outra data como rascunho (ex.: o fim de ano do ano passado).
 * Prazos andam junto, com a mesma antecedência; faixas de preço vêm junto.
 * @returns o ID do evento novo
 */
async function duplicate(req) {
  const event = await load(req);
  const eventDate = req.data.eventDate;
  if (!eventDate) return req.reject(400, 'Informe a data do evento novo', 'eventDate');
  const tz = await settings.get('timeZone');

  const copy = Object.fromEntries(COPY_FIELDS.map((f) => [f, event[f]]));
  copy.ID = cds.utils.uuid();
  copy.eventDate = eventDate;
  copy.status = 'DRAFT';
  if (event.confirmationDeadline) {
    const gap = startInstant(event, tz) - new Date(event.confirmationDeadline).getTime();
    copy.confirmationDeadline = new Date(startInstant(copy, tz) - gap).toISOString();
  }
  if (event.paymentDeadline) {
    const days = Math.round((Date.parse(event.paymentDeadline) - Date.parse(event.eventDate)) / 86400_000);
    copy.paymentDeadline = addDays(eventDate, days);
  }
  copy.prices = await SELECT.from('futebol.EventPrices')
    .columns('description', 'amount', 'forGuest', 'sortOrder')
    .where({ event_ID: event.ID });
  if (startInstant(copy, tz) <= Date.now()) return req.reject(400, 'Escolha uma data futura para a cópia', 'eventDate');

  await INSERT.into(EVENTS).entries(copy);
  await audit('DUPLICATE_EVENT', 'Events', copy.ID, { from: event.ID, eventDate });
  return copy.ID;
}

/**
 * Cria um evento social vinculado ao jogo (ex.: o churrasco depois do jogo de
 * terça): mesmo dia e local, começando quando o jogo termina.
 * @returns o ID do evento novo
 */
async function createLinkedEvent(req) {
  const game = await load(req);
  if (LOCKED.includes(game.status)) return req.reject(409, 'O jogo já foi encerrado ou cancelado');
  const gameType = await SELECT.one.from('futebol.EventTypes').columns('category').where({ ID: game.eventType_ID });
  if (gameType?.category !== 'MATCH') return req.reject(400, 'Só dá para vincular eventos a um jogo');
  const type = await SELECT.one.from('futebol.EventTypes', req.data.eventTypeId);
  if (!type || type.category !== 'SOCIAL') return req.reject(400, 'Escolha um tipo de evento social', 'eventTypeId');
  if (type.active === false) return req.reject(400, `O tipo "${type.name}" está desativado`, 'eventTypeId');

  return insertLinkedEvent(game, type, await settings.getAll());
}

/** Grava o evento social vinculado, em rascunho. Também usada pelo gerarAgenda (#36). */
export async function insertLinkedEvent(game, type, s) {
  const data = {
    ID: cds.utils.uuid(),
    status: 'DRAFT',
    linkedGame_ID: game.ID,
    eventDate: game.eventDate,
    startTime: game.endTime ?? null,
    location: game.location,
    audience: game.audience,
  };
  if (data.startTime) data.endTime = addMinutes(data.startTime, 180); // três horas, sem passar da meia-noite
  await applyTypeDefaults(data, type, s);
  // O prazo do social não passa do início dele (que é depois do jogo): fica o do tipo.
  await INSERT.into(EVENTS).entries(data);
  await audit('CREATE_LINKED_EVENT', 'Events', data.ID, { game: game.ID, eventType: type.ID });
  return data.ID;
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
  if (type.active === false) return req.reject(400, `O tipo "${type.name}" está desativado`, 'eventType_ID');
  data.status = 'DRAFT';
  await applyTypeDefaults(data, type, s);
  checkEvent(req, data, type);
  await checkLinkedGame(req, data.linkedGame_ID);
  await checkSelection(req, data);
  checkTimes(req, data, s.timeZone);
}

/** O vínculo aponta para um jogo (#25). */
async function checkLinkedGame(req, gameId) {
  if (!gameId) return;
  const game = await SELECT.one.from(EVENTS).columns('ID', 'status', 'eventType.category as category').where({ ID: gameId });
  if (game?.category !== 'MATCH') req.error(400, 'O vínculo precisa ser com um jogo', 'linkedGame_ID');
  else if (LOCKED.includes(game.status)) req.error(400, 'Esse jogo já foi encerrado ou cancelado', 'linkedGame_ID');
}

/**
 * Público "seleção" (#25): o assistente manda junto as presenças dos escolhidos
 * (só player_ID). Ficam pendentes; o publicar avisa só essas pessoas.
 */
async function checkSelection(req, data) {
  const chosen = data.attendances ?? [];
  if (!chosen.length) return void delete data.attendances;
  if (data.audience !== 'SELECTED') return req.error(400, 'Só a seleção manual leva a lista de chamados', 'attendances');
  const ids = [...new Set(chosen.map((a) => a.player_ID).filter(Boolean))];
  const active = await SELECT.from('futebol.Players').columns('ID', 'position').where({ ID: { in: ids }, status: 'ACTIVE' });
  if (active.length !== ids.length || ids.length !== chosen.length) {
    return req.error(400, 'A seleção só aceita jogadores ativos, cada um uma vez', 'attendances');
  }
  data.attendances = active.map((p) => ({ player_ID: p.ID, position: p.position, status: 'PENDING' }));
}

/**
 * Completa o evento com os padrões do tipo e da Central de Configurações (só o
 * que veio vazio). Usada ao criar e pelo assistente Novo evento (eventDefaults),
 * para mostrar os mesmos valores que o servidor gravaria.
 */
export async function applyTypeDefaults(data, type, s) {
  data.eventType_ID = type.ID;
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
    // `in`, e não ??=: vaga nula informada (assistente sem limite) fica nula.
    if (!('slots' in data)) data.slots = type.limitSlots ? type.defaultSlots : null;
    data.maxGuests ??= type.allowGuests ? (type.defaultMaxGuests ?? s.maxGuestsPerPlayer) : 0;
    data.pixKey_ID ??= type.defaultPixKey_ID ?? s.defaultBarbecuePix_ID;
    if (data.chargeMode !== 'FREE') data.paymentTiming ??= type.defaultPaymentTiming ?? null;
  }
  if (type.category === 'MATCH' || data.chargeMode === 'FREE') data.paymentTiming = null;

  if (data.eventDate) {
    const hours = type.confirmationDeadlineHours ?? s.confirmationDeadlineHours;
    data.confirmationDeadline ??= new Date(startInstant(data, s.timeZone) - hours * 3600_000).toISOString();
    data.paymentDeadline ??= paymentDeadlineOf(data, type, s);
  }

  // Faixas de preço do tipo (#25): copiadas para o evento, editáveis nele.
  if (!data.prices?.length && data.chargeMode === 'PER_PERSON') {
    const prices = await SELECT.from('futebol.EventTypePrices')
      .columns('description', 'amount', 'forGuest', 'sortOrder')
      .where({ eventType_ID: type.ID })
      .orderBy('sortOrder');
    if (prices.length) data.prices = prices;
  }
  return data;
}

/** Até quando pagar: a véspera, se é antes (#39); senão, os dias depois do evento. */
const paymentDeadlineOf = (event, type, s) =>
  addDays(event.eventDate, event.paymentTiming === 'BEFORE' ? -1 : (type?.paymentDeadlineDays ?? s.paymentDeadlineDays));

/** Regras do evento novo (#25): público, rateio, faixas e vínculo com o jogo. */
function checkEvent(req, data, type) {
  if (data.audience && !AUDIENCES.includes(data.audience)) req.error(400, 'Público inválido', 'audience');
  // Pagando depois (#39), o custo real só se sabe depois: aqui é só estimativa.
  if (data.chargeMode === 'SPLIT' && data.paymentTiming !== 'AFTER' && !(Number(data.totalCost) > 0)) {
    req.error(400, 'No rateio, informe o custo total', 'totalCost');
  }
  for (const p of data.prices ?? []) {
    if (!String(p.description ?? '').trim()) req.error(400, 'Toda faixa de preço precisa de um nome', 'prices');
    if (Number(p.amount) < 0) req.error(400, 'Valor da faixa não pode ser negativo', 'prices');
  }
  if (data.linkedGame_ID && type.category === 'MATCH') {
    req.error(400, 'Só evento social se vincula a um jogo', 'linkedGame_ID');
  }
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
  // Presenças só mudam pelas actions (confirmar, recusar, publicar).
  if ('attendances' in data) return req.reject(400, 'A lista de chamados não muda por aqui');
  if (data.linkedGame_ID) await checkLinkedGame(req, data.linkedGame_ID);

  // Pagar antes ou depois (#39): o prazo acompanha, e não muda com o rateio já cobrado.
  if ('paymentTiming' in data && data.paymentTiming !== event.paymentTiming) {
    if (event.splitAmount != null) req.error(409, 'O rateio já foi cobrado: não dá mais para mudar quando se paga', 'paymentTiming');
    const type = await SELECT.one.from('futebol.EventTypes', data.eventType_ID ?? event.eventType_ID);
    if (type?.category === 'MATCH') data.paymentTiming = null;
    else if (!('paymentDeadline' in data)) {
      data.paymentDeadline = paymentDeadlineOf({ ...event, ...data }, type, await settings.getAll());
    }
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
  // Prazo novo: o job do prazo e o lembrete valem de novo (#36).
  if (data.confirmationDeadline && new Date(data.confirmationDeadline) > new Date()) {
    Object.assign(data, { reminderSentAt: null, deadlineHandledAt: null });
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
  try {
    return await publishEvent(event);
  } catch (err) {
    if (err.status) return req.reject(err.status, err.message);
    throw err;
  }
}

/** Publica o evento. Também usada pelo gerarAgenda (#36). @returns quantos foram chamados */
export async function publishEvent(event) {
  if (event.status !== 'DRAFT') throw fail(409, 'Só evento em rascunho pode ser publicado');
  const tz = await settings.get('timeZone');
  if (startInstant(event, tz) <= Date.now()) {
    throw fail(400, 'Este evento já começou. Ajuste a data ou a hora antes de publicar');
  }

  // Seleção manual (#25): o assistente já criou a presença de cada escolhido;
  // publicar só avisa essas pessoas, sem chamar mais ninguém.
  const audience = { status: 'ACTIVE' };
  if (event.audience === 'MONTHLY') audience.playerType = 'MONTHLY';
  if (event.audience === 'SELECTED') {
    const chosen = await SELECT.from('futebol.Attendances').columns('player_ID').where({ event_ID: event.ID, player_ID: { '!=': null } });
    if (!chosen.length) throw fail(400, 'Escolha quem será chamado para este evento antes de publicar');
    audience.ID = { in: chosen.map((a) => a.player_ID) };
  }
  const players = await SELECT.from('futebol.Players').columns('ID', 'position').where(audience);
  const already = new Set(
    (await SELECT.from('futebol.Attendances').columns('player_ID').where({ event_ID: event.ID })).map((a) => a.player_ID),
  );
  const fresh = players.filter((p) => !already.has(p.ID));
  if (fresh.length) {
    await INSERT.into('futebol.Attendances').entries(
      fresh.map((p) => ({ event_ID: event.ID, player_ID: p.ID, status: 'PENDING', position: p.position })),
    );
  }
  // Na seleção manual, as presenças já existiam: completa a posição e avisa todos os escolhidos.
  const invited = event.audience === 'SELECTED' ? players : fresh;
  if (event.audience === 'SELECTED') {
    for (const p of players) {
      await UPDATE('futebol.Attendances').set({ position: p.position }).where({ event_ID: event.ID, player_ID: p.ID, position: null });
    }
  }

  if (invited.length) {
    const when = formatWhen(event, tz);
    const until = event.confirmationDeadline ? formatInstant(event.confirmationDeadline, tz) : '';
    await notify(
      invited.map((p) => p.ID),
      'NEW_EVENT',
      {
        title: `Novo evento: ${event.title}`,
        text: `${when}${event.location ? `, ${event.location}` : ''}.${until ? ` Confirme até ${until}.` : ''}`,
        link: `#/agenda/${event.ID}`,
        vars: { titulo: event.title, data: when, local: event.location, prazo: until },
      },
    );
  }

  await UPDATE(EVENTS, event.ID).with({ status: 'OPEN' });
  await audit('PUBLISH_EVENT', 'Events', event.ID, { invited: invited.length });
  return invited.length;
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
    const when = formatWhen(event, tz);
    await notify(
      attendees.map((a) => a.player_ID),
      'EVENT_CANCELLED',
      {
        title: `Cancelado: ${event.title}`,
        text: `O evento de ${when} foi cancelado.${reason ? ` Motivo: ${reason}` : ''}`,
        link: `#/agenda/${event.ID}`,
        vars: { titulo: event.title, data: when, motivo: reason },
      },
    );
    notified = attendees.length;
  }

  await audit('CANCEL_EVENT', 'Events', event.ID, { reason, chargesCancelled: charges, notified });
}

/** Contagens e cor do status, só quando pedidas no $select. */
const ACCOUNT_FIELDS = [
  'accountIncome', 'accountReceivable', 'accountExpenses', 'accountBalance', 'accountProjected',
  'accountAvailable', 'accountPaid', 'accountOpen', 'accountResult', 'accountCriticality', 'accountText',
];

/** Pagamento antes (#39): quanto já dá para gastar nas compras, até o evento acontecer. */
async function availableText(eventId, account) {
  const event = await SELECT.one.from(EVENTS).columns('status', 'paymentTiming').where({ ID: eventId });
  if (event?.paymentTiming !== 'BEFORE' || !['OPEN', 'CLOSED'].includes(event.status)) return null;
  const cash = await SELECT.one.from('futebol.Balance').columns('balance');
  return `Disponível para as compras: ${money(Math.max(account.balance, 0))} (arrecadado menos o já gasto). Saldo do caixa do grupo: ${money(cash?.balance ?? 0)}.`;
}

/** Prestação de contas (#28): os totais; o texto para o grupo só no detalhe. */
async function addAccountFigures(rows, wants) {
  const accounts = await eventAccounts(rows.map((r) => r.ID));
  for (const r of rows) {
    const a = accounts[r.ID];
    r.accountIncome = a.income;
    r.accountReceivable = a.receivable;
    r.accountExpenses = a.expenses;
    r.accountBalance = a.balance;
    r.accountProjected = a.projected;
    r.accountPaid = a.paidCharges;
    r.accountOpen = a.openCharges;
    r.accountResult = balanceText(a.balance);
    r.accountCriticality = a.balance > 0 ? 3 : a.balance < 0 ? 1 : 0;
    if (wants('accountAvailable') && rows.length === 1) r.accountAvailable = await availableText(r.ID, a);
    if (wants('accountText') && rows.length === 1) r.accountText = (await eventAccount(r.ID)).text;
  }
}

async function addEventFigures(result, req) {
  const rows = [result].flat().filter((r) => r?.ID);
  if (!rows.length) return;
  const columns = req.query.SELECT.columns;
  const wants = (name) => !columns || columns.some((c) => c === '*' || c.ref?.at(-1) === name);

  if (wants('statusCriticality')) for (const r of rows) r.statusCriticality = EVENT_CRITICALITY[r.status] ?? 0;
  if (ACCOUNT_FIELDS.some(wants)) await addAccountFigures(rows, wants);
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
