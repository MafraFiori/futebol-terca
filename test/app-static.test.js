// Apps UI5 servidos pelo Express (srv/server.js), issue #8.
import cds from "@sap/cds";

process.env.JWT_SECRET ||= "segredo-de-teste";
const { GET, axios } = cds.test(import.meta.dirname + "/..");
axios.defaults.validateStatus = () => true;

test.each(["/player/", "/admin/"])("%s abre o index.html com o UI5 da CDN, sem cache", async (path) => {
  const res = await GET(path);
  expect(res.status).toBe(200);
  expect(res.data).toContain("https://ui5.sap.com/1.148.");
  expect(res.headers["cache-control"]).toBe("no-cache");
});

test("sem a barra no fim, redireciona (senão os caminhos relativos quebram)", async () => {
  const res = await GET("/player", { maxRedirects: 0 });
  expect(res.status).toBe(301);
  expect(res.headers.location).toBe("/player/");
});

test("código comum em /common e textos em UTF-8", async () => {
  expect((await GET("/common/BaseComponent.js")).status).toBe(200);
  const i18n = await GET("/common/i18n/i18n.properties");
  expect(i18n.headers["content-type"]).toBe("text/plain; charset=utf-8");
  expect(i18n.data).toContain("Administração");
});

test("CSP: script só do próprio site e da CDN do UI5, nada embutido", async () => {
  const res = await GET("/player/");
  const csp = res.headers["content-security-policy-report-only"] ?? res.headers["content-security-policy"];
  expect(csp).toMatch(/script-src 'self' https:\/\/ui5\.sap\.com/);
  expect(csp).not.toMatch(/script-src[^;]*unsafe/); // nem unsafe-inline nem unsafe-eval
  expect(csp).toMatch(/worker-src 'self' blob:/); // exportar para Excel (#12)
  expect(res.data).not.toMatch(/<script>(?!<\/script>)/); // nenhum <script> com código dentro
});

test("senha ou token na URL do /odata/v2/auth é recusado antes de ir para o log", async () => {
  for (const url of [
    "/odata/v2/auth/login?email='a%40x.com'&password='segredo'",
    "/odata/v2/auth/acceptInvitation?token='abc'&password='segredo'&lgpdAccepted=true",
  ]) {
    const res = await axios.post(url, {});
    expect(res.status).toBe(400);
    expect(res.data.error.message).toMatch(/no corpo/);
  }
});

test("GET /health: 200 com o banco no ar, sem cache", async () => {
  const res = await GET("/health");
  expect(res.status).toBe(200);
  expect(res.data).toEqual({ status: "ok" });
  expect(res.headers["cache-control"]).toBe("no-store");
});

test("GET /privacidade: política de privacidade pública, sem login e sem script", async () => {
  const res = await GET("/privacidade");
  expect(res.status).toBe(200);
  expect(res.headers["content-type"]).toMatch(/text\/html/);
  expect(res.headers["cache-control"]).toBe("no-cache");
  expect(res.data).toContain("Política de privacidade");
  expect(res.data).toContain("LGPD");
  expect(res.data).not.toMatch(/<script/);
});
