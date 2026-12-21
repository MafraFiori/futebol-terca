// Gols e assistências (issue #32): quem lança, janela, limite, validação,
// contestação com prazo e correção registrada no AuditLog.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { goalWindow } from "../srv/lib/goals.js";
import { invalidate } from "../srv/lib/settings.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { DELETE, INSERT, SELECT, UPDATE } = cds.ql;
const P = "/odata/v4/player";
const id = () => cds.utils.uuid();
// Time 1: ana, bia, leo. Time 2: caio, duda. Org organiza e joga no time 2. Fora não foi chamado.
const NAMES = ["ana", "bia", "leo", "caio", "duda", "org", "fora", "admin"];
const ids = Object.fromEntries(NAMES.map((n) => [n, id()]));
const S = {};
const HOUR = 3600_000;
const ago = (hours) => new Date(Date.now() - hours * HOUR);
const DEFAULTS = {
  statsEnabled: true, votingEnabled: true, votingWindowHours: 48, whoRecordsGoals: "SELF", goalValidation: "AUTOMATIC",
  disputeHours: 24, maxGoalsPerGame: 15, trackOwnGoals: false, whoDraws: "ORGANIZER",
};
const setSettings = async (data) => {
  await cds.db.run(UPDATE("futebol.Settings", 1).set(data));
  invalidate();
};
let match;

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(
      NAMES.map((n, i) => ({
        ID: ids[n], fullName: `${n} completo`, nickname: n, email: `${n}@gol.com`, cpf: String(i + 1), birthDate: "1990-01-01",
        passwordHash: hash, status: "ACTIVE", isAdmin: n === "admin",
      })),
    );
  for (const n of NAMES) {
    const res = await POST("/odata/v4/auth/login", { email: `${n}@gol.com`, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[n] = { headers: { cookie: cookie.split(";")[0] } };
  }
  match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
});
beforeEach(async () => {
  await setSettings(DEFAULTS);
  await cds.db.run(DELETE.from("futebol.Notifications"));
});

/** Jogo de ontem com a votação aberta, times publicados e um convidado da Ana (time 1). */
async function game(over = {}) {
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Events").entries({
      ID, eventType_ID: match, title: "Jogo", eventDate: ago(24).toISOString().slice(0, 10), startTime: "00:00:00", status: "COMPLETED",
      organizer_ID: ids.org, teamsPublished: true, votingOpenUntil: ago(-24).toISOString(), ...over,
    }),
  );
  const [t1, t2, guest] = [id(), id(), id()];
  await cds.db.run(INSERT.into("futebol.Teams").entries([{ ID: t1, event_ID: ID, number: 1, name: "Time Laranja" }, { ID: t2, event_ID: ID, number: 2, name: "Time Verde" }]));
  await cds.db.run(INSERT.into("futebol.Guests").entries({ ID: guest, name: "Convidado", invitedBy_ID: ids.ana }));
  const att = {};
  const row = (n, team_ID, more = {}) => ({ ID: (att[n] = id()), event_ID: ID, player_ID: ids[n], guest_ID: null, status: "CONFIRMED", present: true, team_ID, ...more });
  await cds.db.run(
    INSERT.into("futebol.Attendances").entries([
      ...["ana", "bia", "leo"].map((n) => row(n, t1)),
      ...["caio", "duda", "org"].map((n) => row(n, t2)),
      row("guest", t1, { player_ID: null, guest_ID: guest }),
    ]),
  );
  return { ID, att, t1, t2 };
}
const record = (who, g, scorer, assistant, more = {}) =>
  POST(`${P}/recordGoal`, { eventId: g.ID, scorerId: g.att[scorer], ...(assistant && { assistantId: g.att[assistant] }), ...more }, S[who]);
const act = (who, action, data) => POST(`${P}/${action}`, data, S[who]);
const goalRow = (goalId) => cds.db.run(SELECT.one.from("futebol.Goals").where({ ID: goalId }));
const notes = (who, type) => cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: ids[who], type }));
const list = async (who, g) => (await GET(`${P}/GameGoals?$filter=eventId eq ${g.ID}&$orderby=createdAt`, S[who])).data.value;
const msg = (res) => res.data?.error?.message ?? "";

