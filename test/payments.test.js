// Pagamento pelo jogador (issue #19): comprovante (PUT/GET /charges/:id/receipt),
// "já paguei" (informPayment) com aviso aos admins, e o "pago no ano" do Financeiro.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PUT, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const P = { ana: id(), bia: id(), adm: id(), old: id() };
const S = {};

// Arquivos mínimos com a assinatura certa de cada tipo.
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(200, 7)]);
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(50, 1)]);
const PDF = Buffer.from("%PDF-1.4\n1 0 obj <<>> endobj\n%%EOF");

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  await insertPlayers(
      { ...base, ID: P.ana, fullName: "Ana Souza", nickname: "Aninha", email: "ana@pg.com", cpf: "52998224725" },
      { ...base, ID: P.bia, fullName: "Bia", email: "bia@pg.com", cpf: "39053344705" },
      { ...base, ID: P.adm, fullName: "Adm", email: "adm@pg.com", cpf: "11144477735", isAdmin: true },
      { ...base, ID: P.old, fullName: "Ex-admin", email: "old@pg.com", cpf: "15350946056", isAdmin: true, status: "INACTIVE" },
    );
  for (const n of ["ana", "bia", "adm"]) {
    const res = await POST("/odata/v4/auth/login", { email: `${n}@pg.com`, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[n] = { headers: { cookie: cookie.split(";")[0] } };
  }
});

afterEach(() => cds.db.run(UPDATE("futebol.Settings", 1).set({ requireReceipt: true })));

async function charge(over = {}) {
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Charges").entries({ ID, player_ID: P.ana, chargeType: "MONTHLY_FEE", description: "Mensalidade 12/2026", amount: 80, status: "PENDING", ...over }),
  );
  return ID;
}
const put = (ID, body, type, who = "ana") =>
  PUT(`/charges/${ID}/receipt`, body, { headers: { ...S[who].headers, "content-type": type } });
const download = (ID, who = "ana") => GET(`/charges/${ID}/receipt`, { ...S[who], responseType: "arraybuffer" });
const inform = (ID, who = "ana") => POST(`/odata/v4/player/MyCharges(${ID})/PlayerService.informPayment`, {}, S[who]);
const row = (ID) => cds.db.run(SELECT.one.from("futebol.Charges", ID).columns("status", "reportedAt", "receiptMimeType"));
const message = (res) => (Buffer.isBuffer(res.data) ? JSON.parse(res.data.toString()) : res.data).error.message;

describe("comprovante", () => {
  test("o dono envia foto ou PDF; o dono e o admin baixam; outro jogador não", async () => {
    const ID = await charge();
    expect((await put(ID, JPG, "image/jpeg")).status).toBe(204);
    expect((await row(ID)).receiptMimeType).toBe("image/jpeg");

    const mine = await download(ID);
    expect(mine.status).toBe(200);
    expect(mine.headers["content-type"]).toBe("image/jpeg");
    expect(mine.headers["cache-control"]).toBe("private, no-store");
    expect(mine.headers["content-security-policy"]).toMatch(/^sandbox/);
    expect(Buffer.from(mine.data).equals(JPG)).toBe(true);
    expect((await download(ID, "adm")).status).toBe(200);
    expect((await download(ID, "bia")).status).toBe(404);
    expect((await GET(`/charges/${ID}/receipt`)).status).toBe(401);

    // Trocar pelo PDF enquanto ainda não informou.
    expect((await put(ID, PDF, "application/pdf")).status).toBe(204);
    const pdf = await download(ID);
    expect([pdf.headers["content-type"], pdf.headers["content-disposition"]]).toEqual(["application/pdf", `inline; filename="comprovante-${ID.slice(0, 8)}.pdf"`]);
    expect(pdf.headers["content-security-policy"]).toBeUndefined();
    expect((await put(ID, PNG, "image/png")).status).toBe(204);
  });

  test("tipo, conteúdo e tamanho conferidos", async () => {
    const ID = await charge();
    const svg = await put(ID, Buffer.from("<svg onload=alert(1)>"), "image/svg+xml");
    expect([svg.status, svg.data.error.message]).toEqual([415, "Envie uma foto (JPG, PNG ou WebP) ou um PDF"]);
    const fake = await put(ID, Buffer.from("<html>"), "application/pdf");
    expect([fake.status, fake.data.error.message]).toEqual([415, "O arquivo não é do tipo informado. Envie uma foto ou um PDF"]);
    const big = await put(ID, Buffer.concat([Buffer.from("%PDF-"), Buffer.alloc(1024 * 1024)]), "application/pdf");
    expect([big.status, big.data.error.message]).toEqual([413, "Arquivo maior que 1 MB. Envie uma foto menor ou um PDF mais leve"]);
    expect((await put(ID, Buffer.alloc(0), "image/jpeg")).status).toBe(400);
    expect((await row(ID)).receiptMimeType).toBeNull();
    expect(message(await download(ID))).toBe("Esta cobrança ainda não tem comprovante");
  });

  test("só o dono envia, e só com a cobrança em aberto", async () => {
    const ID = await charge();
    expect((await put(ID, JPG, "image/jpeg", "bia")).status).toBe(404);
    expect((await put(ID, JPG, "image/jpeg", "adm")).status).toBe(404);
    expect((await put("nao-existe", JPG, "image/jpeg")).status).toBe(404);
    for (const status of ["REPORTED", "APPROVED", "CANCELLED"]) {
      const res = await put(await charge({ status }), JPG, "image/jpeg");
      expect(res.status).toBe(409);
    }
    expect((await put(await charge({ status: "REJECTED" }), JPG, "image/jpeg")).status).toBe(204);
  });
});

