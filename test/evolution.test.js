// Minha evolução (#46) e lista de pendências do Início (#47).
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const ids = { ana: id(), bia: id(), caio: id() };
const S = {};
const V4 = "/odata/v4/player";
const V2 = "/odata/v2/player";

/** Jogo com as notas { quem: [notas] }; closed = votação encerrada. */
async function game(title, eventDate, ratings, closed = true) {
  const ID = id();
  const type = await SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" });
  await cds.db.run(INSERT.into("futebol.Events").entries({ ID, eventType_ID: type.ID, title, eventDate, startTime: "20:00:00", status: "COMPLETED", votingClosedAt: closed ? `${eventDate}T23:59:00.000Z` : null }));
  await cds.db.run(INSERT.into("futebol.Votes").entries(Object.entries(ratings).flatMap(([n, list]) => list.map((rating) => ({ ID: id(), event_ID: ID, ratedPlayer_ID: ids[n], rating, mvp: false })))));
}

beforeAll(async () => {
  const passwordHash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(Object.keys(ids).map((n, i) => ({
    ID: ids[n], fullName: n, email: `${n}@evo.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash, status: "ACTIVE", totalGames: n === "caio" ? 1 : 3,
  })));
  for (const n of Object.keys(ids)) {
    const res = await axios.post("/odata/v4/auth/login", { email: `${n}@evo.com`, password: "senha-certa-123" });
    S[n] = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  }
  await game("Segundo", "2026-12-08", { ana: [4, 5], bia: [1, 1], caio: [3] });
  await game("Primeiro", "2026-12-01", { ana: [3, 4], bia: [2] });
  await game("Aberta", "2026-12-15", { ana: [1] }, false);
});

const list = async (who, query = "") => (await axios.get(`${V4}/MyMatchRatings?$orderby=eventDate${query}`, S[who])).data.value;

test("só as próprias notas, só de votação encerrada, sem contagem de votos", async () => {
  const rows = await list("ana");
  expect(rows.map((r) => [r.eventTitle, r.eventDate, Number(r.average)])).toEqual([["Primeiro", "2026-12-01", 3.5], ["Segundo", "2026-12-08", 4.5]]);
  expect(Object.keys(rows[0]).sort()).toEqual(["average", "eventDate", "eventTitle", "event_ID", "player_ID"]);
  expect((await list("bia")).map((r) => Number(r.average))).toEqual([2, 1]);
  expect(await list("ana", `&$filter=player_ID eq ${ids.bia}`)).toEqual([]);
});

test("como o gráfico pede (V2, agregado por data): continua só com as próprias notas", async () => {
  const { data } = await axios.get(`${V2}/MyMatchRatings?$select=eventDate,average&$orderby=eventDate&$inlinecount=allpages&$format=json`, S.ana);
  expect(data.d.results.map((r) => Number(r.average))).toEqual([3.5, 4.5]);
  const apply = await axios.get(`${V4}/MyMatchRatings?$apply=groupby((eventDate),aggregate(average with average as average))&$orderby=eventDate`, S.ana);
  expect(apply.data.value.map((r) => Number(r.average))).toEqual([3.5, 4.5]);
  expect((await axios.get(`${V2}/MyMatchRatings/$count`, S.ana)).data).toEqual(2);
});

test("em avaliação não mostra as notas, como o rating; com o mínimo atingido, mostra até um jogo só", async () => {
  expect(await list("caio")).toEqual([]);
  expect((await axios.get(`${V2}/MyMatchRatings/$count`, S.caio)).data).toEqual(0);
  const apply = await axios.get(`${V4}/MyMatchRatings?$apply=groupby((eventDate),aggregate(average with average as average))`, S.caio);
  expect(apply.data.value).toEqual([]);
  await cds.db.run(UPDATE("futebol.Players", ids.caio).set({ totalGames: 3 }));
  expect((await list("caio")).map((r) => Number(r.average))).toEqual([3]);
});

test("ninguém grava notas por aqui", async () => {
  expect((await axios.post(`${V4}/MyMatchRatings`, { average: 5 }, S.ana)).status).toBe(405);
});

test("pendências do Início: só pendente e rejeitada, por vencimento, com a vencida marcada", async () => {
  const charge = (description, status, dueDate) => ({ ID: id(), player_ID: ids.ana, chargeType: "EXTRA", description, amount: 10, status, dueDate });
  await cds.db.run(INSERT.into("futebol.Charges").entries([
    charge("futura", "PENDING", "2099-03-01"), charge("rejeitada", "REJECTED", "2099-02-01"), charge("vencida", "PENDING", "2020-01-01"), charge("depois", "PENDING", "2099-04-01"),
    charge("análise", "REPORTED", "2020-01-01"), charge("paga", "APPROVED", "2020-01-01"), charge("cancelada", "CANCELLED", "2020-01-01"),
    { ...charge("de outra pessoa", "PENDING", "2020-01-01"), player_ID: ids.bia },
  ]));
  const { data } = await axios.get(`${V2}/MyCharges?$filter=status eq 'PENDING' or status eq 'REJECTED'&$orderby=dueDate,createdAt&$top=3&$select=ID,description,overdue&$format=json`, S.ana);
  expect(data.d.results.map((c) => [c.description, c.overdue])).toEqual([["vencida", true], ["rejeitada", false], ["futura", false]]);
});
