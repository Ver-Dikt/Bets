#!/usr/bin/env node
// Public GitHub Pages data collector. This is a periodically refreshed snapshot,
// NOT a streaming live API. Sources are unofficial and may fail/rate-limit.
import {execFileSync} from 'node:child_process';
import {learnFromJournal} from '../src/cs2-learning.mjs';
import {dustFeed,dustEvidence,exchangeFeed,attachExchange} from '../src/cs2-feeds.mjs';
import {collectRecentCsDays,fetchJson,sleep} from '../src/collect.mjs';
import {identifyScheduledCs2Teams} from '../src/schedule-identities.mjs';
import {enrichRosters} from '../src/rosters.mjs';
import {agendaFixtures,agendaResultCandidates,collectAgendaResults,collectAgendaRecent,linkAgendaResult} from '../src/esportagenda.mjs';
import {linkSupplementalSchedule,oddsLinkSchedule} from '../src/oddslink-schedule.mjs';
import {reviewedSchedule,reviewedScheduleSource} from '../src/reviewed-schedule.mjs';
import {pandaFixtures} from '../src/pandascore.mjs';
import {collectPolymarket,polymarketFixtures,polymarketResults,restoreLiveForecastFixtures} from '../src/polymarket-cs2.mjs';
import {polymarketSource} from '../src/polymarket-live.mjs';
import {auditResult,csResultsById,faceitResults,latestUnresolved} from '../src/result-sources.mjs';
import {readJournal, updateJournal} from './journal.mjs';
import {projectResearch} from '../src/research-inference.mjs';
import {researchArchive} from './research-archive.mjs';
import {randomUUID} from 'node:crypto';
import {readArchive,mergeArchive} from '../src/archive.mjs';
import {loadPari, joinPari, sameTeams} from '../src/pari.mjs';
import {attachExternalPrices,externalBoards} from '../src/bookmaker-feeds.mjs';
import {normalizeCSFixtures,mergeFixtures} from '../src/fixtures.mjs';
import {readFile,writeFile,mkdir,rename} from 'node:fs/promises';
import {resolve,dirname} from 'node:path';

const dest=resolve(process.env.BETS_FIXTURES_PATH??'data/public/fixtures.json');
const journalPath=resolve(process.env.BETS_JOURNAL_PATH??'data/public/journal.json');
let previous=null;
try{previous=JSON.parse(await readFile(dest,'utf8'))}catch{}
const fetchedAt=new Date().toISOString();
const before=await readJournal(journalPath);
const feeds=[],errors=[],status={};
const config=[
 {key:'cs2',source:'bo3.gg (unofficial)',url:'https://api.bo3.gg/api/v1/matches?scope=widget-matches&page%5Boffset%5D=0&page%5Blimit%5D=100&sort=start_date&filter%5Bmatches.status%5D%5Bin%5D=upcoming%2Ccurrent&filter%5Bmatches.discipline_id%5D%5Beq%5D=1&with=teams%2Ctournament%2Cgames%2Cstreams',parser:normalizeCSFixtures}
];
for(const src of config){
 try{
  let payload=null;
  if(src.key==='cs2'){
   try{payload=JSON.parse(await readFile(resolve('data/tmp/cs2_sdk_payload.json'),'utf8'));console.log('Using bundled MIT CS2API SDK for CS2 discovery')}catch{}
  }
  if(payload===null)payload=await fetchJson(src.url,{retries:1});
  let normalized=src.parser(payload,{fetchedAt});
  // Real upcoming data are future fixtures. Live states may already have begun,
  // but must expire in the client if this snapshot becomes stale.
  normalized=normalized.filter(x=>x.status==='live'?Date.now()-Date.parse(x.date)<8*3600000:Date.parse(x.date)>Date.now());
  feeds.push(normalized);
  status[src.key]={ok:true,source:src.source,checkedAt:fetchedAt,fixtures:normalized.length};
  console.log(src.key+': '+normalized.length+' validated records');
 }catch(e){
  const error=String(e?.message||e);
  errors.push(src.key+': '+error);
  status[src.key]={ok:false,source:src.source,checkedAt:fetchedAt,error};
  console.error('SOURCE ERROR: '+src.key+': '+error);

 }
}
const dustRequest=dustFeed(Date.now());
const exchangeRequest=exchangeFeed(Date.now()).catch(()=>null);
const marketFeed=collectPolymarket();
const [agenda,panda,schedule]=await Promise.allSettled([agendaFixtures('cs2',fetchedAt),pandaFixtures('cs2',fetchedAt),
 oddsLinkSchedule(fetchedAt,process.env.BETS_ODDSLINK_API_KEY)]);
