import {completedToday,todaysSchedule,compareScheduleStart,compareCs2Market,compareCs2Blend,compareCs2Live,todayWatchlist,newestSchedule,losingStreaks} from '../src/daily.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import {dailyRows,tally,totalTally,confidenceBreakdown,cs2ConfidenceBenchmark,qualifiesForCs2Shortlist,verifiedForecastRows,
 forecastPrice,pricedResults,qualifiesForPricedCs2Shortlist,inPlayFixtures,publishedWinnerPick,hasPublishedTotalPick,compareCs2Forecast,cs2ComparisonResults,cs2ReservePick,cs2CoverageResults,replayDailySelection,pariScreenshotSelections} from '../src/daily.mjs';

test('market comparison uses the same completed matches and rejects post-start quotes',()=>{
 const forecast={game:'cs2',a:'A',b:'B',pick:'A',probability:.7,probabilityA:.7,control:{probabilityA:.4},
  model:'lightGBM@v1',research:{approved:true,selected:'lightGBM',version:'v1'},odds:[2,2],oddsSource:'PARI',
  oddsObservedAt:'2026-12-02T09:00:00Z',createdAt:'2026-12-02T09:10:00Z',kickoff:'2026-12-02T10:00:00Z'};
 const row={forecast,winner:'A',actual:1};
 const result=compareCs2Market([row,{...row,forecast:{...forecast,oddsObservedAt:'2026-12-02T10:01:00Z'}}]);
 assert.equal(result.matches,1);
 assert.equal(result.totals.primary.correct,1);
 assert.equal(result.totals.control.correct,0);
 assert.deepEqual(result.totals.market,{correct:0,decided:0,brier:.25});
 const current={...row,forecast:{...forecast,fixtureId:'bo3-1',odds:null,createdAt:'2026-12-02T09:30:00Z'}};
 const earlier={...forecast,fixtureId:'bo3-1',odds:[1.5,3]};
 const events=[{type:'forecast',record:earlier},
  {type:'forecast',record:{...earlier,kickoff:'2026-12-02T11:00:00Z',odds:[3,1.5],oddsObservedAt:'2026-12-02T09:20:00Z',createdAt:'2026-12-02T09:21:00Z'}},
  {type:'forecast',record:{...earlier,odds:[3,1.5],oddsObservedAt:'2026-12-02T09:40:00Z',createdAt:'2026-12-02T09:41:00Z'}}];
 const recovered=compareCs2Market([current],events);
 assert.equal(recovered.recovered,1);
 assert.equal(recovered.totals.market.correct,1);
});

test('the published picks exclude near-equal winners and weak or exploratory totals',()=>{
 assert.equal(publishedWinnerPick({pick:'DENDELE',probability:.5276}),null);
 assert.equal(publishedWinnerPick({pick:'FlyQuest',probability:.67475}),'FlyQuest');
 assert.equal(publishedWinnerPick({pick:'A',probability:.55}),'A');
 assert.equal(publishedWinnerPick({pick:'A',probability:1.1}),null);
 assert.equal(hasPublishedTotalPick({validated:false,over:.43}),false);
 assert.equal(hasPublishedTotalPick({validated:true,over:.4999}),false);
 assert.equal(hasPublishedTotalPick({validated:true,over:.45}),true);
 assert.equal(hasPublishedTotalPick({validated:true,over:.55}),true);
});

test('CS2 model comparison uses the saved control on the same completed matches',()=>{
 const research={selected:'lightGBM',version:'v1',approved:true};
 const base={game:'cs2',a:'A',b:'B',model:'lightGBM@v1',research,pick:'A',probabilityA:.76};
 const forecast=probabilityA=>({...base,control:{probabilityA}});
 const row=(probabilityA,winner='A')=>({forecast:forecast(probabilityA),winner,actual:Number(winner==='A')});
 assert.equal(compareCs2Forecast(forecast(.55)).group,'agreement');
 assert.equal(compareCs2Forecast(forecast(.54)).group,'weak');
 assert.equal(compareCs2Forecast(forecast(.46)).group,'different');
 assert.deepEqual(compareCs2Forecast(forecast(.5)).reference,{team:null,probability:.5});
 assert.equal(compareCs2Forecast(forecast(1.1)),null);
 assert.equal(compareCs2Forecast({...forecast(.7),model:'legacy'}),null);
 const summary=cs2ComparisonResults([
  row(.74),row(.53,'B'),row(.43,'B'),row(.5),
  {...row(.8),technical:true},{...row(.8),winner:null,actual:null},
  {...row(.8),forecast:{...forecast(.8),game:'dota'}}
 ]);
 assert.deepEqual([...summary].map(([key,{matches,primaryWins,referenceWins}])=>[key,{matches,primaryWins,referenceWins}]),[
  ['agreement',{matches:1,primaryWins:1,referenceWins:1}],
  ['weak',{matches:2,primaryWins:1,referenceWins:0}],
  ['different',{matches:1,primaryWins:0,referenceWins:1}]
 ]);
 assert.ok(Math.abs(summary.get('agreement').primaryError-.0576)<1e-12);
 assert.ok(Math.abs(summary.get('different').referenceError-.1849)<1e-12);
});