describe("lançar", () => {
  test("o próprio gol vale na hora; a assistência é creditada e avisada", async () => {
    const g = await game();
    const res = await record("ana", g, "ana", "bia");
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: "VALID", needsAdmin: false });
    expect(await goalRow(res.data.goalId)).toMatchObject({ scorer_ID: g.att.ana, assistant_ID: g.att.bia, team_ID: g.t1, recordedBy_ID: ids.ana });
    const [note] = await notes("bia", "ASSIST_CREDITED");
    expect(note).toMatchObject({ title: "Assistência para você", link: `#/pos-jogo/${g.ID}` });
    expect(note.text).toMatch(/^ana registrou uma assistência sua no gol de ana/);
    const [row] = await list("caio", g);
    expect(row).toMatchObject({ scorerName: "ana", assistantName: "bia", teamName: "Time Laranja", status_text: "Válido", mine: false, canDispute: true, canRemove: false, canDecide: false });
    expect((await list("ana", g))[0]).toMatchObject({ mine: true, canDispute: false, canRemove: true, recordedByName: null });
  });

  test("assistência: só do mesmo time, e nunca de quem marcou", async () => {
    const g = await game();
    expect(msg(await record("ana", g, "ana", "caio"))).toMatch(/mesmo time/);
    expect(msg(await record("ana", g, "ana", "ana"))).toMatch(/próprio gol/);
    expect((await record("ana", g, "ana", "guest")).status).toBe(200);
    const other = await game();
    expect((await POST(`${P}/recordGoal`, { eventId: g.ID, scorerId: g.att.ana, assistantId: other.att.bia }, S.ana)).status).toBe(400);
    // Sem times publicados, qualquer participante serve, e o rascunho não vaza.
    const draft = await game({ teamsPublished: false });
    const res = await record("ana", draft, "ana", "caio");
    expect(res.status).toBe(200);
    expect((await goalRow(res.data.goalId)).team_ID).toBeNull();
    const people = (await GET(`${P}/PostGamePeople?$filter=eventId eq ${draft.ID}`, S.ana)).data.value;
    expect(people.every((p) => p.team_ID === null && p.teamName === null)).toBe(true);
  });

  test("quem pode lançar: próprio, convidado de quem trouxe, organizador e configuração", async () => {
    const g = await game();
    expect((await record("bia", g, "ana")).status).toBe(403);
    expect((await record("bia", g, "guest")).status).toBe(403);
    expect((await record("ana", g, "guest")).status).toBe(200);
    expect((await record("org", g, "caio")).status).toBe(200);
    expect(await notes("caio", "GOAL_UPDATED")).toHaveLength(1);
    expect((await record("admin", g, "ana")).status).toBe(200);
    expect((await record("fora", g, "ana")).status).toBe(404);
    const able = async (who) => (await GET(`${P}/PostGamePeople?$filter=eventId eq ${g.ID}`, S[who])).data.value.filter((p) => p.canRecordFor).map((p) => p.name).sort();
    expect(await able("ana")).toEqual(["Convidado", "ana"]);
    expect(await able("org")).toHaveLength(7);

    await setSettings({ whoRecordsGoals: "PARTICIPANTS" });
    expect((await record("bia", g, "caio")).status).toBe(200);
    await setSettings({ whoRecordsGoals: "ORGANIZER" });
    expect(msg(await record("ana", g, "ana"))).toMatch(/organizador/);
    expect((await record("org", g, "ana")).status).toBe(200);
    expect((await GET(`${P}/PostGames(${g.ID})`, S.ana)).data).toMatchObject({ canRecord: false, recordHint: expect.stringMatching(/organizador/) });
  });

  test("quem faltou não marca nem dá assistência", async () => {
    const g = await game();
    await cds.db.run(UPDATE("futebol.Attendances", g.att.bia).set({ present: false, team_ID: null }));
    expect((await record("ana", g, "ana", "bia")).status).toBe(400);
    expect((await record("bia", g, "bia")).status).toBe(400);
  });

  test("janela da votação: antes de abrir e depois de fechar, só o admin", async () => {
    const closed = await game({ votingOpenUntil: ago(1).toISOString() });
    const res = await record("ana", closed, "ana");
    expect(res.status).toBe(409);
    expect(msg(res)).toMatch(/O prazo para lançar gols terminou/);
    expect((await record("org", closed, "ana")).status).toBe(409);
    expect((await record("admin", closed, "ana")).status).toBe(200);
    const early = await game({ votingOpenUntil: null, status: "OPEN" });
    expect(msg(await record("ana", early, "ana"))).toMatch(/abre junto com a votação/);
    const ended = await game({ votingClosedAt: ago(1).toISOString() });
    expect((await record("ana", ended, "ana")).status).toBe(409);
    await setSettings({ statsEnabled: false });
    expect(msg(await record("admin", closed, "ana"))).toMatch(/desligado/);
  });

  test("votação desligada: a janela conta do início do jogo", () => {
    const s = { statsEnabled: true, votingEnabled: false, votingWindowHours: 48, timeZone: "America/Sao_Paulo" };
    const event = { category: "MATCH", status: "OPEN", eventDate: "2026-12-15", startTime: "20:00:00" };
    const at = (iso) => goalWindow(event, s, new Date(iso).getTime());
    expect(at("2026-12-15T22:59:00Z")).toMatchObject({ open: false, started: false });
    expect(at("2026-12-15T23:01:00Z")).toMatchObject({ open: true, until: "2026-12-17T23:00:00.000Z" });
    expect(at("2026-12-17T23:01:00Z")).toMatchObject({ open: false, started: true });
  });

  test("gol contra: só se ligado, sem artilheiro, e não diz de quem foi", async () => {
    const g = await game();
    expect((await record("ana", g, "ana", null, { ownGoal: true })).status).toBe(409);
    await setSettings({ trackOwnGoals: true });
    expect((await record("ana", g, "ana", "bia", { ownGoal: true })).status).toBe(400);
    const res = await record("ana", g, "ana", null, { ownGoal: true });
    expect(await goalRow(res.data.goalId)).toMatchObject({ scorer_ID: null, ownGoal: true, team_ID: g.t1 });
    const [row] = await list("caio", g);
    expect(row).toMatchObject({ ownGoal: true, scorerName: null, recordedByName: null, teamName: "Time Laranja" });
    expect(JSON.stringify(row)).not.toContain(ids.ana);
  });

  test("acima do limite, espera um admin; o colega não resolve", async () => {
    await setSettings({ maxGoalsPerGame: 2, goalValidation: "TEAMMATE" });
    const g = await game();
    for (let i = 0; i < 2; i++) expect((await record("ana", g, "ana")).data).toMatchObject({ status: "PENDING", needsAdmin: false });
    const third = (await record("ana", g, "ana")).data;
    expect(third).toMatchObject({ status: "PENDING", needsAdmin: true });
    expect(await notes("admin", "GOAL_REVIEW")).toHaveLength(1);
    expect(msg(await act("bia", "confirmGoal", { goalId: third.goalId }))).toMatch(/aprovação de um admin/);
    expect((await act("org", "correctGoal", { goalId: third.goalId, scorerId: g.att.ana, status: "VALID" })).status).toBe(403);
    expect((await act("admin", "correctGoal", { goalId: third.goalId, scorerId: g.att.ana, status: "VALID" })).data.status).toBe("VALID");
  });
});

