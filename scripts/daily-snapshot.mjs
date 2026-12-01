// Compact factual CS2 schedule and verified results; no prediction or price fields.
export function dailySnapshot(fixtures, events, now = new Date().toISOString()) {
 const day = value => new Date(Date.parse(value)+3*3600000).toISOString().slice(0,10);
 const today = day(now), rows = new Map(), forecasts = new Map();
 const valid = value => Number.isFinite(Date.parse(value)) && day(value)===today;
 for (const f of fixtures) {
  if(f.game!=='cs2'||!valid(f.date))continue;
  rows.set(f.id,{id:f.id,a:f.a,b:f.b,date:f.date,format:f.format,status:f.status,source:f.source});
 }
 for(const e of events) {
  if(e.type==='forecast'&&e.record?.game==='cs2'&&valid(e.record.kickoff)) {
   const r=e.record;
   forecasts.set(r.id,r);
   if(!rows.has(r.fixtureId))rows.set(r.fixtureId,{id:r.fixtureId,a:r.a,b:r.b,date:r.kickoff,format:r.format,status:'unconfirmed',source:r.source});
  }
  if(e.type==='settlement'||e.type==='technical-result'){
   const r=forecasts.get(e.forecastId), row=r&&rows.get(r.fixtureId);
   if(!row)continue;
   if(e.type==='technical-result'){row.status='technical';delete row.winner;continue;}
   if(row.status==='technical')continue;
   if(e.result===0||e.result===1){row.status='finished';row.winner=e.result===1?r.pick:(r.pick===r.a?r.b:r.a);row.resultSource=e.source;}
  }
 }
 return {schemaVersion:1,generatedAt:now,day:today,timezone:'Europe/Moscow',fixtures:[...rows.values()].sort((a,b)=>Date.parse(a.date)-Date.parse(b.date))};
}
