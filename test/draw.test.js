// Sorteio de times (issue #30; seção 7.0.2): a função pura.
import { balanceOf, bibColor, draw, randomFrom } from "../srv/lib/draw.js";

const CONFIG = {
  drawMode: "BALANCED", outfieldPlayersPerTeam: 6, goalkeepersPerTeam: 1, autoTeamCount: true, fixedTeamCount: null,
  leftoverPlayers: "WAIT_TEAM", noGoalkeeper: "ROTATION", bibColors: "Laranja,Verde,Sem colete", balancePositions: true,
  pairMemoryGames: 3, drawSolutions: 100, drawTolerancePct: 3,
};
/** n de linha (p01...) e g goleiros (g01...), na ordem de chegada; forças variadas, fixas pela semente. */
function people(n, g = 0, over = () => ({})) {
  const random = randomFrom(`pessoas-${n}-${g}`);
  const make = (prefix, count, start) =>
    Array.from({ length: count }, (_, i) => {
      const p = {
        id: `${prefix}${String(i + 1).padStart(2, "0")}`, strength: Math.round((2 + random() * 3) * 10) / 10,
        goalkeeper: prefix === "g", role: null, arrivalOrder: start + i + 1,
      };
      return { ...p, ...over(p) };
    });
  return [...make("p", n, 0), ...make("g", g, n)];
}
const run = (players, config = {}, rest = {}) => draw({ players, config: { ...CONFIG, ...config }, seed: "semente", ...rest });
const ids = (team) => team.players.map((p) => p.id).sort();
const sizes = (result) => result.teams.map((t) => t.players.length);
const playing = (result) => result.teams.filter((t) => !t.standby);
const teamOf = (result, id) => result.teams.find((t) => ids(t).includes(id)).number;

describe("reprodutível pela semente", () => {
  test.each(["BALANCED", "RANDOM", "FIRST_COME"])("%s: mesma semente, mesmo resultado, em qualquer ordem de entrada", (drawMode) => {
    const players = people(14, 2);
    const a = run(players, { drawMode });
    expect(run([...players].reverse(), { drawMode })).toEqual(a);
    expect(run(players, { drawMode })).toEqual(a);
  });

  test("sementes diferentes variam os times", () => {
    const seen = new Set(Array.from({ length: 20 }, (_, i) => JSON.stringify(playing(run(people(18, 3), {}, { seed: `s${i}` })).map(ids).sort())));
    expect(seen.size).toBeGreaterThan(3);
  });
});

describe("equilíbrio", () => {
  // Presentes de linha e goleiros; forças de 2,0 a 5,0.
  test.each([[12, 2], [18, 3], [24, 4], [14, 2], [12, 0], [12, 1], [13, 2], [10, 2], [30, 5]])("%i de linha e %i goleiros: abaixo de 5%", (n, g) => {
    for (let i = 0; i < 5; i++) {
      for (const leftoverPlayers of ["WAIT_TEAM", "DISTRIBUTE"]) {
        const result = run(people(n, g), { leftoverPlayers }, { seed: `s${i}` });
        expect(result.balancePct).toBeLessThan(5);
        expect(result.teams.flatMap(ids).sort()).toEqual(people(n, g).map((p) => p.id).sort()); // ninguém some nem repete
      }
    }
  });

  test("a diferença é (maior - menor) ÷ média da força total", () => {
    expect(balanceOf([22, 20, 18])).toBe(20);
    expect(balanceOf([20])).toBe(0);
    const result = run(people(12, 2));
    expect(result.balancePct).toBe(balanceOf(result.teams.map((t) => t.totalStrength)));
    const team = result.teams[0];
    expect(team.totalStrength).toBeCloseTo(team.players.reduce((sum, p) => sum + p.strength, 0), 2);
    expect(team.avgStrength).toBeCloseTo(team.totalStrength / 7, 2);
  });

  test("posições: defensores e atacantes divididos", () => {
    const roles = ["DEFENSE", "DEFENSE", "MIDFIELD", "ATTACK"];
    const players = people(12, 2, (p) => ({ role: roles[(p.arrivalOrder - 1) % 4] }));
    for (const team of run(players).teams) {
      const count = (role) => team.players.filter((p) => !p.goalkeeper && players.find((q) => q.id === p.id).role === role).length;
      expect(count("DEFENSE")).toBeGreaterThanOrEqual(2); // 6 no total: 3 e 3, com folga de 1
      expect(count("ATTACK")).toBeGreaterThanOrEqual(1);
    }
  });

  test("todos novatos (mesma força): times iguais", () => {
    expect(run(people(12, 2, () => ({ strength: 3 }))).balancePct).toBe(0);
  });
});

