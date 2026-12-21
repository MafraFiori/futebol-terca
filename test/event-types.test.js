// Tipos de evento e assistente Novo evento (issue #25; seção 7.0.1): seeds,
// cadastro de tipos, padrões do tipo, seleção manual, Duplicar, evento
// vinculado ao jogo ("Bora pro churrasco?") e capa do evento.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { addDays, localDate } from "../srv/lib/time.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, PUT, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const ids = { admin: id(), ana: id(), bia: id(), duda: id() };
const ADMIN = "/odata/v4/admin";
const EVENTS = `${ADMIN}/Events`;
const TYPES = `${ADMIN}/EventTypes`;
const MY = "/odata/v4/player/MyEvents";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50, 1)]);
const PDF = Buffer.from("%PDF-1.4 teste");

const today = localDate(new Date(), "America/Sao_Paulo");
const inDays = (n) => addDays(today, n);
const S = {};
const type = {};

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", status: "ACTIVE", isAdmin: true },
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "2", status: "ACTIVE", position: "GOALKEEPER" },
      { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "3", status: "ACTIVE", playerType: "DROP_IN" },
      { ...base, ID: ids.duda, fullName: "Duda", email: "duda@x.com", cpf: "4", status: "INACTIVE" },
    );
  for (const who of ["admin", "ana", "bia"]) S[who] = await loginAs(`${who}@x.com`);
  for (const t of await cds.db.run(SELECT.from("futebol.EventTypes"))) type[t.name] = t.ID;
});

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

const create = (data) => POST(EVENTS, data, S.admin);
const act = (eventId, action, body = {}) => POST(`${EVENTS}(${eventId})/AdminService.${action}`, body, S.admin);
const row = (eventId) => cds.db.run(SELECT.one.from("futebol.Events", eventId));
const prices = (eventId) =>
  cds.db.run(SELECT.from("futebol.EventPrices").columns("description", "amount", "forGuest").where({ event_ID: eventId }).orderBy("sortOrder"));
const attendanceOf = (eventId, playerId) =>
  cds.db.run(SELECT.one.from("futebol.Attendances").where({ event_ID: eventId, player_ID: playerId }));
const lastAudit = (action) =>
  cds.db.run(SELECT.one.from("futebol.AuditLog").where({ action }).orderBy("createdAt desc"));

test("seeds: jogo de terça, churrasco e confraternização, com faixas de preço", async () => {
  const types = await cds.db.run(SELECT.from("futebol.EventTypes").columns("name", "category", "icon", "defaultChargeMode").orderBy("name"));
  expect(types).toEqual([
    { name: "Churrasco", category: "SOCIAL", icon: "sap-icon://meal", defaultChargeMode: "PER_PERSON" },
    { name: "Confraternização de fim de ano", category: "SOCIAL", icon: "sap-icon://family-care", defaultChargeMode: "PER_PERSON" },
    { name: "Jogo de terça", category: "MATCH", icon: expect.any(String), defaultChargeMode: expect.any(String) },
  ]);
  const bbq = await cds.db.run(
    SELECT.from("futebol.EventTypePrices").columns("description", "amount").where({ eventType_ID: type.Churrasco }).orderBy("sortOrder"),
  );
  expect(bbq.map((p) => [p.description, Number(p.amount)])).toEqual([
    ["Jogador do grupo", 50],
    ["Convidado", 60],
    ["Criança até 12 anos", 25],
    ["Criança até 5 anos", 0],
  ]);
});

