// Rankings e "Meus números" (issue #33): só gol válido, períodos, tipo de evento,
// desempate pela configuração, craque e presença.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { periodRange, rank } from "../srv/lib/rankings.js";
import { invalidate } from "../srv/lib/settings.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const NAMES = ["ana", "bia", "caio", "duda", "admin"];
const ids = Object.fromEntries(NAMES.map((n) => [n, id()]));
const S = {};
const setSettings = async (data) => {
  await cds.db.run(UPDATE("futebol.Settings", 1).set(data));
  invalidate();
};
const day = (offset) => new Date(Date.now() - offset * 86400_000).toISOString().slice(0, 10);
let match, otherType;

/** Jogo encerrado. people: { nome: { status, present, goals, assists, mvp } } */
async function game(date, people, over = {}) {
  const ID = id();
  await cds.db.run(INSERT.into("futebol.Events").entries({ ID, eventType_ID: match, title: "Jogo", eventDate: date, startTime: "00:00:00", status: "COMPLETED", votingClosedAt: new Date().toISOString(), ...over }));
  const att = {};
  for (const [n, p] of Object.entries(people)) {
    att[n] = id();
    await cds.db.run(INSERT.into("futebol.Attendances").entries({ ID: att[n], event_ID: ID, player_ID: ids[n], status: p.status ?? "CONFIRMED", present: p.present ?? null }));
  }
  const goals = [];
  for (const [n, p] of Object.entries(people)) {
    for (const g of p.goals ?? []) goals.push({ event_ID: ID, scorer_ID: att[n], assistant_ID: g.by ? att[g.by] : null, status: g.status ?? "VALID", ownGoal: !!g.own });
    for (let i = 0; i < (p.mvp ?? 0); i++) await cds.db.run(INSERT.into("futebol.Votes").entries({ event_ID: ID, ratedPlayer_ID: ids[n], rating: 5, mvp: true }));
  }
  if (goals.length) await cds.db.run(INSERT.into("futebol.Goals").entries(goals));
  return ID;
}
const read = async (filter = "", who = "ana") => (await GET(`/odata/v4/player/Rankings${filter ? `?$filter=${filter}` : ""}`, S[who])).data.value;
const table = (rows) => rows.map((r) => [r.position, r.name, r.total]);

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(NAMES.map((n, i) => ({
    ID: ids[n], fullName: `${n} completo`, nickname: n, email: `${n}@rank.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE", isAdmin: n === "admin",
  })));
  for (const n of NAMES) {
    const res = await axios.post("/odata/v4/auth/login", { email: `${n}@rank.com`, password: "senha-certa-123" });
    S[n] = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  }
  match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  otherType = id();
  await cds.db.run(INSERT.into("futebol.EventTypes").entries({ ID: otherType, name: "Torneio", category: "MATCH" }));
  await setSettings({ seasonStart: day(30) });

  const G = {};
  // ana: 2 gols em 2 jogos. bia: 2 gols em 1 jogo e 1 assistência. caio: 1 gol, 2 assistências. duda: faltou.
  await game(day(5), {
    ana: { goals: [{ by: "caio" }, { ...G, status: "DISPUTED" }, { status: "REJECTED" }, { own: true }], mvp: 1 },
    bia: { goals: [{ by: "caio" }, {}], mvp: 2 },
    caio: { goals: [{ by: "bia" }] },
    duda: { present: false },
  });
  await game(day(10), { ana: { goals: [{}] }, caio: {}, duda: { status: "DECLINED" } });
  await game(day(60), { duda: { goals: [{}, {}, {}] } }); // antes da temporada
  await game(day(3), { duda: { goals: [{}] } }, { eventType_ID: otherType });
  await game(day(2), { duda: { goals: [{}], mvp: 3 } }, { status: "CANCELLED" });
  await game(day(1), { caio: { mvp: 5 } }, { votingClosedAt: null }); // votação ainda aberta
});

test("artilharia da temporada: só gol válido; no empate, menos jogos na frente", async () => {
  const rows = await read();
  expect(table(rows)).toEqual([[1, "bia", 2], [2, "ana", 2], [3, "duda", 1], [4, "caio", 1]]);
  expect(rows[0]).toMatchObject({ games: 1, mine: false, board: "GOALS", period: "SEASON", period_text: "Temporada" });
  expect(Number(rows[0].average)).toBe(2);
  expect(rows[1]).toMatchObject({ games: 2, mine: true });
});

test("assistências, G+A, craque e presença", async () => {
  expect(table(await read("board eq 'ASSISTS'"))).toEqual([[1, "caio", 2], [2, "bia", 1]]);
  expect(table(await read("board eq 'CONTRIBUTIONS'"))).toEqual([[1, "bia", 3], [2, "caio", 3], [3, "ana", 2], [4, "duda", 1]]);
  expect(table(await read("board eq 'MVP'"))).toEqual([[1, "bia", 2], [2, "ana", 1]]); // a votação aberta não vaza
  const presence = await read("board eq 'ATTENDANCE'");
  expect(table(presence)).toEqual([[1, "caio", 3], [2, "ana", 2], [3, "bia", 1], [4, "duda", 1]]);
  expect(presence[3].attendanceRate).toBe(33); // chamada para 3, foi a 1
});

test("período e tipo de evento", async () => {
  expect(table(await read("period eq 'ALL'"))[0]).toEqual([1, "duda", 4]);
  expect(table(await read(`eventType_ID eq ${otherType}`))).toEqual([[1, "duda", 1]]);
  expect(table(await read(`(board eq 'GOALS') and period eq 'SEASON' and eventType_ID eq ${match}`))).toHaveLength(3);
  expect((await GET("/odata/v4/player/Rankings?$filter=total gt 1", S.ana)).status).toBe(400);
  const paged = (await GET("/odata/v4/player/Rankings?$top=1&$skip=1&$count=true", S.ana)).data;
  expect([paged["@odata.count"], table(paged.value)]).toEqual([4, [[2, "ana", 2]]]);
});

test("OData V2 (o que a SmartTable usa)", async () => {
  const res = await GET(`/odata/v2/player/Rankings?$filter=board eq 'GOALS' and period eq 'SEASON'&$inlinecount=allpages&$orderby=position`, S.ana);
  expect(res.data.d.__count).toBe("4");
  expect(res.data.d.results[0].name).toBe("bia");
});

test("desempate conforme a configuração; empate total divide a posição", async () => {
  await setSettings({ rankingTiebreaker: "MORE_GAMES" });
  expect(table(await read())).toEqual([[1, "ana", 2], [2, "bia", 2], [3, "caio", 1], [4, "duda", 1]]);
  await setSettings({ rankingTiebreaker: "" });
  expect(table(await read())).toEqual([[1, "ana", 2], [1, "bia", 2], [3, "caio", 1], [3, "duda", 1]]);
  await setSettings({ rankingTiebreaker: "FEWER_GAMES,MORE_ASSISTS" });
  expect(rank([{ goals: 1, games: 1, assists: 0, nickname: "x" }, { goals: 1, games: 1, assists: 2, nickname: "y" }], "GOALS", "FEWER_GAMES,MORE_ASSISTS").map((r) => r.nickname)).toEqual(["y", "x"]);

  const bad = await PATCH("/odata/v4/admin/Settings(1)", { rankingTiebreaker: "SORTEIO" }, S.admin);
  expect([bad.status, bad.data.error.target]).toEqual([400, "rankingTiebreaker"]);
  expect((await PATCH("/odata/v4/admin/Settings(1)", { rankingTiebreaker: "MORE_GOALS,FEWER_GAMES" }, S.admin)).status).toBe(200);
  await setSettings({ rankingTiebreaker: "FEWER_GAMES,MORE_ASSISTS" });
});

test("estatísticas desligadas: gols somem, craque e presença continuam", async () => {
  await setSettings({ statsEnabled: false });
  expect(await read()).toEqual([]);
  expect(await read("board eq 'ATTENDANCE'")).toHaveLength(4);
  await setSettings({ statsEnabled: true });
});

test("Meus números no Início", async () => {
  const me = async (who) => (await GET("/odata/v4/player/Me", S[who])).data.value[0];
  expect(await me("bia")).toMatchObject({ seasonGoals: 2, seasonAssists: 1, seasonGames: 1, scorerPosition: 1 });
  expect(await me("admin")).toMatchObject({ seasonGoals: 0, seasonGames: 0, scorerPosition: null });
});

test("datas dos períodos", () => {
  const s = { timeZone: "America/Sao_Paulo", seasonStart: null };
  const now = new Date("2026-01-01T01:00:00Z"); // ainda 31/12/2025 em Brasília
  expect(periodRange("SEASON", s, now)).toEqual({ from: "2025-01-01", to: null });
  expect(periodRange("LAST_MONTH", s, now)).toEqual({ from: "2025-11-01", to: "2025-11-30" });
  expect(periodRange("LAST_YEAR", s, now)).toEqual({ from: "2024-01-01", to: "2024-12-31" });
  expect(periodRange("ALL", s, now)).toEqual({ from: null, to: null });
});