describe("tirar e confirmar", () => {
  test("tira quem lançou ou marcou, dentro da janela", async () => {
    const g = await game();
    const { goalId } = (await record("ana", g, "ana")).data;
    expect((await act("bia", "removeGoal", { goalId })).status).toBe(409);
    expect((await act("ana", "removeGoal", { goalId })).status).toBe(204);
    expect(await goalRow(goalId)).toBeFalsy();
    const late = (await record("ana", g, "ana")).data.goalId;
    await cds.db.run(UPDATE("futebol.Events", g.ID).set({ votingOpenUntil: ago(1).toISOString() }));
    expect((await act("ana", "removeGoal", { goalId: late })).status).toBe(409);
    expect((await act("admin", "removeGoal", { goalId: late })).status).toBe(204);
  });

  test("validação por colega: outro do mesmo time confirma", async () => {
    await setSettings({ goalValidation: "TEAMMATE" });
    const g = await game();
    const { goalId, status } = (await record("ana", g, "ana", "bia")).data;
    expect(status).toBe("PENDING");
    expect((await act("ana", "confirmGoal", { goalId })).status).toBe(409);
    expect(msg(await act("caio", "confirmGoal", { goalId }))).toMatch(/colega de time/);
    expect((await act("bia", "confirmGoal", { goalId })).data.status).toBe("VALID");
    expect((await act("leo", "confirmGoal", { goalId })).status).toBe(409);
  });

  test("validação pelo admin: espera e avisa; o do próprio admin já vale", async () => {
    await setSettings({ goalValidation: "ADMIN" });
    const g = await game();
    expect((await record("ana", g, "ana")).data).toMatchObject({ status: "PENDING", needsAdmin: true });
    expect(await notes("admin", "GOAL_REVIEW")).toHaveLength(1);
    expect((await record("admin", g, "ana")).data.status).toBe("VALID");
  });
});