test('the CS2 reserve fills abstentions without replacing or double-counting primary picks',()=>{
 const base={game:'cs2',a:'A',b:'B',model:'lightGBM@v1',
  research:{selected:'lightGBM',version:'v1',approved:true},pick:'A'};
 const strong={...base,probability:.62,probabilityA:.62,control:{probabilityA:.40}};
 const weak={...base,probability:.53,probabilityA:.53,control:{probabilityA:.40}};
 assert.equal(cs2ReservePick(strong),null);
 assert.deepEqual(cs2ReservePick(weak),{team:'B',probability:.60});
 assert.equal(cs2ReservePick({...weak,control:{probabilityA:.49}}),null);
 assert.equal(cs2ReservePick({...weak,game:'dota'}),null);
 const rows=[
  {forecast:strong,winner:'A',actual:1},
  {forecast:weak,winner:'B',actual:0},
  {forecast:weak,winner:'A',actual:1},
  {forecast:weak,winner:'A',actual:1,technical:true}
 ];
 const {primary,reserve,expanded,matches,conflicts}=cs2CoverageResults(rows);
 assert.equal(matches,3);
 assert.deepEqual([primary.won,primary.total,reserve.won,reserve.total],[1,1,1,2]);
 assert.deepEqual(expanded,{total:3,won:2});
 assert.equal(conflicts.total,2);
 assert.equal(conflicts.won,1);
});

test('live listings keep saved forecasts through a delayed start or a fixture feed gap',()=>{
 const now=Date.parse('2026-11-25T09:42:00Z');
 const event={a:'A',b:'B',game:'cs2',format:'Bo3',date:'2026-11-25T08:00:00Z',status:'live',fetchedAt:'2026-11-25T09:41:00Z'};
 const record={a:event.a,b:event.b,game:event.game,format:event.format,pick:'A',kickoff:event.date,createdAt:'2026-11-25T07:50:00Z'};
 const eventAt=(id,fields={})=>({...event,id,...fields});
 const forecast=(fixtureId,fields={})=>({type:'forecast',record:{...record,id:fixtureId+'@v1',fixtureId,...fields}});
 const rows=inPlayFixtures([
  eventAt('bo3-10',{date:'2026-11-25T08:15:00Z',liveScore:[1,0]}),
  eventAt('bo3-11',{fetchedAt:'2026-11-25T08:55:00Z'}),
  eventAt('bo3-12'),eventAt('bo3-13'),
  eventAt('bo3-14',{date:'2026-11-25T10:00:00Z',status:'upcoming'})
 ],[
  forecast('bo3-10'),forecast('bo3-13'),forecast('bo3-15'),
  forecast('bo3-16',{kickoff:'2026-11-24T23:00:00Z',createdAt:'2026-11-24T22:30:00Z'}),
  forecast('bo3-17',{createdAt:'2026-11-25T08:30:00Z'}),
  {type:'settlement',fixtureId:'bo3-12',forecastId:'bo3-12@v1',result:1}
 ],[
  {id:'cs-13',discipline:'cs2',kind:'series',a:'A',b:'B',winner:'A',date:event.date,finishedAt:'2026-11-25T09:30:00Z'}
 ],now);
 assert.deepEqual(rows.map(({id,confirmed,forecastKickoff})=>[id,confirmed,forecastKickoff]),[
  ['bo3-10',true,event.date],['bo3-11',false,null],['bo3-15',false,event.date]
 ]);
 assert.deepEqual(rows[0].liveScore,[1,0]);
});

