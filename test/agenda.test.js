// Agenda do jogador (issue #15): confirmar/recusar, vagas por posição, lista de
// espera com promoção, prazos e os motivos mostrados antes do clique.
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
const MY = "/odata/v4/player/MyEvents";
const NAMES = ["ana", "bia", "caio", "duda", "edu", "gil"];
const ids = Object.fromEntries(NAMES.map((n) => [n, id()]));
const sessions = {};
const today = localDate(new Date(), "America/Sao_Paulo");

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  await insertPlayers(
      NAMES.map((n, i) => ({
        ID: ids[n],
        fullName: n[0].toUpperCase() + n.slice(1),
        email: `${n}@x.com`,
        cpf: String(i + 1),
        birthDate: "1990-01-01",
        status: "ACTIVE",
        passwordHash: hash,
        position: n === "gil" ? "GOALKEEPER" : "OUTFIELD",
      })),
    );
  for (const n of NAMES) sessions[n] = await login(`${n}@x.com`);
});

afterEach(() => setSettings({ allowConfirmAfterDeadline: true, autoWaitlist: true, allowWithdrawAfterDeadline: true }));

async function login(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

const setSettings = (data) => cds.db.run(UPDATE("futebol.Settings", 1).set(data));

/**
 * Evento aberto como o publicar deixa: uma presença PENDING por jogador.
 * Padrão: daqui a 5 dias, 2 vagas de linha e 1 de goleiro, prazo no futuro.
 */
async function openEvent(over = {}, players = NAMES) {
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
      location: "Arena",
      status: "OPEN",
      outfieldSlots: 2,
      goalkeeperSlots: 1,
      confirmationDeadline: `${date}T19:00:00Z`,
      ...over,
    }),
  );
  const att = {};
  for (const n of players) {
    att[n] = id();
    const player = await cds.db.run(SELECT.one.from("futebol.Players", ids[n]).columns("position"));
    await cds.db.run(
      INSERT.into("futebol.Attendances").entries({ ID: att[n], event_ID: ID, player_ID: ids[n], status: "PENDING", position: player.position }),
    );
  }
  return { ID, att };
}

const act = (who, attId, action) => POST(`${MY}(${attId})/PlayerService.${action}`, {}, sessions[who]);
const row = (attId) => cds.db.run(SELECT.one.from("futebol.Attendances", attId));
const mine = async (who, attId) => (await GET(`${MY}(${attId})`, sessions[who])).data;

describe("confirmar", () => {
  test("com vaga confirma; acabou a vaga de linha, vai para a fila na ordem", async () => {
    const { att } = await openEvent();
    expect((await act("ana", att.ana, "confirm")).data).toMatchObject({ status: "CONFIRMED", waitlistPosition: null });
    expect((await act("bia", att.bia, "confirm")).data.status).toBe("CONFIRMED");
    expect((await act("caio", att.caio, "confirm")).data).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });
    expect((await act("duda", att.duda, "confirm")).data).toMatchObject({ status: "WAITLIST", waitlistPosition: 2 });
    // A vaga de goleiro é separada.
    expect((await act("gil", att.gil, "confirm")).data.status).toBe("CONFIRMED");
    expect((await row(att.ana)).respondedAt).toBeTruthy();
  });

  test("a agenda mostra vagas e o motivo antes do clique", async () => {
    const { att } = await openEvent();
    expect(await mine("ana", att.ana)).toMatchObject({
      title: "Jogo de terça",
      status: "PENDING",
      status_text: "Pendente",
      eventStatus_text: "Aberto",
      totalSlots: 3,
      spotsLeft: 3,
      confirmedCount: 0,
      canConfirm: true,
      confirmGoesToWaitlist: false,
      confirmHint: null,
      canDecline: true,
    });
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm");
    await act("caio", att.caio, "confirm");

    expect(await mine("ana", att.ana)).toMatchObject({
      canConfirm: false,
      confirmHint: "Você já confirmou presença",
      spotsLeft: 1,
      slotsPercent: 67,
      outfieldConfirmed: 2,
      goalkeeperConfirmed: 0,
    });
    expect(await mine("caio", att.caio)).toMatchObject({ canConfirm: false, confirmHint: "Você está na lista de espera (posição 1)" });
    expect(await mine("duda", att.duda)).toMatchObject({
      canConfirm: true,
      confirmGoesToWaitlist: true,
      confirmHint: "As vagas de linha acabaram: você entra na lista de espera",
    });
    // O goleiro ainda tem vaga.
    expect(await mine("gil", att.gil)).toMatchObject({ canConfirm: true, confirmGoesToWaitlist: false });
  });

  test("sem lista de espera automática, sem vaga é recusado", async () => {
    await setSettings({ autoWaitlist: false });
    const { att } = await openEvent({ outfieldSlots: 1 });
    await act("ana", att.ana, "confirm");
    const res = await act("bia", att.bia, "confirm");
    expect(res.status).toBe(409);
    expect(res.data.error.message).toBe("As vagas de linha acabaram");
  });

  test("duas pessoas pela última vaga ao mesmo tempo: uma confirma, a outra vai para a fila", async () => {
    const { att } = await openEvent({ outfieldSlots: 1 });
    const results = await Promise.all([act("ana", att.ana, "confirm"), act("bia", att.bia, "confirm")]);
    expect(results.map((r) => r.data.status).sort()).toEqual(["CONFIRMED", "WAITLIST"]);
  });

  test("evento que não é jogo: vagas sem posição; sem limite, todos confirmam", async () => {
    const other = await cds.db.run(INSERT.into("futebol.EventTypes").entries({ name: "Churrasco", category: "SOCIAL" }));
    const typeId = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ name: "Churrasco" }))).ID;
    expect(other).toBeTruthy();
    const { att } = await openEvent({ eventType_ID: typeId, outfieldSlots: null, goalkeeperSlots: null, slots: null });
    for (const n of ["ana", "bia", "caio", "gil"]) expect((await act(n, att[n], "confirm")).data.status).toBe("CONFIRMED");
    expect((await mine("ana", att.ana)).totalSlots).toBeNull();
  });
});

