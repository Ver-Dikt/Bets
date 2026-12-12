// Run after npm run build:pages so the data matches the public client.
import {readFileSync} from 'node:fs';
import {dailyRows,verifiedForecastRows,compareCs2Market,compareCs2Blend,reviewPeriod,moscowDay,totalTally,hasPublishedTotalPick} from '../src/daily.mjs';
const read=name=>JSON.parse(readFileSync('dist/'+name+'.json'));
const {fixtures,completed=[],generatedAt}=read('fixtures');
const journal=read('journal').events;
const research=read('research');
const model=research.games.cs2.winner.selected+'@'+research.version;
const matches=[...new Map([...read('snapshot').matches,...completed].map(m=>[m.id,m])).values()];
const day=process.argv[2]??moscowDay(generatedAt);
const days=Number(process.argv[3]??14);
if(!Number.isInteger(days)||days<1||days>365||moscowDay(day)!==day)throw Error('Use YYYY-MM-DD and 1–365 days');
const from=reviewPeriod(day,days);
const recorded=dailyRows({fixtures,journal,matches,now:Date.parse(generatedAt),day,from})
 .filter(row=>row.forecast?.game==='cs2');
const verified=verifiedForecastRows(recorded,'cs2');
const rows=verified.filter(row=>row.forecast.model===model);
const paired=compareCs2Blend(rows);
const market=compareCs2Market(rows,journal);
console.log(JSON.stringify({generatedAt,from,day,model,recorded:recorded.length,verified:verified.length,
 current:rows.length,paired:paired.matches,primary:paired.totals.primary,control:paired.totals.control,
 savedTotals:totalTally(rows),totals:totalTally(rows.filter(({total})=>hasPublishedTotalPick(total))),market},null,2));
