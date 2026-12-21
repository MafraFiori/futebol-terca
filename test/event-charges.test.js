// Cobrança dos eventos sociais (issue #26; seção 7.0.1): por pessoa com faixas,
// rateio com arredondamento para cima, gratuito, cancelamento ao desistir e
// cobrança agrupada (jogador + convidados) ou uma por participante.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { addDays, localDate } from "../srv/lib/time.js";
import { splitShare, syncCharges } from "../srv/lib/event-charges.js";
import { loadEvent } from "../srv/lib/attendance.js";
import * as settings from "../srv/lib/settings.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const ids = { admin: id(), ana: id(), bia: id(), caio: id() };
const ADMIN = "/odata/v4/admin";
const MY = "/odata/v4/player/MyEvents";
const today = localDate(new Date(), "America/Sao_Paulo");
const inDays = (n) => addDays(today, n);
const S = {};
let bbqType;
let pixId;

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", isAdmin: true },
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "2" },
      { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "3" },
      { ...base, ID: ids.caio, fullName: "Caio", email: "caio@x.com", cpf: "4" },
    );
  pixId = id();
  await cds.db.run(
    INSERT.into("futebol.PixKeys").entries({ ID: pixId, description: "Churrasco", keyType: "EMAIL", keyValue: "churras@x.com", receiverName: "ADMIN", city: "SAO PAULO" }),
  );
  for (const who of ["admin", "ana", "bia", "caio"]) S[who] = await loginAs(`${who}@x.com`);
  bbqType = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ name: "Churrasco" }))).ID;
});

afterEach(() => PATCH(`${ADMIN}/Settings(1)`, { groupedCharges: true }, S.admin));

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

/** Evento social publicado; devolve { eventId, att: { ana, bia, caio }, tiers: { nome: ID } }. */
async function socialEvent(data = {}) {
  const res = await POST(`${ADMIN}/Events`, { eventType_ID: bbqType, eventDate: inDays(10), pixKey_ID: pixId, ...data }, S.admin);
  expect(res.status).toBe(201);
  const eventId = res.data.ID;
  expect((await POST(`${ADMIN}/Events(${eventId})/AdminService.publish`, {}, S.admin)).status).toBe(200);
  const rows = await cds.db.run(SELECT.from("futebol.Attendances").columns("ID", "player_ID").where({ event_ID: eventId }));
  const att = Object.fromEntries(Object.entries(ids).map(([k, v]) => [k, rows.find((r) => r.player_ID === v)?.ID]));
  const tiers = Object.fromEntries(
    (await cds.db.run(SELECT.from("futebol.EventPrices").columns("ID", "description").where({ event_ID: eventId }))).map((t) => [t.description, t.ID]),
  );
  return { eventId, att, tiers };
}
const act = (who, attId, action, body = {}) => POST(`${MY}(${attId})/PlayerService.${action}`, body, S[who]);
const chargesOf = (eventId, playerId) =>
  cds.db.run(
    SELECT.from("futebol.Charges")
      .columns("ID", "amount", "status", "chargeType", "description", "pixKey_ID", "attendance_ID", "dueDate")
      .where({ event_ID: eventId, player_ID: playerId })
      .orderBy("createdAt"),
  );
const open = (rows) => rows.filter((c) => c.status === "PENDING").map((c) => Number(c.amount));

/** Convidado da Ana já confirmado na faixa indicada (o cadastro de convidados é a #27). */
async function guestOfAna(eventId, tierId, name = "Zeca") {
  const guestId = id();
  await cds.db.run(INSERT.into("futebol.Guests").entries({ ID: guestId, name, invitedBy_ID: ids.ana }));
  const attId = id();
  await cds.db.run(INSERT.into("futebol.Attendances").entries({ ID: attId, event_ID: eventId, guest_ID: guestId, status: "CONFIRMED", priceTier_ID: tierId }));
  return attId;
}

/** Recalcula as cobranças da Ana, como o confirmar ou o convidado da #27 fazem. */
const syncAna = (eventId) =>
  cds.tx(async () => syncCharges(await loadEvent(eventId), ids.ana, await settings.getAll()));

