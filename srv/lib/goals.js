// Gols e assistências lançados pelos jogadores (issue #32; seção 7.0.3).
//
// - Lançar (recordGoal): um gol por vez, na mesma janela da votação. Com a
//   votação desligada, a janela vai do início do jogo até votingWindowHours
//   depois. Quem pode lançar vem de whoRecordsGoals; convidado não tem login,
//   então quem o trouxe lança por ele. Organizador do dia e admin lançam por
//   qualquer um.
// - Assistência: creditada na hora a alguém do mesmo time, que recebe um aviso.
// - Gol contra: fica sem artilheiro, só com o time.
// - Validação (goalValidation): AUTOMATIC vale na hora e pode ser contestado por
//   disputeHours; TEAMMATE espera um colega confirmar; ADMIN espera o admin.
//   Acima de maxGoalsPerGame, sempre espera o admin (needsAdmin).
// - Contestado ou pendente não conta: rankings (#33) e força leem só VALID.
// - Decidir e corrigir (correctGoal): admin, ou organizador do dia quando o gol
//   não é dele. Tudo fica no AuditLog, com o antes e o depois.
//
// goalRules() é a única fonte do "posso?": as actions e os botões usam a mesma.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { audit } from './audit.js';
import { lockEvent } from './attendance.js';
import { visibleGames } from './game-day.js';
import { notify } from './notify.js';
import { formatInstant, formatWhen, startInstant } from './time.js';
import { isOpen } from './voting.js';

const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const GOALS = 'futebol.Goals';
const EVENTS = 'futebol.Events';
const ATTENDANCES = 'futebol.Attendances';
const HOUR = 3600_000;

export const GOAL_CRITICALITY = { VALID: 3, PENDING: 2, DISPUTED: 1, REJECTED: 0 };

// ---------------------------------------------------------------- leitura

const loadEvents = (ids) =>
  SELECT.from(EVENTS)
    .columns('ID', 'title', 'status', 'eventDate', 'startTime', 'organizer_ID', 'teamsPublished', 'votingOpenUntil', 'votingClosedAt', 'eventType.category as category')
    .where({ ID: { in: ids } });

/** Quem jogou: confirmados que não foram marcados como falta, com o nome e quem trouxe. */
async function loadPeople(eventIds) {
  const rows = await SELECT.from(ATTENDANCES)
    .columns(
      'ID', 'event_ID', 'player_ID', 'team_ID', 'present', 'guest.invitedBy_ID as host_ID',
      'player.nickname as nickname', 'player.fullName as fullName', 'guest.name as guestName',
    )
    .where({ event_ID: { in: eventIds }, status: 'CONFIRMED' });
  return rows
    .filter((a) => a.present == null || !!a.present)
    .map((a) => ({ ...a, name: a.nickname || a.fullName || a.guestName || '' }));
}

/** Mesmo time no sorteio publicado. Sem times, ou sem time definido, qualquer participante serve. */
function sameTeam(event, a, b) {
  return !event.teamsPublished || !a?.team_ID || !b?.team_ID || a.team_ID === b.team_ID;
}

// ---------------------------------------------------------------- regras

/**
 * Dá para lançar gols neste jogo agora?
 * @returns {{ open: boolean, started: boolean, until: string|null, hint: string|null }}
 *   started = o jogo existe e já começou (o admin lança mesmo fora da janela)
 */
export function goalWindow(event, s, now = Date.now()) {
  const no = (hint, started = false) => ({ open: false, started, until: null, hint });
  if (s.statsEnabled === false) return no('O registro de gols está desligado nas configurações');
  if (event.category !== 'MATCH') return no('Só jogo tem gols');
  if (event.status === 'DRAFT' || event.status === 'CANCELLED') return no('Este jogo não foi realizado');
  const start = startInstant(event, s.timeZone);
  const started = now >= start;
  if (!event.votingOpenUntil && s.votingEnabled !== false) return no('O lançamento de gols abre junto com a votação, depois do jogo', started);
  if (!started) return no('O lançamento de gols abre quando o jogo começar');
  const until = event.votingOpenUntil ? new Date(event.votingOpenUntil).getTime() : start + s.votingWindowHours * HOUR;
  const open = event.votingOpenUntil ? isOpen(event, new Date(now)) : now < until;
  if (!open) return no(`O prazo para lançar gols terminou em ${formatInstant(until, s.timeZone)}`, true);
  return { open, started, until: new Date(until).toISOString(), hint: null };
}