test('daily totals use one pre-match prediction per fixture and preserve the PARI subset',()=>{
 const now=Date.parse('2026-11-24T07:05:00Z'), date='2026-11-24T06:00:00Z';
 const event={id:'bo3-133418',a:'PARIVISION',b:'DENDELE',date,game:'cs2'};
 const base={fixtureId:event.id,a:event.a,b:event.b,kickoff:date,game:event.game};
 const journal=[
  {type:'forecast',record:{...base,id:'first',pick:event.a,createdAt:'2026-11-24T05:00:00Z'}},
  {type:'forecast',record:{...base,id:'latest',pick:event.b,createdAt:'2026-11-24T05:55:00Z'}},
  {type:'forecast',record:{...base,id:'too-late',pick:event.a,createdAt:'2026-11-24T06:05:00Z'}}
 ];
 const rows=dailyRows({day:'2026-11-24',fixtures:[],journal,now,
  brief:{fixtures:[{...event,publicPrice:{odds:[1.58,2.38]}}]},
  matches:[{...event,id:'cs-133418',discipline:'cs2',winner:event.a,finishedAt:'2026-11-24T06:45:00Z'}]});
 assert.equal(rows.length,1);
 assert.equal(rows[0].forecast.id,'latest');
 assert.deepEqual(rows[0].price.odds,[1.58,2.38]);
 assert.deepEqual(tally(rows),{total:1,won:0,lost:1,upcoming:0,pending:0});
 assert.deepEqual(tally(rows,row=>row.musPick),{total:1,won:1,lost:0,upcoming:0,pending:0});
});

test('daily report omits an unresolved copy of a verified series and keeps unrelated matches',()=>{
 const kickoff='2026-12-05T11:00:00Z';
 const base={game:'cs2',a:'G2',b:'Spirit',pick:'G2',kickoff,createdAt:'2026-12-05T09:00:00Z',format:'Bo3'};
 const record=(fixtureId,fields={})=>({type:'forecast',record:{...base,fixtureId,id:fixtureId+'@before',...fields}});
 const resolved=record('bo3-134457',{tournament:'PGL Major Singapore 2026'});
 const journal=[resolved,record('agenda-cs2-1817165',{a:'Spirit',b:'G2',tournament:'PGL Major'}),
  record('agenda-cs2-different',{tournament:'Another tournament'}),
  record('agenda-cs2-later',{tournament:'PGL Major',kickoff:'2026-12-05T17:00:00Z'}),
  {type:'settlement',forecastId:resolved.record.id,fixtureId:resolved.record.fixtureId,result:1}];
 const rows=dailyRows({day:'2026-12-05',fixtures:[],journal,matches:[],now:Date.parse('2026-12-05T20:00:00Z')});
 assert.deepEqual(rows.map(row=>row.event.id),['bo3-134457','agenda-cs2-different','agenda-cs2-later']);
 assert.deepEqual(tally(rows),{total:3,won:1,lost:0,upcoming:0,pending:2});
});

test('daily report prefers a current schedule identity over an orphaned forecast with the same provider teams',()=>{
 const kickoff='2026-12-08T14:00:00Z';
 const base={game:'cs2',a:'Acend',b:'Infinite',pick:'Acend',kickoff,createdAt:'2026-12-08T09:00:00Z',format:'Bo3',
  providerIds:['21980','1024']};
 const current={...base,id:'oddslink-cs2-acend-infinite',date:kickoff};
 const journal=[
  {type:'forecast',record:{...base,fixtureId:current.id,id:'main'}},
  {type:'forecast',record:{...base,a:'Infinite Gaming',b:'Acend',providerIds:['1024','21980'],
   kickoff:'2026-12-08T14:00:57Z',format:null,fixtureId:'oddslink-cs2-alias',id:'alias'}},
  {type:'forecast',record:{...base,kickoff:'2026-12-08T17:00:00Z',fixtureId:'oddslink-cs2-rematch',id:'rematch'}}
 ];
 const rows=dailyRows({day:'2026-12-08',fixtures:[current],journal,matches:[],now:Date.parse('2026-12-08T12:00:00Z')});
 assert.deepEqual(rows.map(row=>row.forecast.id),['main','rematch']);
});

test('loss streaks use chronological settled picks and count each run once per threshold',()=>{
 const forecast={game:'cs2',a:'A',b:'B',pick:'A'};
 const row=(i,actual,probability=.65)=>({
  forecast:{...forecast,probability,fixtureId:'cs2-'+i,kickoff:new Date(Date.UTC(2026,11,7,i)).toISOString()},
  actual,winner:actual===0?'B':actual===1?'A':null
 });
 const rows=[row(7,0),row(1,0),row(2,null),row(3,0),row(4,1),row(5,0),row(6,1,.51),row(8,0),
  {...row(9,1),technical:true}];
 assert.deepEqual(losingStreaks(rows,r=>publishedWinnerPick(r.forecast)),{
  settled:6,losses:5,current:3,longest:3,runsOfAtLeast:{2:2,3:1,4:0,5:0}
 });
});


