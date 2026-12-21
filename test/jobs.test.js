// Jobs do tick (issue #36): agenda, mensalidades, lembretes, prazo, votação,
// limpeza e aviso do banco. Rodar de novo não duplica nada.
import cds from "@sap/cds";
import { invalidate } from "../srv/lib/settings.js";
import { isAuthorized, monthToGenerate, tick } from "../srv/lib/jobs.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE, DELETE } = cds.ql;
const id = () => cds.utils.uuid();
const NAMES = ["ana", "bia", "caio", "admin"];
const ids = Object.fromEntries(NAMES.map((n) => [n, id()]));
const all = (entity, where) => cds.db.run(SELECT.from(`futebol.${entity}`).where(where ?? "1 = 1"));
const one = (entity, ID) => cds.db.run(SELECT.one.from(`futebol.${entity}`, ID));
const set = async (data) => {
  await cds.db.run(UPDATE("futebol.Settings", 1).set(data));
  invalidate();
};
// Hora de Brasília → instante. Datas no futuro: publicar confere o relógio de verdade.
const YEAR = new Date().getUTCFullYear() + 1;
const at = (md, time) => new Date(`${YEAR}-${md}T${time}:00-03:00`);
const iso = (md) => `${YEAR}-${md}`;
/** Próxima terça a partir de 02/03. */
const tuesday = (() => {
  const d = new Date(`${YEAR}-03-02T12:00:00Z`);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(5, 10);
})();
const plus = (md, days) => new Date(Date.parse(`${YEAR}-${md}`) + days * 86400_000).toISOString().slice(5, 10);
const QUIET = { autoSchedule: false, autoGenerateMonthlyFees: false, dueReminders: false, monthlyFee: null, barbecueWithGame: false, allowConfirmAfterDeadline: true, dbCreatedAt: `${YEAR + 1}-01-01`, trackAbsences: false, lateFee: false, votingEnabled: true };
let match, social;

async function event(md, people = {}, over = {}) {
  const ID = id();
  await cds.db.run(INSERT.into("futebol.Events").entries({
    ID, eventType_ID: match, title: "Jogo", eventDate: iso(md), startTime: "20:00:00", endTime: "21:00:00", status: "OPEN",
    outfieldSlots: 1, goalkeeperSlots: 0, chargeMode: "FREE", createdAt: new Date().toISOString(), ...over,
  }));
  for (const [n, data] of Object.entries(people)) {
    await cds.db.run(INSERT.into("futebol.Attendances").entries({ event_ID: ID, player_ID: ids[n], status: "PENDING", position: "OUTFIELD", ...data }));
  }
  return ID;
}

beforeAll(async () => {
  await insertPlayers(NAMES.map((n, i) => ({
    ID: ids[n], fullName: `${n} completo`, email: `${n}@jobs.com`, cpf: String(i + 1), birthDate: "1990-01-01", status: "ACTIVE", playerType: n === "caio" ? "DROP_IN" : "MONTHLY", isAdmin: n === "admin",
  })));
  match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  social = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "SOCIAL" }))).ID;
});
beforeEach(async () => {
  for (const t of ["BallotItems", "Ballots", "Charges", "Attendances", "EventPrices", "Events", "Notifications", "JobRuns"]) await cds.db.run(DELETE.from(`futebol.${t}`));
  await set(QUIET);
});

test("só com o segredo", async () => {
  process.env.JOB_SECRET = "abc";
  const post = (headers) => axios.post("/jobs/tick", {}, { headers });
  expect((await post({})).status).toBe(401);
  expect((await post({ "X-Job-Secret": "abd" })).status).toBe(401);
  const ok = await post({ "X-Job-Secret": "abc" });
  expect([ok.status, ok.data.failed]).toEqual([200, []]);
  expect(isAuthorized("", "")).toBe(false); // servidor sem segredo: ninguém entra
});

