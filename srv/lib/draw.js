// Sorteio de times (issue #30; seção 7.0.2). Função pura: recebe quem chegou, a
// configuração, as duplas recentes, as restrições e a semente, e devolve os
// times. Não lê banco, relógio nem Math.random: a mesma entrada com a mesma
// semente dá sempre o mesmo resultado, e qualquer sorteio pode ser refeito a
// partir do DrawLogs (quem lê e grava é srv/lib/team-draw.js).
//
// Modo equilibrado: monta muitas soluções (snake draft com a força levemente
// embaralhada), melhora cada uma com trocas 1 a 1 e sorteia entre as melhores.

// Pesos do custo. A força entra em % da média dos times e manda no resultado; as
// duplas repetidas só desempatam soluções parecidas; restrição vale mais que tudo.
const WEIGHTS = { strength: 1, positions: 0.5, repeats: 2, constraints: 1000 };
// Quanto a força pode "balançar" na montagem inicial: mistura quem é parecido.
const SHUFFLE_BAND = 0.5;
// A tolerância é uma % do custo da melhor solução, com este custo mínimo como
// base: sem ele, um melhor custo perto de zero deixaria sempre a mesma solução.
// Com 3%, a folga é de 0,9 ponto: uns 2% de diferença entre dois times.
const TOLERANCE_BASE = 30;
// Teto de trabalho (soluções × pessoas²), uns 3 s no pior caso: o sorteio roda no
// servidor que atende todo mundo. Só corta com muita gente e muitas soluções.
const MAX_WORK = 2_000_000;
const ROLES = ['DEFENSE', 'MIDFIELD', 'ATTACK'];

export class DrawError extends Error {}

// ---------------------------------------------------------------- acaso com semente

/** PRNG mulberry32, iniciado pelo hash (FNV-1a) da semente em texto. */
export function randomFrom(seed) {
  let a = 2166136261;
  for (const ch of String(seed)) a = Math.imul(a ^ ch.codePointAt(0), 16777619);
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function shuffled(list, random) {
  const out = [...list];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [out[i], out[j]] = [out[j], out[i]];
  }
  return out;
}

// ---------------------------------------------------------------- formato

/** Cor do colete do time de índice i ("Laranja,Verde,Sem colete"), ou null. */
export function bibColor(bibColors, i) {
  return String(bibColors ?? '').split(',').map((c) => c.trim()).filter(Boolean)[i]?.slice(0, 20) ?? null;
}

/**
 * Quantos times, quem joga no gol, quem espera e quantos de linha em cada time.
 * - Times: linha ÷ jogadores por time (no mínimo 2), ou o número fixo.
 * - Gol: um por time, na ordem de chegada. Goleiro a mais espera ou, se a sobra
 *   é distribuída, joga na linha.
 * - Time sem goleiro, com rodízio, leva um de linha a mais, se houver.
 * - Espera: os últimos de linha a chegar.
 */
export function teamFormat(players, config) {
  const fixedKeepers = config.goalkeepersPerTeam > 0;
  const distribute = config.leftoverPlayers === 'DISTRIBUTE';
  const rotation = config.noGoalkeeper === 'ROTATION';
  const allKeepers = fixedKeepers ? players.filter((p) => p.goalkeeper) : [];
  let outfield = fixedKeepers ? players.filter((p) => !p.goalkeeper) : [...players];

  const fixed = config.autoTeamCount === false && config.fixedTeamCount ? config.fixedTeamCount : null;
  const teamCount = fixed ?? Math.max(2, Math.floor(outfield.length / config.outfieldPlayersPerTeam));
  const keepers = allKeepers.slice(0, teamCount);
  const extraKeepers = allKeepers.slice(teamCount);
  if (distribute && extraKeepers.length) {
    outfield = [...outfield, ...extraKeepers].sort(byArrival);
  }
  if (outfield.length < teamCount) {
    throw new DrawError(`Para sortear ${teamCount} times, faça o check-in de pelo menos ${teamCount} jogadores de linha`);
  }

  const wanted = Array.from({ length: teamCount }, (_, t) => config.outfieldPlayersPerTeam + (fixedKeepers && rotation && t >= keepers.length ? 1 : 0));
  const sizes = wanted.map(() => 0);
  let left = outfield.length;
  for (; left > 0; left--) {
    // O time a que mais falta gente; todos completos, para.
    const missing = wanted.map((w, t) => w - sizes[t]);
    const most = Math.max(...missing);
    if (most <= 0) break;
    sizes[missing.indexOf(most)]++;
  }
  if (distribute) {
    for (; left > 0; left--) {
      const people = sizes.map((n, t) => n + (t < keepers.length ? 1 : 0));
      sizes[people.indexOf(Math.min(...people))]++;
    }
  }
  return {
    teamCount,
    sizes,
    keepers,
    outfield: outfield.slice(0, outfield.length - left),
    waiting: [...(distribute ? [] : extraKeepers), ...outfield.slice(outfield.length - left)].sort(byArrival),
    rotation,
  };
}

