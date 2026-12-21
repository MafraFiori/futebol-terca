// Filtro por grupo na camada de banco (multi-grupo, #48; seção 11.3): preenche
// e confere o group_ID, recusa dado e referência de outro grupo e falha fechada.
import cds from "@sap/cds";
import { allGroups, forGroup, unscopableEntities, TEST_GROUP } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

cds.test(import.meta.dirname + "/..");
const { SELECT, INSERT, UPDATE, DELETE } = cds.ql;
const id = () => cds.utils.uuid();
let other;

beforeAll(async () => {
  other = await createGroup({ name: "Pelada de quinta" });
});

test("toda entidade que lê dados de grupo leva o group_ID (senão não teria como filtrar)", () => {
  expect(unscopableEntities()).toEqual([]);
});

test("inclusão recebe o grupo atual, e a leitura só vê o próprio grupo", async () => {
  const mine = id();
  const theirs = id();
  await INSERT.into("futebol.Guests").entries({ ID: mine, name: "Zeca" });
  await forGroup(other, () => INSERT.into("futebol.Guests").entries({ ID: theirs, name: "Tião" }));

  expect(await SELECT.one.from("futebol.Guests", mine).columns("group_ID")).toEqual({ group_ID: TEST_GROUP });
  expect(await SELECT.one.from("futebol.Guests", theirs)).toBeUndefined();
  expect(await forGroup(other, () => SELECT.one.from("futebol.Guests", theirs).columns("group_ID"))).toEqual({ group_ID: other });
  const both = await allGroups(() => SELECT.from("futebol.Guests").columns("ID").where({ ID: { in: [mine, theirs] } }));
  expect(both).toHaveLength(2);
});

test("atualizar e apagar não alcançam outro grupo", async () => {
  const theirs = id();
  await forGroup(other, () => INSERT.into("futebol.Guests").entries({ ID: theirs, name: "Tião" }));
  expect(await UPDATE("futebol.Guests", theirs).with({ name: "Hackeado" })).toBe(0);
  expect(await DELETE.from("futebol.Guests", theirs)).toBe(0);
  expect(await forGroup(other, () => SELECT.one.from("futebol.Guests", theirs).columns("name"))).toEqual({ name: "Tião" });
});

test("não grava com o grupo de outro nem apontando para registro de outro grupo", async () => {
  await expect(INSERT.into("futebol.Guests").entries({ name: "X", group_ID: other })).rejects.toThrow(/outro grupo/);
  const theirPlayer = id();
  await forGroup(other, () =>
    insertPlayers({ ID: theirPlayer, fullName: "Beto", email: "beto@quinta.com", cpf: "99", birthDate: "1990-01-01" }),
  );
  await expect(INSERT.into("futebol.Guests").entries({ name: "X", invitedBy_ID: theirPlayer })).rejects.toThrow(/não encontrado/);
  const mine = id();
  await INSERT.into("futebol.Guests").entries({ ID: mine, name: "Y" });
  await expect(UPDATE("futebol.Guests", mine).with({ invitedBy_ID: theirPlayer })).rejects.toThrow(/não encontrado/);
});

test("inclusão em cascata leva o grupo aos filhos", async () => {
  const type = id();
  await INSERT.into("futebol.EventTypes").entries({
    ID: type,
    name: "Racha",
    category: "SOCIAL",
    defaultPrices: [{ description: "Jogador", amount: 10 }],
  });
  const prices = await SELECT.from("futebol.EventTypePrices").columns("group_ID").where({ eventType_ID: type });
  expect(prices).toEqual([{ group_ID: TEST_GROUP }]);
});

test("configurações: cada grupo tem a sua linha 1", async () => {
  await forGroup(other, () => UPDATE("futebol.Settings").with({ groupName: "Pelada de quinta (editado)" }));
  expect((await SELECT.one.from("futebol.Settings").columns("groupName")).groupName).toBe("Futebol de Terça");
  const rows = await allGroups(() => SELECT.from("futebol.Settings").columns("ID", "group_ID"));
  expect(rows).toEqual(expect.arrayContaining([{ ID: 1, group_ID: TEST_GROUP }, { ID: 1, group_ID: other }]));
});
