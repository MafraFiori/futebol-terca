// PlayerService mínimo (srv/player-service.cds), issue #8: o app do jogador carrega
// o $metadata pelo OData V2, e cada jogador só enxerga a própria linha em Me.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ids = { ana: cds.utils.uuid(), bia: cds.utils.uuid() };

beforeAll(async () => {
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash: await bcrypt.hash(PASSWORD, 4) };
  await cds.db.run(
    INSERT.into("futebol.Players").entries(
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "1" },
      { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "2" },
    ),
  );
});

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

test("sem sessão: 401, inclusive no $metadata", async () => {
  expect((await GET("/odata/v2/player/$metadata")).status).toBe(401);
  expect((await GET("/odata/v2/player/Me")).status).toBe(401);
});

test("com sessão: $metadata V2 e só a própria linha em Me", async () => {
  const auth = await loginAs("ana@x.com");
  const metadata = await GET("/odata/v2/player/$metadata", auth);
  expect(metadata.status).toBe(200);
  expect(metadata.data).toContain('EntityType Name="Me"');

  const me = await GET("/odata/v2/player/Me", auth);
  expect(me.status).toBe(200);
  expect(me.data.d.results.map((r) => r.fullName)).toEqual(["Ana"]);
  expect(me.data.d.results[0]).not.toHaveProperty("cpf");

  expect((await GET(`/odata/v2/player/Me(guid'${ids.bia}')`, auth)).status).toBe(404);
});
