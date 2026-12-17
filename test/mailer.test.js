// Mailer (srv/lib/mailer.js) e modelos de e-mail, issue #7.
// O fetch é trocado por um falso: nenhum teste chama a internet.
import { jest } from "@jest/globals";
import { send, outbox, buildMime, parseAddress, _resetTokenCache } from "../srv/lib/mailer.js";
import { invitation, passwordReset, escapeHtml } from "../srv/lib/mail-templates.js";

const ENV_KEYS = ["MAIL_PROVIDER", "MAIL_FROM", "GMAIL_CLIENT_ID", "GMAIL_CLIENT_SECRET", "GMAIL_REFRESH_TOKEN", "BREVO_API_KEY"];
const savedEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
const realFetch = global.fetch;

// Responde em ordem as chamadas ao fetch e guarda o que foi pedido.
function fakeFetch(...responses) {
  const calls = [];
  global.fetch = jest.fn(async (url, init) => {
    calls.push({ url, init });
    const { status = 200, body = {} } = responses.shift() ?? {};
    return { ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) };
  });
  return calls;
}

const message = { to: "joao@exemplo.com", subject: "Convite para o Futebol de Terça", html: "<p>Olá, João</p>" };

beforeEach(() => {
  ENV_KEYS.forEach((k) => delete process.env[k]);
  outbox.length = 0;
  _resetTokenCache();
});

afterAll(() => {
  global.fetch = realFetch;
  ENV_KEYS.forEach((k) => (savedEnv[k] === undefined ? delete process.env[k] : (process.env[k] = savedEnv[k])));
});

describe("console (padrão)", () => {
  test("sem MAIL_PROVIDER: guarda na outbox e não chama a rede", async () => {
    const calls = fakeFetch();
    await expect(send(message)).resolves.toEqual({ provider: "console" });
    expect(outbox).toEqual([message]);
    expect(calls).toHaveLength(0);
  });

  test("em produção o corpo (com links e tokens) não vai para o log", async () => {
    const savedNodeEnv = process.env.NODE_ENV;
    process.env.NODE_ENV = "production";
    const spies = ["info", "warn", "log"].map((m) => jest.spyOn(console, m).mockImplementation(() => {}));
    try {
      await send({ ...message, html: "<a href='https://app/#/redefinir/TOKEN-SECRETO'>x</a>" });
      const logged = spies.flatMap((s) => s.mock.calls.flat()).join(" ");
      expect(logged).toContain("NÃO enviado");
      expect(logged).not.toContain("TOKEN-SECRETO");
    } finally {
      spies.forEach((s) => s.mockRestore());
      process.env.NODE_ENV = savedNodeEnv;
    }
  });

  test("provedor desconhecido dá erro", async () => {
    process.env.MAIL_PROVIDER = "smtp";
    await expect(send(message)).rejects.toThrow("MAIL_PROVIDER inválido");
  });
});

describe("validação", () => {
  test("quebra de linha no destinatário ou assunto é recusada (injeção de cabeçalho)", async () => {
    await expect(send({ ...message, to: "a@x\r\nBcc: b@y" })).rejects.toThrow("Quebra de linha");
    await expect(send({ ...message, subject: "Oi\nBcc: b@y" })).rejects.toThrow("Quebra de linha");
  });

  test("sem destinatário ou sem corpo é recusado", async () => {
    await expect(send({ ...message, to: "" })).rejects.toThrow("sem destinatário");
    await expect(send({ ...message, html: "" })).rejects.toThrow("sem corpo");
  });
});