/** O papel da pessoa neste jogo. */
function roleIn(event, people, user) {
  const isAdmin = user.is('Admin');
  return {
    id: user.id,
    isAdmin,
    isManager: isAdmin || (!!event.organizer_ID && event.organizer_ID === user.id),
    mine: people.find((a) => a.event_ID === event.ID && a.player_ID === user.id) ?? null,
  };
}

/** Pode lançar gol desta pessoa (sem olhar a janela)? */
function canRecordFor(scorer, role, s) {
  if (role.isManager) return true;
  if (s.whoRecordsGoals === 'ORGANIZER' || !role.mine) return false;
  if (scorer.player_ID === role.id || (!scorer.player_ID && scorer.host_ID === role.id)) return true;
  return s.whoRecordsGoals === 'PARTICIPANTS';
}

/**
 * O que a pessoa pode fazer com um gol já lançado. Os motivos viram a mensagem de erro.
 * @returns {{ remove, confirm, dispute, decide: string|null }} null = pode; texto = por que não
 */
export function goalRules(goal, event, people, role, s, now = Date.now()) {
  const scorer = people.find((a) => a.ID === goal.scorer_ID) ?? null;
  // O gol é "dele": marcou, trouxe o convidado que marcou ou lançou.
  const scored = !!scorer && (scorer.player_ID === role.id || (!scorer.player_ID && scorer.host_ID === role.id));
  const recorded = goal.recordedBy_ID === role.id;
  const own = scored || recorded;
  const win = goalWindow(event, s, now);
  const off = s.statsEnabled === false ? win.hint : null;

  const remove = () => {
    if (off) return off;
    if (role.isAdmin) return null;
    if (!own && !role.isManager) return 'Só quem lançou ou marcou o gol pode tirar';
    if (goal.status === 'REJECTED') return 'Este gol já foi rejeitado';
    return win.open ? null : win.hint;
  };
  const confirm = () => {
    if (off) return off;
    if (goal.status !== 'PENDING') return 'Este gol não está esperando confirmação';
    if (goal.needsAdmin) return 'Este gol precisa da aprovação de um admin';
    if (own) return 'Quem confirma é um colega de time';
    const teammate = role.mine && sameTeam(event, role.mine, scorer ?? { team_ID: goal.team_ID });
    return teammate || role.isManager ? null : 'Quem confirma é um colega de time';
  };
  const dispute = () => {
    if (off) return off;
    if (!role.mine) return 'Só quem participou do jogo pode contestar';
    if (own) return 'O gol é seu: tire o lançamento em vez de contestar';
    if (goal.status === 'DISPUTED') return 'Este gol já foi contestado';
    if (goal.status !== 'VALID') return 'Só gol válido pode ser contestado';
    if (goal.reviewedAt) return 'Este gol já foi decidido pelo organizador ou por um admin';
    const until = new Date(goal.createdAt).getTime() + s.disputeHours * HOUR;
    return now < until ? null : `O prazo para contestar terminou em ${formatInstant(until, s.timeZone)}`;
  };
  const decide = () => {
    if (off) return off;
    if (role.isAdmin) return null;
    if (!role.isManager) return 'Só o organizador do dia ou um admin pode corrigir gols';
    if (goal.needsAdmin && goal.status === 'PENDING') return 'Este gol precisa da aprovação de um admin';
    // Ninguém é juiz do próprio gol. Quem só lançou corrige um engano, mas não julga a contestação.
    const involved = scored || (recorded && (goal.ownGoal || goal.status === 'DISPUTED')) || (!!role.mine && goal.assistant_ID === role.mine.ID) || goal.disputedBy_ID === role.id;
    return involved ? 'Você está envolvido neste gol: peça para um admin decidir' : null;
  };
  return { remove: remove(), confirm: confirm(), dispute: dispute(), decide: decide() };
}

// ---------------------------------------------------------------- apoio das actions