describe("recusar", () => {
  test("quem desiste libera a vaga: o 1º da fila sobe, é avisado e a fila anda", async () => {
    const { ID, att } = await openEvent();
    for (const n of ["ana", "bia", "caio", "duda"]) await act(n, att[n], "confirm");

    const res = await act("ana", att.ana, "decline");
    expect(res.data).toMatchObject({ status: "DECLINED", promoted: true });
    expect(await row(att.caio)).toMatchObject({ status: "CONFIRMED", waitlistPosition: null });
    expect(await row(att.duda)).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });

    const [note] = await cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: ids.caio, link: `#/agenda/${ID}` }));
    expect(note.title).toBe("Abriu vaga: Jogo de terça");
    expect(note.text).toMatch(/^Você saiu da lista de espera e está confirmado para .* às 20:00 \(Arena\)/);
  });

  test("goleiro que desiste não promove jogador de linha", async () => {
    const { att } = await openEvent({ outfieldSlots: 1 });
    await act("gil", att.gil, "confirm");
    await act("ana", att.ana, "confirm");
    await act("bia", att.bia, "confirm"); // fila de linha
    expect((await act("gil", att.gil, "decline")).data.promoted).toBe(false);
    expect((await row(att.bia)).status).toBe("WAITLIST");
  });

  test("quem sai da fila faz os de trás subirem", async () => {
    const { att } = await openEvent({ outfieldSlots: 1 });
    for (const n of ["ana", "bia", "caio", "duda"]) await act(n, att[n], "confirm");
    await act("bia", att.bia, "decline");
    expect(await row(att.caio)).toMatchObject({ status: "WAITLIST", waitlistPosition: 1 });
    expect(await row(att.duda)).toMatchObject({ status: "WAITLIST", waitlistPosition: 2 });
  });

  test("pendente pode recusar; recusar de novo não", async () => {
    const { att } = await openEvent();
    expect((await act("ana", att.ana, "decline")).data.status).toBe("DECLINED");
    expect(await mine("ana", att.ana)).toMatchObject({ canDecline: false, declineHint: "Você já avisou que não vai", canConfirm: true });
    expect((await act("ana", att.ana, "decline")).status).toBe(409);
    // Mudou de ideia antes do prazo: confirma.
    expect((await act("ana", att.ana, "confirm")).data.status).toBe("CONFIRMED");
  });
});

