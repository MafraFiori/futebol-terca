// Convite para quem já tem conta e proteção da conta contra o admin do grupo
// (multi-grupo, #51; seção 11.5 e decisão M6).
//
// Terça (grupo de teste): Tereza é a admin; Carla também está na quinta; Sol
// está só na terça; Dani (convidada) já tem conta, criada na quinta.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { outbox } from "../srv/lib/mailer.js";
import { forGroup, TEST_GROUP } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ADMIN = "/odata/v4/admin";
const ACCOUNT = "/odata/v4/account";
const id = () => cds.utils.uuid();
const ids = { tereza: id(), carla: id(), carlaQuinta: id(), sol: id(), dani: id(), daniTerca: id(), novo: id() };
let quinta, tereza, passwordHash;

const cookieOf = (res) => {
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
};
const login = async (email) => cookieOf(await POST("/odata/v4/auth/login", { email, password: PASSWORD }));
const account = (email) => SELECT.one.from("futebol.Accounts").where({ email });

beforeAll(async () => {
  passwordHash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash };
  await insertPlayers(
    { ...base, ID: ids.tereza, fullName: "Tereza", email: "tereza@x.com", cpf: "1", isAdmin: true },
    { ...base, ID: ids.carla, fullName: "Carla", email: "carla@x.com", cpf: "2" },
    { ...base, ID: ids.sol, fullName: "Sol", nickname: "Solzinho", email: "sol@x.com", cpf: "3" },
    // Convidada pela Tereza com o e-mail da conta que a Dani já tem (nome digitado diferente).
    { ID: ids.daniTerca, fullName: "Daniela (digitado)", email: "dani@x.com", cpf: "4", birthDate: "1990-01-01", status: "INVITED" },
    { ID: ids.novo, fullName: "Novo", email: "novo@x.com", cpf: "5", birthDate: "1990-01-01", status: "INVITED" },
  );
  quinta = await createGroup({ name: "Pelada de quinta" });
  await forGroup(quinta, () =>
    insertPlayers(
      { ...base, ID: ids.carlaQuinta, fullName: "Carla", email: "carla@x.com", cpf: "2" },
      { ...base, ID: ids.dani, fullName: "Daniela Reis", nickname: "Dani", email: "dani@x.com", cpf: "4" },
    ),
  );
  tereza = await login("tereza@x.com");
});

beforeEach(() => (outbox.length = 0));

describe("admin não mexe na conta de ninguém (M6)", () => {
  test("e-mail, CPF e nascimento de quem tem conta: 403, mesmo se a conta é só deste grupo", async () => {
    for (const data of [{ email: "outro@x.com" }, { cpf: "10000791989" }, { birthDate: "2000-01-01" }]) {
      expect((await PATCH(`${ADMIN}/Players(${ids.sol})`, data, tereza)).status).toBe(403);
      expect((await PATCH(`${ADMIN}/Players(${ids.carla})`, data, tereza)).status).toBe(403);
    }
    expect((await account("sol@x.com")).email).toBe("sol@x.com");
  });

  test("nome, apelido e telefone: só se a conta está só neste grupo, e a mudança vai para a conta", async () => {
    expect((await PATCH(`${ADMIN}/Players(${ids.carla})`, { nickname: "Carlinha" }, tereza)).status).toBe(403);
    expect((await account("carla@x.com")).nickname).toBeNull();

    expect((await PATCH(`${ADMIN}/Players(${ids.sol})`, { nickname: "Sol", phone: "11999990000" }, tereza)).status).toBe(200);
    expect(await account("sol@x.com")).toMatchObject({ nickname: "Sol", phone: "11999990000" });
  });

  test("mandar o mesmo valor (formulário inteiro) não conta como mudança", async () => {
    const res = await PATCH(`${ADMIN}/Players(${ids.carla})`, { email: "carla@x.com", birthDate: "1990-01-01", position: "GOALKEEPER" }, tereza);
    expect(res.status).toBe(200);
  });

  test("convidado (sem conta): o admin edita tudo", async () => {
    expect((await PATCH(`${ADMIN}/Players(${ids.novo})`, { email: "novo2@x.com", nickname: "Novato" }, tereza)).status).toBe(200);
    await PATCH(`${ADMIN}/Players(${ids.novo})`, { email: "novo@x.com" }, tereza);
  });

  test("a tela recebe o controle de cada campo (1 só leitura, 3 editável)", async () => {
    const res = await GET(`${ADMIN}/Players?$select=ID,accountFieldControl,personalFieldControl`, tereza);
    const of = (pid) => res.data.value.find((p) => p.ID === pid);
    expect(of(ids.carla)).toMatchObject({ accountFieldControl: 1, personalFieldControl: 1 });
    expect(of(ids.sol)).toMatchObject({ accountFieldControl: 1, personalFieldControl: 3 });
    expect(of(ids.novo)).toMatchObject({ accountFieldControl: 3, personalFieldControl: 3 });
  });

  test("senha temporária: conta também em outro grupo recebe o link por e-mail, e a senha não muda", async () => {
    const res = await POST(`${ADMIN}/Players(${ids.carla})/AdminService.resetPassword`, {}, tereza);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ password: null, resetSentTo: "carla@x.com" });
    expect(outbox.at(-1)).toMatchObject({ to: "carla@x.com" });
    expect((await POST("/odata/v4/auth/login", { email: "carla@x.com", password: PASSWORD })).status).toBe(200);
    const log = await SELECT.one.from("futebol.AuditLog").where({ action: "SEND_PASSWORD_RESET", entityKey: ids.carla });
    expect(log).toBeTruthy();
  });

  test("senha temporária: conta só deste grupo continua como antes", async () => {
    const res = await POST(`${ADMIN}/Players(${ids.sol})/AdminService.resetPassword`, {}, tereza);
    expect(res.status).toBe(200);
    expect(res.data.password).toMatch(/^\S{12,}$/);
    expect(res.data.resetSentTo).toBeNull();
    expect((await account("sol@x.com")).mustChangePassword).toBe(true);
  });
});

