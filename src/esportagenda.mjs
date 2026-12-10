import {auditResult} from './result-sources.mjs';

const origin='https://www.esportagenda.com';
const games={cs2:{path:'cs2',sport:'Counter-Strike 2'},dota:{path:'dota-2',sport:'Dota 2'}};

export function parseAgenda(html,game,fetchedAt){
 const {sport}=games[game];
 const graphs=[];
 const formats=new Map();
 for(const [,id,format] of html.matchAll(/href=["']\/match\/(\d+)["'][^>]*>[^<]*?[·|]\s*(Bo[12357])\s*<\/a>/gi)){
  formats.set(id,'Bo'+format.slice(2));
 }
 for(const match of html.matchAll(/<script\b[^>]*\btype=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi)){
  const data=JSON.parse(match[1]);
  if(Array.isArray(data['@graph']))graphs.push(...data['@graph']);
 }
 if(!graphs.some(row=>row['@type']==='CollectionPage'||row['@type']==='WebPage'))throw Error('Не найдено структурированное расписание Esport Agenda');
 return graphs.flatMap(row=>{
  const match=typeof row.url==='string'&&row.url.match(/^https:\/\/www\.esportagenda\.com\/match\/(\d+)$/);
  const teams=row.competitor;
  const date=Date.parse(row.startDate);
  if(row['@type']!=='SportsEvent'||row.sport!==sport||!match||
     row.eventStatus!=='https://schema.org/EventScheduled'||!Number.isFinite(date)||
     typeof row.startDate!=='string'||!row.startDate.includes('T')||date<=Date.parse(fetchedAt)||
     !Array.isArray(teams)||teams.length!==2||teams.some(team=>typeof team?.name!=='string'||!team.name.trim())||
     teams[0].name===teams[1].name)return [];
  return [{id:'agenda-'+game+'-'+match[1],game,a:teams[0].name,b:teams[1].name,
   date:new Date(date).toISOString(),status:'upcoming',tournament:row.organizer?.name??null,
   format:formats.get(match[1])??null,score:null,providerIds:null,source:'Esport Agenda',sourceUrl:row.url,fetchedAt}];
 });
}

export async function agendaFixtures(game,fetchedAt){
 const response=await fetch(origin+'/'+games[game].path+'/schedule-today',{signal:AbortSignal.timeout(12000)});
 if(!response.ok)throw Error('Esport Agenda HTTP '+response.status);
 return parseAgenda(await response.text(),game,fetchedAt);
}

export function parseAgendaResult(html,record,at){
 const id=/^agenda-cs2-(\d+)$/.exec(record.fixtureId)?.[1];
 if(!id||record.game!=='cs2')return null;
 const matches=[];
 for(const [,chunk] of html.matchAll(/<script>self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/g)){
  for(const line of JSON.parse(chunk).split('\n')){
   const payload=/^[a-f0-9]+:(\[.*\])$/.exec(line)?.[1];
   if(!payload)continue;
   for(const props of JSON.parse(payload).flat(Infinity)){
    if(props?.match?.id===id)matches.push(props.match);
   }
  }
 }
 if(matches.length!==1)return null;
 const m=matches[0];
 const [a,b]=[m.team1,m.team2];
 if(m.game!==games.cs2.sport||m.status!=='finished'||!a||!b||a.id===b.id||
    ![a.id,b.id].includes(m.winnerId)||!Array.isArray(m.gameWinners))return null;
 const format='Bo'+m.bestOf, target=(m.bestOf+1)/2;
 const aWins=m.gameWinners.filter(id=>id===a.id).length;
 const bWins=m.gameWinners.filter(id=>id===b.id).length;
 const winnerIsA=m.winnerId===a.id;
 if((record.format&&format!==record.format)||aWins!==m.score1||bWins!==m.score2||aWins+bWins!==m.gameWinners.length||
    (winnerIsA?aWins:bWins)!==target||(winnerIsA?bWins:aWins)>=target)return null;
 const url=origin+'/match/'+id;
 const result=auditResult({fixtureId:record.fixtureId,format,a:a.name,b:b.name,winner:winnerIsA?a.name:b.name,
  startedAt:m.date,observedAt:new Date(at).toISOString(),mapCount:aWins+bWins,url},{...record,format},at);
 return result&&{...result,tournament:record.tournament??m.tournament,
  wins:((result.winner===result.a)===winnerIsA)?[aWins,bWins]:[bWins,aWins],
  source:'Esport Agenda · счёт серии'};
}

export function agendaResultCandidates(forecasts,events,fixtures,completed,at){
 const known=new Set(completed.map(row=>row.id));
 const forecastIds=new Set(forecasts.map(row=>row.fixtureId));
 const active=id=>/^agenda-cs2-\d+$/.test(id)&&!known.has(id);
 const candidates=new Map();
 for(const event of events){
  if(event.type!=='skip'||!active(event.fixtureId))continue;
  candidates.set(event.fixtureId,{...event,createdAt:event.recordedAt});
 }
 for(const row of fixtures){
  if(!active(row.id))continue;
  const previous=candidates.get(row.id);
  if(!previous||Date.parse(row.date)>=Date.parse(previous.kickoff))
   candidates.set(row.id,{...row,fixtureId:row.id,kickoff:row.date,createdAt:row.fetchedAt});
 }
 for(const row of forecasts)if(active(row.fixtureId))candidates.set(row.fixtureId,row);
 return [...candidates.values()].filter(row=>{
  const kickoff=Date.parse(row.kickoff);
  return at-kickoff>=45*60000&&at-kickoff<=72*3600000&&Date.parse(row.createdAt)<=kickoff;
 }).sort((a,b)=>Number(forecastIds.has(b.fixtureId))-Number(forecastIds.has(a.fixtureId))||
  Date.parse(b.kickoff)-Date.parse(a.kickoff));
}

export async function collectAgendaResults(records,{request=fetch,at=Date.now()}={}){
 const candidates=records.filter(row=>/^agenda-cs2-\d+$/.test(row.fixtureId)).slice(0,40);
 const results=[];
 let failed=0;
 const failures={};
 for(let offset=0;offset<candidates.length;offset+=4){
  const batch=await Promise.allSettled(candidates.slice(offset,offset+4).map(async record=>{
   const id=record.fixtureId.split('-').at(-1);
   const response=await request(origin+'/match/'+id,{signal:AbortSignal.timeout(8000)});
   if(!response.ok)throw Error('Esport Agenda HTTP '+response.status);
   return parseAgendaResult(await response.text(),record,at);
  }));
  for(const entry of batch){
   if(entry.status==='rejected'){
    failed++;
    const code=/^Esport Agenda HTTP (\d{3})$/.exec(entry.reason?.message)?.[1]??entry.reason?.name??'Error';
    failures[code]=(failures[code]??0)+1;
   }else if(entry.value)results.push(entry.value);
  }
 }
 return {results,checked:candidates.length,failed,failures};
}
