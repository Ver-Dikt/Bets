import test from 'node:test';
import assert from 'node:assert/strict';
import {dailySnapshot} from '../scripts/daily-snapshot.mjs';
const now='2026-12-01T10:00:00Z';
const f={id:'a',game:'cs2',a:'A',b:'B',date:'2026-12-01T06:00:00Z',format:'Bo3',status:'upcoming',source:'test'};
const r={id:'p',fixtureId:'a',game:'cs2',a:'A',b:'B',kickoff:f.date,pick:'A',format:'Bo3',source:'test'};
const forecast={type:'forecast',record:r};
test('CS2 only and Moscow day boundaries',()=>{
 const rows=dailySnapshot([f,{...f,id:'b',game:'dota'},{...f,id:'c',date:'2026-11-30T21:00:00Z'},{...f,id:'d',date:'2026-12-01T21:00:00Z'}],[],now);
 assert.deepEqual(rows.fixtures.map(x=>x.id),['c','a']);
});
test('settlement reports actual winner even after fixture leaves schedule',()=>{
 const rows=dailySnapshot([], [forecast,{type:'settlement',forecastId:'p',result:0,source:'verified'}],now).fixtures;
 assert.equal(rows[0].winner,'B');assert.equal(rows[0].status,'finished');
});
test('technical results do not publish winner',()=>{
 const rows=dailySnapshot([f],[forecast,{type:'settlement',forecastId:'p',result:1},{type:'technical-result',forecastId:'p'}],now).fixtures;
 assert.equal(rows[0].status,'technical');assert.equal(rows[0].winner,undefined);
});
test('unsettled history is not reported as completed',()=>{
 assert.equal(dailySnapshot([], [forecast],now).fixtures[0].status,'unconfirmed');
});