describe("convite para quem já tem conta", () => {
  let token;

  beforeAll(async () => {
    const res = await POST(`${ADMIN}/Players(${ids.daniTerca})/AdminService.invite`, {}, tereza);
    expect(res.status).toBe(200);
    token = res.data.link.split("/").at(-1);
  });

  test("a tela do convite sabe que o e-mail já tem conta (e só com o token certo)", async () => {
    expect((await POST("/odata/v4/auth/invitationInfo", { token })).data).toMatchObject({ groupName: "Futebol de Terça", hasAccount: true });
    expect((await POST("/odata/v4/auth/invitationInfo", { token: "errado" })).status).toBe(400);
  });

  test("o convite aparece no app só para a conta daquele e-mail", async () => {
    const dani = await login("dani@x.com");
    const mine = await GET(`${ACCOUNT}/myInvitations()`, dani);
    expect(mine.data.value).toEqual([{ ID: expect.any(String), groupName: "Futebol de Terça", expiresAt: expect.any(String) }]);

    const carla = await login("carla@x.com");
    expect((await GET(`${ACCOUNT}/myInvitations()`, carla)).data.value).toEqual([]);
    // Pelo ID, outra conta também não aceita.
    expect((await POST(`${ACCOUNT}/joinGroup`, { invitationId: mine.data.value[0].ID }, carla)).status).toBe(404);
  });

  test("aceitar no app liga o membro à conta, com os dados da conta, e troca o grupo da sessão", async () => {
    const dani = await login("dani@x.com");
    const invitationId = (await GET(`${ACCOUNT}/myInvitations()`, dani)).data.value[0].ID;
    const res = await POST(`${ACCOUNT}/joinGroup`, { invitationId }, dani);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ isAdmin: false });

    const session = cookieOf(res);
    const me = await GET("/auth/me", session);
    expect(me.data).toMatchObject({ groupId: TEST_GROUP, hasGroup: true, id: ids.daniTerca });

    const member = await SELECT.one.from("futebol.Players", ids.daniTerca);
    const acc = await account("dani@x.com");
    expect(member).toMatchObject({ status: "ACTIVE", account_ID: acc.ID, fullName: "Daniela Reis", nickname: "Dani" });
    expect(await SELECT.from("futebol.Accounts").where({ email: "dani@x.com" })).toHaveLength(1);

    const groups = await GET(`${ACCOUNT}/myGroups()`, session);
    expect(groups.data.value.map((g) => g.name).sort()).toEqual(["Futebol de Terça", "Pelada de quinta"]);

    // Já aceito: nem de novo no app, nem pelo link do e-mail.
    expect((await POST(`${ACCOUNT}/joinGroup`, { invitationId }, session)).status).toBe(404);
    expect((await POST("/odata/v4/auth/acceptInvitation", { token, password: PASSWORD, lgpdAccepted: true })).status).toBe(400);
  });

  test("e-mail sem conta: a tela do convite cria a conta (hasAccount false)", async () => {
    const res = await POST(`${ADMIN}/Players(${ids.novo})/AdminService.invite`, {}, tereza);
    const novoToken = res.data.link.split("/").at(-1);
    expect((await POST("/odata/v4/auth/invitationInfo", { token: novoToken })).data).toMatchObject({ hasAccount: false });
  });
});
