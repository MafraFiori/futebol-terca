// Esqueci a senha, redefinir senha e aceitar convite (srv/auth-service.js), issue #6.
// MAIL_PROVIDER=console: o e-mail fica na outbox do mailer e o teste lê o link de lá.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { outbox } from "../srv/lib/mailer.js";
import { newToken, hashToken } from "../srv/lib/tokens.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
delete process.env.MAIL_PROVIDER;
const { POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const OLD = "senha-antiga-123";
const ids = { ana: cds.utils.uuid(), bia: cds.utils.uuid(), inactive: cds.utils.uuid(), guest: cds.utils.uuid(), guest2: cds.utils.uuid() };
const ana = { email: "ana@x.com", cpf: "529.982.247-25", birthDate: "1990-05-20" };

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(OLD, 4);
  const base = { birthDate: "1990-05-20", status: "ACTIVE", passwordHash };
  await insertPlayers(
      { ...base, ID: ids.ana, fullName: "Ana Souza", nickname: "Ana", email: "ana@x.com", cpf: "52998224725", mustChangePassword: true, loginAttempts: 3 },
      { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "11144477735" },
      { ...base, ID: ids.inactive, fullName: "Inativo", email: "inativo@x.com", cpf: "39053344705", status: "INACTIVE" },
      { ...base, ID: ids.guest, fullName: "Novato", email: "novato@x.com", cpf: "16899535009", status: "INVITED", passwordHash: null },
      { ...base, ID: ids.guest2, fullName: "Atrasado", email: "atrasado@x.com", cpf: "71428793860", status: "INVITED", passwordHash: null },
    );
});

beforeEach(() => (outbox.length = 0));

const forgot = (data) => POST("/odata/v4/auth/forgotPassword", data);
const sessionCookie = (res) => [res.headers["set-cookie"] ?? []].flat().find((c) => c.startsWith(`${COOKIE_NAME}=`));
const minutes = (n) => new Date(Date.now() + n * 60_000).toISOString();

// O e-mail sai depois da resposta: espera um pouco antes de desistir.
async function waitForMail(timeout = 1000) {
  for (const end = Date.now() + timeout; Date.now() < end; await new Promise((r) => setTimeout(r, 20))) {
    if (outbox.length) return outbox[0];
  }
}
const tokenFrom = (mail) => /#\/redefinir\/([\w-]+)/.exec(mail.html)[1];

describe("forgotPassword", () => {
  test("dados certos (CPF com pontuação, e-mail em maiúsculas): e-mail com o link", async () => {
    const res = await forgot({ ...ana, email: " ANA@x.com " });
    expect(res.status).toBeLessThan(300);

    const mail = await waitForMail();
    expect(mail.to).toBe("ana@x.com");
    expect(mail.html).toContain("Olá, Ana!");
    expect(mail.html).toContain("http://localhost:4004/player/#/redefinir/");

    // O banco guarda só o hash, nunca o token do link.
    const token = tokenFrom(mail);
    const rows = await cds.db.run(SELECT.from("futebol.PasswordResets").where({ account_ID: ids.ana }));
    expect(rows).toHaveLength(1);
    expect(rows[0].tokenHash).toBe(hashToken(token));
    expect(rows[0].tokenHash).not.toBe(token);
  });

  test("pedir de novo logo em seguida não manda outro e-mail", async () => {
    expect((await forgot(ana)).status).toBeLessThan(300);
    expect(await waitForMail(200)).toBeUndefined();
  });

  test("dado errado, e-mail inexistente, inativo ou convidado: mesma resposta e nenhum e-mail", async () => {
    const reference = await forgot({ email: "bia@x.com", cpf: "11144477735", birthDate: "1990-05-20" });
    await waitForMail();
    outbox.length = 0;

    for (const data of [
      { email: "bia@x.com", cpf: "00000000000", birthDate: "1990-05-20" },
      { email: "bia@x.com", cpf: "11144477735", birthDate: "1991-01-01" },
      { email: "ninguem@x.com", cpf: "11144477735", birthDate: "1990-05-20" },
      // Inativo no grupo ainda tem a conta (#49), e a conta recupera a senha: não está nesta lista.
      { email: "novato@x.com", cpf: "16899535009", birthDate: "1990-05-20" },
    ]) {
      const res = await forgot(data);
      expect(res.status).toBe(reference.status);
      expect(res.data).toEqual(reference.data);
    }
    expect(await waitForMail(200)).toBeUndefined();
  });

  test("passado o intervalo, um pedido novo invalida o link anterior", async () => {
    // Simula um link de bia pedido há 10 minutos (fora do intervalo de 2 min).
    await cds.db.run(UPDATE("futebol.PasswordResets").set({ expiresAt: minutes(20) }).where({ account_ID: ids.bia }));
    await forgot({ email: "bia@x.com", cpf: "11144477735", birthDate: "1990-05-20" });
    const token = tokenFrom(await waitForMail());

    const rows = await cds.db.run(SELECT.from("futebol.PasswordResets").where({ account_ID: ids.bia }));
    expect(rows.map((r) => r.tokenHash)).toEqual([hashToken(token)]);
  });

  test("pelo OData V2 (como o app vai chamar) também funciona", async () => {
    await cds.db.run(UPDATE("futebol.PasswordResets").set({ expiresAt: minutes(20) }).where({ account_ID: ids.bia }));
    const res = await POST(
      "/odata/v2/auth/forgotPassword?email='bia%40x.com'&cpf='11144477735'&birthDate=datetime'1990-05-20T00:00:00'",
      {},
    );
    expect(res.status).toBeLessThan(300);
    expect((await waitForMail()).to).toBe("bia@x.com");
  });
});

