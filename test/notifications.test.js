// Notificações (issue #23): notify() com a regra tipo x canal, fila de e-mail
// com horário silencioso e nova tentativa, modelos editáveis e o sino do jogador.
import cds from "@sap/cds";
import bcrypt from "bcryptjs";
import { COOKIE_NAME } from "../srv/lib/auth.js";
import { outbox as sentMail } from "../srv/lib/mailer.js";
import { notify, flushOutbox, quietUntil, absoluteLink, RULE_TYPES, EMAIL_BY_DEFAULT } from "../srv/lib/notify.js";
import { render, DEFAULT_TEMPLATES } from "../srv/lib/mail-templates.js";
import { insertPlayers } from "./support/members.js";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, POST, PATCH, DELETE, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

const { INSERT, SELECT, UPDATE } = cds.ql;
const id = () => cds.utils.uuid();
const P = { ana: id(), bia: id(), adm: id(), ivo: id() };
const S = {};
const PLAYER = "/odata/v4/player";
const ADMIN = "/odata/v4/admin";
let MATCH_TYPE;

const day = (offset) => new Date(Date.now() + offset * 86400_000).toISOString().slice(0, 10);
const setSettings = (data) =>
  cds.db.run(UPDATE("futebol.Settings", 1).set(data)).then(() => import("../srv/lib/settings.js").then((m) => m.invalidate()));
const setRule = (type, data) => cds.db.run(UPDATE("futebol.NotificationRules").set(data).where({ notificationType: type }));
const queued = (where = {}) => cds.db.run(SELECT.from("futebol.EmailOutbox").where(where));
const mailTo = (email) => sentMail.filter((m) => m.to === email);
const msg = (res) => res.data?.error?.message ?? "";

beforeAll(async () => {
  const hash = await bcrypt.hash("senha-certa-123", 4);
  const base = { birthDate: "1990-01-01", passwordHash: hash, status: "ACTIVE" };
  const cpfs = ["52998224725", "39053344705", "11144477735", "12345678909"];
  const names = { ana: "Ana Souza", bia: "Bia Lima", adm: "Tesoureiro", ivo: "Ivo Inativo" };
  await insertPlayers(
      Object.keys(P).map((k, i) => ({
        ...base,
        ID: P[k],
        fullName: names[k],
        nickname: k === "adm" ? null : names[k].split(" ")[0],
        email: `${k}@nt.com`,
        cpf: cpfs[i],
        isAdmin: k === "adm",
        status: k === "ivo" ? "INACTIVE" : "ACTIVE",
      })),
    );
  for (const k of ["ana", "bia", "adm"]) {
    const res = await POST("/odata/v4/auth/login", { email: `${k}@nt.com`, password: "senha-certa-123" });
    const cookie = [res.headers["set-cookie"]].flat().find((c) => c?.startsWith(`${COOKIE_NAME}=`));
    S[k] = { headers: { cookie: cookie.split(";")[0] } };
  }
  MATCH_TYPE = (await cds.db.run(SELECT.one.from("futebol.EventTypes").where({ category: "MATCH" }))).ID;
  // Sem horário silencioso, para o envio não depender da hora em que o teste roda.
  await setSettings({ quietHoursStart: "00:00:00", quietHoursEnd: "00:00:00", groupName: "Pelada Teste" });
});

/** Rascunho de jogo daqui a 3 dias, publicado pelo admin. */
async function publishGame(title = "Jogo da semana") {
  const ID = id();
  await cds.db.run(
    INSERT.into("futebol.Events").entries({
      ID,
      eventType_ID: MATCH_TYPE,
      title,
      eventDate: day(3),
      startTime: "20:00:00",
      location: "Arena Society",
      status: "DRAFT",
    }),
  );
  const res = await POST(`${ADMIN}/Events(${ID})/AdminService.publish`, {}, S.adm);
  expect(res.status).toBe(200);
  return ID;
}

