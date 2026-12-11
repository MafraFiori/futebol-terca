// Cobranças (issue #18): mensalidades por competência (idempotente), diária do
// avulso ao confirmar um jogo e cancelada se ele desistir até o prazo, e MyCharges.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { parseBrCode, txidFor } from "../srv/lib/pix.js";
import { addDays, localDate } from "../srv/lib/time.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE, DELETE } = cds.ql;
const PASSWORD = "senha-certa-123";
const id = () => cds.utils.uuid();
const today = localDate(new Date(), "America/Sao_Paulo");
const GENERATE = "/odata/v4/admin/generateMonthlyFees";
const MY_EVENTS = "/odata/v4/player/MyEvents";
const MY_CHARGES = "/odata/v4/player/MyCharges";

// mon1/mon2: mensalistas ativos; off: mensalista inativo; avu: avulso; adm: admin (mensalista).
const P = { mon1: id(), mon2: id(), off: id(), avu: id(), adm: id() };
const S = {};
const monthlyKey = id();
const gameKey = id();

const cpfs = ["52998224725", "39053344705", "11144477735", "15350946056", "07068093868"];
beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, position: "OUTFIELD" };
  await cds.db.run(
    INSERT.into("futebol.Players").entries(
      { ...base, ID: P.mon1, fullName: "Mona", email: "mon1@c.com", cpf: cpfs[0], status: "ACTIVE", playerType: "MONTHLY" },
      { ...base, ID: P.mon2, fullName: "Moacir", email: "mon2@c.com", cpf: cpfs[1], status: "ACTIVE", playerType: "MONTHLY" },
      { ...base, ID: P.off, fullName: "Otto", email: "off@c.com", cpf: cpfs[2], status: "INACTIVE", playerType: "MONTHLY" },
      { ...base, ID: P.avu, fullName: "Ava", email: "avu@c.com", cpf: cpfs[3], status: "ACTIVE", playerType: "DROP_IN" },
      { ...base, ID: P.adm, fullName: "Adm", email: "adm@c.com", cpf: cpfs[4], status: "ACTIVE", playerType: "MONTHLY", isAdmin: true },
    ),
  );
  await cds.db.run(
    INSERT.into("futebol.PixKeys").entries(
      { ID: monthlyKey, description: "Mensalidade", keyType: "EMAIL", keyValue: "caixa@grupo.com", receiverName: "Tesoureiro", city: "São Paulo" },
      { ID: gameKey, description: "Diária", keyType: "CPF", keyValue: "529.982.247-25", receiverName: "Organizador", city: "Campinas" },
    ),
  );
  for (const n of ["mon1", "avu", "adm"]) S[n] = await login(`${n}@c.com`);
});

beforeEach(() => setSettings({ monthlyFee: 80, dropInGameFee: 25, dueDay: 10, paymentDeadlineDays: 3, monthlyFeePix_ID: monthlyKey, gameFeePix_ID: gameKey }));
afterAll(() => setSettings({ monthlyFee: null, dropInGameFee: null, monthlyFeePix_ID: null, gameFeePix_ID: null }));

async function login(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}
const setSettings = (data) => cds.db.run(UPDATE("futebol.Settings", 1).set(data));
const chargesOf = (where) => cds.db.run(SELECT.from("futebol.Charges").where(where).orderBy("createdAt"));
const generate = (referenceMonth, who = "adm") => POST(GENERATE, { referenceMonth }, S[who]);

