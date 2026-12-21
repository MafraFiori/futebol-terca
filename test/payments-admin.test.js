// Pagamentos no app admin (issue #20): aprovar, rejeitar com motivo, cancelar,
// várias de uma vez, cobrança avulsa com PIX, avisos ao jogador e AuditLog.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { parseBrCode, txidFor } from "../srv/lib/pix.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const P = { ana: id(), adm: id(), off: id() };
const S = {};
const KEY = id();
const OFF_KEY = id();
const BASE = "/odata/v4/admin/Charges";

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  await insertPlayers(
      { ...base, ID: P.ana, fullName: "Ana Souza", email: "ana@pa.com", cpf: "52998224725" },
      { ...base, ID: P.adm, fullName: "Tesoureiro", email: "adm@pa.com", cpf: "39053344705", isAdmin: true },
      { ...base, ID: P.off, fullName: "Otto", email: "off@pa.com", cpf: "11144477735", status: "INACTIVE" },
    );
  await cds.db.run(
    INSERT.into("futebol.PixKeys").entries(
      { ID: KEY, description: "Caixa", keyType: "EMAIL", keyValue: "caixa@g.com", receiverName: "Caixa", city: "Recife" },
      { ID: OFF_KEY, description: "Antiga", keyType: "EMAIL", keyValue: "velha@g.com", receiverName: "Velha", city: "Recife", active: false },
    ),
  );
  await cds.db.run(UPDATE("futebol.Settings", 1).set({ monthlyFeePix_ID: KEY }));
  for (const n of ["ana", "adm"]) {
    const res = await POST("/odata/v4/auth/login", { email: `${n}@pa.com`, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[n] = { headers: { cookie: cookie.split(";")[0] } };
  }
});

async function charge(over = {}) {
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Charges").entries({ ID, player_ID: P.ana, chargeType: "MONTHLY_FEE", description: "Mensalidade 12/2026", amount: 80, status: "REPORTED", dueDate: "2026-12-10", ...over }),
  );
  return ID;
}
const act = (ID, action, body = {}, who = "adm") => POST(`${BASE}(${ID})/AdminService.${action}`, body, S[who]);
const row = (ID) => cds.db.run(SELECT.one.from("futebol.Charges", ID));
const notes = (ID) => cds.db.run(SELECT.from("futebol.Notifications").where({ player_ID: P.ana, link: `#/financeiro/${ID}` }));
const log = (ID) => cds.db.run(SELECT.from("futebol.AuditLog").where({ entityKey: ID }).orderBy("createdAt"));