if(schedule.status==='fulfilled')Object.assign(status,schedule.value.sources);
if(agenda.status==='fulfilled'){
 feeds.push(agenda.value);
 status['agenda-cs2']={ok:true,source:'Esport Agenda · cs2',checkedAt:fetchedAt,fixtures:agenda.value.length};
}else status['agenda-cs2']={ok:false,source:'Esport Agenda · cs2',checkedAt:fetchedAt,error:'Расписание недоступно'};
const results=[];
if(panda.status==='rejected'){
 status['panda-cs2']={ok:false,source:'PandaScore',checkedAt:fetchedAt,error:'Недоступен или не покрывает запрошенный матч'};
}else if(panda.value){
 const {active,finished}=panda.value;
 feeds.push(active);
 status['panda-cs2']={ok:true,source:'PandaScore',checkedAt:fetchedAt,fixtures:active.length};
 for(const row of finished){
  results.push({...row,discipline:row.game,kind:'series',wins:row.score,
   winner:row.winnerIndex===0?row.a:row.b});
 }
}else status['panda-cs2']={ok:false,source:'PandaScore',error:'Ключ не настроен'};
const pari=await loadPari({fetchedAt});
status.pari=pari.source;
const market=await marketFeed;
const marketChecked=Date.now();
const marketFixtures=polymarketFixtures(market.series.value??[],marketChecked);
status['polymarket-fixtures']=market.series.status==='fulfilled'
 ?{ok:true,source:polymarketSource,checkedAt:new Date(marketChecked).toISOString(),
   fixtures:marketFixtures.length,live:marketFixtures.filter(row=>row.status==='live').length}
 :{ok:false,source:polymarketSource,error:'Календарь недоступен'};
const merged=mergeFixtures(...feeds).filter(row=>row.game==='cs2');
const secondary=merged.filter(row=>row.source==='Esport Agenda'||row.source==='PandaScore');
const excluded=new Set();
for(const item of secondary){
 const same=merged.filter(row=>row.id!==item.id&&row.status===item.status&&
   row.source==='bo3.gg (unofficial)'&&
   (!row.format||!item.format||row.format===item.format)&&
   Math.abs(Date.parse(item.date)-Date.parse(row.date))<=30*60000&&sameTeams(row,item));
 if(same.length===1){
  const other=same[0];
  other.confirmation=[...new Set([...(other.confirmation??[]),item.source])];
  excluded.add(item.id);
 }
}
const previousRows=previous?.fixtures??[];
const retained=previousRows.filter(row=>{
 const at=Date.parse(fetchedAt),age=at-Date.parse(row.date),freshness=at-Date.parse(row.fetchedAt);
 const key={'Esport Agenda':'agenda-cs2','bo3.gg (unofficial)':'cs2','PandaScore':'panda-cs2','OddsLink':'oddslink-events',
  [polymarketSource]:'polymarket-fixtures'}[row.source];
 return row.game==='cs2'&&row.status==='upcoming'&&freshness>=0&&(
  age>=0&&age<8*3600000||age<0&&freshness<4*3600000&&status[key]?.ok===false);
});
const discovered=merged.filter(row=>!excluded.has(row.id));
const cached=retained.filter(row=>row.source!=='OddsLink'&&!discovered.some(current=>
 current.id!==row.id&&current.source!==row.source&&
 Math.abs(Date.parse(current.date)-Date.parse(row.date))<=30*60000&&
 (!current.format||!row.format||current.format===row.format)&&sameTeams(current,row)));
