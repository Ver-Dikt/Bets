import {fetchJson} from './collect.mjs';
import {sameTeams,teamKey} from './pari.mjs';

const origin='https://oddslink.app/v1/sports/cs2/';
const liveFreshness=15*60000;
const tournamentKey=title=>title==='ESL Challenger: EU'?'ESL Challenger League':title;

export function parseOddsLinkSchedule(rows,kind,at){
 if(!Array.isArray(rows))throw Error('Неизвестный формат расписания OddsLink');
 const now=Date.parse(at);
 const fixtures=rows.flatMap(row=>{
  const {id,sport_key,home_team:a,away_team:b,commence_time:date,best_of,score,status}=row??{};
  const start=Date.parse(date);
  if(sport_key!=='cs2'||typeof id!=='string'||!id||id.length>200||
   ![a,b].every(team=>typeof team==='string'&&team.trim()&&!/^(tbd|tba|unknown)$/i.test(team.trim()))||
   teamKey('cs2',a)===teamKey('cs2',b)||!Number.isFinite(start))return [];
  const live=kind==='scores';
  const observed=Date.parse(score?.updated_at);
  if(live?(!Number.isFinite(observed)||!(start<=now&&now-start<8*3600000&&observed<=now&&now-observed<liveFreshness)||
     score?.final===true||status==='finished'):start<=now||(status!=null&&status!=='scheduled'))return [];
  return [{id:'oddslink-cs2-'+encodeURIComponent(id),game:'cs2',a,b,date:new Date(start).toISOString(),
   status:live?'live':'upcoming',liveSource:live?'OddsLink':undefined,tournament:row.tournament?.title??null,
   format:[1,3,5,7].includes(best_of)?'Bo'+best_of:null,providerIds:null,source:'OddsLink',
   fetchedAt:live?new Date(observed).toISOString():at}];
 });
 if(kind!=='events')return fixtures;
 fixtures.sort((a,b)=>Date.parse(a.date)-Date.parse(b.date)||a.id.localeCompare(b.id));
 const unique=[];
 for(const row of fixtures){
  const duplicate=unique.find(other=>Math.abs(Date.parse(row.date)-Date.parse(other.date))<=2*60000&&
   (!row.tournament||!other.tournament||tournamentKey(row.tournament)===tournamentKey(other.tournament))&&
   (!row.format||!other.format||row.format===other.format)&&sameTeams(row,other));
  if(duplicate){
   duplicate.format??=row.format;
   duplicate.tournament??=row.tournament;
  }else unique.push(row);
 }
 return unique;
}

export async function oddsLinkSchedule(at,token,request=fetchJson,now=Date.now){
 const sources={},fixtures=[];
 for(const [kind,label] of [['events','Расписание OddsLink'],['scores','Лайв OddsLink']]){
  const key='oddslink-'+kind;
  if(!token){sources[key]={ok:false,source:label,error:'Ключ не настроен'};continue;}
  try{
   const payload=await request(origin+kind,{retries:0,request:(url,opts)=>fetch(url,{...opts,redirect:'error',
    headers:{...opts.headers,'X-API-Key':token}})});
   const checkedAt=new Date(now()).toISOString();
   const rows=parseOddsLinkSchedule(payload,kind,checkedAt);
   fixtures.push(...rows);sources[key]={ok:true,source:label,checkedAt,fixtures:rows.length};
  }catch(error){
   sources[key]={ok:false,source:label,checkedAt:at,
    error:/HTTP \d{3}/.exec(error.message)?.[0]??'Источник недоступен или вернул неожиданный формат'};
  }
 }
 return {fixtures,sources};
}

export function linkSupplementalSchedule(primary,fallback){
 const byId=new Map(primary.map(row=>[row.id,row]));
 const matches=(a,b)=>a.id!==b.id&&sameTeams(a,b)&&(!a.format||!b.format||a.format===b.format)&&
  Math.abs(Date.parse(a.date)-Date.parse(b.date))<=30*60000;
 for(const row of fallback){
  const found=primary.filter(other=>matches(other,row));
  if(found.length===0){byId.set(row.id,row);continue;}
  if(found.length!==1||fallback.filter(other=>other.id!==row.id&&matches(found[0],other)).length)continue;
  const [base]=found;
  const current={...byId.get(base.id),...(row.polymarketSlug?{polymarketSlug:row.polymarketSlug}:{})};
  if(row.status==='live'&&current.status!=='live'&&Date.parse(row.date)<=Date.parse(base.date)+30*60000){
   byId.set(base.id,{...current,date:row.date,status:'live',liveSource:row.liveSource??row.source,
    liveSourceUrl:row.sourceUrl,fetchedAt:row.fetchedAt,confirmation:[...new Set([...(base.confirmation??[]),row.source])]});
  }else if(!current.format&&row.format){
   byId.set(base.id,{...current,format:row.format,confirmation:[...new Set([...(current.confirmation??[]),row.source])]});
  }else if(row.polymarketSlug)byId.set(base.id,current);
 }
 return [...byId.values()];
}
