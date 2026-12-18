import test from 'node:test';
import assert from 'node:assert/strict';
import {challengerForecast, auditChallengers} from '../src/research-challenger.mjs';
const f={a:'A',b:'B',fixtureId:'bo3-10',id:'f',format:'Bo3',game:'cs2',tournament:'T',
 createdAt:'2026-12-19T13:30:00Z',kickoff:'2026-12-19T15:00:00Z',pick:'A',probability:.7,probabilityA:.7,
 control:{probabilityA:.6},model:'lightGBM@v',research:{approved:true,selected:'lightGBM',version:'v'},
 odds:[2,2],oddsSource:'PARI',oddsObservedAt:'2026-12-19T13:15:00Z'};
test('candidate probabilities are independent of settlement and reject stale, future and unverified odds',()=>{
 const s=challengerForecast(f);
 assert.ok(Math.abs(s.control10-.69)<1e-12);
 assert.ok(Math.abs(s.market35-.63)<1e-12);
 assert.equal(s.market,.5);
 for(const x of [{oddsObservedAt:f.kickoff},{oddsObservedAt:'2026-12-19T11:00:00Z'},{oddsSource:'unknown'},{odds:[2,1]}])
  assert.equal(challengerForecast({...f,...x}).market35,undefined);
 assert.equal(challengerForecast({...f,format:null}),null);
 assert.equal(challengerForecast({...f,createdAt:f.kickoff}),null);
 assert.equal(f.probabilityA,.7);
});
test('prospective audit uses saved candidates, same outcomes, and cannot pass on one match',()=>{
 const end='2026-12-19T18:00:00Z',cutoff=Date.parse('2026-12-20T00:00:00Z');
 const e={type:'settlement',fixtureId:f.fixtureId,forecastId:f.id,checkedAt:end,result:0,verifiedMatchId:'cs-10'};
 const saved={...f,challenger:challengerForecast(f)};
 const run=(r,c=cutoff)=>auditChallengers([{type:'forecast',record:r},e],'v',c);
 assert.equal(run(f).comparisons.market35.n,0);
 assert.equal(run(saved,Date.parse(end)).comparisons.market35.n,0);
 assert.equal(run(saved).comparisons.market35.n,1);
 assert.ok(run(saved).comparisons.market35.brier<run(saved).comparisons.market35.baseBrier);
 assert.equal(run(saved).comparisons.market35.passes,false);
});
