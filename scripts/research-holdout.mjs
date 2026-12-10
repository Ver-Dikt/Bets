import {createHash} from 'node:crypto';
import {readFile, writeFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {score} from '../src/engine.mjs';
import {featureNames} from '../src/research.mjs';
import {inferResearch} from '../src/research-inference.mjs';

export function evaluateFrozenWinners(data, bundle, onForecast) {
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
      onForecast?.(game, row.id, direct);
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

export function evaluateCitoHoldout(data, bundle, cito) {
  const cutoff = bundle.games.cs2?.availableAfter;
  const rows = [];
  let conflicting = 0;
  let unmatchedTeams = 0;
  for (const row of data.games.cs2 ?? []) {
    if (!(Date.parse(row.date) > cutoff)) continue;
    const external = cito.series[row.id];
    if (!external?.winnerTeamId) continue;
    const ids = row.teams?.map(id => /^bo3:([1-9]\d*)$/.exec(id)?.[1]);
    if (ids?.length !== 2 || !ids.every(id => external.teamIds.includes(id)) || ids[0] === ids[1]) {
      unmatchedTeams++;
      continue;
    }
    const actual = Number(ids[0] === external.winnerTeamId);
    if (actual !== row.actual) {
      conflicting++;
      continue;
    }
    rows.push({...row, actual});
  }
  return {
    resultSource: cito.source, conflicting, unmatchedTeams,
    ...evaluateFrozenWinners({...data, games: {cs2: rows}}, bundle).cs2
  };
}

export function evaluateBlastHoldout(data, bundle, blast) {
  const cutoff=bundle.games.dota?.availableAfter;
  const rows=[];
  let conflicting=0;
  let unmatched=0;
  for (const row of data.games.dota ?? []) {
    if (!(Date.parse(row.date)>cutoff) || !row.eligible) continue;
    const final=blast.series[row.id];
    if (!final || row.tournament!==blast.tournament || row.date.slice(0,10)!==final.day ||
        !row.names?.every((name,index)=>name===final.names[index]) || row.names.length!==2) {
      unmatched++;
      continue;
    }
    const [a,b]=final.wins;
    const target=(Number(row.format.slice(2))+1)/2;
    if (![a,b].every(Number.isSafeInteger) || a<0 || b<0 || Math.max(a,b)!==target ||
        a===b || row.maps!==a+b || row.actual!==Number(a>b)) {
      conflicting++;
      continue;
    }
    rows.push({...row,actual:Number(a>b)});
  }
  return {
    resultSource:blast.source, conflicting, unmatched,
    ...evaluateFrozenWinners({...data,games:{dota:rows}},bundle).dota
  };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args = process.argv.slice(2);
  const flag = args.indexOf('--cs2-predictions');
  const predictionsPath = flag < 0 ? null : args.splice(flag, 2)[1];
  if (flag >= 0 && !predictionsPath) throw Error('Missing output path for --cs2-predictions');
  const [dataPath, bundlePath, citoPath, blastPath] = args;
  if (!dataPath || !bundlePath) {
    throw Error('Usage: node scripts/research-holdout.mjs <research-data.json> <frozen-bundle.json> [cito-vetoes.json] [blast-verification.json] [--cs2-predictions FILE]');
  }
  const [input, frozen] = await Promise.all([dataPath, bundlePath].map(path => readFile(path)));
  const data = JSON.parse(input);
  const bundle = JSON.parse(frozen);
  const sha256 = value => createHash('sha256').update(value).digest('hex');
  const cito = citoPath ? await readFile(citoPath) : null;
  const blast = blastPath ? await readFile(blastPath) : null;
  const predictions = [];
  const capture = predictionsPath ? (game, id, probability) => {
    if (game === 'cs2' && Number.isFinite(probability.lightGBM)) predictions.push([id, probability.lightGBM]);
  } : undefined;
  const games = evaluateFrozenWinners(data, bundle, capture);
  if (predictionsPath) {
    await writeFile(predictionsPath, JSON.stringify({cutoff: bundle.games.cs2?.availableAfter ?? null, rows: predictions}) + '\n');
  }
  console.log(JSON.stringify({
    method: 'Frozen bundle, strictly later chronologically replayed series, common sample, no refitting',
    version: bundle.version, dataSha256: sha256(input), bundleSha256: sha256(frozen),
    games,
    ...(cito && {citoSha256: sha256(cito), citoCs2: evaluateCitoHoldout(data, bundle, JSON.parse(cito))}),
    ...(blast && {blastSha256: sha256(blast), blastDota: evaluateBlastHoldout(data,bundle,JSON.parse(blast))})
  }, null, 2));
}