describe("mensalidades", () => {
  const month = "2031-03";

  test("uma por mensalista ativo, com vencimento, PIX e aviso", async () => {
    const res = await generate(month);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ referenceMonth: month, created: 3, skipped: 0 }); // mon1, mon2, adm

    const charges = await chargesOf({ chargeType: "MONTHLY_FEE", referenceMonth: month });
    expect(charges.map((c) => c.player_ID).sort()).toEqual([P.mon1, P.mon2, P.adm].sort());
    const c = charges.find((x) => x.player_ID === P.mon1);
    expect(c).toMatchObject({ status: "PENDING", dueDate: "2031-03-10", description: "Mensalidade 03/2031", pixKey_ID: monthlyKey, txid: txidFor(c.ID) });
    expect(Number(c.amount)).toBe(80);
    expect(c.qrCodeUrl).toBe(`/pix/qrcode/${c.ID}.png`);
    expect(parseBrCode(c.pixCopyPaste)).toMatchObject({ 26: { "01": "caixa@grupo.com" }, 54: "80.00", 59: "TESOUREIRO", 62: { "05": c.txid } });

    const note = await cds.db.run(SELECT.one.from("futebol.Notifications").where({ player_ID: P.mon1, link: `#/financeiro/${c.ID}` }));
    expect(note.title).toBe("Nova cobrança: Mensalidade 03/2031");
    expect(note.text).toBe("Mensalidade 03/2031: R$\u00a080,00, vence em 10/03/2031. Pague com PIX no app.");

    const log = await cds.db.run(SELECT.one.from("futebol.AuditLog").where({ action: "GENERATE_MONTHLY_FEES", entityKey: month }));
    expect(JSON.parse(log.details)).toMatchObject({ created: 3, skipped: 0 });
  });

  test("rodar de novo não duplica; cancelada conta como dispensa; mensalista novo entra", async () => {
    expect((await generate(month)).data).toMatchObject({ created: 0, skipped: 3 });

    await cds.db.run(UPDATE("futebol.Charges").set({ status: "CANCELLED" }).where({ player_ID: P.mon2, referenceMonth: month }));
    expect((await generate(month)).data).toMatchObject({ created: 0, skipped: 3 });

    await cds.db.run(UPDATE("futebol.Players", P.avu).set({ playerType: "MONTHLY" }));
    try {
      expect((await generate(month)).data).toMatchObject({ created: 1, skipped: 3 });
    } finally {
      await cds.db.run(UPDATE("futebol.Players", P.avu).set({ playerType: "DROP_IN" }));
    }
    expect(await chargesOf({ chargeType: "MONTHLY_FEE", referenceMonth: month })).toHaveLength(4);
  });

  test("duas gerações ao mesmo tempo não duplicam", async () => {
    const [a, b] = await Promise.all([generate("2031-04"), generate("2031-04")]);
    expect([a.status, b.status]).toEqual([200, 200]);
    expect(a.data.created + b.data.created).toBe(3);
    expect(await chargesOf({ referenceMonth: "2031-04" })).toHaveLength(3);
  });

  test("sem efeito retroativo: mudar valor e chave não altera o que já foi gerado", async () => {
    const before = await chargesOf({ referenceMonth: month, player_ID: P.mon1 });
    await setSettings({ monthlyFee: 95, monthlyFeePix_ID: gameKey });
    const after = await chargesOf({ referenceMonth: month, player_ID: P.mon1 });
    expect(after).toEqual(before);
    await generate("2031-05");
    const next = (await chargesOf({ referenceMonth: "2031-05", player_ID: P.mon1 }))[0];
    expect([Number(next.amount), next.pixKey_ID]).toEqual([95, gameKey]);
  });

  test("competência inválida, valor não definido, sem chave PIX e quem não é admin", async () => {
    const bad = await generate("2031-13");
    expect([bad.status, bad.data.error.message]).toEqual([400, "Informe a competência no formato AAAA-MM, ex.: 2026-12"]);
    expect((await generate("março")).status).toBe(400);

    await setSettings({ monthlyFee: null });
    const noFee = await generate("2031-06");
    expect([noFee.status, noFee.data.error.message]).toEqual([400, "Defina o valor da mensalidade nas configurações antes de gerar as cobranças"]);
    expect(await chargesOf({ referenceMonth: "2031-06" })).toHaveLength(0);

    // Sem chave: a cobrança nasce, mas sem PIX (o QR responde "sem chave PIX").
    await setSettings({ monthlyFee: 80, monthlyFeePix_ID: null });
    expect((await generate("2031-07")).data.created).toBe(3);
    const c = (await chargesOf({ referenceMonth: "2031-07" }))[0];
    expect([c.pixKey_ID, c.pixCopyPaste, c.txid]).toEqual([null, null, null]);

    expect((await generate("2031-08", "mon1")).status).toBe(403);
  });

  test("pelo OData V2, como o app admin chama", async () => {
    const res = await POST("/odata/v2/admin/generateMonthlyFees?referenceMonth='2031-09'", {}, S.adm);
    expect(res.status).toBe(200);
    expect(res.data.d.generateMonthlyFees ?? res.data.d).toMatchObject({ created: 3 });
  });
});

