// Update the calibration of the two published forecasts using only timestamped settlements.
import {teamKey} from './team-names.mjs';

const day=86400000;
const names=['scale','map','profile','form','continuity','pool'];
const clamp=(v,n)=>Math.max(-n,Math.min(n,v));
const prob=p=>Number.isFinite(p)&&p>0&&p<1;
const logit=p=>Math.log(p/(1-p));
const logistic=x=>1/(1+Math.exp(-x));
const dot=(a,b)=>a.reduce((s,v,i)=>s+v*b[i],0);
const validTime=(time,at)=>Date.parse(time)<=at&&at-Date.parse(time)<36*3600000;

export function playerEvidence(scouting,at){
 const teams=scouting?.teams;
 if(!validTime(scouting?.observedAt,at)||teams?.length!==2||!teams.every(t=>t.players?.length===5&&t.series>0))return {};
 const means=teams.map(t=>{
  const players=t.players.filter(p=>Number.isFinite(p.rating)&&p.count>=2);
  return players.length===5?players.reduce((s,p)=>s+p.rating,0)/5:null;
 });
 const continuity=teams.every(t=>Array.isArray(t.joined))?(teams[1].joined.length-teams[0].joined.length)/5:null;
 const [left,right]=teams.map(t=>new Map(t.maps??[]));
 const shared=[...left.keys()].filter(k=>left.get(k).played>=2&&right.get(k)?.played>=2);
 const rate=m=>(m.won+2)/(m.played+4);
 return {form:means.every(Number.isFinite)?clamp(means[0]-means[1],.6):null,continuity,
  pool:shared.length>=2?shared.reduce((s,k)=>s+rate(left.get(k))-rate(right.get(k)),0)/shared.length:null};
}

function inputs(f,p){
 const at=Date.parse(f.createdAt);
 const {form,continuity,pool}=playerEvidence(f.scouting,at);
 const map=f.evidence?.map?.probabilityA;
 const roster=f.evidence?.roster?.a;
 const profile=f.profileEvidence?.length===2&&f.profileEvidence.every(r=>validTime(r?.observedAt,at))?roster:null;
 return [clamp(logit(p),3),prob(map)?map-.5:null,prob(profile)?profile-.5:null,form,continuity,pool].map(v=>Number.isFinite(v)?v:0);
}

export function settledSamples(events,version,cutoff){
 const records=new Map(),settlements=new Map(),voids=new Set(),duplicates=new Set();
 for(const e of events){
  if(e.type==='forecast')records.set(e.record.id,e.record);
  if(!(Date.parse(e.checkedAt)<cutoff))continue;
  if(e.type==='technical-result')voids.add(e.fixtureId);
  if(e.type!=='settlement'||!e.verifiedMatchId||![0,1].includes(e.result))continue;
  if(settlements.has(e.fixtureId))voids.add(e.fixtureId);
  settlements.set(e.fixtureId,e);
 }
 const rows=[];
 for(const e of settlements.values()){
  const f=records.get(e.forecastId);
  if(!f||voids.has(e.fixtureId)||f.fixtureId!==e.fixtureId||f.game!=='cs2'||f.probabilityBasis==='map'||
     f.model!=='lightGBM@'+version||!f.research?.approved||![f.a,f.b].includes(f.pick)||f.a===f.b)continue;
  const start=Date.parse(f.kickoff),at=Date.parse(f.createdAt),end=Date.parse(e.checkedAt);
  if(!(at<start&&start<end&&cutoff-start<180*day))continue;
  // Never train on a previous auto-correction as if it were the original forecast.
  const base=f.learning?.base??{primary:f.probabilityA,control:f.control?.probabilityA};
  if(!prob(base.primary)||!prob(base.control))continue;
  const key=[f.a,f.b].map(n=>teamKey('cs2',n)).sort().join('/');
  const row={f,at,start,end,key,base,y:Number((f.pick===f.a)===(e.result===1)),ref:e.verifiedMatchId};
  for(const other of rows){
   if((key===other.key&&Math.abs(start-other.start)<=30*60000)||(row.ref&&other.ref===row.ref)){
    duplicates.add(row);duplicates.add(other);
   }
  }
  rows.push(row);
 }
 return rows.filter(r=>!duplicates.has(r)).sort((a,b)=>a.at-b.at);
}

function calibrated(p,x,weights){
 const offset=clamp(dot(x,weights),.20);
 return offset===0?p:logistic(logit(p)+offset);
}

