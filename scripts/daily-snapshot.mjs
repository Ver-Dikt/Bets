import {completedToday} from '../src/daily.mjs';

// Compact factual CS2 schedule and verified results; no prediction or price fields.
export function dailySnapshot(fixtures, events, now = new Date().toISOString(), finished = []) {
 const day = value => new Date(Date.parse(value)+3*3600000).toISOString().slice(0,10);
 const today = day(now), rows = new Map();
 const valid = value => Number.isFinite(Date.parse(value)) && day(value)===today;
 for (const f of fixtures) {
  if(f.game!=='cs2'||!valid(f.date))continue;
  rows.set(f.id,{id:f.id,a:f.a,b:f.b,date:f.date,format:f.format,status:f.status,source:f.source});
 }
 for(const e of events) {
  if(e.type==='forecast'&&e.record?.game==='cs2'&&valid(e.record.kickoff)) {
   const r=e.record;
   if(!rows.has(r.fixtureId))rows.set(r.fixtureId,{id:r.fixtureId,a:r.a,b:r.b,date:r.kickoff,format:r.format,status:'unconfirmed',source:r.source});
  }
 }
 for(const row of completedToday(fixtures,events,finished,Date.parse(now))){
  rows.set(row.id,{id:row.id,a:row.a,b:row.b,date:row.date,format:row.format,status:row.status,
   winner:row.winner,score:row.score,source:row.source,resultSource:row.resultSource});
 }
 return {schemaVersion:1,generatedAt:now,day:today,timezone:'Europe/Moscow',fixtures:[...rows.values()].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date))};
}
