import test from 'node:test';
import assert from 'node:assert/strict';
import {parseOddsLinkSchedule,linkSupplementalSchedule,oddsLinkSchedule} from '../src/oddslink-schedule.mjs';
import {identifyScheduledCs2Teams} from '../src/schedule-identities.mjs';
import {reviewedSchedule} from '../src/reviewed-schedule.mjs';
import {inPlayFixtures} from '../src/daily.mjs';
import {reconcilePaper} from '../src/settlement.mjs';

const at='2026-12-07T20:00:00Z';
const tomorrow={id:'cs2:alpha-bravo:2026-12-08',sport_key:'cs2',home_team:'Alpha',away_team:'Bravo',
 commence_time:'2026-12-08T12:00:00Z',status:'scheduled',best_of:3,tournament:{title:'Cup'}};
const live={...tomorrow,commence_time:'2026-12-07T19:00:00Z',status:'live',
 score:{home:8,away:2,updated_at:'2026-12-07T19:58:00Z'}};

test('schedule includes tomorrow without odds and excludes unknown teams',()=>{
 const rows=parseOddsLinkSchedule([tomorrow,{...tomorrow,away_team:'TBD'}],'events',at);
 assert.equal(rows.length,1);
 assert.equal(rows[0].format,'Bo3');
 assert.equal(rows[0].tournament,'Cup');
});

test('calendar deduplicates equivalent nearby starts without merging a different tournament',()=>{
 const first={...tomorrow,home_team:'Acend',away_team:'Infinite',best_of:undefined,
  tournament:{title:'ESL Challenger League'}};
 const alias={...first,id:'alias',home_team:'Infinite Gaming',away_team:'Acend',
  commence_time:'2026-12-08T12:00:57Z',best_of:3,tournament:{title:'ESL Challenger: EU'}};
 const other={...alias,id:'separate',tournament:{title:'Different Cup'}};
 const rows=parseOddsLinkSchedule([alias,other,first],'events',at);
 assert.deepEqual(rows.map(row=>[decodeURIComponent(row.id),row.format]),[
  ['oddslink-cs2-'+first.id,'Bo3'],['oddslink-cs2-separate','Bo3']
 ]);
});

test('scores require a fresh timestamp and never become a maps score',()=>{
 const rows=parseOddsLinkSchedule([live,{...live,score:{...live.score,final:true}},
  {...live,score:{...live.score,updated_at:'2026-12-07T19:42:00Z'}},{...live,score:null}],'scores',at);
 assert.equal(rows.length,1);
 assert.equal(rows[0].status,'live');
 assert.equal(rows[0].score,undefined);
 assert.ok(inPlayFixtures(rows,[],[],Date.parse(at))[0].confirmed);
 assert.equal(inPlayFixtures(rows,[],[],Date.parse(at)+16*60000)[0].confirmed,false);
});

test('a live observation links to the existing match without creating a duplicate',()=>{
 const [observation]=parseOddsLinkSchedule([live],'scores',at);
 const base={...observation,id:'agenda-cs2-11',source:'Esport Agenda',status:'upcoming',a:'Bravo',b:'Alpha'};
 const linked=linkSupplementalSchedule([base],[observation]);
 assert.deepEqual(linked.map(row=>[row.id,row.a,row.status,row.liveSource]),[[base.id,'Bravo','live','OddsLink']]);
 assert.equal(linkSupplementalSchedule([base,{...base,id:'agenda-cs2-12'}],[observation]).length,2);
});

test('an outage in the scores route leaves the next-day calendar intact',async()=>{
 const result=await oddsLinkSchedule(at,'test-key',async url=>{
  if(url.endsWith('/scores'))throw Error('Источник HTTP 403');
  return [tomorrow];
 },()=>Date.parse(at));
 assert.equal(result.fixtures.length,1);
 assert.equal(result.sources['oddslink-scores'].error,'HTTP 403');
});

test('a live score updated during the request is valid when the response arrives',async()=>{
 const checkedAt='2026-12-07T20:00:03.000Z';
 const updatedAt='2026-12-07T20:00:02.000Z';
 const result=await oddsLinkSchedule(at,'test-key',async url=>url.endsWith('/scores')
  ?[{...live,score:{...live.score,updated_at:updatedAt}}]:[],
 ()=>Date.parse(checkedAt));
 assert.equal(result.sources['oddslink-scores'].checkedAt,checkedAt);
 assert.deepEqual(result.fixtures.map(row=>[row.status,row.fetchedAt]),[['live',updatedAt]]);
});

