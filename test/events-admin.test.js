// Eventos no AdminService (issue #14): valores copiados da Central de
// Configurações, regras de edição, publicar (presenças + avisos) e cancelar.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { addDays, localDate } from "../srv/lib/time.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const ids = { admin: id(), ana: id(), bia: id(), caio: id(), duda: id() };
const EVENTS = "/odata/v4/admin/Events";
const SETTINGS = "/odata/v4/admin/Settings(1)";

// Datas no futuro, no fuso do grupo.
const today = localDate(new Date(), "America/Sao_Paulo");
const inDays = (n) => addDays(today, n);

let admin;

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", status: "ACTIVE", isAdmin: true },
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "2", status: "ACTIVE", position: "GOALKEEPER" },
      { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "3", status: "ACTIVE", playerType: "DROP_IN" },
      { ...base, ID: ids.caio, fullName: "Caio", email: "caio@x.com", cpf: "4", status: "INVITED" },
      { ...base, ID: ids.duda, fullName: "Duda", email: "duda@x.com", cpf: "5", status: "INACTIVE" },
    );
  admin = await loginAs("admin@x.com");
});

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

const create = (data) => POST(EVENTS, data, admin);
const act = (eventId, action, body = {}) => POST(`${EVENTS}(${eventId})/AdminService.${action}`, body, admin);
const event = (eventId) => cds.db.run(SELECT.one.from("futebol.Events", eventId));

test("o seed cria o tipo 'Jogo de terça'", async () => {
  const types = await cds.db.run(SELECT.from("futebol.EventTypes").where({ category: "MATCH" }));
  expect(types.map((t) => t.name)).toEqual(["Jogo de terça"]);
});

test("jogador comum não acessa eventos do admin: 403", async () => {
  const ana = await loginAs("ana@x.com");
  expect((await GET(EVENTS, ana)).status).toBe(403);
});

describe("criar", () => {
  test("só com a data: copia os valores vigentes da configuração e nasce rascunho", async () => {
    const res = await create({ eventDate: inDays(10), status: "OPEN" });
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({
      title: "Jogo de terça",
      eventTypeName: "Jogo de terça",
      status: "DRAFT", // status vem só das actions
      startTime: "20:00:00",
      endTime: "21:00:00", // início + duração padrão (60 min)
      outfieldSlots: 14,
      goalkeeperSlots: 2,
      maxGuests: 2,
      chargeMode: "PER_PERSON",
      paymentDeadline: inDays(13), // + 3 dias
    });
    // 20:00 em Brasília (UTC-3) menos 4 h = 16:00 local = 19:00 UTC
    expect(new Date(res.data.confirmationDeadline).toISOString()).toBe(`${inDays(10)}T19:00:00.000Z`);
  });

  test("o que o admin informa prevalece", async () => {
    const res = await create({ eventDate: inDays(11), outfieldSlots: 10, startTime: "19:00:00", location: "Arena" });
    expect(res.data).toMatchObject({ outfieldSlots: 10, startTime: "19:00:00", endTime: "20:00:00", location: "Arena" });
  });

  test("sem efeito retroativo: mudar a configuração não mexe no evento já criado", async () => {
    const before = await create({ eventDate: inDays(12) });
    expect((await PATCH(SETTINGS, { defaultOutfieldSlots: 16, confirmationDeadlineHours: 6 }, admin)).status).toBe(200);
    const after = await create({ eventDate: inDays(12) });
    expect((await event(before.data.ID)).outfieldSlots).toBe(14);
    expect(after.data.outfieldSlots).toBe(16);
    expect(new Date(after.data.confirmationDeadline).toISOString()).toBe(`${inDays(12)}T17:00:00.000Z`);
    await PATCH(SETTINGS, { defaultOutfieldSlots: 14, confirmationDeadlineHours: 4 }, admin);
  });

  test("horários inválidos: fim antes do início, prazo depois do início", async () => {
    const end = await create({ eventDate: inDays(13), startTime: "20:00:00", endTime: "19:00:00" });
    expect(end.status).toBe(400);
    expect(end.data.error.target).toBe("endTime");

    const deadline = await create({ eventDate: inDays(13), confirmationDeadline: `${inDays(14)}T00:00:00Z` });
    expect(deadline.status).toBe(400);
    expect(deadline.data.error.target).toBe("confirmationDeadline");
  });

  test("pelo OData V2, como o app cria", async () => {
    const res = await POST("/odata/v2/admin/Events", { eventDate: `/Date(${Date.parse(inDays(14))})/` }, admin);
    expect(res.status).toBe(201);
    expect(res.data.d.outfieldSlots).toBe(14);
  });
});