describe("diária do avulso", () => {
  let match;
  beforeAll(async () => {
    match = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  });

  /** Jogo aberto daqui a 5 dias com presença PENDING para avu, mon1 e adm. */
  async function openGame(over = {}) {
    const ID = id();
    const date = addDays(today, 5);
    await cds.db.run(
      INSERT.into("futebol.Events").entries({
        ID, eventType_ID: match, title: "Jogo de terça", eventDate: date, startTime: "20:00:00", status: "OPEN",
        outfieldSlots: 10, goalkeeperSlots: 1, confirmationDeadline: `${date}T19:00:00Z`, chargeMode: "PER_PERSON",
        pixKey_ID: gameKey, paymentDeadline: addDays(date, 3), ...over,
      }),
    );
    const att = {};
    for (const n of ["avu", "mon1", "adm"]) {
      att[n] = id();
      await cds.db.run(INSERT.into("futebol.Attendances").entries({ ID: att[n], event_ID: ID, player_ID: P[n], status: "PENDING", position: "OUTFIELD" }));
    }
    return { ID, date, att };
  }
  const act = (who, attId, action) => POST(`${MY_EVENTS}(${attId})/PlayerService.${action}`, {}, S[who]);
  const dropInCharges = (event_ID) => chargesOf({ event_ID, player_ID: P.avu, chargeType: "PER_GAME" });

  test("avulso confirma: diária com o valor, o PIX e o prazo do evento; mensalista não paga", async () => {
    const g = await openGame();
    const res = await act("avu", g.att.avu, "confirm");
    expect(res.status).toBe(200);
    const [c] = await dropInCharges(g.ID);
    expect(res.data).toMatchObject({ status: "CONFIRMED", chargeId: c.ID });
    expect(Number(res.data.chargeAmount)).toBe(25);
    expect(c).toMatchObject({ status: "PENDING", pixKey_ID: gameKey, dueDate: addDays(g.date, 3) });
    expect(c.description).toBe(`Diária: Jogo de terça ${g.date.slice(8, 10)}/${g.date.slice(5, 7)}`);
    expect(parseBrCode(c.pixCopyPaste)).toMatchObject({ 26: { "01": "52998224725" }, 54: "25.00", 60: "CAMPINAS" });
    const note = await cds.db.run(SELECT.one.from("futebol.Notifications").where({ link: `#/financeiro/${c.ID}` }));
    expect(note.text).toMatch(/^Diária do jogo de .+: R\$\u00a025,00, vence em \d\d\/\d\d\/\d{4}\. Pague com PIX no app\.$/);

    const res2 = await act("mon1", g.att.mon1, "confirm");
    expect(res2.data).toMatchObject({ status: "CONFIRMED", chargeId: null });
    expect(await chargesOf({ event_ID: g.ID, player_ID: P.mon1 })).toHaveLength(0);
  });

  test("sem prazo de pagamento no evento: data do jogo + prazo da configuração", async () => {
    const g = await openGame({ paymentDeadline: null, pixKey_ID: null });
    await act("avu", g.att.avu, "confirm");
    const [c] = await dropInCharges(g.ID);
    expect([c.dueDate, c.pixKey_ID]).toEqual([addDays(g.date, 3), gameKey]);
  });

  test("desistiu até o prazo: diária cancelada; reconfirmou: diária nova", async () => {
    const g = await openGame();
    await act("avu", g.att.avu, "confirm");
    expect((await act("avu", g.att.avu, "decline")).status).toBe(200);
    expect((await dropInCharges(g.ID)).map((c) => c.status)).toEqual(["CANCELLED"]);

    const again = await act("avu", g.att.avu, "confirm");
    const charges = await dropInCharges(g.ID);
    expect(charges.map((c) => c.status)).toEqual(["CANCELLED", "PENDING"]);
    expect(again.data.chargeId).toBe(charges[1].ID);
  });

  test("desistiu depois do prazo: a diária continua; reconfirmar não cria outra", async () => {
    const g = await openGame();
    await act("avu", g.att.avu, "confirm");
    await cds.db.run(UPDATE("futebol.Events", g.ID).set({ confirmationDeadline: new Date(Date.now() - 60_000).toISOString() }));
    expect((await act("avu", g.att.avu, "decline")).status).toBe(200);
    expect((await dropInCharges(g.ID)).map((c) => c.status)).toEqual(["PENDING"]);

    const again = await act("avu", g.att.avu, "confirm"); // tardia permitida e com vaga
    expect(again.data.status).toBe("CONFIRMED");
    const charges = await dropInCharges(g.ID);
    expect(charges).toHaveLength(1);
    expect(again.data.chargeId).toBe(charges[0].ID);
  });

  test("na lista de espera não paga; promovido, a diária nasce", async () => {
    const g = await openGame({ outfieldSlots: 1 });
    await act("mon1", g.att.mon1, "confirm");
    const waiting = await act("avu", g.att.avu, "confirm");
    expect(waiting.data).toMatchObject({ status: "WAITLIST", chargeId: null });
    expect(await dropInCharges(g.ID)).toHaveLength(0);

    await act("mon1", g.att.mon1, "decline");
    const [c] = await dropInCharges(g.ID);
    expect(c).toMatchObject({ status: "PENDING" });
    expect((await cds.db.run(SELECT.one.from("futebol.Attendances", g.att.avu))).status).toBe("CONFIRMED");
  });

  test("jogo gratuito ou diária não definida: sem cobrança", async () => {
    const free = await openGame({ chargeMode: "FREE" });
    expect((await act("avu", free.att.avu, "confirm")).data.chargeId).toBeNull();
    expect(await dropInCharges(free.ID)).toHaveLength(0);

    await setSettings({ dropInGameFee: null });
    const g = await openGame();
    expect((await act("avu", g.att.avu, "confirm")).data.chargeId).toBeNull();
    expect(await dropInCharges(g.ID)).toHaveLength(0);
  });

  test("cancelar o evento cancela a diária em aberto", async () => {
    const g = await openGame();
    await act("avu", g.att.avu, "confirm");
    expect((await POST(`/odata/v4/admin/Events(${g.ID})/AdminService.cancel`, { reason: "Chuva" }, S.adm)).status).toBe(204);
    expect((await dropInCharges(g.ID)).map((c) => c.status)).toEqual(["CANCELLED"]);
  });
});

