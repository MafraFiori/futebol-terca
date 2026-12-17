// Rate limit do AuthService (srv/server.js), issue #5. Arquivo próprio para
// começar com o contador zerado (cada arquivo de teste sobe o seu servidor).
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { rateLimitConfig } from "../srv/server.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT } = cds.ql;
const PASSWORD = "senha-certa-123";

beforeAll(async () => {
  await cds.db.run(
    INSERT.into("futebol.Players").entries({
      fullName: "Jogador", email: "jogador@x.com", cpf: "1", birthDate: "1990-01-01",
      status: "ACTIVE", passwordHash: await bcrypt.hash(PASSWORD, 4),
    }),
  );
});

test("falhas por IP: o limite bloqueia, e o login via V2 conta uma vez só", async () => {
  const { maxFailures } = rateLimitConfig();

  // Sucessos não contam.
  for (let i = 0; i < 3; i++) expect((await POST("/odata/v4/auth/login", { email: "jogador@x.com", password: PASSWORD })).status).toBe(200);

  // 4 falhas pelo V2 (abaixo do bloqueio por conta, que é 5). Se a request
  // interna do adapter contasse também, seriam 8 e o limite chegaria antes.
  for (let i = 0; i < 4; i++) {
    expect((await POST("/odata/v2/auth/login", { email: "jogador@x.com", password: "errada" })).status).toBe(401);
  }
  // O resto das falhas com uma action que não existe (404, rápido e também conta).
  for (let i = 4; i < maxFailures; i++) expect((await POST("/odata/v4/auth/naoExiste", {})).status).toBe(404);

  // Passou do limite: até a senha certa é recusada, pelo rate limit (tem o header ratelimit).
  const res = await POST("/odata/v4/auth/login", { email: "jogador@x.com", password: PASSWORD });
  expect(res.status).toBe(429);
  expect(res.headers["ratelimit"]).toBeDefined();
  expect(res.data.error.message).toMatch(/Muitas tentativas/);
});