describe("aprovar", () => {
  test("em análise → aprovada, com quem e quando; jogador avisado; AuditLog", async () => {
    const ID = await charge({ rejectionReason: "antigo" });
    const res = await act(ID, "approve");
    expect(res.status).toBe(200);
    const c = await row(ID);
    expect(c).toMatchObject({ status: "APPROVED", approvedBy_ID: P.adm, rejectionReason: null });
    expect(c.approvedAt).toBeTruthy();
    const [n] = await notes(ID);
    expect(n.title).toBe("Pagamento aprovado");
    expect(n.text).toBe("Seu pagamento de Mensalidade 12/2026 (R$ 80,00) foi aprovado. Obrigado!");
    const [entry] = await log(ID);
    expect(entry.action).toBe("APPROVE_PAYMENT");
    expect(JSON.parse(entry.details)).toMatchObject({ from: "REPORTED", to: "APPROVED" });
    expect(entry.createdBy).toBe(P.adm);

    expect((await act(ID, "approve")).data.error.message).toBe("Esta cobrança já foi aprovada");
  });

  test("pendente (pagou por fora) também; cancelada não", async () => {
    const ID = await charge({ status: "PENDING" });
    expect((await act(ID, "approve")).status).toBe(200);
    const off = await act(await charge({ status: "CANCELLED" }), "approve");
    expect([off.status, off.data.error.message]).toEqual([409, "Esta cobrança foi cancelada"]);
  });

  test("várias de uma vez no mesmo $batch do V2, como a tabela manda", async () => {
    const ids = [await charge(), await charge(), await charge({ status: "APPROVED" })];
    const parts = ids
      .map((ID, i) => [
        `--batch`,
        `Content-Type: multipart/mixed; boundary=cs${i}`,
        ``,
        `--cs${i}`,
        `Content-Type: application/http`,
        `Content-Transfer-Encoding: binary`,
        ``,
        `POST Charges_approve?ID=guid'${ID}' HTTP/1.1`,
        `Content-Type: application/json`,
        `Content-Length: 2`,
        ``,
        `{}`,
        `--cs${i}--`,
      ].join("\r\n"))
      .join("\r\n");
    const body = `${parts}\r\n--batch--\r\n`;
    const res = await POST("/odata/v2/admin/$batch", body, {
      headers: { ...S.adm.headers, "Content-Type": "multipart/mixed; boundary=batch" },
    });
    expect(res.status).toBe(202);
    expect((await row(ids[0])).status).toBe("APPROVED");
    expect((await row(ids[1])).status).toBe("APPROVED");
    expect(String(res.data)).toContain("Esta cobrança já foi aprovada"); // a terceira falha sozinha
  });

  test("dois admins ao mesmo tempo: muda uma vez", async () => {
    const ID = await charge();
    const results = await Promise.all([act(ID, "approve"), act(ID, "approve")]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    expect(await notes(ID)).toHaveLength(1);
  });

  test("jogador comum não aprova", async () => {
    expect((await act(await charge(), "approve", {}, "ana")).status).toBe(403);
  });
});

describe("rejeitar e cancelar", () => {
  test("rejeitar exige motivo e só vale para pagamento informado", async () => {
    const ID = await charge();
    const noReason = await act(ID, "reject", { reason: "  " });
    expect([noReason.status, noReason.data.error.message]).toEqual([400, "Diga o motivo da rejeição: o jogador vê o texto"]);
    expect((await act(ID, "reject", { reason: "Valor diferente: veio R$ 50" })).status).toBe(200);
    expect(await row(ID)).toMatchObject({ status: "REJECTED", rejectionReason: "Valor diferente: veio R$ 50" });
    const [n] = await notes(ID);
    expect(n.text).toBe("O pagamento de Mensalidade 12/2026 (R$ 80,00) foi rejeitado: Valor diferente: veio R$ 50. Confira e envie de novo.");
    expect((await log(ID))[0].action).toBe("REJECT_PAYMENT");

    const pending = await act(await charge({ status: "PENDING" }), "reject", { reason: "x" });
    expect([pending.status, pending.data.error.message]).toEqual([409, "Só dá para rejeitar um pagamento informado (Em análise)"]);
  });

  test("cancelar pendente, rejeitada ou em análise; aprovada não", async () => {
    for (const status of ["PENDING", "REJECTED", "REPORTED"]) {
      const ID = await charge({ status });
      expect((await act(ID, "cancel", { reason: "Lançada em dobro" })).status).toBe(200);
      expect((await row(ID)).status).toBe("CANCELLED");
      expect((await notes(ID))[0].text).toBe("A cobrança Mensalidade 12/2026 (R$ 80,00) foi cancelada. Motivo: Lançada em dobro");
      expect((await log(ID))[0].action).toBe("CANCEL_CHARGE");
    }
    expect((await act(await charge({ status: "APPROVED" }), "cancel")).status).toBe(409);
  });
});

describe("cobrança avulsa", () => {
  test("cria com PIX, vencimento padrão e aviso ao jogador", async () => {
    const res = await POST(BASE, { player_ID: P.ana, description: "Bola nova", amount: 15.5, status: "APPROVED", approvedBy_ID: P.adm }, S.adm);
    expect(res.status).toBe(201);
    const c = await row(res.data.ID);
    // status e aprovação vindos do cliente são ignorados.
    expect(c).toMatchObject({ status: "PENDING", chargeType: "OTHER", pixKey_ID: KEY, approvedBy_ID: null, txid: txidFor(c.ID) });
    expect(c.dueDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(parseBrCode(c.pixCopyPaste)).toMatchObject({ 54: "15.50", 60: "RECIFE" });
    const [n] = await cds.db.run(SELECT.from("futebol.Notifications").where({ link: `#/financeiro/${c.ID}` }));
    expect(n.title).toBe("Nova cobrança: Bola nova");
    expect((await log(c.ID))[0].action).toBe("CREATE_CHARGE");
  });

  test("validações", async () => {
    const post = (data) => POST(BASE, { player_ID: P.ana, description: "X", amount: 10, ...data }, S.adm);
    expect((await post({ player_ID: null })).data.error.message).toBe("Escolha o jogador");
    expect((await post({ player_ID: P.off })).data.error.message).toBe("Este jogador está inativo");
    expect((await post({ description: " " })).data.error.message).toBe("Descreva a cobrança, ex.: Bola nova");
    expect((await post({ amount: 0 })).data.error.message).toBe("Informe um valor maior que zero");
    expect((await post({ chargeType: "MONTHLY_FEE" })).data.error.message).toBe("Mensalidade precisa da competência (AAAA-MM)");
    expect((await post({ pixKey_ID: OFF_KEY })).data.error.message).toBe("Escolha uma chave PIX ativa");
  });

  test("não se edita nem se exclui", async () => {
    const ID = await charge();
    expect((await PATCH(`${BASE}(${ID})`, { amount: 1 }, S.adm)).status).toBe(405);
    expect((await DELETE(`${BASE}(${ID})`, S.adm)).status).toBe(405);
  });
});

describe("lista", () => {
  test("nome do jogador, cor, vencida e comprovante; sem o arquivo do comprovante", async () => {
    const ID = await charge({ status: "PENDING", dueDate: "2025-01-10", receiptMimeType: "image/jpeg" });
    const { data } = await GET(`${BASE}(${ID})?$select=ID,playerName,status_text,statusCriticality,overdue,hasReceipt`, S.adm);
    expect(data).toMatchObject({ playerName: "Ana Souza", status_text: "Pendente", statusCriticality: 1, overdue: true, hasReceipt: true });
    const md = (await GET("/odata/v2/admin/$metadata", S.adm)).data;
    const entity = md.match(/<EntityType Name="Charges">[\s\S]*?<\/EntityType>/)[0];
    expect(entity).not.toMatch(/Name="receipt"/);
  });
});