const canonical=mergeFixtures(cached,discovered);
const fallback=mergeFixtures(retained.filter(row=>row.source==='OddsLink'),schedule.value?.fixtures??[]);
const automatic=linkSupplementalSchedule(canonical,fallback);
const reviewedFixtures=reviewedSchedule(JSON.parse(await readFile(resolve('data/public/reviewed-schedule.json'),'utf8')),fetchedAt);
const linked=linkSupplementalSchedule(automatic,reviewedFixtures);
status['reviewed-schedule']={ok:true,source:reviewedScheduleSource,checkedAt:fetchedAt,fixtures:reviewedFixtures.length};
const tracked=latestUnresolved(before.events,Date.now()).filter(row=>row.game==='cs2');
const initial=linkSupplementalSchedule(restoreLiveForecastFixtures(linked,marketFixtures,tracked),marketFixtures);
const dust=await dustRequest;
const exchange=await exchangeRequest;
const expanded=linkSupplementalSchedule(initial,dust.schedule);
const selected=attachExchange(expanded,exchange??[]);
status['dust-schedule']={ok:dust.scheduleOK,source:'Dust2.us',fixtures:dust.schedule.length,checkedAt:fetchedAt};
status['exchange']={ok:!!exchange,source:'Polymarket · цены',fixtures:selected.filter(x=>x.exchange).length,checkedAt:fetchedAt};
const joined=joinPari(selected,pari.lines,new Date().toISOString());
const pollBookmakers=process.env.BETS_POLL_BOOKMAKERS!=='false';
// OddsLink's free plan permits two calls per second. Events and scores use the same key.
if(pollBookmakers&&process.env.BETS_ODDSLINK_API_KEY)await sleep(1100);
const boards=await externalBoards(fetchedAt,{oddsLinkKey:process.env.BETS_ODDSLINK_API_KEY,
 apiSportKey:process.env.BETS_API_SPORT_API_KEY,poll:pollBookmakers,previous:previous?.sources,games:['cs2']});
Object.assign(status,boards.sources);
const cachedPrices=(previous?.fixtures??[]).filter(f=>{
 const provider=f.bookPrice?.provider;
 if(provider==='OddsLink')return Boolean(process.env.BETS_ODDSLINK_API_KEY)&&(!pollBookmakers||!boards.sources.oddslink.ok);
 if(provider==='API-SPORT')return Boolean(process.env.BETS_API_SPORT_API_KEY)&&(!pollBookmakers||!boards.sources.apiSport.ok);
 return false;
});
const pricedFixtures=attachExternalPrices(joined.fixtures,boards.lines,cachedPrices,Date.now());
const archive=await researchArchive(await readArchive(resolve(process.env.BETS_ARCHIVE_PATH??'data/private/matches.json')));
async function atomicWrite(file,data){
 const temporary=file+'.'+randomUUID()+'.tmp';
 await writeFile(temporary,JSON.stringify(data)+'\n',{flag:'wx'});
 await rename(temporary,file);
}
const identified=identifyScheduledCs2Teams(mergeFixtures(pricedFixtures).slice(0,300),archive.matches,fetchedAt);
const [rostered,extra]=await Promise.all([enrichRosters(identified,archive.matches,previous?.fixtures??[],fetchedAt),
 dustEvidence(dust,identified,tracked,previous,Date.now())]);
const fixtures=rostered.map((f,i)=>{
 const scouting=extra.fixtures[i]?.scouting;
 if(!scouting)return f;
 const format=scouting.veto?'Bo'+(1+scouting.veto.filter(v=>v.action==='picked').length):null;
 if(format&&f.format&&format.toLowerCase()!==f.format.toLowerCase())return {...f,scouting:{...scouting,veto:undefined}};
 return {...f,format:f.format??format,scouting};
});
status['dust-results']={ok:dust.resultsOK,source:'Dust2.us · карты',results:extra.reviewed.length,checkedAt:fetchedAt};
status['dust-lineups']={ok:dust.scheduleOK,source:'Dust2.us · составы',fixtures:fixtures.filter(f=>f.scouting).length,checkedAt:fetchedAt};
for(const id of ['apiSport','oddslink']){
 const source=status[id];
 const published=fixtures.filter(f=>f.bookPrice?.provider===source.source).length;
 source.matched={cs2:published};
 if(pollBookmakers)console.log(source.source+': '+(source.ok
  ?source.quotes+' котировок, выбрано для '+source.matched.cs2+' матчей CS2'
  :source.error));
}
const recordedAt=new Date().toISOString();
const snapshot={schemaVersion:1,generatedAt:recordedAt,fixtures:fixtures.map(({score,...row})=>row.status==='live'&&
 Array.isArray(score)&&score.length===2&&score.every(n=>Number.isSafeInteger(n)&&n>=0)&&
 /^Bo[1357]$/.test(row.format)&&score.every(n=>n<(Number(row.format.slice(2))+1)/2)
 ?{...row,liveScore:score}:row),sources:status,pariCoverage:joined.coverage,
  label:'Source-labeled fixture and bookmaker snapshots.'};
