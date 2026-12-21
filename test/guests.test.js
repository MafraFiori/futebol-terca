// Convidados (issue #27; seções 5.2 e 6.4): levar e tirar convidado, limite por
// jogador, espera até o prazo com prioridade do grupo, cobrança no nome de quem
// convidou, participante incluído pelo admin e convidado fora da votação.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { addDays, localDate } from "../srv/lib/time.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const NAMES = ["ana", "bia", "caio", "duda"];
const ids = { admin: id(), ...Object.fromEntries(NAMES.map((n) => [n, id()])) };
const ADMIN = "/odata/v4/admin";
const PLAYER = "/odata/v4/player";
const MY = `${PLAYER}/MyEvents`;
const today = localDate(new Date(), "America/Sao_Paulo");
const S = {};
const past = () => new Date(Date.now() - 60_000).toISOString();
const DEFAULTS = {
  guestsInGames: true,
  guestsInBarbecue: true,
  maxGuestsPerPlayer: 2,
  guestsOnlyAfterDeadline: true,
  guestGameFee: null,
  chargeHost: true,
  dropInGameFee: 30,
  autoWaitlist: true,
  groupedCharges: true,
};
let bbqType;

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE", position: "OUTFIELD" };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", isAdmin: true },
      ...NAMES.map((n, i) => ({ ...base, ID: ids[n], fullName: n[0].toUpperCase() + n.slice(1), email: `${n}@x.com`, cpf: String(i + 2) })),
    );
  for (const who of ["admin", ...NAMES]) S[who] = await loginAs(`${who}@x.com`);
  bbqType = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ name: "Churrasco" }))).ID;
});

beforeEach(() => cds.db.run(UPDATE("futebol.Settings", 1).set(DEFAULTS)));

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

/**
 * Jogo aberto como o publicar deixa (uma presença PENDING por jogador).
 * Padrão: daqui a 5 dias, 2 vagas de linha e 1 de goleiro, prazo no futuro, 2 convidados.
 */
async function game(over = {}) {
  const match = await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }));
  const ID = id();
  const date = addDays(today, 5);
  await cds.db.run(
    INSERT.into("futebol.Events").entries({
      ID,
      eventType_ID: match.ID,
      title: "Jogo de terça",
      eventDate: date,
      startTime: "20:00:00",
      endTime: "21:00:00",
      status: "OPEN",
      outfieldSlots: 2,
      goalkeeperSlots: 1,
      maxGuests: 2,
      chargeMode: "PER_PERSON",
      confirmationDeadline: `${date}T19:00:00Z`,
      ...over,
    }),
  );
  const att = {};
  for (const n of NAMES) {
    att[n] = id();
    await cds.db.run(INSERT.into("futebol.Attendances").entries({ ID: att[n], event_ID: ID, player_ID: ids[n], status: "PENDING", position: "OUTFIELD" }));
  }
  return { eventId: ID, att };
}

/** Churrasco publicado pelo admin (faixas do tipo: 50 / 60 / 25 / 0; até 3 convidados). */
async function barbecue(data = {}) {
  const res = await POST(`${ADMIN}/Events`, { eventType_ID: bbqType, eventDate: addDays(today, 10), ...data }, S.admin);
  expect(res.status).toBe(201);
  const eventId = res.data.ID;
  expect((await POST(`${ADMIN}/Events(${eventId})/AdminService.publish`, {}, S.admin)).status).toBe(200);
  const rows = await cds.db.run(SELECT.from("futebol.Attendances").columns("ID", "player_ID").where({ event_ID: eventId }));
  const att = Object.fromEntries(NAMES.map((n) => [n, rows.find((r) => r.player_ID === ids[n])?.ID]));
  const tiers = Object.fromEntries(
    (await cds.db.run(SELECT.from("futebol.EventPrices").columns("ID", "description").where({ event_ID: eventId }))).map((t) => [t.description, t.ID]),
  );
  return { eventId, att, tiers };
}

const act = (who, attId, action, body = {}) => POST(`${MY}(${attId})/PlayerService.${action}`, body, S[who]);
const addGuest = (who, eventId, body = {}) => POST(`${PLAYER}/addGuest`, { eventId, name: "Zeca", ...body }, S[who]);
const removeGuest = (who, attId) => POST(`${PLAYER}/MyGuests(${attId})/PlayerService.removeGuest`, {}, S[who]);
const addParticipant = (eventId, body) =>
  POST(`${ADMIN}/Events(${eventId})/AdminService.addParticipant`, { name: "Tio Juca", ...body }, S.admin);
