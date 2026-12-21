// AuthService (srv/auth-service.js), issue #5: login, bloqueio e logout via HTTP.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { insertPlayers } from "./support/members.js";
import { TEST_GROUP } from "../srv/lib/group-scope.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { POST, GET, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true; // as asserções olham o status, sem exceção em 4xx

const { SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ids = { admin: cds.utils.uuid(), player: cds.utils.uuid(), locker: cds.utils.uuid(), inactive: cds.utils.uuid() };

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4); // custo baixo só para o teste ser rápido
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: "1", isAdmin: true },
      { ...base, ID: ids.player, fullName: "Jogador", email: "jogador@x.com", cpf: "2", mustChangePassword: true },
      { ...base, ID: ids.locker, fullName: "Esquecido", email: "esquecido@x.com", cpf: "3" },
      { ...base, ID: ids.inactive, fullName: "Inativo", email: "inativo@x.com", cpf: "4", status: "INACTIVE" },
    );
});

const login = (email, password) => POST("/odata/v4/auth/login", { email, password });
const sessionCookie = (res) => [res.headers["set-cookie"] ?? []].flat().find((c) => c.startsWith(`${COOKIE_NAME}=`));

describe("AuthService.login", () => {
  test("admin com senha certa: 200, cookie de sessão e isAdmin", async () => {
    const res = await login("admin@x.com", PASSWORD);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ isAdmin: true, mustChangePassword: false });
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/HttpOnly/i);
    expect(cookie).toMatch(/Secure/i);
    expect(cookie).toMatch(/SameSite=Strict/i);
  });

  test("e-mail com maiúsculas e espaços também entra", async () => {
    const res = await login("  Admin@X.com ", PASSWORD);
    expect(res.status).toBe(200);
  });

  test("jogador comum: devolve mustChangePassword", async () => {
    const res = await login("jogador@x.com", PASSWORD);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ isAdmin: false, mustChangePassword: true });
  });

  // O CAP troca o corpo de todo 401 por "Unauthorized"; o que importa é que as
  // três respostas sejam iguais, para não revelar quais e-mails existem.
  test("senha errada e e-mail inexistente: a mesma resposta 401, sem cookie", async () => {
    const bodies = [];
    for (const [email, password] of [
      ["admin@x.com", "errada"],
      ["ninguem@x.com", PASSWORD],
    ]) {
      const res = await login(email, password);
      expect(res.status).toBe(401);
      expect(sessionCookie(res)).toBeUndefined();
      bodies.push(JSON.stringify(res.data));
    }
    expect(new Set(bodies).size).toBe(1);
  });

  // Multi-grupo (#49): a conta é de quem a criou, mesmo inativado no grupo. Ela
  // entra, mas sem grupo (o app mostra "Meus grupos"), e não vê nada do grupo.
  test("inativo no único grupo: entra como conta, sem grupo e sem acesso ao grupo", async () => {
    const res = await login("inativo@x.com", PASSWORD);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ hasGroup: false, isAdmin: false });
    const cookie = { headers: { cookie: sessionCookie(res).split(";")[0] } };
    expect((await GET("/odata/v4/player/Me", cookie)).status).toBe(403);
    expect((await GET("/auth/me", cookie)).data).toMatchObject({ hasGroup: false, id: null, groupId: null });
  });

  test("5 senhas erradas bloqueiam, e nem a senha certa entra durante o bloqueio", async () => {
    for (let i = 1; i <= 4; i++) expect((await login("esquecido@x.com", "errada")).status).toBe(401);
    expect((await login("esquecido@x.com", "errada")).status).toBe(429);

    const res = await login("esquecido@x.com", PASSWORD);
    expect(res.status).toBe(429);
    expect(sessionCookie(res)).toBeUndefined();

    const p = await cds.db.run(SELECT.one.from("futebol.Accounts", ids.locker).columns("lockedUntil")); // da conta (#49)
    expect(new Date(p.lockedUntil) > new Date()).toBe(true);
  });

  test("login certo zera o contador de tentativas", async () => {
    await login("jogador@x.com", "errada");
    await login("jogador@x.com", PASSWORD);
    const p = await cds.db.run(SELECT.one.from("futebol.Accounts", ids.player).columns("loginAttempts"));
    expect(p.loginAttempts).toBe(0);
  });
});

describe("sessão de ponta a ponta", () => {
  const cookieHeader = (res) => sessionCookie(res).split(";")[0];

  test("AdminService: anônimo 401, jogador 403, admin 200", async () => {
    expect((await GET("/odata/v4/admin/Players")).status).toBe(401);

    const player = await login("jogador@x.com", PASSWORD);
    expect((await GET("/odata/v4/admin/Players", { headers: { cookie: cookieHeader(player) } })).status).toBe(403);

    const admin = await login("admin@x.com", PASSWORD);
    expect((await GET("/odata/v4/admin/Players", { headers: { cookie: cookieHeader(admin) } })).status).toBe(200);
  });

  test("login também funciona pelo OData V2 (adapter)", async () => {
    const res = await POST("/odata/v2/auth/login", { email: "admin@x.com", password: PASSWORD });
    expect(res.status).toBe(200);
    expect(sessionCookie(res)).toBeDefined();
  });

  test("GET /auth/me: 401 sem sessão, dados do jogador com sessão", async () => {
    expect((await GET("/auth/me")).status).toBe(401);

    const player = await login("jogador@x.com", PASSWORD);
    const res = await GET("/auth/me", { headers: { cookie: cookieHeader(player) } });
    expect(res.status).toBe(200);
    expect(res.data).toEqual({
      accountId: ids.player, // nos testes, a conta tem o ID do jogador
      id: ids.player,
      fullName: "Jogador",
      nickname: null,
      photoUrl: null,
      isAdmin: false,
      mustChangePassword: true,
      hasGroup: true,
      groupId: TEST_GROUP,
      groupName: "Futebol de Terça",
    });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  test("helmet: cabeçalhos de segurança nas respostas", async () => {
    const res = await GET("/auth/me");
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("SAMEORIGIN");
  });

  test("logout apaga o cookie", async () => {
    const res = await POST("/odata/v4/auth/logout", {});
    expect(res.status).toBeLessThan(300);
    expect(sessionCookie(res)).toMatch(/Expires=Thu, 01 Jan 1970/);
  });
});
