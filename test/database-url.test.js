// DATABASE_URL do Render → credenciais do CAP (srv/lib/database-url.js), issue #10.
import { credentialsFromUrl } from "../srv/lib/database-url.js";

test("URL interna do Render: campos separados, sem SSL", () => {
  expect(credentialsFromUrl("postgresql://futebol_user:abc123@dpg-xyz-a/futebol")).toEqual({
    host: "dpg-xyz-a",
    port: 5432,
    user: "futebol_user",
    password: "abc123",
    database: "futebol",
  });
});

test("porta explícita, caracteres especiais na senha e sslmode=require", () => {
  const c = credentialsFromUrl("postgres://u:p%40ss%3Aw%2Frd@host.render.com:6543/db?sslmode=require");
  expect(c).toMatchObject({ host: "host.render.com", port: 6543, password: "p@ss:w/rd", database: "db" });
  expect(c.ssl).toEqual({ rejectUnauthorized: false });
});

test("URL inválida ou de outro banco: erro claro (sem mostrar a URL, que tem senha)", () => {
  expect(() => credentialsFromUrl("nada")).toThrow("DATABASE_URL inválida");
  expect(() => credentialsFromUrl("mysql://u:segredo@h/db")).toThrow(/postgres/);
  expect(() => credentialsFromUrl("mysql://u:segredo@h/db")).not.toThrow(/segredo/);
});
