// Ordem de chegada no dia do jogo (issue #29; seção 7.0.2): 1, 2, 3... por
// evento, sem buracos. Quem chama já travou a linha do evento (lockEvent), então
// dois check-ins ao mesmo tempo são numerados um depois do outro.
import cds from '@sap/cds';
import * as settings from './settings.js';
import { refreshTeam } from './strength.js';

const { SELECT, UPDATE } = cds.ql;
const ATTENDANCES = 'futebol.Attendances';

/** Marca a chegada; quem já tinha chegado mantém o número. @returns a ordem */
export async function recordArrival(attendance, now = new Date()) {
  if (attendance.present && attendance.arrivalOrder) return attendance.arrivalOrder;
  const row = await SELECT.one.from(ATTENDANCES).columns('max(arrivalOrder) as last').where({ event_ID: attendance.event_ID });
  const arrivalOrder = Number(row?.last ?? 0) + 1;
  await UPDATE(ATTENDANCES, attendance.ID).set({ present: true, arrivalOrder, checkedInAt: now.toISOString() });
  return arrivalOrder;
}

/**
 * Desfaz a chegada, fecha o buraco na ordem e tira a pessoa do time sorteado.
 * @param present false = marcado como Faltou; null = volta a "ainda não chegou"
 */
export async function clearArrival(attendanceId, present = null) {
  const current = await SELECT.one.from(ATTENDANCES).columns('event_ID', 'arrivalOrder', 'team_ID').where({ ID: attendanceId });
  if (!current) return;
  await UPDATE(ATTENDANCES, attendanceId).set({ present, arrivalOrder: null, checkedInAt: null, team_ID: null, rotatingGoalkeeper: false });
  if (current.team_ID) await refreshTeam(current.team_ID, await settings.getAll());
  if (!current.arrivalOrder) return;
  await UPDATE(ATTENDANCES)
    .set({ arrivalOrder: { '-=': 1 } })
    .where({ event_ID: current.event_ID, arrivalOrder: { '>': current.arrivalOrder } });
}