const row = (attId) => cds.db.run(SELECT.one.from("futebol.Attendances", attId));
const chargesOf = (eventId, playerId) =>
  cds.db.run(
    SELECT.from("futebol.Charges")
      .columns("ID", "amount", "status", "chargeType", "description", "attendance_ID")
      .where({ event_ID: eventId, player_ID: playerId })
      .orderBy("createdAt"),
  );
const pending = (rows) => rows.filter((c) => c.status === "PENDING").map((c) => Number(c.amount));
const setSettings = (data) => cds.db.run(UPDATE("futebol.Settings", 1).set(data));

describe("levar convidado ao jogo", () => {
  test("antes do prazo, com vagas limitadas, o convidado entra na fila e não paga ainda", async () => {
    const { eventId, att } = await game();
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm");
    await act("caio", att.caio, "confirm"); // fila 1
    const res = await addGuest("ana", eventId);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: "WAITLIST", waitlistPosition: 2, chargeId: null });
    expect(await row(res.data.attendanceId)).toMatchObject({ player_ID: null, guest_ID: res.data.guestId, position: "OUTFIELD" });
    expect(await chargesOf(eventId, ids.ana)).toEqual([]);
  });

  test("sem a regra do prazo e com vaga, confirma e cobra a diária do convidado de quem convidou", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false });
    const { eventId, att } = await game();
    await act("ana", att.ana, "confirm");
    const res = await addGuest("ana", eventId, { phone: "11 99999-0000" });
    expect(res.data).toMatchObject({ status: "CONFIRMED", waitlistPosition: null });
    // Diária do convidado vazia na configuração = a do avulso (R$ 30).
    expect(Number(res.data.chargeAmount)).toBe(30);
    const [charge] = await chargesOf(eventId, ids.ana);
    expect(charge).toMatchObject({ ID: res.data.chargeId, chargeType: "PER_GAME", attendance_ID: res.data.attendanceId, status: "PENDING" });
    expect(charge.description).toContain("Diária do convidado Zeca");
    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: ids.ana, type: "CHARGE" }));
    expect(notes.some((n) => n.text.includes("seu convidado Zeca"))).toBe(true);
  });

  test("com a diária do convidado definida, vale ela; jogo gratuito ou 'cobrar o anfitrião' desligado não cobra", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false, guestGameFee: 45 });
    const paid = await game();
    await act("ana", paid.att.ana, "confirm");
    expect(Number((await addGuest("ana", paid.eventId)).data.chargeAmount)).toBe(45);

    const free = await game({ chargeMode: "FREE" });
    await act("ana", free.att.ana, "confirm");
    expect((await addGuest("ana", free.eventId)).data).toMatchObject({ status: "CONFIRMED", chargeId: null });

    await setSettings({ chargeHost: false });
    const noHost = await game();
    await act("ana", noHost.att.ana, "confirm");
    expect((await addGuest("ana", noHost.eventId)).data).toMatchObject({ status: "CONFIRMED", chargeId: null });
  });

  test("respeita o máximo por jogador; tirar um libera a vez de outro", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false });
    const { eventId, att } = await game({ outfieldSlots: 10 });
    await act("ana", att.ana, "confirm");
    const first = await addGuest("ana", eventId, { name: "Zeca" });
    expect((await addGuest("ana", eventId, { name: "Zico" })).status).toBe(200);
    const third = await addGuest("ana", eventId, { name: "Zuza" });
    expect(third.status).toBe(409);
    expect(third.data.error.message).toMatch(/máximo/);
    // O máximo é de cada jogador: a Bia também leva 2.
    await act("bia", att.bia, "confirm");
    expect((await addGuest("bia", eventId, { name: "Beto" })).status).toBe(200);

    expect((await removeGuest("ana", first.data.attendanceId)).status).toBe(200);
    expect((await addGuest("ana", eventId, { name: "Zuza" })).status).toBe(200);
  });

  test("recusa sem confirmar, com convidados desligados, sem nome ou em evento sem convidados", async () => {
    const { eventId, att } = await game();
    const notYet = await addGuest("ana", eventId);
    expect(notYet.status).toBe(409);
    expect(notYet.data.error.message).toMatch(/Confirme a sua presença/);
    await act("ana", att.ana, "confirm");
    expect((await addGuest("ana", eventId, { name: "  " })).status).toBe(400);
    expect((await addGuest("ana", eventId, { position: "ZAGUEIRO" })).status).toBe(400);

    await setSettings({ guestsInGames: false });
    expect((await addGuest("ana", eventId)).data.error.message).toMatch(/não aceita convidados/);
    await setSettings({ guestsInGames: true });

    const none = await game({ maxGuests: 0 });
    await act("ana", none.att.ana, "confirm");
    expect((await addGuest("ana", none.eventId)).status).toBe(409);
    // Evento em que ela não foi chamada.
    const other = await game();
    await cds.db.run(UPDATE("futebol.Attendances").set({ player_ID: null }).where({ ID: other.att.ana }));
    expect((await addGuest("ana", other.eventId)).status).toBe(404);
  });

  test("a agenda diz quantos ainda cabem, por que não pode e as regras", async () => {
    const { eventId, att } = await game();
    let mine = (await GET(`${MY}(${att.ana})`, S.ana)).data;
    expect(mine).toMatchObject({ guestsLeft: 0, myGuests: 0 });
    expect(mine.guestHint).toMatch(/Confirme a sua presença/);
    await act("ana", att.ana, "confirm");
    await addGuest("ana", eventId);
    mine = (await GET(`${MY}(${att.ana})`, S.ana)).data;
    expect(mine).toMatchObject({ guestsLeft: 1, myGuests: 1, guestHint: null });
    expect(mine.guestRules).toMatch(/até 2 convidado\(s\).*lista de espera.*no seu nome/);
  });
});