describe("seed", () => {
  test("uma regra por tipo (sem convite e senha) e um modelo por tipo, com os padrões da seção 7.0", async () => {
    const rules = await cds.db.run(SELECT.from("futebol.NotificationRules"));
    expect(rules.map((r) => r.notificationType).sort()).toEqual([...RULE_TYPES].sort());
    expect(rules.every((r) => r.inApp)).toBe(true);
    expect(rules.filter((r) => r.email).map((r) => r.notificationType).sort()).toEqual([...EMAIL_BY_DEFAULT].sort());

    const templates = await cds.db.run(SELECT.from("futebol.EmailTemplates").columns("templateType"));
    expect(templates.map((t) => t.templateType).sort()).toEqual(Object.keys(DEFAULT_TEMPLATES).sort());
  });

  test("rodar de novo não sobrescreve o que o admin mudou", async () => {
    const { seedNotifications } = await import("../srv/lib/seed.js");
    await setRule("VOTING_OPEN", { email: true });
    await cds.db.run(UPDATE("futebol.EmailTemplates").set({ subject: "Meu assunto" }).where({ templateType: "VOTING_OPEN" }));
    await seedNotifications(cds.db);
    expect((await cds.db.run(SELECT.one.from("futebol.NotificationRules").where({ notificationType: "VOTING_OPEN" }))).email).toBe(true);
    expect((await cds.db.run(SELECT.one.from("futebol.EmailTemplates").where({ templateType: "VOTING_OPEN" }))).subject).toBe("Meu assunto");
    await setRule("VOTING_OPEN", { email: false });
    await cds.db.run(UPDATE("futebol.EmailTemplates").set(DEFAULT_TEMPLATES.VOTING_OPEN).where({ templateType: "VOTING_OPEN" }));
  });
});

describe("novo jogo (critério de aceite)", () => {
  test("gera o aviso no app e o e-mail conforme a regra", async () => {
    const ID = await publishGame();

    // No app: um aviso por jogador ativo, com o tipo e o link do evento.
    const notes = await cds.db.run(SELECT.from("futebol.Notifications").where({ link: `#/agenda/${ID}` }));
    expect(notes.map((n) => n.player_ID).sort()).toEqual([P.ana, P.bia, P.adm].sort());
    expect(notes.every((n) => n.type === "NEW_EVENT" && n.title === "Novo evento: Jogo da semana")).toBe(true);

    // E-mail: entra na fila na mesma transação e sai depois dela.
    await flushOutbox();
    const mail = mailTo("ana@nt.com").at(-1);
    expect(mail.subject).toBe("Novo evento: Jogo da semana");
    expect(mail.html).toContain("Olá, Ana!");
    expect(mail.html).toContain("Arena Society");
    expect(mail.html).toContain(`href="http://localhost:4004/player/#/agenda/${ID}"`);
    expect(mail.html).toContain("Pelada Teste");
    // O admin sem apelido é chamado pelo nome.
    expect(mailTo("adm@nt.com").at(-1).html).toContain("Olá, Tesoureiro!");
    const rows = await queued({ notificationType: "NEW_EVENT" });
    expect(rows.length).toBe(3);
    expect(rows.every((r) => r.sentAt)).toBe(true);
  });

  test("com o e-mail desligado na regra, só o aviso no app", async () => {
    await setRule("NEW_EVENT", { email: false });
    const before = sentMail.length;
    const ID = await publishGame("Jogo sem e-mail");
    await flushOutbox();
    expect(sentMail.length).toBe(before);
    expect((await cds.db.run(SELECT.from("futebol.Notifications").where({ link: `#/agenda/${ID}` }))).length).toBe(3);
    await setRule("NEW_EVENT", { email: true });
  });

  test("com o app desligado na regra, só o e-mail (e o rodapé não fala do app)", async () => {
    await setRule("NEW_EVENT", { inApp: false });
    const ID = await publishGame("Jogo só por e-mail");
    await flushOutbox();
    expect((await cds.db.run(SELECT.from("futebol.Notifications").where({ link: `#/agenda/${ID}` }))).length).toBe(0);
    const mail = mailTo("bia@nt.com").at(-1);
    expect(mail.subject).toBe("Novo evento: Jogo só por e-mail");
    expect(mail.html).not.toContain("também está no app");
    await setRule("NEW_EVENT", { inApp: true });
  });
});