describe("resetPassword", () => {
  let token;
  beforeAll(async () => {
    // Troca o hash do link de ana (criado no primeiro teste) por um token que o teste conhece.
    ({ token } = newToken());
    await cds.db.run(UPDATE("futebol.PasswordResets").set({ tokenHash: hashToken(token) }).where({ account_ID: ids.ana }));
  });

  test("senha curta: 400, e o link continua valendo", async () => {
    const res = await POST("/odata/v4/auth/resetPassword", { token, newPassword: "curta" });
    expect(res.status).toBe(400);
    expect(res.data.error.message).toMatch(/pelo menos 8/);
  });

  test("link válido: troca a senha, zera bloqueio e já inicia a sessão", async () => {
    const res = await POST("/odata/v4/auth/resetPassword", { token, newPassword: "senha-nova-456" });
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ mustChangePassword: false, isAdmin: false });
    expect(sessionCookie(res)).toBeDefined();

    const p = await cds.db.run(SELECT.one.from("futebol.Accounts", ids.ana).columns("loginAttempts", "mustChangePassword"));
    expect(p).toMatchObject({ loginAttempts: 0, mustChangePassword: false });

    expect((await POST("/odata/v4/auth/login", { email: "ana@x.com", password: "senha-nova-456" })).status).toBe(200);
    expect((await POST("/odata/v4/auth/login", { email: "ana@x.com", password: OLD })).status).toBe(401);
  });

  test("o mesmo link não serve duas vezes", async () => {
    const res = await POST("/odata/v4/auth/resetPassword", { token, newPassword: "outra-senha-789" });
    expect(res.status).toBe(400);
    expect(res.data.error.message).toMatch(/inválido ou expirado/);
  });

  test("link expirado ou inventado: 400", async () => {
    const expired = newToken();
    await cds.db.run(
      INSERT.into("futebol.PasswordResets").entries({ account_ID: ids.bia, tokenHash: expired.tokenHash, expiresAt: minutes(-1) }),
    );
    expect((await POST("/odata/v4/auth/resetPassword", { token: expired.token, newPassword: "senha-nova-456" })).status).toBe(400);
    expect((await POST("/odata/v4/auth/resetPassword", { token: "inventado", newPassword: "senha-nova-456" })).status).toBe(400);
  });
});

