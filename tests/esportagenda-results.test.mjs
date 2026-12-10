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
