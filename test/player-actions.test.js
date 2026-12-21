// Ações do admin sobre o jogador (issue #13): convite, senha temporária,
// admin, inativar/reativar, último admin e AuditLog.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { outbox } from "../srv/lib/mailer.js";
import { temporaryPassword } from "../srv/lib/player-actions.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const ids = { admin: id(), ana: id(), bia: id(), caio: id(), duda: id() };

let admin;

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01" };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", status: "ACTIVE", isAdmin: true, passwordHash: hash },
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "2", status: "ACTIVE", passwordHash: hash },
      { ...base, ID: ids.bia, fullName: "Bia Lima", nickname: "Bia", email: "bia@x.com", cpf: "3", status: "INVITED" },
      { ...base, ID: ids.caio, fullName: "Caio", email: "caio@x.com", cpf: "4", status: "INVITED" },
      { ...base, ID: ids.duda, fullName: "Duda", email: "duda@x.com", cpf: "5", status: "ACTIVE", passwordHash: hash },
    );
  admin = await loginAs("admin@x.com");
});

beforeEach(() => (outbox.length = 0));

async function loginAs(email, password = PASSWORD) {
  const res = await POST("/odata/v4/auth/login", { email, password });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return cookie ? { headers: { cookie: cookie.split(";")[0] }, login: res.data } : { status: res.status };
}

const act = (playerId, action, auth = admin) => POST(`/odata/v4/admin/Players(${playerId})/AdminService.${action}`, {}, auth);
const tokenOf = (link) => link.split("/convite/")[1];

async function lastAudit(action) {
  const [row] = await cds.db.run(
    SELECT.from("futebol.AuditLog").where({ action }).orderBy("createdAt desc").limit(1),
  );
  return row;
}

test("senha temporária: aleatória, sem caracteres ambíguos, ao menos 12", () => {
  const a = temporaryPassword(8);
  expect(a).toHaveLength(12);
  expect(a).not.toMatch(/[0O1lI]/);
  expect(temporaryPassword(20)).toHaveLength(20);
  expect(temporaryPassword()).not.toBe(temporaryPassword());
});

test("jogador comum não chama as ações: 403", async () => {
  const ana = await loginAs("ana@x.com");
  expect((await act(ids.bia, "invite", ana)).status).toBe(403);
});

describe("convite", () => {
  test("convida: grava o convite, manda o e-mail com o link e registra no AuditLog", async () => {
    const res = await act(ids.bia, "invite");
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ email: "bia@x.com", emailSent: false }); // MAIL_PROVIDER=console
    expect(res.data.link).toMatch(/\/player\/#\/convite\/[\w-]{43}$/);

    expect(outbox).toHaveLength(1);
    expect(outbox[0].to).toBe("bia@x.com");
    expect(outbox[0].html).toContain(res.data.link);
    expect(outbox[0].html).toContain("Bia"); // apelido no lugar do nome

    const log = await lastAudit("INVITE_PLAYER");
    expect(log).toMatchObject({ entityName: "Players", entityKey: ids.bia, createdBy: ids.admin });
    expect(log.details).not.toContain(tokenOf(res.data.link)); // o token não vai para o histórico

    const list = await GET(`/odata/v4/admin/Players(${ids.bia})?$select=pendingInvitationUntil`, admin);
    expect(list.data.pendingInvitationUntil).toBeTruthy();
  });

  test("reenviar: o link antigo deixa de valer e o novo funciona", async () => {
    const first = await act(ids.caio, "invite");
    const second = await act(ids.caio, "resendInvitation");
    expect(second.status).toBe(200);
    expect(await lastAudit("RESEND_INVITATION")).toMatchObject({ entityKey: ids.caio });

    const accept = (link) =>
      POST("/odata/v4/auth/acceptInvitation", { token: tokenOf(link), password: "nova-senha-123", lgpdAccepted: true });
    expect((await accept(first.data.link)).status).toBe(400);
    expect((await accept(second.data.link)).status).toBe(200);
    const caio = await cds.db.run(SELECT.one.from("futebol.Players", ids.caio).columns("status"));
    expect(caio.status).toBe("ACTIVE");
  });

  test("reenviar sem convite anterior, ou convidar quem já é ativo: 400", async () => {
    await insertPlayers({ ID: (ids.eva = id()), fullName: "Eva", email: "eva@x.com", cpf: "6", birthDate: "1990-01-01", status: "INVITED" });
    expect((await act(ids.eva, "resendInvitation")).status).toBe(400);
    expect((await act(ids.ana, "invite")).status).toBe(400);
  });

  test("falha no envio do e-mail: 502 e nenhum convite gravado", async () => {
    const before = await cds.db.run(SELECT.from("futebol.Invitations").where({ player_ID: ids.eva }));
    process.env.MAIL_PROVIDER = "brevo"; // sem BREVO_API_KEY: o envio falha
    try {
      expect((await act(ids.eva, "invite")).status).toBe(502);
    } finally {
      delete process.env.MAIL_PROVIDER;
    }
    expect(await cds.db.run(SELECT.from("futebol.Invitations").where({ player_ID: ids.eva }))).toEqual(before);
  });

  test("pelo OData V2 (function import), como o app chama", async () => {
    const res = await POST(`/odata/v2/admin/Players_invite?ID=guid'${ids.eva}'`, {}, admin);
    expect(res.status).toBe(200);
    expect(res.data.d.Players_invite ?? res.data.d).toMatchObject({ email: "eva@x.com" });
  });
});

