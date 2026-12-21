// Jobs agendados (issue #36; seção 3.6). O GitHub Actions chama POST /jobs/tick
// de hora em hora (.github/workflows/jobs.yml), porque o serviço gratuito dorme e
// um timer interno não é confiável. O tick decide o que rodar pela configuração e
// pelo horário do grupo.
//
// Rodar duas vezes não duplica nada:
// - jobs diários e mensais guardam em JobRuns.lastKey o dia ou mês já feito;
// - os de evento têm a condição no próprio registro (data já com jogo, prazo já
//   tratado, votação já aberta).
// Cada job, e nos de evento cada evento, roda na própria transação: uma falha não
// desfaz nem impede o resto. Se algum falhar, a resposta é 500 e o workflow acusa.
import { createHash, timingSafeEqual } from 'node:crypto';
import cds from '@sap/cds';
import { audit } from './audit.js';
import * as settings from './settings.js';
import { fillSpots, loadEvent, lockEvent } from './attendance.js';
import { generateMonthlyFees, money } from './charges.js';
import { dbExpiry, dbInfo } from './db-expiry.js';
import { allGroups, forGroup } from './group-scope.js';
import { applyTypeDefaults, insertLinkedEvent, publishEvent } from './event-actions.js';
import { closeEventList } from './event-charges.js';
import { flushOutbox, notify, quietUntil } from './notify.js';
import { fail } from './receipts.js';
import { applyLateFees, processAbsences } from './standing.js';
import { addDays, formatInstant, formatWhen, localDate, nextWeekday, startInstant, zonedToUtc } from './time.js';
import { closeVoting, openVoting } from './voting.js';

const { SELECT, INSERT, UPDATE } = cds.ql;
const LOG = cds.log('jobs');
const EVENTS = 'futebol.Events';
const CHARGES = 'futebol.Charges';
const JOB_RUNS = 'futebol.JobRuns';
const HOUR = 3600_000;
const LIVE = ['OPEN', 'CLOSED'];
const UNPAID = ['PENDING', 'REJECTED'];

// Votação de jogo mais antigo que isto não abre mais: só encerra o jogo.
const VOTING_MAX_AGE_HOURS = 72;
// Evento criado há menos tempo que isto acabou de ser anunciado: o lembrete espera.
const FRESH_HOURS = 6;

const brDate = (iso) => iso.split('-').reverse().join('/');
const daysBetween = (from, to) => Math.round((Date.parse(to) - Date.parse(from)) / 86400_000);

// ---------------------------------------------------------------- agenda

/** Cria (e publica) os próximos jogos. Data que já tem jogo, até cancelado, é pulada. */
async function generateSchedule(now, s) {
  const type = await SELECT.one.from('futebol.EventTypes').where({ category: 'MATCH', active: true }).orderBy('createdAt', 'name');
  if (!type) return { created: 0 };
  const barbecue = s.barbecueWithGame
    ? await SELECT.one.from('futebol.EventTypes').where({ category: 'SOCIAL', active: true }).orderBy('name')
    : null;
  const first = nextWeekday(s.defaultWeekday, s.timeZone, now);
  let created = 0;
  for (let week = 0; week < s.weeksAhead; week++) {
    const eventDate = addDays(first, week * 7);
    if (await SELECT.one.from(EVENTS).columns('ID').where({ eventDate, 'eventType.category': 'MATCH' })) continue;
    const data = await applyTypeDefaults({ ID: cds.utils.uuid(), eventDate, status: 'DRAFT', audience: 'ALL' }, type, s);
    if (new Date(data.confirmationDeadline) <= now) continue; // em cima da hora: ninguém teria como responder
    await INSERT.into(EVENTS).entries(data);
    await audit('CREATE_EVENT', 'Events', data.ID, { title: data.title, eventDate, startTime: data.startTime });
    const ids = [data.ID];
    if (barbecue) ids.push(await insertLinkedEvent(await SELECT.one.from(EVENTS, data.ID), barbecue, s));
    if (s.autoPublish) for (const id of ids) await publishEvent(await SELECT.one.from(EVENTS, id));
    created++;
  }
  return { created };
}