describe("notify", () => {
  test("inativo pode ter aviso no app, mas não recebe e-mail; repetidos contam uma vez", async () => {
    const res = await notify([P.ivo, P.bia, P.bia, null], "CHARGE", {
      title: "Nova cobrança: Teste",
      text: "R$ 10,00",
      link: "#/financeiro/x",
      vars: { titulo: "Teste", valor: "R$ 10,00", data: "10/01/2027" },
    });
    expect(res).toEqual({ inApp: 2, emails: 1 });
    await flushOutbox();
    expect(mailTo("ivo@nt.com")).toHaveLength(0);
    expect(mailTo("bia@nt.com").at(-1).subject).toBe("Nova cobrança: Teste");
  });

  test("no horário silencioso o e-mail espera o fim dele; o aviso no app sai na hora", async () => {
    // Janela de 24 h menos 1 min a partir de agora: com certeza estamos dentro dela.
    const tz = "America/Sao_Paulo";
    const clock = (d) => new Intl.DateTimeFormat("en-GB", { timeZone: tz, hourCycle: "h23", hour: "2-digit", minute: "2-digit" }).format(d);
    const now = new Date();
    await setSettings({ timeZone: tz, quietHoursStart: `${clock(new Date(now - 60_000))}:00`, quietHoursEnd: `${clock(new Date(+now + 23 * 3600_000))}:00` });
    try {
      const res = await notify(P.ana, "CHARGE", { title: "Silêncio", text: "x", vars: { titulo: "Silêncio" } });
      expect(res).toEqual({ inApp: 1, emails: 1 });
      const [row] = await queued({ subject: "Nova cobrança: Silêncio" });
      expect(new Date(row.sendAfter).getTime()).toBeGreaterThan(Date.now() + 22 * 3600_000);
      await flushOutbox();
      expect((await queued({ ID: row.ID }))[0].sentAt).toBeNull();
      expect(mailTo("ana@nt.com").some((m) => m.subject === "Nova cobrança: Silêncio")).toBe(false);
    } finally {
      await setSettings({ quietHoursStart: "00:00:00", quietHoursEnd: "00:00:00" });
    }
  });

  test("provedor recusou: fica na fila com o erro e tenta de novo mais tarde", async () => {
    const saved = process.env.MAIL_PROVIDER;
    process.env.MAIL_PROVIDER = "brevo"; // sem BREVO_API_KEY: o envio falha
    delete process.env.BREVO_API_KEY;
    try {
      await notify(P.bia, "CHARGE", { title: "Falha", text: "x", vars: { titulo: "Falha" } });
      const result = await flushOutbox();
      expect(result.failed).toBeGreaterThanOrEqual(1);
      const [row] = await queued({ subject: "Nova cobrança: Falha" });
      expect(row.sentAt).toBeNull();
      expect(row.attempts).toBe(1);
      expect(row.lastError).toContain("BREVO_API_KEY");
      expect(new Date(row.sendAfter).getTime()).toBeGreaterThan(Date.now() + 10 * 60_000);
    } finally {
      if (saved === undefined) delete process.env.MAIL_PROVIDER;
      else process.env.MAIL_PROVIDER = saved;
    }
  });

  test("quietUntil: janela que vira a meia-noite, janela no mesmo dia e janela vazia", () => {
    const tz = "America/Sao_Paulo"; // UTC-3
    const at = (iso) => new Date(iso);
    // 23:30 local → fim às 07:00 do dia seguinte (10:00 UTC).
    expect(quietUntil(at("2026-12-15T02:30:00Z"), "23:00:00", "07:00:00", tz)?.toISOString()).toBe("2026-12-15T10:00:00.000Z");
    // 01:00 local → fim às 07:00 do mesmo dia.
    expect(quietUntil(at("2026-12-15T04:00:00Z"), "23:00:00", "07:00:00", tz)?.toISOString()).toBe("2026-12-15T10:00:00.000Z");
    // 12:00 local → fora da janela.
    expect(quietUntil(at("2026-12-15T15:00:00Z"), "23:00", "07:00", tz)).toBeNull();
    // Janela no mesmo dia (13:00–15:00), às 14:00 local.
    expect(quietUntil(at("2026-12-15T17:00:00Z"), "13:00:00", "15:00:00", tz)?.toISOString()).toBe("2026-12-15T18:00:00.000Z");
    expect(quietUntil(at("2026-12-15T17:00:00Z"), "07:00:00", "07:00:00", tz)).toBeNull();
  });

  test("absoluteLink: rota do jogador, caminho do admin e endereço completo", () => {
    expect(absoluteLink("#/agenda/1")).toBe("http://localhost:4004/player/#/agenda/1");
    expect(absoluteLink("/admin/#/pagamentos/2")).toBe("http://localhost:4004/admin/#/pagamentos/2");
    expect(absoluteLink("https://x.com/a")).toBe("https://x.com/a");
    expect(absoluteLink(null)).toBeNull();
  });
});

