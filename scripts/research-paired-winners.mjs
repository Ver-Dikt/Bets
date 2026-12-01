import {readFile} from 'node:fs/promises';
import {pathToFileURL} from 'node:url';
import {score} from '../src/engine.mjs';
import {inferResearch} from '../src/research-inference.mjs';

const keys = ['lightGBM','legacy','lightGBM75Control25','lightGBM50Control50','lightGBMShrunk','controlGlicko'];
const ranges = [[.5,.55],[.55,.6],[.6,.7],[.7,1]];
const blend = (a,b,weight) => weight*a+(1-weight)*b;

export function confidenceBands(rows) {
  return ranges.map(([from,to]) => {
    const sample = rows.filter(({p}) => Math.max(p,1-p) >= from && Math.max(p,1-p) < to);
    const n = sample.length;
    return {
      from,to,n,
      decided:sample.filter(({p}) => p !== .5).length,
      hits:sample.filter(({p,actual}) => p !== .5 && Number(p>.5) === actual).length,
      expected:n ? sample.reduce((sum,{p}) => sum+Math.max(p,1-p),0)/n : null
    };
  });
}

function pairedBrier(rows, name, reference) {
  const days = new Map();
  for (const {date, actual, probabilities} of rows) {
    const day = date.slice(0,10);
    const group = days.get(day) ?? {sum:0,n:0};
    group.sum += (probabilities[name]-actual)**2-(probabilities[reference]-actual)**2;
    group.n++;
    days.set(day, group);
  }
  const groups = [...days.values()];
  if (!rows.length) return {delta:null,days:0,ci95:null};
  const delta = groups.reduce((sum,group) => sum+group.sum,0)/rows.length;
  if (groups.length < 5) return {delta,days:groups.length,ci95:null};
  let seed = 924185;
  const draw = () => {
    seed = (Math.imul(seed,1664525)+1013904223) >>> 0;
    return groups[Math.floor(seed/2**32*groups.length)];
  };
  const draws = Array.from({length:2000}, () => {
    let n=0,sum=0;
    for (let i=0;i<groups.length;i++) {
      const group=draw();
      n+=group.n;
      sum+=group.sum;
    }
    return sum/n;
  }).sort((a,b)=>a-b);
  return {delta,days:groups.length,ci95:[draws[49],draws[1949]]};
}

export function pairedStudy(data, bundle) {
  return Object.fromEntries(Object.entries(data.games).map(([game, base]) => {
    const artifact = bundle.games[game];
    if (!artifact?.models.winner?.models.lightGBM) return [game,{status:'missing-model'}];
    const rows = base.filter(row=>row.eligible && Date.parse(row.date)>artifact.availableAfter &&
      row.available>Date.parse(row.date) && [0,1].includes(row.actual)).map(row => {
      const {lightGBM,legacy,glicko2} = inferResearch(row,artifact.models.winner,'winner');
      if (![lightGBM,legacy,glicko2].every(p=>Number.isFinite(p)&&p>0&&p<1)) {
        throw Error('Invalid matched probability: '+row.id);
      }
      return {...row, probabilities:{
        lightGBM,legacy,
        lightGBM75Control25:blend(lightGBM,legacy,.75),
        lightGBM50Control50:blend(lightGBM,legacy,.5),
        lightGBMShrunk:blend(lightGBM,.5,.75),
        controlGlicko:blend(legacy,glicko2,.75)
      }};
    });
    if (new Set(rows.map(row=>row.id)).size!==rows.length) throw Error('Duplicate series in '+game);
    const results = Object.fromEntries(keys.map(name => {
      const sample=rows.map(({actual,probabilities})=>({actual,p:probabilities[name]}));
      const bands=confidenceBands(sample);
      const {brier,logloss}=score(sample.map(({actual,p})=>({actual,probability:p})));
      return [name,{
        brier,logloss,hits:bands.reduce((sum,band)=>sum+band.hits,0),bands,
        versusLightGBM:pairedBrier(rows,name,'lightGBM'),
        versusControl:pairedBrier(rows,name,'legacy')
      }];
    }));
    return [game,{
      n:rows.length, results,
      ...(game==='dota' && {series:rows.map(({id,date,teams,names,format,actual,maps,tournament})=>({id,date,teams,names,format,actual,maps,tournament}))})
    }];
  }));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const args=process.argv.slice(2);
  if(args.length!==2)throw Error('Usage: node scripts/research-paired-winners.mjs <research-data.json> <frozen-bundle.json>');
  const [data,bundle]=await Promise.all(args.map(async path=>JSON.parse(await readFile(path,'utf8'))));
  console.log(JSON.stringify({version:bundle.version,method:'Exploratory paired replay of fixed formulas without fitting on the scored sample',games:pairedStudy(data,bundle)}));
}
