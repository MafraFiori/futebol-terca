// Datas e horas no fuso do grupo (srv/lib/time.js, issue #14).
import { zonedToUtc, localDate, addDays, addMinutes, nextWeekday } from "../srv/lib/time.js";

const SP = "America/Sao_Paulo";

test("hora local de Brasília vira o instante certo em UTC", () => {
  expect(zonedToUtc("2026-12-15", "20:00", SP).toISOString()).toBe("2026-12-15T23:00:00.000Z");
  expect(zonedToUtc("2026-12-15", "22:30:00", SP).toISOString()).toBe("2026-12-16T01:30:00.000Z");
  // Fuso com horário de verão: Nova York no inverno (-5) e no verão (-4)
  expect(zonedToUtc("2026-01-10", "12:00", "America/New_York").toISOString()).toBe("2026-01-10T17:00:00.000Z");
  expect(zonedToUtc("2026-07-10", "12:00", "America/New_York").toISOString()).toBe("2026-07-10T16:00:00.000Z");
});

test("data local de um instante", () => {
  // 01:30 UTC do dia 16 ainda é dia 15 em Brasília
  expect(localDate(new Date("2026-12-16T01:30:00Z"), SP)).toBe("2026-12-15");
});

test("soma de dias e minutos", () => {
  expect(addDays("2026-12-30", 3)).toBe("2027-01-02");
  expect(addMinutes("20:00:00", 90)).toBe("21:30:00");
  expect(addMinutes("23:30:00", 60)).toBe("23:59:59"); // não vira o dia
});

test("próxima terça (ISO 2) a partir de várias datas", () => {
  const at = (iso) => new Date(iso);
  expect(nextWeekday(2, SP, at("2026-12-11T15:00:00Z"))).toBe("2026-12-15"); // sexta → terça
  expect(nextWeekday(2, SP, at("2026-12-15T15:00:00Z"))).toBe("2026-12-15"); // terça → hoje
  expect(nextWeekday(2, SP, at("2026-12-16T02:00:00Z"))).toBe("2026-12-15"); // ainda terça em SP
  expect(nextWeekday(1, SP, at("2026-12-15T15:00:00Z"))).toBe("2026-12-21"); // terça → segunda seguinte
});