describe("senha temporária", () => {
  test("gera uma senha, obriga a trocar, derruba as sessões abertas e não guarda a senha", async () => {
    const oldSession = await loginAs("duda@x.com");
    expect((await GET("/auth/me", oldSession)).status).toBe(200);

    const res = await act(ids.duda, "resetPassword");
    expect(res.status).toBe(200);
    const { password } = res.data;
    expect(password).toHaveLength(12);

    expect((await GET("/auth/me", oldSession)).status).toBe(401); // sessão antiga caiu
    expect((await loginAs("duda@x.com")).status).toBe(401); // senha antiga não vale
    const fresh = await loginAs("duda@x.com", password);
    expect(fresh.login.mustChangePassword).toBe(true);
    expect((await GET("/auth/me", fresh)).status).toBe(200); // sessão nova vale

    const log = await lastAudit("RESET_PASSWORD");
    expect(log).toMatchObject({ entityKey: ids.duda, details: "{}" });
    const row = await cds.db.run(SELECT.one.from("futebol.Accounts", ids.duda).columns("passwordHash")); // senha é da conta (#49)
    expect(row.passwordHash).not.toContain(password);
  });

  test("convidado não tem senha: 400", async () => {
    expect((await act(ids.eva, "resetPassword")).status).toBe(400);
  });
});

describe("administradores", () => {
  test("não remove o último admin ativo", async () => {
    const res = await act(ids.admin, "removeAdmin");
    expect(res.status).toBe(409);
    expect(res.data.error.message).toContain("último administrador");
  });

  test("tornar admin vale na hora; com dois admins, remover funciona", async () => {
    expect((await act(ids.ana, "makeAdmin")).status).toBe(204);
    const ana = await loginAs("ana@x.com");
    expect((await GET("/odata/v4/admin/Players", ana)).status).toBe(200);
    expect(await lastAudit("MAKE_ADMIN")).toMatchObject({ entityKey: ids.ana });

    expect((await act(ids.ana, "makeAdmin")).status).toBe(400); // já é
    expect((await act(ids.ana, "removeAdmin")).status).toBe(204);
    expect((await GET("/odata/v4/admin/Players", ana)).status).toBe(403);
  });

  test("convidado não vira admin", async () => {
    expect((await act(ids.eva, "makeAdmin")).status).toBe(400);
  });
});

describe("inativar e reativar", () => {
  // Multi-grupo (#49): inativar tira a pessoa do grupo, não a conta. Ela entra
  // sem grupo e não vê nada dele; reativada, volta a entrar no grupo.
  test("inativo entra sem o grupo; reativado volta ao grupo", async () => {
    expect((await act(ids.ana, "deactivate")).status).toBe(204);
    const inactive = await loginAs("ana@x.com");
    expect(inactive.login).toMatchObject({ hasGroup: false });
    expect((await GET("/odata/v4/player/Me", inactive)).status).toBe(403);
    expect(await lastAudit("DEACTIVATE_PLAYER")).toMatchObject({ entityKey: ids.ana });

    expect((await act(ids.ana, "reactivate")).status).toBe(204);
    const back = await loginAs("ana@x.com");
    expect(back.login).toMatchObject({ hasGroup: true });
    expect((await GET("/odata/v4/player/Me", back)).status).toBe(200);
  });

  test("quem nunca aceitou o convite volta como convidado, e o convite antigo não vale", async () => {
    const inv = await act(ids.eva, "invite");
    expect((await act(ids.eva, "deactivate")).status).toBe(204);
    expect((await act(ids.eva, "reactivate")).status).toBe(204);
    const eva = await cds.db.run(SELECT.one.from("futebol.Players", ids.eva).columns("status"));
    expect(eva.status).toBe("INVITED");
    const accept = await POST("/odata/v4/auth/acceptInvitation", { token: tokenOf(inv.data.link), password: "nova-senha-123", lgpdAccepted: true });
    expect(accept.status).toBe(400);
  });

  test("não inativa a si mesmo", async () => {
    // Quem chama é admin; como não pode inativar a si mesmo, nunca inativa o
    // último admin. A checagem de último admin no deactivate fica como defesa.
    const res = await act(ids.admin, "deactivate");
    expect(res.status).toBe(400);
    expect(res.data.error.message).toContain("a si mesmo");
  });

  test("já inativo / não inativo: 400", async () => {
    expect((await act(ids.ana, "reactivate")).status).toBe(400);
  });
});
