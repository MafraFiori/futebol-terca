// Votação pós-jogo (issue #22): abrir, cédula (só confirmados, sem autovoto),
// craque único, enviar (anônimo), encerrar e rating (média das médias, mínimo
// de jogos).
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { computeRatings } from "../srv/lib/voting.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const P = { ana: id(), bia: id(), caio: id(), duda: id(), adm: id() };
const S = {};
const PLAYER = "/odata/v4/player";
const ADMIN = "/odata/v4/admin";
let MATCH_TYPE;
let SOCIAL_TYPE;

const day = (offset) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);
const setSettings = (data) => cds.db.run(UPDATE("futebol.Settings", 1).set(data)).then(() => import("../srv/lib/settings.js").then((m) => m.invalidate()));

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  const cpfs = ["52998224725", "39053344705", "11144477735", "12345678909", "98765432100"];
  const names = { ana: "Ana Souza", bia: "Bia Lima", caio: "Caio Reis", duda: "Duda Melo", adm: "Tesoureiro" };
  await insertPlayers(
      Object.keys(P).map((k, i) => ({ ...base, ID: P[k], fullName: names[k], nickname: names[k].split(" ")[0], email: `${k}@vt.com`, cpf: cpfs[i], isAdmin: k === "adm" })),
    );
  for (const k of Object.keys(P)) {
    const res = await POST("/odata/v4/auth/login", { email: `${k}@vt.com`, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[k] = { headers: { cookie: cookie.split(";")[0] } };
  }
  MATCH_TYPE = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  SOCIAL_TYPE = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: { "!=": "MATCH" } })))?.ID;
});

/** Jogo com ana, bia e caio confirmados, duda recusou e um convidado confirmado. */
async function game({ date = day(-1), type = MATCH_TYPE, confirmed = ["ana", "bia", "caio"] } = {}) {
  const ID = id();
  await cds.db.run(INSERT.into("futebol.Events").entries({ ID, eventType_ID: type, title: `Jogo ${date}`, eventDate: date, startTime: "20:00:00", status: "OPEN" }));
  const guest = id();
  await cds.db.run(INSERT.into("futebol.Guests").entries({ ID: guest, name: "Convidado", invitedBy_ID: P.ana }));
  await cds.db.run(
    INSERT.into("futebol.Attendances").entries([
      ...confirmed.map((k) => ({ event_ID: ID, player_ID: P[k], status: "CONFIRMED" })),
      { event_ID: ID, player_ID: P.duda, status: "DECLINED" },
      { event_ID: ID, guest_ID: guest, status: "CONFIRMED" },
    ]),
  );
  return ID;
}
const open = (ID) => POST(`${ADMIN}/Events(${ID})/AdminService.openVoting`, {}, S.adm);
const close = (ID) => POST(`${ADMIN}/Events(${ID})/AdminService.closeVoting`, {}, S.adm);
const ballotOf = (who, eventId) => GET(`${PLAYER}/MyBallots?$filter=eventId eq ${eventId}`, S[who]).then((r) => r.data.value[0]);
const itemsOf = (who, ballotId) => GET(`${PLAYER}/BallotItems?$filter=ballot_ID eq ${ballotId}&$orderby=playerName`, S[who]).then((r) => r.data.value);
const rate = (who, itemId, data) => PATCH(`${PLAYER}/BallotItems(${itemId})`, data, S[who]);
const submit = (who, ballotId) => POST(`${PLAYER}/submitVotes`, { ballotId }, S[who]);
const msg = (res) => res.data?.error?.message ?? "";

/** Abre e devolve { ballot, items } de cada eleitor. */
async function openGame(opts) {
  const ID = await game(opts);
  expect((await open(ID)).status).toBe(200);
  const out = { ID };
  for (const k of opts?.confirmed ?? ["ana", "bia", "caio"]) {
    const ballot = await ballotOf(k, ID);
    out[k] = { ballot, items: await itemsOf(k, ballot.ID) };
  }
  return out;
}
async function voteAll(g, who, ratings, mvpIndex = -1) {
  for (const [i, item] of g[who].items.entries()) {
    const res = await rate(who, item.ID, { rating: ratings[i], ...(i === mvpIndex ? { mvp: true } : {}) });
    expect(res.status).toBe(200);
  }
  const res = await submit(who, g[who].ballot.ID);
  expect(res.status).toBe(200);
  return res;
}

