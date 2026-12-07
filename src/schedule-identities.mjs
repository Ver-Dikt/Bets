import {knownTime} from './evidence-time.mjs';
import {teamKey} from './pari.mjs';

export function identifyScheduledCs2Teams(fixtures,history,at){
 const identities=new Map();
 const cutoff=Date.parse(at);
 for(const row of history){
  if(row.discipline!=='cs2'||row.kind!=='series'||row.resultKind==='technical'||!(knownTime(row)<cutoff))continue;
  for(const [side,label] of [row.a,row.b].entries()){
   const id=String(row.providerTeamIds?.[side]??'');
   if(typeof label!=='string'||!label.trim()||!/^[1-9]\d{0,17}$/.test(id))continue;
   const key=teamKey('cs2',label);
   if(!identities.has(key))identities.set(key,id);
   else if(identities.get(key)!==id)identities.set(key,null);
  }
 }
 return fixtures.map(fixture=>{
  if(fixture.game!=='cs2'||fixture.status!=='upcoming'||!(Date.parse(fixture.date)>cutoff))return fixture;
  const ids=[fixture.a,fixture.b].map((label,side)=>fixture.providerIds?.[side]??
   identities.get(teamKey('cs2',label))??null);
  if(!ids.some(Boolean)||ids[0]===ids[1]||ids.every((id,side)=>id===(fixture.providerIds?.[side]??null)))return fixture;
  return {...fixture,providerIds:ids};
 });
}
