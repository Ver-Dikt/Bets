import assert from 'node:assert/strict';
import test from 'node:test';
import {parseAgendaResult} from '../src/esportagenda.mjs';
import {reconcilePaper} from '../src/settlement.mjs';

const record={id:'forecast',fixtureId:'agenda-cs2-1858441',game:'cs2',a:'Team Nemesis',
 b:'WBT Academy',pick:'Team Nemesis',format:'Bo3',kickoff:'2026-12-09T14:00:00Z',
 createdAt:'2026-12-09T13:00:00Z',actual:null};
const final={id:'1858441',date:'2026-12-09T14:10:00Z',game:'Counter-Strike 2',bestOf:3,
 team1:{id:1,name:'WBT Academy'},team2:{id:2,name:'Team Nemesis'},status:'finished',
 score1:0,score2:2,winnerId:2,gameWinners:[2,2]};
const html=match=>'<script>self.__next_f.push([1,'+
 JSON.stringify('5:'+JSON.stringify([['$','$L1e',null,{match}]])+'\n')+'])</script>';
const at=Date.parse('2026-12-09T17:00:00Z');

test('an Agenda final settles the original forecast, including reversed team order',()=>{
 const result=parseAgendaResult(html(final),record,at);
 assert.equal(result.winner,'Team Nemesis');
 assert.equal(result.mapCount,2);
 assert.equal(reconcilePaper([record],[result],new Date(at).toISOString()).records[0].actual,1);
});

test('wrong matches, live series and incomplete or conflicting map results do not settle',()=>{
 for(const patch of [{id:'1858442'},{status:'running'},{gameWinners:[2]},
  {winnerId:1},{score1:1},{date:'2026-12-09T18:00:00Z'}]){
  assert.equal(parseAgendaResult(html({...final,...patch}),record,at),null);
 }
});

test('a scheduled match without a forecast can have a verified final and an oriented score',async()=>{
 const {agendaResultCandidates}=await import('../src/esportagenda.mjs');
 const {completedToday}=await import('../src/daily.mjs');
 const skipped={type:'skip',fixtureId:record.fixtureId,game:'cs2',a:record.a,b:record.b,
  kickoff:record.kickoff,recordedAt:record.createdAt};
 const refs=agendaResultCandidates([],[skipped],[],[],at);
 assert.equal(refs.length,1);
 const result=parseAgendaResult(html(final),refs[0],at);
 assert.deepEqual(result.wins,[2,0]);
 assert.deepEqual(completedToday([],[],[result],at).map(({winner,score})=>[winner,score]),[['Team Nemesis',[2,0]]]);
 assert.deepEqual(agendaResultCandidates([],[skipped],[],[result],at),[]);
});

test('the public results page finds matches that were never recorded in the schedule',async()=>{
 const {collectAgendaRecent}=await import('../src/esportagenda.mjs');
 const {completedToday,inPlayFixtures}=await import('../src/daily.mjs');
 const page=['$','div',null,{children:[['$','$Lv',null,{matches:[
  {...final,team1:{id:1,name:'Marsborne'},team2:{id:2,name:'Voca'}},
  {...final,id:'2',status:'running'}
 ]}]]}];
 const body='<script>self.__next_f.push([1,'+JSON.stringify('5:'+JSON.stringify(page)+'\n')+'])</script>';
 const results=await collectAgendaRecent(at,{request:async()=>new Response(body)});
 assert.deepEqual(results.map(({winner})=>winner),['Voca']);
 const odds={id:'oddslink-cs2-voc-mars',game:'cs2',a:'Team Voca',b:'Marbsorne',
  date:final.date,format:'Bo3',status:'upcoming'};
 assert.deepEqual(inPlayFixtures([odds],[],results,at),[]);
 assert.deepEqual(completedToday([odds],[],results,at).map(({winner,score})=>[winner,score]),[['Voca',[0,2]]]);
 assert.equal(inPlayFixtures([{...odds,date:'2026-12-09T15:00:00Z'}],[],results,at).length,1);
});

test('missing detail pages are retried after their bounded pause',async()=>{
 const {collectAgendaResults}=await import('../src/esportagenda.mjs');
 const request=async()=>new Response('',{status:404});
 const first=await collectAgendaResults([record],{request,at});
 assert.equal(first.failures[404],1);
 const repeat=await collectAgendaResults([record],{request,at:at+60000,notFoundBefore:first.notFound});
 assert.equal(repeat.checked,0);
 const later=await collectAgendaResults([record],{request,at:at+6*3600000,notFoundBefore:first.notFound});
 assert.equal(later.checked,1);
});
