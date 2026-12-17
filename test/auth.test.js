// Middleware de autenticação (srv/lib/auth.js), issue #5.
// Chama o middleware direto, com req/res falsos, sobre o banco em memória do cds.test.
import cds from "@sap/cds";
import jwt from "jsonwebtoken";
import auth, { COOKIE_NAME } from "../srv/lib/auth.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
cds.test(import.meta.dirname + "/..");

const { INSERT } = cds.ql;
const ids = { admin: cds.utils.uuid(), player: cds.utils.uuid(), inactive: cds.utils.uuid() };

beforeAll(async () => {
  const base = { birthDate: "1990-01-01", status: "ACTIVE" };
  await cds.db.run(
    INSERT.into("futebol.Players").entries(
      { ...base, ID: ids.admin, fullName: "Admin", email: "a@x", cpf: "1", isAdmin: true },
      { ...base, ID: ids.player, fullName: "Jogador", email: "p@x", cpf: "2" },
      { ...base, ID: ids.inactive, fullName: "Inativo", email: "i@x", cpf: "3", status: "INACTIVE" },
    ),
  );
});

const tokenFor = (id, opts = {}) => jwt.sign({}, process.env.JWT_SECRET, { subject: id, expiresIn: "7d", ...opts });

// Roda o middleware e devolve o usuário e os cookies gravados/apagados.
async function run(cookie) {
  cds.context = {};
  const req = { cookies: cookie ? { [COOKIE_NAME]: cookie } : {} };
  const res = { set: [], cleared: [] };
  res.cookie = (name, value, opts) => res.set.push({ name, value, opts });
  res.clearCookie = (name) => res.cleared.push(name);
  let nextCalled = false;
  await auth(req, res, () => (nextCalled = true));
  return { user: req.user, res, nextCalled };
}

describe("auth middleware", () => {
  test("sem cookie: segue anônimo", async () => {
    const { user, nextCalled } = await run();
    expect(nextCalled).toBe(true);
    expect(user).toBeUndefined();
  });

  test("admin ativo: papéis Player e Admin", async () => {
    const { user, res } = await run(tokenFor(ids.admin));
    expect(user.id).toBe(ids.admin);
    expect(user.is("Player")).toBe(true);
    expect(user.is("Admin")).toBe(true);
    expect(res.set).toHaveLength(0); // token novo: não renova
  });

  test("jogador comum: só Player", async () => {
    const { user } = await run(tokenFor(ids.player));
    expect(user.is("Player")).toBe(true);
    expect(user.is("Admin")).toBe(false);
  });

  test("jogador inativo: anônimo e cookie apagado", async () => {
    const { user, res } = await run(tokenFor(ids.inactive));
    expect(user).toBeUndefined();
    expect(res.cleared).toEqual([COOKIE_NAME]);
  });

  test("token assinado com outro segredo: anônimo e cookie apagado", async () => {
    const forged = jwt.sign({}, "segredo-errado", { subject: ids.admin, expiresIn: "7d" });
    const { user, res } = await run(forged);
    expect(user).toBeUndefined();
    expect(res.cleared).toEqual([COOKIE_NAME]);
  });

  test("token expirado: anônimo e cookie apagado", async () => {
    const { user, res } = await run(tokenFor(ids.player, { expiresIn: -10 }));
    expect(user).toBeUndefined();
    expect(res.cleared).toEqual([COOKIE_NAME]);
  });

  test("token com mais de 24h: sessão renovada (refresh deslizante)", async () => {
    const twoDaysAgo = Math.floor(Date.now() / 1000) - 2 * 24 * 3600;
    const oldToken = jwt.sign({ iat: twoDaysAgo }, process.env.JWT_SECRET, { subject: ids.player, expiresIn: "7d" });
    const { user, res } = await run(oldToken);
    expect(user.id).toBe(ids.player);
    expect(res.set).toHaveLength(1);
    expect(res.set[0].name).toBe(COOKIE_NAME);
    expect(res.set[0].opts).toMatchObject({ httpOnly: true, secure: true, sameSite: "strict" });
  });
});
