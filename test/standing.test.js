// Inadimplência e faltas (issue #35): desligado não bloqueia nada; ligado, o
// jogador vê o motivo. Multa por atraso, faltas, suspensão e abono.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { invalidate } from "../srv/lib/settings.js";
import { applyLateFees, processAbsences } from "../srv/lib/standing.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE, DELETE } = cds.ql;
const P = "/odata/v4/player";
const A = "/odata/v4/admin";
const id = () => cds.utils.uuid();
const NAMES = ["ana", "bia", "caio", "admin"];
const ids = Object.fromEntries(NAMES.map((n) => [n, id()]));
const S = {};
const day = (offset) => new Date(Date.now() + offset * 86400_000 - 3 * 3600_000).toISOString().slice(0, 10);
const set = async (data) => {
  await cds.db.run(UPDATE("futebol.Settings", 1).set(data));
  invalidate();
};
const OFF = {
  blockDelinquent: false, blockBarbecue: false, blockVoting: false, lateFee: false, lateFeeSince: null, showGroupPendingCharges: false,
  trackAbsences: false, absenceFee: false, suspendForAbsences: false,
};
const player = (n) => cds.db.run(SELECT.one.from("futebol.Players", ids[n]));
const charges = (where) => cds.db.run(SELECT.from("futebol.Charges").where(where));
const tx = (fn) => cds.tx({ user: cds.User.privileged }, fn);
let match, social;