// ---------------------------------------------------------------- financeiro

/**
 * Mês da mensalidade a gerar agora, ou null. Com o dia de gerar depois do dia do
 * vencimento, a mensalidade é a do mês seguinte. Vencimento que já passou não é
 * gerado sozinho: seria uma cobrança nascendo vencida.
 */
export function monthToGenerate(now, s) {
  if (!s.autoGenerateMonthlyFees || !(Number(s.monthlyFee) > 0)) return null;
  const today = localDate(now, s.timeZone);
  if (Number(today.slice(8)) < s.monthlyFeeGenerationDay) return null;
  const month = s.monthlyFeeGenerationDay > s.dueDay ? addDays(`${today.slice(0, 7)}-28`, 5).slice(0, 7) : today.slice(0, 7);
  return `${month}-${String(s.dueDay).padStart(2, '0')}` < today ? null : month;
}

/**
 * Lembrete de vencimento, um por jogador: remindDaysBefore antes (uma vez) e,
 * depois de vencer, a cada remindEveryDaysAfter.
 */
async function remindDue(now, s) {
  const today = localDate(now, s.timeZone);
  const charges = await SELECT.from(CHARGES)
    .columns('ID', 'player_ID', 'description', 'amount', 'dueDate', 'lastReminderAt', 'createdAt')
    .where({ status: { in: UNPAID }, dueDate: { '<=': addDays(today, s.remindDaysBefore) }, 'player.status': 'ACTIVE' })
    .orderBy('dueDate');
  const due = charges.filter((c) => {
    if (c.lastReminderAt) {
      const since = daysBetween(localDate(new Date(c.lastReminderAt), s.timeZone), today);
      return c.dueDate < today && since >= s.remindEveryDaysAfter;
    }
    // Criada hoje: o aviso da cobrança acabou de sair.
    return localDate(new Date(c.createdAt ?? 0), s.timeZone) < today;
  });
  const byPlayer = new Map();
  for (const c of due) byPlayer.set(c.player_ID, [...(byPlayer.get(c.player_ID) ?? []), c]);

  for (const [playerId, list] of byPlayer) {
    const total = money(list.reduce((sum, c) => sum + Number(c.amount), 0));
    const line = (c) => `${c.description ?? 'Cobrança'} (${money(c.amount)}) ${c.dueDate < today ? 'venceu' : 'vence'} em ${brDate(c.dueDate)}`;
    const one = list.length === 1;
    const text = one ? `${line(list[0])}.` : `${list.map(line).join('; ')}.`;
    await notify(playerId, 'PAYMENT_REMINDER', {
      title: one ? `Lembrete: ${list[0].description ?? 'cobrança'}` : `${list.length} cobranças para pagar: ${total}`,
      text,
      link: one ? `#/financeiro/${list[0].ID}` : '#/financeiro',
      vars: { titulo: one ? (list[0].description ?? 'cobrança') : `${list.length} cobranças`, valor: total, motivo: text },
    });
    await UPDATE(CHARGES).set({ lastReminderAt: now.toISOString() }).where({ ID: { in: list.map((c) => c.ID) } });
  }
  return { players: byPlayer.size, charges: due.length };
}

/** Comprovante de cobrança aprovada há mais tempo que a retenção sai do banco. */
async function cleanReceipts(now, s) {
  const limit = new Date(now);
  limit.setUTCMonth(limit.getUTCMonth() - s.receiptRetentionMonths);
  const removed = await UPDATE(CHARGES)
    .set({ receipt: null, receiptMimeType: null })
    .where({ status: 'APPROVED', approvedAt: { '<': limit.toISOString() }, receiptMimeType: { '!=': null } });
  return { removed };
}

// ---------------------------------------------------------------- eventos

const ids = async (query) => (await query).map((e) => e.ID);

