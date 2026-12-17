// Auditoria (issue #44): só leitura, só admin, textos legíveis, filtros e "Sistema".
import { readdirSync, readFileSync } from "node:fs";
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT } = cds.ql;
const A = "/odata/v4/admin";
const ids = { admin: cds.utils.uuid(), ana: cds.utils.uuid(), game: cds.utils.uuid(), type: cds.utils.uuid(), charge: cds.utils.uuid() };
const S = {};

const log = (action, entityName, entityKey, details, createdAt, createdBy = ids.admin) => ({
  ID: cds.utils.uuid(), action, entityName, entityKey, details: details && JSON.stringify(details), createdAt, createdBy,
});

beforeAll(async () => {
  const passwordHash = await bcrypt.hash("senha-certa-123", 4);
  const player = (n, i) => ({ ID: ids[n], fullName: `${n} completo`, email: `${n}@audit.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash, status: "ACTIVE", isAdmin: n === "admin" });
  await cds.db.run(INSERT.into("futebol.Players").entries(["admin", "ana"].map(player)));
  await cds.db.run(INSERT.into("futebol.EventTypes").entries({ ID: ids.type, name: "Futebol", category: "MATCH" }));
  await cds.db.run(INSERT.into("futebol.Events").entries({ ID: ids.game, title: "Terça", eventType_ID: ids.type, eventDate: "2026-12-15", startTime: "20:00:00", status: "OPEN" }));
  await cds.db.run(INSERT.into("futebol.Charges").entries({ ID: ids.charge, player_ID: ids.ana, chargeType: "EXTRA", description: "Colete", amount: 30, dueDate: "2026-12-20", status: "APPROVED" }));
  await cds.db.run(INSERT.into("futebol.AuditLog").entries([
    log("APPROVE_PAYMENT", "Charges", ids.charge, { from: "REPORTED", to: "APPROVED", amount: "30.00" }, "2026-12-10T12:00:00.000Z"),
    log("DEACTIVATE_PLAYER", "Players", ids.ana, { status: { old: "ACTIVE", new: "INACTIVE" } }, "2026-12-11T12:00:00.000Z"),
    log("CLOSE_VOTING", "Events", ids.game, { submitted: 8, voters: 10 }, "2026-12-12T12:00:00.000Z", "anonymous"),
    log("UPDATE_SETTINGS", "Settings", "1", [{ field: "groupedCharges", old: true, new: false }], "2026-12-13T12:00:00.000Z"),
    log("DELETE_EXPENSE", "Expenses", cds.utils.uuid(), { expenseDate: "2026-12-01", description: "Bola nova", amount: 99.9 }, "2026-12-14T12:00:00.000Z"),
    { ...log("CANCEL_EVENT", "Events", cds.utils.uuid(), null, "2026-12-15T12:00:00.000Z"), details: "não é JSON" },
  ]));
  for (const n of ["admin", "ana"]) {
    const res = await axios.post("/odata/v4/auth/login", { email: `${n}@audit.com`, password: "senha-certa-123" });
    S[n] = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  }
});

const read = async (query = "", who = "admin") => (await axios.get(`${A}/AuditEntries?${query}`, S[who]));
const rows = async (filter) => (await read(`$orderby=createdAt desc&$filter=${encodeURIComponent(filter)}`)).data.value;

test("só admin lê, e ninguém cria, altera ou apaga", async () => {
  expect((await read("", "ana")).status).toBe(403);
  const { data } = await read("$top=1");
  const url = `${A}/AuditEntries(${data.value[0].ID})`;
  expect((await axios.post(`${A}/AuditEntries`, { action: "MAKE_ADMIN" }, S.admin)).status).toBe(405);
  expect((await axios.patch(url, { entityKey: "x" }, S.admin)).status).toBe(405);
  expect((await axios.delete(url, S.admin)).status).toBe(405);
});

test("traduz ação, registro e detalhes; details cru não sai do servidor", async () => {
  const byAction = Object.fromEntries((await read()).data.value.map((r) => [r.action, r]));
  expect(byAction.APPROVE_PAYMENT).toMatchObject({ action_text: "Aprovou pagamento", authorName: "admin completo", recordName: "ana completo · Colete" });
  expect(byAction.APPROVE_PAYMENT.detailsText.replace(/\u00a0/g, " ")).toBe("De: Em análise\nPara: Aprovado\nValor: R$ 30,00");
  expect(byAction.DEACTIVATE_PLAYER.detailsText).toBe("Situação: Ativo → Inativo");
  expect(byAction.UPDATE_SETTINGS).toMatchObject({ recordName: "Configurações" });
  expect(byAction.UPDATE_SETTINGS.detailsText).toMatch(/: Ligado → Desligado$/);
  expect(byAction.DELETE_EXPENSE.recordName).toBe("Despesa: Bola nova");
  expect(byAction.DELETE_EXPENSE.detailsText).toContain("Data: 01/12/2026");
  expect(byAction.CANCEL_EVENT.status).toBeUndefined();
  expect(byAction.CANCEL_EVENT.detailsText).toBe("Descrição: não é JSON");
  expect(byAction.APPROVE_PAYMENT).not.toHaveProperty("details");
});

test("o que o job fez aparece como do sistema, e o filtro de quem traz o sistema", async () => {
  const [row] = await rows("authorName eq 'Sistema'");
  expect(row).toMatchObject({ action: "CLOSE_VOTING", recordName: "Terça 15/12/2026", detailsText: "Votaram: 8\nPodiam votar: 10" });
  const authors = (await axios.get(`${A}/AuditAuthors?$orderby=authorName`, S.admin)).data.value;
  expect(authors.map((a) => a.authorName).sort()).toEqual(["Sistema", "admin completo"]);
});

test("ação, quem e período combinam", async () => {
  const period = "createdAt ge 2026-12-11T00:00:00Z and createdAt le 2026-12-14T23:59:59Z";
  expect((await rows(period)).map((r) => r.action)).toEqual(["DELETE_EXPENSE", "UPDATE_SETTINGS", "CLOSE_VOTING", "DEACTIVATE_PLAYER"]);
  expect((await rows(`${period} and authorName eq 'admin completo' and (action eq 'UPDATE_SETTINGS' or action eq 'CLOSE_VOTING')`)).map((r) => r.action)).toEqual(["UPDATE_SETTINGS"]);
});

test("OData V2 com $select, como a tela pede, traz os textos e a contagem", async () => {
  const res = await axios.get("/odata/v2/admin/AuditEntries?$select=createdAt,action,action_text,detailsText&$top=2&$inlinecount=allpages&$orderby=createdAt desc&$format=json", S.admin);
  expect(res.status).toBe(200);
  expect(res.data.d.__count).toBe("6");
  expect(res.data.d.results).toHaveLength(2);
  expect(res.data.d.results[1].detailsText).toContain("Bola nova");
});

test("toda ação gravada no código tem texto", () => {
  const known = Object.values(cds.model.definitions["futebol.AuditActions"].enum);
  const codes = Object.keys(cds.model.definitions["futebol.AuditActions"].enum);
  expect(known.every((e) => e["@title"])).toBe(true);
  const dir = new URL("../srv/lib/", import.meta.url);
  const used = readdirSync(dir).flatMap((f) => [
    ...readFileSync(new URL(f, dir), "utf8").matchAll(/(?:audit\(|auditCover\(req, event\.ID, |action: |(?:CREATE|UPDATE|DELETE|approve|reject|cancel): )'([A-Z]+(?:_[A-Z]+)+)'/g),
  ].map((m) => m[1]));
  expect(used.length).toBeGreaterThan(30);
  const notices = Object.keys(cds.model.definitions["futebol.NotificationTypes"].enum); // outro tipo de código, no mesmo formato
  expect([...new Set(used)].filter((c) => !codes.includes(c) && !notices.includes(c))).toEqual([]);
});
