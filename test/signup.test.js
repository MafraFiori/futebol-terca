// Criar conta e criar grupo (multi-grupo, #50; seção 11.5): cadastro com
// confirmação do e-mail, sem revelar quem já tem conta, e grupo novo com quem
// criou como admin. MAIL_PROVIDER=console: o link é lido da outbox do mailer.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { outbox } from "../srv/lib/mailer.js";
import { forGroup } from "../srv/lib/group-scope.js";
import { MAX_OWNED_GROUPS } from "../srv/lib/account-policy.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
delete process.env.MAIL_PROVIDER;
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT, UPDATE } = cds.ql;
const PASSWORD = "minha-senha-123";
// CPFs válidos (dígitos verificadores certos).
const CPF = { lia: "529.982.247-25", velho: "11144477735", outro: "39053344705", mais: "16899535009" };
const lia = { fullName: "Lia Martins", email: "lia@x.com", cpf: CPF.lia, birthDate: "1995-03-10", password: PASSWORD, lgpdAccepted: true };

beforeAll(async () => {
  // Quem já tem conta (confirmada): veterano@x.com, com o CPF "velho".
  await insertPlayers({ fullName: "Veterano", email: "veterano@x.com", cpf: CPF.velho, birthDate: "1980-01-01", status: "ACTIVE", passwordHash: await bcrypt.hash(PASSWORD, 4) });
});
beforeEach(() => (outbox.length = 0));

const signUp = (data) => POST("/odata/v4/auth/signUp", data);
const login = (email, password = PASSWORD) => POST("/odata/v4/auth/login", { email, password });
const cookieOf = (res) => {
  const cookie = [res.headers["set-cookie"] ?? []].flat().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return cookie && { headers: { cookie: cookie.split(";")[0] } };
};
async function waitForMail(timeout = 1000) {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (outbox.length) return outbox[0];
  }
}
const tokenFrom = (mail) => /#\/confirmar-email\/([\w-]+)/.exec(mail.html)[1];
const targets = (res) => [res.data.error, ...(res.data.error.details ?? [])].map((e) => e.target).filter(Boolean).sort();

describe("criar conta", () => {
  test("dados inválidos: 400 em cada campo, sem conta e sem e-mail", async () => {
    const res = await signUp({ fullName: "A", email: "x", cpf: "123", birthDate: "2999-01-01", password: "curta", lgpdAccepted: false });
    expect(res.status).toBe(400);
    expect(targets(res)).toEqual(["birthDate", "cpf", "email", "fullName", "lgpdAccepted", "password"]);
    expect(await waitForMail(200)).toBeUndefined();
  });

  test("cadastro novo: e-mail com o link; sem confirmar, não entra; o link confirma e já abre a sessão, sem grupo", async () => {
    const res = await signUp({ ...lia, email: " Lia@X.com " });
    expect(res.status).toBeLessThan(300);
    const mail = await waitForMail();
    expect(mail.to).toBe("lia@x.com");
    expect(mail.subject).toMatch(/Confirme o seu e-mail/);

    const account = await SELECT.one.from("futebol.Accounts").where({ email: "lia@x.com" });
    expect(account).toMatchObject({ fullName: "Lia Martins", cpf: "52998224725", emailVerifiedAt: null });
    expect(account.lgpdAcceptedAt).toBeTruthy();

    const before = await login("lia@x.com");
    expect(before.status).toBe(403);
    expect(before.data.error.message).toMatch(/Confirme o seu e-mail/);
    expect((await login("lia@x.com", "senha-errada-1")).status).toBe(401); // senha errada não revela nada

    const verified = await POST("/odata/v4/auth/verifyEmail", { token: tokenFrom(mail) });
    expect(verified.status).toBe(200);
    expect(verified.data).toMatchObject({ hasGroup: false, isAdmin: false });
    const me = await GET("/auth/me", cookieOf(verified));
    expect(me.data).toMatchObject({ hasGroup: false, fullName: "Lia Martins" });
    expect((await POST("/odata/v4/auth/verifyEmail", { token: tokenFrom(mail) })).status).toBe(400); // uma vez só
    expect((await login("lia@x.com")).status).toBe(200);
  });

  test("e-mail ou CPF de conta confirmada: mesma resposta, sem e-mail e sem mexer na conta", async () => {
    const reference = await signUp({ ...lia, email: "nova@x.com", cpf: CPF.outro });
    await waitForMail();
    outbox.length = 0;
    for (const data of [
      { ...lia, email: "veterano@x.com", cpf: CPF.mais }, // e-mail já usado
      { ...lia, email: "outra@x.com", cpf: CPF.velho }, // CPF já usado
    ]) {
      const res = await signUp(data);
      expect(res.status).toBe(reference.status);
      expect(res.data).toEqual(reference.data);
    }
    expect(await waitForMail(200)).toBeUndefined();
    expect((await SELECT.one.from("futebol.Accounts").where({ email: "veterano@x.com" })).fullName).toBe("Veterano");
    expect(await SELECT.one.from("futebol.Accounts").where({ email: "outra@x.com" })).toBeUndefined();
  });

  test("cadastro sem confirmar pode ser refeito: vale o último, e quem confirma é o dono do e-mail", async () => {
    await signUp({ ...lia, email: "refaz@x.com", cpf: CPF.mais, fullName: "Primeira Vez" });
    const first = await waitForMail();
    // Depois do intervalo mínimo, refaz com outro nome e outra senha.
    await UPDATE("futebol.EmailVerifications").set({ expiresAt: new Date(Date.now() + 60_000).toISOString() });
    outbox.length = 0;
    await signUp({ ...lia, email: "refaz@x.com", cpf: CPF.mais, fullName: "Segunda Vez", password: "outra-senha-456" });
    const second = await waitForMail();
    expect((await POST("/odata/v4/auth/verifyEmail", { token: tokenFrom(first) })).status).toBe(400); // o link antigo caiu
    expect((await POST("/odata/v4/auth/verifyEmail", { token: tokenFrom(second) })).status).toBe(200);
    expect((await SELECT.one.from("futebol.Accounts").where({ email: "refaz@x.com" })).fullName).toBe("Segunda Vez");
    expect((await login("refaz@x.com", "outra-senha-456")).status).toBe(200);
  });
});

