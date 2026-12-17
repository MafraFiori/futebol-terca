// Força de cada participante no sorteio (issue #30; seção 7.0.2):
//   nota média dos últimos N jogos avaliados (strengthLastNGames)
//   + statsWeight × (gols + assistências por jogo, de 0 a 1 entre os presentes)
// Sem jogo avaliado: o rating, a nota inicial dada pelo admin ou a nota padrão do
// novato. Convidado usa sempre a nota padrão.
import cds from '@sap/cds';

const { SELECT, UPDATE } = cds.ql;
const ATTENDANCES = 'futebol.Attendances';
const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * @param attendances [{ ID, player_ID }] (player_ID vazio = convidado)
 * @returns {Promise<Map<string, number>>} força por ID da presença
 */
export async function strengthsOf(attendances, s) {
  const ids = [...new Set(attendances.map((a) => a.player_ID).filter(Boolean))];
  const newcomer = Number(s.defaultNewcomerRating) || 0;
  const base = new Map();
  if (ids.length) {
    const players = await SELECT.from('futebol.Players').columns('ID', 'rating', 'initialRating').where({ ID: { in: ids } });
    const games = await SELECT.from('futebol.GameRatings')
      .columns('player_ID', 'event_ID', 'average', 'event.eventDate as eventDate')
      .where({ player_ID: { in: ids } });
    games.sort((a, b) => (a.eventDate === b.eventDate ? (a.event_ID < b.event_ID ? -1 : 1) : a.eventDate < b.eventDate ? 1 : -1));
    const bonus = Number(s.statsWeight) > 0 ? await statsBonus(ids, Number(s.statsWeight)) : new Map();
    for (const p of players) {
      const recent = games.filter((g) => g.player_ID === p.ID).slice(0, s.strengthLastNGames ?? 10);
      const average = recent.length ? recent.reduce((sum, g) => sum + Number(g.average), 0) / recent.length : 0;
      const strength = average || Number(p.rating) || Number(p.initialRating) || newcomer;
      base.set(p.ID, round2(strength + (bonus.get(p.ID) ?? 0)));
    }
  }
  return new Map(attendances.map((a) => [a.ID, base.get(a.player_ID) ?? newcomer]));
}

/** Peso × participações em gol por jogo, em relação ao melhor entre os presentes. */
async function statsBonus(playerIds, weight) {
  const count = new Map(playerIds.map((id) => [id, 0]));
  for (const who of ['scorer', 'assistant']) {
    const rows = await SELECT.from('futebol.Goals')
      .columns(`${who}.player_ID as player_ID`)
      .where({ status: 'VALID', ownGoal: false, [`${who}.player_ID`]: { in: playerIds } });
    for (const r of rows) count.set(r.player_ID, count.get(r.player_ID) + 1);
  }
  const played = await SELECT.from(ATTENDANCES)
    .columns('player_ID', 'present')
    .where({ player_ID: { in: playerIds }, status: 'CONFIRMED', 'event.status': 'COMPLETED', 'event.eventType.category': 'MATCH' });
  const perGame = new Map(
    playerIds.map((id) => {
      const games = played.filter((a) => a.player_ID === id && a.present !== false && a.present !== 0).length;
      return [id, games ? count.get(id) / games : 0];
    }),
  );
  const top = Math.max(...perGame.values());
  return top ? new Map([...perGame].map(([id, n]) => [id, (weight * n) / top])) : new Map();
}

/** Recalcula a força total e a média do time a partir de quem está nele agora. */
export async function refreshTeam(teamId, s) {
  const members = await SELECT.from(ATTENDANCES).columns('ID', 'player_ID').where({ team_ID: teamId });
  const total = [...(await strengthsOf(members, s)).values()].reduce((a, b) => a + b, 0);
  await UPDATE('futebol.Teams', teamId).set({
    totalStrength: total.toFixed(2),
    avgStrength: (members.length ? total / members.length : 0).toFixed(2),
  });
}
