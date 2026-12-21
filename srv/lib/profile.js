// Meu perfil (issue #45; seções 5.2 e 6.7): apelido, telefone, posição e foto.
// Nome, e-mail e CPF são só do admin.
//
// Posição: vale na hora para os próximos jogos, até 2 horas antes de cada um.
// Como vagas e fila do jogo são por posição, quem já respondeu muda de lugar:
//   - confirmado: só se há vaga na nova posição; senão continua como estava
//     naquele jogo (ninguém perde a vaga por mexer no perfil);
//   - na fila: sai da fila antiga e entra no fim da nova;
//   - sem resposta ou "não vou": só troca a posição.
// O que ficou como estava aparece no perfil (positionNote).
//
//   PUT    /me/photo                 corpo = a imagem; a foto de quem está logado
//   DELETE /me/photo                 tira a foto
//   GET    /players/:playerId/photo  qualquer usuário logado
import crypto from 'node:crypto';
import cds from '@sap/cds';
import * as settings from './settings.js';
import { startInstant, localDate } from './time.js';
import { capacity, closeGap, confirmedCounts, lastInQueue, loadEvent, lockEvent, positionOf, promoteFirst } from './attendance.js';
import { checkFile, fail, sendFile } from './receipts.js';
import { audit } from './audit.js';
import { allGroups } from './group-scope.js';
import { updatePersonal } from './accounts.js';

const { SELECT, UPDATE } = cds.ql;
const PLAYERS = 'futebol.Players';
const ACCOUNTS = 'futebol.Accounts';

/** Endereço da foto em cada membro da conta, em todos os grupos (cada um com o próprio ID). */
function setPhotoUrls(accountId, version) {
  return allGroups(async () => {
    const members = await cds.db.run(SELECT.from(PLAYERS).columns('ID').where({ account_ID: accountId }));
    for (const m of members) {
      await cds.db.run(UPDATE(PLAYERS, m.ID).set({ photoUrl: version ? `/players/${m.ID}/photo?v=${version}` : null }));
    }
  });
}
const ATTENDANCES = 'futebol.Attendances';

export const POSITION_LOCK_HOURS = 2;

const POSITION_NAME = { OUTFIELD: 'linha', GOALKEEPER: 'goleiro' };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Posição antes da edição, para o after saber se mudou.
const previous = new WeakMap();

/** Por que a posição neste jogo não muda mais; null = ainda muda. */
export function positionFrozen(event, attendance, s, now = Date.now()) {
  if (now > startInstant(event, s.timeZone) - POSITION_LOCK_HOURS * 3600_000) return `faltam menos de ${POSITION_LOCK_HOURS} horas`;
  if (event.teamsPublished || attendance.team_ID) return 'os times já foram sorteados';
  return null;
}

async function validate(req) {
  const { data } = req;
  if ('nickname' in data) data.nickname = String(data.nickname ?? '').trim() || null;
  if ('phone' in data) {
    data.phone = String(data.phone ?? '').trim() || null;
    const digits = data.phone?.replace(/\D/g, '').length;
    if (data.phone && (!/^[\d\s()+-]+$/.test(data.phone) || digits < 10 || digits > 13)) {
      req.error(400, 'Informe o telefone com DDD, ex.: (11) 91234-5678', 'phone');
    }
  }
  if ('position' in data) {
    if (!data.position) req.error(400, 'Escolha a sua posição', 'position');
    const old = await SELECT.one.from(PLAYERS).columns('position').where({ ID: req.user.id });
    previous.set(req, old?.position ?? null);
  }
}

/** Próximos jogos publicados em que a presença está com outra posição. */
async function mismatches(playerId, position, s, now) {
  const rows = await SELECT.from(ATTENDANCES)
    .columns('ID', 'event_ID', 'position', 'status', 'team_ID')
    .where({
      player_ID: playerId,
      'event.eventType.category': 'MATCH',
      'event.status': { in: ['OPEN', 'CLOSED'] },
      'event.eventDate': { '>=': localDate(new Date(now), s.timeZone) },
    })
    .orderBy('event_ID'); // sempre na mesma ordem: duas trocas ao mesmo tempo não se travam
  return rows.filter((a) => a.position !== position);
}

/** Leva a nova posição aos próximos jogos, um por vez, com a linha do evento travada. */
export async function syncPosition(playerId, position, now = Date.now()) {
  const s = await settings.getAll();
  for (const { ID, event_ID } of await mismatches(playerId, position, s, now)) {
    await lockEvent(event_ID);
    const event = await loadEvent(event_ID);
    const current = await SELECT.one.from(ATTENDANCES, ID);
    if (!current || positionFrozen(event, current, s, now)) continue;
    await moveTo(event, current, position, s);
  }
}