describe("gmail", () => {
  beforeEach(() => {
    Object.assign(process.env, {
      MAIL_PROVIDER: "gmail",
      MAIL_FROM: "Futebol de Terça <grupo@gmail.com>",
      GMAIL_CLIENT_ID: "cid",
      GMAIL_CLIENT_SECRET: "csecret",
      GMAIL_REFRESH_TOKEN: "rtoken",
    });
  });

  test("renova o token e envia a mensagem MIME em base64url", async () => {
    const calls = fakeFetch(
      { body: { access_token: "at-1", expires_in: 3599 } },
      { body: { id: "msg-1" } },
    );
    await expect(send(message)).resolves.toEqual({ provider: "gmail", id: "msg-1" });

    const tokenBody = new URLSearchParams(calls[0].init.body);
    expect(calls[0].url).toBe("https://oauth2.googleapis.com/token");
    expect(tokenBody.get("grant_type")).toBe("refresh_token");
    expect(tokenBody.get("refresh_token")).toBe("rtoken");

    expect(calls[1].url).toBe("https://gmail.googleapis.com/gmail/v1/users/me/messages/send");
    expect(calls[1].init.headers.Authorization).toBe("Bearer at-1");
    const mime = Buffer.from(JSON.parse(calls[1].init.body).raw, "base64url").toString("utf8");
    expect(mime).toContain("To: joao@exemplo.com");
    expect(mime).toContain("Content-Type: text/html; charset=UTF-8");
  });

  test("reaproveita o access token no segundo e-mail", async () => {
    const calls = fakeFetch(
      { body: { access_token: "at-1", expires_in: 3599 } },
      { body: { id: "msg-1" } },
      { body: { id: "msg-2" } },
    );
    await send(message);
    await send(message);
    expect(calls.map((c) => c.url).filter((u) => u.includes("oauth2"))).toHaveLength(1);
  });

  test("refresh token revogado: erro com o motivo do Google", async () => {
    fakeFetch({ status: 400, body: { error: "invalid_grant" } });
    await expect(send(message)).rejects.toThrow(/Renovar o token do Gmail falhou \(HTTP 400\).*invalid_grant/);
  });

  test("sem as variáveis do Gmail: erro dizendo qual falta", async () => {
    delete process.env.GMAIL_REFRESH_TOKEN;
    fakeFetch();
    await expect(send(message)).rejects.toThrow("GMAIL_REFRESH_TOKEN não definido");
  });
});

describe("brevo", () => {
  test("envia pela API com remetente separado em nome e e-mail", async () => {
    Object.assign(process.env, { MAIL_PROVIDER: "brevo", MAIL_FROM: "Futebol de Terça <grupo@gmail.com>", BREVO_API_KEY: "bk" });
    const calls = fakeFetch({ status: 201, body: { messageId: "<b-1>" } });
    await expect(send(message)).resolves.toEqual({ provider: "brevo", id: "<b-1>" });
    expect(calls[0].init.headers["api-key"]).toBe("bk");
    expect(JSON.parse(calls[0].init.body)).toMatchObject({
      sender: { name: "Futebol de Terça", email: "grupo@gmail.com" },
      to: [{ email: "joao@exemplo.com" }],
      subject: message.subject,
    });
  });
});

describe("MIME", () => {
  test("assunto e remetente com acento vão codificados (RFC 2047); corpo em base64", () => {
    const mime = buildMime({ ...message, from: "Futebol de Terça <grupo@gmail.com>" });
    const [headers, body] = mime.split("\r\n\r\n");
    expect(headers).toMatch(/^Subject: =\?UTF-8\?B\?.+\?=$/m);
    expect(headers).toMatch(/^From: =\?UTF-8\?B\?.+\?= <grupo@gmail.com>$/m);
    expect(Buffer.from(body.replace(/\r\n/g, ""), "base64").toString("utf8")).toBe(message.html);
  });

  test("parseAddress aceita 'Nome <email>' e só o e-mail", () => {
    expect(parseAddress("Grupo <g@x.com>")).toEqual({ name: "Grupo", email: "g@x.com" });
    expect(parseAddress("g@x.com")).toEqual({ email: "g@x.com" });
  });
});

describe("modelos", () => {
  test("convite traz o link, a validade e escapa o nome", async () => {
    const { subject, html } = await invitation({ name: "<b>Zé</b>", link: "https://app/player/#/convite/abc", days: 7 });
    expect(subject).toBe("Convite para o Futebol de Terça");
    expect(html).toContain('href="https://app/player/#/convite/abc"');
    expect(html).toContain("7 dias");
    expect(html).toContain("&lt;b&gt;Zé&lt;/b&gt;");
    expect(html).not.toContain("<b>Zé</b>");
  });

  test("redefinição traz o link e os minutos", async () => {
    const { subject, html } = await passwordReset({ name: "Ana", link: "https://app/player/#/redefinir/xyz", minutes: 30 });
    expect(subject).toContain("Redefinição de senha");
    expect(html).toContain("https://app/player/#/redefinir/xyz");
    expect(html).toContain("30 minutos");
  });

  test("escapeHtml cobre aspas e &", () => {
    expect(escapeHtml(`"a" & 'b'`)).toBe("&quot;a&quot; &amp; &#39;b&#39;");
  });
});