/** Quem ainda não respondeu recebe um lembrete, horas antes do prazo. */
async function remindConfirmation(eventId, now, s) {
  const changed = await UPDATE(EVENTS).set({ reminderSentAt: now.toISOString() }).where({ ID: eventId, reminderSentAt: null });
  if (!changed) return;
  const event = await loadEvent(eventId);
  const pending = await SELECT.from('futebol.Attendances')
    .columns('player_ID')
    .where({ event_ID: eventId, status: 'PENDING', 'player.status': 'ACTIVE' });
  const when = formatWhen(event, s.timeZone);
  const until = formatInstant(event.confirmationDeadline, s.timeZone);
  await notify(
    pending.map((a) => a.player_ID),
    'CONFIRMATION_REMINDER',
    {
      title: `Você vai? ${event.title}`,
      text: `${when}. Falta a sua resposta: o prazo é ${until}.`,
      link: `#/agenda/${eventId}`,
      vars: { titulo: event.title, data: when, local: event.location, prazo: until },
    },
  );
}

/**
 * Passou o prazo: a fila ocupa as vagas (grupo primeiro, depois convidados, com a
 * cobrança de cada um) e, se ninguém pode mais confirmar ou é rateio, a lista fecha.
 */
async function handleDeadline(eventId, now, s) {
  await lockEvent(eventId);
  const event = await loadEvent(eventId);
  if (event.status !== 'OPEN') return;
  await UPDATE(EVENTS, eventId).set({ deadlineHandledAt: now.toISOString() });
  if (startInstant(event, s.timeZone) > now.getTime()) await fillSpots(event, s);
  const split = event.category === 'SOCIAL' && event.chargeMode === 'SPLIT';
  if (split || !s.allowConfirmAfterDeadline) await closeEventList(event, s);
}

/** Fim do jogo: a hora de término ou a duração padrão. */
function endInstant(event, s) {
  if (event.endTime) return zonedToUtc(event.eventDate, event.endTime, s.timeZone).getTime();
  return startInstant(event, s.timeZone) + s.durationMin * 60_000;
}

/** Jogo terminado: abre a votação, ou só encerra se não há o que votar. */
async function finishGame(eventId, now, s) {
  const event = await SELECT.one.from(EVENTS).columns('ID', 'eventDate', 'startTime', 'endTime').where({ ID: eventId });
  const voters = await SELECT.from('futebol.Attendances')
    .columns('player_ID')
    .where({ event_ID: eventId, status: 'CONFIRMED', player_ID: { '!=': null } });
  const old = endInstant(event, s) < now.getTime() - VOTING_MAX_AGE_HOURS * HOUR;
  if (s.votingEnabled && voters.length >= 2 && !old) return openVoting(eventId, now);
  await UPDATE(EVENTS).set({ status: 'COMPLETED' }).where({ ID: eventId, status: { in: LIVE } });
}

/** Evento social do dia anterior: realizado. Rateio que ficou aberto é cobrado antes. */
async function finishSocial(eventId, now, s) {
  await lockEvent(eventId);
  const event = await loadEvent(eventId);
  if (event.status === 'OPEN' && event.chargeMode === 'SPLIT') await closeEventList(event, s);
  await UPDATE(EVENTS).set({ status: 'COMPLETED' }).where({ ID: eventId, status: { in: LIVE } });
}

// ---------------------------------------------------------------- banco

const MILESTONES = [25, 23, 20];

async function warnDbExpiry(now, s) {
  const expiry = dbExpiry(s.db.dbCreatedAt, localDate(now, s.timeZone));
  // Quem administra o app (APP_OWNER_EMAIL, #53); sem ele, os admins do grupo.
  const admins = s.db.ownerMember ? [s.db.ownerMember] : await ids(SELECT.from('futebol.Players').columns('ID').where({ isAdmin: true, status: 'ACTIVE' }));
  const left = expiry.daysLeft > 0 ? `${expiry.daysLeft} dia(s)` : 'hoje';
  await notify(admins, 'DB_EXPIRING', {
    title: expiry.daysLeft > 0 ? `O banco de dados expira em ${left}` : 'O banco de dados expirou',
    text: `O plano gratuito vale até ${brDate(expiry.expiresOn)}. Renove antes para não perder os dados: o passo a passo está no README.`,
    link: '/admin/#/',
    vars: { validade: left, data: brDate(expiry.expiresOn) },
  });
  return { admins: admins.length, daysLeft: expiry.daysLeft };
}