describe("modelos", () => {
  test("render: escapa os valores, tira parágrafo de variável vazia e só põe botão com link", () => {
    const { subject, html } = render(DEFAULT_TEMPLATES.PAYMENT_REJECTED, { nome: "<b>Zé</b>", titulo: "Mensalidade", valor: "R$ 80,00" });
    expect(subject).toBe("Pagamento rejeitado: Mensalidade");
    expect(html).toContain("&lt;b&gt;Zé&lt;/b&gt;");
    expect(html).not.toContain("Motivo:");
    expect(html).not.toContain("<a href");
    const withLink = render(DEFAULT_TEMPLATES.PAYMENT_REJECTED, { nome: "Zé", motivo: "valor errado", link: "https://app/x" });
    expect(withLink.html).toContain("Motivo: valor errado");
    expect(withLink.html).toContain('href="https://app/x"');
    expect(withLink.html).toContain("Ver a cobrança");
  });

  test("admin edita o modelo e o próximo e-mail já usa o texto novo (com auditoria)", async () => {
    const res = await PATCH(
      `${ADMIN}/EmailTemplates('CHARGE')`,
      { subject: "Pix: {{titulo}}", body: "Fala, {{nome}}!\n\nDeu {{valor}}." },
      S.adm,
    );
    expect(res.status).toBe(200);
    await notify(P.ana, "CHARGE", { title: "x", text: "x", vars: { titulo: "Churrasco", valor: "R$ 45,00" } });
    await flushOutbox();
    const mail = mailTo("ana@nt.com").at(-1);
    expect(mail.subject).toBe("Pix: Churrasco");
    expect(mail.html).toContain("Fala, Ana!");
    expect(mail.html).toContain("Deu R$ 45,00.");
    const log = await cds.db.run(SELECT.one.from("futebol.AuditLog").where({ action: "UPDATE_EMAIL_TEMPLATE", entityKey: "CHARGE" }));
    expect(JSON.parse(log.details).fields.sort()).toEqual(["body", "subject"]);

    const restored = await POST(`${ADMIN}/EmailTemplates('CHARGE')/AdminService.restoreDefault`, {}, S.adm);
    expect(restored.status).toBe(200);
    const row = await cds.db.run(SELECT.one.from("futebol.EmailTemplates").where({ templateType: "CHARGE" }));
    expect(row.subject).toBe(DEFAULT_TEMPLATES.CHARGE.subject);
  });

  test("recusa variável desconhecida, assunto vazio ou com quebra de linha", async () => {
    const bad = await PATCH(`${ADMIN}/EmailTemplates('CHARGE')`, { body: "Oi {{apelido}}" }, S.adm);
    expect(bad.status).toBe(400);
    expect(msg(bad)).toContain("{{apelido}}");
    expect(msg(bad)).toContain("{{nome}}");
    expect((await PATCH(`${ADMIN}/EmailTemplates('CHARGE')`, { subject: "  " }, S.adm)).status).toBe(400);
    expect((await PATCH(`${ADMIN}/EmailTemplates('CHARGE')`, { subject: "a\nBcc: x@y.com" }, S.adm)).status).toBe(400);
  });

  test("tipos fixos: não cria nem apaga regra ou modelo", async () => {
    expect((await POST(`${ADMIN}/NotificationRules`, { notificationType: "NEW_EVENT" }, S.adm)).status).toBe(405);
    expect((await DELETE(`${ADMIN}/NotificationRules('NEW_EVENT')`, S.adm)).status).toBe(405);
    expect((await DELETE(`${ADMIN}/EmailTemplates('CHARGE')`, S.adm)).status).toBe(405);
  });

  test("admin muda a regra pelo serviço (com auditoria); jogador não acessa", async () => {
    expect((await PATCH(`${ADMIN}/NotificationRules('VOTING_OPEN')`, { email: true }, S.adm)).status).toBe(200);
    const log = await cds.db.run(SELECT.one.from("futebol.AuditLog").where({ action: "UPDATE_NOTIFICATION_RULE", entityKey: "VOTING_OPEN" }));
    expect(JSON.parse(log.details)).toEqual({ inApp: true, email: true });
    await setRule("VOTING_OPEN", { email: false });
    expect((await GET(`${ADMIN}/NotificationRules`, S.ana)).status).toBe(403);
  });

  test("e-mail de teste vai para o próprio admin, com dados de exemplo", async () => {
    const res = await POST(`${ADMIN}/EmailTemplates('NEW_EVENT')/AdminService.sendTest`, {}, S.adm);
    expect(res.status).toBe(200);
    expect(res.data.value).toContain("MAIL_PROVIDER=console");
    const mail = mailTo("adm@nt.com").at(-1);
    expect(mail.subject).toBe("[Teste] Novo evento: Jogo de terça");
    expect(mail.html).toContain("Arena Society");
  });
});

