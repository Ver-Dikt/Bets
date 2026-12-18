import {auditResult} from './result-sources.mjs';

const origin='https://www.esportagenda.com';
const games={cs2:{path:'cs2',sport:'Counter-Strike 2'},dota:{path:'dota-2',sport:'Dota 2'}};

// PGL tournament-specific name. Do not equate unrelated teams outside this Major.
function majorName(name,tournament,date){
 return /^the one$/i.test(name)&&/pgl major/i.test(tournament??'')&&date>='2026-11-24'&&date<'2026-12-14'?'1win':name;
}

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
     teams.some(t=>/^(tbd|tba|unknown|winner|loser)\b/i.test(t.name.trim()))||teams[0].name===teams[1].name)return [];
  return [{id:'agenda-'+game+'-'+match[1],game,a:majorName(teams[0].name,row.organizer?.name,row.startDate),b:majorName(teams[1].name,row.organizer?.name,row.startDate),
   date:new Date(date).toISOString(),status:'upcoming',tournament:row.organizer?.name??null,
   format:formats.get(match[1])??null,score:null,providerIds:null,source:'Esport Agenda',sourceUrl:row.url,fetchedAt}];
 });
}

export async function agendaFixtures(game,fetchedAt){
 const pages=await Promise.allSettled((game==='cs2'?['','/schedule-today']:['/schedule-today']).map(async path=>{
  const response=await fetch(origin+'/'+games[game].path+path,{signal:AbortSignal.timeout(12000)});
  if(!response.ok)throw Error('Esport Agenda HTTP '+response.status);
  return parseAgenda(await response.text(),game,fetchedAt);
 }));
 if(pages.every(p=>p.status==='rejected'))throw pages[0].reason;
 const rows=new Map();
 for(const page of pages)for(const row of page.value??[]){
  const old=rows.get(row.id);
  if(!row.format&&old?.a===row.a&&old.b===row.b&&old.date===row.date)row.format=old.format;
  rows.set(row.id,row);
 }
 return [...rows.values()];
}