describe("acceptInvitation", () => {
  const invite = async (playerId, expiresAt) => {
    const t = newToken();
    await cds.db.run(INSERT.into("futebol.Invitations").entries({ player_ID: playerId, tokenHash: t.tokenHash, expiresAt }));
    return t.token;
  };
  const accept = (data) => POST("/odata/v4/auth/acceptInvitation", data);

  test("sem aceitar os termos: 400", async () => {
    const token = await invite(ids.guest, minutes(60));
    const res = await accept({ token, password: "minha-senha-1", lgpdAccepted: false });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.data)).toMatch(/termos de uso/);
  });

  test("convite válido: ativa o jogador, grava o aceite e inicia a sessão", async () => {
    const token = await invite(ids.guest, minutes(60));
    const res = await accept({ token, password: "minha-senha-1", lgpdAccepted: true });
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeDefined();

    // O membro fica ativo e ligado à conta nova, que guarda o aceite da LGPD (#49).
    const p = await cds.db.run(
      SELECT.one.from("futebol.Players", ids.guest).columns("status", "account_ID", "acceptedTermsVersion"),
    );
    expect(p.status).toBe("ACTIVE");
    expect(p.acceptedTermsVersion).toBe(1);
    const account = await cds.db.run(SELECT.one.from("futebol.Accounts", p.account_ID).columns("email", "lgpdAcceptedAt", "emailVerifiedAt"));
    expect(account.email).toBe("novato@x.com");
    expect(account.lgpdAcceptedAt).toBeTruthy();
    expect(account.emailVerifiedAt).toBeTruthy();

    expect((await POST("/odata/v4/auth/login", { email: "novato@x.com", password: "minha-senha-1" })).status).toBe(200);

    // Usado uma vez, não serve de novo.
    expect((await accept({ token, password: "outra-senha-2", lgpdAccepted: true })).status).toBe(400);
  });

  test("convite expirado: 400 e o jogador continua convidado", async () => {
    const token = await invite(ids.guest2, minutes(-1));
    const res = await accept({ token, password: "minha-senha-1", lgpdAccepted: true });
    expect(res.status).toBe(400);
    expect(res.data.error.message).toMatch(/Convite inválido ou expirado/);
    const p = await cds.db.run(SELECT.one.from("futebol.Players", ids.guest2).columns("status"));
    expect(p.status).toBe("INVITED");
  });
});

describe("changePassword", () => {
  const change = (data, headers) => POST("/odata/v4/auth/changePassword", data, { headers });
  let auth;
  beforeAll(async () => {
    const res = await POST("/odata/v4/auth/login", { email: "bia@x.com", password: OLD });
    auth = { cookie: sessionCookie(res).split(";")[0] };
    await cds.db.run(UPDATE("futebol.Accounts", ids.bia).set({ mustChangePassword: true }));
  });

  test("sem sessão: 401", async () => {
    expect((await change({ currentPassword: OLD, newPassword: "senha-nova-456" })).status).toBe(401);
  });

  test("senha atual errada ou nova igual à atual: 400 (não 401, que derrubaria a sessão no app)", async () => {
    expect((await change({ currentPassword: "errada", newPassword: "senha-nova-456" }, auth)).status).toBe(400);
    expect((await change({ currentPassword: OLD, newPassword: OLD }, auth)).status).toBe(400);
  });

  test("troca a senha e desliga o mustChangePassword", async () => {
    expect((await change({ currentPassword: OLD, newPassword: "senha-nova-456" }, auth)).status).toBeLessThan(300);
    const p = await cds.db.run(SELECT.one.from("futebol.Accounts", ids.bia).columns("mustChangePassword"));
    expect(p.mustChangePassword).toBe(false);
    expect((await POST("/odata/v4/auth/login", { email: "bia@x.com", password: "senha-nova-456" })).status).toBe(200);
  });
});

describe("Credentials (entidade virtual das telas)", () => {
  test("aparece no $metadata V2 com os labels", async () => {
    const res = await axios.get("/odata/v2/auth/$metadata", { headers: { "accept-language": "pt-BR" } });
    expect(res.status).toBe(200);
    expect(res.data).toContain('EntityType Name="Credentials"');
    // O CAP publica os labels como anotação Common.Label (os smart controls leem pelo MetaModel).
    expect(res.data).toMatch(/Target="AuthService.Credentials\/birthDate"[\s\S]*?Common.Label" String="Data de nascimento"/);
  });

  test("não lê nem grava nada", async () => {
    expect((await axios.get("/odata/v4/auth/Credentials")).status).toBe(405);
    expect((await POST("/odata/v4/auth/Credentials", { email: "x@x.com" })).status).toBe(405);
  });
});