function score(rows,key,weights){
 let correct=0,brier=0,loss=0;
 for(const {base,f,y} of rows){
  const p=calibrated(base[key],inputs(f,base[key]),weights);
  correct+=Number(p!==.5&&Number(p>.5)===y);
  brier+=(p-y)**2;
  loss-=Math.log(Math.max(1e-12,y?p:1-p));
 }
 return {n:rows.length,correct,brier:brier/rows.length,logLoss:loss/rows.length};
}

function train(rows,key){
 const data=rows.map(({f,base,y})=>({x:inputs(f,base[key]),offset:logit(base[key]),y}));
 const counts=names.map((_,i)=>data.filter(d=>Number.isFinite(d.x[i])&&d.x[i]!==0).length);
 const weights=names.map(()=>0);
 // Regularised coordinate descent around the current probability. Zero intercept preserves symmetry.
 for(let iteration=0;iteration<12;iteration++)for(let i=0;i<weights.length;i++){
  if(counts[i]<60)continue;
  let gradient=8*weights[i],curvature=8;
  for(const {x,offset,y} of data){
   const p=logistic(offset+dot(x,weights));
   gradient+=(p-y)*x[i];curvature+=p*(1-p)*x[i]**2;
  }
  weights[i]=clamp(weights[i]-gradient/curvature,i===0?.25:1);
 }
 return {counts:Object.fromEntries(names.map((n,i)=>[n,counts[i]])),weights};
}

export function learnFromJournal(events,version,now,regime="maps-v2"){
 // Freeze once per Moscow day. The last third is held out by forecast creation, not kickoff.
 const cutoff=Math.floor((now+3*3600000)/day)*day-3*3600000;
 const rows=settledSamples(events,version,cutoff).filter(({f})=>(f.regime??f.adjustment?.version??"legacy")===regime);
 const boundary=rows[Math.floor(rows.length*2/3)]?.at??cutoff;
 const fit=rows.filter(r=>r.end<boundary);
 const test=rows.filter(r=>r.at>=boundary);
 const report={version,regime,cutoff:new Date(cutoff).toISOString(),available:rows.length,train:fit.length,test:test.length,
  embargo:rows.length-fit.length-test.length,models:{}};
 for(const key of ['primary','control']){
  const {weights,counts}=train(fit,key);
  const model=report.models[key]={counts,weights,enabled:false,reason:'sample'};
  if(fit.length<150||test.length<80)continue;
  const before=score(test,key,names.map(()=>0)),after=score(test,key,weights);
  Object.assign(model,{before,after});
  const days=new Map();
  for(const r of test){
   const d=Math.floor((r.start+3*3600000)/day);
   const p=r.base[key],q=calibrated(p,inputs(r.f,p),weights);
   days.set(d,(days.get(d)??0)+(q-r.y)**2-(p-r.y)**2);
  }
  const improvements=[...days.values()].filter(x=>x<0).length;
  const support=weights.every((w,i)=>w===0||test.filter(r=>Math.abs(inputs(r.f,r.base[key])[i])>0).length>=20);
  model.days=days.size;model.betterDays=improvements;
  model.enabled=days.size>=5&&improvements/days.size>=.6&&support&&after.correct>=before.correct&&
    before.brier-after.brier>=.001&&after.logLoss<before.logLoss;
  model.reason=model.enabled?'accepted':!support?'features':'validation';
 }
 return report;
}

export function applyLearning(f,report){
 if(!report||f.game!=='cs2'||!f.research?.approved||report.regime!==f.regime||f.model!=='lightGBM@'+report.version||!(Date.parse(report.cutoff)<=Date.parse(f.createdAt))||
    !prob(f.probabilityA)||!prob(f.control?.probabilityA)||f.learning)return f;
 const base={primary:f.probabilityA,control:f.control.probabilityA};
 const applied={};
 for(const key of ['primary','control']){
  const {enabled,weights}=report.models[key];
  applied[key]=enabled?calibrated(base[key],inputs(f,base[key]),weights):base[key];
 }
 if(applied.primary===base.primary&&applied.control===base.control)return f;
 return {...f,learning:{base,cutoff:report.cutoff},probabilityA:applied.primary,
  probability:Math.max(applied.primary,1-applied.primary),pick:applied.primary>=.5?f.a:f.b,
  control:{...f.control,probabilityA:applied.control}};
}