function agendaPageMatches(html){
 const matches=[];
 function visit(value){
  if(Array.isArray(value)){for(const item of value)visit(item);return;}
  if(!value||typeof value!=='object')return;
  if(value.match)matches.push(value.match);
  if(Array.isArray(value.matches))matches.push(...value.matches);
  if(value.children)visit(value.children);
 }
 for(const [,chunk] of html.matchAll(/<script>self\.__next_f\.push\(\[1,("(?:[^"\\]|\\.)*")\]\)<\/script>/g)){
  for(const line of JSON.parse(chunk).split('\n')){
   const payload=/^[a-f0-9]+:(\[.*\])$/.exec(line)?.[1];
   if(!payload)continue;
   visit(JSON.parse(payload));
  }
 }
 return matches;
}

function verifiedAgendaMatch(m,at){
 const [a,b]=[m.team1,m.team2];
 if(!/^\d+$/.test(m.id??'')||m.game!==games.cs2.sport||m.status!=='finished'||
    !Number.isFinite(Date.parse(m.date))||Date.parse(m.date)>=at||![1,3,5,7].includes(m.bestOf)||
    !a?.name||!b?.name||a.id===b.id||
    ![a.id,b.id].includes(m.winnerId)||!Array.isArray(m.gameWinners))return null;
 const format='Bo'+m.bestOf, target=(m.bestOf+1)/2;
 const aWins=m.gameWinners.filter(id=>id===a.id).length;
 const bWins=m.gameWinners.filter(id=>id===b.id).length;
 const winnerIsA=m.winnerId===a.id;
 if(aWins!==m.score1||bWins!==m.score2||aWins+bWins!==m.gameWinners.length||
    (winnerIsA?aWins:bWins)!==target||(winnerIsA?bWins:aWins)>=target)return null;
 const id='agenda-cs2-'+m.id;
 const label=name=>majorName(name,m.tournament,m.date);
 return {id,discipline:'cs2',kind:'series',format,date:m.date,a:label(a.name),b:label(b.name),
  winner:label(winnerIsA?a.name:b.name),wins:[aWins,bWins],mapCount:aWins+bWins,tournament:m.tournament,
  resultObservedAt:new Date(at).toISOString(),verifiedReview:true,source:'Esport Agenda · счёт серии',
  sourceUrl:origin+'/match/'+m.id};
}

export function linkAgendaResult(match,record,at){
 if(record.format&&record.format!==match.format)return null;
 const result=auditResult({fixtureId:record.fixtureId,format:match.format,a:match.a,b:match.b,winner:match.winner,
  startedAt:match.date,observedAt:match.resultObservedAt,mapCount:match.mapCount,url:match.sourceUrl},
  {...record,format:match.format},at);
 return result&&{...result,tournament:record.tournament??match.tournament,
  wins:((result.winner===result.a)===(match.winner===match.a))?match.wins:[...match.wins].reverse(),
  source:match.source};
}

export function parseAgendaResult(html,record,at){
 const id=/^agenda-cs2-(\d+)$/.exec(record.fixtureId)?.[1];
 if(!id||record.game!=='cs2')return null;
 const matches=agendaPageMatches(html).filter(m=>m.id===id);
 const match=matches.length===1?verifiedAgendaMatch(matches[0],at):null;
 return match&&linkAgendaResult(match,record,at);
}

export async function collectAgendaRecent(at,{request=fetch}={}){
 const response=await request(origin+'/cs2/results',{signal:AbortSignal.timeout(10000)});
 if(!response.ok)throw Error('Esport Agenda HTTP '+response.status);
 const rows=agendaPageMatches(await response.text());
 if(!rows.length)throw Error('Esport Agenda: структура ленты результатов не распознана');
 const counts=new Map();
 for(const row of rows)counts.set(row.id,(counts.get(row.id)??0)+1);
 return rows.filter(row=>counts.get(row.id)===1&&at-Date.parse(row.date)<=72*3600000)
  .map(row=>verifiedAgendaMatch(row,at)).filter(Boolean);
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
  const window=forecastIds.has(row.fixtureId)?7*24:72;
  return at-kickoff>=45*60000&&at-kickoff<=window*3600000&&Date.parse(row.createdAt)<=kickoff;
 }).sort((a,b)=>Number(forecastIds.has(b.fixtureId))-Number(forecastIds.has(a.fixtureId))||
  Date.parse(b.kickoff)-Date.parse(a.kickoff));
}

export async function collectAgendaResults(records,{request=fetch,at=Date.now(),notFoundBefore={}}={}){
 const notFound=Object.fromEntries(Object.entries(notFoundBefore).filter(([id,time])=>
  /^agenda-cs2-\d+$/.test(id)&&at-Date.parse(time)>=0&&at-Date.parse(time)<6*3600000));
 const eligible=records.filter(row=>/^agenda-cs2-\d+$/.test(row.fixtureId)&&!notFound[row.fixtureId]);
 const old=eligible.filter(row=>at-Date.parse(row.kickoff)>72*3600000).slice(0,8);
 const fresh=eligible.filter(row=>!old.includes(row)&&!(at-Date.parse(row.kickoff)>72*3600000));
 const candidates=[...fresh.slice(0,40-old.length),...old];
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
  for(const [index,entry] of batch.entries()){
   if(entry.status==='rejected'){
    failed++;
    const code=/^Esport Agenda HTTP (\d{3})$/.exec(entry.reason?.message)?.[1]??entry.reason?.name??'Error';
    failures[code]=(failures[code]??0)+1;
    if(code==='404')notFound[candidates[offset+index].fixtureId]=new Date(at).toISOString();
   }else if(entry.value)results.push(entry.value);
  }
 }
 return {results,checked:candidates.length,failed,failures,notFound};
}