describe("prioridade do grupo e prazo", () => {
  test("antes do prazo, a vaga que abre vai para o jogador da fila, não para o convidado", async () => {
    const { eventId, att } = await game();
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm");
    const guest = await addGuest("ana", eventId); // fila 1
    await act("caio", att.caio, "confirm"); // fila 2
    await act("bia", att.bia, "decline");
    expect((await row(att.caio)).status).toBe("CONFIRMED");
    expect(await row(guest.data.attendanceId)).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });
    // Outra vaga antes do prazo: o convidado continua esperando.
    await act("caio", att.caio, "decline");
    expect((await row(guest.data.attendanceId)).status).toBe("WAITLIST");
  });

  test("depois do prazo, a vaga que abre vai para o convidado e a diária sai para quem convidou", async () => {
    const { eventId, att } = await game();
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm");
    const guest = await addGuest("ana", eventId);
    await cds.db.run(UPDATE("futebol.Events", eventId).set({ confirmationDeadline: past() }));
    await act("bia", att.bia, "decline");
    expect((await row(guest.data.attendanceId)).status).toBe("CONFIRMED");
    expect(pending(await chargesOf(eventId, ids.ana))).toEqual([30]);
    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: ids.ana, type: "PROMOTED_FROM_WAITLIST" }));
    expect(notes.some((n) => n.title.includes("Zeca"))).toBe(true);
  });

  test("fechar a lista preenche as vagas com a fila: grupo primeiro, depois os convidados", async () => {
    const { eventId, att } = await game({ outfieldSlots: 3 });
    await act("ana", att.ana, "confirm");
    const g1 = await addGuest("ana", eventId, { name: "Zeca" });
    const g2 = await addGuest("ana", eventId, { name: "Zico" });
    await act("bia", att.bia, "confirm");
    const res = await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin);
    expect(res.status).toBe(200);
    expect(res.data.promoted).toBe(1);
    expect((await row(g1.data.attendanceId)).status).toBe("CONFIRMED");
    expect(await row(g2.data.attendanceId)).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });
    expect(pending(await chargesOf(eventId, ids.ana))).toEqual([30]);
  });
});

