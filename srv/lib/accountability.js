// Prestação de contas do evento (issue #28; seção 7.0.1): arrecadado x custo
// real = sobra ou falta.
//
// - Arrecadado: cobranças aprovadas do evento (o mesmo critério do Caixa, #21).
// - A receber: cobranças ainda em aberto (pendentes, em análise ou rejeitadas).
// - Custo real: despesas do caixa ligadas ao evento (Expenses.event).
// - Sobra ou falta: arrecadado − custo real. "Se todos pagarem" soma o a receber.
// Cobrança cancelada não conta em nada.
import cds from '@sap/cds';
import { money } from './charges.js';

const { SELECT } = cds.ql;
const OPEN = ['PENDING', 'REPORTED', 'REJECTED'];

const cents = (value) => Math.round(Number(value ?? 0) * 100);
const fromCents = (n) => Number((n / 100).toFixed(2));

/**
 * Números da prestação de contas de cada evento.
 * @returns {{ [eventId]: { income, receivable, expenses, balance, projected, paidCharges, openCharges, expenseCount } }}
 */
export async function eventAccounts(eventIds) {
  const out = {};
  const acc = {};
  for (const id of eventIds) acc[id] = { income: 0, receivable: 0, expenses: 0, paidCharges: 0, openCharges: 0, expenseCount: 0 };
  if (eventIds.length) {
    const charges = await SELECT.from('futebol.Charges')
      .columns('event_ID', 'status', 'sum(amount) as total', 'count(*) as n')
      .where({ event_ID: { in: eventIds }, status: { in: ['APPROVED', ...OPEN] } })
      .groupBy('event_ID', 'status');
    for (const c of charges) {
      const a = acc[c.event_ID];
      if (c.status === 'APPROVED') {
        a.income += cents(c.total);
        a.paidCharges += Number(c.n);
      } else {
        a.receivable += cents(c.total);
        a.openCharges += Number(c.n);
      }
    }
    const expenses = await SELECT.from('futebol.Expenses')
      .columns('event_ID', 'sum(amount) as total', 'count(*) as n')
      .where({ event_ID: { in: eventIds } })
      .groupBy('event_ID');
    for (const e of expenses) {
      acc[e.event_ID].expenses += cents(e.total);
      acc[e.event_ID].expenseCount += Number(e.n);
    }
  }
  for (const [id, a] of Object.entries(acc)) {
    out[id] = {
      income: fromCents(a.income),
      receivable: fromCents(a.receivable),
      expenses: fromCents(a.expenses),
      balance: fromCents(a.income - a.expenses),
      projected: fromCents(a.income + a.receivable - a.expenses),
      paidCharges: a.paidCharges,
      openCharges: a.openCharges,
      expenseCount: a.expenseCount,
    };
  }
  return out;
}

/** "Sobra de R$ 20,00", "Falta R$ 30,00" ou "Empatou: nem sobra nem falta". */
export function balanceText(balance) {
  if (balance > 0) return `Sobra de ${money(balance)}`;
  if (balance < 0) return `Falta ${money(-balance)}`;
  return 'Empatou: nem sobra nem falta';
}

/**
 * Texto pronto para mandar no grupo (WhatsApp): o resumo, as despesas e o
 * resultado. Sem nome de quem pagou ou deve: só totais.
 * @param event { title, eventDate }
 * @param expenses [{ description, amount }]
 */
export function shareText(event, account, expenses = []) {
  const day = String(event.eventDate ?? '').split('-').reverse().join('/');
  const lines = [`*Prestação de contas: ${event.title}${day ? ` (${day})` : ''}*`, ''];
  lines.push(`Arrecadado: ${money(account.income)} (${account.paidCharges} pagamento(s))`);
  if (account.openCharges) lines.push(`A receber: ${money(account.receivable)} (${account.openCharges} em aberto)`);
  lines.push(`Custo real: ${money(account.expenses)}`);
  for (const e of expenses) lines.push(`  • ${e.description}: ${money(e.amount)}`);
  lines.push('', `*${balanceText(account.balance)}*`);
  if (account.openCharges && account.projected !== account.balance) {
    const projected = balanceText(account.projected);
    lines.push(`Se todos pagarem: ${projected[0].toLowerCase()}${projected.slice(1)}`);
  }
  return lines.join('\n');
}

/** O resumo de um evento, com o texto para compartilhar. */
export async function eventAccount(eventId) {
  const event = await SELECT.one.from('futebol.Events').columns('ID', 'title', 'eventDate').where({ ID: eventId });
  if (!event) return null;
  const account = (await eventAccounts([eventId]))[eventId];
  const expenses = await SELECT.from('futebol.Expenses')
    .columns('description', 'amount')
    .where({ event_ID: eventId })
    .orderBy('expenseDate', 'createdAt');
  return { ...account, text: shareText(event, account, expenses) };
}