describe("sino do jogador", () => {
  test("vê só os próprios avisos; conta, marca uma e marca todas", async () => {
    await notify([P.ana, P.bia], "VOTING_OPEN", { title: "Votação aberta: teste", text: "x", link: "#/votacao" });
    const unread = async (who) => (await GET(`${PLAYER}/MyNotifications/$count?$filter=isRead eq false`, S[who])).data;

    const list = (await GET(`${PLAYER}/MyNotifications?$orderby=createdAt desc`, S.ana)).data.value;
    expect(list.length).toBeGreaterThan(0);
    expect(list.every((n) => n.player_ID === P.ana)).toBe(true);
    const vote = list.find((n) => n.title === "Votação aberta: teste");
    expect(vote.type_text).toBe("Votação aberta");

    const before = await unread("ana");
    expect((await POST(`${PLAYER}/MyNotifications(${vote.ID})/PlayerService.markAsRead`, {}, S.ana)).status).toBeLessThan(300);
    expect(await unread("ana")).toBe(before - 1);

    // A Bia não marca o aviso da Ana.
    const biaNote = (await GET(`${PLAYER}/MyNotifications?$filter=title eq 'Votação aberta: teste'`, S.bia)).data.value[0];
    expect([403, 404]).toContain((await POST(`${PLAYER}/MyNotifications(${biaNote.ID})/PlayerService.markAsRead`, {}, S.ana)).status);
    expect((await GET(`${PLAYER}/MyNotifications(${biaNote.ID})`, S.ana)).status).toBe(404);

    const all = await POST(`${PLAYER}/markAllAsRead`, {}, S.ana);
    expect(all.data.value).toBe(before - 1);
    expect(await unread("ana")).toBe(0);
    expect(await unread("bia")).toBeGreaterThan(0);
  });

  test("pelo OData V2, como o app chama", async () => {
    await notify(P.ana, "VOTING_OPEN", { title: "V2", text: "x", link: "#/votacao" });
    const count = await GET(`/odata/v2/player/MyNotifications/$count?$filter=isRead eq false`, S.ana);
    expect(Number(count.data)).toBe(1);
    const all = await POST(`/odata/v2/player/markAllAsRead`, {}, { headers: { ...S.ana.headers, "content-type": "application/json" } });
    expect(all.status).toBe(200);
    expect(Number((await GET(`/odata/v2/player/MyNotifications/$count?$filter=isRead eq false`, S.ana)).data)).toBe(0);
  });
});