/** Trava o jogo e carrega tudo o que as regras usam; 404 se a pessoa não vê o jogo. */
async function context(req, eventId) {
  const s = await settings.getAll();
  const { seen } = await visibleGames(req.user, s);
  if (!eventId || (seen && !seen.includes(eventId))) return req.reject(404, 'Jogo não encontrado');
  await lockEvent(eventId);
  const [event] = await loadEvents([eventId]);
  if (!event) return req.reject(404, 'Jogo não encontrado');
  const people = await loadPeople([eventId]);
  return { s, event, people, role: roleIn(event, people, req.user) };
}

async function goalContext(req, goalId) {
  const found = goalId && (await SELECT.one.from(GOALS).columns('event_ID').where({ ID: goalId }));
  if (!found) return req.reject(404, 'Gol não encontrado');
  const ctx = await context(req, found.event_ID);
  // Relê com o jogo travado: duas pessoas podem agir no mesmo gol.
  const goal = await SELECT.one.from(GOALS, goalId);
  if (!goal) return req.reject(404, 'Gol não encontrado');
  return { ...ctx, goal, rules: goalRules(goal, ctx.event, ctx.people, ctx.role, ctx.s) };
}

/** Confere artilheiro e assistência e devolve os campos do gol. */
function checkGoal(req, { event, people }, { scorerId, assistantId, ownGoal }) {
  const scorer = people.find((a) => a.ID === scorerId);
  if (!scorer) return req.reject(400, 'Escolha alguém que participou do jogo', 'scorerId');
  const team_ID = event.teamsPublished ? (scorer.team_ID ?? null) : null;
  if (ownGoal) {
    if (assistantId) return req.reject(400, 'Gol contra não tem assistência', 'assistantId');
    return { scorer_ID: null, assistant_ID: null, team_ID, ownGoal: true };
  }
  if (assistantId) {
    const assistant = people.find((a) => a.ID === assistantId);
    if (!assistant) return req.reject(400, 'Escolha alguém que participou do jogo', 'assistantId');
    if (assistant.ID === scorer.ID) return req.reject(400, 'Quem marcou não pode dar a assistência do próprio gol', 'assistantId');
    if (!sameTeam(event, scorer, assistant)) return req.reject(400, 'A assistência precisa ser de alguém do mesmo time', 'assistantId');
  }
  return { scorer_ID: scorer.ID, assistant_ID: assistantId || null, team_ID, ownGoal: false };
}

const linkOf = (event) => `#/pos-jogo/${event.ID}`;
const titleOf = (event) => event.title ?? 'jogo';
const nameOf = (people, attendanceId) => people.find((a) => a.ID === attendanceId)?.name ?? '';
const playerOf = (people, attendanceId) => people.find((a) => a.ID === attendanceId)?.player_ID ?? null;

async function callerName(req) {
  const me = await SELECT.one.from('futebol.Players').columns('nickname', 'fullName').where({ ID: req.user.id });
  return me?.nickname || me?.fullName || 'Alguém';
}

const describe = (goal, people) => (goal.ownGoal ? 'gol contra' : `gol de ${nameOf(people, goal.scorer_ID)}`);

const varsOf = (event, s, quem, detalhe) => ({ titulo: titleOf(event), data: formatWhen(event, s.timeZone), quem, motivo: detalhe });

async function notifyAssistant(req, { event, people, s }, goal) {
  const player = playerOf(people, goal.assistant_ID);
  if (!player || player === req.user.id) return;
  const who = await callerName(req);
  await notify(player, 'ASSIST_CREDITED', {
    title: 'Assistência para você',
    text: `${who} registrou uma assistência sua no ${describe(goal, people)} (${titleOf(event)}). Se não foi você, conteste no app.`,
    link: linkOf(event),
    vars: varsOf(event, s, who),
  });
}

async function notifyReviewers(req, { event, people, s }, goal, { title, text, organizer = false }) {
  const admins = await SELECT.from('futebol.Players').columns('ID').where({ isAdmin: true, status: 'ACTIVE' });
  // O organizador só é chamado para decidir o que não é dele.
  const involved = [goal.recordedBy_ID, playerOf(people, goal.scorer_ID), playerOf(people, goal.assistant_ID)];
  const ids = [...admins.map((a) => a.ID), ...(organizer && !involved.includes(event.organizer_ID) ? [event.organizer_ID] : [])];
  await notify(ids.filter((id) => id !== req.user.id), 'GOAL_REVIEW', { title, text, link: linkOf(event), vars: varsOf(event, s, await callerName(req), text) });
}