describe("abrir a votação (admin)", () => {
  test("só confirmados cadastrados votam e são votados; sem autovoto; avisa cada um", async () => {
    const ID = await game();
    const res = await open(ID);
    expect(res.status).toBe(200);
    expect(res.data.voters).toBe(3);
    const event = await cds.db.run(SELECT.one.from("futebol.Events", ID));
    expect(event.status).toBe("COMPLETED");
    const hours = (new Date(event.votingOpenUntil) - Date.now()) / 3600_000;
    expect(hours).toBeGreaterThan(47.9);
    expect(hours).toBeLessThanOrEqual(48);

    const ballots = await cds.db.run(SELECT.from("futebol.Ballots").where({ event_ID: ID }));
    expect(ballots.map((b) => b.voter_ID).sort()).toEqual([P.ana, P.bia, P.caio].sort());
    for (const b of ballots) {
      const items = await cds.db.run(SELECT.from("futebol.BallotItems").where({ ballot_ID: b.ID }));
      const rated = items.map((i) => i.ratedPlayer_ID);
      expect(rated).toHaveLength(2);
      expect(rated).not.toContain(b.voter_ID); // sem autovoto
      expect(rated).not.toContain(P.duda); // recusou
    }
    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ link: "#/votacao", title: { like: `%${event.title}%` } }));
    expect(notes).toHaveLength(3);
    expect((await cds.db.run(SELECT.from("futebol.AuditLog").where({ entityKey: ID, action: "OPEN_VOTING" })))).toHaveLength(1);

    expect(msg(await open(ID))).toMatch(/já foi aberta/);
  });

  test("recusa: jogo futuro, menos de 2 confirmados, evento social, votação desligada", async () => {
    expect(msg(await open(await game({ date: day(2) })))).toMatch(/ainda não começou/);
    expect(msg(await open(await game({ confirmed: ["ana"] })))).toMatch(/pelo menos 2/);
    if (SOCIAL_TYPE) expect(msg(await open(await game({ type: SOCIAL_TYPE })))).toMatch(/Só jogo tem votação/);
    await setSettings({ votingEnabled: false });
    expect(msg(await open(await game()))).toMatch(/desligada/);
    await setSettings({ votingEnabled: true });
    expect((await POST(`${ADMIN}/Events(${await game()})/AdminService.openVoting`, {}, S.ana)).status).toBe(403);
  });
});