test('technical results override old losses and only played maps settle saved totals',()=>{
 const kickoff='2026-11-24T06:00:00Z';
 const base={game:'cs2',a:'A',b:'B',pick:'A',kickoff,createdAt:'2026-11-24T05:00:00Z',format:'Bo3',
  total:{line:2.5,over:.4,under:.6}};
 const journal=[
  {type:'forecast',record:{...base,id:'forfeit',fixtureId:'bo3-10'}},
  {type:'forecast',record:{...base,id:'played',fixtureId:'bo3-11'}},
  {type:'settlement',forecastId:'forfeit',fixtureId:'bo3-10',result:0},
  {type:'series-score',forecastId:'forfeit',format:'Bo3',maps:3}
 ];
 const verified={a:'A',b:'B',winner:'B',discipline:'cs2',date:kickoff,format:'Bo3'};
 const rows=dailyRows({day:'2026-11-24',fixtures:[],journal,now:Date.parse('2026-11-24T09:00:00Z'),
  matches:[{...verified,id:'cs-10',resultKind:'technical'},{...verified,id:'cs-11',mapCount:2}]});
 assert.deepEqual(tally(rows),{total:2,won:0,lost:1,upcoming:0,pending:0,technical:1});
 assert.equal(rows[0].actualMaps,null);
 assert.equal(totalTally(rows).resolved,1);
 assert.equal(totalTally(rows).correct,1);
 assert.equal(totalTally(rows).technical,1);
});

test('the shortlist uses the historical benchmark for the approved active CS2 model version',()=>{
 const winner={selected:'lightGBM',approved:true,models:{lightGBM:{confidence:{'0.7':{count:227,correct:175,coverage:.22}}}}};
 const research={version:'v2',games:{cs2:{winner}}};
 const active={game:'cs2',model:'lightGBM@v2',probability:.70};
 const benchmark=cs2ConfidenceBenchmark(research);
 assert.deepEqual(benchmark,{model:active.model,count:227,correct:175,coverage:.22});
 assert.equal(qualifiesForCs2Shortlist(active,benchmark),true);
 for(const entry of [{probability:.6999},{probability:1.1},{model:'lightGBM@v1'},{game:'dota'},{model:'legacy'}]){
  assert.equal(qualifiesForCs2Shortlist({...active,...entry},benchmark),false);
 }
 assert.equal(qualifiesForCs2Shortlist(undefined,benchmark),false);
 winner.approved=false;
 assert.equal(cs2ConfidenceBenchmark(research),null);
 assert.equal(qualifiesForCs2Shortlist(active,null),false);
});

test('confidence bands cover exact thresholds and count only decided played forecasts',()=>{
 const rows=[
  [.5,1],[.5499,0],[.55,1],[.6499,1],[.65,0],[.6999,1],[.7,0],[1,1],
  [.71,null],[.74,1,true],[NaN,1],[1.001,1]
 ].map(([probability,actual,technical])=>({forecast:{probability},actual,technical}));
 const bands=confidenceBreakdown(rows);
 assert.deepEqual(bands.map(({settled,won})=>[settled,won]),[[2,1],[2,2],[2,1],[2,1]]);
 assert.ok(Math.abs(bands[0].expectedWins-1.0499)<1e-12);
 assert.equal(bands[3].expectedWins,1.7);
});

test('the main report only includes played series forecasts as their results become confirmed',()=>{
 const kickoff='2026-11-24T06:00:00Z';
 const base={game:'cs2',a:'A',b:'B',pick:'A',kickoff,createdAt:'2026-11-24T05:00:00Z',format:'Bo3',
  total:{line:2.5,over:.4,under:.6}};
 const journal=[
  {type:'forecast',record:{...base,id:'played',fixtureId:'bo3-10'}},
  {type:'forecast',record:{...base,id:'pending',fixtureId:'bo3-11'}},
  {type:'forecast',record:{...base,id:'technical',fixtureId:'bo3-12'}},
  {type:'forecast',record:{...base,id:'upcoming',fixtureId:'bo3-13',kickoff:'2026-11-24T12:00:00Z'}},
  {type:'forecast',record:{...base,id:'map',fixtureId:'bo3-14',probabilityBasis:'map'}},
  {type:'settlement',forecastId:'map',result:1},
  {type:'skip',fixtureId:'bo3-15',game:'cs2',kickoff}
 ];
 const result={a:'A',b:'B',winner:'B',discipline:'cs2',date:kickoff,format:'Bo3',finishedAt:'2026-11-24T08:00:00Z'};
 const matches=[{...result,id:'cs-10'}, {...result,id:'cs-12',resultKind:'technical'}];
 const report=()=>verifiedForecastRows(dailyRows({day:'2026-11-24',fixtures:[],journal,matches,
  now:Date.parse('2026-11-24T09:00:00Z')}),'cs2');
 assert.deepEqual(report().map(row=>row.forecast.id),['played']);
 assert.equal(totalTally(report()).resolved,0);
 matches.push({...result,id:'cs-11',winner:'A',mapCount:2});
 assert.deepEqual(tally(report()),{total:2,won:1,lost:1,upcoming:0,pending:0});
 assert.equal(totalTally(report()).resolved,1);
});