/** Avisa os envolvidos no gol, menos quem fez a ação. */
async function notifyInvolved(req, { event, people, s }, goal, extra, { title, text }) {
  const ids = [goal.recordedBy_ID, playerOf(people, goal.scorer_ID), playerOf(people, goal.assistant_ID), ...extra];
  await notify(ids.filter((id) => id && id !== req.user.id), 'GOAL_UPDATED', {
    title, text, link: linkOf(event), vars: varsOf(event, s, await callerName(req), text),
  });
}

// ---------------------------------------------------------------- actions do jogador

/** Lança um gol. @returns {{ goalId, status, needsAdmin }} */
export async function recordGoal(req) {
  const { eventId, scorerId, assistantId, ownGoal } = req.data;
  const ctx = await context(req, eventId);
  const { event, people, role, s } = ctx;
  const win = goalWindow(event, s);
  if (!win.open && !(role.isAdmin && win.started)) return req.reject(409, win.hint);
  if (ownGoal && !s.trackOwnGoals) return req.reject(409, 'O registro de gol contra está desligado nas configurações');

  const data = checkGoal(req, ctx, { scorerId, assistantId, ownGoal });
  const scorer = people.find((a) => a.ID === scorerId);
  if (!canRecordFor(scorer, role, s)) {
    return req.reject(403, s.whoRecordsGoals === 'ORGANIZER' ? 'Só o organizador do dia ou um admin lança os gols' : 'Você só pode lançar os seus gols e os dos seus convidados');
  }

  let needsAdmin = false;
  if (!role.isAdmin) {
    needsAdmin = s.goalValidation === 'ADMIN';
    if (!needsAdmin && !ownGoal) {
      const { n } = await SELECT.one.from(GOALS).columns('count(*) as n').where({ scorer_ID: scorerId, status: { '!=': 'REJECTED' } });
      needsAdmin = Number(n) >= s.maxGoalsPerGame;
    }
  }
  const status = !role.isAdmin && (needsAdmin || s.goalValidation === 'TEAMMATE') ? 'PENDING' : 'VALID';
  const goal = { ID: cds.utils.uuid(), event_ID: eventId, ...data, recordedBy_ID: req.user.id, status, needsAdmin };
  await INSERT.into(GOALS).entries(goal);

  await notifyAssistant(req, ctx, goal);
  if (scorer.player_ID && scorer.player_ID !== req.user.id && !ownGoal) {
    const who = await callerName(req);
    await notify(scorer.player_ID, 'GOAL_UPDATED', {
      title: 'Gol lançado para você',
      text: `${who} lançou um gol seu em ${titleOf(event)}.`,
      link: linkOf(event),
      vars: varsOf(event, s, who, `${who} lançou um gol seu.`),
    });
  }
  if (needsAdmin) {
    await notifyReviewers(req, ctx, goal, { title: 'Gol para aprovar', text: `Há um ${describe(goal, people)} esperando aprovação em ${titleOf(event)}.` });
  }
  return { goalId: goal.ID, status, needsAdmin };
}

/** Tira um lançamento errado, dentro da janela. */
export async function removeGoal(req) {
  const { goal, event, rules } = await goalContext(req, req.data.goalId);
  if (rules.remove) return req.reject(409, rules.remove);
  await DELETE.from(GOALS).where({ ID: goal.ID });
  await audit('REMOVE_GOAL', 'Goals', goal.ID, { event: event.ID, ...snapshot(goal) });
}

/** Colega de time confirma (validação TEAMMATE). */
export async function confirmGoal(req) {
  const { goal, rules } = await goalContext(req, req.data.goalId);
  if (rules.confirm) return req.reject(409, rules.confirm);
  await UPDATE(GOALS, goal.ID).set({ status: 'VALID' });
  return { goalId: goal.ID, status: 'VALID', needsAdmin: false };
}