describe("tirar convidado", () => {
  test("o anfitrião tira: a diária cai e a vaga vai para a fila; outro jogador não consegue", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false });
    const { eventId, att } = await game();
    await act("ana", att.ana, "confirm");
    const guest = await addGuest("ana", eventId);
    await act("bia", att.bia, "confirm"); // fila 1
    const notMine = await removeGuest("bia", guest.data.attendanceId);
    expect([403, 404]).toContain(notMine.status);

    const list = await GET(`${PLAYER}/MyGuests?$filter=eventId eq ${eventId}`, S.ana);
    expect(list.data.value).toEqual([expect.objectContaining({ name: "Zeca", status: "CONFIRMED", statusCriticality: 3 })]);
    expect((await GET(`${PLAYER}/MyGuests?$filter=eventId eq ${eventId}`, S.bia)).data.value).toEqual([]);

    expect((await removeGuest("ana", guest.data.attendanceId)).status).toBe(200);
    expect((await row(guest.data.attendanceId)).status).toBe("DECLINED");
    expect((await chargesOf(eventId, ids.ana)).map((c) => c.status)).toEqual(["CANCELLED"]);
    expect((await row(att.bia)).status).toBe("CONFIRMED");
    expect((await GET(`${PLAYER}/MyGuests?$filter=eventId eq ${eventId}`, S.ana)).data.value).toEqual([]);
    // Tirar de novo: já saiu (some da lista dele).
    expect((await removeGuest("ana", guest.data.attendanceId)).status).toBe(404);
  });

  test("o anfitrião desiste: os convidados dele saem junto, com a fila fechada", async () => {
    const { eventId, att } = await game({ outfieldSlots: 1 });
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm"); // fila 1
    const g1 = await addGuest("ana", eventId, { name: "Zeca" }); // fila 2
    await act("caio", att.caio, "confirm"); // fila 3
    expect((await act("ana", att.ana, "decline")).status).toBe(200);
    expect((await row(g1.data.attendanceId)).status).toBe("DECLINED");
    expect((await row(att.bia)).status).toBe("CONFIRMED");
    expect(await row(att.caio)).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });
  });

  test("a diária do avulso e a do convidado não se misturam ao desistir", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false });
    await cds.db.run(UPDATE("futebol.Players", ids.duda).set({ playerType: "DROP_IN" }));
    try {
      const { eventId, att } = await game({ outfieldSlots: 5 });
      await act("duda", att.duda, "confirm");
      const guest = await addGuest("duda", eventId);
      expect(pending(await chargesOf(eventId, ids.duda))).toEqual([30, 30]);
      await removeGuest("duda", guest.data.attendanceId);
      // Só a do convidado caiu; a dele continua.
      const rows = await chargesOf(eventId, ids.duda);
      expect(rows.find((c) => c.attendance_ID === null).status).toBe("PENDING");
      expect(rows.find((c) => c.attendance_ID === guest.data.attendanceId).status).toBe("CANCELLED");
    } finally {
      await cds.db.run(UPDATE("futebol.Players", ids.duda).set({ playerType: "MONTHLY" }));
    }
  });
});

describe("evento social", () => {
  test("faixa de convidado na conta do anfitrião (agrupada); faixa de jogador é recusada", async () => {
    const { eventId, att, tiers } = await barbecue();
    await act("ana", att.ana, "confirm");
    expect((await addGuest("ana", eventId, { priceTierId: tiers["Jogador do grupo"] })).status).toBe(400);
    const wife = await addGuest("ana", eventId, { name: "Esposa" });
    expect(wife.data).toMatchObject({ status: "CONFIRMED" });
    expect(Number(wife.data.chargeAmount)).toBe(110); // 50 dela + 60 do convidado
    const kid = await addGuest("ana", eventId, { name: "Filho", priceTierId: tiers["Criança até 12 anos"] });
    expect(Number(kid.data.chargeAmount)).toBe(135);
    expect(pending(await chargesOf(eventId, ids.ana))).toEqual([135]);
    // Tirar o filho: a cobrança volta para 110.
    await removeGuest("ana", kid.data.attendanceId);
    expect(pending(await chargesOf(eventId, ids.ana))).toEqual([110]);
  });

  test("'Jogo e churrasco': o mesmo convidado entra no outro evento pelo guestId", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false });
    const match = await game();
    const bbq = await barbecue();
    await act("ana", match.att.ana, "confirm");
    await act("ana", bbq.att.ana, "confirm");
    const inGame = await addGuest("ana", match.eventId, { name: "Zeca" });
    const inBbq = await addGuest("ana", bbq.eventId, { guestId: inGame.data.guestId, name: undefined });
    expect(inBbq.status).toBe(200);
    expect(inBbq.data.guestId).toBe(inGame.data.guestId);
    // De novo no mesmo evento, não.
    expect((await addGuest("ana", bbq.eventId, { guestId: inGame.data.guestId })).status).toBe(409);
    // O convidado de outro jogador, também não.
    await act("bia", bbq.att.bia, "confirm");
    expect((await addGuest("bia", bbq.eventId, { guestId: inGame.data.guestId })).status).toBe(404);
  });

  test("com 'cobrar o anfitrião' desligado, o convidado não entra na conta", async () => {
    await setSettings({ chargeHost: false });
    const { eventId, att } = await barbecue();
    await act("ana", att.ana, "confirm");
    await addGuest("ana", eventId);
    expect(pending(await chargesOf(eventId, ids.ana))).toEqual([50]);
  });

  test("churrasco com convidados desligados recusa", async () => {
    await setSettings({ guestsInBarbecue: false });
    const { eventId, att } = await barbecue();
    await act("ana", att.ana, "confirm");
    expect((await addGuest("ana", eventId)).data.error.message).toMatch(/não aceita convidados/);
  });
});

