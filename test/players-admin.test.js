// Jogadores no AdminService (issue #12): CPF, e-mail e CPF únicos, campos só
// leitura, textos e dropdowns dos enums (FixedValues) e colunas calculadas.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { isValidCpf, normalizeCpf } from "../srv/lib/cpf.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ids = { admin: cds.utils.uuid(), ana: cds.utils.uuid() };
const PLAYERS = "/odata/v4/admin/Players";

// CPFs válidos (gerados para teste, não são de ninguém).
const CPF = { a: "52998224725", b: "11144477735", c: "39053344705", d: "15350946056" };

let admin, player;

beforeAll(async () => {
  const base = { birthDate: "1990-01-01", status: "ACTIVE", passwordHash: await bcrypt.hash(PASSWORD, 4) };
  await insertPlayers(
      { ...base, ID: ids.admin, fullName: "Admin", email: "admin@x.com", cpf: CPF.a, isAdmin: true },
      { ...base, ID: ids.ana, fullName: "Ana Souza", nickname: "Aninha", email: "ana@x.com", cpf: CPF.b },
    );
  admin = await loginAs("admin@x.com");
  player = await loginAs("ana@x.com");
});

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

const newPlayer = (over = {}) => ({
  fullName: "Bruno Lima",
  email: "Bruno@X.com ",
  cpf: "39053344705",
  birthDate: "1992-05-10",
  ...over,
});

describe("srv/lib/cpf.js", () => {
  test("confere os dígitos verificadores", () => {
    expect(isValidCpf("529.982.247-25")).toBe(true);
    expect(isValidCpf("52998224725")).toBe(true);
    expect(isValidCpf("52998224724")).toBe(false);
    expect(isValidCpf("111.111.111-11")).toBe(false); // sequência repetida
    expect(isValidCpf("1234")).toBe(false);
    expect(normalizeCpf(" 529.982.247-25 ")).toBe("52998224725");
  });
});

describe("cadastro pelo admin", () => {
  test("jogador comum não acessa: 403", async () => {
    expect((await GET(PLAYERS, player)).status).toBe(403);
  });

  test("cria com e-mail em maiúsculas: grava normalizado e como convidado", async () => {
    const res = await POST(PLAYERS, newPlayer({ status: "ACTIVE", isAdmin: true }), admin);
    expect(res.status).toBe(201);
    expect(res.data).toMatchObject({ email: "bruno@x.com", cpf: CPF.c, status: "INVITED", isAdmin: false });
    expect(res.data).not.toHaveProperty("passwordHash");
  });

  test("CPF com dígito errado: 400 no campo cpf", async () => {
    const res = await POST(PLAYERS, newPlayer({ email: "c@x.com", cpf: "39053344706" }), admin);
    expect(res.status).toBe(400);
    expect(res.data.error.target).toBe("cpf");

    // Com pontuação passa de 11 caracteres: o próprio CAP recusa no campo cpf.
    const formatted = await POST(PLAYERS, newPlayer({ email: "c@x.com", cpf: "390.533.447-05" }), admin);
    expect(formatted.status).toBe(400);
    expect(formatted.data.error.target).toBe("cpf");
  });

  test("e-mail e CPF não se repetem (e-mail sem diferenciar maiúsculas)", async () => {
    const email = await POST(PLAYERS, newPlayer({ email: "ANA@x.com", cpf: CPF.d }), admin);
    expect(email.status).toBe(409);
    expect(email.data.error.target).toBe("email");

    const cpf = await POST(PLAYERS, newPlayer({ email: "outro@x.com", cpf: CPF.b }), admin);
    expect(cpf.status).toBe(409);
    expect(cpf.data.error.target).toBe("cpf");
  });

  test("edita: pode manter o próprio e-mail; CPF inválido é recusado; status não muda por aqui", async () => {
    const url = `${PLAYERS}(${ids.ana})`;
    expect((await PATCH(url, { email: "ana@x.com", nickname: "Ana" }, admin)).status).toBe(200);
    // Ana tem conta: CPF é da conta e o admin não muda (#51). No convidado, CPF inválido dá 400.
    expect((await PATCH(url, { cpf: "123" }, admin)).status).toBe(403);
    const invited = await POST(PLAYERS, newPlayer({ email: "convidado@x.com", cpf: "10000791989" }), admin);
    expect((await PATCH(`${PLAYERS}(${invited.data.ID})`, { cpf: "123" }, admin)).status).toBe(400);

    await PATCH(url, { status: "INACTIVE" }, admin);
    const row = await cds.db.run(SELECT.one.from("futebol.Players", ids.ana).columns("status", "nickname"));
    expect(row).toEqual({ status: "ACTIVE", nickname: "Ana" });
  });

  test("pelo OData V2, como o app faz: cria e recusa CPF inválido", async () => {
    const ok = await POST("/odata/v2/admin/Players", newPlayer({ email: "v2@x.com", cpf: CPF.d }), admin);
    expect(ok.status).toBe(201);
    expect(ok.data.d).toMatchObject({ cpf: CPF.d, status: "INVITED" });

    const bad = await POST("/odata/v2/admin/Players", newPlayer({ email: "v2b@x.com", cpf: "000" }), admin);
    expect(bad.status).toBe(400);
  });
});