describe("cadastro de tipos", () => {
  test("jogador comum não vê os tipos: 403", async () => {
    expect((await GET(TYPES, S.ana)).status).toBe(403);
  });

  test("cria um tipo social com faixas e audita", async () => {
    const res = await POST(
      TYPES,
      {
        name: "  Festa junina ",
        category: "SOCIAL",
        icon: "sap-icon://lead",
        color: "#E9730C",
        defaultChargeMode: "PER_PERSON",
        defaultPrices: [
          { description: "Jogador", amount: 30, sortOrder: 1 },
          { description: "Convidado", amount: 35, forGuest: true, sortOrder: 2 },
        ],
      },
      S.admin,
    );
    expect(res.status).toBe(201);
    expect(res.data.name).toBe("Festa junina");
    type["Festa junina"] = res.data.ID;
    const read = await GET(`${TYPES}(${res.data.ID})?$expand=defaultPrices`, S.admin);
    expect(read.data.defaultPrices).toHaveLength(2);
    expect((await lastAudit("CREATE_EVENT_TYPE")).entityKey).toBe(res.data.ID);
  });

  test.each([
    [{ name: "X", category: "SOCIAL", color: "vermelho" }, "color"],
    [{ name: "X", category: "SOCIAL", icon: "meal" }, "icon"],
    [{ name: " ", category: "SOCIAL" }, "name"],
    [{ name: "X" }, "category"],
    [{ name: "X", category: "SOCIAL", limitSlots: true, defaultSlots: 0 }, "defaultSlots"],
    [{ name: "X", category: "SOCIAL", defaultPrices: [{ description: "Jogador", amount: -1 }] }, "amount"],
  ])("recusa tipo inválido (%o)", async (data, target) => {
    const res = await POST(TYPES, data, S.admin);
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.data)).toContain(target);
  });

  test("tipo usado não se apaga nem muda de categoria; sem uso, apaga", async () => {
    const ev = await create({ eventType_ID: type["Festa junina"], eventDate: inDays(30) });
    expect(ev.status).toBe(201);
    expect((await DELETE(`${TYPES}(${type["Festa junina"]})`, S.admin)).status).toBe(409);
    expect((await PATCH(`${TYPES}(${type["Festa junina"]})`, { category: "MATCH" }, S.admin)).status).toBe(400);
    // Desativar pode; depois disso, não dá para criar evento com ele.
    expect((await PATCH(`${TYPES}(${type["Festa junina"]})`, { active: false }, S.admin)).status).toBe(200);
    const blocked = await create({ eventType_ID: type["Festa junina"], eventDate: inDays(31) });
    expect([blocked.status, blocked.data.error.message]).toEqual([400, 'O tipo "Festa junina" está desativado']);

    const tmp = await POST(TYPES, { name: "Temporário", category: "SOCIAL" }, S.admin);
    expect((await DELETE(`${TYPES}(${tmp.data.ID})`, S.admin)).status).toBe(204);
    expect((await lastAudit("DELETE_EVENT_TYPE")).entityKey).toBe(tmp.data.ID);
  });

  test("o único tipo de jogo ativo não se desativa nem se apaga", async () => {
    const match = type["Jogo de terça"];
    expect((await PATCH(`${TYPES}(${match})`, { active: false }, S.admin)).status).toBe(409);
    expect((await DELETE(`${TYPES}(${match})`, S.admin)).status).toBe(409);
  });
});

