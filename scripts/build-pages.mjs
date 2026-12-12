// Static GitHub Pages package: only selected public fields are shipped to the website.
// Note: making the whole source repository Public also exposes its tracked Git files.
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {readFile,writeFile,mkdir,rm} from 'node:fs/promises';
import {resolve} from 'node:path';
import {verifiedMapCount} from '../src/settlement.mjs';
import {readJournal} from './journal.mjs';
import {summarizeCs2Lineups} from './cs2-lineup-summary.mjs';
import {dailySnapshot} from './daily-snapshot.mjs';
import {researchArchive} from './research-archive.mjs';
const root=resolve(process.cwd()),dist=resolve(root,'dist');
const read=async p=>JSON.parse(await readFile(resolve(root,p),'utf8'));
const archive=await researchArchive(await read('data/private/matches.json'));
if(archive.schemaVersion!==1||!Array.isArray(archive.matches))throw Error('Cannot publish without verified match archive');
const safe=archive.matches.filter(m=>m&&typeof m.id==='string'&&m.discipline==='cs2'&&typeof m.a==='string'&&typeof m.b==='string'&&(m.winner===m.a||m.winner===m.b)&&Number.isFinite(Date.parse(m.date))).map(m=>({
  id:m.id,discipline:m.discipline,date:m.date,a:m.a,b:m.b,winner:m.winner,
  finishedAt:m.finishedAt??null,resultObservedAt:m.resultObservedAt??null,source:m.source,kind:m.kind,format:m.format||null,tournament:m.tournament||null,
  resultKind:m.resultKind??null,mapCount:verifiedMapCount(m),wins:verifiedMapCount(m)===null?null:m.wins,
  providerTeamIds:Array.isArray(m.providerTeamIds)?m.providerTeamIds:null
})).sort((a,b)=>Date.parse(a.date)-Date.parse(b.date));
if(safe.length<1)throw Error('No finished games; refusing empty site publication');
await mkdir(dist,{recursive:true});
await rm(resolve(dist,'opendota-live.mjs'),{force:true});
const shellHash=createHash('sha256');
for(const [folder,files] of [
 ['site',['index.html','main.js','brief.mjs','manifest.webmanifest']],
 ['src',['analysis.mjs','daily.mjs','team-names.mjs','settlement.mjs','live.mjs','calibration.mjs','evidence-time.mjs','roster-factor.mjs','polymarket-live.mjs']],
 ['public',['engine.mjs','identity.mjs','icon.svg']]
]){
 for(const file of files){
  const asset=await readFile(resolve(root,folder,file));
  shellHash.update(file+'\0').update(asset);
  await writeFile(resolve(dist,file),asset);
 }
}
const worker=await readFile(resolve(root,'site/sw.js'),'utf8');
const version=shellHash.update(worker).digest('hex').slice(0,16);
await writeFile(resolve(dist,'sw.js'),worker.replace('__SHELL_VERSION__',version));
const brief=await read('site/brief.json');
await writeFile(resolve(dist,'brief.json'),JSON.stringify({...brief,fixtures:brief.fixtures.filter(row=>row.game==='cs2')})+'\n');
const screenshots=await read('site/pari-screenshots.json');
const cs2Id=id=>typeof id==='string'&&/^(bo3-|agenda-cs2-|panda-cs2-)/.test(id);
await writeFile(resolve(dist,'pari-screenshots.json'),JSON.stringify({
  ...screenshots,quotes:screenshots.quotes.filter(row=>cs2Id(row.fixtureId))
})+'\n');
const report=await read('data/private/report.json').catch(()=>null);
const publishedReport={schemaVersion:1,games:{}};
for(const game of ['cs2']){
 const x=report?.games?.[game];if(!x)continue;
 publishedReport.games[game]={rows:x.rows,tested:x.tested,coverage:x.coverage,earliest:x.earliest,latest:x.latest,calibration:x.calibration,quality:{}};
 for(const type of ['ensemble','elo','form','h2h']){
  const q=x.quality?.[type];
  if(q)publishedReport.games[game].quality[type]={brier:q.brier,logloss:q.logloss,resolved:q.resolved};
 }
}
await writeFile(resolve(dist,'snapshot.json'),JSON.stringify({schemaVersion:1,updatedAt:archive.updatedAt,matches:safe})+'\n');
await writeFile(resolve(dist,'report.json'),JSON.stringify(publishedReport)+'\n');
const schedule=await read('data/public/fixtures.json').catch(()=>null);
const publicSchedule=schedule?.schemaVersion===1&&Array.isArray(schedule.fixtures)?schedule:{schemaVersion:1,generatedAt:null,fixtures:[],sources:{cs2:{ok:false,error:'Not collected'}}};
const cs2Fixtures=publicSchedule.fixtures.filter(row=>row.game==='cs2');
const sources=Object.fromEntries(Object.entries(publicSchedule.sources??{}).filter(([id])=>!/dota/i.test(id))
 .map(([id,status])=>[id,status?.matched?{...status,matched:{cs2:status.matched.cs2??0}}:status]));