describe("contestar e corrigir", () => {
  test("contestado deixa de contar e avisa os envolvidos, sem dizer quem contestou", async () => {
    const g = await game();
    const { goalId } = (await record("ana", g, "ana", "bia")).data;
    expect((await act("caio", "disputeGoal", { goalId, reason: "  " })).status).toBe(400);
    expect((await act("ana", "disputeGoal", { goalId, reason: "x" })).status).toBe(409);
    expect((await act("fora", "disputeGoal", { goalId, reason: "x" })).status).toBe(404);
    expect((await act("caio", "disputeGoal", { goalId, reason: "Foi do leo" })).data.status).toBe("DISPUTED");
    expect((await act("duda", "disputeGoal", { goalId, reason: "x" })).status).toBe(409);
    for (const who of ["ana", "bia"]) {
      const [note] = await notes(who, "GOAL_UPDATED");
      expect(note.text).toMatch(/Foi do leo/);
      expect(note.text).not.toMatch(/caio/);
    }
    expect(await notes("admin", "GOAL_REVIEW")).toHaveLength(1);
    expect(await notes("org", "GOAL_REVIEW")).toHaveLength(1);
    expect((await list("ana", g))[0]).toMatchObject({ status: "DISPUTED", disputeReason: "Foi do leo", disputedByName: null });
    expect((await list("org", g))[0]).toMatchObject({ disputedByName: "caio", canDecide: true });
  });

  test("contestação depois do prazo é recusada", async () => {
    const g = await game();
    const { goalId } = (await record("ana", g, "ana")).data;
    await cds.db.run(UPDATE("futebol.Goals", goalId).set({ createdAt: ago(23.9).toISOString() }));
    expect((await list("caio", g))[0].canDispute).toBe(true);
    await cds.db.run(UPDATE("futebol.Goals", goalId).set({ createdAt: ago(24.1).toISOString() }));
    const res = await act("caio", "disputeGoal", { goalId, reason: "tarde" });
    expect(res.status).toBe(409);
    expect(msg(res)).toMatch(/O prazo para contestar terminou/);
    expect((await goalRow(goalId)).status).toBe("VALID");
  });

  test("correção do admin troca artilheiro e assistência e fica no AuditLog", async () => {
    const g = await game();
    const { goalId } = (await record("ana", g, "ana")).data;
    await act("caio", "disputeGoal", { goalId, reason: "Foi do leo" });
    expect((await act("ana", "correctGoal", { goalId, scorerId: g.att.ana, status: "VALID" })).status).toBe(403);
    expect((await act("admin", "correctGoal", { goalId, scorerId: g.att.leo, assistantId: g.att.caio, status: "VALID" })).status).toBe(400);
    expect((await act("admin", "correctGoal", { goalId, scorerId: g.att.leo, status: "PENDING" })).status).toBe(400);
    const res = await act("admin", "correctGoal", { goalId, scorerId: g.att.leo, assistantId: g.att.bia, status: "VALID" });
    expect(res.data.status).toBe("VALID");
    expect(await goalRow(goalId)).toMatchObject({ scorer_ID: g.att.leo, assistant_ID: g.att.bia, status: "VALID", reviewedBy_ID: ids.admin });
    const log = await cds.db.run(SELECT.one.from("futebol.AuditLog").where({ action: "CORRECT_GOAL", entityKey: goalId }));
    expect(log.createdBy).toBe(ids.admin);
    expect(JSON.parse(log.details)).toMatchObject({ before: { scorer: g.att.ana, status: "DISPUTED" }, after: { scorer: g.att.leo, assistant: g.att.bia, status: "VALID" } });
    expect(await notes("bia", "ASSIST_CREDITED")).toHaveLength(1);
    expect((await notes("caio", "GOAL_UPDATED"))[0].title).toBe("Gol corrigido");
    expect(await notes("leo", "GOAL_UPDATED")).toHaveLength(1);
    // Já decidido: não volta a ser contestado.
    expect(msg(await act("duda", "disputeGoal", { goalId, reason: "de novo" }))).toMatch(/já foi decidido/);
  });

  test("organizador decide o gol dos outros, não o próprio", async () => {
    const g = await game();
    const other = (await record("ana", g, "ana")).data.goalId;
    const own = (await record("org", g, "org")).data.goalId;
    for (const goalId of [other, own]) await act("duda", "disputeGoal", { goalId, reason: "não vi" });
    expect((await act("org", "correctGoal", { goalId: other, status: "REJECTED" })).data.status).toBe("REJECTED");
    expect(msg(await act("org", "correctGoal", { goalId: own, scorerId: g.att.org, status: "VALID" }))).toMatch(/envolvido/);
    // Rejeitado sai da conta, mas continua na lista.
    expect((await list("ana", g))[0]).toMatchObject({ status: "REJECTED", canRemove: false });
  });
});

describe("ver", () => {
  test("quem não foi chamado não lê nada; lastGame traz o último que começou", async () => {
    await cds.db.run(UPDATE("futebol.Events").set({ status: "CANCELLED" }));
    const g = await game();
    await record("ana", g, "ana");
    await game({ eventDate: new Date(Date.now() + 72 * HOUR).toISOString().slice(0, 10), status: "OPEN", votingOpenUntil: null });
    for (const entity of ["PostGames", "PostGamePeople", "GameGoals"]) {
      expect((await GET(`${P}/${entity}`, S.fora)).data.value).toEqual([]);
      expect((await GET(`${P}/${entity}`, S.ana)).data.value.length).toBeGreaterThan(0);
    }
    expect((await GET(`${P}/lastGame()`, S.ana)).data.eventId).toBe(g.ID);
    expect((await GET(`${P}/lastGame()`, S.fora)).data.eventId).toBeNull();
  });
});