test('paper ROI uses the selected side and excludes untimestamped or post-forecast quotes',()=>{
 const forecast={a:'A',b:'B',pick:'B',probability:.6,odds:[1.4,2],oddsSource:'PARI',
  oddsObservedAt:'2026-11-24T05:00:00Z',createdAt:'2026-11-24T05:10:00Z',kickoff:'2026-11-24T06:00:00Z'};
 assert.equal(forecastPrice(forecast).odds,2);
 const rows=[
  {forecast,actual:1,winner:'B'},
  {forecast:{...forecast,odds:[2.5,1.4]},actual:0,winner:'A'},
  {forecast:{...forecast,oddsObservedAt:'24 ноября, утро'},actual:1,winner:'B'},
  {forecast:{...forecast,oddsObservedAt:'2026-11-24T05:11:00Z'},actual:1,winner:'B'},
  {forecast,actual:null}
 ];
 const {all,positive}=pricedResults(rows);
 assert.equal(all.priced,2);
 assert.equal(all.roi,0);
 assert.equal(positive.priced,1);
 assert.equal(positive.roi,1);
 assert.equal(pricedResults(rows.slice(2)).all.roi,null);
});

test('price shortlist requires a fresh favorable quote for the approved pre-match pick',()=>{
 const now=Date.parse('2026-11-24T05:30:00Z'),benchmark={model:'lightGBM@current'};
 const forecast={game:'cs2',model:benchmark.model,a:'A',b:'B',pick:'B',probability:.7,odds:[2.6,1.5],oddsSource:'PARI',
  oddsObservedAt:'2026-11-24T05:00:00Z',createdAt:'2026-11-24T05:10:00Z',kickoff:'2026-11-24T06:00:00Z'};
 assert.equal(qualifiesForPricedCs2Shortlist(forecast,benchmark,now),true);
 for(const change of [{odds:[2.6,1.1]},{odds:undefined},{probability:.699},{oddsObservedAt:'2026-11-24T04:45:00Z'},
  {kickoff:'2026-11-24T05:30:00Z'},{createdAt:'2026-11-24T04:59:00Z'}]){
  assert.equal(qualifiesForPricedCs2Shortlist({...forecast,...change},benchmark,now),false);
 }
});

test('daily replay freezes the first qualifying entry and ranks only prices known at that update',()=>{
 const record=(fixtureId,odds,createdAt='2026-11-25T08:00:00Z',overrides={})=>({
  fixtureId,a:fixtureId,b:'Opponent',pick:fixtureId,game:'cs2',format:'Bo3',probability:.6,
  odds:[odds,2],oddsSource:'PARI',oddsObservedAt:createdAt,createdAt,
  kickoff:'2026-11-25T12:00:00Z',...overrides});
 const first=record('first',2);
 const second=record('second',2.2);
 const later=record('later',4,'2026-11-25T11:30:00Z');
 const stale=record('stale',7,undefined,{oddsObservedAt:'2026-11-25T07:00:00Z'});
 const live=record('live',7,'2026-11-25T12:01:00Z');
 const pending=record('pending',2,'2026-11-26T08:00:00Z',{kickoff:'2026-11-26T12:00:00Z'});
 const alternative=record('other',8,undefined,{oddsSource:'Betway',oddsProvider:'OddsLink'});
 const records=[first,second,later,stale,live,pending,alternative];
 const journal=records.map(record=>({type:'forecast',record}));
 journal.push({type:'settlement',fixtureId:'second',checkedAt:'2026-11-25T15:00:00Z'});
 const rows=[{forecast:first,winner:first.a},{forecast:second,winner:second.b},{forecast:later,winner:later.a}];
 const replay=replayDailySelection({journal,rows,source:'pari',from:'2026-11-24',day:'2026-11-26',now:Date.parse('2026-11-26T11:00:00Z')});
 const {one,two}=replay.scenarios.find(({threshold})=>threshold===.03);
 assert.ok(replay.scenarios.some(({threshold})=>threshold===.01));
 assert.equal(replay.covered,4);
 assert.deepEqual(one.picks.map(p=>p.id),['second','pending']);
 assert.deepEqual(two.picks.map(p=>p.id),['second','first','pending']);
 assert.equal(one.profit,-1);
 assert.equal(one.drawdown,1);
 assert.equal(one.pending,1);
 assert.equal(two.closed,2);
 assert.equal(two.roi,0);
});

