// Sair do grupo e excluir a conta (multi-grupo, #54; seção 11.5).
//
// Terça (grupo de teste): Tereza é a única admin; Bia e Caio jogam. Bia também
// está na Quinta, onde é a única pessoa. Caio tem cobrança com comprovante.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { allGroups, forGroup, TEST_GROUP } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT, INSERT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ACCOUNT = "/odata/v4/account";
const id = () => cds.utils.uuid();
const ids = { tereza: id(), bia: id(), biaQuinta: id(), caio: id(), charge: id() };
let quinta;

const cookieOf = (res) => {
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return cookie ? { headers: { cookie: cookie.split(";")[0] } } : null;
};
const login = async (email) => cookieOf(await POST("/odata/v4/auth/login", { email, password: PASSWORD }));
const member = (ID) => allGroups(() => SELECT.one.from("futebol.Players", ID));
const group = (ID) => allGroups(() => SELECT.one.from("futebol.Groups", ID).columns("status"));

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash };
  await insertPlayers(
    { ...base, ID: ids.tereza, fullName: "Tereza", email: "tereza@x.com", cpf: "1", isAdmin: true },
    { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "2" },
    { ...base, ID: ids.caio, fullName: "Caio Souza", nickname: "Caio", email: "caio@x.com", cpf: "3", phone: "11999990000" },
  );
  await INSERT.into("futebol.Charges").entries({
    ID: ids.charge, player_ID: ids.caio, chargeType: "MONTHLY", amount: 50, status: "APPROVED",
    receipt: Buffer.from("comprovante"), receiptMimeType: "image/png", cashMonth: "2026-12",
  });
  quinta = await createGroup({ name: "Pelada de Quinta" });
  await forGroup(quinta, () => insertPlayers({ ...base, ID: ids.biaQuinta, fullName: "Bia", email: "bia@x.com", cpf: "2", isAdmin: true }));
});

describe("sair do grupo", () => {
  test("o único admin de um grupo com outros membros não sai", async () => {
    const tereza = await login("tereza@x.com");
    const res = await POST(`${ACCOUNT}/leaveGroup`, {}, tereza);
    expect(res.status).toBe(409);
    expect(res.data.error.message).toMatch(/único administrador/);
    expect((await member(ids.tereza)).status).toBe("ACTIVE");
  });

  test("sair deixa o membro inativo e a sessão vai para o outro grupo da conta", async () => {
    let bia = await login("bia@x.com");
    // Abre na Terça para sair dela.
    await POST(`${ACCOUNT}/switchGroup`, { groupId: TEST_GROUP }, bia).then((r) => (bia = cookieOf(r)));
    const res = await POST(`${ACCOUNT}/leaveGroup`, {}, bia);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ hasGroup: true });
    expect(await member(ids.bia)).toMatchObject({ status: "INACTIVE", isAdmin: false, fullName: "Bia" });
    expect((await GET("/auth/me", cookieOf(res))).data).toMatchObject({ groupId: quinta, hasGroup: true });
    expect((await group(TEST_GROUP)).status).toBe("ACTIVE");
    const log = await SELECT.one.from("futebol.AuditLog").where({ action: "LEAVE_GROUP", entityKey: ids.bia });
    expect(log).toBeTruthy();
  });
});

describe("excluir a conta", () => {
  test("o único admin de um grupo com outros membros não exclui a conta", async () => {
    const tereza = await login("tereza@x.com");
    const res = await POST(`${ACCOUNT}/deleteAccount`, { password: PASSWORD }, tereza);
    expect(res.status).toBe(409);
    expect((await member(ids.tereza)).fullName).toBe("Tereza");
  });

  test("senha errada: nada muda", async () => {
    const caio = await login("caio@x.com");
    expect((await POST(`${ACCOUNT}/deleteAccount`, { password: "errada" }, caio)).status).toBe(400);
    expect((await member(ids.caio)).fullName).toBe("Caio Souza");
  });

  test("anonimiza conta e membros, apaga o comprovante e mantém o valor no caixa", async () => {
    const caio = await login("caio@x.com");
    const res = await POST(`${ACCOUNT}/deleteAccount`, { password: PASSWORD }, caio);
    expect(res.status).toBe(204);

    const m = await member(ids.caio);
    expect(m).toMatchObject({ fullName: "Jogador removido", nickname: null, phone: null, status: "INACTIVE", isAdmin: false });
    expect(m.email).not.toContain("caio");
    const account = await SELECT.one.from("futebol.Accounts", m.account_ID).columns("fullName", "email", "passwordHash", "photo", "deletedAt");
    expect(account).toMatchObject({ fullName: "Conta excluída", passwordHash: null, photo: null });
    expect(account.deletedAt).toBeTruthy();
    expect(account.email).not.toContain("caio");

    const charge = await SELECT.one.from("futebol.Charges", ids.charge).columns("amount", "status", "receipt");
    expect(charge).toMatchObject({ status: "APPROVED", receipt: null });
    expect(Number(charge.amount)).toBe(50);

    // A sessão aberta cai, e o login não entra mais.
    expect((await GET("/auth/me", caio)).status).toBe(401);
    expect((await POST("/odata/v4/auth/login", { email: "caio@x.com", password: PASSWORD })).status).toBe(401);
  });

  test("o admin não reativa nem renomeia quem excluiu a conta", async () => {
    const tereza = await login("tereza@x.com");
    expect((await POST(`/odata/v4/admin/Players(${ids.caio})/AdminService.reactivate`, {}, tereza)).status).toBe(400);
    expect((await PATCH(`/odata/v4/admin/Players(${ids.caio})`, { fullName: "Caio" }, tereza)).status).toBe(403);
  });

  test("o e-mail e o CPF ficam livres para um cadastro novo", async () => {
    const res = await POST("/odata/v4/auth/signUp", {
      fullName: "Caio Souza", email: "caio@x.com", cpf: "52998224725", birthDate: "1990-01-01", password: PASSWORD, lgpdAccepted: true,
    });
    expect(res.status).toBe(204);
    expect(await SELECT.one.from("futebol.Accounts").where({ email: "caio@x.com" })).toBeTruthy();
  });

  test("conta que é a única pessoa de um grupo: excluir fecha o grupo", async () => {
    const bia = await login("bia@x.com");
    const res = await POST(`${ACCOUNT}/deleteAccount`, { password: PASSWORD }, bia);
    expect(res.status).toBe(204);
    expect((await group(quinta)).status).toBe("DELETED");
    expect((await member(ids.biaQuinta)).fullName).toBe("Jogador removido");
    expect((await member(ids.bia)).fullName).toBe("Jogador removido"); // o membro inativo da Terça também
  });
});