describe("MyCharges", () => {
  test("só as próprias cobranças, com PIX, cor do status e vencida", async () => {
    await cds.db.run(DELETE.from("futebol.Charges").where({ player_ID: P.mon1, referenceMonth: { like: "2025-%" } }));
    const old = id();
    const other = id();
    await cds.db.run(
      INSERT.into("futebol.Charges").entries(
        { ID: old, player_ID: P.mon1, chargeType: "MONTHLY_FEE", referenceMonth: "2025-01", amount: 80, dueDate: "2025-01-10", status: "PENDING" },
        { ID: other, player_ID: P.mon2, chargeType: "MONTHLY_FEE", referenceMonth: "2025-01", amount: 80, dueDate: "2025-01-10" },
      ),
    );
    const { data } = await GET(`${MY_CHARGES}?$select=ID,player_ID,status,status_text,chargeType_text,statusCriticality,overdue,pixCopyPaste,pixReceiverName,pixKeyValue,referenceMonth`, S.mon1);
    expect(data.value.every((c) => c.player_ID === P.mon1)).toBe(true);
    expect(data.value.find((c) => c.ID === other)).toBeUndefined();
    expect(data.value.find((c) => c.ID === old)).toMatchObject({ status_text: "Pendente", chargeType_text: "Mensalidade", statusCriticality: 1, overdue: true });

    const fee = data.value.find((c) => c.referenceMonth === "2031-03");
    expect(fee).toMatchObject({ overdue: false, pixReceiverName: "Tesoureiro", pixKeyValue: "caixa@grupo.com" });
    expect(fee.pixCopyPaste).toMatch(/^000201/);

    expect((await GET(`${MY_CHARGES}(${other})`, S.mon1)).status).toBe(404);
  });

  test("V2 e $metadata: sem comprovante nem dados de aprovação de outros", async () => {
    const res = await GET("/odata/v2/player/MyCharges?$top=1", S.mon1);
    expect(res.status).toBe(200);
    const md = (await GET("/odata/v2/player/$metadata", S.mon1)).data;
    const entity = md.match(/<EntityType Name="MyCharges">[\s\S]*?<\/EntityType>/)[0];
    expect(entity).not.toMatch(/Name="receipt"|Name="approvedBy/);
  });
});
