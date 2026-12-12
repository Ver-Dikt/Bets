import {readFileSync} from 'node:fs';
import {execFileSync} from 'node:child_process';
import {settledSamples,learnFromJournal} from '../src/cs2-learning.mjs';

const events=JSON.parse(readFileSync('data/public/journal.json')).events;
const version='research-v1-46aa17d8f34f',at=Date.parse('2026-12-11T21:00:00Z');
const rows=settledSamples(events,version,at).filter(r=>r.at<at&&!r.f.adjustment&&!r.f.regime);
console.log(learnFromJournal(events,version,at,'legacy'));
// Freeze the map archive at the start of each UTC day, before the first forecast.
const forecasts=rows.map(({f})=>({date:f.kickoff,day:f.createdAt.slice(0,10),format:f.format,providerIds:f.providerIds}));
const maps=JSON.parse(execFileSync('python3',['-c',`
import runpy,sys,json
m=runpy.run_path('scripts/map-insights.py')
data=m['load'](m['ARCHIVE'],{})['matches']
day=None
ps=[]
for f in json.load(sys.stdin):
    if day!=f['day']:
        day=f['day']
        at=m['safe_time'](day+'T00:00:00Z')
        state=m['map_state'](data,at)
    ps.append(m['build_insight'](f,data,state,at).get('seriesProbabilityA'))
print(json.dumps(ps))
`],{input:JSON.stringify(forecasts)}));
const scores=rows.map(({f,y,base},i)=>{
 const {map,roster}=f.evidence??{};
 const rosterPart=(roster?.weight??0)*(roster?.a??0),rest=1-(roster?.weight??0);
 const old=(base.control-rosterPart)/rest;
 const raw=map?(old-map.probabilityA*map.weight)/(1-map.weight):old;
 const updated=maps[i]==null?raw:.8*raw+.2*maps[i];
 return {y,original:base.control,updated:updated*rest+rosterPart,withoutMaps:raw*rest+rosterPart};
});
console.log('Available series',maps.filter(Number.isFinite).length);
for(const key of ['original','updated','withoutMaps']){
 let correct=0,brier=0,loss=0;
 for(const row of scores){
  const p=row[key],y=row.y;
  if(!(p>0&&p<1))throw Error('invalid reconstruction');
  correct+=Number(p!==.5&&Number(p>.5)===y);
  brier+=(p-y)**2;
  loss-=Math.log(y?p:1-p);
 }
 console.log(key,{correct,n:scores.length,brier:brier/scores.length,logLoss:loss/scores.length});
}
