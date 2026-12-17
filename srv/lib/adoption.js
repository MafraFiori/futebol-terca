// Adoção do app por semana (issue #38): o piloto dá certo quando a maioria do grupo
// confirma pelo app por 2 semanas seguidas. Semana de segunda a domingo, no fuso do
// grupo. Respostas e votos contam na semana do jogo; pagamentos, na semana em que
// foram informados. Só conta resposta dada pelo próprio jogador (answeredInApp):
// quem o admin incluiu à mão não usou o app.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { addDays, localDate, zonedToUtc } from './time.js';

const { SELECT } = cds.ql;
const WEEKS = 4;
const rate = (part, total) => (total ? Math.round((part / total) * 100) : 0);

/** Segunda-feira da semana de uma data (AAAA-MM-DD). */
export const mondayOf = (date) => addDays(date, -((new Date(`${date}T12:00:00Z`).getUTCDay() + 6) % 7));

export async function adoption(now = new Date()) {
  const s = await settings.getAll();
  const current = mondayOf(localDate(now, s.timeZone));
  const weeks = Array.from({ length: WEEKS }, (_, i) => ({
    weekStart: addDays(current, -7 * i), weekEnd: addDays(current, 6 - 7 * i),
    invited: 0, answered: 0, payments: 0, receipts: 0, voters: 0, votes: 0,
  }));
  const weekOf = new Map(weeks.map((w) => [w.weekStart, w]));
  const first = weeks.at(-1).weekStart;

  const games = { 'event.eventDate': { between: first, and: weeks[0].weekEnd }, 'event.eventType.category': 'MATCH', 'event.status': { in: ['OPEN', 'CLOSED', 'COMPLETED'] } };
  const attendances = await SELECT.from('futebol.Attendances')
    .columns('player_ID', 'answeredInApp', 'event.eventDate as eventDate')
    .where({ player_ID: { '!=': null }, 'player.status': 'ACTIVE', ...games });
  // Dois jogos na mesma semana: o jogador conta uma vez.
  const seen = new Map(weeks.map((w) => [w, { invited: new Set(), answered: new Set() }]));
  for (const a of attendances) {
    const sets = seen.get(weekOf.get(mondayOf(a.eventDate)));
    sets.invited.add(a.player_ID);
    if (a.answeredInApp) sets.answered.add(a.player_ID);
  }
  const ballots = await SELECT.from('futebol.Ballots').columns('submittedAt', 'event.eventDate as eventDate').where(games);
  for (const b of ballots) {
    const week = weekOf.get(mondayOf(b.eventDate));
    week.voters++;
    if (b.submittedAt) week.votes++;
  }
  const charges = await SELECT.from('futebol.Charges')
    .columns('reportedAt', 'receiptMimeType')
    .where({ reportedAt: { '>=': zonedToUtc(first, '00:00:00', s.timeZone).toISOString() } });
  for (const c of charges) {
    const week = weekOf.get(mondayOf(localDate(new Date(c.reportedAt), s.timeZone)));
    if (!week) continue;
    week.payments++;
    if (c.receiptMimeType) week.receipts++;
  }
  return weeks.map((w) => {
    const invited = seen.get(w).invited.size;
    const answered = seen.get(w).answered.size;
    return { ...w, invited, answered, answeredRate: rate(answered, invited), votesRate: rate(w.votes, w.voters), majority: answered * 2 > invited };
  });
}

export async function weeklyAdoption(req) {
  const rows = await adoption();
  return req.query.SELECT.one ? (rows[0] ?? null) : Object.assign(rows, { $count: rows.length });
}
