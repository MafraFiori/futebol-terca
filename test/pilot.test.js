// Piloto (issue #38): adoção por semana e retorno dos jogadores.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { invalidate } from "../srv/lib/settings.js";
import { adoption, mondayOf } from "../srv/lib/adoption.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { axios, POST, GET, PATCH, DELETE: DEL } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT } = cds.ql;
const id = () => cds.utils.uuid();
const NAMES = ["adm", "ana", "bia"];
const ids = Object.fromEntries(NAMES.map((n) => [n, id()]));
const S = {};
const future = (days) => new Date(Date.now() + days * 86400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  invalidate();
  const passwordHash = bcrypt.hashSync("senha-piloto-1", 4);
  await insertPlayers(NAMES.map((n, i) => ({
    ID: ids[n], fullName: `${n} completo`, email: `${n}@piloto.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash, status: "ACTIVE", playerType: "MONTHLY", isAdmin: n === "adm",
  })));
  for (const n of NAMES) {
    const res = await POST("/odata/v4/auth/login", { email: `${n}@piloto.com`, password: "senha-piloto-1" });
    S[n] = { headers: { cookie: [].concat(res.headers["set-cookie"]).map((c) => c.split(";")[0]).join("; ") } };
  }
});

test("mondayOf: semana de segunda a domingo", () => {
  expect(["2026-12-14", "2026-12-17", "2026-12-20"].map(mondayOf)).toEqual(Array(3).fill("2026-12-14"));
});

test("só conta quem respondeu pelo app; votos na semana do jogo; pagamento com e sem comprovante", async () => {
  const match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  const day = future(2);
  const event = { ID: id(), eventType_ID: match, title: "Jogo", eventDate: day, startTime: "20:00:00", status: "OPEN", outfieldSlots: 10, goalkeeperSlots: 2, chargeMode: "FREE" };
  const att = Object.fromEntries(NAMES.map((n) => [n, id()]));
  // Um por vez: o filtro por grupo confere que a presença aponta para um evento que já existe.
  for (const q of [
    INSERT.into("futebol.Events").entries(event),
    INSERT.into("futebol.Attendances").entries(NAMES.map((n) => ({ ID: att[n], event_ID: event.ID, player_ID: ids[n], status: n === "adm" ? "CONFIRMED" : "PENDING" }))),
    INSERT.into("futebol.Ballots").entries([{ ID: id(), event_ID: event.ID, voter_ID: ids.ana, submittedAt: new Date().toISOString() }, { ID: id(), event_ID: event.ID, voter_ID: ids.bia }]),
    INSERT.into("futebol.Charges").entries([null, "image/png"].map((receiptMimeType) => ({ ID: id(), player_ID: ids.ana, chargeType: "OTHER", amount: 1, status: "REPORTED", receiptMimeType, reportedAt: `${day}T15:00:00.000Z` }))),
  ]) await cds.db.run(q);
  const week = async () => (await adoption(new Date(`${day}T15:00:00Z`)))[0];
  expect(await week()).toMatchObject({ weekStart: mondayOf(day), invited: 3, answered: 0, majority: false, voters: 2, votes: 1, votesRate: 50, payments: 2, receipts: 1 });
  expect((await POST(`/odata/v4/player/MyEvents(${att.ana})/PlayerService.confirm`, {}, S.ana)).status).toBe(200);
  expect((await POST(`/odata/v4/player/MyEvents(${att.bia})/PlayerService.decline`, {}, S.bia)).status).toBe(200);
  expect(await week()).toMatchObject({ answered: 2, answeredRate: 67, majority: true });

  const res = await GET("/odata/v2/admin/WeeklyAdoption?$format=json", S.adm);
  expect(res.data.d.results).toHaveLength(4);
  expect((await GET("/odata/v4/admin/WeeklyAdoption", S.ana)).status).toBe(403);
});

test("retorno: avisa os admins, aparece no painel e o admin resolve sem mudar o texto", async () => {
  const send = (text) => POST("/odata/v4/player/sendFeedback", { text, screen: "#/agenda/…" }, S.ana);
  expect((await send("   ")).status).toBe(400);
  const long = "x".repeat(400);
  expect((await send(`Botão travou ${long}`)).status).toBe(204);
  const [note] = await cds.db.run(SELECT.from("futebol.Notifications").where({ type: "FEEDBACK" }));
  expect([note.player_ID, note.text.length]).toEqual([ids.adm, 300]);

  const [row] = (await GET("/odata/v4/admin/Feedbacks", S.adm)).data.value;
  expect(row).toMatchObject({ playerName: "ana completo", screen: "#/agenda/…", resolved: false });
  const url = `/odata/v4/admin/Feedbacks(${row.ID})`;
  const changed = await PATCH(url, { resolved: true, text: "outro" }, S.adm);
  expect(changed.data).toMatchObject({ resolved: true, text: `Botão travou ${long}` });
  expect((await DEL(url, S.adm)).status).toBe(405);
  expect((await GET("/odata/v4/admin/Feedbacks", S.ana)).status).toBe(403);

  for (let i = 0; i < 9; i++) await send("mais um");
  expect((await send("demais")).status).toBe(429);
});