describe("adicionar participante (admin)", () => {
  test("sem cobrança: entra sem gerar cobrança e aparece na lista com quem trouxe", async () => {
    const { eventId, att } = await game({ outfieldSlots: 3 });
    await act("ana", att.ana, "confirm");
    const res = await addParticipant(eventId, { hostId: null });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: "CONFIRMED", chargeId: null });
    const host = await addParticipant(eventId, { name: "Primo", hostId: ids.ana });
    expect(Number(host.data.chargeAmount)).toBe(30);
    // Lotou a linha (Ana, Tio Juca e Primo): o próximo vai para a fila, sem limite por jogador nem prazo.
    expect((await addParticipant(eventId, { name: "Vizinho", hostId: ids.ana })).data).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });

    const list = await GET(`${ADMIN}/Attendances?$filter=event_ID eq ${eventId} and status ne 'PENDING'&$select=ID,participantName,isGuest,status`, S.admin);
    const names = list.data.value.map((r) => r.participantName).sort();
    expect(names).toEqual(["Ana", "Primo (convidado de Ana)", "Tio Juca (convidado sem cobrança)", "Vizinho (convidado de Ana)"]);
    const audit = await cds.db.run(SELECT.from("futebol.AuditLog").where({ action: "ADD_PARTICIPANT", entityKey: res.data.attendanceId }));
    expect(audit).toHaveLength(1);

    // O admin tira o convidado pela lista de presença.
    const removed = await POST(`${ADMIN}/Attendances(${host.data.attendanceId})/AdminService.removeGuest`, {}, S.admin);
    expect(removed.status).toBe(200);
    expect((await row(host.data.attendanceId)).status).toBe("DECLINED");
  });

  test("recusa rascunho, nome vazio e responsável inexistente; jogador não chama", async () => {
    const draft = await game({ status: "DRAFT" });
    expect((await addParticipant(draft.eventId, {})).status).toBe(409);
    const { eventId } = await game();
    expect((await addParticipant(eventId, { name: "" })).status).toBe(400);
    expect((await addParticipant(eventId, { hostId: id() })).status).toBe(400);
    expect((await POST(`${ADMIN}/Events(${eventId})/AdminService.addParticipant`, { name: "X" }, S.ana)).status).toBe(403);
  });

  test("no rateio, quem entrou sem cobrança não divide o custo", async () => {
    const { eventId, att } = await barbecue({ chargeMode: "SPLIT", totalCost: 100 });
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm");
    await addParticipant(eventId, { name: "Churrasqueiro", hostId: null });
    const res = await POST(`${ADMIN}/Events(${eventId})/AdminService.closeList`, {}, S.admin);
    expect(res.data).toMatchObject({ payers: 2, charges: 2 });
    expect(Number(res.data.splitAmount)).toBe(50);
    expect((await addParticipant(eventId, { name: "Atrasado" })).status).toBe(409);
  });
});

describe("quem vai e votação", () => {
  test("'Quem vai' mostra o convidado com quem trouxe; o convidado não vota nem é votado", async () => {
    await setSettings({ guestsOnlyAfterDeadline: false });
    const { eventId, att } = await game({ outfieldSlots: 5 });
    await act("ana", att.ana, "confirm");
    await addGuest("ana", eventId);
    const who = await GET(`${PLAYER}/EventAttendees?$filter=eventId eq ${eventId}`, S.bia);
    expect(who.data.value.map((r) => [r.playerName, r.invitedBy])).toEqual([
      ["Ana", null],
      ["Zeca", "Ana"],
    ]);

    await act("bia", att.bia, "confirm");
    await cds.db.run(UPDATE("futebol.Events", eventId).set({ eventDate: addDays(today, -1) }));
    const voting = await POST(`${ADMIN}/Events(${eventId})/AdminService.openVoting`, {}, S.admin);
    expect(voting.status).toBe(200);
    expect(voting.data.voters).toBe(2);
    const items = await cds.db.run(SELECT.from("futebol.BallotItems").columns("ratedPlayer_ID").where({ "ballot.event_ID": eventId }));
    expect(items.every((i) => i.ratedPlayer_ID)).toBe(true);
    expect(items).toHaveLength(2);
  });
});

