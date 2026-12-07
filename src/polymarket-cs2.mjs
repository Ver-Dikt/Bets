import {fetchJson} from './collect.mjs';
import {sameTeams,teamKey} from './pari.mjs';
import {auditResult} from './result-sources.mjs';
import {currentPolymarketEvent,polymarketSeriesURL,polymarketSource} from './polymarket-live.mjs';

const api='https://gamma-api.polymarket.com';
const hour=3600000;
const jsonArray=value=>{
 try{const x=JSON.parse(value);return Array.isArray(x)?x:[];}catch{return [];}
};
const sameSeries=(a,b)=>a.format===b.format&&sameTeams(a,b)&&
 Math.abs(Date.parse(a.date)-Date.parse(b.date))<=30*60000;
const matchingForecasts=(match,records)=>records.filter(r=>sameSeries(match,{...r,date:r.kickoff})&&
 Date.parse(r.createdAt)<Date.parse(match.date));

function identity(event){
 const title=/^Counter-Strike: (.+?) vs (.+?) \(BO([1357])\) - (.+)$/i.exec(event?.title??'');
 if(!title||!/^cs2-[a-z\d-]+-\d{4}-\d{2}-\d{2}$/.test(event.slug??'')||
    !Number.isFinite(Date.parse(event.startTime)))return null;
 const [,a,b,bestOf,tournament]=title;
 if(!teamKey('cs2',a)||!teamKey('cs2',b)||teamKey('cs2',a)===teamKey('cs2',b)||
    [a,b].some(s=>/^(TBD|TBA|unknown|winner)$/i.test(s.trim())))return null;
 return {a,b,tournament,format:'Bo'+bestOf,game:'cs2',date:new Date(event.startTime).toISOString(),
  sourceUrl:'https://polymarket.com/event/'+event.slug};
}

export function polymarketFixtures(events,at){
 return events.flatMap(event=>{
  const match=identity(event);
  if(!match||event.closed===true||event.ended===true)return [];
  const start=Date.parse(match.date);
  const live=event.live===true&&event.ended===false&&currentPolymarketEvent(event,at);
  if(!live&&(event.live===true||start<=at||start-at>72*hour))return [];
  // The event score can be in a different team order from the title.
  return [{...match,id:'polymarket-cs2-'+event.slug,source:polymarketSource,providerIds:null,polymarketSlug:event.slug,
   status:live?'live':'upcoming',liveSource:live?polymarketSource:undefined,
   fetchedAt:new Date(live?Date.parse(event.updatedAt):at).toISOString()}];
 });
}

export function restoreLiveForecastFixtures(fixtures,observations,records){
 const current=new Map(fixtures.map(row=>[row.id,row]));
 for(const observation of observations){
  if(observation.status!=='live')continue;
  const saved=matchingForecasts(observation,records);
  if(saved.length!==1||observations.filter(other=>sameSeries(observation,other)).length!==1)continue;
  const [record]=saved;
  const canonical=current.get(record.fixtureId);
  if(canonical){
   if(canonical.id!==observation.id)current.delete(observation.id);
   continue;
  }
  if([...current.values()].some(row=>row.source!==polymarketSource&&sameSeries(row,observation)))continue;
  current.delete(observation.id);
  current.set(record.fixtureId,{...observation,id:record.fixtureId,a:record.a,b:record.b,date:record.kickoff,
   tournament:record.tournament,source:record.source,status:'upcoming',providerIds:record.providerIds});
 }
 return [...current.values()];
}

export function polymarketResults(events,records,at){
 return events.flatMap(event=>{
  const match=identity(event);
  if(!match||event.ended!==true||event.live!==false||event.closed!==true)return [];
  const offers=(Array.isArray(event.markets)?event.markets:[])
   .filter(m=>m.sportsMarketType==='moneyline'&&m.slug===event.slug);
  if(offers.length!==1)return [];
  const [offer]=offers;
  const teamNames=jsonArray(offer.outcomes);
  const values=jsonArray(offer.outcomePrices);
  const observed=Date.parse(offer.closedTime);
  if(offer.closed!==true||!/^https:\/\/(?:www\.)?hltv\.org\/?$/.test(offer.resolutionSource??'')||
     teamNames.length!==2||!teamNames.every(name=>typeof name==='string')||
     !((values[0]==='1'&&values[1]==='0')||(values[0]==='0'&&values[1]==='1'))||
     values.length!==2||!(Date.parse(match.date)<observed&&observed<=at))return [];
  const alignment=sameTeams(match,{game:'cs2',a:teamNames[0],b:teamNames[1]});
  if(!alignment)return [];
  const first=(values[0]==='1')===(alignment===1);
  const [rawMaps,rawWins,format,extra]=String(event.score??'').split('|');
  const wins=/^(\d)-(\d)$/.exec(rawWins??'')?.slice(1).map(Number);
  const target=(Number(match.format.slice(2))+1)/2;
  if(extra!==undefined||format!==match.format||!wins||wins[first?0:1]!==target||wins[first?1:0]>=target)return [];
  const maps=rawMaps.split(',').filter(x=>x!=='NA');
  const mapWins=[0,0];
  for(const score of maps){
   const rounds=/^(\d{1,2})-(\d{1,2})$/.exec(score)?.slice(1).map(Number);
   if(!rounds||Math.max(...rounds)<13||Math.abs(rounds[0]-rounds[1])<2)return [];
   mapWins[rounds[0]>rounds[1]?0:1]++;
  }
  if(mapWins[0]!==wins[0]||mapWins[1]!==wins[1])return [];
  const candidates=matchingForecasts(match,records);
  if(candidates.length!==1)return [];
  const [record]=candidates;
  const result=auditResult({...match,fixtureId:record.fixtureId,startedAt:match.date,observedAt:offer.closedTime,
   winner:first?match.a:match.b,mapCount:maps.length,url:match.sourceUrl},record,at);
  return result?[{...result,source:'Polymarket · счёт и закрытый рынок',matchedProviderId:event.slug}]:[];
 });
}

export async function collectPolymarket({request=fetchJson,at=Date.now()}={}){
 const get=url=>request(url,{retries:0});
 const [series,closed]=await Promise.allSettled([
  get(polymarketSeriesURL).then(data=>{
   if(String(data?.id)!=='10310'||!Array.isArray(data.events))throw Error('Неожиданный формат календаря');
   return data.events;
  }),
  (async()=>{
   const query=new URLSearchParams({tag_id:'100780',closed:'true',limit:'30',
    end_date_min:new Date(at-48*hour).toISOString()});
   const url=api+'/events/keyset?';
   const page=await get(url+query);
   if(!Array.isArray(page.events))throw Error('Неожиданный формат результатов');
   if(typeof page.next_cursor!=='string'||!page.next_cursor)return page.events;
   query.set('after_cursor',page.next_cursor);
   const more=await get(url+query).catch(()=>null);
   return [...page.events,...(Array.isArray(more?.events)?more.events:[])];
  })()
 ]);
 return {series,closed};
}
