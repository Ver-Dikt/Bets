import {settledSamples} from './cs2-learning.mjs';

// Freeze the two candidates before new outcomes arrive. Never used to issue picks.
export const challengerVersion='cs2-challenger-v1';
export const challengerStart='2026-12-19T00:00:00+03:00';
const valid=p=>Number.isFinite(p)&&p>0&&p<1;

export function challengerForecast(f){
 const at=Date.parse(f.createdAt),start=Date.parse(f.kickoff);
 const live=f.probabilityA,control=f.control?.probabilityA;
 if(f.game!=='cs2'||!f.research?.approved||f.research.selected!=='lightGBM'||
    f.model!=='lightGBM@'+f.research.version||f.probabilityBasis==='map'||
    !['Bo1','Bo3','Bo5','Bo7'].includes(f.format)||!(at<start)||!valid(live)||!valid(control))return null;
 const shadow={version:challengerVersion,control10:.9*live+.1*control};
 const quoteAt=Date.parse(f.oddsObservedAt);
 if((f.oddsProvider==='OddsLink'||f.oddsSource==='PARI')&&f.oddsSource&&quoteAt<=at&&at-quoteAt<=60*60000&&
    f.odds?.length===2&&f.odds.every(o=>Number.isFinite(o)&&o>1)){
  const [a,b]=f.odds.map(o=>1/o);
  shadow.market=a/(a+b);
  shadow.market35=.65*live+.35*shadow.market;
 }
 return shadow;
}
const loss=(p,y)=>-Math.log(Math.max(1e-12,y?p:1-p));
const hit=(p,y)=>Number(p!==.5&&Number(p>.5)===y);

export function auditChallengers(events,version,cutoff,{from=Date.parse(challengerStart),recordedOnly=true,to=cutoff}={}){
 const rows=settledSamples(events,version,cutoff).filter(({f,at,start})=>at>=from&&start<to&&['Bo1','Bo3','Bo5','Bo7'].includes(f.format));
 const comparisons={};
 for(const key of ['control10','market35']){
  const days=new Map();
  let n=0,baseBrier=0,brier=0,baseLoss=0,logLoss=0,baseHits=0,hits=0;
  for(const {f, y,start} of rows){
   const shadow=recordedOnly?f.challenger:challengerForecast(f);
   if(shadow?.version!==challengerVersion||!valid(shadow[key])||!valid(f.probabilityA))continue;
   const p=f.probabilityA,q=shadow[key],before=(p-y)**2,after=(q-y)**2;
   const day=Math.floor((start+3*3600000)/86400000);
   days.set(day,(days.get(day)??0)+before-after);
   n++;baseBrier+=before;brier+=after;baseLoss+=loss(p,y);logLoss+=loss(q,y);baseHits+=hit(p,y);hits+=hit(q,y);
  }
  const betterDays=[...days.values()].filter(x=>x>0).length;
  comparisons[key]={n,days:days.size,betterDays,baseHits,hits,
   baseBrier:n?baseBrier/n:null,brier:n?brier/n:null,baseLogLoss:n?baseLoss/n:null,logLoss:n?logLoss/n:null,
   // A pass earns human review, never enables the challenger automatically.
   passes:n>=80&&days.size>=7&&betterDays/days.size>=.6&&hits>=baseHits&&
    (baseBrier-brier)/n>=.002&&logLoss<baseLoss};
 }
 return {version:challengerVersion,recordedOnly,from:new Date(from).toISOString(),rows:rows.length,comparisons};
}
