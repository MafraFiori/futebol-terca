// Sortear times pelo serviço (issue #30): força, gravação, permissão e rascunho.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { addDays, localDate } from "../srv/lib/time.js";
import { draw } from "../srv/lib/draw.js";
import { strengthsOf } from "../srv/lib/strength.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { DELETE, INSERT, SELECT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const P = "/odata/v4/player";
const id = () => cds.utils.uuid();
// 12 de linha (a Ana organiza), 2 goleiros e o admin.
const NAMES = ["ana", "bia", ...Array.from({ length: 10 }, (_, i) => `jog${i}`), "gol1", "gol2"];
const ids = { admin: id(), ...Object.fromEntries(NAMES.map((n) => [n, id()])) };
const S = {};
const DEFAULTS = {
  whoDraws: "ORGANIZER", drawMode: "BALANCED", outfieldPlayersPerTeam: 6, goalkeepersPerTeam: 1, autoTeamCount: true, leftoverPlayers: "WAIT_TEAM",
  noGoalkeeper: "ROTATION", defaultNewcomerRating: 3, strengthLastNGames: 10, statsWeight: 0, avoidRepeatPairs: true, pairMemoryGames: 3, drawSolutions: 60,
};
const today = () => localDate(new Date(), "America/Sao_Paulo");
let match;

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  await cds.db.run(
    INSERT.into("futebol.Players").entries(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", isAdmin: true },
      ...NAMES.map((n, i) => ({
        ...base, ID: ids[n], fullName: n, email: `${n}@x.com`, cpf: String(i + 2),
        position: n.startsWith("gol") ? "GOALKEEPER" : "OUTFIELD", rating: 2 + (i % 7) * 0.4,
      })),
    ),
  );
  for (const who of ["admin", "ana", "bia"]) {
    const res = await POST("/odata/v4/auth/login", { email: `${who}@x.com`, password: PASSWORD });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[who] = { headers: { cookie: cookie.split(";")[0] } };
  }
  match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
});
const setSettings = (data) => cds.db.run(UPDATE("futebol.Settings", 1).set(data));
beforeEach(() => setSettings(DEFAULTS));
afterEach(async () => {
  await cds.db.run(DELETE.from("futebol.DrawConstraints"));
  // Os jogos de um teste não contam como "últimos jogos" do próximo.
  await cds.db.run(UPDATE("futebol.Events").set({ status: "CANCELLED" }));
});

/** Jogo de hoje com os presentes, na ordem da lista. `absent`: confirmou e não chegou. */
async function game(present = NAMES, absent = [], over = {}) {
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Events").entries({ ID, eventType_ID: match, title: "Jogo", eventDate: today(), startTime: "20:00:00", status: "OPEN", organizer_ID: ids.ana, ...over }),
  );
  const att = {};
  const rows = [...present, ...absent].map((n, i) => ({
    ID: (att[n] = id()), event_ID: ID, player_ID: ids[n], status: "CONFIRMED", position: n.startsWith("gol") ? "GOALKEEPER" : "OUTFIELD",
    ...(i < present.length ? { present: true, arrivalOrder: i + 1 } : {}),
  }));
  await cds.db.run(INSERT.into("futebol.Attendances").entries(rows));
  return { eventId: ID, att };
}
const drawIt = (eventId, who = "ana") => POST(`${P}/drawTeams`, { eventId }, S[who]);
const teams = (eventId) => cds.db.run(SELECT.from("futebol.Teams").where({ event_ID: eventId }).orderBy("number"));
const people = (eventId) => cds.db.run(SELECT.from("futebol.Attendances").where({ event_ID: eventId }));
const logs = (eventId) => cds.db.run(SELECT.from("futebol.DrawLogs").where({ event_ID: eventId }).orderBy("drawNumber"));