test('PARI screenshot uses the last forecast known at capture and stays outside the automated replay',()=>{
 const kickoff='2026-11-27T15:00:00Z';
 const observedAt='2026-11-27T05:19:00Z';
 const original={fixtureId:'nine',a:'9INE',b:'Revise',kickoff,probability:.725,pick:'9INE',
  createdAt:'2026-11-27T04:00:00Z',game:'cs2',format:'Bo3'};
 const late={...original,createdAt:'2026-11-27T06:00:00Z',probability:.6};
 const journal=[late,original].map(record=>({type:'forecast',record}));
 const quote={fixtureId:'nine',kickoff,observedAt,odds:[1.4,2.7]};
 const day='2026-11-27',now=Date.parse('2026-11-27T06:30:00Z');
 const params={journal,rows:[],day,now,minReturn:.01};
 const [pick]=pariScreenshotSelections({...params,quotes:[quote]});
 assert.equal(pick.team,'9INE');
 assert.equal(pick.probability,.725);
 assert.equal(pick.screenshot,true);
 const newer={...quote,observedAt:'2026-11-27T06:10:00Z',odds:[1.38,2.8]};
 assert.equal(pariScreenshotSelections({...params,quotes:[newer,quote]}).length,0);
 assert.equal(replayDailySelection({...params,from:day,source:'pari'}).covered,0);
});

test('today rounds show independently finished series and respect Moscow day and side order',()=>{
 const now=Date.parse('2026-12-01T10:00:00Z');
 const result={id:'cs-12',discipline:'cs2',kind:'series',date:'2026-12-01T06:00:00Z',finishedAt:'2026-12-01T07:45:00Z',
  a:'A',b:'B',winner:'A',wins:[2,0],source:'Provider',format:'Bo3'};
 const fixture={id:'bo3-12',date:result.date,a:'B',b:'A',game:'cs2',status:'live'};
 const others=[{...result,id:'cs-13',date:'2026-11-30T20:59:00Z'},
  {...result,id:'cs-14',resultObservedAt:'2026-12-01T10:01:00Z'}];
 const [row,...remaining]=completedToday([fixture],[],[...others,result],now);
 assert.equal(remaining.length,0);
 assert.equal(row.status,'finished');
 assert.equal(row.winner,'A');
 assert.deepEqual(row.score,[0,2]);
});

test('blend averages the two series probabilities and live checks use matching forecasts',()=>{
 const forecast={id:'p',fixtureId:'bo3-7',game:'cs2',format:'Bo3',a:'A',b:'B',pick:'A',probabilityA:.75,
  kickoff:'2026-12-02T09:00:00Z',model:'lightGBM@v1',control:{probabilityA:.25},
  research:{approved:true,selected:'lightGBM',version:'v1'}};
 const rows=[{forecast,winner:'A',actual:1}];
 const {primary,control,blend}=compareCs2Blend(rows).totals;
 assert.deepEqual([blend.correct,blend.decided,blend.brier],[0,0,.25]);
 assert.equal(blend.bands.reduce((n,band)=>n+band.n,0),0);
 assert.deepEqual(primary.bands[2],{min:.7,max:.8,n:1,correct:1,expected:.75});
 assert.deepEqual(control.bands[2],{min:.7,max:.8,n:1,correct:0,expected:.75});
 const live={type:'live',fixtureId:'bo3-7',forecastId:'p',version:'series-state-v2',
  observedAt:'2026-12-02T10:00:00Z',mapsPlayed:1,probabilityA:.875};
 const stats=compareCs2Live(rows,[{...live,forecastId:'other'},live,live,{...live,mapsPlayed:2}]);
 assert.deepEqual(stats.get(1),{n:1,live:.015625,prematch:.0625});
 assert.equal(stats.get(2).n,1);
});

