// Dia do jogo (issue #29; seção 7.0.2): "Cheguei" na janela, organizador do dia,
// ordem de chegada, inclusão na hora, quem entra no sorteio e o atrasado.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { addDays, localDate, zonedToUtc } from "../srv/lib/time.js";
import { drawPool, gameDayAccess, isGameDay, selfCheckInRule } from "../srv/lib/game-day.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const TZ = "America/Sao_Paulo";
const id = () => cds.utils.uuid();
const NAMES = ["ana", "bia", "caio", "duda", "edu"];
const ids = { admin: id(), ...Object.fromEntries(NAMES.map((n) => [n, id()])) };
const P = "/odata/v4/player";
const ADMIN = "/odata/v4/admin";
const S = {};
const DEFAULTS = {
  whoDraws: "ORGANIZER", selfCheckin: true, checkinMinBefore: 240, checkinMinAfter: 240, latecomerGoesTo: "WAITLIST",
  defaultNewcomerRating: 3, dropInGameFee: 30, guestGameFee: null, chargeHost: true, autoWaitlist: true,
};
const today = () => localDate(new Date(), TZ);
// Começa agora: com a janela de 240 min, o check-in está aberto.
const nowTime = () => new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", second: "2-digit" }).format(new Date());

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE", position: "OUTFIELD" };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", isAdmin: true },
      ...NAMES.map((n, i) => ({ ...base, ID: ids[n], fullName: n[0].toUpperCase() + n.slice(1), email: `${n}@x.com`, cpf: String(i + 2) })),
    );
  for (const who of ["admin", ...NAMES]) S[who] = await loginAs(`${who}@x.com`);
});
beforeEach(() => setSettings(DEFAULTS));

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}
const setSettings = (data) => cds.db.run(UPDATE("futebol.Settings", 1).set(data));

/** Jogo de hoje, começando agora; organizado pela Bia. `status` por jogador (padrão CONFIRMED). */
async function game(over = {}, statuses = {}) {
  const match = await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }));
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Events").entries({
      ID, eventType_ID: match.ID, title: "Jogo de terça", eventDate: today(), startTime: nowTime(), status: "OPEN",
      outfieldSlots: 10, goalkeeperSlots: 2, maxGuests: 2, chargeMode: "PER_PERSON", organizer_ID: ids.bia, ...over,
    }),
  );
  const att = {};
  for (const n of NAMES) {
    const status = n in statuses ? statuses[n] : "CONFIRMED";
    if (!status) continue; // não foi chamado
    att[n] = id();
    await cds.db.run(INSERT.into("futebol.Attendances").entries({ ID: att[n], event_ID: ID, player_ID: ids[n], status, position: "OUTFIELD" }));
  }
  return { eventId: ID, att };
}
const arrive = (who, attId) => POST(`${P}/MyEvents(${attId})/PlayerService.selfCheckIn`, {}, S[who]);
const checkIn = (who, attendanceId, arrived = true) => POST(`${P}/checkIn`, { attendanceId, arrived }, S[who]);
const row = (attId) => cds.db.run(SELECT.one.from("futebol.Attendances", attId));
const msg = (res) => res.data.error?.message;
const people = async (who, eventId) => (await GET(`${P}/GameDayPeople?$filter=eventId eq ${eventId}`, S[who])).data.value;