// ---------------------------------------------------------------- o que roda

const today = (now, s) => localDate(now, s.timeZone);
/** Uma vez por dia, no primeiro tick fora do horário silencioso. */
const daily = (now, s) => (quietUntil(now, s.quietHoursStart, s.quietHoursEnd, s.timeZone) ? null : today(now, s));

// key(): o dia, mês ou marco desta execução; null = agora não. Sem key(), roda em
// todo tick (a condição está nos dados). list(): um item por transação.
const JOBS = [
  { name: 'gerarAgenda', when: (now, s) => s.autoSchedule && daily(now, s), run: generateSchedule },
  { name: 'gerarMensalidades', key: (now, s) => daily(now, s) && monthToGenerate(now, s), run: (now, s) => generateMonthlyFees(monthToGenerate(now, s)) },
  { name: 'aplicarMultas', key: daily, run: async (now) => ({ created: await applyLateFees(now) }) },
  { name: 'registrarFaltas', key: daily, run: async (now) => ({ absences: await processAbsences(now) }) },
  { name: 'lembretesVencimento', key: (now, s) => (s.dueReminders ? daily(now, s) : null), run: remindDue },
  {
    name: 'lembreteConfirmacao',
    list: (now, s) =>
      ids(
        SELECT.from(EVENTS).columns('ID').where({
          status: 'OPEN',
          reminderSentAt: null,
          createdAt: { '<': new Date(now.getTime() - FRESH_HOURS * HOUR).toISOString() },
          confirmationDeadline: { between: now.toISOString(), and: new Date(now.getTime() + s.confirmationReminderHours * HOUR).toISOString() },
        }),
      ),
    run: remindConfirmation,
  },
  {
    name: 'fecharConfirmacoes',
    list: (now) => ids(SELECT.from(EVENTS).columns('ID').where({ status: 'OPEN', deadlineHandledAt: null, confirmationDeadline: { '<': now.toISOString() } })),
    run: handleDeadline,
  },
  {
    name: 'abrirVotacao',
    list: async (now, s) => {
      const games = await SELECT.from(EVENTS)
        .columns('ID', 'eventDate', 'startTime', 'endTime')
        .where({ status: { in: LIVE }, votingOpenUntil: null, 'eventType.category': 'MATCH', eventDate: { '<=': today(now, s) } });
      const wait = (s.votingEnabled ? s.openVotingHoursAfter : 0) * HOUR;
      return games.filter((e) => endInstant(e, s) + wait <= now.getTime()).map((e) => e.ID);
    },
    run: finishGame,
  },
  {
    name: 'encerrarVotacao',
    list: (now) => ids(SELECT.from(EVENTS).columns('ID').where({ votingClosedAt: null, votingOpenUntil: { '<': now.toISOString() } })),
    run: (id, now) => closeVoting(id, now),
  },
  {
    name: 'encerrarEventosSociais',
    list: (now, s) => ids(SELECT.from(EVENTS).columns('ID').where({ status: { in: LIVE }, 'eventType.category': 'SOCIAL', eventDate: { '<': today(now, s) } })),
    run: finishSocial,
  },
  { name: 'limparComprovantes', key: (now, s) => today(now, s).slice(0, 7), run: cleanReceipts },
  {
    name: 'avisarExpiracaoBanco',
    // Só no grupo de quem administra o app: o banco é um só (dbInfo, #53).
    key: (now, s) => {
      const expiry = s.db.owner && daily(now, s) && dbExpiry(s.db.dbCreatedAt, today(now, s));
      return expiry ? `${s.db.dbCreatedAt}:${MILESTONES.find((d) => expiry.age >= d)}` : null;
    },
    run: warnDbExpiry,
  },
];

const privileged = (fn) => cds.tx({ user: cds.User.privileged }, fn);

async function saveRun(job, data) {
  const changed = await UPDATE(JOB_RUNS).set(data).where({ job });
  if (!changed) await INSERT.into(JOB_RUNS).entries({ job, ...data });
}

