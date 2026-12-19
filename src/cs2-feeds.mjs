import {sameTeams,teamKey} from './team-names.mjs';
import {verifiedMapCount} from './settlement.mjs';
import {auditResult} from './result-sources.mjs';
import {polymarketFixtures} from './polymarket-cs2.mjs';
import {fetchJson} from './collect.mjs';

const hour=3600000, origin='https://www.dust2.us';
const decode=s=>s.trim().replaceAll('&amp;','&').replaceAll('&#39;',"'");
const near=(x,y)=>Math.abs(Date.parse(x.date)-Date.parse(y.date))<=15*60000&&sameTeams(x,y);
const html=async url=>{
 const response=await fetch(url,{signal:AbortSignal.timeout(7000),redirect:'error'});
 if(!response.ok)throw Error('HTTP '+response.status);
 return response.text();
};

export function dustList(body,results,at){
 const rows=[];
 const chunks=body.split('<div class="match text-ellipsis ').slice(1);
 if(!chunks.length)throw Error('No matches');
 for(const chunk of chunks){
  const header=/^([^"]*)" data-item-entry-time="(\d{13})"><a href="(\/matches\/(\d+)\/[a-z0-9-]+)" class="match-time-info">/.exec(chunk);
  if(!header)continue;
  const [,classes,time,path,id]=header;
  const start=Number(time);
  if(results?start>=at||at-start>72*hour:start<=at||start-at>7*24*hour)continue;
  const names=[...chunk.matchAll(/class="match-team-name text-ellipsis">([^<]+)</g)].map(m=>decode(m[1]));
  if(names.length!==2||names.some(n=>!teamKey('cs2',n)||/^(tbd|tba|unknown|winner|loser)\b/i.test(n))||
   teamKey('cs2',names[0])===teamKey('cs2',names[1]))continue;
  const [a,b]=names;
  const row={id:'dust-cs2-'+id,a,b,game:'cs2',source:'Dust2.us',sourceUrl:origin+path,
   date:new Date(start).toISOString(),status:results?'finished':'upcoming',format:null,
   fetchedAt:new Date(at).toISOString(),tournament:decode(/class="match-event-logo-container"><img alt="([^"]+)"/.exec(chunk)?.[1]??'')||null};
  if(results){
   const scores=[...chunk.matchAll(/class="match-team match-result team-([12])">([0-3])</g)];
   if(scores.length!==2||scores[0][1]!=='1'||scores[1][1]!=='2')continue;
   row.wins=scores.map(m=>Number(m[2]));
   const side=row.wins[0]>row.wins[1]?0:1;
   if(!classes.includes('team-'+(1+side)+'-won'))continue;
   row.winner=names[side];
   row.format='Bo'+(2*row.wins[side]-1);
   if(verifiedMapCount(row)===null)continue;
  }
  rows.push(row);
 }
 return rows;
}

export function dustVeto(body,names,format){
 const chunks=body.split('class="map-container-map-name">').slice(1);
 if(chunks.length!==7)return;
 const veto=[];
 for(const chunk of chunks){
  const map=decode(chunk.split('<')[0]);
  const action=/class="map-container-type">(BANNED|PICKED|LEFTOVER)</.exec(chunk)?.[1].toLowerCase();
  if(!/^[a-zA-Z0-9 ]{2,24}$/.test(map)||!action||veto.some(x=>x.map.toLowerCase()===map.toLowerCase()))return;
  const logo=/class="map-container-team-logo-container"><img alt="([^"]+)"/.exec(chunk);
  const side=action==='leftover'?null:logo?names.findIndex(n=>teamKey('cs2',n)===teamKey('cs2',decode(logo[1]))):-1;
  if(side===-1)return;
  veto.push({map,action,side});
 }
 const picks=veto.filter(x=>x.action==='picked').length;
 if(![0,2,4].includes(picks)||format&&format.toLowerCase()!=='bo'+(picks+1)||veto[6].action!=='leftover')return;
 if([0,1].every(i=>veto.filter(v=>v.side===i).length===3&&veto.filter(v=>v.side===i&&v.action==='picked').length===picks/2))return veto;
}

