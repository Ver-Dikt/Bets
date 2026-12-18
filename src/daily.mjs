import {reconcilePaper} from './settlement.mjs';
import {forecastTotal} from './live.mjs';
import {score} from './engine.mjs';
import {sameTeams,teamKey} from './team-names.mjs';

const dayFormat=new Intl.DateTimeFormat('sv-SE',{timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
export const moscowDay=value=>Number.isFinite(Date.parse(value))?dayFormat.format(new Date(value)):null;
// Confirmed duplicate fixtures with conflicting or rescheduled provider kickoff times.
const reviewedAliases=new Map([
 ['oddslink-cs2-cs2%3Ahypetech-infinite%3A2026-12-11','agenda-cs2-1832158'],
 ['oddslink-cs2-cs2%3Abigacademy-playingducks%3A2026-12-11','agenda-cs2-1661663'],
 ['oddslink-cs2-cs2%3Adonstuesports-metizport%3A2026-12-11','agenda-cs2-1832159'],
 ['oddslink-cs2-cs2%3Ab8academy-oldboyspol%3A2026-12-11','agenda-cs2-1846628'],
 ['oddslink-cs2-cs2%3Aempire-overtake%3A2026-12-14','dust-cs2-2401284'],
]);
const recordedMus={
 'bo3-133418':'PARIVISION',
 'bo3-133421':'Wildcard',
 'bo3-133422':'FlyQuest'
};

export function newestSchedule(current,candidate,now){
 const timestamp=Date.parse(candidate?.generatedAt);
 if(candidate?.schemaVersion!==1||!Array.isArray(candidate.fixtures)||!Number.isFinite(timestamp)||timestamp>now+60_000)return current;
 return !current||timestamp>Date.parse(current.generatedAt)?candidate:current;
}

export function publicCs2Journal(snapshot){
 if(![1,2].includes(snapshot?.schemaVersion)||!Array.isArray(snapshot.events))return [];
 const forecasts=new Set(snapshot.events.filter(e=>e.record?.game==='cs2').map(e=>e.record.id));
 return snapshot.events.filter(e=>{
  const game=e.record?.game??e.game;
  if(game)return game==='cs2';
  if(e.forecastId)return forecasts.has(e.forecastId);
  return /^(bo3-|agenda-cs2-|panda-cs2-)/.test(e.fixtureId??'');
 });
}

export function newerCs2Journal(current,snapshot){
 const next=publicCs2Journal(snapshot);
 if(next.length<=current.length)return current;
 const identity=e=>[e.type,e.record?.id??e.forecastId??e.fixtureId,e.checkedAt??e.recordedAt??e.observedAt].join('|');
 if(current.some((event,i)=>identity(event)!==identity(next[i])))return current;
 return next;
}

function agendaOddsLinkDuplicate(a,b){
 return a.game==='cs2'&&b.game==='cs2'&&
  a.id.startsWith('agenda-cs2-')&&b.id.startsWith('oddslink-cs2-')&&
  (!a.format||!b.format||a.format===b.format)&&
  moscowDay(a.date)===moscowDay(b.date)&&Math.abs(Date.parse(a.date)-Date.parse(b.date))<=60000&&
  sameTeams(a,b)!==0;
}

function matchingCs2ReportEntries(a,b){
 if(a.game!=='cs2'||b.game!=='cs2'||(a.format&&b.format&&a.format!==b.format))return false;
 const first=Date.parse(a.kickoff),second=Date.parse(b.kickoff);
 const pairIds=({providerIds})=>Array.isArray(providerIds)&&providerIds.length===2&&providerIds.every(Boolean)
  ?providerIds.map(String).sort().join('|'):null;
 const idsA=pairIds(a),idsB=pairIds(b);
 if(idsA&&idsB)return idsA===idsB&&Math.abs(first-second)<=60000&&moscowDay(a.kickoff)===moscowDay(b.kickoff);
 // Historical Agenda records lack provider IDs. Match only a complementary
 // bo3.gg record at the exact same kickoff, in the same format and competition.
 const sources=new Set([a.fixtureId,b.fixtureId].map(id=>id.startsWith('bo3-')?'bo3':id.startsWith('agenda-cs2-')?'agenda':null));
 if(!sources.has('bo3')||!sources.has('agenda')||first!==second||!a.format||a.format!==b.format)return false;
 const key=value=>String(value??'').normalize('NFKD').toLowerCase().replace(/\p{Mark}/gu,'').replace(/[^\p{L}\p{N}]+/gu,' ').trim();
 const pair=record=>[record.a,record.b].map(key).sort().join('|');
 const competition=value=>key(value).replace(/^rog journey\b/,'journey');
 const tA=competition(a.tournament),tB=competition(b.tournament);
 return pair(a)===pair(b)&&Boolean(tA&&tB&&(tA===tB||tA.startsWith(tB+' ')||tB.startsWith(tA+' ')));
}

export function dailyRows({day,from=day,fixtures,journal,matches,brief,mus={},now}){
 const inPeriod=value=>{
  const key=moscowDay(value);
  return key!==null&&key>=from&&key<=day;
 };
 const events=new Map(), forecasts=new Map(), settlements=new Map(), scores=new Map(), technicalResults=new Map();
 const prices=new Map((brief?.fixtures??[]).filter(row=>row.publicPrice).map(row=>[row.id,row]));
 const put=(id,row)=>{if(id)events.set(id,{...events.get(id),...row,id});};
 for(const row of brief?.fixtures??[])put(row.id,row);
 for(const event of journal){
  const p=event.record;
  if(event.type==='skip'&&!events.has(event.fixtureId))put(event.fixtureId,{...event,date:event.kickoff});
  if(event.type==='forecast'&&p?.probabilityBasis!=='map'&&Date.parse(p?.createdAt)<Date.parse(p?.kickoff)){
   if(Date.parse(forecasts.get(p.fixtureId)?.createdAt)>Date.parse(p.createdAt))continue;
   forecasts.set(p.fixtureId,p);
   put(p.fixtureId,{a:p.a,b:p.b,date:p.kickoff,game:p.game});
  }
  if(event.type==='settlement'&&(event.result===0||event.result===1))settlements.set(event.forecastId,event);
  if(event.type==='technical-result')technicalResults.set(event.fixtureId,event);
  if(event.type==='series-score')scores.set(event.forecastId,event);
 }
 for(const row of fixtures)put(row.id,row);
 const pending=[...forecasts.values()].filter(p=>p.probabilityBasis!=='map'&&inPeriod(p.kickoff));
 const checked=new Map(reconcilePaper(pending.map(p=>({...p,actual:null})),matches,new Date(now).toISOString()).records.map(p=>[p.id,p]));
 const rows=[];
 for(const event of events.values()){
  const forecast=forecasts.get(event.id);
  if(!inPeriod(forecast?.kickoff??event.date))continue;
  const settlement=settlements.get(forecast?.id), archive=checked.get(forecast?.id);
  const technicalResult=technicalResults.get(event.id);
  const technical=Boolean(technicalResult||archive?.technical);
  const actual=technical?null:settlement?.result??archive?.actual;
  const winner=actual===1?forecast.pick:actual===0?(forecast.pick===forecast.a?forecast.b:forecast.a):null;
  const reference=prices.get(event.id);
  const price=event.pari?.odds&&event.pari.mode==='feed'&&Date.parse(event.pari.freshUntil)>now
   ?{a:event.a,b:event.b,odds:event.pari.odds,observedAt:event.pari.observedAt,fresh:true}
   :reference?{a:reference.a,b:reference.b,odds:reference.publicPrice.odds,observedAt:reference.publicPrice.observedAt}
   :event.pari?.odds?{a:event.a,b:event.b,odds:event.pari.odds,observedAt:event.pari.observedAt}
   :forecast?.odds?{a:forecast.a,b:forecast.b,odds:forecast.odds,observedAt:forecast.oddsObservedAt??null}:null;
  const musPick=Object.hasOwn(mus,event.id)?mus[event.id]:recordedMus[event.id];
  const total=forecast&&(forecast.total??forecastTotal(forecast));
  const score=scores.get(forecast?.id);
  const actualMaps=technical?null:score?.format===forecast?.format&&score?score.maps:archive?.mapCount??null;
  rows.push({event,forecast,price,winner,actual,musPick,total,technical,
   totalSaved:Boolean(forecast?.total),totalActual:total&&actualMaps!==null?actualMaps>total.line:null,
   upcoming:Date.parse(forecast?.kickoff??event.date)>now,
   error:technical?null:settlement?.error, actualMaps, source:technicalResult?.source??settlement?.source??archive?.resolvedFrom, localMus:Object.hasOwn(mus,event.id)});
 }
 const activeIds=new Set(fixtures.map(row=>row.id));
 const byFixture=new Map(rows.map(row=>[row.event.id,row]));
 const duplicates=new Set();
 for(const [alias,id] of reviewedAliases){
  const copy=byFixture.get(alias),canonical=byFixture.get(id);
  if(copy&&canonical&&(canonical.winner||canonical.technical)&&
     sameTeams(copy.event,canonical.event)&&(!copy.winner||canonical.winner&&
      teamKey('cs2',copy.winner)===teamKey('cs2',canonical.winner)))duplicates.add(copy);
 }
 const agenda=rows.filter(row=>row.event.id.startsWith('agenda-cs2-'));
 const oddsLink=rows.filter(row=>row.event.id.startsWith('oddslink-cs2-'));
 for(const odds of oddsLink){
  const matches=agenda.filter(row=>agendaOddsLinkDuplicate(row.event,odds.event));
  if(matches.length!==1)continue;
  const [main]=matches;
  if(oddsLink.filter(row=>agendaOddsLinkDuplicate(main.event,row.event)).length!==1)continue;
  if((main.technical!==odds.technical&&(main.winner||odds.winner))||
     (main.winner&&odds.winner&&teamKey('cs2',main.winner)!==teamKey('cs2',odds.winner)))continue;
  const importance=row=>Number(Boolean(row.winner||row.technical))*4+Number(Boolean(row.forecast))*2+Number(activeIds.has(row.event.id));
  duplicates.add(importance(odds)>importance(main)?main:odds);
 }
 // Historical provider aliases can survive after both cards leave today's schedule.
 // Match only a unique bo3.gg ↔ Agenda record; preserve technical conflicts and distinct rematches.
 const historicalBo3=rows.filter(row=>/^bo3-\d+$/.test(row.event.id)&&row.forecast?.format&&!duplicates.has(row));
 const historicalAgenda=agenda.filter(row=>row.forecast?.format&&!duplicates.has(row));
 const key=row=>{
  const f=row.forecast;
  return [moscowDay(f.kickoff),...[f.a,f.b].map(n=>teamKey('cs2',n)).sort()].join('|');
 };
 const index=group=>{
  const map=new Map();
  for(const row of group){const k=key(row);if(!map.has(k))map.set(k,[]);map.get(k).push(row);}
  return map;
 };
 const bo3Index=index(historicalBo3), agendaIndex=index(historicalAgenda);
 for(const left of historicalBo3){
  const k=key(left);
  const links=(agendaIndex.get(k)??[]).filter(row=>matchingCs2ReportEntries(left.forecast,row.forecast));
  if(links.length!==1)continue;
  const [right]=links;
  if((bo3Index.get(k)??[]).filter(row=>matchingCs2ReportEntries(row.forecast,right.forecast)).length!==1)continue;
  if((left.technical!==right.technical&&(left.technical||right.technical))||
   (left.winner&&right.winner&&teamKey('cs2',left.winner)!==teamKey('cs2',right.winner)))continue;
  // Do not discard the only verified result. A verified bo3.gg row wins ties.
  duplicates.add(right.winner&&!left.winner?left:right);
 }
 const authoritative=rows.filter(row=>row.forecast?.game==='cs2'&&!duplicates.has(row)&&
  (row.technical||row.winner||activeIds.has(row.event.id)));
 return rows.filter(row=>{
  if(duplicates.has(row))return false;
  if(row.forecast?.game!=='cs2'||row.technical||row.winner||activeIds.has(row.event.id))return true;
  const links=authoritative.filter(other=>matchingCs2ReportEntries(row.forecast,other.forecast));
  return links.length!==1;
 }).sort((a,b)=>Date.parse(a.event.date)-Date.parse(b.event.date));
}

// A handicap check is an observed map result, not a series-winner prediction.
export function plusOneHalfMapOutcome(fixture){
 const max=Number(fixture?.format?.slice(2));
 const score=fixture?.score;
 if(fixture?.status!=='finished'||![3,5,7].includes(max)||!Array.isArray(score)||score.length!==2||
  score.some(n=>!Number.isInteger(n)||n<0))return null;
 const target=(max+1)/2;
 const winnerIndex=fixture.winner===fixture.a?0:fixture.winner===fixture.b?1:-1;
 if(winnerIndex<0||score[winnerIndex]!==target||score[1-winnerIndex]>=target)return null;
 return score.map((n,i)=>n+1.5>score[1-i]);
}

export function dailyWinnerBuckets(rows){
 const groups={won:[],lost:[],pending:[],technical:[],upcoming:[],noPick:[]};
 for(const row of rows){
  if(row.technical){groups.technical.push(row);continue;}
  const pick=hasConfirmedCs2Format(row.forecast?.format)&&publishedWinnerPick(row.forecast);
  if(!pick){groups.noPick.push(row);continue;}
  const key=row.winner?row.winner===pick?'won':'lost':row.upcoming?'upcoming':'pending';
  groups[key].push(row);
 }
 return groups;
}

export function tally(rows, pick=row=>row.forecast?.pick){
 const forecasts=rows.filter(row=>pick(row));
 const won=forecasts.filter(row=>row.winner===pick(row)).length;
 const lost=forecasts.filter(row=>row.winner&&row.winner!==pick(row)).length;
 const technical=forecasts.filter(row=>row.technical).length;
 const upcoming=forecasts.filter(row=>!row.technical&&!row.winner&&row.upcoming).length;
 return {total:forecasts.length,won,lost,upcoming,pending:forecasts.length-won-lost-upcoming-technical,...(technical?{technical}:{})};
}

export function verifiedForecastRows(rows, game='all'){
 return rows.filter(({forecast,winner,actual,technical})=>forecast?.pick&&forecast.probabilityBasis!=='map'&&
  (game==='all'||forecast.game===game)&&!technical&&Boolean(winner)&&(actual===0||actual===1));
}

export function losingStreaks(rows,pick){
 const ordered=verifiedForecastRows(rows,'cs2').sort((a,b)=>
  Date.parse(a.forecast.kickoff)-Date.parse(b.forecast.kickoff)||a.forecast.fixtureId.localeCompare(b.forecast.fixtureId));
 const runs=[];
 let current=0,settled=0,losses=0;
 for(const row of ordered){
  const team=pick(row);
  if(team!==row.forecast.a&&team!==row.forecast.b)continue;
  settled++;
  if(team===row.winner){
   if(current)runs.push(current);
   current=0;
  }else{
   current++;
   losses++;
  }
 }
 if(current)runs.push(current);
 return {settled,losses,current,longest:Math.max(0,...runs),
  runsOfAtLeast:Object.fromEntries([2,3,4,5].map(count=>[count,runs.filter(n=>n>=count).length]))};
}

const publishedChoiceThreshold=.55;

export function publishedWinnerPick(forecast){
 const probability=forecast?.probability;
 return Number.isFinite(probability)&&probability>=publishedChoiceThreshold&&probability<=1?forecast.pick:null;
}

export function compareCs2Forecast(forecast){
 const {game,model,research,probabilityA,control}=forecast??{};
 if(game!=='cs2'||!research?.approved||model!==research.selected+'@'+research.version)return null;
 const controlA=control?.probabilityA;
 if(![probabilityA,controlA].every(p=>Number.isFinite(p)&&p>=0&&p<=1))return null;
 const favorite=p=>p===.5?null:p>.5?forecast.a:forecast.b;
 const primary={team:favorite(probabilityA),probability:Math.max(probabilityA,1-probabilityA)};
 const reference={team:favorite(controlA),probability:Math.max(controlA,1-controlA)};
 const group=!primary.team||!reference.team?'weak'
  :primary.team!==reference.team?'different'
  :Math.min(primary.probability,reference.probability)>=publishedChoiceThreshold?'agreement':'weak';
 return {primary,reference,blend:{team:favorite((probabilityA+controlA)/2),
  probability:Math.max((probabilityA+controlA)/2,1-(probabilityA+controlA)/2)},group};
}

export const hasConfirmedCs2Format=format=>['Bo1','Bo3','Bo5','Bo7'].includes(format);

export function agreedCs2Pick(forecast){
 if(!hasConfirmedCs2Format(forecast?.format))return null;
 const pair=compareCs2Forecast(forecast);
 return pair?.group==='agreement'?pair.primary.team:null;
}

// Keep unresolved odds-only duplicates off the board, not out of the audit journal.
export function distinctScheduleCards(rows){
 const canonical=rows.filter(row=>row.id.startsWith('agenda-cs2-')&&hasConfirmedCs2Format(row.format));
 const odds=rows.filter(row=>row.id.startsWith('oddslink-cs2-')&&!row.format&&
  !row.winner&&!['finished','technical'].includes(row.status));
 const hidden=new Set();
 for(const copy of odds){
  const candidates=canonical.filter(row=>agendaOddsLinkDuplicate(row,copy));
  if(candidates.length!==1)continue;
  if(odds.filter(row=>agendaOddsLinkDuplicate(candidates[0],row)).length===1)hidden.add(copy.id);
 }
 return rows.filter(row=>!hidden.has(row.id));
}

// Only compare records that existed 60–120 minutes before the same scheduled start.
export function isFixedPrematchWindow(kickoff, createdAt){
 const lead=(Date.parse(kickoff)-Date.parse(createdAt))/60000;
 return lead>=60&&lead<=120;
}

export function pairedFixedWindow(rows,journal){
 const known=new Map(verifiedForecastRows(rows,'cs2').filter(({forecast:f})=>hasConfirmedCs2Format(f.format))
  .map(row=>[row.forecast.fixtureId,row]));
 const samples=new Map();
 for(const {type,record:f} of journal){
  if(type!=='forecast'||!f||!isFixedPrematchWindow(f.kickoff,f.createdAt)||f.probabilityBasis==='map')continue;
  const row=known.get(f.fixtureId),base=row?.forecast,pair=compareCs2Forecast(f);
  if(!base||!pair||f.kickoff!==base.kickoff||f.a!==base.a||f.b!==base.b||f.format!==base.format||f.model!==base.model)continue;
  const key=f.fixtureId, distance=Math.abs((Date.parse(f.kickoff)-Date.parse(f.createdAt))/60000-90);
  const old=samples.get(key);
  if(old&&(old.distance<distance||old.distance===distance&&Date.parse(old.f.createdAt)<=Date.parse(f.createdAt)))continue;
  samples.set(key,{f,pair,actual:Number(row.winner===f.a),distance});
 }
 const empty=()=>({n:0,primary:0,control:0,market:0,primaryHits:0,controlHits:0});
 const all=empty(),priced=empty(),lineups={confirmed:empty(),missing:empty()},maps={observed:empty(),missing:empty()};
 const add=(target,{f,pair,actual},market)=>{
  target.n++;
  target.primary+=(f.probabilityA-actual)**2;
  target.control+=(f.control.probabilityA-actual)**2;
  if(market!==undefined)target.market+=(market-actual)**2;
  target.primaryHits+=Number(Boolean(pair.primary.team)&&pair.primary.team===(actual?f.a:f.b));
  target.controlHits+=Number(Boolean(pair.reference.team)&&pair.reference.team===(actual?f.a:f.b));
 };
 for(const sample of samples.values()){
  const {f}=sample;
  const scouting=Date.parse(f.scouting?.observedAt)<=Date.parse(f.createdAt)?f.scouting:null;
  const withLineups=f.profileEvidence?.length===2&&f.profileEvidence.every(p=>p?.players?.length>=5)||
   scouting?.teams?.length===2&&scouting.teams.every(p=>p?.players?.length>=5);
  const withMaps=Boolean(scouting?.veto?.length||f.evidence?.map?.weight>0);
  add(all,sample);
  add(lineups[withLineups?'confirmed':'missing'],sample);
  add(maps[withMaps?'observed':'missing'],sample);
  if(forecastPrice(f)&&f.odds?.length===2&&f.odds.every(o=>Number.isFinite(o)&&o>1)&&
     Date.parse(f.createdAt)-Date.parse(f.oddsObservedAt)<=60*60000){
   const [a,b]=f.odds.map(o=>1/o);
   add(priced,sample,a/(a+b));
  }
 }
 return {all,priced,lineups,maps};
}

export function cs2ReservePick(forecast){
 const pair=compareCs2Forecast(forecast);
 if(pair&&pair.primary.probability<publishedChoiceThreshold&&
    pair.reference.probability>=publishedChoiceThreshold)return pair.reference;
 return null;
}

export function cs2CoverageResults(rows){
 const checked=verifiedForecastRows(rows,'cs2').filter(({forecast})=>compareCs2Forecast(forecast));
 const primary=tally(checked,({forecast})=>publishedWinnerPick(forecast));
 const reserve=tally(checked,({forecast})=>cs2ReservePick(forecast)?.team);
 const conflicts=tally(checked,({forecast})=>compareCs2Forecast(forecast).group==='different'
  ?cs2ReservePick(forecast)?.team:null);
 return {matches:checked.length,primary,reserve,conflicts,
  expanded:{total:primary.total+reserve.total,won:primary.won+reserve.won}};
}

export function cs2ComparisonResults(rows){
 const groups=new Map();
 for(const {forecast,winner} of verifiedForecastRows(rows,'cs2')){
  const pair=compareCs2Forecast(forecast);
  if(!pair)continue;
  const group=groups.get(pair.group)??{matches:0,primaryWins:0,referenceWins:0,primaryError:0,referenceError:0};
  const resultA=Number(winner===forecast.a);
  group.matches++;
  group.primaryError+=(forecast.probabilityA-resultA)**2;
  group.referenceError+=(forecast.control.probabilityA-resultA)**2;
  group.primaryWins+=Number(pair.primary.team===winner);
  group.referenceWins+=Number(pair.reference.team===winner);
  groups.set(pair.group,group);
 }
 return groups;
}

export function hasPublishedTotalPick(total){
 return total?.validated===true&&Number.isFinite(total.over)&&total.over>=0&&total.over<=1&&
  Math.max(total.over,1-total.over)>=publishedChoiceThreshold;
}

function matchesAgendaFinal(fixture,final){
 return fixture.game==='cs2'&&final.discipline==='cs2'&&final.verifiedReview===true&&
  /^agenda-cs2-\d+$/.test(final.id)&&!fixture.id.startsWith('agenda-cs2-')&&
  (!fixture.format||fixture.format===final.format)&&Math.abs(Date.parse(fixture.date)-Date.parse(final.date))<=15*60000&&
  sameTeams(fixture,{...final,game:'cs2'})!==0;
}

export function inPlayFixtures(fixtures,journal,matches,now){
 const window=8*3600000;
 const byId=new Map(fixtures.map(f=>[f.id,f]));
 const records=new Map();
 const ended=new Set();
 for(const entry of journal){
  const p=entry.record;
  if(entry.type==='forecast'&&p?.fixtureId&&p.probabilityBasis!=='map'&&Date.parse(p.createdAt)<Date.parse(p.kickoff)&&
   !(Date.parse(records.get(p.fixtureId)?.createdAt)>Date.parse(p.createdAt))){
   records.set(p.fixtureId,p);
  }
  if((entry.type==='settlement'&&(entry.result===0||entry.result===1))||entry.type==='technical-result'){
   ended.add(entry.fixtureId??entry.forecastId?.split('@')[0]);
  }
 }
 const recent=[...records.values()].filter(p=>now-Date.parse(p.kickoff)>=0&&now-Date.parse(p.kickoff)<window);
 const checked=reconcilePaper(recent.map(p=>({...p,actual:null})),matches,new Date(now).toISOString());
 for(const p of checked.records)if(p.actual===0||p.actual===1||p.technical)ended.add(p.fixtureId);
 for(const p of recent)if(!byId.has(p.fixtureId)){
  byId.set(p.fixtureId,{id:p.fixtureId,a:p.a,b:p.b,date:p.kickoff,game:p.game,format:p.format,
   tournament:p.tournament,source:p.source,fetchedAt:p.createdAt,status:'upcoming'});
 }
 const results=new Map(matches.filter(m=>m?.kind==='series'&&[m.a,m.b].includes(m.winner)).map(m=>[m.id,m]));
 for(const f of fixtures){
  const direct=results.get(/^bo3-\d+$/.test(f.id)?'cs-'+f.id.slice(4):f.id);
  const links=direct?[]:[...results.values()].filter(row=>matchesAgendaFinal(f,row));
  const final=direct??(links.length===1?links[0]:null);
  if(final?.discipline===f.game&&(links.length===1||([final.a,final.b].includes(f.a)&&[final.a,final.b].includes(f.b)))&&
   Date.parse(final.date)<=now&&(!final.finishedAt||Date.parse(final.finishedAt)<=now)&&
   (!final.resultObservedAt||Date.parse(final.resultObservedAt)<=now))ended.add(f.id);
 }
 return [...byId.values()].flatMap(f=>{
  const age=now-Date.parse(f.date);
  if(ended.has(f.id)||!['upcoming','live'].includes(f.status)||!(age>=0&&age<window))return [];
  const elapsed=now-Date.parse(f.fetchedAt);
  const snapshotAge=(f.source==='OpenDota Live'?12:['OddsLink','Polymarket'].includes(f.liveSource)?15:45)*60000;
  const confirmed=f.status==='live'&&elapsed>=0&&elapsed<snapshotAge;
  const p=records.get(f.id);
  const compatible=p&&p.game===f.game&&p.a===f.a&&p.b===f.b&&p.format===f.format&&
   Date.parse(p.createdAt)<Date.parse(f.date)&&Math.abs(Date.parse(p.kickoff)-Date.parse(f.date))<=2*3600000;
  return [{...f,inPlay:true,confirmed,forecastKickoff:compatible?p.kickoff:null}];
 });
}

const scheduleDay = new Intl.DateTimeFormat('sv-SE', {timeZone:'Europe/Moscow',year:'numeric',month:'2-digit',day:'2-digit'});
// Time only; changes in status or input order must not move equal-time rows.
export function compareScheduleStart(a,b){
 const aTime=Date.parse(a.date), bTime=Date.parse(b.date);
 const key=a.id===b.id?0:a.id<b.id?-1:1;
 if(!Number.isFinite(aTime))return Number.isFinite(bTime)?1:key;
 if(!Number.isFinite(bTime))return -1;
 return aTime-bTime||key;
}

export function todaysSchedule(fixtures,live,completed,now){
 const day=scheduleDay.format(now);
 const rows=new Map();
 const put=row=>{
  if(moscowDay(row.date)!==day)return;
  const waiting=!row.inPlay&&['upcoming','live'].includes(row.status)&&Date.parse(row.date)<=now;
  rows.set(row.id,waiting?{...row,awaitingStatus:true}:row);
 };
 // Keep past starts on today's board even once they leave the live window.
 fixtures.filter(f=>['upcoming','live'].includes(f.status)).forEach(put);
 live.forEach(put);
 completed.forEach(put);
 return [...rows.values()].sort(compareScheduleStart);
}

export function completedToday(fixtures, journal, matches, now) {
 const day=scheduleDay.format(now);
 const today=value=>Number.isFinite(Date.parse(value))&&Date.parse(value)<=now&&scheduleDay.format(Date.parse(value))===day;
 const byId=new Map(fixtures.map(f=>[f.id,f]));
 const forecasts=new Map();
 const finished=new Map();
 for(const event of journal){
  const record=event.record;
  if(event.type==='forecast'&&record&&today(record.kickoff))forecasts.set(record.id,record);
  if(event.type!=='settlement'&&event.type!=='technical-result')continue;
  const r=forecasts.get(event.forecastId);
  if(!r)continue;
  const base=byId.get(r.fixtureId)??{id:r.fixtureId,game:r.game,a:r.a,b:r.b,date:r.kickoff,format:r.format,tournament:r.tournament};
  if(!today(base.date)||base.a!==r.a||base.b!==r.b)continue;
  if(event.type==='technical-result'){
   finished.set(base.id,{...base,status:'technical',resultSource:event.source});
  }else if([0,1].includes(event.result)&&[r.a,r.b].includes(r.pick)&&finished.get(base.id)?.status!=='technical'){
   finished.set(base.id,{...base,status:'finished',winner:event.result===1?r.pick:(r.pick===r.a?r.b:r.a),resultSource:event.source});
  }
 }
 for(const m of matches){
  if(m.discipline!=='cs2'||m.kind!=='series'||
   !(/^cs-\d+$/.test(m.id)||(/^agenda-cs2-\d+$/.test(m.id)&&m.verifiedReview===true))||!today(m.date)||
   (m.finishedAt&&!(Date.parse(m.finishedAt)<=now))||
   (m.resultObservedAt&&!(Date.parse(m.resultObservedAt)<=now))||![m.a,m.b].includes(m.winner))continue;
  const id=m.id.startsWith('cs-')?'bo3-'+m.id.slice(3):m.id;
  const base=byId.get(id)??{id,game:'cs2',a:m.a,b:m.b,date:m.date,format:m.format,tournament:m.tournament,providerIds:m.providerTeamIds};
  if(!today(base.date)||![m.a,m.b].includes(base.a)||![m.a,m.b].includes(base.b))continue;
  if(finished.get(id)?.status==='technical'||m.resultKind==='technical'){
   finished.set(id,{...base,status:'technical',resultSource:m.source});
   continue;
  }
  const recorded=finished.get(id);
  if(recorded&&recorded.winner!==m.winner){finished.delete(id);continue}
  const score=Array.isArray(m.wins)?(base.a===m.a?m.wins:[...m.wins].reverse()):null;
  finished.set(id,{...base,status:'finished',winner:m.winner,score,resultSource:m.source??recorded?.resultSource});
 }
 const rows=[...finished.values()];
 for(const row of rows){
  if(!row.id.startsWith('agenda-cs2-')||row.status!=='finished')continue;
  const final=matches.find(m=>m.id===row.id);
  if(!final)continue;
  const overlap=rows.filter(other=>matchesAgendaFinal(other,final));
  if(overlap.length!==1||overlap[0].status!=='finished'||
     teamKey('cs2',overlap[0].winner)!==teamKey('cs2',row.winner))continue;
  const [duplicate]=overlap;
  const score=sameTeams(duplicate,row)===1?row.score:row.score?.slice().reverse();
  finished.set(duplicate.id,{...duplicate,score:duplicate.score??score});
  finished.delete(row.id);
 }
 return [...finished.values()];
}

export function forecastPrice(forecast){
 const observed=Date.parse(forecast.oddsObservedAt), created=Date.parse(forecast.createdAt);
 if((forecast.oddsSource!=='PARI'&&forecast.oddsProvider!=='OddsLink')||!forecast.oddsSource||
  !(observed<=created&&created<Date.parse(forecast.kickoff)))return null;
 const {pick,a,b,probability}=forecast;
 const index=pick===a?0:pick===b?1:-1;
 const odds=forecast.odds?.[index];
 if(!Number.isFinite(odds)||odds<=1||!Number.isFinite(probability)||probability<=0||probability>1)return null;
 return {odds,probability,breakEven:1/odds,expectedReturn:probability*odds-1,observedAt:forecast.oddsObservedAt,
  bookmaker:forecast.oddsSource,provider:forecast.oddsProvider};
}

export function pricedResults(rows, choice){
 const records=verifiedForecastRows(rows).flatMap(({forecast,actual,winner})=>{
  const pick=choice?.(forecast);
  if(choice&&!pick?.team)return [];
  const price=forecastPrice(choice?{...forecast,pick:pick.team,probability:pick.probability}:forecast);
  return price?[{...price,actual:choice?Number(winner===pick.team):actual}]:[];
 });
 return {all:score(records),positive:score(records.filter(r=>r.expectedReturn>0))};
}

export function compareCs2Blend(rows){
 const keys=['primary','control','blend'];
 const totals=Object.fromEntries(keys.map(key=>[key,{correct:0,decided:0,brier:0,
  bands:[.5,.6,.7,.8,.9].map((min,index,limits)=>({min,max:limits[index+1]??null,n:0,correct:0,expected:0}))
 }]));
 let matches=0;
 for(const {forecast,winner} of verifiedForecastRows(rows,'cs2')){
  if(!compareCs2Forecast(forecast))continue;
  const primary=forecast.probabilityA,control=forecast.control.probabilityA;
  const probabilities=[primary,control,(primary+control)/2];
  const actual=Number(winner===forecast.a);
  matches++;
  for(const [index,key] of keys.entries()){
   const p=probabilities[index],stat=totals[key];
   stat.brier+=(p-actual)**2;
   if(p===.5)continue;
   const hit=Number(Number(p>.5)===actual);
   const confidence=Math.max(p,1-p);
   const band=stat.bands.find(({max})=>max===null||confidence<max);
   stat.decided++;
   stat.correct+=hit;
   band.n++;
   band.correct+=hit;
   band.expected+=confidence;
  }
 }
 if(matches)for(const stat of Object.values(totals))stat.brier/=matches;
 return {matches,totals};
}

export function compareCs2Live(rows,journal){
 const finished=new Map(verifiedForecastRows(rows,'cs2').filter(({forecast})=>forecast.format==='Bo3')
  .map(row=>[row.forecast.fixtureId,row]));
 const seen=new Set(),stats=new Map();
 for(const event of journal){
  const row=finished.get(event.fixtureId);
  if(event.type!=='live'||!row||event.version!=='series-state-v2'||![1,2].includes(event.mapsPlayed)||
   !Number.isFinite(event.probabilityA)||event.probabilityA<0||event.probabilityA>1||
   !(Date.parse(event.observedAt)>=Date.parse(row.forecast.kickoff))||
   (event.forecastId&&event.forecastId!==row.forecast.id))continue;
  const key=event.fixtureId+':'+event.mapsPlayed;
  if(seen.has(key))continue;
  seen.add(key);
  const stat=stats.get(event.mapsPlayed)??{n:0,live:0,prematch:0};
  const y=Number(row.winner===row.forecast.a);
  stat.n++;
  stat.live+=(event.probabilityA-y)**2;
  stat.prematch+=(row.forecast.probabilityA-y)**2;
  stats.set(event.mapsPlayed,stat);
 }
 return stats;
}

function savedCs2Lines(journal){
 const quotes=new Map();
 const key=p=>JSON.stringify([p.fixtureId,p.game,p.a,p.b,p.format,p.kickoff]);
 const usable=p=>forecastPrice(p)&&p.odds?.length===2&&p.odds.every(odd=>Number.isFinite(odd)&&odd>1);
 for(const {type,record} of journal){
  if(type!=='forecast'||record?.game!=='cs2'||record.probabilityBasis==='map'||!usable(record))continue;
  const match=key(record);
  const candidates=quotes.get(match)??[];
  candidates.push(record);
  quotes.set(match,candidates);
 }
 return forecast=>{
  let quote=usable(forecast)?forecast:null;
  if(!forecast.fixtureId)return quote;
  for(const candidate of quotes.get(key(forecast))??[]){
   if(Date.parse(candidate.createdAt)>Date.parse(forecast.createdAt))continue;
   if(!quote||Date.parse(candidate.oddsObservedAt)>Date.parse(quote.oddsObservedAt))quote=candidate;
  }
  return quote;
 };
}

export function comparePublishedCs2Prices(rows,journal=[]){
 const lineFor=savedCs2Lines(journal);
 const bands=[
  {label:'До 1,50',records:[]},
  {label:'1,50–1,80',records:[]},
  {label:'Выше 1,80',records:[]}
 ];
 const model=[],favorite=[],groups=new Map();
 let settled=0,recovered=0;
 for(const row of rows){
  const {forecast:f,winner,technical}=row;
  const pick=publishedWinnerPick(f);
  if(f?.game!=='cs2'||f.probabilityBasis==='map'||!pick)continue;
  const resolved=!technical&&(winner===f.a||winner===f.b);
  if(resolved)settled++;
  const line=lineFor(f);
  if(!line)continue;
  const price=forecastPrice({...line,pick,probability:f.probability});
  if(!price)continue;
  const actual=resolved?Number(winner===pick):null;
  if(resolved){
   recovered+=Number(line!==f);
   const item={...price,actual};
   bands[price.odds<1.5?0:price.odds<=1.8?1:2].records.push(item);
   const [a,b]=line.odds;
   if(a!==b){
    model.push(item);
    favorite.push({odds:Math.min(a,b),probability:Math.max(a,b)/(a+b),actual:Number(winner===(a<b?f.a:f.b))});
   }
  }
  if(price.odds<1.3||price.odds>1.5)continue;
  const day=moscowDay(f.kickoff);
  if(!day)continue;
  const key=JSON.stringify([day,price.bookmaker]);
  if(!groups.has(key))groups.set(key,[]);
  groups.get(key).push({f,price,actual,technical,teams:[f.a,f.b].map(n=>teamKey('cs2',n))});
 }
 const pairs=[];
 for(const items of groups.values()){
  items.sort((a,b)=>a.f.kickoff.localeCompare(b.f.kickoff)||a.f.fixtureId.localeCompare(b.f.fixtureId));
  const pending=[];
  for(const first of items){
   const index=pending.findIndex(second=>
    Date.parse(first.f.createdAt)<Date.parse(second.f.kickoff)&&
    second.teams.every(team=>!first.teams.includes(team)));
   if(index<0){pending.push(first);continue}
   const [second]=pending.splice(index,1);
   const legs=[second,first];
   pairs.push({legs:legs.map(({f,price})=>({team:f.pick,odds:price.odds})),day:moscowDay(first.f.kickoff),
    odds:first.price.odds*second.price.odds,bookmaker:first.price.bookmaker,
    technical:legs.some(x=>x.technical),
    actual:legs.every(x=>x.actual!==null)?first.actual*second.actual:null});
  }
 }
 const finished=pairs.filter(p=>!p.technical&&p.actual!==null);
 const wins=finished.filter(p=>p.actual===1).length;
 const profit=finished.reduce((sum,p)=>sum+(p.actual?p.odds-1:-1),0);
 const pairStats={priced:finished.length,wins,roi:finished.length?profit/finished.length:null};
 return {settled,recovered,bands:bands.map(({label,records})=>({label,...score(records)})),
  model:score(model),favorite:score(favorite),pairs,pairStats};
}

export function compareCs2Market(rows,journal=[]){
 const lineFor=savedCs2Lines(journal);
 const totals=Object.fromEntries(['primary','control','market'].map(name=>[name,{correct:0,decided:0,brier:0}]));
 const splits={};
 for(const name of ['primary','control']){
  splits[name]={favorite:{n:0,won:0},underdog:{n:0,won:0},even:0,below:0,examples:[]};
 }
 let matches=0,recovered=0;
 for(const {forecast,winner} of verifiedForecastRows(rows,'cs2')){
  const pair=compareCs2Forecast(forecast);
  if(!pair)continue;
  const quote=lineFor(forecast);
  if(!quote)continue;
  const [a,b]=quote.odds;
  recovered+=Number(quote!==forecast);
  const actual=Number(winner===forecast.a);
  const probabilities={primary:forecast.probabilityA,control:forecast.control.probabilityA,market:(1/a)/(1/a+1/b)};
  matches++;
  for(const [name,choice] of [['primary',pair.primary],['control',pair.reference]]){
   const split=splits[name];
   if(choice.probability<publishedChoiceThreshold){split.below++;continue}
   if(a===b){split.even++;continue}
   const favorite=a<b?forecast.a:forecast.b;
   const against=choice.team!==favorite;
   const bucket=against?split.underdog:split.favorite;
   bucket.n++;
   bucket.won+=Number(choice.team===winner);
   if(against)split.examples.push({kickoff:forecast.kickoff,team:choice.team,favorite,winner,
    odds:Math.max(a,b),source:quote.oddsSource,observedAt:quote.oddsObservedAt});
  }
  for(const [name,p] of Object.entries(probabilities)){
   const stat=totals[name];
   stat.decided+=Number(p!==.5);
   stat.correct+=Number(p!==.5&&Number(p>.5)===actual);
   stat.brier+=(p-actual)**2;
  }
 }
 if(matches)for(const stat of Object.values(totals))stat.brier/=matches;
 return {matches,recovered,totals,splits};
}

export const cs2ConfidenceThreshold=.70;

export function cs2ConfidenceBenchmark(research){
 const winner=research?.games?.cs2?.winner;
 const test=winner?.models?.[winner.selected]?.confidence?.[String(cs2ConfidenceThreshold)];
 if(research?.version&&winner?.approved&&test?.count>0){
  return {...test,model:winner.selected+'@'+research.version};
 }
 return null;
}

export function qualifiesForCs2Shortlist(forecast,benchmark){
 return Boolean(benchmark&&forecast?.game==='cs2'&&forecast.model===benchmark.model&&
  Number.isFinite(forecast.probability)&&forecast.probability>=cs2ConfidenceThreshold&&forecast.probability<=1);
}

export function qualifiesForPricedCs2Shortlist(forecast,benchmark,now){
 if(!qualifiesForCs2Shortlist(forecast,benchmark)||Date.parse(forecast.kickoff)<=now)return false;
 const price=forecastPrice(forecast);
 if(!price)return false;
 const age=now-Date.parse(price.observedAt);
 return age>=0&&age<45*60000&&price.expectedReturn>0;
}

export function confidenceBreakdown(rows){
 const bands=[
  {min:.5,max:.55,settled:0,won:0,expectedWins:0},
  {min:.55,max:.65,settled:0,won:0,expectedWins:0},
  {min:.65,max:cs2ConfidenceThreshold,settled:0,won:0,expectedWins:0},
  {min:cs2ConfidenceThreshold,max:null,settled:0,won:0,expectedWins:0}
 ];
 for(const {forecast,actual,technical} of rows){
  const p=forecast?.probability;
  if(technical||(actual!==0&&actual!==1)||!Number.isFinite(p)||p<.5||p>1)continue;
  const band=bands.find(({max})=>max===null||p<max);
  band.settled++;
  band.won+=actual;
  band.expectedWins+=p;
 }
 return bands;
}

export function reviewPeriod(day, days) {
 if(!/^\d{4}-\d{2}-\d{2}$/.test(day)||![1,2,7,14,30,90].includes(days))throw Error('Invalid review period');
 return new Date(Date.parse(day+'T00:00:00Z')-(days-1)*86400000).toISOString().slice(0,10);
}

export function totalTally(rows) {
 const forecasts=rows.filter(row=>row.totalSaved);
 const resolved=forecasts.filter(row=>typeof row.totalActual==='boolean');
 const decisive=resolved.filter(row=>row.total.over!==.5);
 const technical=forecasts.filter(row=>row.technical).length;
 return {total:forecasts.length,resolved:resolved.length,decisive:decisive.length,technical,pending:forecasts.length-resolved.length-technical,
  correct:decisive.filter(row=>(row.total.over>.5)===row.totalActual).length,
  brier:resolved.length?resolved.reduce((sum,row)=>sum+(row.total.over-Number(row.totalActual))**2,0)/resolved.length:null};
}

export function errorReview(rows) {
 const misses=rows.filter(row=>row.actual===0);
 return {misses:misses.length, confident:misses.filter(row=>row.forecast.probability>=.65).length,
  disagreement:misses.filter(row=>row.error?.disagreement===true).length,
  latest:misses.sort((a,b)=>Date.parse(b.forecast.kickoff)-Date.parse(a.forecast.kickoff)).slice(0,12)};
}

export function compareJournalWinners(rows) {
 const audited=rows.filter(row=>row.winner&&row.forecast?.research?.probabilities);
 const buckets=new Map();
 for(const {forecast,winner} of audited){
  const actual=Number(winner===forecast.a);
  for(const [name,p] of Object.entries(forecast.research.probabilities)){
   if(name==='equalChance'||!Number.isFinite(p))continue;
   const bucket=buckets.get(name)??{settled:0,decided:0,correct:0,brier:0};
   bucket.settled++;
   if(p!==.5){
    bucket.decided++;
    if(Number(p>.5)===actual)bucket.correct++;
   }
   bucket.brier+=(p-actual)**2;
   buckets.set(name,bucket);
  }
 }
 return [...buckets].map(([name,result])=>({name,...result,brier:result.brier/result.settled}));
}

export function todayWatchlist(rows,now){
 return rows.filter(({event,forecast,winner,technical})=>event.game==='cs2'&&
  event.status==='upcoming'&&!winner&&!technical&&Date.parse(event.date)>now&&
  (!forecast||Date.parse(forecast.kickoff)>now))
  .map(({event,forecast})=>({event,pair:compareCs2Forecast(forecast),pick:publishedWinnerPick(forecast),recorded:Boolean(forecast)}))
  .sort((a,b)=>Number(b.pair?.group==='agreement')-Number(a.pair?.group==='agreement')||
   Number(Boolean(b.pick))-Number(Boolean(a.pick))||
   Date.parse(a.event.date)-Date.parse(b.event.date));
}

// A replay executes at each journal timestamp, while the quoted price is fresh.
export function replayDailySelection({journal,rows,from,day,game='all',format='all',source='all',now}){
 const outcomes=new Map(rows.filter(row=>row.forecast).map(row=>[row.forecast.fixtureId,row]));
 const starts=new Map();
 const finals=new Map();
 const candidates=[];
 const seenEvents=new Map();
 for(const entry of journal){
  if(['settlement','technical-result'].includes(entry.type)&&Date.parse(entry.checkedAt)<=now){
   const id=entry.fixtureId??entry.forecastId?.split('@')[0];
   if(id)finals.set(id,entry);
  }
 }
 for(const {record:p,type} of journal){
  if(type!=='forecast'||!p?.fixtureId)continue;
  const start=Date.parse(p.kickoff);
  if(Number.isFinite(start))starts.set(p.fixtureId,Math.min(start,starts.get(p.fixtureId)??Infinity));
 }
 for(const {record:p,type} of journal){
  if(type!=='forecast'||!p?.fixtureId||!publishedWinnerPick(p)||p.probabilityBasis==='map'||
   (game!=='all'&&p.game!==game)||(format!=='all'&&p.format!==format))continue;
  const date=moscowDay(p.kickoff);
  if(!date||date<from||date>day)continue;
  const at=Date.parse(p.createdAt);
  const price=forecastPrice(p);
  const kickoff=starts.get(p.fixtureId);
  if(!(at<=now&&at<kickoff)||!price||(source==='pari'&&price.bookmaker!=='PARI')||at-Date.parse(price.observedAt)>=45*60000)continue;
  const matchKey=JSON.stringify([p.game,p.format,date,kickoff,[p.a,p.b].map(team=>team.toLowerCase()).sort()]);
  const match=seenEvents.get(matchKey)??p.fixtureId;
  seenEvents.set(matchKey,match);
  candidates.push({p,price,at,date,match});
 }
 candidates.sort((a,b)=>a.at-b.at||b.price.expectedReturn-a.price.expectedReturn||a.p.fixtureId.localeCompare(b.p.fixtureId));
 function select(limit,minReturn){
  const visited=new Set(),daily=new Map(),picks=[];
  for(const {p,price,date,match,at} of candidates){
   if(visited.has(match)||(daily.get(date)??0)>=limit||price.expectedReturn<minReturn)continue;
   visited.add(match);daily.set(date,(daily.get(date)??0)+1);
   const result=outcomes.get(p.fixtureId), final=finals.get(p.fixtureId);
   const decision={day:date,id:p.fixtureId,team:p.pick,a:p.a,b:p.b,at,kickoff:p.kickoff,probability:p.probability,odds:price.odds,expectedReturn:price.expectedReturn,bookmaker:price.bookmaker};
   if(result?.technical){picks.push({...decision,state:'void'});continue}
   if(!result?.winner){picks.push({...decision,state:'pending'});continue}
   const win=result.winner===p.pick;
   picks.push({...decision,state:win?'won':'lost',profit:win?price.odds-1:-1,settledAt:Date.parse(final?.checkedAt)});
  }
  let pnl=0,peak=0,drawdown=0,streak=0,maxStreak=0;
  const closed=picks.filter(x=>Number.isFinite(x.profit));
  // Group equally timed confirmations so a batch has one equity point.
  const batches=new Map();
  for(const pick of closed){
   if(!Number.isFinite(pick.settledAt))continue;
   batches.set(pick.settledAt,(batches.get(pick.settledAt)??0)+pick.profit);
  }
  for(const [,profit] of [...batches].sort((a,b)=>a[0]-b[0])){
   pnl+=profit;peak=Math.max(pnl,peak);drawdown=Math.max(drawdown,peak-pnl);
  }
  for(const {state} of picks){
   if(state==='void')continue;
   streak=state==='lost'?streak+1:0;maxStreak=Math.max(maxStreak,streak);
  }
  const profit=closed.reduce((sum,x)=>sum+x.profit,0);
  return {picks,closed:closed.length,won:closed.filter(x=>x.state==='won').length,
   pending:picks.filter(x=>x.state==='pending').length,voids:picks.filter(x=>x.state==='void').length,
   profit,roi:closed.length?profit/closed.length:null,drawdown:batches.size&&closed.every(x=>Number.isFinite(x.settledAt))?drawdown:null,maxStreak};
 }
 return {covered:new Set(candidates.map(x=>x.match)).size,baseline:select(Infinity,-Infinity),
  scenarios:[0,.01,.03,.05].map(threshold=>({threshold,one:select(1,threshold),two:select(2,threshold)}))};
}

// Screenshot quotes are reference prices, kept separate from the automated replay.
export function pariScreenshotSelections({quotes,journal,rows,day,now,minReturn}){
 const saved=new Map();
 const settled=new Map(rows.filter(row=>row.forecast).map(row=>[row.forecast.fixtureId,row]));
 const decisions=new Map();
 for(const {type,record} of journal){
  if(type!=='forecast'||!record?.fixtureId||record.probabilityBasis==='map')continue;
  const list=saved.get(record.fixtureId)??[];
  list.push(record);
  saved.set(record.fixtureId,list);
 }
 for(const quote of quotes){
  const {fixtureId,kickoff,observedAt,odds}=quote;
  const at=Date.parse(observedAt),start=Date.parse(kickoff);
  if(!fixtureId||moscowDay(kickoff)!==day||moscowDay(observedAt)!==day||
   !(at<=now&&at<start)||odds?.length!==2||!odds.every(price=>Number.isFinite(price)&&price>1))continue;
  const records=saved.get(fixtureId)??[];
  if(records.some(record=>Date.parse(record.kickoff)<=at))continue;
  const forecast=records.reduce((latest,record)=>{
   const created=Date.parse(record.createdAt);
   return record.kickoff===kickoff&&created<=at&&(!latest||created>Date.parse(latest.createdAt))?record:latest;
  },null);
  const pick=publishedWinnerPick(forecast);
  if(!pick)continue;
  const price=odds[pick===forecast.a?0:1];
  const expectedReturn=forecast.probability*price-1;
  if(decisions.get(fixtureId)?.at>=at)continue;
  const result=settled.get(fixtureId);
  const state=result?.technical?'void':!result?.winner?'pending':result.winner===pick?'won':'lost';
  decisions.set(fixtureId,{id:fixtureId,a:forecast.a,b:forecast.b,team:pick,kickoff,
   at,odds:price,probability:forecast.probability,expectedReturn,state,screenshot:true});
 }
 return [...decisions.values()].filter(pick=>pick.expectedReturn>=minReturn)
  .sort((a,b)=>b.expectedReturn-a.expectedReturn||a.id.localeCompare(b.id));
}
