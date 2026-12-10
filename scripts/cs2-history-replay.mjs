import {mkdir, readFile, readdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {mergeArchive} from '../src/archive.mjs';
import {normalizeBo3} from '../src/providers.mjs';
import {replayResearch, featureNames, modelNames} from '../src/research.mjs';
import {researchArchive} from './research-archive.mjs';

const args = process.argv.slice(2);
const [historyDir, outputDir, lineupFile, matchArchive = 'data/private/matches.json'] = args.filter(value => value !== '--18-month');
if (!historyDir || !outputDir) {
  throw Error('Usage: node scripts/cs2-history-replay.mjs <raw daily results directory> <output directory> [verified lineup JSON] [base match archive JSON] [--18-month]');
}

const json = async file => JSON.parse(await readFile(file, 'utf8'));
const base = await researchArchive(await json(matchArchive));
const {matches: maps} = await json('data/private/maps.json');
const files = (await readdir(historyDir)).filter(file => /^\d{4}-\d{2}-\d{2}\.json$/.test(file)).sort();
const oneYear = '2025-11-30';
const twoYears = '2024-11-30';
const through = '2026-12-01';
const historical = [];
const shared = [];
let technical = 0;
const conflicts = new Map();
for (const file of files) {
  for (const row of normalizeBo3(await json(join(historyDir, file)), {onConflict: row => conflicts.set(row.id, row)})) {
    if (row.resultKind === 'technical') {
      technical++;
      continue;
    }
    (row.date >= oneYear ? shared : historical).push(row);
  }
}
const baseline = mergeArchive(base, shared).archive;
const extended = mergeArchive(baseline, historical);
const reviewed = await json('data/research/cs2-history-disputes.json');
const excluded = new Set([...reviewed.matches.map(item => item.id), ...conflicts.keys()]);
const stats = {
  fetchedDays: files.length,
  firstFetchedDay: files.at(0) ?? null,
  lastFetchedDay: files.at(-1) ?? null,
  normalizedResults: historical.length,
  normalizedSharedResults: shared.length,
  technicalExcluded: technical,
  winnerScoreConflicts: [...conflicts.values()],
  disputedExcluded: extended.archive.matches.filter(row => excluded.has(row.id)).length,
  merge: extended.report
};

await mkdir(outputDir, {recursive: true});
const researchMaps = new Map(maps.map(row => [row.id, row]));
if (lineupFile) {
  const data = await json(lineupFile);
  const series = new Map(extended.archive.matches.map(row => [row.id, row]));
  let accepted = 0;
  for (const item of data.matches ?? data) {
    const parent = series.get(item.seriesId);
    const original = researchMaps.get(item.id);
    const expected = parent?.providerTeamIds?.map(id => 'bo3:' + id);
    const start = Date.parse(parent?.date);
    const date = Date.parse(item.date);
    if (parent?.discipline !== 'cs2' || parent.resultKind === 'technical' ||
      !expected?.includes(item.a) || !expected.includes(item.b) || item.a === item.b ||
      ![item.a, item.b].includes(item.winner) || !Number.isFinite(date) ||
      date < start - 3_600_000 || date > (Date.parse(parent.finishedAt) || start + 86_400_000) + 3_600_000 ||
      !item.map || !Array.isArray(item.lineups) || item.lineups.length !== 2 ||
      item.lineups.some(players => !Array.isArray(players) || players.length !== 5 ||
        new Set(players).size !== 5 || players.some(id => !/^[1-9]\d{0,19}$/.test(String(id)))) ||
      new Set(item.lineups.flat().map(String)).size !== 10) continue;
    if (original && (original.seriesId !== item.seriesId || original.map !== item.map ||
      original.winner !== item.winner || ![original.a, original.b].includes(item.a) ||
      ![original.a, original.b].includes(item.b))) continue;
    researchMaps.set(item.id, original
      ? {...original, lineups: original.a === item.a ? item.lineups : [...item.lineups].reverse()}
      : item);
    accepted++;
  }
  stats.rosterMapsAccepted = accepted;
}

function replay(label, archive, mapRows, since) {
  const matches = archive.matches.filter(row => row.date >= since && row.date < through && !excluded.has(row.id));
  const selectedMaps = mapRows.filter(row => row.date >= since && row.date < through && !excluded.has(row.seriesId));
  const identities = new Map(matches.map(row => [row.id, {teams: [row.a, row.b], teamIds: row.providerTeamIds}]));
  const rows = replayResearch(matches, selectedMaps, 'cs2').map(row => ({...row, ...identities.get(row.id)}));
  return writeFile(join(outputDir, label + '.json'), JSON.stringify({featureNames, modelNames, rows}) + '\n');
}

await replay('12-month', baseline, maps, oneYear);
await replay('24-month', extended.archive, maps, twoYears);
if (args.includes('--18-month')) await replay('18-month', extended.archive, maps, '2025-05-30');
if (lineupFile) await replay('24-month-lineups', extended.archive, [...researchMaps.values()], twoYears);
await writeFile(join(outputDir, 'coverage.json'), JSON.stringify(stats, null, 2) + '\n');
console.log(JSON.stringify(stats));
