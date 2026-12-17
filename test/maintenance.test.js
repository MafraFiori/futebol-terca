// Modo manutenção, validade do banco e ordem da renovação (issue #37).
import { createMaintenanceServer, isMaintenance } from "../srv/lib/maintenance.js";
import { dbExpiry } from "../srv/lib/db-expiry.js";
import { backup, checkPassphrase, isDue, prepare, restoreBackup, resume, swap } from "../scripts/lib/rotate.js";

describe("modo manutenção", () => {
  let server, base;
  beforeAll(async () => {
    server = createMaintenanceServer();
    await new Promise((r) => server.listen(0, r));
    base = `http://localhost:${server.address().port}`;
  });
  afterAll(() => new Promise((r) => server.close(r)));

  test("health 200; página para o navegador; JSON para a API", async () => {
    expect((await fetch(`${base}/health`)).status).toBe(200);
    const page = await fetch(`${base}/player/`, { headers: { accept: "text/html" } });
    expect([page.status, page.headers.get("retry-after")]).toEqual([503, "300"]);
    expect(await page.text()).toContain("Já voltamos");
    const api = await fetch(`${base}/odata/v4/player/Me`, { method: "POST" });
    expect((await api.json()).error.message).toMatch(/manutenção/);
    expect([isMaintenance("true"), isMaintenance("false"), isMaintenance(undefined)]).toEqual([true, false, false]);
  });
});

test("dbExpiry: a partir do dia 20; zero desliga", () => {
  expect(dbExpiry("2026-03-01", "2026-03-20", 30)).toBeNull();
  expect(dbExpiry("2026-03-01", "2026-03-21", 30)).toEqual({ age: 20, daysLeft: 10, expiresOn: "2026-03-31" });
  expect(dbExpiry("2026-03-01", "2026-04-02", 30).daysLeft).toBe(-2);
  expect(dbExpiry("2026-03-01", "2026-03-25", 0)).toBeNull();
});

test("isDue: 22º dia, longe de terça; perto do fim, qualquer dia", () => {
  const at = (d) => new Date(`2026-03-${d}T06:23:00Z`); // 03/03/2026 é terça
  expect(isDue("2026-03-01T00:00:00Z", at(20))).toBe(false);
  expect(isDue("2026-03-01T00:00:00Z", at(24))).toBe(false); // terça
  expect(isDue("2026-03-01T00:00:00Z", at(26))).toBe(true);
  expect(isDue("2026-03-04T00:00:00Z", at(31))).toBe(true); // terça, mas urgente
});