describe("Cheguei", () => {
  test("numera na ordem de chegada; repetir avisa a posição", async () => {
    const { att } = await game();
    expect((await arrive("caio", att.caio)).data).toMatchObject({ present: true, arrivalOrder: 1 });
    expect((await arrive("ana", att.ana)).data.arrivalOrder).toBe(2);
    const again = await arrive("caio", att.caio);
    expect(again.status).toBe(409);
    expect(msg(again)).toMatch(/chegou em 1º/);
    expect((await row(att.caio)).checkedInAt).toBeTruthy();
  });

  test("dois ao mesmo tempo não ganham o mesmo número", async () => {
    const { att } = await game();
    const res = await Promise.all(NAMES.map((n) => arrive(n, att[n])));
    expect(res.map((r) => r.data.arrivalOrder).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  test("a janela: antes, dentro (inclusive nas pontas) e depois", () => {
    const s = { selfCheckin: true, checkinMinBefore: 30, checkinMinAfter: 30, timeZone: TZ };
    const event = { category: "MATCH", status: "OPEN", eventDate: "2026-12-15", startTime: "20:00:00" };
    const at = (time) => selfCheckInRule(event, { status: "CONFIRMED" }, s, zonedToUtc("2026-12-15", time, TZ).getTime());
    expect(at("19:29:59")).toEqual({ can: false, hint: "O check-in abre em 15/12 19:30" });
    expect(at("19:30:00").can).toBe(true);
    expect(at("20:30:00").can).toBe(true);
    expect(at("20:30:01").hint).toMatch(/fechou em 15\/12 20:30/);
  });

  test("recusa desligado na configuração, não confirmado, cancelado e presença de outro", async () => {
    const { att } = await game({}, { caio: "PENDING" });
    expect(msg(await arrive("caio", att.caio))).toMatch(/não está entre os confirmados/);
    expect([403, 404]).toContain((await arrive("caio", att.ana)).status);
    await setSettings({ selfCheckin: false });
    expect((await arrive("ana", att.ana)).status).toBe(409);
    await setSettings({ selfCheckin: true });
    const off = await game({ status: "CANCELLED" });
    expect((await arrive("ana", off.att.ana)).status).toBe(409);
  });

  test("quem desiste depois de chegar sai da ordem, sem deixar buraco", async () => {
    const { att } = await game({ startTime: "23:59:59" });
    for (const n of ["ana", "caio", "duda"]) await checkIn("bia", att[n]);
    expect((await POST(`${P}/MyEvents(${att.ana})/PlayerService.decline`, {}, S.ana)).status).toBe(200);
    expect(await row(att.ana)).toMatchObject({ present: null, arrivalOrder: null });
    expect((await row(att.caio)).arrivalOrder).toBe(1);
    expect((await row(att.duda)).arrivalOrder).toBe(2);
  });
});

describe("organizador do dia", () => {
  test("admin designa e tira; só jogador ativo e só em jogo; não muda pelo PATCH", async () => {
    const { eventId } = await game({ organizer_ID: null });
    const set = (playerId, who = "admin") => POST(`${ADMIN}/Events(${eventId})/AdminService.setOrganizer`, { playerId }, S[who]);
    expect((await set(ids.caio, "ana")).status).toBe(403);
    expect((await set(id())).status).toBe(400);
    expect((await set(ids.caio)).status).toBe(204);
    expect((await GET(`${ADMIN}/Events(${eventId})?$select=organizerName`, S.admin)).data.organizerName).toBe("Caio");
    await PATCH(`${ADMIN}/Events(${eventId})`, { organizer_ID: ids.ana }, S.admin);
    expect((await cds.db.run(SELECT.one.from("futebol.Events", eventId))).organizer_ID).toBe(ids.caio);
    expect((await set(null)).status).toBe(204);
    const bbq = await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "SOCIAL" }));
    const social = await game({ eventType_ID: bbq.ID });
    expect((await POST(`${ADMIN}/Events(${social.eventId})/AdminService.setOrganizer`, { playerId: ids.ana }, S.admin)).status).toBe(409);
  });

  test("marca Chegou e Faltou, com auditoria; jogador comum não marca", async () => {
    const { att } = await game();
    expect((await checkIn("ana", att.caio)).status).toBe(403);
    await checkIn("bia", att.ana);
    await checkIn("admin", att.caio);
    expect((await checkIn("bia", att.ana, false)).data).toMatchObject({ present: false, arrivalOrder: null });
    expect(await row(att.ana)).toMatchObject({ present: false, arrivalOrder: null, status: "CONFIRMED" });
    expect((await row(att.caio)).arrivalOrder).toBe(1);
    expect((await POST(`${P}/checkIn`, { attendanceId: att.ana }, S.bia)).status).toBe(400);
    expect(await cds.db.run(SELECT.from("futebol.AuditLog").where({ action: "CHECK_IN", entityKey: att.ana }))).toHaveLength(2);
  });

  test("antes do dia do jogo e com o jogo encerrado não marca", async () => {
    const early = await game({ eventDate: addDays(today(), 1) });
    expect(msg(await checkIn("bia", early.att.ana))).toMatch(/abre no dia do jogo/);
    const done = await game({ status: "COMPLETED" });
    expect((await checkIn("bia", done.att.ana)).status).toBe(409);
  });

  test("quem não confirmou entra na hora, mesmo lotado, e o avulso recebe a diária", async () => {
    await cds.db.run(UPDATE("futebol.Players", ids.duda).set({ playerType: "DROP_IN" }));
    const { eventId, att } = await game({ outfieldSlots: 1 }, { caio: "WAITLIST", duda: "DECLINED", edu: "WAITLIST" });
    await cds.db.run(UPDATE("futebol.Attendances", att.caio).set({ waitlistPosition: 1 }));
    await cds.db.run(UPDATE("futebol.Attendances", att.edu).set({ waitlistPosition: 2 }));
    expect((await checkIn("bia", att.duda, false)).status).toBe(409); // não confirmou: não é falta
    await checkIn("bia", att.caio);
    await checkIn("bia", att.duda);
    expect(await row(att.caio)).toMatchObject({ status: "CONFIRMED", waitlistPosition: null, arrivalOrder: 1 });
    expect((await row(att.edu)).waitlistPosition).toBe(1);
    expect(await row(att.duda)).toMatchObject({ status: "CONFIRMED", arrivalOrder: 2 });
    const charges = await cds.db.run(SELECT.from("futebol.Charges").where({ event_ID: eventId, player_ID: ids.duda }));
    expect(charges.map((c) => Number(c.amount))).toEqual([30]);
    await cds.db.run(UPDATE("futebol.Players", ids.duda).set({ playerType: "MONTHLY" }));
  });

  test("inclui jogador que não foi chamado", async () => {
    const { eventId, att } = await game({}, { edu: null });
    expect((await POST(`${P}/addArrivedPlayer`, { eventId, playerId: ids.edu }, S.ana)).status).toBe(403);
    const res = await POST(`${P}/addArrivedPlayer`, { eventId, playerId: ids.edu }, S.bia);
    expect(res.data).toMatchObject({ present: true, arrivalOrder: 1 });
    // Já chamado: usa a mesma presença, sem duplicar.
    expect((await POST(`${P}/addArrivedPlayer`, { eventId, playerId: ids.ana }, S.bia)).data.attendanceId).toBe(att.ana);
    expect((await POST(`${P}/addArrivedPlayer`, { eventId, playerId: id() }, S.bia)).status).toBe(400);
  });

  test("inclui convidado com a cobrança de quem trouxe; sem cobrança só o admin", async () => {
    const { eventId } = await game({ outfieldSlots: 1 }, { caio: "PENDING" });
    const add = (who, body) => POST(`${P}/addArrivedGuest`, { eventId, name: "Zeca", ...body }, S[who]);
    expect((await add("ana", { hostId: ids.ana })).status).toBe(403);
    expect((await add("bia", {})).status).toBe(400);
    expect((await add("bia", { hostId: ids.caio })).status).toBe(400); // não confirmou
    const res = await add("bia", { hostId: ids.ana });
    expect(res.data).toMatchObject({ present: true, arrivalOrder: 1 });
    expect((await row(res.data.attendanceId)).status).toBe("CONFIRMED"); // mesmo lotado
    const charges = await cds.db.run(SELECT.from("futebol.Charges").where({ event_ID: eventId }));
    expect(charges.map((c) => [c.player_ID, Number(c.amount)])).toEqual([[ids.ana, 30]]);
    expect((await add("admin", { name: "Tio" })).data.arrivalOrder).toBe(2);
  });
});