describe("prazo e situação do evento", () => {
  const past = () => new Date(Date.now() - 60_000).toISOString();

  test("depois do prazo, com confirmação tardia desligada: recusado com o horário", async () => {
    await setSettings({ allowConfirmAfterDeadline: false });
    const { att } = await openEvent({ confirmationDeadline: past() });
    const res = await act("ana", att.ana, "confirm");
    expect(res.status).toBe(409);
    expect(res.data.error.message).toMatch(/^Confirmação encerrada em \d{2}\/\d{2} \d{2}:\d{2}$/);
    expect((await mine("ana", att.ana)).confirmHint).toBe(res.data.error.message);
  });

  test("depois do prazo, confirmação tardia ligada: só com vaga (sem fila)", async () => {
    const { att } = await openEvent({ confirmationDeadline: past(), outfieldSlots: 1 });
    expect((await act("ana", att.ana, "confirm")).data.status).toBe("CONFIRMED");
    const res = await act("bia", att.bia, "confirm");
    expect(res.status).toBe(409);
    expect(res.data.error.message).toMatch(/^Prazo encerrado em .* e não há vagas de linha$/);
  });

  test("desistir depois do prazo depende da configuração", async () => {
    const { ID, att } = await openEvent();
    await act("ana", att.ana, "confirm");
    await cds.db.run(UPDATE("futebol.Events", ID).set({ confirmationDeadline: past() }));
    await setSettings({ allowWithdrawAfterDeadline: false });
    const res = await act("ana", att.ana, "decline");
    expect(res.status).toBe(409);
    expect(res.data.error.message).toMatch(/^Desistência encerrada em .*Fale com o organizador$/);
    // Quem estava pendente ainda pode avisar que não vai.
    expect((await act("bia", att.bia, "decline")).status).toBe(200);
  });

  test("evento cancelado ou já começado não aceita resposta", async () => {
    const cancelled = await openEvent({ status: "CANCELLED" });
    expect((await act("ana", cancelled.att.ana, "confirm")).data.error.message).toBe("Evento cancelado");
    expect(await mine("ana", cancelled.att.ana)).toMatchObject({ canConfirm: false, canDecline: false, eventStatus_text: "Cancelado" });

    const started = await openEvent({ eventDate: today, startTime: "00:00:00", confirmationDeadline: past() });
    expect((await act("ana", started.att.ana, "decline")).data.error.message).toBe("O evento já começou");
  });
});

describe("acesso", () => {
  test("cada um vê só as próprias presenças e não responde pelos outros", async () => {
    const { ID, att } = await openEvent();
    const list = (await GET(`${MY}?$filter=eventId eq ${ID}`, sessions.ana)).data.value;
    expect(list.map((r) => r.ID)).toEqual([att.ana]);
    expect([403, 404]).toContain((await act("ana", att.bia, "confirm")).status);
    expect((await row(att.bia)).status).toBe("PENDING");
    expect([403, 404, 405]).toContain((await POST(MY, { status: "CONFIRMED" }, sessions.ana)).status);
  });

  test("quem vai: confirmados e fila dos meus eventos, sem pendentes e recusados", async () => {
    const mineEvent = await openEvent({ outfieldSlots: 1 });
    await act("ana", mineEvent.att.ana, "confirm");
    await act("bia", mineEvent.att.bia, "confirm");
    await act("caio", mineEvent.att.caio, "decline");
    const others = await openEvent({}, ["edu"]);
    await act("edu", others.att.edu, "confirm");

    const res = await GET(`/odata/v4/player/EventAttendees?$filter=eventId eq ${mineEvent.ID}`, sessions.duda);
    expect(res.data.value.map((r) => [r.playerName, r.status_text, r.waitlistPosition])).toEqual([
      ["Ana", "Confirmado", null],
      ["Bia", "Lista de espera", 1],
    ]);
    // Evento para o qual a Duda não foi chamada: nada.
    const hidden = await GET(`/odata/v4/player/EventAttendees?$filter=eventId eq ${others.ID}`, sessions.duda);
    expect(hidden.data.value).toEqual([]);
  });

  test("pelo OData V2, como o app chama", async () => {
    const { att } = await openEvent();
    const res = await POST(`/odata/v2/player/MyEvents_confirm?ID=guid'${att.ana}'`, {}, sessions.ana);
    expect(res.status).toBe(200);
    expect(res.data.d.MyEvents_confirm ?? res.data.d).toMatchObject({ status: "CONFIRMED" });
    const read = await GET(`/odata/v2/player/MyEvents(guid'${att.ana}')?$select=status_text,canDecline,spotsLeft`, sessions.ana);
    expect(read.data.d).toMatchObject({ status_text: "Confirmado", canDecline: true, spotsLeft: 2 });
  });
});