test("gerarAgenda: cria e publica os próximos jogos, sem duplicar", async () => {
  await set({ autoSchedule: true, weeksAhead: 2, barbecueWithGame: true });
  await tick(at(plus(tuesday, -1), "05:00")); // horário silencioso
  expect(await all("Events")).toHaveLength(0);
  const morning = at(plus(tuesday, -1), "08:00");
  expect((await tick(morning)).failed).toEqual({});
  await tick(morning);
  const events = await all("Events");
  const games = events.filter((e) => e.eventType_ID === match);
  expect(games.map((e) => e.eventDate).sort()).toEqual([iso(tuesday), iso(plus(tuesday, 7))].sort());
  expect(events).toHaveLength(4);
  expect(events.every((e) => e.status === "OPEN")).toBe(true);
  expect(events.filter((e) => e.linkedGame_ID)).toHaveLength(2);
  expect(await all("Attendances", { event_ID: games[0].ID })).toHaveLength(4);

  // Cancelado não volta; em cima da hora não cria.
  await cds.db.run(UPDATE("futebol.Events").set({ status: "CANCELLED" }));
  await tick(at(plus(tuesday, 1), "08:00"));
  expect((await all("Events", { eventType_ID: match })).map((e) => e.eventDate).sort()).toEqual([0, 7, 14].map((d) => iso(plus(tuesday, d))));
  await cds.db.run(DELETE.from("futebol.Events"));
  await tick(at(tuesday, "17:00"));
  expect((await all("Events", { eventType_ID: match })).map((e) => e.eventDate)).toEqual([iso(plus(tuesday, 7))]);
});

test("gerarMensalidades: uma vez por mês, no dia certo", async () => {
  await set({ autoGenerateMonthlyFees: true, monthlyFee: 80, monthlyFeeGenerationDay: 5, dueDay: 10 });
  await tick(at("03-04", "09:00"));
  expect(await all("Charges")).toHaveLength(0);
  await tick(at("03-05", "09:00"));
  await tick(at("03-06", "09:00"));
  const charges = await all("Charges");
  expect(charges).toHaveLength(3); // o avulso não paga mensalidade
  expect(charges[0]).toMatchObject({ referenceMonth: iso("03"), dueDate: iso("03-10") });
  const s = { timeZone: "America/Sao_Paulo", autoGenerateMonthlyFees: true, monthlyFee: 80, monthlyFeeGenerationDay: 1, dueDay: 10 };
  expect(monthToGenerate(at("03-11", "09:00"), s)).toBeNull(); // nasceria vencida
  expect(monthToGenerate(at("12-26", "09:00"), { ...s, monthlyFeeGenerationDay: 25 })).toBe(`${YEAR + 1}-01`);
  expect(monthToGenerate(at("03-05", "09:00"), { ...s, monthlyFee: null })).toBeNull();
});

test("lembretesVencimento: antes, depois e agrupado por jogador", async () => {
  await set({ dueReminders: true, remindDaysBefore: 2, remindEveryDaysAfter: 3 });
  const charge = (n, md, over) => INSERT.into("futebol.Charges").entries({ ID: id(), player_ID: ids[n], chargeType: "OTHER", description: "Bola", amount: 10, dueDate: iso(md), status: "PENDING", ...over });
  await cds.db.run(charge("ana", "03-10"));
  await cds.db.run(charge("ana", "03-10", { amount: 5 }));
  await cds.db.run(charge("bia", "03-10", { status: "REPORTED" }));
  const sent = async () => (await all("Notifications", { type: "PAYMENT_REMINDER" })).length;
  const days = {};
  for (const d of ["07", "08", "09", "10", "11", "12", "13", "14"]) {
    await tick(at(`03-${d}`, "09:00"));
    await tick(at(`03-${d}`, "10:00"));
    days[d] = await sent();
  }
  expect(days).toEqual({ "07": 0, "08": 1, "09": 1, 10: 1, 11: 2, 12: 2, 13: 2, 14: 3 });
  const [first] = await all("Notifications", { type: "PAYMENT_REMINDER" });
  expect(first.player_ID).toBe(ids.ana);
  expect(first.title).toMatch(/2 cobranças para pagar: R\$\s15,00/);
});

test("lembreteConfirmacao: só quem não respondeu, uma vez", async () => {
  const ID = await event(tuesday, { ana: {}, bia: { status: "DECLINED" } }, { confirmationDeadline: at(tuesday, "16:00").toISOString() });
  await tick(at(plus(tuesday, -2), "12:00"));
  expect((await one("Events", ID)).reminderSentAt).toBeNull();
  await tick(at(plus(tuesday, -1), "17:00"));
  await tick(at(plus(tuesday, -1), "18:00"));
  expect((await all("Notifications", { type: "CONFIRMATION_REMINDER" })).map((n) => n.player_ID)).toEqual([ids.ana]);
});