describe("permissão (quem sorteia) e o que cada um vê", () => {
  const user = (n) => ({ id: ids[n], is: (role) => role === "Admin" && n === "admin" });

  test.each([
    ["ADMIN", { bia: [true, false], ana: [false, false], admin: [true, true] }],
    ["ORGANIZER", { bia: [true, true], ana: [false, false], admin: [true, true] }],
    ["CONFIRMED", { bia: [true, true], ana: [true, true], caio: [false, false] }],
  ])("%s", async (whoDraws, expected) => {
    const { eventId, att } = await game();
    await checkIn("bia", att.ana); // a Ana chegou; o Caio confirmou, mas não chegou
    for (const [n, [canCheckIn, canDraw]] of Object.entries(expected)) {
      expect(await gameDayAccess({ ID: eventId, organizer_ID: ids.bia }, user(n), { whoDraws })).toEqual({ canCheckIn, canDraw });
    }
  });

  test("a tela traz as permissões; recusados só aparecem para quem organiza; jogo alheio não aparece", async () => {
    const { eventId, att } = await game({}, { caio: "DECLINED", duda: "PENDING", edu: null });
    const day = async (who) => GET(`${P}/GameDays(${eventId})`, S[who]);
    expect((await day("ana")).data).toMatchObject({ canSelfCheckIn: true, canCheckIn: false, canDraw: false, confirmedCount: 2, presentCount: 0, myAttendanceId: att.ana });
    expect((await day("bia")).data).toMatchObject({ canCheckIn: true, canDraw: true, organizerName: "Bia" });
    expect((await day("admin")).data).toMatchObject({ canCheckIn: true, myAttendanceId: null, canSelfCheckIn: false });
    expect((await day("edu")).status).toBe(404);
    expect((await people("ana", eventId)).map((p) => p.name).sort()).toEqual(["Ana", "Bia"]);
    expect((await people("bia", eventId)).map((p) => p.name).sort()).toEqual(["Ana", "Bia", "Caio", "Duda"]);
    expect(await people("edu", eventId)).toEqual([]);
    // Sem filtro, nada de jogos alheios nem de recusados.
    const all = (await GET(`${P}/GameDayPeople`, S.edu)).data.value;
    expect(all.some((p) => p.eventId === eventId)).toBe(false);
    expect((await GET(`${P}/GameDayPlayers`, S.bia)).data.value.length).toBe(6);
    expect((await GET(`${P}/GameDayPlayers`, S.ana)).status).toBe(403);
  });

  test("botão Dia do jogo: no dia, ou depois enquanto o jogo não é encerrado", () => {
    const s = { timeZone: TZ };
    const at = zonedToUtc("2026-12-15", "09:00:00", TZ).getTime();
    const is = (over) => isGameDay({ category: "MATCH", status: "OPEN", eventDate: "2026-12-15", ...over }, s, at);
    expect(is({})).toBe(true);
    expect(is({ eventDate: "2026-12-16" })).toBe(false);
    expect(is({ eventDate: "2026-12-14" })).toBe(true);
    expect(is({ eventDate: "2026-12-14", status: "COMPLETED" })).toBe(false);
    expect(is({ status: "CANCELLED" })).toBe(false);
    expect(is({ category: "SOCIAL" })).toBe(false);
  });
});

