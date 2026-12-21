// Início do jogador (issue #16): CPF mascarado, "em avaliação", pendências,
// presença no ano, votação aberta e o início do evento para a contagem regressiva.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { maskCpf } from "../srv/lib/me.js";
import { addDays, localDate } from "../srv/lib/time.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const ME = "/odata/v4/player/Me";
const ana = id();
const bia = id();
const today = localDate(new Date(), "America/Sao_Paulo");
const year = today.slice(0, 4);
let session;
let matchType;

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  await insertPlayers(
      { ID: ana, fullName: "Ana Souza", nickname: "Aninha", email: "ana@x.com", cpf: "52998224725", birthDate: "1990-01-01", status: "ACTIVE", position: "GOALKEEPER", passwordHash: hash },
      { ID: bia, fullName: "Bia", email: "bia@x.com", cpf: "39053344705", birthDate: "1990-01-01", status: "ACTIVE", passwordHash: hash },
    );
  const res = await POST("/odata/v4/auth/login", { email: "ana@x.com", password: "senha-certa-123" });
  const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
  session = { headers: { cookie: cookie.split(";")[0] } };
  matchType = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
});

async function event(date, status, over = {}) {
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Events").entries({ ID, eventType_ID: matchType, title: "Jogo", eventDate: date, startTime: "20:00:00", status, outfieldSlots: 14, goalkeeperSlots: 2, ...over }),
  );
  return ID;
}
const attend = (event_ID, status, player_ID = ana) =>
  cds.db.run(INSERT.into("futebol.Attendances").entries({ event_ID, player_ID, status }));

test("máscara do CPF", () => {
  expect(maskCpf("52998224725")).toBe("***.982.247-**");
  expect(maskCpf("529.982.247-25")).toBe("***.982.247-**");
  expect(maskCpf("123")).toBeNull();
});

test("Me traz o CPF só mascarado, nunca o número inteiro", async () => {
  const { data } = await GET(ME, session);
  expect(data.value).toHaveLength(1);
  const me = data.value[0];
  expect(me).toMatchObject({ fullName: "Ana Souza", maskedCpf: "***.982.247-**", position_text: "Goleiro" });
  expect(JSON.stringify(data)).not.toContain("52998224725");
  expect(me.cpf).toBeUndefined();
  const metadata = await GET("/odata/v2/player/$metadata", session);
  expect(metadata.data).not.toMatch(/Name="cpf"/);
});

test("em avaliação enquanto tiver menos jogos avaliados que o mínimo", async () => {
  expect((await GET(ME, session)).data.value[0].inEvaluation).toBe(true);
  await cds.db.run(UPDATE("futebol.Players", ana).set({ totalGames: 3, rating: 4.3 }));
  expect((await GET(ME, session)).data.value[0]).toMatchObject({ inEvaluation: false, rating: "4.30", totalGames: 3 });
});

test("pendências: só cobranças não quitadas", async () => {
  await cds.db.run(
    INSERT.into("futebol.Charges").entries(
      { player_ID: ana, chargeType: "MONTHLY", amount: 80, status: "PENDING" },
      { player_ID: ana, chargeType: "MONTHLY", amount: 20.5, status: "REJECTED" },
      { player_ID: ana, chargeType: "MONTHLY", amount: 80, status: "APPROVED" },
      { player_ID: ana, chargeType: "MONTHLY", amount: 50, status: "CANCELLED" },
      { player_ID: bia, chargeType: "MONTHLY", amount: 99, status: "PENDING" },
    ),
  );
  expect((await GET(ME, session)).data.value[0]).toMatchObject({ openAmount: 100.5, openCharges: 2 });
});

test("presença no ano: jogos realizados deste ano para os quais foi chamado", async () => {
  expect((await GET(ME, session)).data.value[0].attendanceRate).toBeNull(); // nenhum jogo ainda
  const day = (n) => `${year}-01-${String(n).padStart(2, "0")}`;
  await attend(await event(day(6), "COMPLETED"), "CONFIRMED");
  await attend(await event(day(13), "COMPLETED"), "CONFIRMED");
  await attend(await event(day(20), "COMPLETED"), "DECLINED");
  await attend(await event(`${Number(year) - 1}-12-30`, "COMPLETED"), "DECLINED"); // ano passado
  await attend(await event(addDays(today, 7), "OPEN"), "PENDING"); // ainda não aconteceu
  await event(day(27), "COMPLETED"); // não foi chamada
  expect((await GET(ME, session)).data.value[0]).toMatchObject({ attendanceRate: 67, gamesThisYear: 2 });
});

test("votação aberta até ela votar", async () => {
  const open = new Date(Date.now() + 3600_000).toISOString();
  const game = await event(addDays(today, -1), "COMPLETED", { votingOpenUntil: open });
  await attend(game, "CONFIRMED");
  await attend(game, "CONFIRMED", bia);
  // A cédula nasce ao abrir a votação (#22); enviada, o aviso some.
  const ballot = cds.utils.uuid();
  await cds.db.run(INSERT.into("futebol.Ballots").entries({ ID: ballot, event_ID: game, voter_ID: ana }));
  expect((await GET(ME, session)).data.value[0].votingOpen).toBe(true);
  await cds.db.run(UPDATE("futebol.Ballots", ballot).set({ submittedAt: new Date().toISOString() }));
  expect((await GET(ME, session)).data.value[0].votingOpen).toBe(false);
});

test("próximo jogo traz o início no fuso do grupo (contagem regressiva)", async () => {
  const game = await event(addDays(today, 3), "OPEN");
  await attend(game, "PENDING");
  const { data } = await GET(`/odata/v4/player/MyEvents?$filter=eventId eq ${game}&$select=startsAt`, session);
  // 20:00 em Brasília = 23:00 UTC
  expect(new Date(data.value[0].startsAt).toISOString()).toBe(`${addDays(today, 3)}T23:00:00.000Z`);
});
