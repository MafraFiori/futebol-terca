// Chaves PIX e caixa do grupo (issue #21): validação da chave por tipo, chave
// em uso, despesas, anexo, saldo = aprovados − despesas e gráfico por mês.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { keyError, isValidCnpj } from "../srv/lib/cashflow.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, PUT, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const P = { ana: id(), adm: id() };
const S = {};
const ADMIN = "/odata/v4/admin";
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(40, 1)]);

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  await insertPlayers(
      { ...base, ID: P.ana, fullName: "Ana Souza", email: "ana@cx.com", cpf: "52998224725" },
      { ...base, ID: P.adm, fullName: "Tesoureiro", email: "adm@cx.com", cpf: "39053344705", isAdmin: true },
    );
  for (const n of ["ana", "adm"]) {
    const res = await POST("/odata/v4/auth/login", { email: `${n}@cx.com`, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[n] = { headers: { cookie: cookie.split(";")[0] } };
  }
});

const key = (over = {}) => ({ description: "Conta do caixa", keyType: "EMAIL", keyValue: "caixa@grupo.com", receiverName: "Grupo da Terça", city: "São Paulo", ...over });
const newKey = (over) => POST(`${ADMIN}/PixKeys`, key(over), S.adm);
const expense = (over = {}) => ({ expenseDate: "2026-11-03", description: "Aluguel da quadra", category: "COURT", amount: 300, ...over });
const newExpense = (over) => POST(`${ADMIN}/Expenses`, expense(over), S.adm);
const log = (ID) => cds.db.run(SELECT.from("futebol.AuditLog").where({ entityKey: ID }));
const msg = (res) => res.data?.error?.message ?? "";
// Decimal vem como texto no OData V4 ("55.25").
const money = (b) => [b.income, b.expense, b.balance].map(Number);

describe("chave PIX: formato conforme o tipo", () => {
  test.each([
    ["CPF", "529.982.247-25", "52998224725"],
    ["CNPJ", "11.222.333/0001-81", "11222333000181"],
    ["EMAIL", "  Caixa@Grupo.COM ", "caixa@grupo.com"],
    ["PHONE", "(11) 98765-4321", "+5511987654321"],
    ["PHONE", "+55 11 3456-7890", "+551134567890"],
    ["RANDOM", "123E4567-E89B-12D3-A456-426614174000", "123e4567-e89b-12d3-a456-426614174000"],
  ])("%s %s é gravada como %s", async (keyType, keyValue, stored) => {
    const res = await newKey({ keyType, keyValue });
    expect(res.status).toBe(201);
    expect(res.data.keyValue).toBe(stored);
    expect(res.data.active).toBe(true);
  });

  test.each([
    ["CPF", "529.982.247-26", /CPF inválido/],
    ["CPF", "111.111.111-11", /CPF inválido/],
    ["CNPJ", "11.222.333/0001-82", /CNPJ inválido/],
    ["EMAIL", "caixa@grupo", /e-mail válido/],
    ["PHONE", "98765-4321", /Telefone inválido/],
    ["PHONE", "(11) 8765-4321a", /Telefone inválido/],
    ["RANDOM", "minha-chave", /chave aleatória/],
    ["EMAIL", "", /Informe a chave/],
  ])("%s %j é recusada", async (keyType, keyValue, message) => {
    const res = await newKey({ keyType, keyValue });
    expect(res.status).toBe(400);
    expect(JSON.stringify(res.data)).toMatch(message);
  });

  test("nome até 25 e cidade até 15 caracteres (limites do BR Code), com letras", async () => {
    expect((await newKey({ receiverName: "José da Conceição Araújo" })).status).toBe(201); // 24
    const long = await newKey({ receiverName: "Associação dos Amigos da Terça", city: "São José dos Campos" });
    expect(long.status).toBe(400);
    expect(long.data.error.details.map((d) => d.target).sort()).toEqual(["city", "receiverName"]);
    expect(msg(await newKey({ city: "" }))).toMatch(/Informe a cidade/);
    expect(msg(await newKey({ receiverName: "***" }))).toMatch(/Use letras/);
  });

  test("editar: muda o tipo e a chave é conferida de novo", async () => {
    const { data } = await newKey();
    expect((await PATCH(`${ADMIN}/PixKeys(${data.ID})`, { keyType: "CPF" }, S.adm)).status).toBe(400);
    const ok = await PATCH(`${ADMIN}/PixKeys(${data.ID})`, { keyType: "CPF", keyValue: "390.533.447-05" }, S.adm);
    expect(ok.status).toBe(200);
    expect((await cds.db.run(SELECT.one.from("futebol.PixKeys", data.ID))).keyValue).toBe("39053344705");
    expect((await log(data.ID)).map((l) => l.action).sort()).toEqual(["CREATE_PIX_KEY", "UPDATE_PIX_KEY"]);
  });

  test("funções de apoio", () => {
    expect(isValidCnpj("11222333000181")).toBe(true);
    expect(isValidCnpj("00000000000000")).toBe(false);
    expect(keyError("CPF", "52998224725")).toBeNull();
    expect(keyError("XPTO", "1")).toMatch(/Tipo/);
  });

  test("jogador não mexe nas chaves", async () => {
    expect((await POST(`${ADMIN}/PixKeys`, key(), S.ana)).status).toBe(403);
  });
});