describe("cédula do jogador", () => {
  test("cada um vê só a própria; nota de 1 a 5; um craque por vez", async () => {
    const g = await openGame();
    expect(g.ana.ballot).toMatchObject({ isOpen: true, submittedAt: null });
    expect(g.ana.items.map((i) => i.playerName)).toEqual(["Bia Lima", "Caio Reis"]);
    expect(await itemsOf("ana", g.bia.ballot.ID)).toEqual([]); // cédula da Bia: nada para a Ana

    const [bia, caio] = g.ana.items;
    expect((await rate("ana", bia.ID, { rating: 6 })).status).toBe(400);
    expect((await rate("ana", bia.ID, { rating: 0 })).status).toBe(400);
    expect((await rate("bia", bia.ID, { rating: 3 })).status).toBe(404); // linha da cédula da Ana
    expect((await rate("ana", bia.ID, { rating: 4, mvp: true })).status).toBe(200);
    expect((await rate("ana", caio.ID, { mvp: true })).status).toBe(200);
    const after = await itemsOf("ana", g.ana.ballot.ID);
    expect(after.map((i) => [i.playerName, i.rating, i.mvp])).toEqual([
      ["Bia Lima", 4, false],
      ["Caio Reis", null, true],
    ]);
  });

  test("enviar: exige todos avaliados; grava anônimo; depois, nada muda", async () => {
    const g = await openGame();
    const [bia, caio] = g.ana.items;
    await rate("ana", bia.ID, { rating: 5 });
    const missing = await submit("ana", g.ana.ballot.ID);
    expect(missing.status).toBe(400);
    expect(msg(missing)).toMatch(/Falta dar nota para: Caio/);

    await rate("ana", caio.ID, { rating: 3, mvp: true });
    const res = await submit("ana", g.ana.ballot.ID);
    expect(res.status).toBe(200);
    expect(res.data.votes).toBe(2);

    const votes = await cds.db.run(SELECT.from("futebol.Votes").where({ event_ID: g.ID }));
    expect(votes.map((v) => [v.ratedPlayer_ID, v.rating, !!v.mvp]).sort()).toEqual(
      [[P.bia, 5, false], [P.caio, 3, true]].sort(),
    );
    expect(votes.every((v) => v.voter_ID == null)).toBe(true); // anônimo
    expect(Object.keys(votes[0])).not.toContain("createdBy");
    expect(await cds.db.run(SELECT.from("futebol.BallotItems").where({ ballot_ID: g.ana.ballot.ID }))).toEqual([]);

    expect(msg(await submit("ana", g.ana.ballot.ID))).toMatch(/já enviou/);
    expect((await rate("ana", bia.ID, { rating: 1 })).status).toBe(404);
    expect((await ballotOf("ana", g.ID)).submittedAt).toBeTruthy();
    expect((await submit("bia", g.ana.ballot.ID)).status).toBe(404); // cédula de outro
  });

  test("Início: 'vote agora' até enviar", async () => {
    // Fecha as votações dos testes anteriores: só esta fica esperando o Caio.
    await cds.db.run(UPDATE("futebol.Events").set({ votingClosedAt: new Date().toISOString() }).where({ votingClosedAt: null, votingOpenUntil: { "!=": null } }));
    const g = await openGame();
    const me = (who) => GET(`${PLAYER}/Me`, S[who]).then((r) => r.data.value[0]);
    expect((await me("caio")).votingOpen).toBe(true);
    await voteAll(g, "caio", [4, 4]);
    expect((await me("caio")).votingOpen).toBe(false);
  });

  test("fora da janela: não muda nem envia", async () => {
    const g = await openGame();
    await cds.db.run(UPDATE("futebol.Events", g.ID).set({ votingOpenUntil: new Date(Date.now() - 1000).toISOString() }));
    expect((await ballotOf("ana", g.ID)).isOpen).toBe(false);
    expect(msg(await rate("ana", g.ana.items[0].ID, { rating: 3 }))).toMatch(/encerrou/);
    expect(msg(await submit("ana", g.ana.ballot.ID))).toMatch(/encerrou/);
  });

  test("como o app: MERGE no V2 e a function import submitVotes", async () => {
    const g = await openGame();
    for (const item of g.bia.items) {
      const res = await axios.request({
        method: "MERGE",
        url: `/odata/v2/player/BallotItems(guid'${item.ID}')`,
        data: { rating: 4 },
        headers: { ...S.bia.headers, "content-type": "application/json" },
      });
      expect([200, 204]).toContain(res.status);
    }
    const res = await POST(`/odata/v2/player/submitVotes?ballotId=guid'${g.bia.ballot.ID}'`, {}, { headers: { ...S.bia.headers, "content-type": "application/json" } });
    expect(res.status).toBe(200);
    expect((await ballotOf("bia", g.ID)).submittedAt).toBeTruthy();
  });

  test("votos não anônimos guardam o eleitor (configuração)", async () => {
    await setSettings({ anonymousVotes: false });
    const g = await openGame();
    await voteAll(g, "bia", [2, 3]);
    const votes = await cds.db.run(SELECT.from("futebol.Votes").where({ event_ID: g.ID }));
    expect(votes.every((v) => v.voter_ID === P.bia)).toBe(true);
    await setSettings({ anonymousVotes: true });
  });
});

