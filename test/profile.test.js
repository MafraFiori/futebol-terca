// Meu perfil (issue #45): campos que o jogador muda, posição até 2 h antes do
// jogo (vagas e fila por posição) e foto.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { positionFrozen } from "../srv/lib/profile.js";
import { localDate } from "../srv/lib/time.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE, DELETE } = cds.ql;
const TZ = "America/Sao_Paulo";
const P = "/odata/v4/player";
const names = ["admin", "ana", "bia", "caio", "duda"];
const ids = Object.fromEntries(names.map((n) => [n, cds.utils.uuid()]));
const type = cds.utils.uuid();
const S = {};

beforeAll(async () => {
  const passwordHash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(names.map((n, i) => ({
    ID: ids[n], fullName: `${n} completo`, email: `${n}@perfil.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash, status: "ACTIVE", isAdmin: n === "admin", position: "OUTFIELD", playerType: "MONTHLY",
  })));
  await cds.db.run(INSERT.into("futebol.EventTypes").entries({ ID: type, name: "Futebol", category: "MATCH" }));
  for (const n of ["admin", "ana", "bia"]) {
    const res = await axios.post("/odata/v4/auth/login", { email: `${n}@perfil.com`, password: "senha-certa-123" });
    S[n] = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  }
});

beforeEach(async () => {
  await cds.db.run(DELETE.from("futebol.Attendances"));
  await cds.db.run(DELETE.from("futebol.Events"));
  await cds.db.run(UPDATE("futebol.Players").set({ position: "OUTFIELD" }).where({ ID: { in: Object.values(ids) } }));
});

/** Jogo que começa daqui a `minutes`, com as presenças { quem: [status, posição, fila] }. */
async function game(minutes, people, data = {}) {
  const start = new Date(Date.now() + minutes * 60_000);
  const ID = cds.utils.uuid();
  await cds.db.run(INSERT.into("futebol.Events").entries({
    ID, title: "Terça", eventType_ID: type, status: "OPEN", outfieldSlots: 2, goalkeeperSlots: 1, eventDate: localDate(start, TZ),
    startTime: start.toLocaleTimeString("pt-BR", { timeZone: TZ, hour12: false }), ...data,
  }));
  await cds.db.run(INSERT.into("futebol.Attendances").entries(Object.entries(people).map(([n, [status, position, waitlistPosition = null]]) => ({
    event_ID: ID, player_ID: ids[n], status, position, waitlistPosition,
  }))));
  return ID;
}
const state = async (event_ID) => {
  const rows = await SELECT.from("futebol.Attendances").where({ event_ID });
  return Object.fromEntries(rows.map((r) => [names.find((n) => ids[n] === r.player_ID), [r.status, r.position, r.waitlistPosition]]));
};
const save = (data, who = "ana", id = ids[who]) => axios.patch(`${P}/Me(${id})`, data, S[who]);
const me = async (who = "ana") => (await axios.get(`${P}/Me(${ids[who]})`, S[who])).data;
const FUTURE = 3 * 24 * 60;

describe("dados", () => {
  test("muda apelido e telefone; nome, e-mail, rating e admin são ignorados", async () => {
    const res = await save({ nickname: "  Aninha ", phone: "(11) 91234-5678", fullName: "Outra", email: "x@x.com", rating: 5, isAdmin: true, photoUrl: "https://fora.com/x.png" });
    expect(res.status).toBe(200);
    expect(await SELECT.one.from("futebol.Players", ids.ana)).toMatchObject({ nickname: "Aninha", phone: "(11) 91234-5678", fullName: "ana completo", email: "ana@perfil.com", rating: null, isAdmin: false, photoUrl: null });
  });

  test("recusa telefone estranho e posição vazia ou desconhecida", async () => {
    expect((await save({ phone: "123" })).status).toBe(400);
    expect((await save({ phone: "11 9123a-5678" })).status).toBe(400);
    expect((await save({ position: null })).status).toBe(400);
    expect((await save({ position: "TECNICO" })).status).toBe(400);
  });

  test("não muda o perfil de outra pessoa, nem apaga o próprio", async () => {
    expect([403, 404]).toContain((await save({ nickname: "Invasor" }, "ana", ids.bia)).status);
    expect((await SELECT.one.from("futebol.Players", ids.bia)).nickname).toBeNull();
    expect((await axios.delete(`${P}/Me(${ids.ana})`, S.ana)).status).toBeGreaterThanOrEqual(403);
  });
});

describe("posição", () => {
  test("o limite é 2 horas antes do começo", () => {
    const event = { eventDate: "2026-12-15", startTime: "20:00:00" };
    const at = (time) => Date.parse(`2026-12-15T${time}-03:00`);
    expect(positionFrozen(event, {}, { timeZone: TZ }, at("18:00:00"))).toBeNull();
    expect(positionFrozen(event, {}, { timeZone: TZ }, at("18:00:01"))).toMatch(/menos de 2 horas/);
  });

  test("sem resposta: só troca a posição, no jogo futuro e não no que começa em 1 hora", async () => {
    const later = await game(FUTURE, { ana: ["PENDING", "OUTFIELD"] });
    const soon = await game(60, { ana: ["CONFIRMED", "OUTFIELD"] });
    expect((await save({ position: "GOALKEEPER" })).status).toBe(200);
    expect((await state(later)).ana).toEqual(["PENDING", "GOALKEEPER", null]);
    expect((await state(soon)).ana).toEqual(["CONFIRMED", "OUTFIELD", null]);
    expect((await me()).positionNote).toMatch(/você continua como linha, porque faltam menos de 2 horas/);
  });

  test("confirmado com vaga na nova posição: muda, e a vaga antiga vai para a fila", async () => {
    const g = await game(FUTURE, { ana: ["CONFIRMED", "OUTFIELD"], bia: ["CONFIRMED", "OUTFIELD"], caio: ["WAITLIST", "OUTFIELD", 1], duda: ["WAITLIST", "OUTFIELD", 2] });
    await save({ position: "GOALKEEPER" });
    expect(await state(g)).toEqual({ ana: ["CONFIRMED", "GOALKEEPER", null], bia: ["CONFIRMED", "OUTFIELD", null], caio: ["CONFIRMED", "OUTFIELD", null], duda: ["WAITLIST", "OUTFIELD", 1] });
    expect((await me()).positionNote).toBeNull();
  });

  test("confirmado sem vaga na nova posição: não perde a vaga, e o perfil explica", async () => {
    const g = await game(FUTURE, { ana: ["CONFIRMED", "OUTFIELD"], bia: ["CONFIRMED", "GOALKEEPER"] });
    await save({ position: "GOALKEEPER" });
    expect((await state(g)).ana).toEqual(["CONFIRMED", "OUTFIELD", null]);
    const profile = await me();
    expect(profile.position).toBe("GOALKEEPER");
    expect(profile.positionNote).toMatch(/^Terça \(\d\d\/\d\d\): você continua como linha, porque não há vaga de goleiro\.$/);
  });

  test("na fila: sai da antiga, entra no fim da nova; com vaga, já confirma", async () => {
    const full = await game(FUTURE, { ana: ["WAITLIST", "OUTFIELD", 1], bia: ["WAITLIST", "OUTFIELD", 2], caio: ["CONFIRMED", "GOALKEEPER"], duda: ["WAITLIST", "GOALKEEPER", 1] }, { outfieldSlots: 0 });
    const free = await game(FUTURE, { ana: ["WAITLIST", "OUTFIELD", 1] }, { outfieldSlots: 0 });
    await save({ position: "GOALKEEPER" });
    expect(await state(full)).toEqual({ ana: ["WAITLIST", "GOALKEEPER", 2], bia: ["WAITLIST", "OUTFIELD", 1], caio: ["CONFIRMED", "GOALKEEPER", null], duda: ["WAITLIST", "GOALKEEPER", 1] });
    expect((await state(free)).ana).toEqual(["CONFIRMED", "GOALKEEPER", null]);
  });

  test("times já sorteados: continua como estava; a troca vai para a auditoria", async () => {
    const g = await game(FUTURE, { ana: ["CONFIRMED", "OUTFIELD"] }, { teamsPublished: true });
    await save({ position: "GOALKEEPER" });
    expect((await state(g)).ana[1]).toBe("OUTFIELD");
    expect((await me()).positionNote).toMatch(/os times já foram sorteados/);
    const [log] = (await axios.get("/odata/v4/admin/AuditEntries?$filter=action eq 'CHANGE_POSITION'&$orderby=createdAt desc&$top=1", S.admin)).data.value;
    expect(log).toMatchObject({ action_text: "Mudou a própria posição", authorName: "ana completo", detailsText: "Posição: Linha → Goleiro" });
  });
});

describe("foto", () => {
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(20)]);
  const put = (body, type = "image/png", who = "ana") => axios.put("/me/photo", body, { headers: { ...S[who]?.headers, "content-type": type } });

  test("envia, aparece para os outros, troca de endereço e sai", async () => {
    const first = await put(png);
    expect(first.status).toBe(200);
    expect(first.data.photoUrl).toMatch(new RegExp(`^/players/${ids.ana}/photo\\?v=`));
    expect((await axios.get("/auth/me", S.ana)).data.photoUrl).toBe(first.data.photoUrl);
    const image = await axios.get(first.data.photoUrl, S.bia);
    expect(image.status).toBe(200);
    expect(image.headers["content-type"]).toBe("image/png");
    expect((await put(png)).data.photoUrl).not.toBe(first.data.photoUrl);
    await game(FUTURE, { ana: ["CONFIRMED", "OUTFIELD"], bia: ["CONFIRMED", "OUTFIELD"] });
    const people = (await axios.get(`${P}/EventAttendees?$select=playerName,photoUrl&$orderby=playerName`, S.bia)).data.value;
    expect(people.map((p) => !!p.photoUrl)).toEqual([true, false]);
    expect((await axios.delete("/me/photo", S.ana)).status).toBe(204);
    expect((await axios.get(first.data.photoUrl, S.bia)).status).toBe(404);
  });

  test("só imagem, até 1 MB, e só logado", async () => {
    expect((await put(Buffer.from("%PDF-1.4"), "application/pdf")).status).toBe(415);
    expect((await put(Buffer.from("isto não é png"))).status).toBe(415);
    expect((await put(Buffer.concat([png, Buffer.alloc(1024 * 1024)]))).status).toBe(413);
    expect((await put(png, "image/png", "ninguem")).status).toBe(401);
    expect((await axios.get(`/players/${ids.ana}/photo`)).status).toBe(401);
    expect((await axios.get("/players/x/photo", S.ana)).status).toBe(404);
  });
});