describe("chave PIX em uso", () => {
  test("padrão das configurações: não desativa nem apaga", async () => {
    const { data } = await newKey();
    await cds.db.run(UPDATE("futebol.Settings", 1).set({ gameFeePix_ID: data.ID }));
    const off = await PATCH(`${ADMIN}/PixKeys(${data.ID})`, { active: false }, S.adm);
    expect(off.status).toBe(409);
    expect(msg(off)).toMatch(/diária do avulso nas configurações/);
    expect((await DELETE(`${ADMIN}/PixKeys(${data.ID})`, S.adm)).status).toBe(409);
    await cds.db.run(UPDATE("futebol.Settings", 1).set({ gameFeePix_ID: null }));
  });

  test("usada numa cobrança: desativa, mas não apaga", async () => {
    const { data } = await newKey();
    await cds.db.run(
      INSERT.into("futebol.Charges").entries({ player_ID: P.ana, chargeType: "OTHER", description: "Uniforme", amount: 50, pixKey_ID: data.ID }),
    );
    const del = await DELETE(`${ADMIN}/PixKeys(${data.ID})`, S.adm);
    expect(del.status).toBe(409);
    expect(msg(del)).toMatch(/cobranças.*desative/);
    expect((await PATCH(`${ADMIN}/PixKeys(${data.ID})`, { active: false }, S.adm)).status).toBe(200);
  });

  test("sem uso: apaga e fica no histórico", async () => {
    const { data } = await newKey();
    expect((await DELETE(`${ADMIN}/PixKeys(${data.ID})`, S.adm)).status).toBe(204);
    expect((await log(data.ID)).map((l) => l.action)).toContain("DELETE_PIX_KEY");
  });
});

describe("despesas", () => {
  test("cria com o mês do caixa e texto da categoria; jogador não vê", async () => {
    const res = await newExpense({ category: "BALL", description: "  Bola nova ", amount: 189.9 });
    expect(res.status).toBe(201);
    const row = await cds.db.run(SELECT.one.from("futebol.Expenses", res.data.ID));
    expect(row).toMatchObject({ cashMonth: "2026-11", description: "Bola nova" });
    const read = await GET(`${ADMIN}/Expenses(${res.data.ID})?$select=category_text,hasAttachment`, S.adm);
    expect(read.data).toMatchObject({ category_text: "Bola", hasAttachment: false });
    expect((await GET(`${ADMIN}/Expenses`, S.ana)).status).toBe(403);
    expect((await log(res.data.ID)).map((l) => l.action)).toEqual(["CREATE_EXPENSE"]);
  });

  test("campos obrigatórios e valor positivo", async () => {
    const res = await POST(`${ADMIN}/Expenses`, { description: " ", amount: 0 }, S.adm);
    expect(res.status).toBe(400);
    const text = JSON.stringify(res.data);
    for (const m of [/com o que foi o gasto/, /categoria/, /maior que zero/, /data da despesa/]) expect(text).toMatch(m);
    expect((await newExpense({ category: "PIZZA" })).status).toBe(400);
    expect((await newExpense({ event_ID: id() })).status).toBe(400);
  });

  test("editar a data muda o mês; apagar fica no histórico", async () => {
    const { data } = await newExpense();
    expect((await PATCH(`${ADMIN}/Expenses(${data.ID})`, { expenseDate: "2026-12-01", cashMonth: "1999-01" }, S.adm)).status).toBe(200);
    expect((await cds.db.run(SELECT.one.from("futebol.Expenses", data.ID))).cashMonth).toBe("2026-12");
    expect((await DELETE(`${ADMIN}/Expenses(${data.ID})`, S.adm)).status).toBe(204);
    const actions = (await log(data.ID)).map((l) => l.action).sort();
    expect(actions).toEqual(["CREATE_EXPENSE", "DELETE_EXPENSE", "UPDATE_EXPENSE"]);
  });
});

describe("anexo da despesa", () => {
  const url = (ID) => `/expenses/${ID}/attachment`;
  const put = (ID, body, type, who = "adm") => PUT(url(ID), body, { headers: { ...S[who].headers, "content-type": type } });

  test("admin envia e vê; jogador não", async () => {
    const { data } = await newExpense();
    expect((await put(data.ID, PNG, "image/png", "ana")).status).toBe(404);
    expect((await put(data.ID, PNG, "image/png")).status).toBe(204);
    const got = await GET(url(data.ID), { ...S.adm, responseType: "arraybuffer" });
    expect(got.status).toBe(200);
    expect(got.headers["content-type"]).toBe("image/png");
    expect(Buffer.from(got.data).equals(PNG)).toBe(true);
    expect((await GET(url(data.ID), S.ana)).status).toBe(404);
    const read = await GET(`${ADMIN}/Expenses(${data.ID})?$select=hasAttachment`, S.adm);
    expect(read.data.hasAttachment).toBe(true);
    expect((await log(data.ID)).map((l) => l.action)).toContain("ATTACH_EXPENSE_FILE");
  });

  test("mesmas regras do comprovante: tipo conferido e 1 MB", async () => {
    const { data } = await newExpense();
    expect((await put(data.ID, Buffer.from("<svg/>"), "image/svg+xml")).status).toBe(415);
    expect((await put(data.ID, Buffer.from("não é png"), "image/png")).status).toBe(415);
    expect((await put(data.ID, Buffer.alloc(1024 * 1024 + 1), "application/pdf")).status).toBe(413);
    expect((await GET(url(data.ID), S.adm)).status).toBe(404);
    expect((await put(id(), PNG, "image/png")).status).toBe(404);
  });
});