describe("encerrar e rating", () => {
  test("cálculo: média das médias, média simples e últimos N", () => {
    const votes = [
      ...[5, 5, 5, 5].map((rating) => ({ player: "x", event: "g1", date: "2026-01-01", rating })),
      { player: "x", event: "g2", date: "2026-02-01", rating: 1 },
    ];
    expect(computeRatings(votes, "GAME_AVG").get("x")).toEqual({ rating: 3, totalGames: 2 }); // cada jogo pesa igual
    expect(computeRatings(votes, "SIMPLE").get("x")).toEqual({ rating: 4.2, totalGames: 2 });
    expect(computeRatings(votes, "LAST_N", 1).get("x")).toEqual({ rating: 1, totalGames: 2 });
  });

  test("encerrar: descarta rascunhos, recalcula; admin vê só agregados; rating só após o mínimo", async () => {
    // Zera votos de outros testes: o rating olha todos os jogos encerrados.
    await cds.db.run(cds.ql.DELETE.from("futebol.Votes"));
    await cds.db.run(UPDATE("futebol.Events").set({ votingClosedAt: null }).where({ votingClosedAt: { "!=": null } }));

    const g = await openGame();
    await voteAll(g, "ana", [5, 3], 0); // bia 5 (craque), caio 3
    await voteAll(g, "bia", [4, 2]); // ana 4, caio 2
    await rate("caio", g.caio.items[0].ID, { rating: 1 }); // rascunho que não foi enviado
    const res = await close(g.ID);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ voters: 3, submitted: 2 });
    expect(await cds.db.run(SELECT.from("futebol.BallotItems").where({ ballot_ID: g.caio.ballot.ID }))).toEqual([]);
    expect(msg(await close(g.ID))).toMatch(/já foi encerrada/);
    expect(msg(await submit("caio", g.caio.ballot.ID))).toMatch(/encerrou/);

    const ratings = await GET(`${ADMIN}/EventRatings?$filter=event_ID eq ${g.ID}&$orderby=playerName`, S.adm);
    expect(ratings.status).toBe(200);
    expect(ratings.data.value.map((r) => [r.playerName, Number(r.average), r.votes, r.mvpVotes])).toEqual([
      ["Ana Souza", 4, 1, 0],
      ["Bia Lima", 5, 1, 1],
      ["Caio Reis", 2.5, 2, 0],
    ]);
    expect(Object.keys(ratings.data.value[0])).not.toContain("voter_ID");
    expect((await GET(`${ADMIN}/EventRatings`, S.ana)).status).toBe(403);

    const players = await cds.db.run(SELECT.from("futebol.Players").columns("ID", "rating", "totalGames").where({ ID: { in: [P.ana, P.caio, P.duda] } }));
    const by = Object.fromEntries(players.map((p) => [p.ID, [p.rating == null ? null : Number(p.rating), p.totalGames ?? 0]]));
    expect(by[P.caio]).toEqual([2.5, 1]);
    expect(by[P.ana]).toEqual([4, 1]);
    expect(by[P.duda]).toEqual([null, 0]);

    // Mínimo de 3 jogos (padrão): o rating não sai nem pela API.
    const me = await GET(`${PLAYER}/Me`, S.caio);
    expect(me.data.value[0]).toMatchObject({ inEvaluation: true, rating: null, totalGames: 1 });
    await setSettings({ minGamesForRating: 1 });
    expect((await GET(`${PLAYER}/Me`, S.caio)).data.value[0]).toMatchObject({ inEvaluation: false, rating: "2.50" }); // Decimal vem como texto no V4
    await setSettings({ minGamesForRating: 3 });
  });

  test("média das médias em dois jogos; view PlayerRatings igual; LastMatch é o último", async () => {
    const g2 = await openGame();
    await voteAll(g2, "ana", [1, 1]); // bia 1, caio 1
    expect((await close(g2.ID)).status).toBe(200);
    const caio = await cds.db.run(SELECT.one.from("futebol.Players", P.caio).columns("rating", "totalGames"));
    // Jogo 1: média 2,5 (2 votos). Jogo 2: 1. Média das médias: 1,75.
    expect([Number(caio.rating), caio.totalGames]).toEqual([1.75, 2]);
    const view = await GET(`${ADMIN}/PlayerRatings?$filter=player_ID eq ${P.caio}`, S.adm);
    expect([Number(view.data.value[0].rating), view.data.value[0].games]).toEqual([1.75, 2]);

    const last = await GET(`${PLAYER}/LastMatch`, S.ana);
    expect(last.status).toBe(200);
    expect(last.data.value.length).toBeGreaterThan(0);
    expect(last.data.value.every((e) => e.eventDate === day(-1))).toBe(true);
  });
});