describe("editar", () => {
  test("mudar a data leva o prazo junto, com a mesma antecedência", async () => {
    const { data } = await create({ eventDate: inDays(15), confirmationDeadline: `${inDays(15)}T20:00:00Z` }); // 3 h antes
    expect((await PATCH(`${EVENTS}(${data.ID})`, { eventDate: inDays(16) }, admin)).status).toBe(200);
    expect(new Date((await event(data.ID)).confirmationDeadline).toISOString()).toBe(`${inDays(16)}T20:00:00.000Z`);
  });

  test("status não muda por PATCH", async () => {
    const { data } = await create({ eventDate: inDays(15) });
    await PATCH(`${EVENTS}(${data.ID})`, { status: "OPEN" }, admin);
    expect((await event(data.ID)).status).toBe("DRAFT");
  });
});

describe("publicar", () => {
  test("cria presença PENDING para cada ativo, avisa no app e abre o evento", async () => {
    const { data } = await create({ eventDate: inDays(20) });
    const res = await act(data.ID, "publish");
    expect(res.status).toBe(200);
    expect(res.data.value).toBe(3); // admin, Ana e Bia (convidado e inativo ficam de fora)

    const attendances = await cds.db.run(
      SELECT.from("futebol.Attendances").columns("player_ID", "status", "position").where({ event_ID: data.ID }),
    );
    expect(attendances.map((a) => a.player_ID).sort()).toEqual([ids.admin, ids.ana, ids.bia].sort());
    expect(attendances.every((a) => a.status === "PENDING")).toBe(true);
    expect(attendances.find((a) => a.player_ID === ids.ana).position).toBe("GOALKEEPER");

    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: ids.ana, link: `#/agenda/${data.ID}` }));
    expect(notes).toHaveLength(1);
    expect(notes[0].title).toBe("Novo evento: Jogo de terça");
    expect(notes[0].text).toMatch(/às 20:00.*Confirme até \d{2}\/\d{2} 16:00\./);

    expect((await event(data.ID)).status).toBe("OPEN");
    const [log] = await cds.db.run(SELECT.from("futebol.AuditLog").where({ action: "PUBLISH_EVENT", entityKey: data.ID }));
    expect(JSON.parse(log.details)).toEqual({ invited: 3 });

    expect((await act(data.ID, "publish")).status).toBe(409); // já publicado
  });

  test("público só mensalistas", async () => {
    const { data } = await create({ eventDate: inDays(21), audience: "MONTHLY" });
    expect((await act(data.ID, "publish")).data.value).toBe(2); // Bia é avulsa
  });

  test("evento que já começou não é publicado", async () => {
    const { data } = await create({ eventDate: addDays(today, -1) });
    expect((await act(data.ID, "publish")).status).toBe(400);
  });

  test("lista mostra o texto do status e os confirmados", async () => {
    const { data } = await create({ eventDate: inDays(22) });
    await act(data.ID, "publish");
    await cds.db.run(
      cds.ql.UPDATE("futebol.Attendances").set({ status: "CONFIRMED" }).where({ event_ID: data.ID, player_ID: ids.ana }),
    );
    const res = await GET(`${EVENTS}(${data.ID})?$select=status,status_text,statusCriticality,confirmedCount,waitlistCount`, admin);
    expect(res.data).toMatchObject({ status_text: "Aberto", statusCriticality: 3, confirmedCount: 1, waitlistCount: 0 });

    const v2 = await GET(`/odata/v2/admin/Events(guid'${data.ID}')/attendances?$select=playerName,status_text`, admin);
    expect(v2.data.d.results.map((a) => a.status_text).sort()).toEqual(["Confirmado", "Pendente", "Pendente"]);
  });

  test("pelo OData V2 (function import)", async () => {
    const { data } = await create({ eventDate: inDays(23) });
    const res = await POST(`/odata/v2/admin/Events_publish?ID=guid'${data.ID}'`, {}, admin);
    expect(res.status).toBe(200);
  });
});