export function dustDetail(body,row){
 const sides=body.split('class="lineup-team-name text-ellipsis">').slice(1);
 if(sides.length!==2||/walkover|forfeit|default win/i.test(body))return null;
 const names=sides.map(s=>decode(s.split('<')[0]));
 if(!names.every((n,i)=>teamKey('cs2',n)===teamKey('cs2',[row.a,row.b][i])))return null;
 const players=sides.map(s=>[...s.matchAll(/class="lineup-player-nickname text-ellipsis">(?:<img [^>]+>)?\s*([^<]+)<\/div>/g)].map(m=>decode(m[1])));
 if(players.some(p=>p.length!==5)||new Set(players.flat().map(n=>n.toLowerCase())).size!==10)return null;
 const veto=dustVeto(body,names,row.format);
 if(row.status==='upcoming'){
  const time=/class="match-page-header-time"><span [^>]*data-date="(\d+)"/.exec(body);
  return Number(time?.[1])===Date.parse(row.date)?{players,veto}:null;
 }
 const maps=[];
 for(const chunk of body.split('class="map-container-map-name">').slice(1)){
  const score=['left','right'].map(k=>Number(new RegExp('class="map-container-score-'+k+'">([0-9]+)<').exec(chunk)?.[1]));
  if(score.every(Number.isNaN))continue;
  const high=Math.max(...score),low=Math.min(...score);
  if(!(high===13&&low<=11||high>=16&&(high-16)%3===0&&[2,3,4].includes(high-low)))return null;
  maps.push({name:decode(chunk.split('<')[0]),score});
 }
 if(!row.wins.every((n,i)=>maps.filter(m=>m.score[i]>m.score[1-i]).length===n))return null;
 const metrics=new Map();
 for(const [,name,rating] of body.matchAll(/<td class="match-stat-player-team text-ellipsis">[^\n]*?<b>([^<]+)<\/b>[^\n]*(?:\s*<td [^\n]*){4}\s*<td class="match-stat-rating">([\d.]+)<\/td>/g)){
  if(metrics.size>=10)break;
  if(!metrics.has(decode(name))&&Number.isFinite(+rating))metrics.set(decode(name),+rating);
 }
 return {players,maps,veto,ratings:players.map(team=>team.map(p=>metrics.get(p)??null))};
}

function dustBo1Url(record){
 if(record.format!=='Bo1')return null;
 const id=/^dust-cs2-(\d+)$/.exec(record.fixtureId)?.[1];
 if(!id)return null;
 const url=record.sourceUrl;
 return typeof url==='string'&&new RegExp('^https://www\\.dust2\\.us/matches/'+id+'/[a-z0-9-]+$').test(url)?url:null;
}

export function dustDirectBo1(body,record,at){
 const url=dustBo1Url(record);
 if(!url||!body.includes('href="'+new URL(url).pathname+'" class="tab active"'))return null;
 const header=body.split('class="match-page-header"')[1]?.split('class="navigation-sub-tabs"')[0];
 if(!header)return null;
 const names=[...header.matchAll(/class="team-name-container text-ellipsis">([^<]+)</g)].map(m=>decode(m[1]));
 const date=Number(/class="match-page-header-day"><span [^>]+data-date="(\d{13})"/.exec(header)?.[1]);
 const score=/class="match-page-header-time">\s*(\d+)\s*-\s*(\d+)\s*</.exec(header)?.slice(1).map(Number);
 if(names.length!==2||!score||!Number.isFinite(date)||Math.abs(date-Date.parse(record.kickoff))>15*60000)return null;
 const wins=score[0]>score[1]?[1,0]:[0,1];
 const detail=dustDetail(body,{a:names[0],b:names[1],status:'finished',format:'Bo1',wins});
 if(detail?.maps.length!==1||detail.maps[0].score.some((n,i)=>n!==score[i]))return null;
 const result=auditResult({fixtureId:record.fixtureId,a:names[0],b:names[1],format:'Bo1',
  winner:names[wins.indexOf(1)],startedAt:new Date(date).toISOString(),
  observedAt:new Date(at).toISOString(),mapCount:1,url},record,at);
 return result&&{...result,source:'Dust2.us · страница матча'};
}