describe("renovação", () => {
  const COUNTS = { futebol_players: 3, futebol_settings: 1 };
  const passphrase = "senha-bem-comprida-de-teste";
  let calls, states, ctx, live, fail;

  beforeEach(() => {
    calls = [];
    states = [];
    live = { old: { ...COUNTS } };
    fail = {};
    const step = (name, result) => async (...args) => {
      const call = `${name}:${args.filter((a) => typeof a === "string").join(",")}`;
      calls.push(call);
      if (fail[name]) throw new Error(`falha em ${name}`);
      return typeof result === "function" ? result(...args) : result;
    };
    const info = (id) => ({ id, name: "futebol-db", plan: "free", version: "16", region: "virginia", owner: { id: "own" }, ipAllowList: [], createdAt: "2026-03-01T10:00:00Z", status: "available" });
    ctx = {
      log: () => {}, sleep: async () => {},
      api: {
        findDatabase: async () => (live.old || live.new ? info(live.old ? "old" : "new") : null),
        findService: async () => ({ id: "srv", ownerId: "own" }),
        database: async (id) => info(id),
        connection: async (id) => ({ externalConnectionString: id, internalConnectionString: `interna-${id}` }),
        createDatabase: step("create", () => ((live.new = {}), { ...info("new"), createdAt: "2026-03-26T06:30:00Z" })),
        deleteDatabase: step("delete", () => { delete live.old; }),
        waitDatabase: async () => true,
        setEnv: step("env"), deploy: step("deploy"),
      },
      pg: {
        dump: step("dump"), list: step("list"), encrypt: step("encrypt"), decrypt: step("decrypt"), remove: step("remove"), query: step("query"),
        restore: step("restore", (_v, url) => { live[url] = { ...COUNTS }; }),
        countRows: async (_v, url) => ({ ...live[url] }),
        withScratchDatabase: (_v, fn) => fn("scratch"),
      },
    };
  });
  const options = () => ({ databaseName: "futebol-db", serviceName: "futebol-terca", dump: "d", file: "f.gpg", passphrase, saveState: async (s) => { states.push({ ...s }); } });

  test("caminho feliz: testa antes de apagar e termina fora da manutenção", async () => {
    const state = await prepare(ctx, options());
    expect(calls).not.toContain("delete:old");
    expect(calls.indexOf("env:srv,MAINTENANCE,true")).toBeLessThan(calls.indexOf("dump:16,old,d"));
    await swap(ctx, { ...options(), state });
    const order = ["encrypt:d,f.gpg," + passphrase, "delete:old", "create:", "restore:16,new,d", "env:srv,DATABASE_URL,interna-new", "env:srv,MAINTENANCE,false"].map((c) => calls.indexOf(c));
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(order).not.toContain(-1);
    expect(calls.find((c) => c.startsWith("query"))).toContain("dbcreatedat = '2026-03-26'");
    expect(calls.at(-1)).toBe("deploy:srv");
    expect(states.at(-1)).toMatchObject({ deleted: true, maintenance: false });
  });

  test("dump que não restaura, ou banco mudado depois do dump: não apaga, e o app volta", async () => {
    const state = await prepare(ctx, options());
    live.old.futebol_players = 4;
    await expect(swap(ctx, { ...options(), state })).rejects.toThrow(/desde o dump: futebol_players/);
    fail.restore = true;
    await expect(prepare(ctx, options())).rejects.toThrow("falha em restore");
    expect(calls).not.toContain("delete:old");
    await resume(ctx, { ...options(), state: states.at(-1) });
    expect(calls.slice(-2)).toEqual(["env:srv,MAINTENANCE,false", "deploy:srv"]);
  });

  test("falha depois de apagar: fica em manutenção, e o restore recupera", async () => {
    const state = await prepare(ctx, options());
    fail.create = true;
    await expect(swap(ctx, { ...options(), state })).rejects.toThrow("falha em create");
    await expect(resume(ctx, { ...options(), state: states.at(-1) })).rejects.toThrow(/já foi apagado/);
    expect(calls).not.toContain("env:srv,MAINTENANCE,false");
    fail.create = false;
    await restoreBackup(ctx, { ...options(), ownerTemplate: { version: "16", region: "virginia", ipAllowList: [] } });
    expect(live.new).toEqual(COUNTS);
    expect(calls).toContain("env:srv,MAINTENANCE,false");
  });

  test("restore não grava em banco com dados; plano pago não renova; agenda respeita o dia", async () => {
    await expect(restoreBackup(ctx, options())).rejects.toThrow(/não está vazio/);
    expect(await prepare(ctx, { ...options(), scheduled: true, now: new Date("2026-03-10T06:00:00Z") })).toBeNull();
    const database = ctx.api.database;
    ctx.api.database = async (id) => ({ ...(await database(id)), plan: "basic_256mb" });
    await expect(prepare(ctx, options())).rejects.toThrow(/não expira/);
    expect(calls.filter((c) => /^(env|delete|create)/.test(c))).toEqual([]);
  });

  test("backup: testado, criptografado e sem deixar o arquivo aberto; senha curta é recusada", async () => {
    await backup(ctx, options());
    expect(calls).toContain(`encrypt:f.gpg.plain,f.gpg,${passphrase}`);
    expect(calls.at(-1)).toBe("remove:f.gpg.plain");
    expect(() => checkPassphrase("curta")).toThrow(/20 caracteres/);
    live.scratch = {};
    ctx.pg.restore = async () => {};
    await expect(backup(ctx, options())).rejects.toThrow(/não serve como backup/);
  });
});
