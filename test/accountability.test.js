// Prestação de contas do evento (issue #28; seção 7.0.1): arrecadado (cobranças
// aprovadas) x custo real (despesas do caixa ligadas ao evento) = sobra ou falta,
// e o texto pronto para o grupo.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { balanceText, shareText } from "../srv/lib/accountability.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const ids = { adm: id(), ana: id(), bia: id() };
const ADMIN = "/odata/v4/admin";
const FIELDS = "accountIncome,accountReceivable,accountExpenses,accountBalance,accountProjected,accountPaid,accountOpen,accountResult,accountCriticality";
const S = {};

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  await insertPlayers(
      { ...base, ID: ids.adm, fullName: "Admin", email: "adm@x.com", cpf: "1", isAdmin: true },
      { ...base, ID: ids.ana, fullName: "Ana", email: "ana@x.com", cpf: "2" },
      { ...base, ID: ids.bia, fullName: "Bia", email: "bia@x.com", cpf: "3" },
    );
  for (const who of ["adm", "ana"]) S[who] = await loginAs(`${who}@x.com`);
});

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

/** Churrasco aberto, sem presenças: só o que a conta precisa. */
async function barbecue(title = "Churrasco do Zé") {
  const type = await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ name: "Churrasco" }));
  const ID = id();
  await cds.db.run(INSERT.into("futebol.Events").entries({ ID, eventType_ID: type.ID, title, eventDate: "2026-12-19", status: "OPEN", chargeMode: "PER_PERSON" }));
  return ID;
}
const charge = (eventId, player, amount, status) =>
  cds.db.run(
    INSERT.into("futebol.Charges").entries({ ID: id(), player_ID: ids[player], event_ID: eventId, chargeType: "EVENT", description: "Churrasco", amount, dueDate: "2026-12-22", status }),
  );
const expense = (eventId, description, amount) =>
  POST(`${ADMIN}/Expenses`, { expenseDate: "2026-12-18", description, category: "BARBECUE", amount, event_ID: eventId }, S.adm);
const account = async (eventId, select = FIELDS) => (await GET(`${ADMIN}/Events(${eventId})?$select=${select}`, S.adm)).data;

describe("sobra ou falta", () => {
  test("arrecadado (só aprovadas) − custo real (despesas do evento)", async () => {
    const eventId = await barbecue();
    const other = await barbecue("Outro evento");
    await charge(eventId, "ana", 50, "APPROVED");
    await charge(eventId, "bia", 60, "APPROVED");
    await charge(eventId, "ana", 25, "PENDING");
    await charge(eventId, "bia", 40, "REPORTED");
    await charge(eventId, "bia", 999, "CANCELLED"); // não conta
    await charge(other, "ana", 500, "APPROVED"); // de outro evento
    expect((await expense(eventId, "Carne", 70)).status).toBe(201);
    expect((await expense(eventId, "Carvão e gelo", 20.5)).status).toBe(201);
    await expense(other, "Quadra", 300);

    expect(await account(eventId)).toMatchObject({
      accountIncome: 110,
      accountReceivable: 65,
      accountExpenses: 90.5,
      accountBalance: 19.5,
      accountProjected: 84.5,
      accountPaid: 2,
      accountOpen: 2,
      accountCriticality: 3,
    });
    expect((await account(eventId)).accountResult).toMatch(/^Sobra de R\$\s19,50$/);
  });

  test("despesa maior que o arrecadado: falta; lançar e apagar despesa muda a conta", async () => {
    const eventId = await barbecue();
    await charge(eventId, "ana", 50, "APPROVED");
    const meat = await expense(eventId, "Carne", 80);
    let a = await account(eventId);
    expect(a).toMatchObject({ accountBalance: -30, accountCriticality: 1 });
    expect(a.accountResult).toMatch(/^Falta R\$\s30,00$/);

    expect((await DELETE(`${ADMIN}/Expenses(${meat.data.ID})`, S.adm)).status).toBe(204);
    await expense(eventId, "Carne", 50);
    a = await account(eventId);
    expect(a).toMatchObject({ accountBalance: 0, accountCriticality: 0, accountResult: "Empatou: nem sobra nem falta" });
  });

  test("evento sem nada: tudo zero", async () => {
    const eventId = await barbecue();
    expect(await account(eventId)).toMatchObject({ accountIncome: 0, accountExpenses: 0, accountBalance: 0, accountPaid: 0, accountOpen: 0 });
  });

  test("a lista de eventos traz a conta de cada um; jogador não vê", async () => {
    const a = await barbecue("Lista A");
    const b = await barbecue("Lista B");
    await charge(a, "ana", 10, "APPROVED");
    await expense(b, "Gelo", 15);
    const list = await GET(`${ADMIN}/Events?$filter=ID eq ${a} or ID eq ${b}&$select=ID,title,accountBalance`, S.adm);
    const byTitle = Object.fromEntries(list.data.value.map((r) => [r.title, r.accountBalance]));
    expect(byTitle).toEqual({ "Lista A": 10, "Lista B": -15 });
    expect((await GET(`${ADMIN}/Events(${a})`, S.ana)).status).toBe(403);
  });
});

