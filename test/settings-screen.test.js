// Tela de Configurações (issue #34): todo parâmetro num grupo, restaurar padrões,
// histórico legível, restrições do sorteio e identidade do grupo.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { groupsOf } from "../srv/lib/settings-screen.js";
import { insertPlayers } from "./support/members.js";
import { APP_BRAND } from "../srv/lib/branding.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT } = cds.ql;
const A = "/odata/v4/admin";
const ids = { admin: cds.utils.uuid(), ana: cds.utils.uuid(), bia: cds.utils.uuid() };
const S = {};

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(Object.entries(ids).map(([n, ID], i) => ({
    ID, fullName: `${n} completo`, email: `${n}@cfg.com`, cpf: String(i + 1), birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE", isAdmin: n === "admin",
  })));
  for (const n of ["admin", "ana"]) {
    const res = await axios.post("/odata/v4/auth/login", { email: `${n}@cfg.com`, password: "senha-certa-123" });
    S[n] = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  }
});

test("todo parâmetro do Settings está em um grupo, com rótulo", () => {
  const { Settings } = cds.services.AdminService.entities;
  const grouped = Object.values(groupsOf(Settings)).flat();
  const skip = new Set(["ID", "group", "group_ID", "logo", "logoMimeType", "createdAt", "createdBy", "modifiedAt", "modifiedBy"]);
  const all = Object.values(cds.model.definitions["futebol.Settings"].elements).filter((e) => !skip.has(e.name) && !e.isAssociation).map((e) => e.name);
  expect([...grouped].sort()).toEqual([...all].sort());
  expect(Object.keys(groupsOf(Settings))).toHaveLength(14);
  expect(grouped.filter((f) => !Settings.elements[f]["@title"])).toEqual([]);
});

test("o metadata V2 entrega os grupos na ordem, com nome", async () => {
  const xml = (await GET("/odata/v2/admin/$metadata", S.admin)).data;
  expect([...xml.matchAll(/Qualifier="(\w+)">\s*<Record Type="UI.FieldGroupType">\s*<PropertyValue Property="Label" String="([^"]+)"/g)].map((m) => m[2])).toEqual([
    "Geral", "Tipos de evento", "Agenda automática", "Presença", "Convidados", "Financeiro", "Inadimplência", "Faltas", "Votação",
    "Dia do jogo e sorteio", "Artilharia e assistências", "Notificações", "Segurança", "Privacidade",
  ]);
});

test("restaurar padrões muda só o grupo e fica no histórico", async () => {
  await PATCH(`${A}/Settings(1)`, { monthlyFee: 80, dueDay: 5, requireReceipt: false, quietHoursStart: "22:30:00", whoDraws: "ADMIN", termsVersion: 3 }, S.admin);
  const res = await POST(`${A}/restoreDefaults`, { groupName: "Finance" }, S.admin);
  expect(res.data.value).toBe(2);
  const s = (await GET(`${A}/Settings(1)`, S.admin)).data;
  expect(s).toMatchObject({ dueDay: 10, requireReceipt: true, quietHoursStart: "22:30:00", whoDraws_text: "Só administradores" });
  expect(Number(s.monthlyFee)).toBe(80); // valor do grupo, sem padrão
  expect((await POST(`${A}/restoreDefaults`, { groupName: "Privacy" }, S.admin)).data.value).toBe(0);
  expect((await POST(`${A}/restoreDefaults`, { groupName: "xyz" }, S.admin)).status).toBe(400);
  expect((await POST(`${A}/restoreDefaults`, { groupName: "Finance" }, S.ana)).status).toBe(403);

  const history = (await GET(`${A}/SettingsHistory?$count=true`, S.admin)).data;
  expect(history["@odata.count"]).toBe(8);
  const of = (p, v) => history.value.find((h) => h.parameter === p && h.newValue === v);
  expect(of("Exigir comprovante", "Ligado")).toMatchObject({ changedBy: "admin completo", oldValue: "Desligado" });
  expect(of("Mensalidade", "80,00").oldValue).toBe("—");
  expect(of("Horário silencioso: início", "22:30").oldValue).toBe("23:00");
  expect(of("Quem sorteia os times", "Só administradores").oldValue).toBe("Administradores e organizador do dia");
});

test("restrições do sorteio", async () => {
  const create = (data) => POST(`${A}/DrawConstraints`, data, S.admin);
  const ok = await create({ playerA_ID: ids.ana, playerB_ID: ids.bia, constraintType: "APART" });
  expect([ok.status, ok.data.active]).toEqual([201, true]);
  expect((await create({ playerA_ID: ids.bia, playerB_ID: ids.ana, constraintType: "TOGETHER" })).status).toBe(409);
  expect((await create({ playerA_ID: ids.ana, playerB_ID: ids.ana, constraintType: "APART" })).status).toBe(400);
  expect((await create({ playerA_ID: ids.ana, constraintType: "APART" })).status).toBe(400);
  expect((await create({ playerA_ID: ids.ana, playerB_ID: ids.admin, constraintType: "X" })).status).toBe(400);
  const row = (await GET(`${A}/DrawConstraints`, S.admin)).data.value[0];
  expect(row).toMatchObject({ playerAName: "ana completo", playerBName: "bia completo", constraintType_text: "Em times separados" });
  expect((await PATCH(`${A}/DrawConstraints(${row.ID})`, { active: false }, S.admin)).status).toBe(200);
});

// Multi-grupo (#50): sem sessão (tela de login), a marca é a do app; logado, a do grupo.
test("identidade: marca do app sem sessão, do grupo com sessão; logo só de admin e só imagem", async () => {
  await PATCH(`${A}/Settings(1)`, { groupName: "Pelada FC", accentColor: "#AA3300" }, S.admin);
  expect(APP_BRAND.groupName).toBe("Dez ou Dois"); // nome do app, não o de um grupo
  expect((await axios.get("/branding")).data).toEqual({ ...APP_BRAND, hasLogo: false });
  expect((await axios.get("/branding", S.ana)).data).toEqual({ groupName: "Pelada FC", accentColor: "#AA3300", hasLogo: false });
  expect((await axios.get("/branding/logo", S.ana)).status).toBe(404);
  const png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from("x")]);
  const put = (who, type, body = png) => axios.put("/branding/logo", body, { headers: { ...S[who]?.headers, "content-type": type } });
  expect((await put(null, "image/png")).status).toBe(401);
  expect((await put("ana", "image/png")).status).toBe(403);
  expect((await put("admin", "application/pdf", Buffer.from("%PDF-1"))).status).toBe(415);
  expect((await put("admin", "image/png")).status).toBe(204);
  expect((await axios.get("/branding", S.ana)).data.hasLogo).toBe(true);
  expect((await axios.get("/branding/logo", S.ana)).headers["content-type"]).toBe("image/png");
  expect((await axios.get("/branding/logo")).status).toBe(404); // sem sessão: o app não tem logo
  expect((await axios.delete("/branding/logo", S.admin)).status).toBe(204);
  expect((await axios.get("/branding", S.ana)).data.hasLogo).toBe(false);
  const logs = await cds.db.run(SELECT.from("futebol.AuditLog").where({ action: "UPDATE_SETTINGS" }));
  expect(logs.filter((l) => l.details.includes('"logo"'))).toHaveLength(2);
});