await writeFile(resolve(dist,'fixtures.json'),JSON.stringify({...publicSchedule,dustHistory:undefined,sources,
 fixtures:cs2Fixtures.map(({score,...row})=>row),
 completed:(publicSchedule.completed??[]).filter(row=>row.discipline==='cs2')
})+'\n');
const journal=await readJournal(resolve(root,'data/public/journal.json'));
await writeFile(resolve(dist,'daily-snapshot.json'),JSON.stringify(dailySnapshot(cs2Fixtures,journal.events,undefined,publicSchedule.completed??[]))+'\n');
const forecasts=new Set(journal.events.filter(event=>event.record?.game==='cs2').map(event=>event.record.id));
const fixtureIds=new Set([...cs2Fixtures.map(row=>row.id),...journal.events.flatMap(event=>{
 if(event.record?.game==='cs2')return [event.record.fixtureId];
 if(event.game==='cs2')return [event.fixtureId];
 return [];
})]);
const publicJournal=journal.events.filter(event=>{
 const game=event.record?.game??event.game;
 if(game)return game==='cs2';
 if(event.forecastId)return forecasts.has(event.forecastId);
 return fixtureIds.has(event.fixtureId)||cs2Id(event.fixtureId);
}).map(({score,prevHash,hash,...event})=>event);
await writeFile(resolve(dist,'journal.json'),JSON.stringify({schemaVersion:1,events:publicJournal})+'\n');
const models=await read('data/private/research-models.json').catch(error=>{if(error.code==='ENOENT')return null;throw error});
const research={version:models?.version??null,games:Object.fromEntries(Object.entries(models?.games??{}).filter(([game])=>game==='cs2').map(([game,content])=>[game,content.report]))};
const readCito=path=>read('data/research/'+path+'.json').catch(error=>{
  if(error.code==='ENOENT')return null;
  throw error;
});
const [lineupSample,vetoSample,playerSample]=await Promise.all(
  ['cs2-cito-lineups','cs2-cito-vetoes','cs2-cito-player-summary'].map(readCito));
if(lineupSample)research.cs2Lineups=summarizeCs2Lineups(lineupSample.matches);
if(vetoSample?.schemaVersion===1)research.cs2Veto={series:vetoSample.seriesCount,teams:vetoSample.teams,byMatch:vetoSample.series,source:vetoSample.source};
if(playerSample?.schemaVersion===1)research.cs2Players={maps:playerSample.maps,teams:playerSample.teams};
await writeFile(resolve(dist,'research.json'),JSON.stringify(research)+'\n');
const mapData=await read('data/public/map-insights.json').catch(()=>null);
const pubMap=mapData?.schemaVersion===1&&mapData.insights?mapData:{schemaVersion:1,generatedAt:null,historicalMaps:0,insights:{}};
await writeFile(resolve(dist,'map-insights.json'),JSON.stringify(pubMap)+'\n');
await writeFile(resolve(dist,'.nojekyll'),'');
let revision=process.env.GITHUB_SHA??null;
try{revision=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim()}catch{}
await writeFile(resolve(dist,'release.json'),JSON.stringify({revision,builtAt:new Date().toISOString()})+'\n');
console.log('Bets Pages artifact built:',safe.length,'finished games. Full private archive is not copied to site.');
