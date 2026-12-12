import test from 'node:test';
import assert from 'node:assert/strict';
import {learnFromJournal,applyLearning,playerEvidence,settledSamples} from '../src/cs2-learning.mjs';
import {dustVeto} from '../src/cs2-feeds.mjs';

const now=Date.parse('2026-12-12T00:00Z'),day=86400000;
function events(p=.9){
 const rows=[];
 for(let i=0;i<330;i++){
  const id='match-'+i;
  const start=now-(35-Math.floor(i/10))*day;
  const record={id,game:'cs2',a:'Alpha'+i,b:'Beta',pick:'Alpha'+i,fixtureId:id,regime:'maps-v2',
    createdAt:new Date(start-3600000).toISOString(),kickoff:new Date(start).toISOString(),model:'lightGBM@v',
    research:{approved:true},probabilityA:p,control:{probabilityA:.9}};
  rows.push({type:'forecast',record},{type:'settlement',fixtureId:id,forecastId:id,result:Number(i%10<6),
   checkedAt:new Date(start+3600000).toISOString(),verifiedMatchId:id});
 }
 return rows;
}
test('daily holdout accepts only helpful weights, preserves side symmetry and base',()=>{
 const rows=events(.6),r=learnFromJournal(rows,'v',now);
 assert.equal(r.train,220);assert.equal(r.test,110);
 assert.equal(r.models.primary.enabled,false);
 assert.equal(r.models.control.enabled,true);
 const f={...rows[0].record,createdAt:new Date(now).toISOString()};
 const next=applyLearning(f,r);
 assert.equal(next.probabilityA,.6);
 assert.ok(next.control.probabilityA<.9);
 assert.equal(next.learning.base.control,.9);
 assert.equal(applyLearning(next,r),next);
 const swapped=applyLearning({...f,control:{probabilityA:.1}},r);
 assert.ok(Math.abs(next.control.probabilityA+swapped.control.probabilityA-1)<1e-8);
 assert.equal(applyLearning(rows[0].record,r),rows[0].record);
 assert.equal(learnFromJournal(rows,'v',now,'legacy').available,0);
 assert.equal(learnFromJournal(rows,'old',now).available,0);
 assert.deepEqual(learnFromJournal(rows,'v',now+day/2),r);
});
test('ignore duplicate matches, technical outcomes, late results and post-start predictions',()=>{
 const rows=events().slice(0,12);
 rows[1].verifiedMatchId=rows[3].verifiedMatchId;
 rows[5].checkedAt=new Date(now).toISOString();
 rows[6].record.createdAt=rows[6].record.kickoff;
 rows.push({type:'technical-result',fixtureId:rows[9].fixtureId,checkedAt:rows[9].checkedAt});
 assert.equal(settledSamples(rows,'v',now).length,1);
 assert.equal(learnFromJournal(rows,'v',now).models.primary.enabled,false);
});
test('form requires known earlier rosters and repeated ratings',()=>{
 const team=rating=>({series:2,players:Array(5).fill({rating,count:2}),joined:[],maps:[]});
 const f={teams:[team(1.2),team(1)],observedAt:new Date(now).toISOString()};
 assert.deepEqual(playerEvidence(f,now-1),{});
 assert.ok(playerEvidence(f,now).form>.19);
 f.teams[0].players[1].count=1;
 assert.equal(playerEvidence(f,now).form,null);
});
test('Dust2 veto must be complete, unique and consistent with both teams and format',()=>{
 const teams=['Alpha','Beta'];
 const body=['Cache','Mirage','Inferno','Dust2','Overpass','Nuke','Ancient'].map((m,i)=>
  '<div class="map-container-map-name">'+m+'</div><div class="map-container-team-logo-container"><img alt="'+teams[i%2]+'"></div><div class="map-container-type">'+(i===6?'LEFTOVER':i===2||i===3?'PICKED':'BANNED')+'</div>').join('');
 assert.equal(dustVeto(body,teams,'Bo3')[2].map,'Inferno');
 assert.equal(dustVeto(body,teams,'Bo1'),undefined);
 assert.equal(dustVeto(body.replace('Cache','Nuke'),teams,'Bo3'),undefined);
 assert.equal(dustVeto(body.replace('Alpha','Gamma'),teams,'Bo3'),undefined);
});