describe("sortear", () => {
  test("grava times e histórico; só quem chegou entra; dá para refazer pela semente", async () => {
    const { eventId, att } = await game(NAMES.filter((n) => n !== "jog9"), ["jog9"]);
    const res = await drawIt(eventId);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ drawNumber: 1, teamCount: 2, waitingCount: 0, brokenConstraints: 0 });
    const all = await teams(eventId);
    expect(all.map((t) => [t.name, t.color])).toEqual([["Time Laranja", "Laranja"], ["Time Verde", "Verde"]]);
    const rows = await people(eventId);
    expect(rows.find((a) => a.ID === att.jog9).team_ID).toBeNull();
    expect(rows.filter((a) => a.team_ID)).toHaveLength(13);

    const [log] = await logs(eventId);
    expect(log).toMatchObject({ drawNumber: 1, mode: "BALANCED", createdBy: ids.ana });
    expect(log.seed).toMatch(/^[0-9a-f]{32}$/);
    const again = draw({ ...JSON.parse(log.parameters), seed: log.seed });
    expect(again.teams.map((t) => t.players)).toEqual(JSON.parse(log.result).teams.map((t) => t.players));
    for (const t of again.teams) {
      expect(rows.filter((a) => a.team_ID === all[t.number - 1].ID).map((a) => a.ID).sort()).toEqual(t.players.map((p) => p.id).sort());
      expect(Number(all[t.number - 1].totalStrength)).toBeCloseTo(t.totalStrength, 2);
    }
  });

  test("sortear de novo troca os times e guarda os dois sorteios", async () => {
    const { eventId } = await game();
    await drawIt(eventId);
    const before = (await teams(eventId)).map((t) => t.ID);
    expect((await drawIt(eventId, "admin")).data.drawNumber).toBe(2);
    const after = (await teams(eventId)).map((t) => t.ID);
    expect(after).toHaveLength(2);
    expect(after.some((t) => before.includes(t))).toBe(false);
    expect((await people(eventId)).every((a) => after.includes(a.team_ID))).toBe(true);
    expect((await logs(eventId)).map((l) => [l.drawNumber, l.createdBy])).toEqual([[1, ids.ana], [2, ids.admin]]);
  });

  test("rodízio no gol fica marcado na presença, e sai no próximo sorteio", async () => {
    const { eventId, att } = await game(NAMES.filter((n) => n !== "gol2"));
    await drawIt(eventId);
    const rotating = async () => (await people(eventId)).filter((a) => a.rotatingGoalkeeper);
    expect(await rotating()).toHaveLength(1);
    await setSettings({ noGoalkeeper: "NONE" });
    await drawIt(eventId);
    expect(await rotating()).toHaveLength(0);
    expect(att).toBeTruthy();
  });

  test("permissão, dia, times publicados e gente de menos", async () => {
    const { eventId } = await game();
    expect((await drawIt(eventId, "bia")).status).toBe(403);
    await setSettings({ whoDraws: "CONFIRMED" });
    expect((await drawIt(eventId, "bia")).status).toBe(200);
    await setSettings({ whoDraws: "ADMIN" });
    expect((await drawIt(eventId, "ana")).status).toBe(403);
    expect((await drawIt(eventId, "admin")).status).toBe(200);
    await cds.db.run(UPDATE("futebol.Events", eventId).set({ teamsPublished: true }));
    expect((await drawIt(eventId, "admin")).data.error.message).toMatch(/já foram publicados/);
    const early = await game(NAMES, [], { eventDate: addDays(today(), 1) });
    expect((await drawIt(early.eventId, "admin")).status).toBe(409);
    const few = await game(["ana"], ["bia"]);
    const res = await drawIt(few.eventId, "admin");
    expect([res.status, res.data.error.message]).toEqual([409, expect.stringMatching(/check-in de pelo menos 2/)]);
    expect(await logs(few.eventId)).toEqual([]);
  });

  test("restrições do admin valem; as inativas não", async () => {
    await cds.db.run(
      INSERT.into("futebol.DrawConstraints").entries(
        { ID: id(), playerA_ID: ids.ana, playerB_ID: ids.bia, constraintType: "TOGETHER", active: true },
        { ID: id(), playerA_ID: ids.gol1, playerB_ID: ids.gol2, constraintType: "TOGETHER", active: false },
      ),
    );
    const { eventId, att } = await game();
    for (let i = 0; i < 3; i++) {
      expect((await drawIt(eventId)).data.brokenConstraints).toBe(0);
      const rows = await people(eventId);
      expect(rows.find((a) => a.ID === att.ana).team_ID).toBe(rows.find((a) => a.ID === att.bia).team_ID);
    }
    expect(JSON.parse((await logs(eventId))[0].parameters).constraints).toHaveLength(1);
  });

  test("duplas dos últimos jogos publicados entram no sorteio", async () => {
    const last = await game(["ana", "bia", "jog0"], [], { eventDate: addDays(today(), -7), teamsPublished: true, status: "COMPLETED" });
    const team = id();
    await cds.db.run(INSERT.into("futebol.Teams").entries({ ID: team, event_ID: last.eventId, number: 1 }));
    await cds.db.run(UPDATE("futebol.Attendances").set({ team_ID: team }).where({ ID: { in: [last.att.ana, last.att.bia] } }));
    const { eventId, att } = await game();
    await drawIt(eventId);
    await setSettings({ avoidRepeatPairs: false });
    await drawIt(eventId);
    const [on, off] = (await logs(eventId)).map((l) => JSON.parse(l.parameters).repeats);
    expect(on).toEqual([[...[att.ana, att.bia].sort(), 1]]);
    expect(off).toEqual([]);
  });
});