describe("textos e dropdowns dos enums (FixedValues)", () => {
  test("lista de uma code list, como o SmartField pede", async () => {
    const res = await GET("/odata/v2/admin/FixedValues?$filter=list eq 'PlayerStatus'&$select=code,text", admin);
    expect(res.status).toBe(200);
    // O CAP ordena pela chave (list, code) quando não vem $orderby.
    expect(res.data.d.results.map((r) => [r.code, r.text])).toEqual([
      ["ACTIVE", "Ativo"],
      ["INACTIVE", "Inativo"],
      ["INVITED", "Convidado"],
    ]);
  });

  test("leitura por chave, contagem e paginação", async () => {
    const one = await GET("/odata/v4/admin/FixedValues(list='Positions',code='GOALKEEPER')", admin);
    expect(one.data).toMatchObject({ text: "Goleiro" });

    const page = await GET("/odata/v4/admin/FixedValues?$filter=list eq 'PlayerStatus'&$count=true&$top=1&$skip=1", admin);
    expect(page.data["@odata.count"]).toBe(3);
    expect(page.data.value.map((r) => r.code)).toEqual(["INACTIVE"]);
  });

  test("enum direto no campo também aparece (Settings.whoDraws)", async () => {
    const res = await GET("/odata/v4/admin/FixedValues?$filter=list eq 'Settings.whoDraws'", admin);
    expect(res.data.value.map((r) => r.code).sort()).toEqual(["ADMIN", "CONFIRMED", "ORGANIZER"]);
  });

  test("filtro que não é igualdade: 400 em vez de resposta errada", async () => {
    const res = await GET("/odata/v4/admin/FixedValues?$filter=startswith(code,'A')", admin);
    expect(res.status).toBe(400);
  });

  test("lista de jogadores traz o texto do status e a cor", async () => {
    const res = await GET(
      `/odata/v2/admin/Players?$filter=status eq 'ACTIVE'&$select=fullName,status,status_text,statusCriticality&$orderby=fullName`,
      admin,
    );
    expect(res.data.d.results.map((r) => [r.fullName, r.status_text, r.statusCriticality])).toEqual([
      ["Admin", "Ativo", 3],
      ["Ana Souza", "Ativo", 3],
    ]);
  });

  test("pedir só o texto também funciona", async () => {
    const res = await GET(`${PLAYERS}(${ids.ana})?$select=position_text,status_text`, admin);
    expect(res.data).toMatchObject({ status_text: "Ativo", position_text: null });
  });
});

describe("colunas calculadas", () => {
  test("% presença e pendência", async () => {
    const today = new Date().toISOString().slice(0, 10);
    const type = cds.utils.uuid();
    const [g1, g2, g3] = [cds.utils.uuid(), cds.utils.uuid(), cds.utils.uuid()];
    await cds.db.run(INSERT.into("futebol.EventTypes").entries({ ID: type, name: "Jogo", category: "MATCH" }));
    await cds.db.run(
      INSERT.into("futebol.Events").entries(
        { ID: g1, eventType_ID: type, eventDate: today, status: "COMPLETED" },
        { ID: g2, eventType_ID: type, eventDate: today, status: "COMPLETED" },
        { ID: g3, eventType_ID: type, eventDate: today, status: "OPEN" }, // ainda não aconteceu
      ),
    );
    await cds.db.run(
      INSERT.into("futebol.Attendances").entries(
        { event_ID: g1, player_ID: ids.ana, status: "CONFIRMED" },
        { event_ID: g2, player_ID: ids.ana, status: "DECLINED" },
        { event_ID: g3, player_ID: ids.ana, status: "CONFIRMED" },
      ),
    );
    await cds.db.run(
      INSERT.into("futebol.Charges").entries(
        { player_ID: ids.ana, chargeType: "MONTHLY_FEE", amount: 80, status: "PENDING" },
        { player_ID: ids.ana, chargeType: "MONTHLY_FEE", amount: 20.5, status: "REJECTED" },
        { player_ID: ids.ana, chargeType: "MONTHLY_FEE", amount: 80, status: "APPROVED" },
      ),
    );

    const res = await GET(`/odata/v2/admin/Players(guid'${ids.ana}')?$select=attendanceRate,openAmount`, admin);
    expect(res.data.d).toMatchObject({ attendanceRate: 50, openAmount: "100.5" });

    const admins = await GET(`${PLAYERS}(${ids.admin})?$select=attendanceRate,openAmount`, admin);
    expect(admins.data).toMatchObject({ attendanceRate: 0, openAmount: 0 });
  });
});

describe("FixedValues como o adapter V2 pede", () => {
  test("$count e $orderby", async () => {
    const count = await GET("/odata/v2/admin/FixedValues/$count?$filter=list eq 'PlayerStatus'", admin);
    expect(String(count.data)).toBe("3");

    const sorted = await GET("/odata/v2/admin/FixedValues?$filter=list eq 'PlayerStatus'&$orderby=text desc", admin);
    expect(sorted.data.d.results.map((r) => r.text)).toEqual(["Inativo", "Convidado", "Ativo"]);
  });
});
