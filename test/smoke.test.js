// Teste mínimo do CI: o CAP carrega e todos os arquivos .cds compilam.
import cds from "@sap/cds";
import fs from "node:fs";
import path from "node:path";

const root = path.join(import.meta.dirname, "..");
const hasCds = (dir) =>
  fs.existsSync(path.join(root, dir)) &&
  fs.readdirSync(path.join(root, dir), { recursive: true }).some((f) => String(f).endsWith(".cds"));

describe("smoke", () => {
  test("@sap/cds carrega", () => {
    expect(cds.version).toBeDefined();
  });

  const modelDirs = ["db", "srv"].filter(hasCds);
  (modelDirs.length ? test : test.skip)("modelo CDS compila", async () => {
    const csn = await cds.load(modelDirs.map((d) => path.join(root, d)));
    expect(csn.definitions).toBeDefined();
  });
});