test('daily watchlist excludes live, finished and already-started fixtures',()=>{
 const now=Date.parse('2026-12-03T11:00:00Z');
 const row=(id,status,date,extra={})=>({event:{id,game:'cs2',status,date},...extra});
 const next='2026-12-03T12:00:00Z';
 const rows=[row('live','live',next),row('settled','upcoming',next,{winner:'A'}),
  row('started','upcoming','2026-12-03T10:00:00Z'),row('next','upcoming',next),
  row('late-feed','upcoming',next,{forecast:{kickoff:'2026-12-03T10:00:00Z'}})];
 assert.deepEqual(todayWatchlist(rows,now).map(({event})=>event.id),['next']);
});

test('a failed or older schedule response preserves the last good snapshot',()=>{
 const make=generatedAt=>({schemaVersion:1,generatedAt,fixtures:[]});
 const now=Date.parse('2026-12-04T15:00:00Z');
 const current=make('2026-12-04T12:00:00Z'), newer=make('2026-12-04T14:00:00Z');
 assert.equal(newestSchedule(current,null,now),current);
 assert.equal(newestSchedule(newer,current,now),newer);
 assert.equal(newestSchedule(current,newer,now),newer);
 assert.equal(newestSchedule(newer,make('2026-12-04T16:00:00Z'),now),newer);
});

test('browser can advance the journal independently of the schedule without accepting a stale prefix',async()=>{
 const {newerCs2Journal}=await import('../src/daily.mjs');
 const start={type:'forecast',record:{id:'one',game:'cs2'}};
 const result={type:'settlement',forecastId:'one',result:1};
 const dota={type:'forecast',record:{id:'two',game:'dota'}};
 const old=[start];
 assert.deepEqual(newerCs2Journal(old,{schemaVersion:2,events:[start,dota,result]}),[start,result]);
 assert.equal(newerCs2Journal(old,{schemaVersion:1,events:[]}),old);
 assert.equal(newerCs2Journal(old,{schemaVersion:2,events:[{...start,record:{id:'wrong',game:'cs2'}},start]}),old);
});

test('same-day duplicate from OddsLink and Agenda is counted once after both leave the schedule',()=>{
 const kickoff='2026-12-09T15:00:00Z',createdAt='2026-12-09T13:00:00Z';
 const a={id:'a',fixtureId:'agenda-cs2-1',game:'cs2',a:'Johnny Speeds',b:'Spectre Esports',
  pick:'Johnny Speeds',probability:.64,kickoff,createdAt,format:'Bo3'};
 const b={...a,id:'b',fixtureId:'oddslink-cs2-example',a:'Spectre',b:'Johnny Speeds',
  kickoff:'2026-12-09T15:00:03Z'};
 const input={day:'2026-12-09',now:Date.parse('2026-12-09T18:00:00Z'),matches:[],fixtures:[],
  journal:[a,b].map(record=>({type:'forecast',record}))};
 assert.deepEqual(dailyRows(input).map(row=>row.event.id),[a.fixtureId]);
 assert.equal(dailyRows({...input,journal:[input.journal[0],{type:'forecast',record:{
  ...b,kickoff:'2026-12-09T17:00:00Z'}}]}).length,2);
 const settled={type:'settlement',forecastId:'b',fixtureId:b.fixtureId,result:1};
 assert.deepEqual(dailyRows({...input,journal:[...input.journal,settled]}).map(row=>row.event.id),[b.fixtureId]);
});

test('market splits use independent 55% thresholds, latest known odds and no technical wins',()=>{
 const forecast={game:'cs2',fixtureId:'cs-12',a:'A',b:'B',pick:'B',probability:.6,probabilityA:.4,
  control:{probabilityA:.55},model:'lightGBM@v1',research:{approved:true,selected:'lightGBM',version:'v1'},
  odds:[3,1.4],oddsSource:'PARI',oddsObservedAt:'2026-12-02T09:00:00Z',
  createdAt:'2026-12-02T09:30:00Z',kickoff:'2026-12-02T10:00:00Z'};
 const row={forecast,winner:'B',actual:1};
 const journal=[{type:'forecast',record:{...forecast,odds:[1.6,2.1],oddsObservedAt:'2026-12-02T09:10:00Z',createdAt:'2026-12-02T09:15:00Z'}}];
 const {splits,recovered}=compareCs2Market([row,{...row,technical:true},
  {...row,forecast:{...forecast,fixtureId:'cs-13',odds:[2,2],control:{probabilityA:.54}}}],journal);
 assert.equal(recovered,1);
 assert.deepEqual(splits.primary.underdog,{won:1,n:1});
 assert.equal(splits.primary.examples[0].team,'B');
 assert.equal(splits.primary.even,1);
 assert.equal(splits.control.below,1);
 assert.deepEqual(splits.control.favorite,{won:0,n:1});
});
test('later map forecast cannot overwrite a series or change its odds timestamp',()=>{
 const record={id:'one',fixtureId:'bo3-10',game:'cs2',a:'A',b:'B',pick:'B',probabilityA:.4,odds:[2,2],
  oddsObservedAt:'2026-12-02T09:00:00Z',createdAt:'2026-12-02T09:30:00Z',kickoff:'2026-12-02T10:00:00Z'};
 const journal=[{type:'forecast',record},{type:'forecast',record:{...record,id:'two',probabilityBasis:'map',createdAt:'2026-12-02T09:45:00Z'}}];
 const [row]=dailyRows({fixtures:[],matches:[],journal,day:'2026-12-02',now:Date.parse(record.kickoff)});
 assert.equal(row.forecast.id,'one');
 assert.equal(row.price.observedAt,record.oddsObservedAt);
});