describe("saldo e entradas x saídas", () => {
  let EVENT;
  beforeAll(async () => {
    // Zera o caixa deste teste: só o que é criado aqui conta.
    await cds.db.run(cds.ql.DELETE.from("futebol.Expenses"));
    await cds.db.run(cds.ql.DELETE.from("futebol.Charges"));
    const [type] = await cds.db.run(SELECT.from("futebol.EventTypes").columns("ID").limit(1));
    EVENT = id();
    await cds.db.run(INSERT.into("futebol.Events").entries({ ID: EVENT, eventType_ID: type.ID, title: "Churrasco de fim de ano", eventDate: "2026-12-12", status: "OPEN" }));
  });

  test("saldo = aprovados − despesas (critério de aceite)", async () => {
    const empty = await GET(`${ADMIN}/Balance(1)`, S.adm);
    expect(money(empty.data)).toEqual([0, 0, 0]);

    const charges = [
      { amount: 80, status: "APPROVED", cashMonth: "2026-11" },
      { amount: 80, status: "APPROVED", cashMonth: "2026-12" },
      { amount: 45.5, status: "APPROVED", cashMonth: "2026-12", event_ID: EVENT },
      { amount: 80, status: "PENDING" }, // não entrou dinheiro
      { amount: 80, status: "REPORTED" },
      { amount: 80, status: "CANCELLED" },
    ];
    await cds.db.run(
      INSERT.into("futebol.Charges").entries(charges.map((c) => ({ player_ID: P.ana, chargeType: "OTHER", description: "Teste", ...c }))),
    );
    await newExpense({ amount: 120, expenseDate: "2026-11-20" });
    await newExpense({ amount: 30.25, expenseDate: "2026-12-12", category: "BARBECUE", event_ID: EVENT });

    const { data } = await GET(`${ADMIN}/Balance(1)`, S.adm);
    expect(money(data)).toEqual([205.5, 150.25, 55.25]);
  });

  test("aprovar pelo admin grava o mês do caixa no fuso do grupo", async () => {
    const ID = id();
    await cds.db.run(INSERT.into("futebol.Charges").entries({ ID, player_ID: P.ana, chargeType: "OTHER", description: "Camisa", amount: 10, status: "REPORTED" }));
    expect((await POST(`${ADMIN}/Charges(${ID})/AdminService.approve`, {}, S.adm)).status).toBe(200);
    const { cashMonth } = await cds.db.run(SELECT.one.from("futebol.Charges", ID));
    const tz = (await cds.db.run(SELECT.one.from("futebol.Settings", 1))).timeZone;
    const local = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit" }).format(new Date());
    expect(cashMonth).toBe(local.slice(0, 7));
    const after = await GET(`${ADMIN}/Balance(1)`, S.adm);
    expect(money(after.data)[2]).toBe(65.25);
    await cds.db.run(UPDATE("futebol.Charges", ID).set({ status: "CANCELLED" }));
  });

  test("V2 agregado (como o SmartChart pede): entradas e saídas por mês", async () => {
    const res = await GET(`/odata/v2/admin/CashflowEntries?$select=cashMonth,income,expense&$orderby=cashMonth&$format=json`, S.adm);
    expect(res.status).toBe(200);
    const rows = res.data.d.results.map((r) => [r.cashMonth, Number(r.income), Number(r.expense)]);
    expect(rows).toEqual([
      ["2026-11", 80, 120],
      ["2026-12", 125.5, 30.25],
    ]);
  });

  test("filtro por evento (prestação de contas)", async () => {
    const res = await GET(`/odata/v2/admin/CashflowEntries?$select=income,expense,net&$filter=event_ID eq guid'${EVENT}'&$format=json`, S.adm);
    expect(res.status).toBe(200);
    const [total] = res.data.d.results;
    expect([Number(total.income), Number(total.expense), Number(total.net)]).toEqual([45.5, 30.25, 15.25]);
    const lines = await GET(`${ADMIN}/CashflowEntries?$filter=event_ID eq ${EVENT}&$select=kind,description,eventTitle`, S.adm);
    expect(lines.data.value.map((l) => l.kind).sort()).toEqual(["EXPENSE", "INCOME"]);
    expect(lines.data.value[0].eventTitle).toBe("Churrasco de fim de ano");
  });

  test("jogador não vê o caixa", async () => {
    expect((await GET(`${ADMIN}/Balance(1)`, S.ana)).status).toBe(403);
  });
});