describe("cancelar e excluir", () => {
  test("cancela as cobranças em aberto e avisa quem não recusou", async () => {
    const { data } = await create({ eventDate: inDays(25) });
    await act(data.ID, "publish");
    await cds.db.run(
      cds.ql.UPDATE("futebol.Attendances").set({ status: "DECLINED" }).where({ event_ID: data.ID, player_ID: ids.bia }),
    );
    await cds.db.run(
      INSERT.into("futebol.Charges").entries(
        { player_ID: ids.ana, event_ID: data.ID, chargeType: "PER_GAME", amount: 20, status: "PENDING" },
        { player_ID: ids.admin, event_ID: data.ID, chargeType: "PER_GAME", amount: 20, status: "APPROVED" },
      ),
    );

    const res = await act(data.ID, "cancel", { reason: "Chuva forte" });
    expect(res.status).toBe(204);
    const e = await event(data.ID);
    expect(e).toMatchObject({ status: "CANCELLED", notes: "Cancelado: Chuva forte" });

    const charges = await cds.db.run(SELECT.from("futebol.Charges").columns("status", "player_ID").where({ event_ID: data.ID }));
    expect(charges.find((c) => c.player_ID === ids.ana).status).toBe("CANCELLED");
    expect(charges.find((c) => c.player_ID === ids.admin).status).toBe("APPROVED"); // pago não se mexe

    const notified = await cds.db.run(
      SELECT.from("futebol.Notifications").columns("player_ID", "text").where({ title: { like: "Cancelado:%" }, link: `#/agenda/${data.ID}` }),
    );
    expect(notified.map((n) => n.player_ID).sort()).toEqual([ids.admin, ids.ana].sort());
    expect(notified[0].text).toContain("Motivo: Chuva forte");

    expect((await PATCH(`${EVENTS}(${data.ID})`, { location: "Outro" }, admin)).status).toBe(409);
    expect((await act(data.ID, "cancel")).status).toBe(409);
  });

  test("excluir só rascunho", async () => {
    const draft = await create({ eventDate: inDays(26) });
    const open = await create({ eventDate: inDays(26) });
    await act(open.data.ID, "publish");
    expect((await DELETE(`${EVENTS}(${open.data.ID})`, admin)).status).toBe(409);
    expect((await DELETE(`${EVENTS}(${draft.data.ID})`, admin)).status).toBe(204);
  });
});

test("fuso inválido na configuração: 400", async () => {
  const res = await PATCH(SETTINGS, { timeZone: "Brasil/Terca" }, admin);
  expect(res.status).toBe(400);
  expect(res.data.error.target).toBe("timeZone");
});

test("chave PIX do evento: dropdown com as chaves cadastradas, texto pela descrição", async () => {
  const pix = id();
  await cds.db.run(INSERT.into("futebol.PixKeys").entries({ ID: pix, description: "PIX do jogo", keyType: "EMAIL", keyValue: "pix@x.com" }));
  const { data } = await create({ eventDate: inDays(27), pixKey_ID: pix });
  const res = await GET(`${EVENTS}(${data.ID})?$select=pixKey_ID,pixKeyDescription`, admin);
  expect(res.data.pixKeyDescription).toBe("PIX do jogo");
  expect((await GET("/odata/v4/admin/PixKeys", admin)).data.value).toHaveLength(1);
  // O cadastro das chaves é da #21 (test/cashflow.test.js): incompleta, é recusada.
  expect((await POST("/odata/v4/admin/PixKeys", { description: "x" }, admin)).status).toBe(400);
});
