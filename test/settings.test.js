// Central de Configurações (issue #11; seção 7.0): padrões do seed, settings.get
// com cache, validações do AdminService, histórico no AuditLog e PublicSettings.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import * as settings from "../srv/lib/settings.js";
import { seedSettings } from "../srv/lib/seed.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT, INSERT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const ids = { admin: cds.utils.uuid(), ana: cds.utils.uuid(), caio: cds.utils.uuid() };
const pix = { active: cds.utils.uuid(), inactive: cds.utils.uuid() };
const SETTINGS = "/odata/v4/admin/Settings(1)";

let admin, player;

beforeAll(async () => {
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash: await bcrypt.hash(PASSWORD, 4) };
  await cds.db.run(
    INSERT.into("futebol.Players").entries(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", isAdmin: true },
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "2" },
      { ...base, ID: ids.caio, fullName: "Caio", email: "caio@x.com", cpf: "3" },
    ),
  );
  await cds.db.run(
    INSERT.into("futebol.PixKeys").entries(
      { ID: pix.active, description: "Mensalidade", keyType: "EMAIL", keyValue: "pix@x.com", active: true },
      { ID: pix.inactive, description: "Antiga", keyType: "EMAIL", keyValue: "velha@x.com", active: false },
    ),
  );
  admin = await loginAs("admin@x.com");
  player = await loginAs("ana@x.com");
});

async function loginAs(email, password = PASSWORD) {
  const res = await POST("/odata/v4/auth/login", { email, password });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return cookie ? { headers: { cookie: cookie.split(";")[0] } } : res;
}

const targets = (res) => [res.data.error, ...(res.data.error.details ?? [])].map((e) => e.target).filter(Boolean);

describe("padrões e seed", () => {
  test("o seed cria a linha ID = 1 com os padrões da seção 7.0", async () => {
    const row = await cds.db.run(SELECT.one.from("futebol.Settings", 1));
    expect(row).toMatchObject({
      groupName: "Futebol de Terça",
      accentColor: "#1B8A3A",
      defaultWeekday: 2,
      defaultTime: "20:00:00",
      defaultOutfieldSlots: 14,
      defaultGoalkeeperSlots: 2,
      confirmationDeadlineHours: 4,
      dueDay: 10,
      blockDelinquent: false,
      lateFee: false,
      trackAbsences: false,
      drawMode: "BALANCED",
      outfieldPlayersPerTeam: 6,
      maxLoginAttempts: 5,
      resetValidityMinutes: 30,
      minPasswordLength: 8,
      termsVersion: 1,
    });
    expect(row.monthlyFee).toBeNull(); // "a definir"
    // A data do banco é do app, não do grupo (#48).
    const info = await cds.db.run(SELECT.one.from("futebol.SystemInfo", 1));
    expect(info.dbCreatedAt).toBe(new Date().toISOString().slice(0, 10));
  });

  test("settings.get devolve o parâmetro, com Decimal como número", async () => {
    expect(await settings.get("dueDay")).toBe(10);
    expect(await settings.get("blockMinAmount")).toBe(0.01);
    await expect(settings.get("naoExiste")).rejects.toThrow("Parâmetro desconhecido");
  });

  test("o seed completa campo com padrão que ficou vazio e não mexe no resto", async () => {
    await cds.db.run(UPDATE("futebol.Settings", 1).with({ dueDay: null, groupName: "Pelada" }));
    await seedSettings(cds.db);
    const row = await cds.db.run(SELECT.one.from("futebol.Settings", 1).columns("dueDay", "groupName"));
    expect(row).toEqual({ dueDay: 10, groupName: "Pelada" });
    await cds.db.run(UPDATE("futebol.Settings", 1).with({ groupName: "Futebol de Terça" }));
  });
});

