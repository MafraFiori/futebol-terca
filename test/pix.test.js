// PIX copia e cola e QR Code (issue #17): BR Code do Banco Central e GET /pix/qrcode/:id.png.
import { jest } from "@jest/globals";
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import QRCode from "qrcode";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { buildBrCode, chargePix, crc16, normalizeKey, normalizeText, parseBrCode, tlv, txidFor } from "../srv/lib/pix.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();

const KEY = { keyType: "EMAIL", keyValue: "Caixa@FutebolTerca.com", receiverName: "Rennan Schiavi", city: "São Paulo" };

describe("BR Code", () => {
  test("CRC16-CCITT-FALSE confere com os valores de referência", () => {
    expect(crc16("123456789")).toBe("29B1"); // valor de verificação do algoritmo
    // Exemplo do Manual de Padrões para Iniciação do Pix (BCB), Anexo I.
    const manual =
      "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR" +
      "5913Fulano de Tal6008BRASILIA62070503***6304";
    expect(crc16(manual)).toBe("1D3D");
  });

  test("monta o código do manual do Banco Central (chave aleatória, sem valor)", () => {
    const code = buildBrCode({
      keyType: "RANDOM",
      keyValue: "123E4567-E12B-12D1-A456-426655440000",
      receiverName: "Fulano de Tal",
      city: "Brasília",
    });
    expect(code).toBe(
      "00020126580014br.gov.bcb.pix0136123e4567-e12b-12d1-a456-4266554400005204000053039865802BR" +
        "5913FULANO DE TAL6008BRASILIA62070503***6304F012",
    );
    expect(code).not.toContain("5404"); // sem valor: quem paga digita
  });

  test("valor com duas casas e txid", () => {
    const code = buildBrCode({ ...KEY, amount: 100.5, txid: "FT123abc" });
    const f = parseBrCode(code);
    expect(f).toMatchObject({
      "00": "01",
      26: { "00": "br.gov.bcb.pix", "01": "caixa@futebolterca.com" },
      52: "0000",
      53: "986",
      54: "100.50",
      58: "BR",
      59: "RENNAN SCHIAVI",
      60: "SAO PAULO",
      62: { "05": "FT123abc" },
    });
    expect(parseBrCode(buildBrCode({ ...KEY, amount: "80" }))["54"]).toBe("80.00");
    expect(parseBrCode(buildBrCode({ ...KEY, amount: "1234.567" }))["54"]).toBe("1234.57");
    expect(parseBrCode(buildBrCode({ ...KEY, amount: 0 }))["54"]).toBeUndefined();
    expect(() => buildBrCode({ ...KEY, amount: -1 })).toThrow("Valor do PIX inválido");
    expect(() => buildBrCode({ ...KEY, amount: "abc" })).toThrow("Valor do PIX inválido");
  });

  test("tipos de chave no formato do DICT", () => {
    expect(normalizeKey("CPF", "529.982.247-25")).toBe("52998224725");
    expect(normalizeKey("CNPJ", "12.345.678/0001-95")).toBe("12345678000195");
    expect(normalizeKey("PHONE", "(11) 98765-4321")).toBe("+5511987654321");
    expect(normalizeKey("PHONE", "+55 11 98765-4321")).toBe("+5511987654321");
    expect(normalizeKey("PHONE", "11 3456-7890")).toBe("+551134567890");
    expect(normalizeKey("EMAIL", " Fulano@Email.COM ")).toBe("fulano@email.com");
    expect(normalizeKey("RANDOM", "123E4567-E12B-12D1-A456-426655440000")).toBe("123e4567-e12b-12d1-a456-426655440000");

    const keyOf = (keyType, keyValue) => parseBrCode(buildBrCode({ ...KEY, keyType, keyValue }))["26"]["01"];
    expect(keyOf("CPF", "529.982.247-25")).toBe("52998224725");
    expect(keyOf("PHONE", "(11) 98765-4321")).toBe("+5511987654321");
    expect(() => buildBrCode({ ...KEY, keyValue: " " })).toThrow("Chave PIX vazia");
  });

  test("nome e cidade sem acento, em maiúsculas e no tamanho máximo", () => {
    expect(normalizeText("Conceição", 25)).toBe("CONCEICAO");
    expect(normalizeText("D'Ávila & Cia. Ltda", 25)).toBe("D AVILA CIA LTDA");
    expect(normalizeText("  Futebol   de Terça ⚽ ", 25)).toBe("FUTEBOL DE TERCA");
    const f = parseBrCode(
      buildBrCode({ ...KEY, receiverName: "João da Silva Conceição Júnior", city: "São José dos Campos" }),
    );
    expect(f["59"]).toBe("JOAO DA SILVA CONCEICAO J"); // 25
    expect(f["60"]).toBe("SAO JOSE DOS CA"); // 15
    expect(normalizeText("Ana Maria Fernandes Souza Lima", 25)).toBe("ANA MARIA FERNANDES SOUZA"); // sem espaço no fim
    expect(() => buildBrCode({ ...KEY, receiverName: "⚽" })).toThrow("Nome do recebedor");
    expect(() => buildBrCode({ ...KEY, city: "" })).toThrow("Cidade do recebedor");
  });

  test("o código só tem caracteres simples: tamanho em caracteres = em bytes", () => {
    const code = buildBrCode({ ...KEY, receiverName: "Zé Ção Ñandú", city: "Goiânia", amount: 10 });
    expect(Buffer.byteLength(code, "utf8")).toBe(code.length);
    expect(code).toMatch(/^[\x20-\x7E]+$/);
  });

  test("txid: só letras e números, até 25; vazio vira ***", () => {
    const chargeId = "0b5f9c2e-7d41-4a8e-9b3c-1f2e3d4c5b6a";
    expect(txidFor(chargeId)).toBe("FT0B5F9C2E7D414A8E9B3C1F2");
    expect(txidFor(chargeId)).toHaveLength(25);
    expect(parseBrCode(buildBrCode({ ...KEY, txid: "ab-c d#1" }))["62"]["05"]).toBe("abcd1");
    expect(parseBrCode(buildBrCode({ ...KEY, txid: "" }))["62"]["05"]).toBe("***");
  });

  test("leitura recusa código alterado ou cortado", () => {
    const code = buildBrCode({ ...KEY, amount: 50 });
    expect(() => parseBrCode(code.replace("50.00", "05.00"))).toThrow("CRC");
    expect(() => parseBrCode(code.slice(0, -1))).toThrow();
    expect(() => tlv("26", "x".repeat(100))).toThrow("99");
  });
});