describe("assistente Novo evento", () => {
  test("eventDefaults devolve os padrões do tipo na data, sem gravar", async () => {
    const before = (await cds.db.run(SELECT.from("futebol.Events"))).length;
    const res = await GET(`${ADMIN}/eventDefaults(eventTypeId=${type.Churrasco},eventDate=${inDays(20)})`, S.admin);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ category: "SOCIAL", title: "Churrasco", chargeMode: "PER_PERSON", maxGuests: 3 });
    expect((await cds.db.run(SELECT.from("futebol.Events"))).length).toBe(before);
    // Com a hora, o prazo acompanha: 72 h antes das 15:00 do dia, no fuso do grupo.
    const party = await GET(
      `${ADMIN}/eventDefaults(eventTypeId=${type["Confraternização de fim de ano"]},eventDate=${inDays(20)},startTime=15:00:00)`,
      S.admin,
    );
    expect(party.data.startTime).toBe("15:00:00");
    expect(new Date(party.data.confirmationDeadline).toISOString()).toBe(`${inDays(17)}T18:00:00.000Z`);
  });

  test("aceite: churrasco e confraternização de fim de ano em datas diferentes", async () => {
    const bbq = await create({ eventType_ID: type.Churrasco, eventDate: inDays(12), location: "Sítio do Zé" });
    const party = await create({
      eventType_ID: type["Confraternização de fim de ano"],
      eventDate: inDays(40),
      title: "Fim de ano 2026",
      chargeMode: "SPLIT",
      totalCost: 2400,
    });
    expect([bbq.status, party.status]).toEqual([201, 201]);
    expect(bbq.data).toMatchObject({ eventCategory: "SOCIAL", eventTypeIcon: "sap-icon://meal", hasCover: false, status: "DRAFT" });
    expect((await prices(bbq.data.ID)).map((p) => p.description)).toEqual(["Jogador do grupo", "Convidado", "Criança até 12 anos", "Criança até 5 anos"]);
    expect(party.data).toMatchObject({ title: "Fim de ano 2026", chargeMode: "SPLIT", eventDate: inDays(40) });
    expect(await prices(party.data.ID)).toEqual([]); // rateio: sem faixas por pessoa
    expect((await act(bbq.data.ID, "publish")).status).toBe(200);
    expect((await act(party.data.ID, "publish")).status).toBe(200);
  });

  test("gratuito não copia faixas; rateio sem custo total é recusado", async () => {
    const free = await create({ eventType_ID: type.Churrasco, eventDate: inDays(13), chargeMode: "FREE" });
    expect(free.status).toBe(201);
    expect(await prices(free.data.ID)).toEqual([]);
    const split = await create({ eventType_ID: type.Churrasco, eventDate: inDays(13), chargeMode: "SPLIT" });
    expect([split.status, split.data.error.message]).toEqual([400, "No rateio, informe o custo total"]);
  });

  test("faixas informadas pelo admin prevalecem sobre as do tipo", async () => {
    const res = await create({
      eventType_ID: type.Churrasco,
      eventDate: inDays(14),
      prices: [{ description: "Único", amount: 45, sortOrder: 1 }],
    });
    expect(res.status).toBe(201);
    expect((await prices(res.data.ID)).map((p) => [p.description, Number(p.amount)])).toEqual([["Único", 45]]);
  });

  test("seleção manual pelo V2 (como o app): só os escolhidos são chamados", async () => {
    const res = await POST(
      "/odata/v2/admin/Events",
      {
        eventType_ID: type.Churrasco,
        eventDate: inDays(15),
        audience: "SELECTED",
        prices: [{ description: "Jogador", amount: "50.00", sortOrder: 1 }],
        attendances: [{ player_ID: ids.ana }],
      },
      S.admin,
    );
    expect(res.status).toBe(201);
    const eventId = res.data.d.ID;
    const ana = await attendanceOf(eventId, ids.ana);
    expect(ana).toMatchObject({ status: "PENDING", position: "GOALKEEPER" });
    const published = await act(eventId, "publish");
    expect([published.status, published.data.value]).toEqual([200, 1]);
    expect(await attendanceOf(eventId, ids.bia)).toBeUndefined();
    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ link: { like: `%${eventId}%` } }));
    expect(notes.map((n) => n.player_ID)).toEqual([ids.ana]);
  });

  test("seleção recusa inativo, repetido ou público errado; sem ninguém não publica", async () => {
    const base = { eventType_ID: type.Churrasco, eventDate: inDays(16), audience: "SELECTED" };
    expect((await create({ ...base, attendances: [{ player_ID: ids.duda }] })).status).toBe(400);
    expect((await create({ ...base, attendances: [{ player_ID: ids.ana }, { player_ID: ids.ana }] })).status).toBe(400);
    expect((await create({ ...base, audience: "ALL", attendances: [{ player_ID: ids.ana }] })).status).toBe(400);
    const empty = await create(base);
    expect(empty.status).toBe(201);
    const res = await act(empty.data.ID, "publish");
    expect([res.status, res.data.error.message]).toEqual([400, "Escolha quem será chamado para este evento antes de publicar"]);
    // A lista não muda pelo PATCH.
    expect((await PATCH(`${EVENTS}(${empty.data.ID})`, { attendances: [{ player_ID: ids.ana }] }, S.admin)).status).toBe(400);
  });

  test("vínculo na criação só com um jogo", async () => {
    const social = await create({ eventType_ID: type.Churrasco, eventDate: inDays(17) });
    const res = await create({ eventType_ID: type.Churrasco, eventDate: inDays(17), linkedGame_ID: social.data.ID });
    expect([res.status, res.data.error.message]).toEqual([400, "O vínculo precisa ser com um jogo"]);
  });
});

describe("Duplicar", () => {
  test("copia como rascunho na data nova, com faixas e prazos deslocados", async () => {
    const orig = await create({ eventType_ID: type.Churrasco, eventDate: inDays(18), location: "Sítio", description: "Traga a cadeira" });
    const res = await act(orig.data.ID, "duplicate", { eventDate: inDays(25) });
    expect(res.status).toBe(200);
    const copy = await row(res.data.value);
    const src = await row(orig.data.ID);
    expect(copy).toMatchObject({ status: "DRAFT", eventDate: inDays(25), location: "Sítio", description: "Traga a cadeira", title: src.title });
    expect(Date.parse(copy.confirmationDeadline) - Date.parse(src.confirmationDeadline)).toBe(7 * 86400_000);
    expect(copy.paymentDeadline).toBe(addDays(src.paymentDeadline, 7));
    expect(await prices(copy.ID)).toEqual(await prices(src.ID));
    expect((await lastAudit("DUPLICATE_EVENT")).entityKey).toBe(copy.ID);
  });

  test("data passada ou vazia é recusada", async () => {
    const orig = await create({ eventType_ID: type.Churrasco, eventDate: inDays(18) });
    expect((await act(orig.data.ID, "duplicate", { eventDate: inDays(-3) })).status).toBe(400);
    expect((await act(orig.data.ID, "duplicate", {})).status).toBe(400);
  });
});

