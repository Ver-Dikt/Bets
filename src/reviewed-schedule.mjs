import {teamKey} from './pari.mjs';

export const reviewedScheduleSource='HLTV · ручная сверка';

export function reviewedSchedule(rows,at){
 if(!Array.isArray(rows))throw Error('Неизвестный формат сверенного расписания');
 const now=Date.parse(at);
 return rows.flatMap(row=>{
  const id=typeof row?.url==='string'&&/^https:\/\/www\.hltv\.org\/matches\/(\d+)\/[a-z\d-]+$/.exec(row.url)?.[1];
  if(!id||Date.parse(row.date)<=now||!Number.isFinite(Date.parse(row.date))||
   ![row.a,row.b,row.tournament].every(x=>typeof x==='string'&&x.trim())||
   teamKey('cs2',row.a)===teamKey('cs2',row.b)||!/^Bo[1357]$/.test(row.format))return [];
  return [{id:'reviewed-cs2-'+id,game:'cs2',a:row.a,b:row.b,date:row.date,format:row.format,
   tournament:row.tournament,status:'upcoming',providerIds:null,source:reviewedScheduleSource,sourceUrl:row.url,fetchedAt:at}];
 });
}
