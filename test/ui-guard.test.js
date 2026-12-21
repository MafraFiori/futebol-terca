// Regras puras dos apps UI5 (app/common), issue #8. Esses arquivos usam
// sap.ui.define (não são módulos Node): o teste roda cada um num contexto com
// um sap.ui.define falso que só captura o que o módulo exporta.
import { readFileSync } from "node:fs";
import vm from "node:vm";

function loadUi5Module(path) {
  let exported;
  const sap = { ui: { define: (_deps, factory) => (exported = factory()) } };
  vm.runInNewContext(readFileSync(new URL(path, import.meta.url), "utf8"), { sap });
  return exported;
}

const guard = loadUi5Module("../app/common/routing/guard.js");
const errors = loadUi5Module("../app/common/model/errors.js");
const formatter = loadUi5Module("../app/common/model/formatter.js");

const player = { id: "1", isAdmin: false };
const admin = { id: "2", isAdmin: true };
const decide = (o) => guard.decide({ isPublic: false, session: null, requireAdmin: false, homeRoute: "home", ...o });

describe("guard de rotas", () => {
  test("rota protegida sem sessão: vai para o login guardando o destino", () => {
    expect(decide({ routeName: "charges" })).toEqual({ route: "login", remember: true });
  });

  test("endereço desconhecido sem sessão também vai para o login", () => {
    expect(decide({ routeName: null })).toEqual({ route: "login", remember: true });
  });

  test("rota protegida com sessão: segue", () => {
    expect(decide({ routeName: "charges", session: player })).toEqual({ allow: true });
  });

  test("rotas públicas abrem sem sessão", () => {
    for (const routeName of ["login", "forgotPassword", "resetPassword", "acceptInvitation"]) {
      expect(decide({ routeName, isPublic: true })).toEqual({ allow: true });
    }
  });

  test("já logado, o login leva ao início; link de convite abre mesmo assim", () => {
    expect(decide({ routeName: "login", isPublic: true, session: player })).toEqual({ route: "home" });
    expect(decide({ routeName: "acceptInvitation", isPublic: true, session: player })).toEqual({ allow: true });
  });

  test("app admin: jogador comum vai para /player/, admin segue", () => {
    expect(decide({ routeName: "dashboard", requireAdmin: true, session: player })).toEqual({ url: "/player/" });
    expect(decide({ routeName: "dashboard", requireAdmin: true, session: admin })).toEqual({ allow: true });
  });

  test("app admin sem sessão: login do próprio app admin", () => {
    expect(decide({ routeName: "dashboard", requireAdmin: true })).toEqual({ route: "login", remember: true });
  });

  describe("conta sem grupo (#50)", () => {
    const noGroup = { id: null, isAdmin: false, hasGroup: false };
    const inPlayer = (o) => decide({ noGroupRoute: "createGroup", session: noGroup, ...o });

    test("qualquer tela do grupo leva para Criar grupo", () => {
      expect(inPlayer({ routeName: "home" })).toEqual({ route: "createGroup" });
      expect(inPlayer({ routeName: "charges" })).toEqual({ route: "createGroup" });
    });

    test("Criar grupo e o link de convite abrem", () => {
      expect(inPlayer({ routeName: "createGroup" })).toEqual({ allow: true });
      expect(inPlayer({ routeName: "acceptInvitation", isPublic: true })).toEqual({ allow: true });
    });

    test("no app admin vai para o app do jogador", () => {
      expect(decide({ routeName: "dashboard", requireAdmin: true, session: noGroup })).toEqual({ url: "/player/" });
    });

    test("quem já está num grupo também pode abrir Criar grupo", () => {
      expect(decide({ routeName: "createGroup", noGroupRoute: "createGroup", session: { ...player, hasGroup: true } })).toEqual({ allow: true });
    });
  });
});

describe("mensagens de erro do backend", () => {
  test("formato OData V2 e V4", () => {
    const v2 = { responseText: JSON.stringify({ error: { code: "400", message: { lang: "pt", value: "Link expirado" } } }) };
    const v4 = { responseText: JSON.stringify({ error: { code: "400", message: "Sem vaga" } }) };
    expect(errors.messageOf(v2, "x")).toBe("Link expirado");
    expect(errors.messageOf(v4, "x")).toBe("Sem vaga");
  });

  test("corpo que não é JSON ou sem mensagem: texto padrão", () => {
    expect(errors.messageOf({ responseText: "<html>502</html>" }, "padrão")).toBe("padrão");
    expect(errors.messageOf(undefined, "padrão")).toBe("padrão");
  });
});

test("iniciais do avatar", () => {
  expect(formatter.initials("Rennan da Silva Schiavi")).toBe("RS");
  expect(formatter.initials("  zé ")).toBe("Z");
  expect(formatter.initials(null)).toBe("");
});

test("cor do status a partir do UI.Criticality", () => {
  expect(formatter.criticalityState(3)).toBe("Success");
  expect(formatter.criticalityState("2")).toBe("Warning");
  expect(formatter.criticalityState(1)).toBe("Error");
  expect(formatter.criticalityState(0)).toBe("None");
  expect(formatter.criticalityState(null)).toBe("None");
});

test("erro dentro do $batch do submitChanges", () => {
  const failed = {
    __batchResponses: [
      { response: { statusCode: "409", body: JSON.stringify({ error: { message: { value: "CPF repetido" } } }) } },
    ],
  };
  expect(errors.batchMessage(failed, "x")).toBe("CPF repetido");
  expect(errors.batchMessage({ __batchResponses: [{ __changeResponses: [{ statusCode: "201" }] }] }, "x")).toBeNull();
  expect(errors.batchMessage(undefined, "x")).toBeNull();
});

test("endereço da capa do evento (#25)", () => {
  expect(formatter.coverUrl("abc-123")).toBe("/events/abc-123/cover");
  expect(formatter.coverUrl(null)).toBe("");
});

test("atalho para os gols: jogo publicado, do dia em diante (#32)", () => {
  const day = (offset) => {
    const d = new Date();
    return new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate() + offset));
  };
  expect(formatter.hasGoals("MATCH", "COMPLETED", day(-1))).toBe(true);
  expect(formatter.hasGoals("MATCH", "OPEN", day(0))).toBe(true);
  expect(formatter.hasGoals("MATCH", "OPEN", day(1))).toBe(false);
  expect(formatter.hasGoals("MATCH", "CANCELLED", day(-1))).toBe(false);
  expect(formatter.hasGoals("SOCIAL", "COMPLETED", day(-1))).toBe(false);
  expect(formatter.hasGoals("MATCH", "OPEN", null)).toBe(false);
});