describe("texto para o grupo", () => {
  test("resumo com totais e despesas, sem nomes de quem pagou", async () => {
    const eventId = await barbecue();
    await charge(eventId, "ana", 50, "APPROVED");
    await charge(eventId, "bia", 50, "PENDING");
    await expense(eventId, "Carne", 70);
    const { accountText } = await account(eventId, "accountText");
    const text = accountText.replace(/\u00a0/g, " ");
    expect(text).toContain("*Prestação de contas: Churrasco do Zé (19/12/2026)*");
    expect(text).toContain("Arrecadado: R$ 50,00 (1 pagamento(s))");
    expect(text).toContain("A receber: R$ 50,00 (1 em aberto)");
    expect(text).toContain("  • Carne: R$ 70,00");
    expect(text).toContain("*Falta R$ 20,00*");
    expect(text).toContain("Se todos pagarem: sobra de R$ 30,00");
    expect(text).not.toMatch(/Ana|Bia/);
  });

  test("funções puras: resultado e texto sem pendências", () => {
    expect(balanceText(12.3).replace(/\u00a0/g, " ")).toBe("Sobra de R$ 12,30");
    expect(balanceText(-5).replace(/\u00a0/g, " ")).toBe("Falta R$ 5,00");
    const text = shareText(
      { title: "Fim de ano", eventDate: "2026-12-20" },
      { income: 100, receivable: 0, expenses: 100, balance: 0, projected: 0, paidCharges: 2, openCharges: 0 },
    );
    expect(text).not.toContain("A receber");
    expect(text).not.toContain("Se todos pagarem");
    expect(text).toContain("*Empatou: nem sobra nem falta*");
  });
});

describe("despesa lançada pelo evento", () => {
  test("a despesa ligada ao evento aparece no caixa com o evento e entra no saldo", async () => {
    const eventId = await barbecue("Caixa");
    const res = await expense(eventId, "Pão de alho", 30);
    const read = await GET(`${ADMIN}/Expenses(${res.data.ID})?$select=eventTitle,cashMonth`, S.adm);
    expect(read.data).toMatchObject({ eventTitle: "Caixa", cashMonth: "2026-12" });
    const entries = await GET(`${ADMIN}/CashflowEntries?$filter=event_ID eq ${eventId}`, S.adm);
    expect(entries.data.value.map((e) => Number(e.expense))).toEqual([30]);
    // Mudar a despesa de evento tira da conta deste.
    const other = await barbecue("Outro");
    expect((await PATCH(`${ADMIN}/Expenses(${res.data.ID})`, { event_ID: other }, S.adm)).status).toBe(200);
    expect((await account(eventId)).accountExpenses).toBe(0);
    expect((await account(other)).accountExpenses).toBe(30);
  });
});
