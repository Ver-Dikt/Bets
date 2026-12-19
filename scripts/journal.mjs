import {applyLearning} from '../src/cs2-learning.mjs';
import {readFile} from 'node:fs/promises';
import {analyzeFixture} from '../src/analysis.mjs';
import {reconcilePaper,verifiedMapCount} from '../src/settlement.mjs';
import {matchCsResults} from '../src/cs-results.mjs';
import {matchDotaResults} from '../src/dota-series.mjs';
import {seriesChance,seriesUpdate,forecastTotal} from '../src/live.mjs';
import {appendJournal, verifyJournal} from './journal-integrity.mjs';
import {isFixedPrematchWindow,hasConfirmedCs2Format,publishedWinnerPick} from '../src/daily.mjs';
import {challengerForecast,challengerVersion} from '../src/research-challenger.mjs';

export function adjustOpponents(p,gap,weight){
  if(!(p>0&&p<1)||!Number.isFinite(gap))return p;
  return 1/(1+Math.exp(-(Math.log(p/(1-p))+weight*gap)));
}

const sameBand=(a,b)=>Math.abs(a-b)<.005&&(a>=.5)===(b>=.5)&&
 [.55,.70].every(t=>(Math.max(a,1-a)>=t)===(Math.max(b,1-b)>=t));