describe("formato", () => {
  test("sobra: time de espera com os últimos a chegar", () => {
    const result = run(people(15, 2));
    expect(sizes(result)).toEqual([7, 7, 3]);
    expect(result.teams[2]).toMatchObject({ standby: true, name: "Time de espera", color: "Sem colete" });
    expect(ids(result.teams[2])).toEqual(["p13", "p14", "p15"]);
  });

  test("sobra distribuída: alguns times com um a mais, ninguém espera", () => {
    const result = run(people(15, 2), { leftoverPlayers: "DISTRIBUTE" });
    expect(sizes(result).sort()).toEqual([8, 9]);
    expect(result.teams.some((t) => t.standby)).toBe(false);
  });

  test("número de times: automático, fixo e no mínimo 2", () => {
    expect(playing(run(people(20, 2)))).toHaveLength(3);
    expect(playing(run(people(20, 2), { autoTeamCount: false, fixedTeamCount: 2 }))).toHaveLength(2);
    expect(sizes(run(people(20, 2), { autoTeamCount: false, fixedTeamCount: 2 }))).toEqual([7, 7, 8]);
    expect(sizes(run(people(9, 2)))).toEqual([6, 5].sort().reverse());
    // Fixo com pouca gente: divide o que tem.
    expect(sizes(run(people(10, 0), { autoTeamCount: false, fixedTeamCount: 3 })).sort()).toEqual([3, 3, 4]);
  });

  test("um goleiro por time; o goleiro a mais espera, ou joga na linha se a sobra é distribuída", () => {
    const wait = run(people(12, 3));
    expect(playing(wait).every((t) => t.players.filter((p) => p.goalkeeper).length === 1)).toBe(true);
    expect(wait.teams[2]).toMatchObject({ standby: true, players: [{ id: "g03", goalkeeper: true }] });
    const spread = run(people(12, 3), { leftoverPlayers: "DISTRIBUTE" });
    expect(sizes(spread).sort()).toEqual([7, 8]);
    expect(spread.teams.flatMap((t) => t.players).find((p) => p.id === "g03").goalkeeper).toBe(false);
  });

  test("faltou goleiro: rodízio marca quem começa e completa o time com a sobra", () => {
    const result = run(people(14, 1));
    expect(sizes(result)).toEqual([7, 7, 1]); // 1 goleiro + 6, e 7 de linha
    const [withKeeper, without] = result.teams;
    expect(withKeeper.players.some((p) => p.rotatingGoalkeeper)).toBe(false);
    const rotating = without.players.filter((p) => p.rotatingGoalkeeper);
    expect(rotating).toHaveLength(1);
    expect(rotating[0].id).toBe(ids(without).at(-1)); // o último a chegar começa
  });

  test("faltou goleiro, sem goleiro fixo: ninguém é marcado nem compensa", () => {
    const result = run(people(14, 1), { noGoalkeeper: "NONE" });
    expect(sizes(result)).toEqual([7, 6, 2]);
    expect(result.teams.flatMap((t) => t.players).some((p) => p.rotatingGoalkeeper)).toBe(false);
  });

  test("sem goleiro por time (0): todo mundo é de linha", () => {
    const result = run(people(10, 2), { goalkeepersPerTeam: 0 });
    expect(sizes(result)).toEqual([6, 6]);
    expect(result.teams.flatMap((t) => t.players).some((p) => p.goalkeeper)).toBe(false);
    expect(result.teams.every((t) => t.players.some((p) => p.rotatingGoalkeeper))).toBe(true);
  });

  test("nomes e cores dos coletes; acabaram as cores, vale o número", () => {
    const result = run(people(24, 4), { bibColors: " Laranja, Verde,Sem colete," });
    expect(result.teams.map((t) => [t.name, t.color])).toEqual([["Time Laranja", "Laranja"], ["Time Verde", "Verde"], ["Time sem colete", "Sem colete"], ["Time 4", null]]);
    expect(bibColor(null, 0)).toBeNull();
  });

  test("gente de menos: erro que diz quantos faltam", () => {
    expect(() => run(people(1, 2))).toThrow(/pelo menos 2 jogadores de linha/);
    expect(() => run([])).toThrow(/pelo menos 2/);
    expect(() => run(people(3), { autoTeamCount: false, fixedTeamCount: 4 })).toThrow(/pelo menos 4/);
    expect(() => run(people(12), { drawMode: "CAPTAINS" })).toThrow(/capitães ainda não está disponível/);
  });
});

describe("ordem de chegada", () => {
  test("os primeiros formam o time 1", () => {
    const result = run(people(13, 2), { drawMode: "FIRST_COME" });
    expect(ids(result.teams[0])).toEqual(["g01", "p01", "p02", "p03", "p04", "p05", "p06"]);
    expect(ids(result.teams[2])).toEqual(["p13"]);
  });
});

describe("restrições e duplas repetidas", () => {
  const seeds = Array.from({ length: 8 }, (_, i) => ({ seed: `s${i}` }));

  test("juntos e separados são sempre cumpridos quando dá", () => {
    const constraints = [{ a: "p01", b: "p02", type: "TOGETHER" }, { a: "p03", b: "p04", type: "APART" }, { a: "g01", b: "p05", type: "TOGETHER" }];
    for (const s of seeds) {
      const result = run(people(12, 2), {}, { ...s, constraints });
      expect(result.violations).toEqual([]);
      expect(teamOf(result, "p01")).toBe(teamOf(result, "p02"));
      expect(teamOf(result, "p03")).not.toBe(teamOf(result, "p04"));
      expect(teamOf(result, "g01")).toBe(teamOf(result, "p05"));
      expect(result.balancePct).toBeLessThan(5);
    }
  });

  test("impossível de cumprir: avisa, e os times continuam equilibrados", () => {
    const apart = (a, b) => ({ a, b, type: "APART" });
    for (const s of seeds) {
      const result = run(people(12, 2), {}, { ...s, constraints: [apart("p01", "p02"), apart("p02", "p03"), apart("p01", "p03")] });
      expect(result.violations).toHaveLength(1);
      expect(result.balancePct).toBeLessThan(5);
    }
  });

  test("evita repetir duplas, sem perder o equilíbrio", () => {
    // Todos com a mesma força: só as duplas decidem. Na semana passada, p01 a p06 juntos.
    const players = people(12, 0, () => ({ strength: 3 }));
    const repeats = [];
    for (const group of [players.slice(0, 6), players.slice(6)]) group.forEach((a, i) => group.slice(i + 1).forEach((b) => repeats.push([a.id, b.id, 3])));
    for (const s of seeds) {
      const result = run(players, { drawTolerancePct: 0 }, { ...s, repeats });
      expect(ids(result.teams[0]).filter((id) => id <= "p06")).toHaveLength(3); // metade de cada time antigo
      expect(result.balancePct).toBe(0);
    }
  });
});