describe("edição pelo admin", () => {
  test("só admin edita; jogador recebe 403", async () => {
    expect((await PATCH(SETTINGS, { dueDay: 5 }, player)).status).toBe(403);
  });

  test("não dá para criar nem apagar a linha", async () => {
    expect((await POST("/odata/v4/admin/Settings", { ID: 2 }, admin)).status).toBe(405);
    expect((await DELETE(SETTINGS, admin)).status).toBe(405);
  });

  test("faixa inválida: vencimento fora de 1 a 28", async () => {
    const res = await PATCH(SETTINGS, { dueDay: 29 }, admin);
    expect(res.status).toBe(400);
    expect(targets(res)).toContain("dueDay");
  });

  test("valor fora da lista e cor em formato errado", async () => {
    expect((await PATCH(SETTINGS, { whoDraws: "QUALQUER" }, admin)).status).toBe(400);
    expect((await PATCH(SETTINGS, { accentColor: "verde" }, admin)).status).toBe(400);
  });

  test("campo com padrão não pode ficar vazio", async () => {
    const res = await PATCH(SETTINGS, { blockGraceDays: null }, admin);
    expect(res.status).toBe(400);
    expect(targets(res)).toContain("blockGraceDays");
  });

  test("dependências: multa ligada exige tipo e valor; times fixos exigem o número", async () => {
    const fee = await PATCH(SETTINGS, { lateFee: true }, admin);
    expect(fee.status).toBe(400);
    expect(targets(fee)).toEqual(expect.arrayContaining(["lateFeeType", "lateFeeAmount"]));

    const teams = await PATCH(SETTINGS, { autoTeamCount: false }, admin);
    expect(teams.status).toBe(400);
    expect(targets(teams)).toContain("fixedTeamCount");

    const ok = await PATCH(SETTINGS, { lateFee: true, lateFeeType: "P", lateFeeAmount: 2 }, admin);
    expect(ok.status).toBe(200);
    await PATCH(SETTINGS, { lateFee: false }, admin);
  });

  test("chave PIX precisa estar ativa", async () => {
    const inactive = await PATCH(SETTINGS, { monthlyFeePix_ID: pix.inactive }, admin);
    expect(inactive.status).toBe(400);
    expect(targets(inactive)).toContain("monthlyFeePix_ID");
    expect((await PATCH(SETTINGS, { monthlyFeePix_ID: pix.active }, admin)).status).toBe(200);
  });

  test("a versão dos termos não volta", async () => {
    expect((await PATCH(SETTINGS, { termsVersion: 2 }, admin)).status).toBe(200);
    expect((await PATCH(SETTINGS, { termsVersion: 1 }, admin)).status).toBe(400);
  });

  test("cada alteração vai para o AuditLog com valor antigo e novo", async () => {
    expect((await PATCH(SETTINGS, { dueDay: 15, monthlyFee: 80, groupName: "Futebol de Terça" }, admin)).status).toBe(200);
    const [log] = await cds.db.run(
      SELECT.from("futebol.AuditLog").where({ action: "UPDATE_SETTINGS" }).orderBy("createdAt desc").limit(1),
    );
    expect(log).toMatchObject({ entityName: "Settings", entityKey: "1", createdBy: ids.admin });
    // groupName não mudou de verdade, então não entra.
    expect(JSON.parse(log.details)).toEqual([
      { field: "dueDay", old: 10, new: 15 },
      { field: "monthlyFee", old: null, new: 80 },
    ]);
    expect(await settings.get("dueDay")).toBe(15);
  });

  test("pelo OData V2 (o app usa V2): Decimal chega como texto e é gravado", async () => {
    const res = await axios.request({
      method: "MERGE",
      url: "/odata/v2/admin/Settings(1)",
      data: { blockMinAmount: "5.00" },
      headers: { ...admin.headers, "content-type": "application/json" },
    });
    expect([200, 204]).toContain(res.status);
    expect(await settings.get("blockMinAmount")).toBe(5);
  });
});

describe("vale sem reiniciar o servidor", () => {
  test("baixar o limite de tentativas bloqueia o login na hora", async () => {
    expect(await settings.get("maxLoginAttempts")).toBe(5); // já em cache
    expect((await PATCH(SETTINGS, { maxLoginAttempts: 3 }, admin)).status).toBe(200);

    expect((await loginAs("caio@x.com", "errada")).status).toBe(401);
    expect((await loginAs("caio@x.com", "errada")).status).toBe(401);
    expect((await loginAs("caio@x.com", "errada")).status).toBe(429);

    await PATCH(SETTINGS, { maxLoginAttempts: 5 }, admin);
  });

  test("a duração do cookie de sessão segue sessionDays", async () => {
    expect((await PATCH(SETTINGS, { sessionDays: 1 }, admin)).status).toBe(200);
    const res = await POST("/odata/v4/auth/login", { email: "ana@x.com", password: PASSWORD });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c.startsWith(`${COOKIE_NAME}=`));
    expect(cookie).toMatch(/Max-Age=86400/);
    await PATCH(SETTINGS, { sessionDays: 7 }, admin);
  });

  test("gravação direta no banco também limpa o cache", async () => {
    await settings.get("weeksAhead");
    await cds.db.run(UPDATE("futebol.Settings", 1).with({ weeksAhead: 4 }));
    expect(await settings.get("weeksAhead")).toBe(4);
  });
});

describe("PublicSettings no app do jogador", () => {
  test("o jogador lê as regras, sem os parâmetros de segurança", async () => {
    const res = await GET("/odata/v2/player/PublicSettings(1)", player);
    expect(res.status).toBe(200);
    expect(res.data.d).toMatchObject({ confirmationDeadlineHours: 4, maxGuestsPerPlayer: 2, blockDelinquent: false });
    expect(res.data.d).not.toHaveProperty("maxLoginAttempts");
    expect(res.data.d).not.toHaveProperty("monthlyFeePix_ID");
  });

  test("é somente leitura", async () => {
    const res = await PATCH("/odata/v4/player/PublicSettings(1)", { dueDay: 1 }, player);
    expect(res.status).toBe(405);
  });
});
