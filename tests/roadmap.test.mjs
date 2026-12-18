import test from 'node:test';
import assert from 'node:assert/strict';
import {dailyRows,dailyWinnerBuckets,pairedFixedWindow,plusOneHalfMapOutcome} from '../src/daily.mjs';
import {latestUnresolved} from '../src/result-sources.mjs';
import {agendaResultCandidates,collectAgendaResults} from '../src/esportagenda.mjs';
const date='2026-12-18T15:00:00Z', now=Date.parse('2026-12-18T21:15:00Z');
const f={a:'Lazer Cats',b:'BIG Academy',fixtureId:'bo3-10',id:'f',format:'Bo3',game:'cs2',tournament:'Roman Imperium Cup',
 createdAt:'2026-12-18T13:30:00Z',kickoff:date,pick:'Lazer Cats',probability:.7,probabilityA:.7,
 control:{probabilityA:.6},model:'lightGBM@v',research:{approved:true,selected:'lightGBM',version:'v'}};
const forecast=record=>({type:'forecast',record});
const settle=(f,result)=>({type:'settlement',fixtureId:f.fixtureId,forecastId:f.id,result});
const row=(forecast,winner,technical=false,upcoming=false)=>({
 forecast,winner,actual:winner===null?null:Number(winner===forecast.pick),technical,upcoming,
});
test('daily winners split pending, technical, hits and misses; unknown format is not a win',()=>{
 const groups=dailyWinnerBuckets([row(f,'Lazer Cats'),row(f,'BIG Academy'),row(f,null),row(f,null,true),
  row(f,null,false,true),row({...f,format:null},'Lazer Cats')]);
 assert.deepEqual(Object.values(groups).map(x=>x.length),[1,1,1,1,1,1]);
});
test('a linked archived series counts once but different kickoff and conflicting result stay separate',()=>{
 const other={...f,id:'a',fixtureId:'agenda-cs2-11'};
 const run=(b,result)=>dailyRows({day:'2026-12-18',fixtures:[],matches:[],journal:[forecast(f),forecast(b),settle(f,0),settle(b,result)],now});
 assert.equal(run(other,0).length,1);
 assert.equal(run(other,1).length,2);
 assert.equal(run({...other,kickoff:'2026-12-18T17:00:00Z'},0).length,2);
 assert.equal(run({...other,format:'Bo1'},0).length,2);
});
test('fixed window ignores post-start, reschedules and stale lines; market and models share the same rows',()=>{
 const at90={...f,odds:[2,2],oddsSource:'PARI',oddsObservedAt:'2026-12-18T13:20:00Z'};
 const at70={...at90,createdAt:'2026-12-18T13:50:00Z',probabilityA:.8};
 const late={...at90,createdAt:'2026-12-18T15:05:00Z',probabilityA:.99};
 const rescheduled={...at90,kickoff:'2026-12-18T15:10:00Z',probabilityA:.88};
 const settled=[row(f,'Lazer Cats')];
 const audit=pairedFixedWindow(settled,[late,at70,rescheduled,at90].map(forecast));
 assert.equal(audit.all.n,1);
 assert.ok(Math.abs(audit.all.primary-.09)<1e-10);
 assert.equal(audit.priced.market,.25);
 assert.equal(audit.lineups.missing.n,1);
 assert.equal(audit.maps.missing.n,1);
 assert.equal(pairedFixedWindow(settled,[forecast({...at90,oddsObservedAt:'2026-12-18T11:00:00Z'})]).priced.n,0);
});
test('an unfinished or technical result cannot settle the +1.5 map handicap',()=>{
 const m={...f,status:'finished',winner:f.b};
 assert.deepEqual(plusOneHalfMapOutcome({...m,score:[0,2]}),[false,true]);
 assert.deepEqual(plusOneHalfMapOutcome({...m,score:[1,2]}),[true,true]);
 assert.equal(plusOneHalfMapOutcome({...m,status:'technical',score:[0,2]}),null);
 assert.equal(plusOneHalfMapOutcome({...m,score:[1,0]}),null);
});
test('seven-day result recheck only extends unresolved records and keeps a bounded older batch',async()=>{
 const older={...f,fixtureId:'agenda-cs2-311',kickoff:'2026-12-14T15:00:00Z',createdAt:'2026-12-14T13:00:00Z'};
 const solved={...older,fixtureId:'agenda-cs2-312'};
 assert.deepEqual(latestUnresolved([forecast(older),forecast(solved),settle(solved,1)],now),[older]);
 assert.deepEqual(agendaResultCandidates([older],[],[],[],now),[older]);
 const all=[...Array.from({length:50},(_,i)=>({...f,fixtureId:'agenda-cs2-'+(700+i)})),older];
 const seen=[];
 const results=await collectAgendaResults(all,{at:now,request:async url=>{
  seen.push(new URL(url).pathname);return {ok:false,status:404};
 }});
 assert.equal(results.checked,40);
 assert.ok(seen.includes('/match/311'));
});
