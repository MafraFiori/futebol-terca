// A pessoa corrige os dados da própria conta pelo perfil (#55; decisão M6).
// Ana está na Terça (grupo de teste) e na Quinta; Bia só na Terça.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { outbox } from "../srv/lib/mailer.js";
import { allGroups, forGroup } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT, UPDATE } = cds.ql;
const PASSWORD = "senha-certa-123";
const ACCOUNT = "/odata/v4/account";
const id = () => cds.utils.uuid();
const ids = { ana: id(), anaQuinta: id(), bia: id() };
const CPF = { ana: "52998224725", bia: "11144477735", novo: "39053344705" };
let quinta;

const cookieOf = (res) => {
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return cookie ? { headers: { cookie: cookie.split(";")[0] } } : null;
};
const login = async (email) => cookieOf(await POST("/odata/v4/auth/login", { email, password: PASSWORD }));
const members = () => allGroups(() => SELECT.from("futebol.Players").columns("ID", "fullName", "email", "cpf", "birthDate").where({ ID: { in: [ids.ana, ids.anaQuinta] } }));
const anaAccount = async () => SELECT.one.from("futebol.Accounts").where({ ID: (await allGroups(() => SELECT.one.from("futebol.Players", ids.ana).columns("account_ID"))).account_ID });
const settle = () => new Promise((r) => setTimeout(r, 50)); // e-mails saem depois da resposta
const tokenFrom = (mail) => mail.html.match(/confirmar-email\/([\w-]+)/)[1];

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash };
  await insertPlayers(
    { ...base, ID: ids.ana, fullName: "Ana Sousa", email: "ana@x.com", cpf: CPF.ana },
    { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: CPF.bia },
  );
  quinta = await createGroup({ name: "Pelada de Quinta" });
  await forGroup(quinta, () => insertPlayers({ ...base, ID: ids.anaQuinta, fullName: "Ana Sousa", email: "ana@x.com", cpf: CPF.ana }));
});

beforeEach(() => (outbox.length = 0));

describe("nome, nascimento e CPF", () => {
  test("senha errada ou dado inválido: nada muda", async () => {
    const ana = await login("ana@x.com");
    expect((await POST(`${ACCOUNT}/updateAccount`, { fullName: "Ana Souza", password: "errada" }, ana)).status).toBe(400);
    expect((await POST(`${ACCOUNT}/updateAccount`, { cpf: "123", password: PASSWORD }, ana)).status).toBe(400);
    expect((await POST(`${ACCOUNT}/updateAccount`, { birthDate: "2999-01-01", password: PASSWORD }, ana)).status).toBe(400);
    expect((await members()).every((m) => m.fullName === "Ana Sousa")).toBe(true);
  });

  test("CPF de outra conta: 409", async () => {
    const ana = await login("ana@x.com");
    expect((await POST(`${ACCOUNT}/updateAccount`, { cpf: CPF.bia, password: PASSWORD }, ana)).status).toBe(409);
  });

  test("muda na conta e em todos os grupos, registra no histórico e avisa por e-mail", async () => {
    const ana = await login("ana@x.com");
    const res = await POST(`${ACCOUNT}/updateAccount`, { fullName: "Ana Souza", birthDate: "1991-02-03", cpf: "390.533.447-05", password: PASSWORD }, ana);
    expect(res.status).toBe(200);
    expect(res.data.value.sort()).toEqual(["birthDate", "cpf", "fullName"]);

    for (const m of await members()) expect(m).toMatchObject({ fullName: "Ana Souza", birthDate: "1991-02-03", cpf: CPF.novo });
    expect(await anaAccount()).toMatchObject({ fullName: "Ana Souza", cpf: CPF.novo });

    const logs = await allGroups(() => SELECT.from("futebol.AuditLog").columns("group_ID", "details").where({ action: "UPDATE_ACCOUNT" }));
    expect(new Set(logs.map((l) => l.group_ID)).size).toBe(2);
    expect(logs[0].details).not.toContain(CPF.novo); // CPF mascarado

    await settle();
    expect(outbox.map((m) => m.to)).toEqual(["ana@x.com"]);
    expect(outbox[0].subject).toMatch(/dados da sua conta mudaram/);
  });

  test("sem mudança: nada a fazer", async () => {
    const ana = await login("ana@x.com");
    const res = await POST(`${ACCOUNT}/updateAccount`, { fullName: "Ana Souza", password: PASSWORD }, ana);
    expect(res.data.value).toEqual([]);
  });
});

describe("e-mail", () => {
  test("só muda depois do link enviado ao e-mail novo; o antigo é avisado e as outras sessões caem", async () => {
    const ana = await login("ana@x.com");
    expect((await POST(`${ACCOUNT}/requestEmailChange`, { newEmail: " Ana.Nova@X.com ", password: PASSWORD }, ana)).status).toBe(204);
    await settle();
    expect(outbox.map((m) => m.to)).toEqual(["ana.nova@x.com"]);
    expect((await anaAccount()).email).toBe("ana@x.com"); // ainda não mudou

    const token = tokenFrom(outbox[0]);
    outbox.length = 0;
    const res = await POST("/odata/v4/auth/verifyEmail", { token });
    expect(res.status).toBe(200);
    for (const m of await members()) expect(m.email).toBe("ana.nova@x.com");
    expect((await anaAccount()).email).toBe("ana.nova@x.com");

    // A sessão antiga caiu; o link já abriu uma nova; o login é com o e-mail novo.
    expect((await GET("/auth/me", ana)).status).toBe(401);
    expect((await GET("/auth/me", cookieOf(res))).status).toBe(200);
    expect(await login("ana.nova@x.com")).not.toBeNull();

    await settle();
    expect(outbox.map((m) => m.to)).toEqual(["ana@x.com"]);
    expect((await POST("/odata/v4/auth/verifyEmail", { token })).status).toBe(400); // uma vez só
  });

  test("e-mail que já é de outra conta: mesma resposta, nenhum e-mail sai", async () => {
    const ana = await login("ana.nova@x.com");
    expect((await POST(`${ACCOUNT}/requestEmailChange`, { newEmail: "bia@x.com", password: PASSWORD }, ana)).status).toBe(204);
    await settle();
    expect(outbox).toHaveLength(0);
  });

  test("e-mail inválido, o mesmo de agora ou senha errada: 400", async () => {
    const ana = await login("ana.nova@x.com");
    expect((await POST(`${ACCOUNT}/requestEmailChange`, { newEmail: "nada", password: PASSWORD }, ana)).status).toBe(400);
    expect((await POST(`${ACCOUNT}/requestEmailChange`, { newEmail: "ana.nova@x.com", password: PASSWORD }, ana)).status).toBe(400);
    expect((await POST(`${ACCOUNT}/requestEmailChange`, { newEmail: "outro@x.com", password: "errada" }, ana)).status).toBe(400);
  });

  test("se o e-mail virou de outra conta antes do clique: 409 e nada muda", async () => {
    const ana = await login("ana.nova@x.com");
    await POST(`${ACCOUNT}/requestEmailChange`, { newEmail: "disputado@x.com", password: PASSWORD }, ana);
    await settle();
    const token = tokenFrom(outbox[0]);
    await cds.db.run(UPDATE("futebol.Accounts").set({ email: "disputado@x.com" }).where({ email: "bia@x.com" }));
    expect((await POST("/odata/v4/auth/verifyEmail", { token })).status).toBe(409);
    expect((await anaAccount()).email).toBe("ana.nova@x.com");
  });
});