/** Contesta um gol: deixa de contar até o organizador ou um admin decidir. */
export async function disputeGoal(req) {
  const ctx = await goalContext(req, req.data.goalId);
  const { goal, event, people, rules } = ctx;
  if (rules.dispute) return req.reject(409, rules.dispute);
  const reason = (req.data.reason ?? '').trim();
  if (!reason) return req.reject(400, 'Conte o motivo da contestação', 'reason');
  if (reason.length > 200) return req.reject(400, 'O motivo pode ter até 200 caracteres', 'reason');
  await UPDATE(GOALS, goal.ID).set({ status: 'DISPUTED', disputedBy_ID: req.user.id, disputeReason: reason });
  const what = describe(goal, people);
  // Quem contestou não é citado para os envolvidos; quem decide vê na tela.
  await notifyInvolved(req, ctx, goal, [], { title: 'Gol contestado', text: `O ${what} em ${titleOf(event)} foi contestado e não conta até ser decidido. Motivo: ${reason}`.slice(0, 300) });
  await notifyReviewers(req, ctx, goal, { title: 'Gol contestado para decidir', text: `O ${what} em ${titleOf(event)} foi contestado. Motivo: ${reason}`.slice(0, 300), organizer: true });
  return { goalId: goal.ID, status: 'DISPUTED', needsAdmin: !!goal.needsAdmin };
}

// ---------------------------------------------------------------- organizador e admin

const snapshot = (g) => ({ scorer: g.scorer_ID, assistant: g.assistant_ID, ownGoal: !!g.ownGoal, status: g.status });

/**
 * Decide ou corrige um gol: ele passa a ser exatamente o que veio nos parâmetros
 * (assistência vazia = sem assistência). status: VALID ou REJECTED.
 */
export async function correctGoal(req) {
  const { goalId, scorerId, assistantId, ownGoal, status } = req.data;
  const ctx = await goalContext(req, goalId);
  const { goal, event, people, rules } = ctx;
  if (rules.decide) return req.reject(403, rules.decide);
  if (!['VALID', 'REJECTED'].includes(status)) return req.reject(400, 'A decisão é validar ou rejeitar o gol', 'status');

  // Rejeitar não mexe no resto. Gol contra que continua contra não tem quem informar.
  let data = {};
  if (status === 'VALID' && !(goal.ownGoal && ownGoal)) data = checkGoal(req, ctx, { scorerId, assistantId, ownGoal });
  const after = { ...goal, ...data, status };
  await UPDATE(GOALS, goal.ID).set({ ...data, status, needsAdmin: false, reviewedAt: new Date().toISOString(), reviewedBy_ID: req.user.id });
  await audit('CORRECT_GOAL', 'Goals', goal.ID, { event: event.ID, before: snapshot(goal), after: snapshot(after) });

  const changed = after.scorer_ID !== goal.scorer_ID || after.assistant_ID !== goal.assistant_ID || !!after.ownGoal !== !!goal.ownGoal;
  if (changed || status !== goal.status) {
    const verb = status === 'REJECTED' ? 'rejeitado' : changed ? 'corrigido' : 'validado';
    const newAssistant = after.assistant_ID !== goal.assistant_ID ? playerOf(people, after.assistant_ID) : null;
    // Quem saiu do gol também fica sabendo; quem entrou na assistência recebe o aviso próprio.
    const others = [goal.disputedBy_ID, playerOf(people, after.scorer_ID)].filter((id) => id !== newAssistant);
    await notifyInvolved(req, ctx, goal, others, { title: `Gol ${verb}`, text: `O ${describe(goal, people)} em ${titleOf(event)} foi ${verb}.` });
    if (newAssistant) await notifyAssistant(req, ctx, after);
  }
  return { goalId: goal.ID, status, needsAdmin: false };
}

// ---------------------------------------------------------------- tela

/** O último jogo que já começou, para abrir a aba de gols sem escolher o jogo. */
export async function lastGame(user, now = Date.now()) {
  const s = await settings.getAll();
  const { seen } = await visibleGames(user, s);
  const games = await SELECT.from(EVENTS)
    .columns('ID', 'eventDate', 'startTime')
    .where({
      'eventType.category': 'MATCH',
      status: { in: ['OPEN', 'CLOSED', 'COMPLETED'] },
      eventDate: { '<=': new Date(now + 24 * HOUR).toISOString().slice(0, 10) },
      ...(seen && { ID: { in: seen } }),
    })
    .orderBy('eventDate desc', 'startTime desc')
    .limit(10);
  return games.find((g) => startInstant(g, s.timeZone) <= now)?.ID ?? null;
}

