const teamId = /^bo3:([1-9]\d*)$/;
const playerId = /^[1-9]\d{0,19}$/;

export function summarizeCs2Lineups(rows) {
  const teams = new Map();
  const maps = new Map();
  for (const row of rows) {
    if (typeof row?.id !== 'string' || row.lineupSource !== 'Cito CS2 30-day sample' ||
        !Number.isFinite(Date.parse(row.date)) || ![row.a, row.b].includes(row.winner) ||
        typeof row.map !== 'string' || !row.map || !row.seriesId ||
        row.a === row.b || !teamId.test(row.a) || !teamId.test(row.b) ||
        !Array.isArray(row.lineups) || row.lineups.length !== 2 ||
        !row.lineups.every(ids => Array.isArray(ids) && ids.length === 5 && ids.every(id => playerId.test(id))) ||
        new Set(row.lineups.flat().map(String)).size !== 10) continue;
    if (maps.has(row.id)) throw Error('Duplicate verified CS2 map: ' + row.id);
    maps.set(row.id, row);
  }

  for (const row of [...maps.values()].sort((a, b) => Date.parse(a.date) - Date.parse(b.date) || a.id.localeCompare(b.id))) {
    for (const [index, rawTeam] of [row.a, row.b].entries()) {
      const id = rawTeam.match(teamId)[1];
      if (!teams.has(id)) teams.set(id, {series: new Set(), lineups: [], maps: new Map(), players: new Map()});
      const team = teams.get(id);
      const players = row.lineups[index].map(String).sort();
      const won = Number(row.winner === rawTeam);
      team.series.add(row.seriesId);
      for (const [stats, key] of [[team.maps, row.map], ...players.map(id => [team.players, id])]) {
        const sample = stats.get(key) ?? {played: 0, wins: 0};
        sample.played++;
        sample.wins += won;
        stats.set(key, sample);
      }
      const previous = team.lineups.at(-1);
      if (previous?.players.join() === players.join()) {
        previous.last = row.date;
        previous.played++;
      } else {
        team.lineups.push({first: row.date, last: row.date, played: 1, players,
          joined: previous ? players.filter(id => !previous.players.includes(id)) : [],
          left: previous ? previous.players.filter(id => !players.includes(id)) : []});
      }
    }
  }

  return {
    source: 'Cito CS2 30-day sample',
    url: 'https://cs2-api.org/cs2-dataset/',
    maps: maps.size,
    teams: Object.fromEntries([...teams].map(([id, team]) => [id, {
      series: team.series.size,
      lineups: team.lineups,
      maps: Object.fromEntries(team.maps),
      players: Object.fromEntries(team.players)
    }]))
  };
}
