import {readFile, writeFile} from 'node:fs/promises';
import {canonicalizeMatches} from '../src/identity.mjs';
import {cs2RoundForm} from '../src/cs2-round-form.mjs';
import {researchArchive} from './research-archive.mjs';

const [featureFile, output] = process.argv.slice(2);
if (!featureFile || !output) throw Error('Usage: node scripts/cs2-round-study.mjs <research-data.json> <output.json>');
const read = async path => JSON.parse(await readFile(path, 'utf8'));
const [data, archive, maps] = await Promise.all([
  read(featureFile), read('data/private/matches.json').then(researchArchive), read('data/private/maps.json')
]);
const names = data.featureNames;
const rating = names.indexOf('dynamicElo');
if (rating === -1) throw Error('Missing dynamic Elo feature');
const rows = data.games.cs2;
const series = canonicalizeMatches(archive.matches.filter(row =>
  row.discipline === 'cs2' && row.kind === 'series' && row.resultKind !== 'technical'));
const estimates = new Map(rows.map(row => [row.id, row.vector[rating]]));
const form = cs2RoundForm(series, maps.matches, estimates);
const result = rows.map(row => {
  const margin = form.get(row.id);
  if (!margin) throw Error('No round form record for ' + row.id);
  return {...row, margin};
});
await writeFile(output, JSON.stringify({...data, games:{cs2:result}}) + '\n');
