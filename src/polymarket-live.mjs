export const polymarketSeriesURL='https://gamma-api.polymarket.com/series/10310';
export const polymarketSource='Polymarket';
export const polymarketAge=15*60000;

export function currentPolymarketEvent(event,at){
 const start=Date.parse(event?.startTime),updated=Date.parse(event?.updatedAt);
 return start<=at&&at-start<8*3600000&&start<=updated&&updated<=at&&at-updated<polymarketAge;
}

export function refreshPolymarketStatus(fixtures,data,at){
 if(String(data?.id)!=='10310'||!Array.isArray(data.events))return fixtures;
 const events=new Map(data.events.map(event=>[event?.slug,event]));
 return fixtures.map(fixture=>{
  const slug=fixture.polymarketSlug;
  const event=slug&&events.get(slug);
  if(!event||!currentPolymarketEvent(event,at)||
     Math.abs(Date.parse(event.startTime)-Date.parse(fixture.date))>30*60000||
     (fixture.status==='live'&&fixture.liveSource!==polymarketSource))return fixture;
  const updated=Date.parse(event.updatedAt);
  if(fixture.liveSource===polymarketSource&&updated<Date.parse(fixture.fetchedAt))return fixture;
  if(event.ended===true&&event.live===false){
   return {...fixture,status:'upcoming',liveSource:undefined,awaitingResult:true};
  }
  if(event.live!==true||event.ended!==false||event.closed===true)return fixture;
  return {...fixture,date:new Date(event.startTime).toISOString(),status:'live',liveSource:polymarketSource,
   liveSourceUrl:'https://polymarket.com/event/'+slug,fetchedAt:new Date(updated).toISOString()};
 });
}
