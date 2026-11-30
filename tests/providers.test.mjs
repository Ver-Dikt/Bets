import test from 'node:test';import assert from 'node:assert/strict';
import {normalizeBo3,normalizeOpenDota} from '../src/providers.mjs';
test('bo3.gg included teams, nested tiers and winner',()=>{
 const payload={data:{tiers:{high_tier:{matches:[{id:33,team1_id:11,team2_id:12,winner_team_id:12,start_date:'2026-10-01T12:00:00Z',bo_type:'bo3',tournament:8}]},low_tier:{matches:[]}}},included:{teams:{'11':{name:'Team A'},'12':{name:'Team B'}},tournaments:{'8':{name:'A League'}}}};
 const out=normalizeBo3(payload);assert.equal(out.length,1);assert.equal(out[0].winner,'Team B');assert.equal(out[0].format,'Bo3');assert.equal(out[0].tournament,'A League');
});
test('bo3.gg missing winner or team must not generate fake match',()=>{
 assert.deepEqual(normalizeBo3({data:{tiers:{high_tier:{matches:[{id:1,team1_id:11,team2_id:12,start_date:'2026-10-01'}]}}},included:{teams:{}}}),[]);
});
test('OpenDota match winner and timestamp',()=>{
 const m=normalizeOpenDota([{match_id:100,start_time:1790856000,radiant_name:'Radiant',dire_name:'Dire',radiant_win:false}]);
 assert.equal(m.length,1);assert.equal(m[0].winner,'Dire');assert.equal(m[0].kind,'map');
});
test('OpenDota invalid matches skipped',()=>assert.deepEqual(normalizeOpenDota([{radiant_name:'A',dire_name:'B'}]),[]));

test('conflicting winner and score are quarantined; missing score and technical result retain behavior',()=>{
 const base={team1_id:11,team2_id:12,winner_team_id:11,start_date:'2026-10-01T12:00:00Z',bo_type:3,status:'finished'};
 const payload={data:{tiers:{high_tier:{matches:[
  {...base,id:101,team1_score:0,team2_score:2},
  {...base,id:102,team1_score:2,team2_score:1},
  {...base,id:103},
  {...base,id:104,status:'defwin',team1_score:0,team2_score:2}
 ]}}},included:{teams:{'11':{name:'Team A'},'12':{name:'Team B'}}}};
 const conflicts=[];const rows=normalizeBo3(payload,{onConflict:x=>conflicts.push(x)});
 assert.deepEqual(rows.map(x=>x.id),['cs-102','cs-103','cs-104']);
 assert.deepEqual(rows[0].wins,[2,1]);assert.equal(rows[2].resultKind,'technical');
 assert.deepEqual(conflicts,[{id:'cs-101',reason:'winner_score_conflict',score:[0,2],winnerIndex:0}]);
});