const rowsOf = (result) => [result].flat().filter((r) => r?.ID);

/** PostGames: a janela e o que a pessoa pode fazer no jogo. */
export async function addPostGameFigures(result, req) {
  const rows = rowsOf(result);
  if (!rows.length) return;
  const s = await settings.getAll();
  const ids = rows.map((r) => r.ID);
  const events = await loadEvents(ids);
  const people = await loadPeople(ids);
  for (const row of rows) {
    const event = events.find((e) => e.ID === row.ID);
    const here = people.filter((a) => a.event_ID === row.ID);
    const role = roleIn(event, here, req.user);
    const win = goalWindow(event, s);
    const open = win.open || (role.isAdmin && win.started);
    const allowed = here.some((a) => canRecordFor(a, role, s));
    let hint = win.hint;
    if (open && !allowed) hint = role.mine ? 'Neste grupo, quem lança os gols é o organizador do dia ou um admin' : 'Só quem participou do jogo lança gols';
    Object.assign(row, {
      canRecord: open && allowed,
      recordHint: hint,
      recordUntil: win.until,
      ownGoals: !!s.trackOwnGoals,
      maxGoals: s.maxGoalsPerGame,
      myAttendanceId: role.mine?.ID ?? null,
    });
  }
}

/** PostGamePeople: por quem a pessoa pode lançar. */
export async function addPostGamePeopleFigures(result, req) {
  const rows = rowsOf(result);
  if (!rows.length) return;
  const s = await settings.getAll();
  const found = await SELECT.from(ATTENDANCES).columns('ID', 'event_ID').where({ ID: { in: rows.map((r) => r.ID) } });
  const eventIds = [...new Set(found.map((a) => a.event_ID))];
  const events = await loadEvents(eventIds);
  const people = await loadPeople(eventIds);
  for (const row of rows) {
    const person = people.find((a) => a.ID === row.ID);
    const event = person && events.find((e) => e.ID === person.event_ID);
    row.canRecordFor = !!event && canRecordFor(person, roleIn(event, people, req.user), s);
  }
}

/** GameGoals: botões de cada gol, e quem lançou ou contestou quando cabe mostrar. */
export async function addGoalFigures(result, req) {
  const rows = rowsOf(result);
  if (!rows.length) return;
  const s = await settings.getAll();
  const goals = await SELECT.from(GOALS).where({ ID: { in: rows.map((r) => r.ID) } });
  const eventIds = [...new Set(goals.map((g) => g.event_ID))];
  const events = await loadEvents(eventIds);
  const people = await loadPeople(eventIds);
  const actors = [...new Set(goals.flatMap((g) => [g.recordedBy_ID, g.disputedBy_ID]).filter(Boolean))];
  const players = actors.length ? await SELECT.from('futebol.Players').columns('ID', 'nickname', 'fullName').where({ ID: { in: actors } }) : [];
  const playerName = (id) => {
    const p = players.find((x) => x.ID === id);
    return p?.nickname || p?.fullName || null;
  };
  for (const row of rows) {
    const goal = goals.find((g) => g.ID === row.ID);
    const event = events.find((e) => e.ID === goal.event_ID);
    const here = people.filter((a) => a.event_ID === goal.event_ID);
    const role = roleIn(event, here, req.user);
    const rules = goalRules(goal, event, here, role, s);
    const scorerPlayer = playerOf(here, goal.scorer_ID);
    Object.assign(row, {
      statusCriticality: GOAL_CRITICALITY[goal.status] ?? 0,
      mine: !!role.mine && goal.scorer_ID === role.mine.ID,
      canRemove: !rules.remove,
      canConfirm: !rules.confirm,
      canDispute: !rules.dispute,
      canDecide: !rules.decide,
      // Gol contra não diz de quem foi, nem por quem lançou.
      recordedByName: goal.ownGoal || goal.recordedBy_ID === scorerPlayer ? null : playerName(goal.recordedBy_ID),
      disputedByName: rules.decide ? null : playerName(goal.disputedBy_ID),
    });
  }
}