const byArrival = (a, b) => (a.arrivalOrder ?? Infinity) - (b.arrivalOrder ?? Infinity) || (a.id < b.id ? -1 : 1);

// ---------------------------------------------------------------- modos

/** Ordem de chegada: os primeiros formam o time 1, os próximos o time 2... */
function inOrder(outfield, keepers, sizes) {
  const teams = sizes.map((_, t) => (keepers[t] ? [keepers[t]] : []));
  let next = 0;
  sizes.forEach((size, t) => {
    teams[t].push(...outfield.slice(next, next + size));
    next += size;
  });
  return teams;
}

/** Ordem de escolha em cobra (1, 2, 3, 3, 2, 1...), pulando time completo. */
function snake(list, sizes) {
  const order = [];
  const room = [...sizes];
  for (let round = 0; order.length < list.length; round++) {
    for (let k = 0; k < sizes.length && order.length < list.length; k++) {
      const t = round % 2 ? sizes.length - 1 - k : k;
      if (room[t] > 0) {
        room[t]--;
        order.push(t);
      }
    }
  }
  return order;
}

function balanced(format, { config, repeats = [], constraints = [] }, random) {
  const { teamCount: T, sizes, keepers, outfield } = format;
  const people = [...keepers, ...outfield];
  const n = people.length;
  const K = keepers.length;
  const indexOf = new Map(people.map((p, i) => [p.id, i]));
  const strength = people.map((p) => p.strength);
  const role = people.map((p, i) => (config.balancePositions && i >= K ? ROLES.indexOf(p.role) : -1));
  const mean = strength.reduce((a, b) => a + b, 0) / T || 1;

  // Duplas repetidas e restrições numa matriz só: o custo de i e k no mesmo time.
  const pair = Array.from({ length: n }, () => new Float64Array(n));
  const addPair = (a, b, value) => {
    const i = indexOf.get(a);
    const k = indexOf.get(b);
    if (i === undefined || k === undefined || i === k) return;
    pair[i][k] += value;
    pair[k][i] += value;
  };
  // Constante: o tamanho dos times não muda nas trocas.
  const pairsTogether = sizes.reduce((sum, size, t) => sum + ((size + (t < K ? 1 : 0)) * (size + (t < K ? 1 : 0) - 1)) / 2, 0) || 1;
  const perRepeat = WEIGHTS.repeats / (pairsTogether * Math.max(config.pairMemoryGames ?? 1, 1));
  for (const [a, b, times] of repeats) addPair(a, b, times * perRepeat);
  for (const c of constraints) addPair(c.a, c.b, c.type === 'APART' ? WEIGHTS.constraints : -WEIGHTS.constraints);

  const spread = (sums) => {
    let total = 0;
    for (const s of sums) total += (s - mean) ** 2;
    return ((WEIGHTS.strength * 100) / mean) * Math.sqrt(total / T);
  };
  // Mesma posição: diferença de até 1 jogador entre os times é normal.
  const uneven = (counts) => Math.max(0, Math.max(...counts) - Math.min(...counts) - 1) * WEIGHTS.positions;

  const noisy = (i) => strength[i] + random() * SHUFFLE_BAND;
  const sortedByNoise = (ids) => {
    const key = new Map(ids.map((i) => [i, noisy(i)]));
    return [...ids].sort((a, b) => key.get(b) - key.get(a));
  };
  const keeperIds = keepers.map((_, i) => i);
  const outfieldIds = outfield.map((_, i) => K + i);
  const groups = [0, 1, 2, -1].map((r) => outfieldIds.filter((i) => role[i] === r)).filter((g) => g.length);

  const solutions = new Map();
  const rounds = Math.max(1, Math.min(config.drawSolutions ?? 1, Math.floor(MAX_WORK / (n * n))));
  for (let round = 0; round < rounds; round++) {
    // Goleiros primeiro (o mais forte no time 1...); a linha em cobra, por posição.
    const teamOf = new Int32Array(n);
    sortedByNoise(keeperIds).forEach((i, t) => { teamOf[i] = t; });
    const picks = groups.flatMap(sortedByNoise);
    snake(picks, sizes).forEach((t, k) => { teamOf[picks[k]] = t; });

    const sums = new Float64Array(T);
    const roles = ROLES.map(() => new Int32Array(T));
    const bond = Array.from({ length: n }, () => new Float64Array(T)); // custo de i com cada time
    let pairCost = 0;
    for (let i = 0; i < n; i++) {
      sums[teamOf[i]] += strength[i];
      if (role[i] >= 0) roles[role[i]][teamOf[i]]++;
      for (let k = 0; k < n; k++) bond[i][teamOf[k]] += pair[i][k];
      pairCost += bond[i][teamOf[i]] / 2;
    }
    let posCost = roles.reduce((sum, counts) => sum + uneven(counts), 0);
    let cost = spread(sums) + posCost + pairCost;

    // Busca local: troca dois de times diferentes (goleiro só com goleiro) enquanto melhora.
    for (let improved = true; improved; ) {
      improved = false;
      for (let i = 0; i < n; i++) {
        for (let k = i + 1; k < n; k++) {
          const a = teamOf[i];
          const b = teamOf[k];
          if (a === b || i < K !== k < K) continue;
          const diff = strength[i] - strength[k];
          const newPair = pairCost + bond[i][b] - bond[i][a] + bond[k][a] - bond[k][b] - 2 * pair[i][k];
          sums[a] -= diff;
          sums[b] += diff;
          let newPos = posCost;
          if (role[i] !== role[k]) {
            if (role[i] >= 0) { roles[role[i]][a]--; roles[role[i]][b]++; }
            if (role[k] >= 0) { roles[role[k]][b]--; roles[role[k]][a]++; }
            newPos = roles.reduce((sum, counts) => sum + uneven(counts), 0);
          }
          const newCost = spread(sums) + newPos + newPair;
          if (newCost < cost - 1e-9) {
            teamOf[i] = b;
            teamOf[k] = a;
            for (let m = 0; m < n; m++) {
              const move = pair[m][i] - pair[m][k];
              bond[m][a] -= move;
              bond[m][b] += move;
            }
            cost = newCost;
            posCost = newPos;
            pairCost = newPair;
            improved = true;
          } else {
            sums[a] += diff;
            sums[b] -= diff;
            if (role[i] !== role[k]) {
              if (role[i] >= 0) { roles[role[i]][a]++; roles[role[i]][b]--; }
              if (role[k] >= 0) { roles[role[k]][b]++; roles[role[k]][a]--; }
            }
          }
        }
      }
    }
    // Os mesmos grupos com outro número de time são a mesma solução.
    const members = Array.from({ length: T }, () => []);
    teamOf.forEach((t, i) => members[t].push(i));
    const key = members.map((m) => m.join('.')).sort().join('|');
    if (!solutions.has(key)) solutions.set(key, { cost, members });
  }

  const found = [...solutions.values()];
  const best = Math.min(...found.map((s) => s.cost));
  // Sem a parte das restrições (múltiplos do peso delas), que não aumenta a folga.
  const quality = best - Math.round(best / WEIGHTS.constraints) * WEIGHTS.constraints;
  const slack = (Math.max(config.drawTolerancePct ?? 0, 0) / 100) * Math.max(quality, TOLERANCE_BASE);
  const good = found.filter((s) => s.cost <= best + slack + 1e-9);
  const chosen = good[Math.floor(random() * good.length)];
  return chosen.members.map((m) => m.map((i) => people[i]));
}

