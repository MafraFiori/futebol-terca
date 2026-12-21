// Isolamento entre grupos pela API (multi-grupo, #48; seção 11.3): quem é do
// grupo B não lê, não altera e não baixa nada do grupo A pelo ID, nem pelo
// OData nem pelas rotas de arquivo (comprovante, foto, capa, QR Code do PIX).
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { forGroup, TEST_GROUP } from "../srv/lib/group-scope.js";
import { createGroup } from "../srv/lib/seed.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, PUT, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT } = cds.ql;
const PASSWORD = "senha-certa-123";
const ADMIN = "/odata/v4/admin";
const PLAYER = "/odata/v4/player";
const id = () => cds.utils.uuid();
const A = { admin: id(), ana: id(), event: id(), attendance: id(), charge: id(), pix: id() };
const B = { admin: id(), beto: id() };
const S = {};
const PNG = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==", "base64");

async function loginAs(email) {
  const res = await POST("/odata/v4/auth/login", { email, password: PASSWORD });
  expect(res.status).toBe(200);
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  return { headers: { cookie: cookie.split(";")[0] } };
}

beforeAll(async () => {
  const hash = await bcrypt.hash(PASSWORD, 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE", position: "OUTFIELD" };
  const groupB = await createGroup({ name: "Pelada de quinta" });

  // Grupo A (o de teste): admin, Ana, um jogo com a presença dela, uma cobrança com comprovante e a foto dela.
  const match = (await SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" })).ID;
  await insertPlayers(
    { ...base, ID: A.admin, fullName: "Admin A", email: "admin@a.com", cpf: "1", isAdmin: true },
    { ...base, ID: A.ana, fullName: "Ana", email: "ana@a.com", cpf: "2", photo: PNG, photoMimeType: "image/png", photoUrl: `/players/${A.ana}/photo?v=1` },
  );
  await INSERT.into("futebol.PixKeys").entries({ ID: A.pix, description: "Caixa A", keyType: "EMAIL", keyValue: "caixa@a.com", receiverName: "GRUPO A", city: "SAO PAULO" });
  await INSERT.into("futebol.Events").entries({
    ID: A.event, eventType_ID: match, title: "Jogo do A", eventDate: "2030-01-08", startTime: "20:00:00", status: "OPEN",
    outfieldSlots: 10, goalkeeperSlots: 2, chargeMode: "PER_PERSON", cover: PNG, coverMimeType: "image/png",
  });
  await INSERT.into("futebol.Attendances").entries({ ID: A.attendance, event_ID: A.event, player_ID: A.ana, status: "PENDING", position: "OUTFIELD" });
  await INSERT.into("futebol.Charges").entries({
    ID: A.charge, player_ID: A.ana, chargeType: "OTHER", description: "Bola", amount: 10, dueDate: "2030-01-10",
    status: "REPORTED", pixKey_ID: A.pix, receipt: PNG, receiptMimeType: "image/png",
  });

  // Grupo B: admin e Beto.
  await forGroup(groupB, () =>
    insertPlayers(
      { ...base, ID: B.admin, fullName: "Admin B", email: "admin@b.com", cpf: "3", isAdmin: true },
      { ...base, ID: B.beto, fullName: "Beto", email: "beto@b.com", cpf: "4" },
    ),
  );
  for (const [who, email] of [["adminA", "admin@a.com"], ["ana", "ana@a.com"], ["adminB", "admin@b.com"], ["beto", "beto@b.com"]]) {
    S[who] = await loginAs(email);
  }
});

describe("o admin do grupo B não alcança o grupo A", () => {
  test("listas só com o próprio grupo", async () => {
    const players = (await GET(`${ADMIN}/Players?$select=ID`, S.adminB)).data.value.map((p) => p.ID).sort();
    expect(players).toEqual([B.admin, B.beto].sort());
    expect((await GET(`${ADMIN}/Events?$select=ID`, S.adminB)).data.value).toEqual([]);
    expect((await GET(`${ADMIN}/Charges?$select=ID`, S.adminB)).data.value).toEqual([]);
    expect((await GET(`${ADMIN}/PixKeys?$select=ID`, S.adminB)).data.value).toEqual([]);
  });

  test("ler pelo ID dá 404", async () => {
    for (const path of [`Players(${A.ana})`, `Events(${A.event})`, `Charges(${A.charge})`, `PixKeys(${A.pix})`]) {
      expect([path, (await GET(`${ADMIN}/${path}`, S.adminB)).status]).toEqual([path, 404]);
    }
  });

  test("alterar, apagar e agir pelo ID não muda nada", async () => {
    expect((await PATCH(`${ADMIN}/Events(${A.event})`, { title: "Invadido" }, S.adminB)).status).toBe(404);
    expect((await PATCH(`${ADMIN}/Players(${A.ana})`, { nickname: "Invadida" }, S.adminB)).status).toBe(404);
    expect((await DELETE(`${ADMIN}/PixKeys(${A.pix})`, S.adminB)).status).toBe(404);
    expect((await POST(`${ADMIN}/Charges(${A.charge})/AdminService.approve`, {}, S.adminB)).status).toBe(404);
    expect((await POST(`${ADMIN}/Events(${A.event})/AdminService.cancel`, { reason: "x" }, S.adminB)).status).toBe(404);
    const event = await SELECT.one.from("futebol.Events", A.event).columns("title", "status");
    expect(event).toEqual({ title: "Jogo do A", status: "OPEN" });
    expect((await SELECT.one.from("futebol.Charges", A.charge).columns("status")).status).toBe("REPORTED");
    expect(await SELECT.one.from("futebol.PixKeys", A.pix).columns("ID")).toBeTruthy();
  });

  test("criar apontando para registro do grupo A é recusado", async () => {
    const res = await POST(`${ADMIN}/Charges`, { player_ID: A.ana, chargeType: "OTHER", description: "Golpe", amount: 1, dueDate: "2030-01-10" }, S.adminB);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await SELECT.from("futebol.Charges").where({ description: "Golpe" })).toEqual([]);
  });

  test("arquivos do grupo A: comprovante, foto, capa e QR Code dão 404", async () => {
    for (const path of [`/charges/${A.charge}/receipt`, `/players/${A.ana}/photo`, `/events/${A.event}/cover`, `/pix/qrcode/${A.charge}.png`]) {
      expect([path, (await GET(path, S.adminB)).status]).toEqual([path, 404]);
    }
    expect((await PUT(`/events/${A.event}/cover`, PNG, { headers: { ...S.adminB.headers, "content-type": "image/png" } })).status).toBe(404);
  });

  test("configurações: Settings(1) é a do próprio grupo", async () => {
    expect((await GET(`${ADMIN}/Settings(1)?$select=groupName`, S.adminB)).data.groupName).toBe("Pelada de quinta");
    expect((await GET(`${ADMIN}/Settings(1)?$select=groupName`, S.adminA)).data.groupName).toBe("Futebol de Terça");
    await PATCH(`${ADMIN}/Settings(1)`, { groupName: "Quinta FC" }, S.adminB);
    expect((await GET(`${ADMIN}/Settings(1)?$select=groupName`, S.adminA)).data.groupName).toBe("Futebol de Terça");
  });
});

describe("o jogador do grupo B não alcança o grupo A", () => {
  test("agenda e cobranças vazias; presença do A pelo ID dá 404", async () => {
    expect((await GET(`${PLAYER}/MyEvents`, S.beto)).data.value).toEqual([]);
    expect((await GET(`${PLAYER}/MyCharges`, S.beto)).data.value).toEqual([]);
    expect((await POST(`${PLAYER}/MyEvents(${A.attendance})/PlayerService.confirm`, {}, S.beto)).status).toBe(404);
    expect((await SELECT.one.from("futebol.Attendances", A.attendance).columns("status")).status).toBe("PENDING");
  });

  test("quem é do grupo A continua vendo tudo do A", async () => {
    expect((await GET(`/charges/${A.charge}/receipt`, S.adminA)).status).toBe(200);
    expect((await GET(`${ADMIN}/Events(${A.event})`, S.adminA)).status).toBe(200);
    expect((await GET(`/players/${A.ana}/photo`, S.ana)).status).toBe(200);
  });
});

test("o grupo de teste é o A", () => {
  expect(TEST_GROUP).toBeTruthy();
});