test('price audit recovers an earlier line and pairs only pre-start quotes from the same bookmaker',async()=>{
 const {comparePublishedCs2Prices}=await import('../src/daily.mjs');
 const row=(id,kickoff,created,bookmaker='PARI')=>{
  const a=id+'A',b=id+'B';
  return {winner:a,forecast:{fixtureId:id,game:'cs2',a,b,pick:a,probability:.7,
   kickoff:'2026-12-10T'+kickoff+'Z',createdAt:'2026-12-10T'+created+'Z',
   oddsObservedAt:'2026-12-10T'+created+'Z',odds:[1.4,3],oddsSource:bookmaker,oddsProvider:'OddsLink'}};
 };
 const a=row('a','09:00:00','08:00:00');
 const b=row('b','10:00:00','08:30:00');
 const late=row('c','11:00:00','10:30:00');
 const other=row('d','12:00:00','10:45:00','Betway');
 const missing={...a,forecast:{...a.forecast,odds:null}};
 const result=comparePublishedCs2Prices([missing,b,late,other],[{type:'forecast',record:a.forecast}]);
 assert.equal(result.recovered,1);
 assert.equal(result.model.priced,4);
 assert.equal(result.favorite.wins,4);
 assert.equal(result.pairStats.priced,1);
 assert.equal(result.pairStats.wins,1);
 assert.ok(Math.abs(result.pairs[0].odds-1.96)<1e-10);
});

test('today uses Moscow dates and retains each start across status transitions',()=>{
 const match=(id,date)=>({id,date,status:'upcoming'});
 const morning=match('morning','2026-12-16T23:00:00Z');
 const early=match('earlier','2026-12-17T09:00:00Z');
 const target=match('target','2026-12-17T15:30:00Z');
 const same=match('same-time','2026-12-17T15:30:00Z');
 const late=match('late','2026-12-17T20:30:00Z');
 const prior=match('prior','2026-12-16T20:59:00Z');
 const next=match('next','2026-12-17T21:00:00Z');
 const fixtureList=[late,target,prior,same,early,next,morning];
 const expected=['morning','earlier','same-time','target','late'];
 const before=todaysSchedule(fixtureList,[],[],Date.parse('2026-12-17T15:00:00Z'));
 assert.deepEqual(before.map(f=>f.id),expected);
 assert.equal(before[0].awaitingStatus,true,'Early Moscow matches do not vanish after the live window');
 assert.equal(before[3].awaitingStatus,undefined);
 const after=Date.parse('2026-12-17T16:00:00Z');
 const pending=todaysSchedule(fixtureList,[{...target,inPlay:true,confirmed:false}],[],after);
 const live=todaysSchedule(fixtureList.toReversed(),[{...target,inPlay:true,confirmed:true,status:'live'}],[],after);
 const done=todaysSchedule(fixtureList,[],[{...target,status:'finished'}],after);
 for(const stage of [pending,live,done])assert.deepEqual(stage.map(f=>f.id),expected);
 assert.equal(pending[3].confirmed,false);
 assert.equal(live[3].confirmed,true);
 assert.equal(done[3].status,'finished');
 assert.equal(new Intl.DateTimeFormat('ru-RU',{timeZone:'Europe/Moscow',hour:'2-digit',minute:'2-digit'}).format(new Date(late.date)),'23:30');
 assert.deepEqual([late,{id:'unknown'},target].sort(compareScheduleStart).map(f=>f.id),['target','late','unknown']);
});