describe("sorteio e atrasado", () => {
  test("só quem fez check-in entra no sorteio, na ordem de chegada", async () => {
    const { eventId, att } = await game();
    await checkIn("bia", att.duda);
    await checkIn("bia", att.ana);
    await checkIn("bia", att.caio, false);
    expect((await cds.db.run(drawPool(eventId))).map((a) => a.ID)).toEqual([att.duda, att.ana]);
  });

  /** Times publicados: o 1 (força 20) com a Ana e o 2 (força 15) com a Bia. */
  async function published(standby = false) {
    const g = await game();
    const teams = [id(), id(), ...(standby ? [id()] : [])];
    await cds.db.run(
      INSERT.into("futebol.Teams").entries(
        teams.map((ID, i) => ({ ID, event_ID: g.eventId, number: i + 1, name: `Time ${i + 1}`, totalStrength: [20, 15, 4][i], avgStrength: [20, 15, 4][i], standby: i === 2 })),
      ),
    );
    await checkIn("bia", g.att.ana);
    await checkIn("bia", g.att.bia);
    await cds.db.run(UPDATE("futebol.Attendances", g.att.ana).set({ team_ID: teams[0] }));
    await cds.db.run(UPDATE("futebol.Attendances", g.att.bia).set({ team_ID: teams[1] }));
    await cds.db.run(UPDATE("futebol.Events", g.eventId).set({ teamsPublished: true }));
    return { ...g, teams };
  }
  const late = (who, attendanceId) => POST(`${P}/addLatecomer`, { attendanceId }, S[who]);

  test("vai para o time de espera, criado se não existe; os outros times não mudam", async () => {
    const { eventId, att, teams } = await published();
    expect((await late("ana", att.caio)).status).toBe(403);
    const res = await late("bia", att.caio);
    expect(res.data).toMatchObject({ arrivalOrder: 3, teamName: "Time de espera" });
    expect((await late("bia", att.duda)).data.teamId).toBe(res.data.teamId);
    const all = await cds.db.run(SELECT.from("futebol.Teams").where({ event_ID: eventId }).orderBy("number"));
    expect(all.map((t) => [t.number, Number(t.totalStrength), !!t.standby])).toEqual([[1, 20, false], [2, 15, false], [3, 6, true]]);
    expect(Number(all[2].avgStrength)).toBe(3);
    expect((await row(att.ana)).team_ID).toBe(teams[0]);
    // Já está num time: nem de novo, nem falta.
    expect((await late("bia", att.caio)).status).toBe(409);
    expect((await checkIn("bia", att.caio, false)).status).toBe(409);
  });

  test("ou para o mais fraco, somando a força (rating, senão a nota do novato)", async () => {
    await setSettings({ latecomerGoesTo: "WEAKEST" });
    await cds.db.run(UPDATE("futebol.Players", ids.caio).set({ rating: 4.5 }));
    const { att, teams } = await published(true);
    expect((await late("bia", att.caio)).data.teamId).toBe(teams[1]); // o de espera não conta
    const team = await cds.db.run(SELECT.one.from("futebol.Teams", teams[1]));
    expect([Number(team.totalStrength), Number(team.avgStrength)]).toEqual([7.5, 3.75]); // Bia 3 + Caio 4,5
    await cds.db.run(UPDATE("futebol.Players", ids.caio).set({ rating: null }));
  });

  test("sem times publicados, recusa", async () => {
    const { att } = await game();
    expect(msg(await late("bia", att.caio))).toMatch(/ainda não foram publicados/);
  });
});