export async function dustFeed(at,request=html){
 const [schedule,finals]=await Promise.allSettled(['/matches','/results'].map(async(path,i)=>dustList(await request(origin+path),i===1,at)));
 return {schedule:schedule.value??[],finals:finals.value??[],scheduleOK:schedule.status==='fulfilled',resultsOK:finals.status==='fulfilled'};
}

export async function dustEvidence(feed,fixtures,tracked,previous,at,request=html){
 const old=previous?.dustHistory??[];
 const history=new Map(old.filter(x=>Date.parse(x.date)>at-14*24*hour).map(x=>[x.id,x]));
 const upcoming=feed.schedule.filter(x=>Date.parse(x.date)<at+24*hour);
 const priorities=x=>tracked.some(r=>near(x,{...r,date:r.kickoff}))?0:upcoming.some(f=>[x.a,x.b].some(n=>[f.a,f.b].includes(n)))?1:2;
 const recent=feed.finals.filter(x=>!history.has(x.id)).sort((a,b)=>priorities(a)-priorities(b));
 const details=new Map();
 const rotate=(rows,count)=>{
  if(rows.length<=count)return rows;
  const offset=Math.floor(at/900000)%rows.length;
  return [...rows.slice(offset),...rows.slice(0,offset)].slice(0,count);
 };
 const urgent=upcoming.filter(x=>Date.parse(x.date)>at&&Date.parse(x.date)-at<=hour);
 const first=rotate(urgent,4);
 const tasks=[...first,...rotate(upcoming.filter(x=>!first.includes(x)),5-first.length),
  ...recent.slice(0,2),...rotate(recent.slice(2),3)];
 for(let i=0;i<tasks.length;i+=2){
  await Promise.allSettled(tasks.slice(i,i+2).map(async row=>{
   const data=dustDetail(await request(row.sourceUrl),row);
   if(!data)return;
   const observedAt=new Date(Date.now()).toISOString();
   if(row.status==='finished')history.set(row.id,{...row,...data,observedAt});
   else if(Date.parse(row.date)>Date.parse(observedAt))details.set(row.id,{...data,observedAt});
  }));
 }
 const finals=[...history.values()].filter(x=>Date.parse(x.observedAt)<=Date.now()).sort((a,b)=>Date.parse(b.date)-Date.parse(a.date)).slice(0,160);
 const reviewed=[];
 for(const r of tracked){
  const f={...r,date:r.kickoff};
  const found=finals.filter(x=>near(x,f)&&(!f.format||x.format===f.format));
  if(found.length!==1)continue;
  const [x]=found;
  if(tracked.filter(t=>near(x,{...t,date:t.kickoff})).length!==1)continue;
  const result=auditResult({...x,fixtureId:r.fixtureId,startedAt:x.date,url:x.sourceUrl,mapCount:x.maps.length},{...r,format:x.format},Date.now());
  if(result)reviewed.push({...result,source:'Dust2.us · карты',matchedProviderId:x.id});
 }
 const linkedIds=new Set(reviewed.map(r=>r.id));
 const direct=tracked.filter(r=>!linkedIds.has(r.fixtureId)&&dustBo1Url(r)&&at-Date.parse(r.kickoff)>=45*60000);
 const extra=await Promise.allSettled(rotate(direct,3).map(async r=>dustDirectBo1(await request(dustBo1Url(r)),r,at)));
 reviewed.push(...extra.flatMap(r=>r.status==='fulfilled'&&r.value?[r.value]:[]));
 const enriched=fixtures.map(f=>{
  if(f.status!=='upcoming'||Date.parse(f.date)<=Date.now())return f;
  const linked=upcoming.filter(x=>near(x,f));
  if(linked.length!==1||fixtures.filter(t=>near(linked[0],t)).length!==1)return f;
  const [item]=linked;
  const detail=details.get(item.id);
  if(!detail){
   const cached=previous?.fixtures?.find(x=>x.id===f.id&&x.date===f.date&&x.a===f.a&&x.b===f.b)?.scouting;
   return cached&&at-Date.parse(cached.observedAt)<hour?{...f,scouting:cached}:f;
  }
  const players=sameTeams(item,f)===1?detail.players:[...detail.players].reverse();
  const teams=players.map((names,i)=>{
   const key=teamKey('cs2',[f.a,f.b][i]);
   const samples=finals.flatMap(x=>{
    const side=[x.a,x.b].findIndex(n=>teamKey('cs2',n)===key);
    return side<0||Date.parse(x.observedAt)>Date.parse(detail.observedAt)?[]:[{names:x.players[side],ratings:x.ratings[side],maps:x.maps,side}];
   }).slice(0,5);
   const last=samples[0]?.names;
   const pool=new Map();
   for(const s of samples)for(const m of s.maps){
    const value=pool.get(m.name)??{played:0,won:0};
    value.played++;value.won+=Number(m.score[s.side]>m.score[1-s.side]);pool.set(m.name,value);
   }
   return {joined:last?names.filter(n=>!last.includes(n)):[],left:last?last.filter(n=>!names.includes(n)):[],
    series:samples.length,maps:[...pool],players:names.map(name=>{
     const scores=samples.map(s=>s.ratings[s.names.indexOf(name)]).filter(Number.isFinite);
     return {name,count:scores.length,rating:scores.length?scores.reduce((a,b)=>a+b)/scores.length:null};
    })};
  });
  const veto=detail.veto?.map(v=>sameTeams(item,f)===1||v.side===null?v:{...v,side:1-v.side});
  return {...f,scouting:{teams,veto,observedAt:detail.observedAt,url:item.sourceUrl}};
 });
 return {fixtures:enriched,reviewed,history:finals};
}