describe("rateio: arredondamento", () => {
  test.each([
    [100, 3, "33.34"],
    [90, 3, "30.00"],
    [2400, 7, "342.86"],
    [0.01, 2, "0.01"],
    [100, 0, null],
    [0, 5, null],
  ])("custo %p ÷ %p pagantes = %p (para cima no centavo)", (cost, payers, share) => {
    expect(splitShare(cost, payers)).toBe(share);
  });
});

describe("por pessoa", () => {
  test("confirmar na faixa de jogador gera a cobrança do evento com o PIX dele", async () => {
    const { eventId, att } = await socialEvent();
    const res = await act("ana", att.ana, "confirm");
    expect(res.status).toBe(200);
    expect(Number(res.data.chargeAmount)).toBe(50);
    const [charge] = await chargesOf(eventId, ids.ana);
    expect(charge).toMatchObject({ ID: res.data.chargeId, chargeType: "EVENT", status: "PENDING", pixKey_ID: pixId });
    expect(charge.description).toContain("Jogador do grupo");
    const mine = await GET(`${MY}(${att.ana})`, S.ana);
    expect(mine.data).toMatchObject({ chargeMode: "PER_PERSON", priceTierName: "Jogador do grupo" });
    expect(mine.data.priceInfo).toMatch(/^Jogador do grupo R\$\s50,00 · Convidado R\$\s60,00/);
  });

  test("a faixa escolhida define o valor; faixa de convidado ou de outro evento é recusada", async () => {
    const prices = [
      { description: "Jogador", amount: 50, sortOrder: 1 },
      { description: "Sócio", amount: 40, sortOrder: 2 },
      { description: "Convidado", amount: 60, forGuest: true, sortOrder: 3 },
    ];
    const { eventId, att, tiers } = await socialEvent({ prices });
    const other = await socialEvent();
    expect((await act("bia", att.bia, "confirm", { priceTierId: tiers.Convidado })).status).toBe(400);
    expect((await act("bia", att.bia, "confirm", { priceTierId: other.tiers.Convidado })).status).toBe(400);
    const res = await act("bia", att.bia, "confirm", { priceTierId: tiers["Sócio"] });
    expect(Number(res.data.chargeAmount)).toBe(40);
    expect(open(await chargesOf(eventId, ids.bia))).toEqual([40]);
  });

  test("desistir cancela a cobrança pendente; confirmar de novo gera outra", async () => {
    const { eventId, att } = await socialEvent();
    await act("ana", att.ana, "confirm");
    expect((await act("ana", att.ana, "decline")).status).toBe(200);
    expect((await chargesOf(eventId, ids.ana)).map((c) => c.status)).toEqual(["CANCELLED"]);
    await act("ana", att.ana, "confirm");
    expect((await chargesOf(eventId, ids.ana)).map((c) => c.status)).toEqual(["CANCELLED", "PENDING"]);
  });

  test("cobrança já paga não é cancelada na desistência", async () => {
    const { eventId, att } = await socialEvent();
    const res = await act("ana", att.ana, "confirm");
    await cds.db.run(UPDATE("futebol.Charges", res.data.chargeId).set({ status: "APPROVED" }));
    await act("ana", att.ana, "decline");
    expect((await chargesOf(eventId, ids.ana)).map((c) => c.status)).toEqual(["APPROVED"]);
  });

  test("faixa grátis não gera cobrança", async () => {
    const { eventId, att, tiers } = await socialEvent({
      prices: [{ description: "Jogador", amount: 0, sortOrder: 1 }],
    });
    const res = await act("caio", att.caio, "confirm", { priceTierId: tiers.Jogador });
    expect([res.data.status, res.data.chargeId]).toEqual(["CONFIRMED", null]);
    expect(await chargesOf(eventId, ids.caio)).toEqual([]);
  });

  test("na lista de espera não paga; ao ser promovido, a cobrança nasce", async () => {
    const { eventId, att } = await socialEvent({ slots: 1 });
    await act("ana", att.ana, "confirm");
    expect((await act("bia", att.bia, "confirm")).data).toMatchObject({ status: "WAITLIST", chargeId: null });
    expect(await chargesOf(eventId, ids.bia)).toEqual([]);
    await act("ana", att.ana, "decline");
    expect(open(await chargesOf(eventId, ids.bia))).toEqual([50]);
  });
});