async function runJob(job, now, db) {
  const at = now.toISOString();
  const getAll = async () => ({ ...(await settings.getAll()), db });
  if (job.list) {
    const items = await privileged(async () => job.list(now, await getAll()));
    const errors = [];
    for (const id of items) {
      try {
        await privileged(async () => job.run(id, now, await getAll()));
      } catch (err) {
        LOG.error(`${job.name} falhou no evento ${id}:`, err.message);
        errors.push(err.message);
      }
    }
    const result = { events: items.length - errors.length };
    await privileged(() => saveRun(job.name, { lastRunAt: at, lastResult: JSON.stringify(result), lastError: errors.join('; ').slice(0, 500) || null }));
    if (errors.length) throw new Error(errors.join('; '));
    return result;
  }
  return privileged(async () => {
    const s = await getAll();
    if (job.when && !job.when(now, s)) return null;
    const key = job.key ? job.key(now, s) : undefined;
    if (job.key && !key) return null;
    // Trava a linha do job: dois ticks juntos (ou duas instâncias) rodam em fila,
    // e o segundo já vê a chave gravada pelo primeiro.
    const previous = await SELECT.one.from(JOB_RUNS).where({ job: job.name }).forUpdate();
    if (key && previous?.lastKey === key) return null;
    const result = (await job.run(now, s)) ?? {};
    await saveRun(job.name, { lastRunAt: at, lastResult: JSON.stringify(result).slice(0, 500), lastError: null, ...(key && { lastKey: key }) });
    return result;
  });
}

// Um tick por vez neste processo: o retry do workflow espera o que está rodando.
let queue = Promise.resolve();

/**
 * Roda o que estiver na hora.
 * @returns {Promise<{ ran: object, failed: object }>} por job: resultado ou mensagem de erro
 */
export function tick(now = new Date()) {
  const next = queue.then(() => runAll(now));
  queue = next.catch(() => {});
  return next;
}

/**
 * Cada job, em cada grupo ativo (multi-grupo, #48), no fuso e na configuração
 * do grupo. Com mais de um grupo, o resultado de um job é o do último grupo em
 * que ele rodou; a falha diz o grupo.
 */
async function runAll(now) {
  const ran = {};
  const failed = {};
  const groups = await allGroups(() => cds.db.run(SELECT.from('futebol.Groups').columns('ID', 'name').where({ status: 'ACTIVE' }).orderBy('createdAt', 'ID')));
  for (const group of groups) {
    await forGroup(group.ID, async () => {
      const db = await dbInfo(group.ID);
      for (const job of JOBS) {
        try {
          const result = await runJob(job, now, db);
          if (result) ran[job.name] = result;
        } catch (err) {
          LOG.error(`${job.name} falhou no grupo ${group.name}:`, err);
          failed[job.name] = groups.length > 1 ? `${group.name}: ${err.message}` : err.message;
          if (!job.list) {
            const lastError = String(err.message).slice(0, 500);
            await privileged(() => saveRun(job.name, { lastRunAt: now.toISOString(), lastError })).catch(() => {});
          }
        }
      }
    });
  }
  await flushOutbox(); // e-mails destes jobs e os que esperavam o horário silencioso
  return { ran, failed };
}

// ---------------------------------------------------------------- HTTP

const digest = (value) => createHash('sha256').update(String(value)).digest();

/** Segredo certo? Comparação em tempo constante; sem JOB_SECRET no servidor, ninguém entra. */
export function isAuthorized(given, secret = process.env.JOB_SECRET) {
  return !!secret && !!given && timingSafeEqual(digest(given), digest(secret));
}

/** POST /jobs/tick com X-Job-Secret. 500 se algum job falhou, para o workflow acusar. */
export async function tickHandler(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!isAuthorized(req.headers['x-job-secret'])) return fail(res, 401, 'Segredo dos jobs ausente ou inválido');
  const { ran, failed } = await tick();
  const ok = !Object.keys(failed).length;
  // Só os nomes: o log do workflow é público, e a mensagem pode citar alguém.
  res.status(ok ? 200 : 500).json({ ran: Object.keys(ran), failed: Object.keys(failed) });
}
