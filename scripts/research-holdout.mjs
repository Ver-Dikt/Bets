import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {score} from '../src/engine.mjs';
import {featureNames} from '../src/research.mjs';
import {inferResearch} from '../src/research-inference.mjs';

export function evaluateFrozenWinners(data, bundle) {
  if (data.schemaVersion !== 1 || bundle.schemaVersion !== 1 ||
      ![data.featureNames, bundle.featureNames].every(names =>
        Array.isArray(names) && names.length === featureNames.length &&
        names.every((name, index) => name === featureNames[index]))) {
    throw Error('Research data and frozen bundle must match the current feature schema');
  }

  return Object.fromEntries(Object.entries(data.games).map(([game, rows]) => {
    const artifact = bundle.games[game];
    const model = artifact?.models.winner;
    if (!model || !Number.isFinite(artifact.availableAfter)) {
      return [game, {status: 'missing-frozen-model'}];
    }

    const after = artifact.availableAfter;
    const seen = new Set();
    const records = new Map(Object.keys(model.calibration).map(name => [name, []]));
    let later = 0;
    let first = null;
    let last = null;
    for (const row of rows) {
      const start = Date.parse(row.date);
      if (!(start > after)) continue;
      if (seen.has(row.id)) throw Error('Duplicate holdout series: ' + row.id);
      seen.add(row.id);
      later++;
      if (!row.eligible || !Number.isFinite(row.available) || row.available <= start ||
          ![0, 1].includes(row.actual)) continue;

      const direct = inferResearch(row, model, 'winner');
      const reverse = inferResearch({...row, vector: row.mirrored, mirrored: row.vector}, model, 'winner');
      for (const [name, rowsForModel] of records) {
        const probability = direct[name];
        if (!Number.isFinite(probability) || probability <= 0 || probability >= 1 ||
            !(Math.abs(probability + reverse[name] - 1) < 2e-7)) {
          throw Error(game + ' ' + row.id + ': invalid or asymmetric probability for ' + name);
        }
        rowsForModel.push({probability, actual: row.actual});
      }
      first = first === null ? start : Math.min(first, start);
      last = last === null ? start : Math.max(last, start);
    }

    const evaluated = records.values().next().value?.length ?? 0;
    return [game, {
      status: evaluated ? 'evaluated' : 'no-eligible-series',
      frozenAfter: new Date(after).toISOString(),
      first: first === null ? null : new Date(first).toISOString(),
      last: last === null ? null : new Date(last).toISOString(),
      later, evaluated,
      metrics: Object.fromEntries([...records].map(([name, sample]) => {
        const {brier, logloss} = score(sample);
        const decided = sample.filter(row => row.probability !== .5).length;
        const correct = sample.filter(row => row.probability !== .5 &&
          Number(row.probability > .5) === row.actual).length;
        return [name, {brier, logloss, decided, correct}];
      }))
    }];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [dataPath, bundlePath] = process.argv.slice(2);
  if (!dataPath || !bundlePath) {
    throw Error('Usage: node scripts/research-holdout.mjs <research-data.json> <frozen-bundle.json>');
  }
  const [input, frozen] = await Promise.all([dataPath, bundlePath].map(path => readFile(path)));
  const data = JSON.parse(input);
  const bundle = JSON.parse(frozen);
  const sha256 = value => createHash('sha256').update(value).digest('hex');
  console.log(JSON.stringify({
    method: 'Frozen bundle, strictly later chronologically replayed series, common sample, no refitting',
    version: bundle.version, dataSha256: sha256(input), bundleSha256: sha256(frozen),
    games: evaluateFrozenWinners(data, bundle)
  }, null, 2));
}