async function moveTo(event, current, position, s) {
  const set = (data) => UPDATE(ATTENDANCES, current.ID).set({ position, ...data });
  if (positionOf(current) === position) return set({}); // posição vazia já contava como linha

  if (current.status === 'CONFIRMED') {
    const counts = (await confirmedCounts([event.ID]))[event.ID];
    if (counts[position] >= capacity(event, position)) return; // sem vaga: continua como estava
    await set({});
    if (s.autoWaitlist) await promoteFirst(event, current, s); // a vaga antiga vai para a fila
  } else if (current.status === 'WAITLIST') {
    await set({ waitlistPosition: (await lastInQueue(event, { position })) + 1 });
    await closeGap(event, current, current.waitlistPosition);
    if (s.autoWaitlist) await promoteFirst(event, { position }, s);
  } else {
    await set({});
  }
}

/** Jogos em que a posição do perfil não valeu, um por linha, com o motivo; null = nenhum. */
export async function positionNote(playerId, position, now = Date.now()) {
  if (!position) return null;
  const s = await settings.getAll();
  const lines = [];
  for (const a of await mismatches(playerId, position, s, now)) {
    if (a.status === 'DECLINED' || positionOf(a) === position) continue;
    const event = await loadEvent(a.event_ID);
    if (now >= startInstant(event, s.timeZone)) continue;
    const counts = (await confirmedCounts([event.ID]))[event.ID];
    const full = counts[position] >= capacity(event, position) && `não há vaga de ${POSITION_NAME[position]}`;
    const why = positionFrozen(event, a, s, now) || full;
    const day = event.eventDate.split('-').reverse().slice(0, 2).join('/');
    lines.push(`${event.title} (${day}): você continua como ${POSITION_NAME[positionOf(a)]}${why ? `, porque ${why}` : ''}.`);
  }
  return lines.length ? lines.join('\n') : null;
}

export function register(srv) {
  const { Me } = srv.entities;
  srv.before('UPDATE', Me, validate);
  srv.after('UPDATE', Me, async (_result, req) => {
    // Apelido e telefone são da conta (#49): valem nos outros grupos dela também.
    const personal = Object.fromEntries(['nickname', 'phone'].filter((k) => k in req.data).map((k) => [k, req.data[k]]));
    if (Object.keys(personal).length) await updatePersonal(req.user.attr.account, personal);
    const { position } = req.data;
    if (!position || !previous.has(req) || previous.get(req) === position) return;
    await syncPosition(req.user.id, position);
    await audit('CHANGE_POSITION', 'Players', req.user.id, { position: { old: previous.get(req), new: position } });
  });
}

// ---------------------------------------------------------------- foto

/** PUT: grava (ou troca) a própria foto. */
export async function uploadPhoto(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!req.user?.id) return fail(res, 401, 'Faça login para continuar');
  if (!String(req.headers['content-type'] ?? '').toLowerCase().startsWith('image/')) return fail(res, 415, 'Envie uma foto (JPG, PNG ou WebP)');
  const file = checkFile(req, res);
  if (!file) return;
  // O endereço muda a cada troca: o navegador pode guardar a foto sem mostrar a antiga.
  // A foto é da conta (#49): vale em todos os grupos dela.
  const version = crypto.randomBytes(4).toString('hex');
  const account = req.user.attr.account;
  await cds.db.run(UPDATE(ACCOUNTS, account).set({ photo: file.body, photoMimeType: file.type }));
  await setPhotoUrls(account, version);
  res.json({ photoUrl: `/players/${req.user.id}/photo?v=${version}` });
}

/** DELETE: tira a própria foto. */
export async function deletePhoto(req, res) {
  res.set('Cache-Control', 'no-store');
  if (!req.user?.id) return fail(res, 401, 'Faça login para continuar');
  const account = req.user.attr.account;
  await cds.db.run(UPDATE(ACCOUNTS, account).set({ photo: null, photoMimeType: null }));
  await setPhotoUrls(account, null);
  res.status(204).end();
}

/** GET: a foto de um jogador, para quem está logado. */
export async function downloadPhoto(req, res) {
  res.set('Cache-Control', 'private, no-store');
  if (!req.user?.id) return fail(res, 401, 'Faça login para continuar');
  const { playerId } = req.params;
  // O membro é procurado no grupo atual (filtro de grupo): foto de outro grupo dá 404.
  const player = UUID.test(playerId)
    ? await cds.db.run(SELECT.one.from(PLAYERS).columns('account.photo as photo', 'account.photoMimeType as photoMimeType').where({ ID: playerId }))
    : null;
  if (!player?.photo) return fail(res, 404, 'Este jogador não tem foto');
  if (req.query.v) res.set('Cache-Control', 'private, max-age=604800');
  await sendFile(res, player.photo, player.photoMimeType, 'foto');
}