describe("rascunho", () => {
  test("antes de publicar, ninguém vê o time pelo app; depois, todos", async () => {
    const { eventId } = await game();
    await drawIt(eventId);
    const list = async (who, filter = "") => (await GET(`${P}/GameDayPeople?$filter=eventId eq ${eventId}${filter}`, S[who])).data.value;
    expect((await list("bia")).map((p) => [p.team_ID, p.teamName])).toEqual(NAMES.map(() => [null, null]));
    expect(await list("bia", " and teamName eq 'Time Verde'")).toEqual([]); // nem pelo filtro
    await cds.db.run(UPDATE("futebol.Events", eventId).set({ teamsPublished: true }));
    expect((await list("bia")).every((p) => p.team_ID && /^Time /.test(p.teamName))).toBe(true);
  });

  test("marcado como falta depois do sorteio: sai do time, e a força é refeita", async () => {
    const { eventId, att } = await game();
    await drawIt(eventId);
    const team = (await people(eventId)).find((a) => a.ID === att.bia).team_ID;
    const total = async () => Number((await teams(eventId)).find((t) => t.ID === team).totalStrength);
    const before = await total();
    expect((await POST(`${P}/checkIn`, { attendanceId: att.bia, arrived: false }, S.ana)).status).toBe(200);
    expect((await people(eventId)).find((a) => a.ID === att.bia).team_ID).toBeNull();
    expect(await total()).toBeCloseTo(before - 2.4, 2); // rating da Bia
  });
});

describe("força", () => {
  const strength = async (n, s = {}) => (await strengthsOf([{ ID: "x", player_ID: n ? ids[n] : null }], { ...DEFAULTS, ...s })).get("x");

  test("média dos últimos N jogos avaliados; senão rating, nota inicial e nota do novato", async () => {
    expect(await strength("bia")).toBe(2.4);
    for (const [days, rating] of [[-21, 1], [-14, 4], [-7, 5]]) {
      const { eventId } = await game([], [], { eventDate: addDays(today(), days), status: "COMPLETED", votingClosedAt: new Date().toISOString() });
      await cds.db.run(INSERT.into("futebol.Votes").entries({ ID: id(), event_ID: eventId, ratedPlayer_ID: ids.bia, rating }));
    }
    expect(await strength("bia", { strengthLastNGames: 2 })).toBe(4.5);
    expect(await strength("bia")).toBeCloseTo(3.33, 2);
    await cds.db.run(UPDATE("futebol.Players", ids.jog9).set({ rating: null, initialRating: 3.7 }));
    expect(await strength("jog9")).toBe(3.7);
    await cds.db.run(UPDATE("futebol.Players", ids.jog9).set({ initialRating: null }));
    expect(await strength("jog9")).toBe(3);
    expect(await strength(null, { defaultNewcomerRating: 2.5 })).toBe(2.5); // convidado
  });

  test("peso das estatísticas: gols e assistências válidos por jogo, relativos ao melhor", async () => {
    const { eventId, att } = await game(["jog0", "jog1", "jog2"], [], { eventDate: addDays(today(), -3), status: "COMPLETED" });
    const goal = (over) => ({ ID: id(), event_ID: eventId, status: "VALID", ownGoal: false, ...over });
    await cds.db.run(
      INSERT.into("futebol.Goals").entries([
        goal({ scorer_ID: att.jog0, assistant_ID: att.jog1 }),
        goal({ scorer_ID: att.jog0 }),
        goal({ scorer_ID: att.jog2, status: "REJECTED" }),
      ]),
    );
    const rows = ["jog0", "jog1", "jog2"].map((n) => ({ ID: n, player_ID: ids[n] }));
    const plain = await strengthsOf(rows, DEFAULTS);
    const weighted = await strengthsOf(rows, { ...DEFAULTS, statsWeight: 1 });
    const extra = rows.map((r) => Number((weighted.get(r.ID) - plain.get(r.ID)).toFixed(2)));
    expect(extra).toEqual([1, 0.5, 0]);
  });
});