describe("cobrança agrupada (jogador + convidados)", () => {
  test("ligada: uma cobrança com o total; desligada: uma por participante", async () => {
    const { eventId, att, tiers } = await socialEvent();
    await guestOfAna(eventId, tiers.Convidado);
    await act("ana", att.ana, "confirm");
    let rows = await chargesOf(eventId, ids.ana);
    expect(open(rows)).toEqual([110]);
    expect(rows[0].description).toContain("2 pessoa(s)");

    await PATCH(`${ADMIN}/Settings(1)`, { groupedCharges: false }, S.admin);
    await syncAna(eventId);
    rows = await chargesOf(eventId, ids.ana);
    expect(open(rows).sort()).toEqual([50, 60]);
    expect(rows.filter((c) => c.status === "PENDING").every((c) => c.attendance_ID)).toBe(true);
    expect(rows[0].status).toBe("CANCELLED"); // a agrupada de antes
  });

  test("agrupada com parte já paga: sai só a diferença", async () => {
    const { eventId, att, tiers } = await socialEvent();
    const first = await act("ana", att.ana, "confirm");
    await cds.db.run(UPDATE("futebol.Charges", first.data.chargeId).set({ status: "APPROVED" }));
    await guestOfAna(eventId, tiers["Criança até 12 anos"]);
    const diff = await syncAna(eventId);
    expect(Number(diff.amount)).toBe(25);
    expect(diff.description).toContain("(diferença)");
  });

  test("sem mudança, a cobrança em aberto continua a mesma", async () => {
    const { eventId, att } = await socialEvent();
    const res = await act("ana", att.ana, "confirm");
    const again = await syncAna(eventId);
    expect(again.ID).toBe(res.data.chargeId);
    expect((await chargesOf(eventId, ids.ana)).length).toBe(1);
  });
});

describe("gratuito", () => {
  test("aceite: não gera cobrança, nem ao confirmar nem ao fechar a lista", async () => {
    const { eventId, att } = await socialEvent({ chargeMode: "FREE" });
    const res = await act("ana", att.ana, "confirm");
    expect(res.data.chargeId).toBeNull();
    expect((await GET(`${MY}(${att.ana})`, S.ana)).data.priceInfo).toBe("Gratuito");
    const closed = await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin);
    expect(closed.data).toMatchObject({ charges: 0 });
    expect(await cds.db.run(SELECT.from("futebol.Charges").where({ event_ID: eventId }))).toEqual([]);
  });
});

describe("rateio", () => {
  test("aceite: confirmar só registra; fechar a lista divide pelos pagantes, para cima", async () => {
    const { eventId, att, tiers } = await socialEvent({ chargeMode: "SPLIT", totalCost: 100 });
    expect(tiers).toEqual({}); // rateio não usa faixas
    expect((await act("ana", att.ana, "confirm")).data.chargeId).toBeNull();
    await act("bia", att.bia, "confirm");
    expect((await GET(`${MY}(${att.bia})`, S.bia)).data.priceInfo).toMatch(/^~R\$\s50,00 por pessoa com 2 confirmado\(s\) \(rateio de R\$\s100,00\)$/);
    await guestOfAna(eventId, null); // 3 pagantes: Ana, o convidado dela e a Bia

    const res = await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ payers: 3, charges: 2 });
    expect(Number(res.data.splitAmount)).toBe(33.34);
    expect((await cds.db.run(SELECT.one.from("futebol.Events", eventId))).status).toBe("CLOSED");
    expect(open(await chargesOf(eventId, ids.ana))).toEqual([66.68]); // agrupada: ela + o convidado
    expect(open(await chargesOf(eventId, ids.bia))).toEqual([33.34]);
    expect((await GET(`${MY}(${att.bia})`, S.bia)).data.priceInfo).toMatch(/^R\$\s33,34 por pessoa/);

    // Lista fechada: ninguém mais confirma, e não fecha de novo.
    expect((await act("caio", att.caio, "confirm")).status).toBe(409);
    expect((await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin)).status).toBe(409);
  });

  test("sem agrupar: uma cobrança por participante", async () => {
    await PATCH(`${ADMIN}/Settings(1)`, { groupedCharges: false }, S.admin);
    const { eventId, att } = await socialEvent({ chargeMode: "SPLIT", totalCost: 90 });
    await act("ana", att.ana, "confirm");
    await guestOfAna(eventId, null);
    await act("caio", att.caio, "confirm");
    const res = await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin);
    expect(res.data).toMatchObject({ payers: 3, charges: 3 });
    expect(open(await chargesOf(eventId, ids.ana))).toEqual([30, 30]);
  });

  test("ninguém confirmado: fecha sem cobranças", async () => {
    const { eventId } = await socialEvent({ chargeMode: "SPLIT", totalCost: 300 });
    const res = await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin);
    expect(res.data).toMatchObject({ payers: 0, splitAmount: null, charges: 0 });
  });
});