test("fecharConfirmacoes: fila entra; fecha só se a configuração pedir; rateio cobra", async () => {
  const deadline = at(tuesday, "16:00").toISOString();
  const open = await event(tuesday, { ana: { status: "WAITLIST", waitlistPosition: 1 } }, { confirmationDeadline: deadline });
  const split = await event(tuesday, { ana: { status: "CONFIRMED" }, bia: { status: "CONFIRMED" } }, { eventType_ID: social, chargeMode: "SPLIT", totalCost: 100, confirmationDeadline: deadline });
  await tick(at(tuesday, "15:00"));
  expect((await one("Events", split)).status).toBe("OPEN");
  await tick(at(tuesday, "17:00"));
  await tick(at(tuesday, "18:00"));
  expect((await one("Events", open)).status).toBe("OPEN");
  expect((await all("Attendances", { event_ID: open }))[0].status).toBe("CONFIRMED");
  expect((await one("Events", split)).status).toBe("CLOSED");
  expect((await all("Charges", { event_ID: split })).map((c) => Number(c.amount))).toEqual([50, 50]);

  await set({ allowConfirmAfterDeadline: false });
  const closed = await event(tuesday, {}, { confirmationDeadline: deadline });
  await tick(at(tuesday, "19:00"));
  expect((await one("Events", closed)).status).toBe("CLOSED");
});

test("votação: abre horas depois do jogo, encerra na janela; antigo só encerra", async () => {
  const yes = { status: "CONFIRMED" };
  const ID = await event(tuesday, { ana: yes, bia: yes });
  const old = await event(plus(tuesday, -10), { ana: yes, bia: yes });
  const alone = await event(tuesday, { ana: yes });
  const party = await event(plus(tuesday, -1), {}, { eventType_ID: social });
  await tick(at(tuesday, "22:30"));
  expect((await one("Events", ID)).status).toBe("OPEN");
  await tick(at(tuesday, "23:10"));
  await tick(at(tuesday, "23:20"));
  const opened = await one("Events", ID);
  expect([opened.status, !!opened.votingOpenUntil]).toEqual(["COMPLETED", true]);
  expect(await all("Ballots")).toHaveLength(2);
  for (const e of [old, alone, party]) expect(await one("Events", e)).toMatchObject({ status: "COMPLETED", votingOpenUntil: null });
  await tick(at(plus(tuesday, 2), "23:20"));
  expect((await one("Events", ID)).votingClosedAt).toBeTruthy();
});

test("limparComprovantes: só aprovada e antiga", async () => {
  const charge = (over) => ({ ID: id(), player_ID: ids.ana, chargeType: "OTHER", amount: 1, receipt: Buffer.from("x"), receiptMimeType: "image/png", ...over });
  const [old, recent, open] = [
    charge({ status: "APPROVED", approvedAt: iso("01-02") + "T10:00:00Z" }),
    charge({ status: "APPROVED", approvedAt: iso("05-02") + "T10:00:00Z" }),
    charge({ status: "PENDING" }),
  ];
  await cds.db.run(INSERT.into("futebol.Charges").entries([old, recent, open]));
  await tick(at("08-01", "00:10"));
  const types = new Map((await all("Charges")).map((c) => [c.ID, c.receiptMimeType]));
  expect([old, recent, open].map((c) => types.get(c.ID))).toEqual([null, "image/png", "image/png"]);
});

test("aviso do banco: nos dias 20, 23 e 25, só para admins", async () => {
  await cds.db.run(UPDATE("futebol.SystemInfo", 1).set({ dbCreatedAt: iso("03-01") })); // do app, não do grupo (#48)
  for (let d = 10; d <= 31; d++) await tick(at(`03-${d}`, "09:00"));
  const notes = await all("Notifications", { type: "DB_EXPIRING" });
  expect(notes.map((n) => n.title).sort()).toEqual(["O banco de dados expira em 10 dia(s)", "O banco de dados expira em 5 dia(s)", "O banco de dados expira em 7 dia(s)"]);
  expect(new Set(notes.map((n) => n.player_ID))).toEqual(new Set([ids.admin]));
});

test("um job que falha não impede os outros, e a execução fica registrada", async () => {
  await set({ autoSchedule: true, timeZone: "America/Sao_Paulo", weeksAhead: 1, dueReminders: true });
  await cds.db.run(UPDATE("futebol.EventTypes", match).set({ active: true }));
  const off = cds.db.before("INSERT", "futebol.Events", () => { throw new Error("falha simulada"); });
  const { failed, ran } = await tick(at(plus(tuesday, -1), "08:00"));
  expect(off).toBeTruthy();
  expect(failed).toEqual({ gerarAgenda: "falha simulada" });
  expect(Object.keys(ran)).toContain("lembretesVencimento");
  expect((await all("JobRuns", { job: "gerarAgenda" }))[0].lastError).toBe("falha simulada");
});