describe("GET /pix/qrcode/:id.png", () => {
  // Dentro do Jest (sandbox do vm), cada PNG leva ~2 s, e mais no CI com a suíte
  // toda rodando. No servidor de verdade leva 25 a 50 ms. Por isso o prazo maior
  // (o setTimeout do Jest vale para o arquivo todo).
  jest.setTimeout(60000);
  const ana = id();
  const bia = id();
  const adm = id();
  const pixKey = id();
  const cookies = {};

  const login = async (email) => {
    const res = await POST("/odata/v4/auth/login", { email, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    return { headers: { cookie: cookie.split(";")[0] }, responseType: "arraybuffer" };
  };
  const charge = async (over = {}) => {
    const ID = id();
    await cds.db.run(
      INSERT.into("futebol.Charges").entries({ ID, player_ID: ana, chargeType: "MONTHLY_FEE", amount: 80, pixKey_ID: pixKey, ...over }),
    );
    return ID;
  };
  const png = (code) => QRCode.toBuffer(code, { type: "png", errorCorrectionLevel: "M", margin: 2, width: 512 });
  const json = (res) => JSON.parse(Buffer.from(res.data).toString());

  beforeAll(async () => {
    const hash = await bcrypt.hash("senha-certa-123", 4);
    await insertPlayers(
        { ID: ana, fullName: "Ana", email: "ana@pix.com", cpf: "52998224725", birthDate: "1990-01-01", status: "ACTIVE", passwordHash: hash },
        { ID: bia, fullName: "Bia", email: "bia@pix.com", cpf: "39053344705", birthDate: "1990-01-01", status: "ACTIVE", passwordHash: hash },
        { ID: adm, fullName: "Adm", email: "adm@pix.com", cpf: "11144477735", birthDate: "1990-01-01", status: "ACTIVE", isAdmin: true, passwordHash: hash },
      );
    await cds.db.run(INSERT.into("futebol.PixKeys").entries({ ID: pixKey, description: "Caixa", ...KEY }));
    cookies.ana = await login("ana@pix.com");
    cookies.bia = await login("bia@pix.com");
    cookies.adm = await login("adm@pix.com");
  });

  test("o dono recebe o PNG, e o código fica gravado na cobrança", async () => {
    const ID = await charge();
    const res = await GET(`/pix/qrcode/${ID}.png`, cookies.ana);
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("image/png");
    expect(res.headers["cache-control"]).toBe("private, no-store");

    const saved = await cds.db.run(SELECT.one.from("futebol.Charges", ID));
    expect(saved).toMatchObject({ txid: txidFor(ID), qrCodeUrl: `/pix/qrcode/${ID}.png` });
    expect(parseBrCode(saved.pixCopyPaste)).toMatchObject({ 54: "80.00", 62: { "05": txidFor(ID) } });
    expect(Buffer.from(res.data).equals(await png(saved.pixCopyPaste))).toBe(true);
  });

  test("código congelado: mudar a chave depois não altera um PIX já gerado", async () => {
    const ID = await charge();
    const before = Buffer.from((await GET(`/pix/qrcode/${ID}.png`, cookies.ana)).data);
    await cds.db.run(UPDATE("futebol.PixKeys", pixKey).set({ receiverName: "Outro Nome" }));
    try {
      const after = Buffer.from((await GET(`/pix/qrcode/${ID}.png`, cookies.ana)).data);
      expect(after.equals(before)).toBe(true);
    } finally {
      await cds.db.run(UPDATE("futebol.PixKeys", pixKey).set({ receiverName: KEY.receiverName }));
    }
  });

  test("admin vê o QR de qualquer cobrança; outro jogador e anônimo não", async () => {
    const ID = await charge();
    expect((await GET(`/pix/qrcode/${ID}.png`, cookies.adm)).status).toBe(200);
    const other = await GET(`/pix/qrcode/${ID}.png`, cookies.bia);
    expect(other.status).toBe(404);
    expect(json(other).error.message).toBe("Cobrança não encontrada");
    expect((await GET(`/pix/qrcode/${ID}.png`, { responseType: "arraybuffer" })).status).toBe(401);
    expect((await GET(`/pix/qrcode/nao-existe.png`, cookies.ana)).status).toBe(404);
    expect((await GET(`/pix/qrcode/${id()}.png`, cookies.ana)).status).toBe(404);
  });

  test("cobrança paga, cancelada ou sem chave não tem QR", async () => {
    const paid = await GET(`/pix/qrcode/${await charge({ status: "APPROVED" })}.png`, cookies.ana);
    expect([paid.status, json(paid).error.message]).toEqual([409, "Esta cobrança já foi paga"]);
    const cancelled = await GET(`/pix/qrcode/${await charge({ status: "CANCELLED" })}.png`, cookies.ana);
    expect([cancelled.status, json(cancelled).error.message]).toEqual([409, "Esta cobrança foi cancelada"]);
    const noKey = await GET(`/pix/qrcode/${await charge({ pixKey_ID: null })}.png`, cookies.ana);
    expect([noKey.status, json(noKey).error.message]).toEqual([409, "Esta cobrança não tem chave PIX"]);
    // Rejeitada ou em análise ainda pode ser paga (de novo).
    expect((await GET(`/pix/qrcode/${await charge({ status: "REJECTED" })}.png`, cookies.ana)).status).toBe(200);
  });

  test("chargePix devolve o que a #18 grava ao criar a cobrança", async () => {
    const ID = id();
    const pix = await chargePix({ ID, amount: "35.00", pixKey_ID: pixKey });
    expect(pix).toEqual({ txid: txidFor(ID), pixCopyPaste: expect.any(String), qrCodeUrl: `/pix/qrcode/${ID}.png` });
    expect(parseBrCode(pix.pixCopyPaste)["54"]).toBe("35.00");
    expect(await chargePix({ ID, amount: 10 })).toBeNull();
  });
});
