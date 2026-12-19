import test from 'node:test';import assert from 'node:assert/strict';
import {reconcilePaper} from '../src/settlement.mjs';
const r={id:'a',fixtureId:'bo3-133422',game:'cs2',a:'A',b:'B',pick:'A',
 createdAt:'2026-11-24T06:00:00Z',kickoff:'2026-11-24T07:00:00Z',actual:null};
const m={id:'cs-133422',discipline:'cs2',date:'2026-11-24T07:00:00Z',a:'A',b:'B',winner:'B',source:'bo3.gg'};
test('verified same-series CS2 result automatically settles loss',()=>{
 const x=reconcilePaper([r],[m],'2026-11-24T08:00:00Z');assert.equal(x.resolvedNew,1);assert.equal(x.records[0].actual,0);assert.equal(x.records[0].verifiedMatchId,'cs-133422');
});
test('does not settle based only on team names or an unrelated match ID',()=>{
 const x=reconcilePaper([r],[{...m,id:'cs-9999'}]);assert.equal(x.resolvedNew,0);assert.equal(x.records[0].actual,null);
});
test('does not settle Dota schedules against unrelated map results',()=>{
 const x=reconcilePaper([{...r,game:'dota',fixtureId:'dota-schedule-123'}],[m]);assert.equal(x.resolvedNew,0);
});
test('late, incomplete or ambiguous match cannot be rewritten as verified',()=>{
 const x=reconcilePaper([{...r,createdAt:'2026-11-24T08:00:00Z'}],[m]);
 assert.equal(x.resolvedNew,0);
 const y=reconcilePaper([r],[{...m,winner:'UNKNOWN'}]);assert.equal(y.resolvedNew,0);
});

test('manual forfeit supersedes prior ordinary settlement with an append-only event',async()=>{
 const {appendJournal}=await import('../scripts/journal-integrity.mjs');
 const {updateJournal}=await import('../scripts/journal.mjs');
 const {auditResult}=await import('../src/result-sources.mjs');
 const record={...r,format:'Bo3'};
 const checkedAt='2026-11-24T08:30:00Z';
 const before=appendJournal({schemaVersion:1,events:[]},[{type:'forecast',record},
  {type:'settlement',forecastId:record.id,fixtureId:record.fixtureId,result:0,checkedAt:'2026-11-24T08:00:00Z'}]);
 const ordinary={...m,format:'Bo3',wins:[0,2]};
 const technical=auditResult({fixtureId:record.fixtureId,a:'A',b:'B',winner:'B',format:'Bo3',resultKind:'technical',
  startedAt:m.date,observedAt:checkedAt,url:'https://www.hltv.org/matches/123/sample'},record,Date.parse(checkedAt));
 assert.ok(technical);
 const updated=updateJournal(before,[],[ordinary],[],checkedAt,{},{},new Map(),[technical]);
 assert.deepEqual(updated.events.slice(0,before.events.length),before.events);
 assert.equal(updated.events.at(-1).type,'technical-result');
 assert.equal(updateJournal(updated,[],[ordinary],[],checkedAt,{},{},new Map(),[technical]).events.length,updated.events.length);
});