describe("evento vinculado e 'Bora pro churrasco?'", () => {
  let gameId;
  let bbqId;

  test("cria o churrasco do jogo: mesmo dia e local, começando no fim do jogo", async () => {
    const game = await create({ eventDate: inDays(8), location: "Arena", startTime: "20:00:00", endTime: "21:30:00" });
    gameId = game.data.ID;
    const res = await act(gameId, "createLinkedEvent", { eventTypeId: type.Churrasco });
    expect(res.status).toBe(200);
    bbqId = res.data.value;
    expect(await row(bbqId)).toMatchObject({
      linkedGame_ID: gameId,
      eventDate: inDays(8),
      location: "Arena",
      startTime: "21:30:00",
      endTime: "23:59:59", // +3 h passaria da meia-noite
      status: "DRAFT",
    });
    expect((await GET(`${EVENTS}(${bbqId})`, S.admin)).data.linkedGameTitle).toBe("Jogo de terça");
    expect((await prices(bbqId)).length).toBe(4);
  });

  test("só tipo social, e só a partir de um jogo", async () => {
    expect((await act(gameId, "createLinkedEvent", { eventTypeId: type["Jogo de terça"] })).status).toBe(400);
    expect((await act(bbqId, "createLinkedEvent", { eventTypeId: type.Churrasco })).status).toBe(400);
  });

  test("confirmar o jogo oferece o churrasco com valor e confirmados; depois de responder, não oferece mais", async () => {
    await act(gameId, "publish");
    await act(bbqId, "publish");
    const game = await attendanceOf(gameId, ids.ana);
    const bbq = await attendanceOf(bbqId, ids.ana);
    const res = await POST(`${MY}(${game.ID})/PlayerService.confirm`, {}, S.ana);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: "CONFIRMED", linkedAttendanceId: bbq.ID, linkedTitle: "Churrasco", linkedConfirmed: 0 });
    expect(Number(res.data.linkedAmount)).toBe(50);

    // Sim no diálogo: confirma o churrasco.
    expect((await POST(`${MY}(${bbq.ID})/PlayerService.confirm`, {}, S.ana)).data.status).toBe("CONFIRMED");
    await POST(`${MY}(${game.ID})/PlayerService.decline`, {}, S.ana);
    const again = await POST(`${MY}(${game.ID})/PlayerService.confirm`, {}, S.ana);
    expect(again.data.linkedAttendanceId).toBeNull();

    // A agenda traz ícone, cor e o vínculo.
    const mine = await GET(`${MY}(${bbq.ID})`, S.ana);
    expect(mine.data).toMatchObject({ eventTypeIcon: "sap-icon://meal", eventTypeColor: expect.stringMatching(/^#/), linkedGameId: gameId, hasCover: false });
  });

  test("com 'Sugerir churrasco' desligado, não oferece", async () => {
    await PATCH(`${ADMIN}/Settings(1)`, { suggestBarbecue: false }, S.admin);
    try {
      const game = await attendanceOf(gameId, ids.bia);
      const res = await POST(`${MY}(${game.ID})/PlayerService.confirm`, {}, S.bia);
      expect(res.status).toBe(200);
      expect(res.data.linkedAttendanceId).toBeNull();
    } finally {
      await PATCH(`${ADMIN}/Settings(1)`, { suggestBarbecue: true }, S.admin);
    }
  });
});

describe("capa do evento", () => {
  let eventId;
  const put = (body, type, who = "admin") => PUT(`/events/${eventId}/cover`, body, { headers: { ...S[who].headers, "content-type": type } });

  beforeAll(async () => {
    eventId = (await create({ eventType_ID: type.Churrasco, eventDate: inDays(9) })).data.ID;
  });

  test("admin envia imagem; rascunho só o admin vê; publicado, o jogador vê", async () => {
    expect((await put(PNG, "image/png")).status).toBe(204);
    expect((await GET(`${EVENTS}(${eventId})`, S.admin)).data.hasCover).toBe(true);
    expect((await lastAudit("SET_EVENT_COVER")).entityKey).toBe(eventId);
    const own = await GET(`/events/${eventId}/cover`, { ...S.admin, responseType: "arraybuffer" });
    expect([own.status, own.headers["content-type"]]).toEqual([200, "image/png"]);
    expect((await GET(`/events/${eventId}/cover`, S.ana)).status).toBe(404);
    await act(eventId, "publish");
    expect((await GET(`/events/${eventId}/cover`, S.ana)).status).toBe(200);
  });

  test("jogador não envia; PDF e arquivo falso são recusados; sem login, 401", async () => {
    expect((await put(PNG, "image/png", "ana")).status).toBe(404);
    expect((await put(PDF, "application/pdf")).status).toBe(415);
    expect((await put(Buffer.from("nada"), "image/jpeg")).status).toBe(415);
    expect((await GET(`/events/${eventId}/cover`)).status).toBe(401);
  });

  test("admin tira a capa", async () => {
    expect((await DELETE(`/events/${eventId}/cover`, S.admin)).status).toBe(204);
    expect((await GET(`/events/${eventId}/cover`, S.admin)).status).toBe(404);
  });
});