async function event(offset, people = {}, over = {}) {
  const ID = id();
  await cds.db.run(INSERT.into("futebol.Events").entries({ ID, eventType_ID: match, title: "Jogo", eventDate: day(offset), startTime: "20:00:00", status: "OPEN", outfieldSlots: 10, goalkeeperSlots: 2, chargeMode: "FREE", ...over }));
  const att = {};
  for (const [n, data] of Object.entries(people)) {
    att[n] = id();
    await cds.db.run(INSERT.into("futebol.Attendances").entries({ ID: att[n], event_ID: ID, player_ID: ids[n], status: "PENDING", position: "OUTFIELD", ...data }));
  }
  return { ID, att };
}
const charge = async (n, data) => {
  const ID = id();
  await cds.db.run(INSERT.into("futebol.Charges").entries({ ID, player_ID: ids[n], chargeType: "MONTHLY_FEE", description: "Mensalidade", amount: 80, dueDate: day(-20), status: "PENDING", ...data }));
  return ID;
};
const mine = async (n, att) => (await GET(`${P}/MyEvents(${att})`, S[n])).data;
const confirm = (n, att) => POST(`${P}/MyEvents(${att})/PlayerService.confirm`, {}, S[n]);

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(NAMES.map((n, i) => ({
    ID: ids[n], fullName: `${n} completo`, email: `${n}@st.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE", isAdmin: n === "admin",
  })));
  for (const n of NAMES) {
    const res = await axios.post("/odata/v4/auth/login", { email: `${n}@st.com`, password: "senha-certa-123" });
    S[n] = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  }
  match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  social = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "SOCIAL" }))).ID;
});
beforeEach(async () => {
  for (const t of ["Charges", "Attendances", "Events", "Notifications"]) await cds.db.run(DELETE.from(`futebol.${t}`));
  await cds.db.run(UPDATE("futebol.Players").set({ absences: 0, suspendedUntil: null }));
  await set(OFF);
});

describe("inadimplência", () => {
  test("desligado (padrão): deve e confirma normalmente", async () => {
    await charge("ana");
    const { att } = await event(3, { ana: {} });
    expect(await mine("ana", att.ana)).toMatchObject({ canConfirm: true, paymentBlocked: false });
    expect((await confirm("ana", att.ana)).status).toBe(200);
  });

  test("ligado: vê o motivo antes, é recusado e, pagando, volta a confirmar", async () => {
    await set({ blockDelinquent: true, blockGraceDays: 15, blockMinAmount: 50 });
    const { att } = await event(3, { ana: {}, bia: {}, caio: {} });
    const debt = await charge("ana");
    await charge("bia", { dueDate: day(-15) }); // ainda na tolerância
    await charge("caio", { amount: 49.99 }); // abaixo do mínimo
    expect(await mine("ana", att.ana)).toMatchObject({ canConfirm: false, paymentBlocked: true, confirmHint: "Regularize suas pendências para confirmar", canDecline: true });
    const res = await confirm("ana", att.ana);
    expect([res.status, res.data.error.message]).toEqual([409, "Regularize suas pendências para confirmar"]);
    expect((await confirm("bia", att.bia)).status).toBe(200);
    expect((await confirm("caio", att.caio)).status).toBe(200);
    await cds.db.run(UPDATE("futebol.Charges", debt).set({ status: "REPORTED" })); // informou: já não bloqueia
    expect((await confirm("ana", att.ana)).status).toBe(200);
  });

  test("evento social e votação só com o parâmetro deles", async () => {
    await set({ blockDelinquent: true, blockGraceDays: 15, blockMinAmount: 0.01 });
    await charge("ana");
    const { ID, att } = await event(3, { ana: {} }, { eventType_ID: social });
    const ballot = id();
    await cds.db.run(INSERT.into("futebol.Ballots").entries({ ID: ballot, event_ID: ID, voter_ID: ids.ana }));
    await cds.db.run(UPDATE("futebol.Events", ID).set({ votingOpenUntil: new Date(Date.now() + 3600_000).toISOString() }));
    const seen = async () => (await GET(`${P}/MyBallots(${ballot})`, S.ana)).data.blockedHint;
    expect((await mine("ana", att.ana)).canConfirm).toBe(true);
    expect(await seen()).toBeNull();
    await set({ blockBarbecue: true, blockVoting: true });
    expect((await mine("ana", att.ana)).paymentBlocked).toBe(true);
    expect(await seen()).toMatch(/Regularize suas pendências para votar/);
    expect((await POST(`${P}/submitVotes`, { ballotId: ballot }, S.ana)).status).toBe(409);
  });

  test("pendências do grupo só com o parâmetro ligado", async () => {
    await charge("ana");
    await charge("ana", { amount: 20, dueDate: day(-2) });
    await charge("bia", { dueDate: day(2) });
    expect((await GET(`${P}/GroupPendingCharges`, S.caio)).data.value).toEqual([]);
    await set({ showGroupPendingCharges: true });
    const rows = (await GET(`${P}/GroupPendingCharges`, S.caio)).data.value;
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ name: "ana completo", charges: 2, oldest: day(-20) });
    expect(Number(rows[0].amount)).toBe(100);
  });
});

describe("multa por atraso", () => {
  test("uma por cobrança, só do que venceu depois de ligar; cancela junto", async () => {
    const before = await charge("ana", { dueDate: day(-20) });
    expect(await tx(() => applyLateFees())).toBe(0);
    const res = await PATCH(`${A}/Settings(1)`, { lateFee: true, lateFeeType: "P", lateFeeAmount: 2 }, S.admin);
    expect([res.status, res.data.lateFeeSince]).toEqual([200, day(0)]);
    await set({ lateFeeSince: day(-10) }); // como se tivesse ligado há 10 dias
    const due = await charge("ana", { dueDate: day(-1), amount: 33.33 });
    await charge("bia", { dueDate: day(0) }); // vence hoje
    expect(await tx(() => applyLateFees())).toBe(1);
    expect(await tx(() => applyLateFees())).toBe(0);
    expect(await charges({ penaltyFor_ID: before })).toHaveLength(0);
    const [fee] = await charges({ penaltyFor_ID: due });
    expect(fee).toMatchObject({ player_ID: ids.ana, chargeType: "OTHER", status: "PENDING", description: "Multa por atraso: Mensalidade" });
    expect(Number(fee.amount)).toBe(0.67);
    expect((await POST(`${A}/Charges(${due})/AdminService.cancel`, {}, S.admin)).status).toBe(200);
    expect((await charges({ ID: fee.ID }))[0].status).toBe("CANCELLED");
  });
});

describe("faltas", () => {
  const CONFIRMED = { status: "CONFIRMED" };

  test("desligado: não registra, e ligar depois não é retroativo", async () => {
    await event(-1, { ana: CONFIRMED, bia: { ...CONFIRMED, present: true } });
    expect(await tx(() => processAbsences())).toBe(0);
    await set({ trackAbsences: true });
    expect(await tx(() => processAbsences())).toBe(0);
    expect((await player("ana")).absences).toBe(0);
  });

  test("confirmou e não foi; desistiu em cima da hora; jogo sem check-in não conta", async () => {
    await set({ trackAbsences: true, absenceFee: true, absenceFeeAmount: 15 });
    await event(-1, { ana: CONFIRMED, bia: { ...CONFIRMED, present: true }, caio: { status: "DECLINED", lateWithdrawal: true } });
    await event(-2, { bia: CONFIRMED });
    await event(0, { bia: CONFIRMED }); // hoje: só amanhã
    expect(await tx(() => processAbsences())).toBe(2);
    expect(await tx(() => processAbsences())).toBe(0);
    expect((await Promise.all(["ana", "bia", "caio"].map(player))).map((p) => p.absences)).toEqual([1, 0, 1]);
    expect((await charges({ chargeType: "OTHER" })).map((c) => Number(c.amount))).toEqual([15, 15]);
    const [note] = await cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: ids.ana }));
    expect(note.text).toMatch(/confirmou e não foi.*multa é de R\$\s15,00/);
  });

  test("desistência depois do limite avisa antes e marca", async () => {
    await set({ trackAbsences: true, withdrawWithoutAbsenceHours: 168 });
    const { att } = await event(3, { ana: CONFIRMED });
    const far = await event(20, { ana: CONFIRMED });
    expect((await mine("ana", att.ana)).declineHint).toBe("Desistir agora conta como falta");
    expect((await mine("ana", far.att.ana)).declineHint).toBeNull();
    await POST(`${P}/MyEvents(${att.ana})/PlayerService.decline`, {}, S.ana);
    expect((await cds.db.run(SELECT.one.from("futebol.Attendances", att.ana))).lateWithdrawal).toBe(true);
    await confirm("ana", att.ana); // mudou de ideia e volta
    expect((await cds.db.run(SELECT.one.from("futebol.Attendances", att.ana))).lateWithdrawal).toBeNull();
  });

  test("suspensão tira do próximo jogo, promove a fila e o abono desfaz", async () => {
    await set({ trackAbsences: true, suspendForAbsences: true, absencesToSuspend: 3, suspensionGames: 1, absenceFee: true, absenceFeeAmount: 10 });
    await cds.db.run(UPDATE("futebol.Players", ids.ana).set({ absences: 2 }));
    await event(-1, { ana: CONFIRMED, bia: { ...CONFIRMED, present: true } });
    const next = await event(6, { ana: CONFIRMED, caio: { status: "WAITLIST", waitlistPosition: 1 } }, { outfieldSlots: 1 });
    const later = await event(13, { ana: {} });
    await tx(() => processAbsences());
    expect(await player("ana")).toMatchObject({ absences: 0, suspendedUntil: day(6) });
    const status = async (a) => (await cds.db.run(SELECT.one.from("futebol.Attendances", a))).status;
    expect([await status(next.att.ana), await status(next.att.caio)]).toEqual(["DECLINED", "CONFIRMED"]);
    expect((await mine("ana", next.att.ana)).confirmHint).toMatch(/suspenso por faltas até/);
    expect((await mine("ana", later.att.ana)).canConfirm).toBe(true);

    const res = await POST(`${A}/Players(${ids.ana})/AdminService.excuseAbsence`, {}, S.admin);
    expect(res.data).toMatchObject({ absences: 2, title: "Jogo" });
    expect(await player("ana")).toMatchObject({ absences: 2, suspendedUntil: null });
    expect((await charges({ player_ID: ids.ana }))[0].status).toBe("CANCELLED");
    expect((await POST(`${A}/Players(${ids.ana})/AdminService.excuseAbsence`, {}, S.admin)).status).toBe(409);
  });
});