describe("pagamento antes ou depois (#39)", () => {
  const post = (eventId, action, body = {}) => POST(`${ADMIN}/Events(${eventId})/AdminService.${action}`, body, S.admin);
  const load = (eventId) => cds.db.run(SELECT.one.from("futebol.Events", eventId));

  test("antes: prazo na véspera, e a prestação de contas mostra quanto dá para gastar", async () => {
    const { eventId, att } = await socialEvent({ paymentTiming: "BEFORE" });
    expect((await load(eventId)).paymentDeadline).toBe(inDays(9));
    expect((await GET(`${MY}(${att.ana})`, S.ana)).data.priceInfo).toMatch(/pagamento antes do evento$/);
    const { data } = await act("ana", att.ana, "confirm");
    const [charge] = await chargesOf(eventId, ids.ana);
    expect(charge.dueDate).toBe(inDays(9));
    await cds.db.run(UPDATE("futebol.Charges", data.chargeId).set({ status: "APPROVED" }));
    await cds.db.run(INSERT.into("futebol.Expenses").entries({ expenseDate: today, description: "Carne", category: "BARBECUE", amount: 10, event_ID: eventId }));
    const event = (await GET(`${ADMIN}/Events(${eventId})`, S.admin)).data;
    const left = (Number(charge.amount) - 10).toFixed(2).replace(".", ",");
    expect(event.accountAvailable.replace(/\s/g, " ")).toContain(`Disponível para as compras: R$ ${left}`);
    expect(event.paymentTiming_text).toBe("Antes do evento");
  });

  test("antes: quem confirma depois do prazo não nasce devendo", async () => {
    const { eventId, att } = await socialEvent({ paymentTiming: "BEFORE", paymentDeadline: inDays(-1) });
    await act("ana", att.ana, "confirm");
    expect((await chargesOf(eventId, ids.ana))[0].dueDate).toBe(today);
  });

  test("depois, no rateio: sem custo na criação; fechar não cobra; ratear divide o gasto real uma vez", async () => {
    const { eventId, att } = await socialEvent({ chargeMode: "SPLIT", paymentTiming: "AFTER" });
    expect((await GET(`${MY}(${att.ana})`, S.ana)).data.priceInfo).toBe("Rateio do custo real, cobrado depois do evento");
    for (const who of ["ana", "bia", "caio"]) await act(who, att[who], "confirm");
    expect((await post(eventId, "splitCosts", { totalCost: 90 })).status).toBe(409); // lista aberta
    expect((await post(eventId, "closeList")).data).toMatchObject({ payers: 3, splitAmount: null, charges: 0 });
    expect(await chargesOf(eventId, ids.ana)).toEqual([]);
    // Chegou mais um no dia: ainda dá para incluir, e ele divide.
    expect((await post(eventId, "addParticipant", { name: "Primo", hostId: ids.ana })).status).toBe(200);

    await cds.db.run(UPDATE("futebol.Events", eventId).set({ status: "COMPLETED" }));
    expect((await post(eventId, "splitCosts")).status).toBe(400); // sem despesa nem valor
    await cds.db.run(INSERT.into("futebol.Expenses").entries([70, 30.5].map((amount) => ({ expenseDate: today, description: "Compra", category: "BARBECUE", amount, event_ID: eventId }))));
    const res = await post(eventId, "splitCosts");
    expect(res.data).toMatchObject({ payers: 4, charges: 3 });
    expect([res.data.totalCost, res.data.splitAmount].map(Number)).toEqual([100.5, 25.13]);
    expect(open(await chargesOf(eventId, ids.ana))).toEqual([50.26]);
    expect((await chargesOf(eventId, ids.bia))[0].dueDate).toBe((await load(eventId)).paymentDeadline);
    expect((await post(eventId, "splitCosts", { totalCost: 10 })).status).toBe(409);
    expect((await chargesOf(eventId, ids.bia)).length).toBe(1);
  });

  test("só no rateio depois; rateio antes continua exigindo o custo; jogador não rateia", async () => {
    const split = await socialEvent({ chargeMode: "SPLIT", paymentTiming: "BEFORE", totalCost: 50 });
    await act("bia", split.att.bia, "confirm");
    expect((await post(split.eventId, "closeList")).data.charges).toBe(1);
    expect((await post(split.eventId, "splitCosts", { totalCost: 50 })).status).toBe(409);
    const noCost = await POST(`${ADMIN}/Events`, { eventType_ID: bbqType, eventDate: inDays(10), chargeMode: "SPLIT", paymentTiming: "BEFORE" }, S.admin);
    expect(noCost.status).toBe(400);
    expect((await POST(`${ADMIN}/Events(${split.eventId})/AdminService.splitCosts`, { totalCost: 1 }, S.ana)).status).toBe(403);
  });

  test("padrão do tipo e mudança no evento: o prazo acompanha", async () => {
    await PATCH(`${ADMIN}/EventTypes(${bbqType})`, { defaultPaymentTiming: "BEFORE" }, S.admin);
    try {
      const url = `${ADMIN}/eventDefaults(eventTypeId=${bbqType},eventDate=${inDays(10)},startTime=null,paymentTiming=`;
      expect((await GET(`${url}null)`, S.admin)).data).toMatchObject({ paymentTiming: "BEFORE", paymentDeadline: inDays(9) });
      expect((await GET(`${url}'AFTER')`, S.admin)).data).toMatchObject({ paymentTiming: "AFTER", paymentDeadline: inDays(13) });
      const { eventId } = await socialEvent();
      expect(await load(eventId)).toMatchObject({ paymentTiming: "BEFORE", paymentDeadline: inDays(9) });
      await PATCH(`${ADMIN}/Events(${eventId})`, { paymentTiming: "AFTER" }, S.admin);
      expect((await load(eventId)).paymentDeadline).toBe(inDays(13));
      const free = await socialEvent({ chargeMode: "FREE" });
      expect((await load(free.eventId)).paymentTiming).toBeNull();
    } finally {
      await PATCH(`${ADMIN}/EventTypes(${bbqType})`, { defaultPaymentTiming: null }, S.admin);
    }
  });
});