describe("já paguei", () => {
  test("com comprovante: vai para Em análise e avisa os admins ativos", async () => {
    const ID = await charge();
    const noReceipt = await inform(ID);
    expect([noReceipt.status, noReceipt.data.error.message]).toEqual([409, "Envie o comprovante antes de informar o pagamento"]);

    await put(ID, PDF, "application/pdf");
    const res = await inform(ID);
    expect(res.status).toBe(200);
    expect(res.data).toMatchObject({ status: "REPORTED" });
    const saved = await row(ID);
    expect(saved.status).toBe("REPORTED");
    expect(saved.reportedAt).toBeTruthy();

    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ link: `/admin/#/pagamentos/${ID}` }));
    expect(notes.map((n) => n.player_ID)).toEqual([P.adm]); // o admin inativo não recebe
    expect(notes[0].title).toBe("Pagamento para conferir: Aninha");
    expect(notes[0].text).toBe("Aninha informou o pagamento de Mensalidade 12/2026 (R$ 80,00). Confira o comprovante e aprove ou rejeite.");

    // De novo, ou trocar o comprovante depois de informar: não.
    expect(message(await inform(ID))).toBe("Você já informou este pagamento. Aguarde a conferência");
    expect((await put(ID, JPG, "image/jpeg")).status).toBe(409);
  });

  test("rejeitada pode ser informada de novo; paga e cancelada não", async () => {
    const rejected = await charge({ status: "REJECTED", rejectionReason: "Valor errado", receiptMimeType: "image/jpeg" });
    await put(rejected, JPG, "image/jpeg");
    expect((await inform(rejected)).status).toBe(200);
    expect(message(await inform(await charge({ status: "APPROVED" })))).toBe("Esta cobrança já foi paga");
    expect(message(await inform(await charge({ status: "CANCELLED" })))).toBe("Esta cobrança foi cancelada");
  });

  test("sem exigir comprovante na configuração, informa direto", async () => {
    await cds.db.run(UPDATE("futebol.Settings", 1).set({ requireReceipt: false }));
    const ID = await charge();
    expect((await inform(ID)).status).toBe(200);
    expect((await row(ID)).status).toBe("REPORTED");
  });

  test("dois cliques ao mesmo tempo: muda uma vez e avisa uma vez", async () => {
    const ID = await charge();
    await put(ID, JPG, "image/jpeg");
    const results = await Promise.all([inform(ID), inform(ID)]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await cds.db.run(SELECT.from("futebol.Notifications").where({ link: `/admin/#/pagamentos/${ID}` }))).toHaveLength(1);
  });

  test("só nas próprias cobranças; pelo V2 também", async () => {
    const ID = await charge();
    await put(ID, JPG, "image/jpeg");
    expect([403, 404]).toContain((await inform(ID, "bia")).status);
    const v2 = await POST(`/odata/v2/player/MyCharges_informPayment?ID=guid'${ID}'`, {}, S.ana);
    expect(v2.status).toBe(200);
    expect((await row(ID)).status).toBe("REPORTED");
  });
});

describe("Financeiro", () => {
  test("MyCharges: aceita pagamento e tem comprovante", async () => {
    const open = await charge({ receiptMimeType: "image/png" });
    const reported = await charge({ status: "REPORTED" });
    const { data } = await GET(`/odata/v4/player/MyCharges?$select=ID,payable,hasReceipt&$filter=ID eq ${open} or ID eq ${reported}`, S.ana);
    const byId = Object.fromEntries(data.value.map((c) => [c.ID, c]));
    expect(byId[open]).toMatchObject({ payable: true, hasReceipt: true });
    expect(byId[reported]).toMatchObject({ payable: false, hasReceipt: false });
  });

  test("pago no ano: aprovadas desde 1º de janeiro, só do jogador", async () => {
    const year = new Date().getUTCFullYear();
    await cds.db.run(
      INSERT.into("futebol.Charges").entries(
        { player_ID: P.bia, chargeType: "OTHER", amount: 30, status: "APPROVED", approvedAt: `${year}-03-01T12:00:00Z` },
        { player_ID: P.bia, chargeType: "OTHER", amount: 20.5, status: "APPROVED", approvedAt: `${year}-06-01T12:00:00Z` },
        { player_ID: P.bia, chargeType: "OTHER", amount: 99, status: "APPROVED", approvedAt: `${year - 1}-12-15T12:00:00Z` },
        { player_ID: P.bia, chargeType: "OTHER", amount: 40, status: "REPORTED" },
      ),
    );
    const { data } = await GET("/odata/v4/player/Me", S.bia);
    expect(Number(data.value[0].paidThisYear)).toBe(50.5);
  });
});

test("cobrança sem o código gravado: MyCharges calcula o PIX na hora", async () => {
  const key = id();
  await cds.db.run(INSERT.into("futebol.PixKeys").entries({ ID: key, keyType: "EMAIL", keyValue: "caixa@g.com", receiverName: "Caixa", city: "Recife" }));
  const ID = await charge({ pixKey_ID: key });
  const { data } = await GET(`/odata/v4/player/MyCharges(${ID})?$select=ID,pixCopyPaste,qrCodeUrl`, S.ana);
  expect(data.pixCopyPaste).toMatch(/^000201.*540580\.00.*6006RECIFE/);
  expect(data.qrCodeUrl).toBe(`/pix/qrcode/${ID}.png`);
  const paid = await charge({ pixKey_ID: key, status: "APPROVED" });
  expect((await GET(`/odata/v4/player/MyCharges(${paid})?$select=ID,pixCopyPaste`, S.ana)).data.pixCopyPaste).toBeNull();
});