describe("criar grupo", () => {
  let session;
  beforeAll(async () => {
    outbox.length = 0; // o beforeEach não roda antes do beforeAll
    await signUp({ ...lia, email: "dona@x.com", cpf: "71428793860", fullName: "Dona do Grupo" });
    session = cookieOf(await POST("/odata/v4/auth/verifyEmail", { token: tokenFrom(await waitForMail()) }));
  });

  test("dados inválidos: 400", async () => {
    const res = await POST("/odata/v4/account/createGroup", { name: "x", defaultWeekday: 9, defaultTime: "25:00", timeZone: "Lua/Base" }, session);
    expect(res.status).toBe(400);
    expect(targets(res)).toEqual(["defaultTime", "defaultWeekday", "name", "timeZone"]);
  });

  test("cria o grupo pronto para usar, com quem criou como admin, e a sessão já entra nele", async () => {
    const res = await POST("/odata/v4/account/createGroup", { name: "Racha de Quarta", defaultWeekday: 3, defaultTime: "19:30", timeZone: "America/Manaus" }, session);
    expect(res.status).toBe(200);
    const { groupId } = res.data;
    const inGroup = cookieOf(res);

    const me = (await GET("/auth/me", inGroup)).data;
    expect(me).toMatchObject({ hasGroup: true, isAdmin: true, groupId, groupName: "Racha de Quarta", fullName: "Dona do Grupo" });

    // Configurações com o que foi escolhido, tipos de evento e avisos padrão.
    const settings = (await GET("/odata/v4/admin/Settings(1)?$select=groupName,defaultWeekday,defaultTime,timeZone", inGroup)).data;
    expect(settings).toMatchObject({ groupName: "Racha de Quarta", defaultWeekday: 3, defaultTime: "19:30:00", timeZone: "America/Manaus" });
    expect((await GET("/odata/v4/admin/EventTypes?$select=name", inGroup)).data.value.length).toBeGreaterThanOrEqual(3);
    expect((await GET("/odata/v4/admin/NotificationRules", inGroup)).data.value.length).toBeGreaterThan(0);

    // A lista de jogadores do grupo tem só ela, ativa e admin.
    const players = (await GET("/odata/v4/admin/Players?$select=fullName,status,isAdmin,email", inGroup)).data.value;
    expect(players).toEqual([expect.objectContaining({ fullName: "Dona do Grupo", status: "ACTIVE", isAdmin: true, email: "dona@x.com" })]);
    const group = await SELECT.one.from("futebol.Groups", groupId);
    expect(group.owner_ID).toBe((await SELECT.one.from("futebol.Accounts").where({ email: "dona@x.com" })).ID);
    expect(await forGroup(groupId, () => SELECT.one.from("futebol.Settings").columns("groupName"))).toEqual({ groupName: "Racha de Quarta" });
  });

  test(`limite de ${MAX_OWNED_GROUPS} grupos criados por conta`, async () => {
    const owner = (await SELECT.one.from("futebol.Accounts").where({ email: "dona@x.com" })).ID;
    const owned = (await SELECT.one.from("futebol.Groups").columns("count(1) as n").where({ owner_ID: owner })).n;
    for (let i = Number(owned); i < MAX_OWNED_GROUPS; i++) {
      expect((await POST("/odata/v4/account/createGroup", { name: `Grupo ${i}` }, session)).status).toBe(200);
    }
    const res = await POST("/odata/v4/account/createGroup", { name: "Um a mais" }, session);
    expect(res.status).toBe(409);
  });

  test("sem sessão: 401", async () => {
    expect((await POST("/odata/v4/account/createGroup", { name: "Sem dono" })).status).toBe(401);
  });
});
