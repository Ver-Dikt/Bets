import test from 'node:test';
import assert from 'node:assert/strict';
import {polymarketFixtures,polymarketResults,restoreLiveForecastFixtures} from '../src/polymarket-cs2.mjs';
import {linkSupplementalSchedule} from '../src/oddslink-schedule.mjs';
import {inPlayFixtures} from '../src/daily.mjs';
import {reconcilePaper} from '../src/settlement.mjs';
import {refreshPolymarketStatus} from '../src/polymarket-live.mjs';

const start='2026-12-07T18:30:00Z';
const at=Date.parse('2026-12-07T20:01:00Z');
const event={slug:'cs2-forzer-bmb-2026-12-07',title:'Counter-Strike: FORZE Reload vs BASEMENT BOYS (BO3) - CCT Europe',
 startTime:start,updatedAt:'2026-12-07T20:00:00Z',live:true,ended:false,closed:false,score:'13-4,2-13,5-9|1-1|Bo3'};
const scheduled={id:'agenda-cs2-1832145',a:'BASEMENT BOYS',b:'FORZE Reload',game:'cs2',format:'Bo3',date:start,status:'upcoming'};
const record={...scheduled,fixtureId:scheduled.id,id:'forecast-a',kickoff:start,createdAt:'2026-12-07T17:00:00Z',pick:'FORZE Reload'};
const market={sportsMarketType:'moneyline',slug:event.slug,outcomes:'["FORZE Reload","BASEMENT BOYS"]',outcomePrices:'["0","1"]',
 resolutionSource:'https://hltv.org',closed:true,closedTime:'2026-12-07T20:00:30Z'};
const final={...event,live:false,ended:true,closed:true,score:'13-4,2-13,10-13|1-2|Bo3',markets:[market,
 {...market,sportsMarketType:'child_moneyline',slug:event.slug+'-game1',outcomePrices:'["1","0"]'}]};

test('a current live observation attaches to the existing fixture and expires after 15 minutes',()=>{
 const observations=polymarketFixtures([event,{...event,updatedAt:'2026-12-07T19:44:00Z'},final],at);
 assert.equal(observations.length,1);
 const [linked]=linkSupplementalSchedule([scheduled],observations);
 assert.equal(linked.id,scheduled.id);
 assert.equal(linked.liveSource,'Polymarket');
 assert.equal(linked.score,undefined);
 assert.ok(inPlayFixtures([linked],[],[],at)[0].confirmed);
 assert.equal(inPlayFixtures([linked],[],[],at+15*60000)[0].confirmed,false);
});

test('the open page refreshes an identified match and waits for settlement when it ends',()=>{
 const scheduleAt=Date.parse(start)-60000;
 const prematch=polymarketFixtures([{...event,live:null}],scheduleAt);
 const base=linkSupplementalSchedule([scheduled],prematch);
 const [current]=refreshPolymarketStatus(base,{id:'10310',events:[event]},at);
 assert.equal(current.id,scheduled.id);
 assert.equal(current.status,'live');
 assert.equal(current.polymarketSlug,event.slug);
 const ended={...event,live:false,ended:true};
 assert.equal(refreshPolymarketStatus([current],{id:'10310',events:[ended]},at)[0].awaitingResult,true);
 assert.deepEqual(refreshPolymarketStatus(base,{id:'10310',events:[event]},at+15*60000),base);
 assert.deepEqual(refreshPolymarketStatus([scheduled],{id:'10310',events:[event]},at),[scheduled]);
});

test('a provider switch keeps the forecast ID and removes the duplicate live card',()=>{
 const observations=polymarketFixtures([event],at);
 const previous=[{...observations[0],status:'upcoming'}];
 const canonical=restoreLiveForecastFixtures(previous,observations,[record]);
 const live=linkSupplementalSchedule(canonical,observations);
 assert.deepEqual(live.map(x=>[x.id,x.a,x.b,x.status]),[[record.fixtureId,record.a,record.b,'live']]);
});

test('settlement requires agreement between full map scores and the resolved series market',()=>{
 const cases=[
  {...final,markets:[{...market,outcomePrices:'["0.0005","0.9995"]'}]},
  {...final,markets:[{...market,outcomePrices:'["1","0"]'}]},
  {...final,markets:[{...market,closed:false}]},
  {...final,score:'000-000|1-2|Bo3'},
  {...final,score:'13-4,2-13,0-0|1-2|Bo3'},
  {...final,score:'13-4,2-13,10-13|1-2|Bo5'}
 ];
 assert.deepEqual(polymarketResults(cases,[record],at),[]);
 assert.deepEqual(polymarketResults([final],[record,{...record,fixtureId:'oddslink-cs2-duplicate'}],at),[]);
 const [result]=polymarketResults([final],[record],at);
 assert.equal(result.winner,'BASEMENT BOYS');
 assert.equal(result.mapCount,3);
 assert.equal(reconcilePaper([record],[result],new Date(at).toISOString()).records[0].actual,0);
});
