// Conta em vários grupos (multi-grupo, #49; seção 11.4): o login é da conta, a
// sessão abre no último grupo usado, troca de grupo pelo AccountService e o
// perfil (apelido, foto) vale em todos os grupos da conta.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { forGroup, TEST_GROUP } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, PUT, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ACCOUNT = "/odata/v4/account";
const id = () => cds.utils.uuid();
const ids = { carlaA: id(), carlaB: id(), dono: id() };
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");
let quinta;

const cookieOf = (res) => {
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
};
const login = () => POST("/odata/v4/auth/login", { email: "carla@x.com", password: PASSWORD });

beforeAll(async () => {
  const passwordHash = await bcrypt.hash(PASSWORD, 4);
  const carla = { fullName: "Carla", email: "carla@x.com", cpf: "5", birthDate: "1990-01-01", status: "ACTIVE", passwordHash };
  // Terça (o grupo de teste): Carla é jogadora. Quinta: Carla é admin.
  await insertPlayers({ ...carla, ID: ids.carlaA });
  quinta = await createGroup({ name: "Pelada de quinta" });
  await forGroup(quinta, () =>
    insertPlayers(
      { ...carla, ID: ids.carlaB, isAdmin: true },
      { ID: ids.dono, fullName: "Dono", email: "dono@x.com", cpf: "6", birthDate: "1990-01-01", status: "ACTIVE", passwordHash },
    ),
  );
});

test("uma conta só, com um membro em cada grupo", async () => {
  const members = await forGroup(quinta, () => SELECT.one.from("futebol.Players", ids.carlaB).columns("account_ID"));
  expect(members.account_ID).toBe(ids.carlaA); // insertPlayers reaproveita a conta do e-mail
  expect(await SELECT.from("futebol.Accounts").where({ email: "carla@x.com" })).toHaveLength(1);
});

test("meus grupos: os dois, com o papel em cada um e o grupo atual", async () => {
  const session = cookieOf(await login());
  const res = await GET(`${ACCOUNT}/myGroups()`, session);
  expect(res.status).toBe(200);
  expect(res.data.value).toEqual([
    { ID: TEST_GROUP, name: "Futebol de Terça", isAdmin: false, current: expect.any(Boolean) },
    { ID: quinta, name: "Pelada de quinta", isAdmin: true, current: expect.any(Boolean) },
  ]);
  expect(res.data.value.filter((g) => g.current)).toHaveLength(1);
});

test("trocar de grupo muda o que a sessão vê e vale no próximo login", async () => {
  let session = cookieOf(await login());
  const switched = await POST(`${ACCOUNT}/switchGroup`, { groupId: quinta }, session);
  expect(switched.status).toBe(200);
  expect(switched.data).toMatchObject({ isAdmin: true });
  session = cookieOf(switched);

  const me = (await GET("/auth/me", session)).data;
  expect(me).toMatchObject({ id: ids.carlaB, groupId: quinta, groupName: "Pelada de quinta", isAdmin: true });
  expect((await GET("/odata/v4/admin/Players?$select=ID", session)).data.value.map((p) => p.ID).sort()).toEqual([ids.carlaB, ids.dono].sort());

  // Próximo login abre na quinta (o último grupo usado).
  const again = await login();
  expect(again.data).toMatchObject({ isAdmin: true, hasGroup: true });
  expect((await GET("/auth/me", cookieOf(again))).data.groupId).toBe(quinta);

  // Volta para a terça: lá ela não é admin.
  const back = cookieOf(await POST(`${ACCOUNT}/switchGroup`, { groupId: TEST_GROUP }, cookieOf(again)));
  expect((await GET("/odata/v4/admin/Players", back)).status).toBe(403);
  expect((await GET("/auth/me", back)).data).toMatchObject({ id: ids.carlaA, groupId: TEST_GROUP, isAdmin: false });
});

test("não troca para grupo de que não participa", async () => {
  const session = cookieOf(await login());
  const other = await createGroup({ name: "Racha de sábado" });
  expect((await POST(`${ACCOUNT}/switchGroup`, { groupId: other }, session)).status).toBe(404);
  expect((await POST(`${ACCOUNT}/switchGroup`, { groupId: id() }, session)).status).toBe(404);
});

test("sem sessão, o AccountService responde 401", async () => {
  expect((await GET(`${ACCOUNT}/myGroups()`)).status).toBe(401);
});

test("apelido e foto mudados num grupo valem no outro", async () => {
  const session = cookieOf(await POST(`${ACCOUNT}/switchGroup`, { groupId: TEST_GROUP }, cookieOf(await login())));
  expect((await PATCH(`/odata/v4/player/Me(${ids.carlaA})`, { nickname: "Carlinha" }, session)).status).toBe(200);
  expect((await PUT("/me/photo", PNG, { headers: { ...session.headers, "content-type": "image/png" } })).status).toBe(200);

  const there = await forGroup(quinta, () => SELECT.one.from("futebol.Players", ids.carlaB).columns("nickname", "photoUrl"));
  expect(there.nickname).toBe("Carlinha");
  expect(there.photoUrl).toMatch(new RegExp(`^/players/${ids.carlaB}/photo\\?v=`));
  expect((await SELECT.one.from("futebol.Accounts", ids.carlaA).columns("nickname")).nickname).toBe("Carlinha");

  // Na quinta, a foto sai pelo membro de lá.
  const quintaSession = cookieOf(await POST(`${ACCOUNT}/switchGroup`, { groupId: quinta }, session));
  expect((await GET(`/players/${ids.carlaB}/photo`, quintaSession)).status).toBe(200);
  // E o membro de um grupo não serve de atalho para a foto pelo outro grupo.
  expect((await GET(`/players/${ids.carlaA}/photo`, quintaSession)).status).toBe(404);
});
