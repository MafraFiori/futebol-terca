// Painel do admin (issue #24): números do topo (DashboardKpis), top 5 do rating
// e os fatos agregáveis dos gráficos (presença por jogo, inadimplência por mês).
import cds from "@sap/cds";
import { invalidate } from "../srv/lib/settings.js";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const ADMIN = "/odata/v4/admin";
const S = {};
const P = {};
const E = {};
let MATCH_TYPE;
let SOCIAL_TYPE;

const day = (offset) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);
const CPFS = ["52998224725", "39053344705", "11144477735", "12345678909", "98765432100", "71428793860", "45317828791", "16899535009"];

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  const people = [
    // chave, nome, rating, jogos, status
    ["adm", "Tesoureiro", null, 0, "ACTIVE"],
    ["ana", "Ana", 4.5, 5, "ACTIVE"],
    ["bia", "Bia", 4.8, 2, "ACTIVE"], // abaixo do mínimo (3): em avaliação
    ["caio", "Caio", 3.2, 6, "ACTIVE"],
    ["duda", "Duda", 4.9, 8, "INACTIVE"], // inativo não entra
    ["edu", "Edu", 4.0, 3, "ACTIVE"],
    ["fabi", "Fabi", 3.9, 4, "ACTIVE"],
    ["gui", "Gui", 4.0, 9, "ACTIVE"], // empate com o Edu: mais jogos na frente
  ];
  await insertPlayers(
      people.map(([k, name, rating, games, status], i) => {
        P[k] = id();
        return {
          ID: P[k], fullName: `${name} Silva`, nickname: name, email: `${k}@db.com`, cpf: CPFS[i], birthDate: "1990-01-01",
          passwordHash: hash, status, isAdmin: k === "adm", rating, totalGames: games,
        };
      }),
    );
  const res = await POST("/odata/v4/auth/login", { email: "adm@db.com", password: "senha-certa-123" });
  S.adm = { headers: { cookie: [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };
  const res2 = await POST("/odata/v4/auth/login", { email: "ana@db.com", password: "senha-certa-123" });
  S.ana = { headers: { cookie: [res2.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`)).split(";")[0] } };

  MATCH_TYPE = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  SOCIAL_TYPE = id();
  await cds.db.run(INSERT.into("futebol.EventTypes").entries({ ID: SOCIAL_TYPE, name: "Churrasco", category: "BARBECUE" }));

  const event = (key, over) => {
    E[key] = id();
    return { ID: E[key], eventType_ID: MATCH_TYPE, title: key, startTime: "20:00:00", outfieldSlots: 10, goalkeeperSlots: 2, ...over };
  };
  await cds.db.run(
    INSERT.into("futebol.Events").entries([
      event("passado", { eventDate: day(-7), status: "COMPLETED" }),
      event("ontem", { eventDate: day(-1), status: "CLOSED" }),
      event("proximo", { eventDate: day(2), status: "OPEN", location: "Arena" }),
      event("depois", { eventDate: day(9), status: "OPEN" }),
      event("rascunho", { eventDate: day(1), status: "DRAFT" }),
      event("cancelado", { eventDate: day(1), status: "CANCELLED" }),
      event("churrasco", { eventDate: day(1), status: "OPEN", eventType_ID: SOCIAL_TYPE, slots: 30 }),
    ]),
  );
  const att = (ev, k, status = "CONFIRMED", extra = {}) => ({ event_ID: E[ev], player_ID: P[k], status, ...extra });
  await cds.db.run(
    INSERT.into("futebol.Attendances").entries([
      att("passado", "ana"), att("passado", "caio"), att("passado", "edu"), att("passado", "bia", "DECLINED"),
      att("ontem", "ana"), att("ontem", "gui"),
      att("proximo", "ana"), att("proximo", "caio"), att("proximo", "edu", "CONFIRMED", { position: "GOALKEEPER" }),
      att("proximo", "fabi", "WAITLIST", { waitlistPosition: 1 }), att("proximo", "gui", "PENDING"),
      att("cancelado", "ana"), att("rascunho", "ana"), att("churrasco", "ana"),
    ]),
  );

  const charge = (k, status, amount, dueDate, extra = {}) => ({
    player_ID: P[k], chargeType: "OTHER", description: "Teste", amount, dueDate, status, ...extra,
  });
  await cds.db.run(
    INSERT.into("futebol.Charges").entries([
      charge("ana", "PENDING", 80, "2026-10-10"), // vencida
      charge("ana", "REJECTED", 45.5, "2026-11-05"), // vencida
      charge("caio", "PENDING", 80, "2026-11-10"), // vencida
      charge("caio", "PENDING", 80, day(5)), // ainda vai vencer
      charge("edu", "REPORTED", 80, "2026-10-10", { reportedAt: new Date().toISOString() }), // aguardando
      charge("fabi", "REPORTED", 25, day(3), { reportedAt: new Date().toISOString() }), // aguardando
      charge("gui", "APPROVED", 200, "2026-09-10", { cashMonth: "2026-09" }),
      charge("gui", "CANCELLED", 99, "2026-09-10"),
    ]),
  );
  await cds.db.run(INSERT.into("futebol.Expenses").entries({ expenseDate: "2026-09-12", description: "Bola", category: "BALL", amount: 70.25, cashMonth: "2026-09" }));
});

describe("números do topo", () => {
  test("próximo jogo, aguardando, inadimplência, saldo e elenco", async () => {
    const res = await GET(`${ADMIN}/DashboardKpis(1)`, S.adm);
    expect(res.status).toBe(200);
    const k = res.data;
    // Próximo jogo: o aberto mais perto que ainda não começou (rascunho, cancelado e churrasco ficam de fora).
    expect(k.nextEventId).toBe(E.proximo);
    expect(k.nextEventTitle).toBe("proximo");
    expect(k.nextEventLocation).toBe("Arena");
    expect(k.confirmedCount).toBe(3);
    expect(k.waitlistCount).toBe(1);
    expect(k.totalSlots).toBe(12);
    expect(k.slotsPercent).toBe(25);
    // Aguardando aprovação: só os informados.
    expect(k.awaitingCount).toBe(2);
    expect(Number(k.awaitingAmount)).toBe(105);
    // Inadimplência: pendente ou rejeitada com vencimento antes de hoje.
    expect(Number(k.overdueAmount)).toBe(205.5);
    expect(k.overdueCharges).toBe(3);
    expect(k.overduePlayers).toBe(2);
    // Saldo = aprovadas − despesas.
    expect(Number(k.balance)).toBe(129.75);
    expect(k.activePlayers).toBe(7);
  });

  test("banco perto de expirar (#37): aviso a partir do dia 20", async () => {
    const created = (days) => new Date(Date.now() - days * 86400_000).toISOString().slice(0, 10);
    const read = async (days) => {
      await cds.db.run(UPDATE("futebol.SystemInfo", 1).set({ dbCreatedAt: created(days) })); // do app, não do grupo (#48)
      invalidate();
      return (await GET(`${ADMIN}/DashboardKpis(1)`, S.adm)).data;
    };
    expect((await read(10)).dbDaysLeft).toBeNull();
    const k = await read(25);
    expect([4, 5, 6]).toContain(k.dbDaysLeft); // o dia local pode diferir do dia UTC
    expect(k.dbExpiresOn).toBe(created(-5));
  });

  test("sem jogo marcado, o card fica vazio sem erro", async () => {
    await cds.db.run(UPDATE("futebol.Events").set({ status: "CANCELLED" }).where({ ID: { in: [E.proximo, E.depois] } }));
    try {
      const k = (await GET(`${ADMIN}/DashboardKpis`, S.adm)).data.value[0];
      expect(k.nextEventId).toBeNull();
      expect(k.confirmedCount).toBe(0);
      expect(k.slotsPercent).toBe(0);
    } finally {
      await cds.db.run(UPDATE("futebol.Events").set({ status: "OPEN" }).where({ ID: { in: [E.proximo, E.depois] } }));
    }
  });

  test("pelo OData V2, como o app lê; jogador comum não vê", async () => {
    const res = await GET(`/odata/v2/admin/DashboardKpis(1)?$format=json`, S.adm);
    expect(res.status).toBe(200);
    expect(res.data.d.awaitingCount).toBe(2);
    expect((await GET(`${ADMIN}/DashboardKpis(1)`, S.ana)).status).toBe(403);
  });
});

describe("top 5 do rating", () => {
  test("só ativos com o mínimo de jogos; empate: mais jogos primeiro", async () => {
    const rows = (await GET(`${ADMIN}/TopPlayers`, S.adm)).data.value;
    expect(rows.map((r) => r.nickname)).toEqual(["Ana", "Gui", "Edu", "Fabi", "Caio"]);
    expect(rows.map((r) => r.position)).toEqual([1, 2, 3, 4, 5]);
    expect(Number(rows[0].rating)).toBe(4.5);
  });

  test("o mínimo de jogos vem da Central de Configurações", async () => {
    const settings = await import("../srv/lib/settings.js");
    await cds.db.run(UPDATE("futebol.Settings", 1).set({ minGamesForRating: 6 }));
    settings.invalidate();
    try {
      const rows = (await GET(`${ADMIN}/TopPlayers`, S.adm)).data.value;
      expect(rows.map((r) => r.nickname)).toEqual(["Gui", "Caio"]);
    } finally {
      await cds.db.run(UPDATE("futebol.Settings", 1).set({ minGamesForRating: 3 }));
      settings.invalidate();
    }
  });
});

describe("gráficos", () => {
  test("presença por jogo: só confirmados em jogos publicados, somada pelo banco", async () => {
    const res = await GET(`${ADMIN}/AttendanceFacts?$apply=groupby((eventTitle),aggregate(confirmed with sum as confirmed))`, S.adm);
    expect(res.status).toBe(200);
    const byGame = Object.fromEntries(res.data.value.map((r) => [r.eventTitle, Number(r.confirmed)]));
    expect(byGame).toEqual({ passado: 3, ontem: 2, proximo: 3 });
  });

  test("inadimplência por mês de vencimento, com o filtro de hoje do app (V2, como o SmartChart pede)", async () => {
    const today = day(0);
    const res = await GET(
      `/odata/v2/admin/OpenChargeFacts?$select=dueMonth,amount&$filter=dueDate lt datetime'${today}T00:00:00'&$orderby=dueMonth&$format=json`,
      S.adm,
    );
    expect(res.status).toBe(200);
    const rows = res.data.d.results.map((r) => [r.dueMonth, Number(r.amount)]);
    expect(rows).toEqual([
      ["2026-10", 80],
      ["2026-11", 125.5],
    ]);
  });
});