// Binary exchange quotes remain separate from bookmaker prices and paper returns.
export function exchangeLines(events,at){
 return events.flatMap(event=>{
  const [fixture]=polymarketFixtures([event],at);
  if(fixture?.status!=='upcoming'||!Array.isArray(event.markets))return [];
  const offers=event.markets.filter(m=>m.slug===event.slug&&m.sportsMarketType==='moneyline');
  if(offers.length!==1)return [];
  const [{bestBid:bid,bestAsk:ask,closed,acceptingOrders,outcomes,updatedAt}]=offers;
  const age=at-Date.parse(updatedAt);
  if(closed!==false||acceptingOrders!==true||![bid,ask].every(Number.isFinite)||
    !(bid>0&&bid<=ask&&ask<1&&age>=0&&age<15*60000))return [];
  let names;
  try{names=JSON.parse(outcomes)}catch{return []}
  if(!Array.isArray(names)||names.length!==2||names.some(n=>typeof n!=='string'))return [];
  const side=sameTeams(fixture,{a:names[0],b:names[1],game:'cs2'});
  if(!side)return [];
  const odds=[1/ask,1/(1-bid)];
  return [{...fixture,quote:{odds:side===1?odds:odds.reverse(),observedAt:updatedAt,url:fixture.sourceUrl}}];
 });
}
export async function exchangeFeed(at){
 const query=new URLSearchParams({tag_id:'100780',closed:'false',limit:'50',end_date_min:new Date(at).toISOString()});
 const data=await fetchJson('https://gamma-api.polymarket.com/events/keyset?'+query,{retries:0});
 if(!Array.isArray(data.events))throw Error('Missing events');
 return exchangeLines(data.events,Date.now());
}
export function attachExchange(fixtures,lines){
 const matches=(f,x)=>f.status==='upcoming'&&f.format===x.format&&near(f,x);
 return fixtures.map(f=>{
  const linked=lines.filter(x=>matches(f,x));
  if(linked.length!==1||fixtures.filter(t=>matches(t,linked[0])).length!==1)return f;
  const {quote}=linked[0];
  return {...f,exchange:{...quote,odds:sameTeams(f,linked[0])===1?quote.odds:[...quote.odds].reverse()}};
 });
}