describe("faixas do evento no admin", () => {
  test("edita o valor; faixa já escolhida não se apaga; jogador não edita", async () => {
    const { eventId, att, tiers } = await socialEvent();
    await act("ana", att.ana, "confirm");
    expect((await PATCH(`${ADMIN}/EventPrices(${tiers.Convidado})`, { amount: 65 }, S.admin)).status).toBe(200);
    expect((await PATCH(`${ADMIN}/EventPrices(${tiers.Convidado})`, { amount: -1 }, S.admin)).status).toBe(400);
    expect((await DELETE(`${ADMIN}/EventPrices(${tiers["Jogador do grupo"]})`, S.admin)).status).toBe(409);
    expect((await DELETE(`${ADMIN}/EventPrices(${tiers["Criança até 5 anos"]})`, S.admin)).status).toBe(204);
    const added = await POST(`${ADMIN}/EventPrices`, { event_ID: eventId, description: "Sócio", amount: 45, sortOrder: 9 }, S.admin);
    expect(added.status).toBe(201);
    expect((await GET(`/odata/v4/player/EventPrices?$filter=event_ID eq ${eventId}`, S.ana)).data.value).toHaveLength(4);
    expect((await PATCH(`/odata/v4/player/EventPrices(${tiers.Convidado})`, { amount: 1 }, S.ana)).status).toBeGreaterThanOrEqual(400);
  });
});