// ---------------------------------------------------------------- sorteio

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/** Diferença entre o time mais forte e o mais fraco, em % da média (força total). */
export function balanceOf(totals) {
  if (totals.length < 2) return 0;
  const mean = totals.reduce((a, b) => a + b, 0) / totals.length;
  return mean ? round2(((Math.max(...totals) - Math.min(...totals)) / mean) * 100) : 0;
}

/**
 * @param input.players [{ id, strength, goalkeeper, role, arrivalOrder }]
 * @param input.config parâmetros do Settings (drawMode, outfieldPlayersPerTeam...)
 * @param input.repeats [[idA, idB, vezes]] duplas que jogaram juntas há pouco
 * @param input.constraints [{ a, b, type: 'TOGETHER' | 'APART' }]
 * @param input.seed texto
 * @returns {{ teams: { number, name, color, standby, players: { id, strength, goalkeeper, rotatingGoalkeeper }[],
 *            totalStrength, avgStrength }[], balancePct: number, violations: object[] }}
 */
export function draw(input) {
  const { config, constraints = [], seed } = input;
  const random = randomFrom(seed);
  // A ordem em que o banco devolveu as pessoas não pode mudar o resultado.
  const players = [...input.players].sort(byArrival);
  const format = teamFormat(players, config);

  let groups;
  if (config.drawMode === 'FIRST_COME') groups = inOrder(format.outfield, format.keepers, format.sizes);
  else if (config.drawMode === 'RANDOM') groups = inOrder(shuffled(format.outfield, random), shuffled(format.keepers, random), format.sizes);
  else if (config.drawMode === 'BALANCED') groups = balanced(format, input, random);
  else throw new DrawError('O sorteio por capitães ainda não está disponível. Escolha outro modo nas configurações');

  const keeperIds = new Set(format.keepers.map((p) => p.id));
  const waitingKeeper = format.waiting.find((p) => p.goalkeeper && config.goalkeepersPerTeam > 0);
  if (waitingKeeper) keeperIds.add(waitingKeeper.id);
  const all = format.waiting.length ? [...groups, format.waiting] : groups;
  const teams = all.map((members, i) => {
    const standby = i === format.teamCount;
    const sorted = [...members].sort((a, b) => keeperIds.has(b.id) - keeperIds.has(a.id) || byArrival(a, b));
    // Sem goleiro, começa no gol o último do time a chegar.
    const rotates = format.rotation && !standby && !sorted.some((p) => keeperIds.has(p.id)) ? sorted.at(-1).id : null;
    const color = bibColor(config.bibColors, i);
    const total = sorted.reduce((sum, p) => sum + p.strength, 0);
    return {
      number: i + 1,
      name: standby ? 'Time de espera' : color ? `Time ${/^sem /i.test(color) ? color.toLowerCase() : color}` : `Time ${i + 1}`,
      color,
      standby,
      players: sorted.map((p) => ({ id: p.id, strength: p.strength, goalkeeper: keeperIds.has(p.id), rotatingGoalkeeper: p.id === rotates })),
      totalStrength: round2(total),
      avgStrength: round2(total / sorted.length),
    };
  });

  const teamOf = new Map(teams.flatMap((t) => t.players.map((p) => [p.id, t.number])));
  const violations = constraints.filter((c) => {
    if (!teamOf.has(c.a) || !teamOf.has(c.b)) return false;
    return (teamOf.get(c.a) === teamOf.get(c.b)) !== (c.type === 'TOGETHER');
  });
  return { teams, balancePct: balanceOf(teams.filter((t) => !t.standby).map((t) => t.totalStrength)), violations };
}
