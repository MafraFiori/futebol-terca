// Jobs, e-mails e marca por grupo (multi-grupo, #53; seção 11.5).
//
// Terça (grupo de teste, o primeiro): Tereza é a admin. Quinta: Quintino é o
// admin, e é ele quem administra o app (APP_OWNER_EMAIL).
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { invalidate } from "../srv/lib/settings.js";
import { tick } from "../srv/lib/jobs.js";
import { dbInfo } from "../srv/lib/db-expiry.js";
import { allGroups, forGroup, TEST_GROUP } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const ADMIN = "/odata/v4/admin";
const id = () => cds.utils.uuid();
const ids = { tereza: id(), quintino: id() };
const YEAR = new Date().getUTCFullYear() + 1;
const at = (md, time) => new Date(`${YEAR}-${md}T${time}:00-03:00`);
let quinta;

const login = async (email) => {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
};
// Quem recebeu (sem repetir: cada marco do aviso cria uma notificação).
const expiringNotes = async () => {
  const rows = await allGroups(() => SELECT.from("futebol.Notifications").columns("player_ID", "group_ID").where({ type: "DB_EXPIRING" }));
  return [...new Map(rows.map((r) => [`${r.player_ID}|${r.group_ID}`, r])).values()];
};

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash, isAdmin: true };
  await insertPlayers({ ...base, ID: ids.tereza, fullName: "Tereza", email: "tereza@x.com", cpf: "1" });
  quinta = await createGroup({ name: "Pelada de Quinta" });
  await forGroup(quinta, () => insertPlayers({ ...base, ID: ids.quintino, fullName: "Quintino", email: "quintino@x.com", cpf: "2" }));
});

afterEach(() => {
  delete process.env.APP_OWNER_EMAIL;
  invalidate();
});

test("o tick roda cada job em cada grupo ativo, com o registro do grupo", async () => {
  await tick(at("03-10", "09:00"));
  const runs = await allGroups(() => SELECT.from("futebol.JobRuns").columns("group_ID", "job").where({ job: "aplicarMultas" }));
  expect(new Set(runs.map((r) => r.group_ID))).toEqual(new Set([TEST_GROUP, quinta]));
});

test("sem APP_OWNER_EMAIL: o aviso de expiração vai para os admins do primeiro grupo", async () => {
  await cds.db.run(UPDATE("futebol.SystemInfo", 1).set({ dbCreatedAt: `${YEAR}-03-01` }));
  expect((await dbInfo(TEST_GROUP)).owner).toBe(true);
  expect((await dbInfo(quinta)).owner).toBe(false);
  await tick(at("03-21", "09:00"));
  expect(await expiringNotes()).toEqual([{ player_ID: ids.tereza, group_ID: TEST_GROUP }]);
});

test("com APP_OWNER_EMAIL: só quem administra o app recebe e vê o banner, no grupo em que é admin", async () => {
  process.env.APP_OWNER_EMAIL = " Quintino@X.com ";
  expect(await dbInfo(quinta)).toMatchObject({ owner: true, ownerMember: ids.quintino });
  expect((await dbInfo(TEST_GROUP)).owner).toBe(false);

  await tick(at("03-24", "09:00")); // dia 23: o próximo marco
  const notes = await expiringNotes();
  expect(notes.filter((n) => n.group_ID === quinta)).toEqual([{ player_ID: ids.quintino, group_ID: quinta }]);

  // Banner do painel: o banco tem ~mais de 20 dias.
  await cds.db.run(UPDATE("futebol.SystemInfo", 1).set({ dbCreatedAt: new Date(Date.now() - 25 * 86400_000).toISOString().slice(0, 10) }));
  const kpis = async (email) => (await GET(`${ADMIN}/DashboardKpis(1)`, await login(email))).data;
  expect((await kpis("quintino@x.com")).dbDaysLeft).not.toBeNull();
  expect((await kpis("tereza@x.com")).dbDaysLeft).toBeNull();
});

test("APP_OWNER_EMAIL que não é admin de nenhum grupo: volta ao primeiro grupo", async () => {
  process.env.APP_OWNER_EMAIL = "ninguem@x.com";
  expect(await dbInfo(TEST_GROUP)).toMatchObject({ owner: true, ownerMember: null });
});

test("um nome só: mudar o nome na Central muda o de Meus grupos; restaurar padrões não renomeia", async () => {
  const quintino = await login("quintino@x.com");
  expect((await PATCH(`${ADMIN}/Settings(1)`, { groupName: "Quinta dos Amigos" }, quintino)).status).toBe(200);
  const group = await allGroups(() => SELECT.one.from("futebol.Groups", quinta).columns("name"));
  expect(group.name).toBe("Quinta dos Amigos");
  const mine = await GET("/odata/v4/account/myGroups()", quintino);
  expect(mine.data.value.map((g) => g.name)).toEqual(["Quinta dos Amigos"]);

  expect((await POST(`${ADMIN}/restoreDefaults`, { groupName: "General" }, quintino)).status).toBe(200);
  invalidate();
  const s = await forGroup(quinta, () => SELECT.one.from("futebol.Settings").columns("groupName"));
  expect(s.groupName).toBe("Quinta dos Amigos");
});

test("e-mails do grupo levam o nome do grupo", async () => {
  const { invitation } = await import("../srv/lib/mail-templates.js");
  const settings = await import("../srv/lib/settings.js");
  const mail = await forGroup(quinta, async () => invitation({ name: "Zé", link: "http://x", days: 7, groupName: await settings.get("groupName") }));
  expect(mail.subject).toContain("Quinta dos Amigos");
});