test('an OddsLink fixture settles only with an independently reviewed outcome',()=>{
 const [fixture]=parseOddsLinkSchedule([tomorrow],'events',at);
 const forecast={fixtureId:fixture.id,game:'cs2',a:fixture.a,b:fixture.b,pick:fixture.a,createdAt:at,kickoff:fixture.date};
 const match={...fixture,discipline:'cs2',kind:'series',winner:fixture.a};
 const checkedAt='2026-12-08T16:00:00Z';
 assert.equal(reconcilePaper([forecast],[match],checkedAt).resolvedNew,0);
 assert.equal(reconcilePaper([forecast],[{...match,verifiedReview:true}],checkedAt).resolvedNew,1);
});

test('reviewed Bo3 format enriches the existing scheduled match without replacing its source ID',()=>{
 const manuallyVerified={a:'DENDELE',b:'ALKA',date:tomorrow.commence_time,tournament:'ESL Challenger League',
  format:'Bo3',url:'https://www.hltv.org/matches/42/alka-vs-dendele'};
 const [fixture]=parseOddsLinkSchedule([{...tomorrow,home_team:'ALKA GAMING',away_team:'DENDELE CS',best_of:undefined}],'events',at);
 const listed=reviewedSchedule([manuallyVerified,{...manuallyVerified,url:'https://hltv.org.example/matches/42/alka'}],at);
 assert.equal(listed.length,1);
 const merged=linkSupplementalSchedule([fixture],listed);
 assert.deepEqual(merged.map(row=>[row.id,row.format]),[[fixture.id,'Bo3']]);
});

test('team aliases link only to unique identities verifiable at the snapshot time',()=>{
 const fixture={...parseOddsLinkSchedule([tomorrow],'events',at)[0],a:'ALKA GAMING',b:'DONSTU Esports'};
 const verified={discipline:'cs2',kind:'series',date:'2026-12-06T09:00:00Z',finishedAt:'2026-12-06T11:00:00Z',
  a:'ALKA',b:'DONSTU',providerTeamIds:[101,202]};
 const future={...verified,providerTeamIds:[999,202],resultObservedAt:'2026-12-08T11:00:00Z'};
 const conflict={...verified,providerTeamIds:[102,202]};
 assert.deepEqual(identifyScheduledCs2Teams([fixture],[verified,future],at)[0].providerIds,['101','202']);
 const innerCircle={...fixture,a:'Inner Circle Esports'};
 const seniors={...verified,a:'Inner Circle',providerTeamIds:[19186,202]};
 const academy={...verified,a:'Inner Circle Academy',providerTeamIds:[20000,202]};
 assert.deepEqual(identifyScheduledCs2Teams([innerCircle],[seniors,academy],at)[0].providerIds,['19186','202']);

 assert.deepEqual(identifyScheduledCs2Teams([fixture],[verified,conflict],at)[0].providerIds,[null,'202']);
 assert.deepEqual(identifyScheduledCs2Teams([{...fixture,providerIds:['400',null]}],[verified],at)[0].providerIds,['400','202']);
});

test('verified team aliases merge concurrent feed copies while retaining a later rematch',()=>{
 const namePairs=[
  ['Ground Zero','Abyssal','Team Abyssal'],
  ['STATE','WRAITH PCIFIC','PCIFIC Espor'],
  ['ex-ASTRAL','Apogee Esports','Betclic Apogee Esports']
 ];
 for(const [opponent,team,alias] of namePairs){
  const base={id:'agenda-cs2-11',game:'cs2',a:opponent,b:team,date:'2026-12-10T10:00:00Z',
   status:'upcoming',format:'Bo3',source:'Esport Agenda'};
  const copy={...base,id:'oddslink-cs2-copy',a:alias,b:opponent,format:null,source:'OddsLink'};
  const later={...copy,id:'oddslink-cs2-rematch',date:'2026-12-10T14:00:00Z'};
  const merged=linkSupplementalSchedule([base],[copy,later]);
  assert.deepEqual(merged.map(row=>row.id),[base.id,later.id]);
  assert.equal(merged[0].b,team);
 }
});