await mkdir(dirname(dest),{recursive:true});
const optionalJson=async file=>JSON.parse(await readFile(file,'utf8').catch(error=>{
 if(error.code==='ENOENT')return '{}';
 throw error;
}));
let mapInsights={insights:{}};
try{
 mapInsights=JSON.parse(execFileSync('python3',['scripts/map-insights.py','--stdin'],{
  input:JSON.stringify({fixtures}),encoding:'utf8',timeout:20000,maxBuffer:8388608}));
 status['map-analysis']={ok:true,series:Object.values(mapInsights.insights).filter(i=>Number.isFinite(i.seriesProbabilityA)).length};
}catch{
 status['map-analysis']={ok:false,error:'Не удалось пересчитать карты'};
}
snapshot.mapInsights=mapInsights;
const report=await optionalJson('data/private/report.json');
const research=await optionalJson('data/private/research-models.json');
const maps=await optionalJson('data/private/maps.json');
const recentCutoff=Date.now()-8*3600000;
const earlierResults=Array.isArray(previous?.completed)?previous.completed:[];
const retainedAgenda=earlierResults.filter(row=>/^agenda-cs2-\d+$/.test(row.id)&&row.verifiedReview===true);
const agendaAt=Date.now();
const agendaResults=(async()=>{
 const bulk=await collectAgendaRecent(agendaAt).then(results=>({ok:true,results}),
  error=>({ok:false,results:[],error:error.message}));
 const specific=await collectAgendaResults(agendaResultCandidates(tracked,before.events,
  [...(previous?.fixtures??[]),...fixtures],[...retainedAgenda,...bulk.results],agendaAt),
  {at:agendaAt,notFoundBefore:previous?.sources?.['agenda-results']?.notFound});
 return {bulk,specific};
})();
const started=[...fixtures,...(previous?.fixtures??[])].filter(f=>f.game==='cs2'&&
 /^bo3-\d+$/.test(f.id)&&Date.parse(f.date)>=recentCutoff&&Date.parse(f.date)<=Date.now())
 .map(f=>({fixtureId:f.id}));
const recent=await Promise.allSettled([
 collectRecentCsDays(fetchedAt),
 csResultsById([...started,...tracked])
]);
const latest=[];
for(const [index,entry] of recent.entries()){
 const key=['cs2-results','cs2-results-by-id'][index];
 const checkedAt=new Date().toISOString();
 const bulk=index===0&&entry.status==='fulfilled'?entry.value:null;
 const ok=bulk?.ok??(entry.status==='fulfilled');
 const prior=previous?.sources?.[key];
 const lastSuccessAt=ok?checkedAt:prior?.lastSuccessAt??(prior?.ok?prior.checkedAt:null);
 status[key]={ok,checkedAt,lastSuccessAt,source:'bo3.gg',
  ...(bulk?{days:bulk.days,partial:bulk.partial}:{})};
 if(ok)latest.push(...(bulk?bulk.results:entry.value));
 const error=bulk?.error??(entry.status==='rejected'?entry.reason?.message:undefined);
 if(error){
  status[key].error=String(error);
  console.warn(key,status[key].error);
 }
}
const receivedAt=new Date().toISOString();
const mergedHistory=mergeArchive(archive,[...earlierResults.filter(row=>/^cs-\d+$/.test(row.id)),...latest.map(row=>({...row,resultObservedAt:receivedAt}))]);
if(mergedHistory.report.conflicts)console.warn('Match source conflicts:',mergedHistory.report.conflicts);
const history=mergedHistory.archive.matches.filter(row=>row.discipline==='cs2');
const finished=[...results,...latest.filter(row=>row.discipline==='cs2').map(row=>({...row,status:'finished'}))];
const forecastAt=new Date().toISOString();
let reviewed=[];
const reviewPath=process.env.BETS_RESULT_REVIEW_PATH;
const entries=reviewPath
 ?JSON.parse(await readFile(resolve(reviewPath),'utf8'))
 :JSON.parse(await readFile(resolve('data/public/reviewed-results.json'),'utf8'));
