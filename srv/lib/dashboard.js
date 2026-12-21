// Painel do admin (issue #24; seção 7.1): os números do topo (DashboardKpis) e
// o top 5 do rating (TopPlayers). São calculados aqui, e não numa view, porque
// dependem do "hoje" no fuso do grupo e do mínimo de jogos da Central de
// Configurações. Os gráficos usam as views agregáveis AttendanceFacts e
// OpenChargeFacts (db/schema.cds).
import cds from '@sap/cds';
import * as settings from './settings.js';
import { dbExpiry, dbInfo } from './db-expiry.js';
import { currentGroup } from './group-scope.js';
import { localDate, startInstant } from './time.js';
import { confirmedCounts, totalSlots } from './attendance.js';

const { SELECT } = cds.ql;

const OPEN = ['PENDING', 'REJECTED'];
const num = (v) => Number(v ?? 0);
const round2 = (v) => Math.round(num(v) * 100) / 100;

/** Próximo jogo publicado que ainda não começou (aberto ou com a lista fechada). */
export async function nextMatch(s, now = Date.now()) {
  const today = localDate(new Date(now), s.timeZone);
  const candidates = await SELECT.from('futebol.Events')
    .columns(
      'ID', 'title', 'eventDate', 'startTime', 'location', 'status', 'outfieldSlots', 'goalkeeperSlots', 'slots',
      'eventType.category as category',
    )
    .where({ status: { in: ['OPEN', 'CLOSED'] }, eventDate: { '>=': today }, 'eventType.category': 'MATCH' })
    .orderBy('eventDate', 'startTime')
    .limit(10);
  return candidates.find((e) => startInstant(e, s.timeZone) > now) ?? null;
}

export async function kpis(now = Date.now()) {
  const s = await settings.getAll();
  const today = localDate(new Date(now), s.timeZone);
  const row = {
    ID: 1, nextEventId: null, nextEventTitle: null, nextEventDate: null, nextEventStartTime: null, nextEventLocation: null,
    confirmedCount: 0, waitlistCount: 0, totalSlots: null, slotsPercent: 0,
  };

  const event = await nextMatch(s, now);
  if (event) {
    const counts = (await confirmedCounts([event.ID]))[event.ID];
    const waiting = await SELECT.one.from('futebol.Attendances').columns('count(1) as n').where({ event_ID: event.ID, status: 'WAITLIST' });
    const slots = totalSlots(event);
    Object.assign(row, {
      nextEventId: event.ID,
      nextEventTitle: event.title,
      nextEventDate: event.eventDate,
      nextEventStartTime: event.startTime,
      nextEventLocation: event.location,
      confirmedCount: counts.ALL,
      waitlistCount: num(waiting?.n),
      totalSlots: slots,
      slotsPercent: slots ? Math.min(100, Math.round((counts.ALL / slots) * 100)) : 0,
    });
  }

  const awaiting = await SELECT.one.from('futebol.Charges').columns('count(1) as n', 'sum(amount) as total').where({ status: 'REPORTED' });
  const overdue = await SELECT.from('futebol.Charges').columns('player_ID', 'amount').where({ status: { in: OPEN }, dueDate: { '<': today } });
  const balance = await SELECT.one.from('futebol.Balance').columns('balance');
  const active = await SELECT.one.from('futebol.Players').columns('count(1) as n').where({ status: 'ACTIVE' });

  const db = await dbInfo(currentGroup());
  // Banner só para quem recebe o aviso (#53): com APP_OWNER_EMAIL, só essa pessoa.
  const mine = db.owner && (!db.ownerMember || db.ownerMember === cds.context?.user?.id);
  const expiry = mine ? dbExpiry(db.dbCreatedAt, today) : null;

  return {
    ...row,
    dbDaysLeft: expiry?.daysLeft ?? null,
    dbExpiresOn: expiry?.expiresOn ?? null,
    awaitingCount: num(awaiting?.n),
    awaitingAmount: round2(awaiting?.total),
    overdueAmount: round2(overdue.reduce((sum, c) => sum + num(c.amount), 0)),
    overdueCharges: overdue.length,
    overduePlayers: new Set(overdue.map((c) => c.player_ID)).size,
    balance: round2(balance?.balance),
    activePlayers: num(active?.n),
  };
}

/** Os 5 melhores ratings entre os ativos com o mínimo de jogos avaliados (os outros estão "em avaliação"). */
export async function topPlayers(limit = 5) {
  const min = (await settings.get('minGamesForRating')) ?? 3;
  const rows = await SELECT.from('futebol.Players')
    .columns('ID', 'fullName', 'nickname', 'photoUrl', 'rating', 'totalGames')
    .where({ status: 'ACTIVE', rating: { '!=': null }, totalGames: { '>=': min } })
    .orderBy('rating desc', 'totalGames desc', 'fullName')
    .limit(limit);
  return rows.map((r, i) => ({ ...r, position: i + 1, rating: round2(r.rating) }));
}

export function register(srv) {
  const { DashboardKpis, TopPlayers } = srv.entities;
  srv.on('READ', DashboardKpis, async (req) => {
    const row = await kpis();
    return req.query.SELECT.one ? row : Object.assign([row], { $count: 1 });
  });
  srv.on('READ', TopPlayers, async (req) => {
    const rows = await topPlayers();
    return req.query.SELECT.one ? rows[0] ?? null : Object.assign(rows, { $count: rows.length });
  });
}