export function updateJournal(before, fixtures, history, series, recordedAt, maps={},report={},research=new Map(),reviewed=[],learning=null) {
  verifyJournal(before);
  const time=Date.parse(recordedAt);
  const received=fixture=>time>=Date.parse(fixture.fetchedAt)&&time-Date.parse(fixture.fetchedAt)<5*60000;
  const events=[...before.events];
  const forecasts=new Map(events.filter(item=>item.type==='forecast').map(item=>[item.record.fixtureId,item.record]));
  const settled=new Set(events.filter(item=>item.type==='settlement').map(item=>item.fixtureId));
  const technical=new Set(events.filter(item=>item.type==='technical-result').map(item=>item.fixtureId));
  const gaps=new Set(events.filter(item=>item.type==='skip').map(item=>item.fixtureId));
  const live=new Map(events.filter(item=>item.type==='live').map(item=>[item.fixtureId,item]));
  for(const fixture of fixtures){
    if(settled.has(fixture.id)||technical.has(fixture.id))continue;
    if(fixture.status!=='upcoming'||Date.parse(fixture.date)<=time||!received(fixture))continue;
    const previous=forecasts.get(fixture.id);
    const rosters=fixture.rosters?.map(roster=>roster?.players.map(player=>player.id).sort().join(':'));
    const sameFixture=previous&&previous.a===fixture.a&&previous.b===fixture.b&&
      previous.kickoff===fixture.date&&previous.format===fixture.format;
    const sameInputs=sameFixture&&previous.rosters?.join(',')===rosters?.join(',');
    const challenger=research.get(fixture.id);
    const sameVersion=previous?.research?.version===challenger?.version;
    const quote=[fixture.pari,fixture.bookPrice].find(line=>['feed','capture'].includes(line?.mode)&&
      Date.parse(line.observedAt)<=time&&Date.parse(line.freshUntil)>time&&time<Date.parse(line.date)&&
      Array.isArray(line.odds)&&line.odds.length===2&&line.odds.every(odd=>Number.isFinite(odd)&&odd>1));
    const bookmaker=quote?.bookmaker??'PARI';
    const observed=Date.parse(quote?.observedAt);
    const priced=Boolean(quote);
    // A missing feed update does not erase the last observed line for the same fixture.
    const retainPrice=fixture.game==='cs2'&&sameFixture&&previous.oddsSource&&previous.odds?.length===2&&
      previous.odds.every(odd=>Number.isFinite(odd)&&odd>1)&&
      Date.parse(previous.oddsObservedAt)<=Date.parse(previous.createdAt)&&Date.parse(previous.createdAt)<time;
    const updatedPrice=priced&&(!retainPrice||observed>=Date.parse(previous.oddsObservedAt))&&(!previous?.oddsObservedAt||bookmaker!==previous.oddsSource||
      (observed>Date.parse(previous.oddsObservedAt)&&(observed-Date.parse(previous.oddsObservedAt)>=45*60000||
       quote.odds.some((price,i)=>price!==previous.odds?.[i]))));
    const savedPrice=retainPrice&&(!priced||Date.parse(previous.oddsObservedAt)>observed)
      ?{odds:previous.odds,oddsObservedAt:previous.oddsObservedAt,oddsSource:previous.oddsSource,oddsProvider:previous.oddsProvider}
      :{odds:quote?.odds??null,oddsObservedAt:quote?.observedAt,oddsSource:priced?bookmaker:undefined,oddsProvider:quote?.provider};
    const scouting=Date.parse(fixture.scouting?.observedAt)<=time?fixture.scouting:null;
    const lineupKey=data=>JSON.stringify([data?.teams,data?.veto]);
    const prestart=Date.parse(fixture.date)-time<=45*60000&&Date.parse(fixture.date)-Date.parse(previous?.createdAt)>45*60000;
    const fixedCapture=fixture.game==='cs2'&&hasConfirmedCs2Format(fixture.format)&&
      isFixedPrematchWindow(fixture.date,recordedAt)&&(!sameFixture||!isFixedPrematchWindow(fixture.date,previous?.createdAt));
    const shadowCapture=fixture.game==='cs2'&&hasConfirmedCs2Format(fixture.format)&&
      challenger?.approved&&challenger.selected==='lightGBM'&&
      Number.isFinite(challenger.probabilities?.lightGBM)&&(!sameFixture||previous.challenger?.version!==challengerVersion);
    const changedEvidence=fixedCapture||shadowCapture||previous?.regime!=="maps-v2"||previous?.learning?.cutoff!==((learning&&Object.values(learning.models).some(m=>m.enabled))?learning.cutoff:undefined)||prestart||lineupKey(scouting)!==lineupKey(previous?.scouting)||
      previous?.research?.evidence?.opponentGap!==challenger?.evidence?.opponentGap||
      previous?.evidence?.map?.probabilityA!==(maps[fixture.id]?.seriesProbabilityA??undefined)||
      JSON.stringify(previous?.profileEvidence?.map(r=>r?.players.map(p=>p.metric)))!==JSON.stringify(fixture.rosters?.map(r=>r?.players.map(p=>p.metric)));
    if(sameInputs&&sameVersion&&!updatedPrice&&!changedEvidence&&time-Date.parse(previous.createdAt)<20*60000)continue;
    const forecast=analyzeFixture(fixture,history,'','',time,maps[fixture.id],report[fixture.game]?.calibration);
    if(forecast.status!=='ok'||forecast.probabilityBasis==='map'){
      if(!gaps.has(fixture.id)){
        events.push({type:'skip',fixtureId:fixture.id,a:fixture.a,b:fixture.b,
          game:fixture.game,kickoff:fixture.date,recordedAt,source:fixture.source,format:fixture.format,tournament:fixture.tournament,reason:forecast.status==='ok'?'unknown-series-format':forecast.status});
        gaps.add(fixture.id);
      }
      continue;
    }
    const control=forecast.result;
    const candidate=challenger?.approved&&Number.isFinite(challenger.probabilities[challenger.selected]);
    const incomingGap=fixture.game==='cs2'&&candidate&&challenger.selected==='lightGBM'?challenger.evidence?.opponentGap:null;
    const incomingA=candidate?adjustOpponents(challenger.probabilities[challenger.selected],incomingGap,.15):null;
    const previousPick=publishedWinnerPick(previous);
    // A feed/model becoming available isn't new evidence that justifies reversing a published pick.
    // Once held, do not release the guard just because the fallback confidence dips.
    const holdFallback=sameFixture&&fixture.game==='cs2'&&hasConfirmedCs2Format(fixture.format)&&
      (previous.modelSwitchHeld===true||
       (candidate&&previous.model===control.model&&previousPick&&
        previousPick!==(incomingA>=.5?fixture.a:fixture.b)));
    const selected=candidate&&!holdFallback;
    const base=selected?challenger.probabilities[challenger.selected]:control.pa;
    const gap=selected&&fixture.game==='cs2'&&challenger.selected==='lightGBM'?challenger.evidence?.opponentGap:null;
    const pa=adjustOpponents(base,gap,.15);
    const controlA=adjustOpponents(control.pa,gap,.65);
    const adjustment=Number.isFinite(gap)?{version:'opponents-v1',gap,primary:base,control:control.pa}:undefined;
    const model=selected?challenger.selected+'@'+challenger.version:control.model;
    const probabilityBasis=selected?'series':forecast.probabilityBasis;
    const pick=pa>=.5?fixture.a:fixture.b;
    let record={regime:"maps-v2",id:fixture.id+'@'+recordedAt,fixtureId:fixture.id,game:fixture.game,
      a:fixture.a,b:fixture.b,pick,probability:Math.max(pa,1-pa),probabilityA:pa,mapProbability:selected?null:control.factorProbability,probabilityBasis,
      rosters,format:fixture.format,tournament:fixture.tournament,kickoff:fixture.date,createdAt:recordedAt,model,actual:null,
      source:fixture.source, sourceUrl:fixture.sourceUrl, modelSwitchHeld:holdFallback?true:undefined, providerIds:fixture.providerIds, research:challenger,
      control:challenger?{probabilityA:controlA,model:control.model}:undefined,
      adjustment,scouting:scouting??undefined,
      profileEvidence:fixture.rosters?.map(profile=>profile&&Date.parse(profile.observedAt)<=time?profile:null),
      evidence:{historyA:forecast.comparisons.a.count,historyB:forecast.comparisons.b.count,
      map:forecast.mapContribution,roster:forecast.rosterContribution},reasons:forecast.reasons,calibrationDelta:forecast.calibrationDelta,
      ...savedPrice};
    record=applyLearning(record,learning);
    if(previous?.regime===record.regime&&previous?.learning?.cutoff===record.learning?.cutoff&&sameInputs&&sameVersion&&!updatedPrice&&!prestart&&!fixedCapture&&!shadowCapture&&previous.model===record.model&&
       previous.adjustment?.version===adjustment?.version&&lineupKey(previous.scouting)===lineupKey(scouting)&&
       JSON.stringify(previous.evidence?.map)===JSON.stringify(record.evidence.map)&&
       JSON.stringify(previous.evidence?.roster)===JSON.stringify(record.evidence.roster)&&
       sameBand(previous.probabilityA,record.probabilityA)&&(!challenger||sameBand(previous.control?.probabilityA,record.control.probabilityA)))continue;
    const candidateTotal=challenger?.total;
    const over=candidateTotal?.approved?candidateTotal.probabilities[candidateTotal.selected]:null;
    const total=Number.isFinite(over)?{line:candidateTotal.line,over,under:1-over,model:candidateTotal.selected,validated:true}
      :forecastTotal({...record,probabilityA:control.pa,mapProbability:control.factorProbability,probabilityBasis:forecast.probabilityBasis});
    if(total)record.total={...total,model:total.model??'legacy-independent-maps',validated:total.validated??false};
    const shadow=challengerForecast(record);
    if(shadow)record.challenger=shadow;
    forecasts.set(fixture.id,record);
    events.push({type:'forecast',record});
  }
  const finished=series.filter(row=>row.status==='finished');
  const all=[...forecasts.values()].filter(record=>record.probabilityBasis!=='map');
  const needsLink=all.filter(record=>!finished.some(row=>row.id===record.fixtureId));
  const completed=[...history,...finished,...matchCsResults(needsLink,history),...matchDotaResults(needsLink,history),...reviewed];
  // A manually verified forfeit can supersede an automatic score, not rewrite it.
  // Validate reviewed entries in isolation (conflicting reviews still fail closed).
  const eligible=all.filter(p=>!technical.has(p.fixtureId));
  const overrides=reconcilePaper(eligible,reviewed.filter(r=>r.manualTechnical===true),recordedAt)
    .records.filter(r=>r.technical);
  const overridden=new Set(overrides.map(r=>r.fixtureId));
  const result=reconcilePaper(eligible.filter(r=>!overridden.has(r.fixtureId)),completed,recordedAt);
  result.records.unshift(...overrides);
  for(const record of result.records){
    if(record.technical){
      technical.add(record.fixtureId);
      events.push({type:'technical-result',forecastId:record.id,fixtureId:record.fixtureId,
        checkedAt:record.checkedAt,verifiedMatchId:record.sourceMatchId,source:record.resolvedFrom,sourceUrl:record.sourceUrl});
      continue;
    }
    if(record.actual===null||settled.has(record.fixtureId))continue;
    events.push({type:'settlement',forecastId:record.id,fixtureId:record.fixtureId,result:record.actual,checkedAt:record.checkedAt,
      verifiedMatchId:record.sourceMatchId??record.verifiedMatchId,source:record.resolvedFrom,sourceUrl:record.sourceUrl,
      error:record.actual===0?{kind:'upset',brier:record.probability**2,knownFactors:(record.reasons??[]).map(reason=>reason.name),
        disagreement:record.control?((record.control.probabilityA>=.5)!==(record.probabilityA>=.5)):null,
        hypothesis:'Причина промаха пока неизвестна.'}:null});
  }
  const scores=new Set(events.filter(item=>item.type==='series-score').map(item=>item.forecastId));
  const byId=new Map(completed.map(row=>[row.id,row]));
  const scoreCandidates=all.filter(p=>!technical.has(p.fixtureId)&&!scores.has(p.id)&&['Bo3','Bo5'].includes(p.format));
  for(const p of reconcilePaper(scoreCandidates,completed,recordedAt).records){
    if(p.actual===null)continue;
    const match=byId.get(p.verifiedMatchId);
    const maps=match?.format===p.format?verifiedMapCount(match):null;
    if(maps===null)continue;
    events.push({type:'series-score',fixtureId:p.fixtureId,forecastId:p.id,format:p.format,maps,
      checkedAt:recordedAt,source:match.source});
  }
  for(const fixture of fixtures){
    if(fixture.status!=='live'||!fixture.score||!received(fixture))continue;
    const base=forecasts.get(fixture.id);
    if(!base||base.a!==fixture.a||base.b!==fixture.b||base.format!==fixture.format)continue;
    const pa=base.probabilityBasis==='series-projected'&&Number.isFinite(base.mapProbability)
      ? seriesChance(base.mapProbability,base.format,fixture.score)
      : seriesUpdate(base.probabilityA,base.format,fixture.score);
    const mapsPlayed=fixture.score.reduce((sum,n)=>sum+n,0);
    const previous=live.get(fixture.id), previousMaps=previous?.mapsPlayed??previous?.score?.reduce((sum,n)=>sum+n,0);
    if(pa===null||(previousMaps!=null&&mapsPlayed<=previousMaps))continue;
    events.push({type:'live',fixtureId:fixture.id,observedAt:recordedAt,source:fixture.source,
      mapsPlayed,score:fixture.score,forecastId:base.id,probabilityA:pa,version:'series-state-v2'});
  }
  return appendJournal(before,events.slice(before.events.length));
}

export const readJournal=async file=>{
  try{return verifyJournal(JSON.parse(await readFile(file,'utf8')))}catch(error){
    if(error.code!=='ENOENT')throw error;
    return {schemaVersion:1,events:[]};
  }
};