if(!Array.isArray(entries))throw Error('Invalid manual results manifest');
if(entries.length){
 // The feed polling window does not apply to explicit, source-verified corrections.
 const pastForecasts=new Map(before.events.filter(({type,record})=>type==='forecast'&&
  record.game==='cs2'&&Date.parse(record.createdAt)<Date.parse(record.kickoff))
  .map(({record})=>[record.fixtureId,record]));
 const candidates=entries.filter(entry=>pastForecasts.has(entry.fixtureId));
 reviewed=candidates.map(entry=>auditResult(entry,pastForecasts.get(entry.fixtureId),Date.parse(forecastAt))).filter(Boolean);
 status.reviewed={ok:true,source:'Ручная сверка',checkedAt:forecastAt,results:reviewed.length,rejected:candidates.length-reviewed.length};
}
const marketResults=polymarketResults(market.closed.value??[],tracked,Date.parse(forecastAt));
reviewed.push(...marketResults,...extra.reviewed);
status['polymarket-results']=market.closed.status==='fulfilled'
 ?{ok:true,source:polymarketSource,checkedAt:forecastAt,results:marketResults.length}
 :{ok:false,source:polymarketSource,error:'Результаты недоступны'};
try{
 const external=await faceitResults(tracked,Date.parse(forecastAt),{token:process.env.BETS_FACEIT_TOKEN,championships:process.env.BETS_FACEIT_CHAMPIONSHIPS});
 if(external){
  reviewed.push(...external);
  status.faceit={ok:true,source:'FACEIT',results:external.length};
 }else status.faceit={ok:false,source:'FACEIT',error:'Ключ или ID чемпионатов не настроены'};
}catch(error){status.faceit={ok:false,source:'FACEIT',error:error.message};}
const {bulk,specific}=await agendaResults;
const agendaCompleted=[...new Map([...retainedAgenda,...bulk.results,...specific.results]
 .filter(row=>Date.parse(row.date)>=agendaAt-7*24*3600000).map(row=>[row.id,row])).values()];
const trackedById=new Map(tracked.map(row=>[row.fixtureId,row]));
for(const final of agendaCompleted){
 const record=trackedById.get(final.id);
 const linked=record&&linkAgendaResult(final,record,agendaAt);
 if(linked)reviewed.push(linked);
}
const priorAgenda=previous?.sources?.['agenda-results'];
status['agenda-results']={ok:bulk.ok||specific.results.length>0,source:'Esport Agenda',
 checkedAt:forecastAt,checked:specific.checked,failed:specific.failed,bulk:bulk.results.length,bulkError:bulk.error,
 results:specific.results.length+bulk.results.length,available:agendaCompleted.length,failures:specific.failures,notFound:specific.notFound,
 lastSuccessAt:bulk.results.length||specific.results.length?forecastAt:priorAgenda?.lastSuccessAt??null};
const comparisons=projectResearch(research.schemaVersion?{...research,games:{cs2:research.games?.cs2}}:null,history,maps.matches??[],fixtures,Date.parse(forecastAt));
snapshot.learning=learnFromJournal(before.events,research.version,Date.parse(forecastAt));
const updated=updateJournal(before,fixtures,history,finished,forecastAt,mapInsights.insights,report.games,comparisons,reviewed,snapshot.learning);
if(updated.events.length!==before.events.length){
 await mkdir(dirname(journalPath),{recursive:true});
 await atomicWrite(journalPath,updated);
}
const completed=history.filter(row=>row.discipline==='cs2'&&row.kind==='series'&&
  /^cs-\d+$/.test(row.id)&&Date.parse(row.date)>=Date.now()-36*3600000)
 .map(({id,discipline,kind,date,finishedAt,resultObservedAt,a,b,winner,format,wins,resultKind,tournament,source,providerTeamIds})=>
  ({id,discipline,kind,date,finishedAt,resultObservedAt,a,b,winner,format,wins,resultKind,tournament,source,providerTeamIds}));
await atomicWrite(dest,{...snapshot,dustHistory:extra.history,completed:[...completed,...agendaCompleted]});
console.log('Saved',fixtures.length,'public fixtures, errors:',errors.length);
if(errors.length)console.log('SOURCE WARNINGS:',errors.join('; '));
